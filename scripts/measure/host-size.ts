// Measures one bot host by its number of bots, then the death of a supervisor in play. For a clean Linux runner:
//   gh workflow run CI --ref <branch> -f measure_script=scripts/measure/host-size.ts -f measure_args="4,8 3 250"
// Arguments: the host sizes, the rounds (0 runs only the supervisor part), the ticks of each bot. Each round runs every size in turn on one practice server
// with the live tick of 400 ms. The bots pick the pockets of the Ardougne knights (preset goldfarm_knights).
// HOST_SIZE lines hold the memory of the host process, its CPU time and the delay of its event loop. SUPERVISOR lines show
// what stays after the supervisor of a run is killed, and how long the account waits for its next login.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { statusDirForServer } from '../../packages/core/src/practice-paths';
import { createBot } from '../../packages/practice/src/bots';
import { applyPreset, PRESETS } from '../../packages/practice/src/presets';
import { startStack } from '../../packages/practice/src/stack';

const LOG_DIR = resolve('.practice/hosted-rehearse');
const LAG_STEP_MS = 10;
const NO_TICK = -1;
const JOB = ['gather', 'thieving', 'knights'];

export const percentile = (sorted: readonly number[], p: number): number => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]! : 0;
const mean = (v: readonly number[]): number => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;

// Private and resident MB and CPU seconds of one Linux process, or null when it is gone.
export function readProcess(rollup: string, stat: string): { privateMb: number; rssMb: number; cpuS: number } {
    const kb = (key: string) => [...rollup.matchAll(new RegExp(`^${key}:\\s+(\\d+) kB`, 'gm'))].reduce((sum, m) => sum + Number(m[1]), 0);
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return { privateMb: (kb('Private_Clean') + kb('Private_Dirty')) / 1024, rssMb: kb('Rss') / 1024, cpuS: (Number(f[11]) + Number(f[12])) / 100 };
}
const sample = (pid: number) => { try { return readProcess(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'), readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return null; } };
const alive = (pid: number) => { try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return false; } };
const childrenOf = (pid: number): number[] => { try { return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(' ').filter(Boolean).map(Number); } catch { return []; } };
const env = { ...process.env, RANDOM_EVENTS: '0' };

// The lag probe runs inside the host: how late a 10 ms timer fires is how late a game tick is read.
const probeSource = (out: string) => `import { writeFileSync } from 'node:fs';
const lags = []; let due = performance.now() + ${LAG_STEP_MS};
setInterval(() => { const now = performance.now(); lags.push(Math.round(Math.max(0, now - due) * 10) / 10); due = now + ${LAG_STEP_MS}; }, ${LAG_STEP_MS}).unref();
setInterval(() => writeFileSync(${JSON.stringify(out)}, JSON.stringify(lags)), 2000).unref();
`;

async function measureHost(size: number, round: number, ticks: number): Promise<void> {
    const names = Array.from({ length: size }, (_, i) => `h${size}r${round}b${i}`);
    for (const name of names) { await createBot(name); await applyPreset(name, PRESETS.goldfarm_knights!); }
    const tag = `host-${size}-${round}`, lagFile = join(LOG_DIR, `${tag}-lag.json`), probe = join(LOG_DIR, `${tag}-probe.ts`), log = join(LOG_DIR, `${tag}.log`);
    writeFileSync(probe, probeSource(lagFile));
    const began = Date.now();
    const p = Bun.spawn(['bun', '--smol', '--preload', probe, 'packages/core/src/host.ts', 'scripts/aio-skiller.ts', ...names, '--stagger-ms', '1000',
        ...[...JOB, `TICKS=${ticks}`].flatMap(a => ['--arg', a])], { env, stdout: Bun.file(log), stderr: Bun.file(`${log}.err`) });
    const kill = setTimeout(() => p.kill(9), ticks * 400 + 120_000);
    const seen: NonNullable<ReturnType<typeof sample>>[] = [];
    const timer = setInterval(() => { const s = sample(p.pid); if (s) seen.push(s); }, 2000);
    const code = await p.exited;
    clearInterval(timer); clearTimeout(kill);
    const text = readFileSync(log, 'utf8');
    // The first 20 s hold the logins; the play window starts after them.
    let lags: number[] = [];
    try { lags = (JSON.parse(readFileSync(lagFile, 'utf8')) as number[]).slice(Math.round(20_000 / LAG_STEP_MS)).sort((a, b) => a - b); } catch { /* the host ended before its first write */ }
    const play = seen.slice(10), rates = [...text.matchAll(/RESULT ok .*?coinsGained=(\d+)/g)].map(m => Number(m[1]) / ticks);
    console.log(`HOST_SIZE ${JSON.stringify({ bots: size, round, exit: code, ok: (text.match(/RESULT ok/g) ?? []).length, seconds: Math.round((Date.now() - began) / 1000),
        privateMeanMb: Math.round(mean(play.map(s => s.privateMb))), privatePeakMb: Math.round(Math.max(0, ...seen.map(s => s.privateMb))), rssMeanMb: Math.round(mean(play.map(s => s.rssMb))),
        cpuPct: play.length > 1 ? Math.round((play.at(-1)!.cpuS - play[0]!.cpuS) / ((play.length - 1) * 2) * 1000) / 10 : null,
        lagMs: { samples: lags.length, p50: percentile(lags, 0.5), p95: percentile(lags, 0.95), p99: percentile(lags, 0.99), max: lags.at(-1) ?? 0, over100: lags.filter(v => v > 100).length, over400: lags.filter(v => v > 400).length },
        coinsPerTick: rates.map(v => Math.round(v * 100) / 100) })}`);
    if (code !== 0) console.log(text.split('\n').slice(-15).join('\n'));
}

async function supervisorDeath(): Promise<void> {
    const name = 'orphan1', log = join(LOG_DIR, 'supervisor.log'), script = 'scripts/aio-skiller.ts';
    const preset = PRESETS.goldfarm_knights!;
    // Enough Hitpoints that the hitpoint floor does not end the run before the kill.
    await createBot(name); await applyPreset(name, { ...preset, skills: { ...preset.skills, Hitpoints: 70 } });
    const sup = Bun.spawn(['bun', '--smol', 'packages/practice/src/supervise.ts', name, script, '0', ...JOB, 'TICKS=2000', 'STUN_RELOG=0'], { env, stdout: Bun.file(log), stderr: Bun.file(`${log}.err`) });
    const status = join(statusDirForServer('localhost:8888'), `${name}.json`);
    const tickOf = () => { try { return Number(JSON.parse(readFileSync(status, 'utf8')).tick) || NO_TICK; } catch { return NO_TICK; } };
    for (let i = 0; i < 90 && tickOf() === NO_TICK; i++) await Bun.sleep(1000);
    await Bun.sleep(15_000);
    const workers = childrenOf(sup.pid), before = tickOf(), atKill = Date.now();
    sup.kill(9); await sup.exited; await Bun.sleep(12_000);
    console.log(`SUPERVISOR ${JSON.stringify({ killed: sup.pid, workers, aliveAfter12s: workers.filter(alive), tickBefore: before, tickAfter: tickOf(), ticksOfThatTime: Math.round((Date.now() - atKill) / 400) })}`);
    for (const w of workers) { try { process.kill(w, 9); } catch { /* it ended with its supervisor */ } }
    // The Windows case: the worker is dead too, with no logout. The next run of the account logs in again.
    const t0 = Date.now();
    for (let n = 1; n <= 12 && Date.now() - t0 < 240_000; n++) {
        const p = Bun.spawn(['bun', '--smol', script, name, ...JOB, 'TICKS=20'], { env, stdout: 'pipe', stderr: 'pipe' });
        const kill = setTimeout(() => p.kill(9), 60_000), out = await new Response(p.stdout).text(); await p.exited; clearTimeout(kill);
        console.log(`SUPERVISOR relogin=${n} after=${Math.round((Date.now() - t0) / 1000)}s ${out.split('\n').filter(l => /RESULT|refused|TAKEOVER|START |already/i.test(l)).slice(-4).join(' | ').slice(0, 500)}`);
        if (/RESULT ok/.test(out)) return;
        await Bun.sleep(5000);
    }
}

if (import.meta.main) {
    if (process.platform !== 'linux') throw Error('host-size reads /proc: run it on a Linux runner');
    const sizes = (process.argv[2] ?? '4,8').split(',').map(Number), rounds = Number(process.argv[3] ?? 3), ticks = Number(process.argv[4] ?? 250);
    if (![...sizes, ticks, rounds + 1].every(v => Number.isSafeInteger(v) && v > 0)) throw Error('usage: host-size.ts <sizes, for example 4,8> <rounds> <ticks>');
    mkdirSync(LOG_DIR, { recursive: true });
    const stack = await startStack({ tickMs: 400, gateway: false });
    try {
        await supervisorDeath();
        for (let round = 1; round <= rounds; round++) for (const size of round % 2 ? sizes : [...sizes].reverse()) await measureHost(size, round, ticks);
    } finally { await stack.stop(); }
}

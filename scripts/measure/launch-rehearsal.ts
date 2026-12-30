// Practice only: the start of an Iron Man account as the controller makes it. The supervisor gets the command and the
// settings of a swarm job (swarm.ts supervisorCommand), and it starts live-runner.ts with the arguments of the prepared job.
// The world runs on the wall clock with live shelves and the crowd (launch-world.ts). The bot reaches it through a TCP relay,
// so that a part can cut the connection. The seed of the route-chain job names the part. The account has a new name for each part.
// Usage: gh workflow run CI --ref <branch> -f bench_ref=<branch> -f route_chain=ironman-plan-stages -f bench_seeds=1,2,3 -f route_args='--no-cache --trace'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { liveStopFile, simStopFile } from '../../packages/core/src/practice-paths';
import { writeFence } from '../../packages/core/src/fleet-lease';
import { leanBunEnv } from '../../packages/core/src/lean-bun-env';
import { cachedReleaseFor, workerEntries } from '../../packages/core/src/worker-release';
import { parseJob, supervisorCommand, workerRouteServiceEnv, botCountEnv, type Job } from '../../packages/fleet/src/swarm';
import { createBot } from '../../packages/practice/src/bots';
import { startStack } from '../../packages/practice/src/stack';
import { ISOLATED, ISOLATED_ENGINE_ENV } from '../../packages/practice/src/rehearse/types';
import { pointBotAt } from '../../packages/practice/src/rehearse/env';

if (process.env.GITHUB_ACTIONS !== 'true') throw Error('launch-rehearsal.ts edits its checkout: run it on a clean hosted runner');
const root = resolve(import.meta.dir, '..', '..'), arg = (flag: string, other: string) => { const i = process.argv.indexOf(flag); return i < 0 ? other : process.argv[i + 1]!; };
type Act = 'cut' | 'stop' | 'kill' | `silent ${number}`;
interface Part { past?: string; after?: readonly [line: string, ms: number, seconds: number]; stage?: string; steps?: string; shelves?: string; minutes: number; from?: string; save?: string; acts?: readonly (readonly [row: string, seconds: number, act: Act])[] }
const LAST = 'plan-17', PARTS: Record<string, Part> = {
    1: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav' },
    2: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav' },
    3: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav' },
    4: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 400, 16] },
    5: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 700, 16] },
    6: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 1000, 16] },
    7: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 400, 30] },
    8: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 700, 30] },
    9: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 1000, 30] },
    10: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 400, 90] },
    11: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 700, 90] },
    12: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 1000, 90] },
    13: { minutes: 12, past: 'plan-02' },
    14: { minutes: 12, past: 'plan-02' },
    15: { minutes: 12, past: 'plan-02' },
    16: { minutes: 12, past: 'plan-02', acts: [['plan-02', 6, 'silent 16']] },
    17: { minutes: 12, past: 'plan-02', acts: [['plan-02', 12, 'silent 16']] },
    18: { minutes: 12, past: 'plan-02', acts: [['plan-02', 18, 'silent 16']] },
    19: { minutes: 12, past: 'plan-02', acts: [['plan-02', 6, 'silent 30']] },
    20: { minutes: 12, past: 'plan-02', acts: [['plan-02', 12, 'silent 30']] },
    21: { minutes: 12, past: 'plan-02', acts: [['plan-02', 18, 'silent 30']] },
    22: { minutes: 12, past: 'plan-02', acts: [['plan-02', 6, 'silent 90']] },
    23: { minutes: 12, past: 'plan-02', acts: [['plan-02', 12, 'silent 90']] },
    24: { minutes: 12, past: 'plan-02', acts: [['plan-02', 18, 'silent 90']] },
    25: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 400, 30] },
    26: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 700, 30] },
    27: { minutes: 9, past: 'plan-05', from: 'plan-05-fight-arena', save: 'scripts/measure/launch-saves/row-04.sav', after: ['^ARENA_FROM', 1000, 30] },
    28: { minutes: 14, past: 'plan-02', acts: [['plan-02', 12, 'silent 16'], ['plan-02', 75, 'silent 16'], ['plan-02', 140, 'silent 16']] },
    29: { minutes: 14, past: 'plan-02', acts: [['plan-02', 20, 'silent 16'], ['plan-02', 85, 'silent 16'], ['plan-02', 150, 'silent 16']] },
    30: { minutes: 14, past: 'plan-02', acts: [['plan-02', 28, 'silent 16'], ['plan-02', 95, 'silent 16'], ['plan-02', 160, 'silent 16']] },
};
const ORDER = 'NextSafe', tickMs = 400, part = PARTS[arg('--seed', '')]!, seed = arg('--seed', '');
if (!part) throw Error('no such part');
const name = 'Reh' + Math.random().toString(36).slice(2, 8), low = name.toLowerCase(), t0 = Date.now();
const say = (what: string, more: unknown = '') => console.log(`LAUNCH ${((Date.now() - t0) / 1000).toFixed(1)}s ${what} ${typeof more === 'string' ? more : JSON.stringify(more)}`);
const edit = (file: string, change: (t: string) => string) => {
    const p = join(root, file), old = readFileSync(p, 'utf8'), next = change(old);
    if (next === old) throw Error(`no change in ${file}`);
    writeFileSync(p, next);
};
// The launch commit, only in this checkout.
edit('packages/core/src/ironman-accounts.ts', t => t.replace(/^(export const PROTECTED_IRONMAN_ACCOUNTS.*)\]\);$/m, `$1, '${low}']);`));
edit('packages/planner/src/ironman-schedule.ts', t => t.replace(/^(export const IRONMAN_ORDER_OF.*) \};$/m, `$1, ${name}: '${ORDER}' };`));
edit('scripts/ironman-live-run/ready-rows.json', t => {
    const j = JSON.parse(t) as { orders: Record<string, unknown> };
    j.orders[ORDER] = { practice: 'rehearsal', cuts: (JSON.parse(readFileSync(join(root, 'packages/planner/src/ironman-seeds.json'), 'utf8')) as { cuts: Record<string, string[]> }).cuts[ORDER] };
    return JSON.stringify(j, null, 1) + '\n';
});
if (part.steps) edit('scripts/ironman-live-run/plan-stages.ts', t => t.replace(/('witchs-potion': \{\s+steps: )\[.*\],/, `$1${part.steps},`));
// A practice world has longer limits for a silent connection. This one gets the live ones.
edit('packages/core/src/tick-stream.ts', t => t.replace('isLocalServer(server) ? undefined : LIVE_TICK_IDLE_MS', '(isLocalServer(server), LIVE_TICK_IDLE_MS)'));
say('registered', name);
const out = join(root, '.practice', 'route-chain', 'ironman-plan-stages', `seed-${seed}`, 'launch');
mkdirSync(out, { recursive: true });
// The PC has the status folder of its fleet. Without the folder the release check refuses each login.
mkdirSync(join(root, '.practice', 'live', 'status'), { recursive: true });
// The job on the PC has no plan account and no setting of a practice world.
for (const k of ['IRONMAN_PLAN_ACCOUNT', 'IRONMAN_PUBLIC_PLAN', 'ROUTE_CHAIN_HYDRATE_FROM', 'ROUTE_CHAIN_GUESS_JOBS', 'BENCH_SKIP_PLANNERS']) delete process.env[k];
process.env.RANDOM_EVENTS = '0';
const stack = await startStack({ tickMs, xpRate: 25, gateway: false, ports: { engine: ISOLATED.engine, gateway: ISOLATED.gateway }, readyTimeoutMs: 300_000, engineEnv: ISOLATED_ENGINE_ENV, instance: 'launch',
    enginePreload: { module: join(root, 'scripts/measure/launch-world.ts'), env: { SIM_ENGINE_LIVE_SHELVES: part.shelves ?? '1', SIM_ENGINE_LIVE_CROWD: '1', SIM_EVENT_FILE: join(out, 'world-events.json'), LAUNCH_TICKS: join(out, 'ticks.txt') } } });
for (const k of ['RANDOM_EVENTS', 'GITHUB_ACTIONS', 'CI']) delete process.env[k];
const world = readFileSync(stack.logs.engine, 'utf8').split(/\r?\n/).filter(l => /^(SIM_LIVE_|LAUNCH_WORLD)/.test(l));
say('world', world);
// The relay: a cut closes each connection and refuses new ones for 20 s.
const PORT = 8950, pairs = new Set<Socket>();
let closedUntil = 0, silentUntil = 0;
const engineSide = new Set<Socket>();
const speak = () => { if (Date.now() >= silentUntil) for (const b of engineSide) b.resume(); };
const relay = createServer(a => {
    if (Date.now() < closedUntil) { a.destroy(); return; }
    const b = connect(ISOLATED.engine, '127.0.0.1');
    for (const [x, y] of [[a, b], [b, a]] as const) { pairs.add(x); x.setNoDelay(true); x.on('error', () => y.destroy()); x.on('close', () => { pairs.delete(x); y.destroy(); }); x.pipe(y); }
    engineSide.add(b);
    b.on('close', () => engineSide.delete(b));
    if (Date.now() < silentUntil) b.pause();
});
await new Promise<void>(ok => relay.listen(PORT, '127.0.0.1', ok));
try {
    if (world.length < 3) throw Error('the world runs without live shelves or without the crowd');
    for (const n of [name, 'Mightyrod', 'ThirdLeg']) pointBotAt((await createBot(n)).envPath, PORT, ISOLATED.gateway, '127.0.0.1');
    if (part.save) {
        const players = join(root, 'vendor/rs-sdk/server/engine/data/players/main');
        mkdirSync(players, { recursive: true });
        writeFileSync(join(players, `${low}.sav`), readFileSync(join(root, part.save)));
    }
    const stops = [liveStopFile(name), simStopFile(name)], acts = [...(part.acts ?? [])], end = t0 + part.minutes * 60_000;
    let over = '', begin = part.stage ? ['--stage', part.stage] : part.from ? ['--from', part.from] : ['--resume'];
    for (let start = 1; start <= 14 && !over; start++) {
        const job: Job = { account: name, script: 'scripts/ironman-live-run/live-runner.ts', role: 'rehearsal', goal: 'launch rehearsal', maxRestarts: 0, enabled: true, repeat: false,
            args: ['--account', name, '--alt', 'Mightyrod', '--arrav-alt', 'ThirdLeg', '--plan', 'optimized', ...begin, ...(part.steps ? [] : ['--ready-only'])] };
        const parsed = parseJob(job);
        if ('error' in parsed) throw Error(parsed.error);
        // openBot reads the practice stop file for a practice account, and the supervisor reads the live one.
        for (const f of stops) rmSync(f, { force: true });
        const holder = `swarm:${crypto.randomUUID()}`, entries = workerEntries(job.script, job.args ?? [], root), cmd = supervisorCommand(parsed, parsed.accounts);
        const log = join(out, `start-${start}.log`), fd = openSync(log, 'a');
        const env = leanBunEnv({ ...process.env, ...workerRouteServiceEnv(process.env, {}), SWARM_LEASE_HOLDER: holder,
            WORKER_RELEASE: cachedReleaseFor(entries, root), WORKER_ENTRY: entries.join(','), DEMO_OK: '1', BOT_ROLE: job.role, BOT_GOAL: job.goal, STANDING: '', ...botCountEnv(parsed.accounts) });
        const lease = () => writeFence(root, holder, Date.now() + 3_600_000);
        lease();
        say(`start ${start}`, cmd.join(' ').replaceAll(name, 'NAME'));
        const child = Bun.spawn(cmd, { cwd: root, env: env as Record<string, string>, stdout: fd, stderr: fd });
        const stop = (why: string) => { asked = Date.now(); for (const f of stops) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, `launch rehearsal: ${why}\n`); } say('stop file', why); };
        let asked = 0, row = '', since = 0, beat = 0, cut = false, planned = false;
        const fast = setInterval(() => {
            if (!part.after || !new RegExp(part.after[0], 'm').test(readFileSync(log, 'utf8'))) return;
            clearInterval(fast);
            const ms = part.after[2] * 1000;
            setTimeout(() => { say('silent', part.after); cut = true; silentUntil = Date.now() + ms; for (const b of engineSide) b.pause(); setTimeout(speak, ms + 20); }, part.after[1]);
            part.after = undefined;
        }, 50);
        const timer = setInterval(() => {
            const at = readFileSync(log, 'utf8').matchAll(/>>> Starting (plan-\d+)/g), now = [...at].at(-1)?.[1] ?? '', next = acts[0];
            if (now !== row) { row = now; since = Date.now(); say('row', row); }
            if (Date.now() - beat > 600_000) { beat = Date.now(); lease(); }
            if (asked) { if (Date.now() - asked > 100_000) { say('KILLED: no end 100 s after the stop file'); child.kill(); } return; }
            if (part.past && row > part.past && !planned) { planned = true; over = `${part.past} is done`; stop(over); return; }
            if (row === LAST || Date.now() > end) { over = row === LAST ? 'the last row is done' : 'the time is over'; stop(over); return; }
            if (!next || next[0] !== row || Date.now() - since < next[1] * 1000) { if (next && row > next[0]) say('ACT NOT DONE', acts.shift()); return; }
            acts.shift();
            say('act', next);
            if (next[2] === 'cut') { cut = true; closedUntil = Date.now() + 20_000; for (const s of pairs) s.destroy(); }
            else if (next[2].startsWith('silent')) { const ms = Number(next[2].split(' ')[1]) * 1000; cut = true; silentUntil = Date.now() + ms; for (const b of engineSide) b.pause(); setTimeout(speak, ms + 20); }
            else if (next[2] === 'stop') { planned = true; stop('in the middle of a row'); }
            else { planned = true; Bun.spawnSync(['pkill', '-9', '-f', 'live-runner.ts']); }
        }, 1_000);
        const code = await child.exited;
        clearInterval(timer); clearInterval(fast);
        closeSync(fd);
        const text = readFileSync(log, 'utf8').split(/\r?\n/);
        say(`end ${start}`, { code, row, rowSec: Math.round((Date.now() - since) / 1000), planned, cut, afterStopSec: asked ? (Date.now() - asked) / 1000 : null });
        for (const l of text.filter(l => /^\[live-runner\] (?!Receipt)|IRONMAN_ROUTE_READY|^RESULT|^SUPERVISE|REFUSED|_FAILED|STALL|stalled|^LEDGER|^STAGE_LEDGER|^PLAN_ROW_(?!STEP_START|PROVISIONED|DONE)|^LOGOUT|DEATH|Error:/.test(l))) console.log('  ' + l.slice(0, 230));
        if ((part.from || part.stage) && !planned && !cut && !over) over = 'the part ended by itself';
        begin = ['--resume'];
        if (!over) await Bun.sleep(5_000);
    }
    say('over', over);
} catch (e) { say('FAILED', String(e)); } finally {
    relay.close();
    if (existsSync(stack.logs.engine)) writeFileSync(join(out, 'engine.log'), readFileSync(stack.logs.engine));
    await Bun.$`cp -r ${join(root, '.practice', 'ironman-live-run')} ${join(out, 'live')}`.nothrow().quiet();
    await Bun.$`cp ${join(root, 'vendor/rs-sdk/server/engine/data/players/main', `${low}.sav`)} ${join(out, 'end.sav')}`.nothrow().quiet();
    await Bun.$`cp -r ${join(root, '.practice', 'live')} ${join(root, '.practice', 'sim')} ${join(out, 'state')}`.nothrow().quiet();
    await stack.stop();
}
process.exit(0);

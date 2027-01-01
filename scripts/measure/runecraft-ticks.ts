// Practice measurement: the server's own lines for the trades and crafts at the Nature altar.
//
// bun scripts/measure/runecraft-ticks.ts --seeds 7
// Hosted comparison: gh workflow run CI -f measure_script=scripts/measure/runecraft-ticks.ts
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CASE = 'extra:runecraft-nature-altar';
/** The fastest craft cycle, and the number of slower ones to print. */
const BEST_GAP = 7, SHOW_SLOW = 8;

/** The server's lines of each craft cycle that took longer than the fastest one: the crafting account and its helper. */
export function slowCrafts(text: string, show = SHOW_SLOW): string[] {
    const lines = [...text.matchAll(/^t=(\d+) (\S+) (in|act) (.*)$/gm)].map(m => ({ t: +m[1]!, who: m[2]!, kind: m[3]!, rest: m[4]! }));
    const crafts = lines.filter(x => x.kind === 'act' && x.rest.includes('target=Loc') && x.rest.includes('ran=true') && x.rest.includes('delayed=true'));
    const out: string[] = [];
    for (let i = 1, shown = 0; i < crafts.length && shown < show; i++) {
        const from = crafts[i - 1]!, to = crafts[i]!;
        if (from.who !== to.who || to.t - from.t <= BEST_GAP) continue;
        shown++;
        const part = lines.filter(x => x.t > from.t && x.t <= to.t);
        const traders = new Set(part.filter(x => /^(InvButton|IfButton)/.test(x.rest)).map(x => x.who));
        out.push(`SLOW craft=${i + 1} gap=${to.t - from.t}`, ...part.filter(x => x.who === to.who || traders.has(x.who))
            .map(x => `  ${x.t - from.t} ${x.who === to.who ? 'C' : `H${x.who.slice(-2)}`} ${x.kind} ${x.rest.slice(0, 110)}`));
    }
    return out;
}

export function craftMeasurements(args: string[], hosted: boolean) {
    const at = args.indexOf('--seeds');
    const seeds = at >= 0 ? (args[at + 1] ?? '').split(',') : hosted ? ['7', '9'] : ['7'];
    if (seeds.some(seed => !/^\d+$/.test(seed)) || new Set(seeds).size !== seeds.length) throw Error('expected distinct numeric seeds');
    if (!hosted && seeds.length !== 1) throw Error('use one seed locally');
    return seeds.map(seed => ({
        seed,
        command: ['bun', 'scripts/measure/aio-practice-bench.ts', `^${CASE}$`, '--seed', seed, '--parallel', '1', '--no-keep', ...(hosted ? ['--force'] : [])],
    }));
}

if (import.meta.main) {
    const runs = craftMeasurements(process.argv.slice(2), process.env.GITHUB_ACTIONS === 'true');
    let bad = 0;
    await Promise.all(runs.map(async ({ seed, command }, slot) => {
        const dir = join('.practice/hosted-rehearse/runecraft-ticks', `seed-${seed}`);
        mkdirSync(dir, { recursive: true });
        const run = Bun.spawn(command,
            { env: { ...process.env, BENCH_TRACE: dir, BENCH_OUT: join(dir, 'out.json'), BENCH_OUTPUT_DIR: join(dir, 'output'), BENCH_SLOT_BASE: String(slot * 8) }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
        if (code) { bad++; console.log(`seed=${seed} exit=${code}\n${out.slice(-1500)}\n${err.slice(-1500)}`); }
        const logs = join(dir, 'output');
        const report: string[] = [];
        for (const file of existsSync(logs) ? readdirSync(logs).filter(f => f.endsWith('.log')) : []) {
            const log = readFileSync(join(logs, file), 'utf8');
            report.push(`GAPS seed=${seed} ${[...log.matchAll(/^CRAFT .*?gap=(\d+)/gm)].map(m => m[1]).join(' ')}`, ...log.match(/^RESULT .*$/gm) ?? []);
        }
        for (const file of readdirSync(dir).filter(f => f.endsWith('.actions'))) report.push(...slowCrafts(readFileSync(join(dir, file), 'utf8')));
        console.log(report.join('\n'));
    }));
    process.exit(bad ? 1 : 0);
}

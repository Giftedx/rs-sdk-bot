// Practice measurement: the server's own lines for the trades and crafts at the Nature altar.
//
// bun scripts/measure/runecraft-ticks.ts [--seeds 7,9]   hosted: gh workflow run CI -f measure_script=scripts/measure/runecraft-ticks.ts
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const CASE = 'extra:runecraft-nature-altar';
/** Server ticks to print, from the third craft on. */
const SHOW_TICKS = 32;

/** Clicks and interactions of the crafting account and of the helpers that trade with it, one row a tick. */
export function craftRows(text: string, ticks = SHOW_TICKS): string[] {
    const lines = [...text.matchAll(/^t=(\d+) (\S+) (in|act) (.*)$/gm)].map(m => ({ t: +m[1]!, who: m[2]!, kind: m[3]!, rest: m[4]! }));
    const crafts = lines.filter(x => x.kind === 'act' && /op=APLOC1|op=OPLOC1/.test(x.rest) && /ran=true/.test(x.rest));
    const account = crafts[0]?.who, from = crafts[2]?.t ?? lines[0]?.t ?? 0;
    return lines
        .filter(x => x.t >= from && x.t < from + ticks)
        .filter(x => x.who === account || !/OpPlayer|NetworkPlayer/.test(x.rest))
        .map(x => `t=${x.t - from} ${x.who === account ? 'C' : `H${x.who.slice(-2)}`} ${x.kind} ${x.rest.slice(0, 210)}`);
}

if (import.meta.main) {
    const at = process.argv.indexOf('--seeds'), seeds = at > 0 ? process.argv[at + 1]!.split(',') : ['7', '9'];
    let bad = 0;
    await Promise.all(seeds.map(async (seed, slot) => {
        const dir = join('.practice/hosted-rehearse/runecraft-ticks', `seed-${seed}`);
        mkdirSync(dir, { recursive: true });
        const run = Bun.spawn(['bun', 'scripts/measure/aio-practice-bench.ts', `^${CASE}$`, '--seed', seed, '--parallel', '1', '--no-keep', '--force'],
            { env: { ...process.env, BENCH_TRACE: dir, BENCH_OUT: join(dir, 'out.json'), BENCH_OUTPUT_DIR: join(dir, 'output'), BENCH_SLOT_BASE: String(slot * 8) }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
        if (code) { bad++; console.log(`seed=${seed} exit=${code}\n${out.slice(-1500)}\n${err.slice(-1500)}`); }
        const logs = join(dir, 'output');
        const report: string[] = [];
        for (const file of existsSync(logs) ? readdirSync(logs).filter(f => f.endsWith('.log')) : []) {
            const log = readFileSync(join(logs, file), 'utf8');
            report.push(`GAPS seed=${seed} ${[...log.matchAll(/^CRAFT .*?gap=(\d+)/gm)].map(m => m[1]).join(' ')}`, ...log.match(/^RESULT .*$/gm) ?? []);
        }
        for (const file of readdirSync(dir).filter(f => f.endsWith('.actions'))) report.push(...craftRows(readFileSync(join(dir, file), 'utf8')));
        console.log(report.join('\n'));
    }));
    process.exit(bad ? 1 : 0);
}

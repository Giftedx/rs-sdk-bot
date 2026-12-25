// Prints the Iron Man runs as speedrun splits (tools/race-read.ts).
// Usage: bun tools/race.ts [account] [--lost] [--json] [--root=<checkout with the live files>]
// The dashboard server runs it with --json (packages/dashboard/server/state/plans.ts). tools/now.ts prints the same text.
import { join } from 'node:path';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { oneName, Refusal, runTool, toolArgs } from '../packages/core/src/known-name';
import { repoRoot } from '../packages/core/src/practice-paths';
import { costWithoutLuck, type FinishedRun, finishedSplits, LOST_ROWS, overallWords, type Race } from '../packages/planner/src/race-splits';
import { withKeptCounts } from '../scripts/ironman-live-run/stage-clock';
import { readRace } from './race-read';

const n = (v: number) => v.toLocaleString('en-US');
const signed = (v: number | null) => v === null ? '' : v === 0 ? '0' : `${v > 0 ? '+' : '-'}${n(Math.abs(v))}`;

const USAGE = `Usage: bun tools/race.ts [account] [--lost] [--json]
  no account  every live run: Overall forecast against rank 1, clock, stage, next boards
  account     all 22 splits of one run, live or finished
  --lost      the rows that cost each live run, or the named run, the most board ticks against our best clean passes.
              Drop luck does not count. Each line ends with the row id for tools/ironman-stage-review.ts
  --json      the data that the dashboard reads`;

/** An Overall time and what it is set against: `249,136: rank 1, 31,723 ticks ahead of rank 2 rival (280,859)`. */
const overallText = (race: Race, account: string, ticks: number, miss: number | null = null) => {
    const words = overallWords(race, account, ticks, miss ?? 0);
    return `${n(ticks)}${miss === null ? '' : `, give or take ${n(miss)}`}${words && `: ${words}`}`;
};
const splitLine = (mark: string, s: { label: string; ticks: number | null; delta: number | null }) =>
    `  ${mark} ${s.label.padEnd(12)} ${(s.ticks === null ? '-' : n(s.ticks)).padStart(9)} ${signed(s.delta).padStart(10)}`;

/** A finished run: its score, its Overall time against rank 1, and its 22 board times. Our best run is set against the next best. */
function finishedText(race: Race, f: FinishedRun): string {
    const own = f.account === race.best!.account, overall = f.times.overall!;
    const other = own ? race.finished.find(r => r.account !== f.account) ?? null : race.best;
    return [
        `${f.account}  finished  score ${n(f.score)} (${[...own ? ['our best'] : [], ...other ? [`${signed(f.score - other.score)} against ${other.account}`] : []].join(', ')})`,
        ...race.target ? [`  Overall at ${overallText(race, f.account, overall)}`] : [],
        ...finishedSplits(f, other).map(s => splitLine('x', s)),
    ].join('\n');
}

const named = <T extends { account: string }>(runs: readonly T[], name: string): T[] => runs.filter(r => r.account.toLowerCase() === name.toLowerCase());
const noRun = (race: Race, name: string) =>
    [`No run has the name ${name}. Live: ${race.runs.map(r => r.account).join(', ') || 'none'}. Finished: ${race.finished.map(f => f.account).join(', ') || 'none'}.`, ...race.faults].join('\n');

/** The rows that cost a run the most board ticks without drop luck, the most expensive first. `only` names one run, live or finished; else it is each live run. */
export function lostText(race: Race, only?: string): string {
    const runs = only ? named([...race.runs, ...race.finished], only) : race.runs;
    if (only && !runs.length) return noRun(race, only);
    const out = race.faults.map(f => `WARN ${f}`);
    if (!runs.length) out.push('No run is in play.');
    for (const { account, lost = [] } of runs) {
        out.push(`${account}  ${lost.length ? 'the rows that cost the most board ticks (ticks over our best clean pass, without drop luck, x open boards)' : 'no row took more ticks than our best clean pass'}`);
        const ranked = lost.toSorted((a, b) => costWithoutLuck(b) - costWithoutLuck(a));
        out.push(...ranked.slice(0, LOST_ROWS).map(l => `  ${n(costWithoutLuck(l)).padStart(9)}  ${l.title.padEnd(36)} ${n(l.ticks).padStart(6)} ticks, ${n(l.ticks - l.best)} over ${l.bestBy} (${n(l.best)})${l.luck ? `, ${n(l.luck)} of them drop luck` : ''}, ${l.open} boards open: ${l.row.replaceAll('+', ' ')}`));
        out.push(...ranked.slice(LOST_ROWS).filter(l => l.luck).map(l => `  Not in the list: ${l.title}, ${n(l.luck!)} of its ${n(l.ticks - l.best)} ticks over ${l.bestBy} are drop luck: ${l.row.replaceAll('+', ' ')}`));
    }
    if (race.gold) out.push(`The best clean pass of each row, all together: ${n(race.gold.ticks)} ticks. A row with no such pass is in no list: bun scripts/ironman-live-run/stage-table.ts <account> shows each stage`);
    return out.join('\n');
}

/** The runs as text. `only` names one account and prints all of its boards; else each run prints its next boards. */
export function raceText(race: Race, only?: string): string {
    const out: string[] = [];
    const over = only && named(race.finished, only)[0];
    if (over) return finishedText(race, over);
    const runs = only ? named(race.runs, only) : race.runs;
    if (only && !runs.length) return noRun(race, only);
    out.push(...race.faults.map(f => `WARN ${f}`));
    if (!runs.length) out.push('No run is in play.');
    for (const r of runs) {
        out.push(`${r.account}  ${r.state}  clock ${n(r.clock)}  boards ${r.done}/${r.splits.length}  score ${r.score === null ? 'not known' : n(r.score)}${r.delta === null ? '' : ` (${signed(r.delta)} against ${race.best!.account})`}`);
        const overall = r.splits.find(s => s.id === 'overall')!;
        if (overall.ticks !== null) out.push(`  Overall ${overall.state === 'done' ? 'at' : 'forecast at'} ${overallText(race, r.account, overall.ticks, r.miss)}`);
        if (r.source && overall.state !== 'done') out.push(`  row ticks from ${r.source}`);
        if (r.note) out.push(`  held: ${r.note}`);
        if (r.stage) {
            const s = r.stage;
            out.push(`  stage ${s.place}/${s.of}  ${s.title}  ${n(s.ticks)}${s.planned ? ` of ${n(s.planned)} ticks` : ' ticks'}${s.idlePct === null ? '' : `  idle ${s.idlePct}%`}`);
        }
        if (r.next.length) out.push(`  then  ${r.next.join(' | ')}`);
        out.push(...r.waiting.map(w => `  ${w}`));
        const splits = only ? r.splits : r.splits.filter(s => s.state !== 'done').slice(0, 4);
        for (const s of splits) {
            out.push(splitLine(s.state === 'done' ? 'x' : s.state === 'next' ? '>' : ' ', s));
        }
        out.push('');
    }
    if (race.finished.length) out.push(`Finished runs: ${race.finished.map(f => `${f.account} ${n(f.score)}`).join(', ')}`);
    return out.join('\n').trimEnd();
}

if (import.meta.main) {
    await runTool(() => {
        const args = toolArgs({ values: ['--root'], switches: ['--lost', '--json', '--help'] });
        if (args.has('--help')) return console.log(USAGE);
        const root = args.value('--root') ?? mainCheckout(repoRoot), now = Date.now();
        const race = withKeptCounts(join(repoRoot, '.practice', 'cache', 'stage-log-counts.json'), now, () => readRace(root, now));
        const runs = [...race.runs, ...race.finished], unknown = args.names.find(name => !named(runs, name).length);
        if (unknown) throw new Refusal(noRun(race, unknown));
        const account = oneName('run', args.names, runs.map(r => r.account));
        console.log(args.has('--json') ? JSON.stringify(race) : args.has('--lost') ? lostText(race, account) : raceText(race, account));
    });
}

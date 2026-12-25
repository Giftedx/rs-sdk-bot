// Prints the Iron Man runs as speedrun splits (tools/race-read.ts).
// Usage: bun tools/race.ts [account] [--lost] [--json] [--root=<checkout with the live files>]
// The dashboard server runs it with --json (packages/dashboard/server/state/plans.ts). tools/now.ts prints the same text.
import { join } from 'node:path';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { repoRoot } from '../packages/core/src/practice-paths';
import { type FinishedRun, finishedSplits, type Race } from '../packages/planner/src/race-splits';
import { withKeptCounts } from './live-rows';
import { readRace } from './race-read';

const n = (v: number) => v.toLocaleString('en-US');
const signed = (v: number | null) => v === null ? '' : v === 0 ? '0' : `${v > 0 ? '+' : '-'}${n(Math.abs(v))}`;

const USAGE = `Usage: bun tools/race.ts [account] [--lost] [--json]
  no account  every live run: Overall forecast against rank 1, clock, stage, next boards
  account     all 22 splits of one run, live or finished
  --lost      the rows that cost each live run, or the named run, the most board ticks against our best clean passes
  --json      the data that the dashboard reads`;

/** An Overall time against rank 1. A forecast is level with rank 1 while the difference is smaller than its usual miss. */
const against = (ticks: number, target: NonNullable<Race['target']>, miss = 0) => {
    const diff = ticks - target.ticks;
    return `${!diff || Math.abs(diff) < miss ? 'level with' : `${n(Math.abs(diff))} ticks ${diff < 0 ? 'ahead of' : 'behind'}`} rank 1 ${target.name} (${n(target.ticks)})`;
};
const splitLine = (mark: string, s: { label: string; ticks: number | null; delta: number | null }) =>
    `  ${mark} ${s.label.padEnd(12)} ${(s.ticks === null ? '-' : n(s.ticks)).padStart(9)} ${signed(s.delta).padStart(10)}`;

/** A finished run: its score, its Overall time against rank 1, and its 22 board times. */
function finishedText(race: Race, f: FinishedRun): string {
    const best = race.best!, overall = f.times.overall!;
    return [
        `${f.account}  finished  score ${n(f.score)} (${f.account === best.account ? 'our best' : `${signed(f.score - best.score)} against ${best.account}`})`,
        ...race.target ? [`  Overall at ${n(overall)}: ${against(overall, race.target)}`] : [],
        ...finishedSplits(f, best).map(s => splitLine('x', s)),
    ].join('\n');
}

const named = <T extends { account: string }>(runs: readonly T[], name: string): T[] => runs.filter(r => r.account.toLowerCase() === name.toLowerCase());
const noRun = (race: Race, name: string) =>
    [`No run has the name ${name}. Live: ${race.runs.map(r => r.account).join(', ') || 'none'}. Finished: ${race.finished.map(f => f.account).join(', ') || 'none'}.`, ...race.faults].join('\n');

/** The rows that cost a run the most board ticks, the most expensive first. `only` names one run, live or finished; else it is each live run. */
export function lostText(race: Race, only?: string): string {
    const runs = only ? named([...race.runs, ...race.finished], only) : race.runs;
    if (only && !runs.length) return noRun(race, only);
    const out = race.faults.map(f => `WARN ${f}`);
    if (!runs.length) out.push('No run is in play.');
    for (const { account, lost = [] } of runs) {
        out.push(`${account}  ${lost.length ? 'the rows that cost the most board ticks (ticks over our best clean pass x open boards)' : 'no row took more ticks than our best clean pass'}`);
        out.push(...lost.map(l => `  ${n(l.cost).padStart(9)}  ${l.title.padEnd(36)} ${n(l.ticks).padStart(6)} ticks, ${n(l.ticks - l.best)} over ${l.bestBy} (${n(l.best)}), ${l.open} boards open`));
    }
    if (race.gold) out.push(`The best clean pass of each row, all together: ${n(race.gold.ticks)} ticks`);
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
        if (overall.ticks !== null) out.push(`  Overall ${overall.state === 'done' ? 'at' : 'forecast at'} ${n(overall.ticks)}${r.miss === null ? '' : `, give or take ${n(r.miss)}`}${race.target ? `: ${against(overall.ticks, race.target, r.miss ?? 0)}` : ''}`);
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
    const args = process.argv.slice(2);
    if (args.some(a => a === '--help' || a === '-h')) { console.log(USAGE); process.exit(0); }
    const root = args.find(a => a.startsWith('--root='))?.slice('--root='.length) || mainCheckout(repoRoot);
    const now = Date.now(), account = args.find(a => !a.startsWith('--'));
    const race = withKeptCounts(join(repoRoot, '.practice', 'cache', 'stage-log-counts.json'), now, () => readRace(root, now));
    console.log(args.includes('--json') ? JSON.stringify(race) : args.includes('--lost') ? lostText(race, account) : raceText(race, account));
}

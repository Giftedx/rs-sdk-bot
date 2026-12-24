// Prints the live Iron Man runs as speedrun splits (scripts/ironman-live-run/race-read.ts).
// Usage: bun tools/race.ts [account] [--json] [--root=<checkout with the live files>]
// The dashboard server runs it with --json (packages/dashboard/server/state/plans.ts).
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { repoRoot } from '../packages/core/src/practice-paths';
import type { Race } from '../packages/planner/src/race-splits';
import { readRace } from '../scripts/ironman-live-run/race-read';

const n = (v: number) => v.toLocaleString('en-US');
const signed = (v: number | null) => v === null ? '' : v === 0 ? '0' : `${v > 0 ? '+' : '-'}${n(Math.abs(v))}`;

/** The runs as text. `only` names one account and prints all of its boards; else each run prints its next boards. */
export function raceText(race: Race, only?: string): string {
    const out: string[] = [];
    const runs = only ? race.runs.filter(r => r.account.toLowerCase() === only.toLowerCase()) : race.runs;
    if (only && !runs.length) return [`No live run has the name ${only}. Runs: ${race.runs.map(r => r.account).join(', ') || 'none'}.`, ...race.faults].join('\n');
    out.push(...race.faults.map(f => `WARN ${f}`));
    if (!runs.length) out.push('No run is in play.');
    for (const r of runs) {
        out.push(`${r.account}  ${r.state}  clock ${n(r.clock)}  boards ${r.done}/${r.splits.length}  score ${r.score === null ? 'not known' : n(r.score)}${r.delta === null ? '' : ` (${signed(r.delta)} against ${race.best!.account})`}`);
        const o = r.splits.find(s => s.id === 'overall');
        if (race.target && r.toBeat !== null) out.push(`  Overall ${o!.state === 'done' ? 'at' : 'forecast at'} ${n(o!.ticks!)}: ${n(Math.abs(r.toBeat))} ticks ${r.toBeat < 0 ? 'ahead of' : 'behind'} rank 1 ${race.target.name} (${n(race.target.ticks)})`);
        if (r.note) out.push(`  held: ${r.note}`);
        if (r.stage) {
            const s = r.stage;
            out.push(`  stage ${s.place}/${s.of}  ${s.title}  ${n(s.ticks)}${s.planned ? ` of ${n(s.planned)} ticks` : ' ticks'}${s.idlePct === null ? '' : `  idle ${s.idlePct}%`}`);
        }
        if (r.next.length) out.push(`  then  ${r.next.join(' | ')}`);
        const splits = only ? r.splits : r.splits.filter(s => s.state !== 'done').slice(0, 4);
        for (const s of splits) {
            const mark = s.state === 'done' ? 'x' : s.state === 'next' ? '>' : ' ';
            out.push(`  ${mark} ${s.label.padEnd(12)} ${(s.ticks === null ? '-' : n(s.ticks)).padStart(9)} ${signed(s.delta).padStart(10)}`);
        }
        out.push('');
    }
    if (race.finished.length) out.push(`Finished runs: ${race.finished.map(f => `${f.account} ${n(f.score)}`).join(', ')}`);
    return out.join('\n').trimEnd();
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const root = args.find(a => a.startsWith('--root='))?.slice('--root='.length) || mainCheckout(repoRoot);
    const race = readRace(root, Date.now());
    console.log(args.includes('--json') ? JSON.stringify(race) : raceText(race, args.find(a => !a.startsWith('--'))));
}

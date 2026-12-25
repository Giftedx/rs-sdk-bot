// The `ironman` lines of tools/now.ts, from the rows of tools/live-rows.ts and one read of the race (tools/race-read.ts).
import { finishedAccounts, type Race } from '../packages/planner/src/race-splits';
import { readIronmanBoards } from './ironman-boards';
import { readIronmanRows, type IronmanRow } from './live-rows';
import { raceText } from './race';
import { readRace } from './race-read';

// live-runner.ts STAGE_OVERRUN_FACTOR: a stage past this many times its planner ticks is an overrun.
export const OVERRUN_FACTOR = 2;

type Lines = { lines: string[]; alerts: string[] };

/** The line of a run with every board complete: its Overall time and its rank. Null for a run with an open board. */
function finishedLine(race: Race | null, account: string): string | null {
    const f = race?.finished.find(x => x.account === account);
    if (f) return `ironman ${account} finished ${f.times.overall!.toLocaleString('en-US')}, ${f.rank ? `rank ${f.rank}` : 'not on the Iron Man boards'}`;
    // The receipts show the last board before the hiscores do.
    const run = race?.runs.find(r => r.account === account && r.state === 'done');
    return run ? `ironman ${account} finished ${run.splits.find(s => s.id === 'overall')!.ticks!.toLocaleString('en-US')}, rank not known yet` : null;
}

/**
 * One `ironman` line for each run, the splits of the runs in play in the words of tools/race.ts, and the alerts: an
 * account offline with no runner and no hold, and a stage overrun. A finished run has its one line and no alert.
 */
export function ironmanLines(rows: readonly IronmanRow[], race: Race | null = null): Lines {
    const lines: string[] = [];
    const offline: string[] = [], over: string[] = [];
    for (const r of rows) {
        const finished = finishedLine(race, r.account);
        if (finished) { lines.push(finished); continue; }
        const parts: string[] = [];
        parts.push(r.online ? 'online' : `OFFLINE${r.seenAgoMs === null ? ' (no status file)' : ` ${ageText(r.seenAgoMs)}`}`);
        parts.push(r.runner === null ? 'runner not known' : r.runner ? 'runner up' : 'no runner');
        // The race knows the usual ticks of the row. The planner's number is another budget, so it stands only without one.
        const usual = race?.runs.find(x => x.account === r.account)?.stage?.planned, planned = usual ?? r.planned;
        if (r.stage) {
            const t = r.tail;
            let stage = `${r.stage.stage} ${r.stage.status}`;
            if (t && t.stage === r.stage.stage) {
                const ticks = Math.max(t.ticks, r.stageTicks ?? 0);
                stage += `, ${t.partial ? '>=' : ''}${ticks}`;
                if (planned) {
                    const ratio = ticks / planned;
                    stage += ` of ${planned} ${usual ? 'expected' : 'plan'} ticks (${ratio.toFixed(1)}x)`;
                    if (ratio > OVERRUN_FACTOR) over.push(`${r.account} ${r.stage.stage} ${ratio.toFixed(1)}x`);
                } else stage += ' ticks (no plan ticks for the row)';
                if (t.idlePct !== null) stage += `, idle ${t.idlePct}%`;
            }
            parts.push(stage);
        } else parts.push('no stage started');
        if (r.done) parts.push('run done');
        if (r.hold) parts.push(`held: ${r.hold}`);
        lines.push(`ironman ${r.account} ${parts.join(', ')}`);
        if (!r.online && r.runner === false && !r.hold && !r.done) offline.push(r.account);
    }
    const runs = race?.runs.filter(r => r.state !== 'done') ?? [];
    if (race && (runs.length || race.faults.length)) lines.push(...raceText({ ...race, finished: [], runs }).split('\n'));
    const alerts: string[] = [];
    if (offline.length) alerts.push(`ironman offline with no runner and no stop file (${offline.join(', ')})`);
    if (over.length) alerts.push(`ironman stage over ${OVERRUN_FACTOR}x plan (${over.join(', ')})`);
    return { lines, alerts };
}

/** The Iron Man lines of tools/now.ts from one read of the race, so no two lines disagree. `finished` has the accounts with every board complete. */
export function ironmanReport(main: string, runnerAccounts: ReadonlySet<string> | null, now: number): { ironman: Lines | null; ironmanBoards: Lines | null; finished: Set<string> } {
    const race = readRace(main, now);
    let ironman: Lines | null = null;
    try { ironman = ironmanLines(readIronmanRows(main, runnerAccounts, now), race); } catch { /* the runs print as not known */ }
    return { ironman, ironmanBoards: readIronmanBoards(main, now, race), finished: finishedAccounts(race) };
}

function ageText(ms: number): string {
    const s = Math.max(0, ms) / 1000;
    if (s < 90) return `${Math.round(s)} s`;
    if (s < 5400) return `${Math.round(s / 60)} min`;
    return `${(s / 3600).toFixed(1)} h`;
}

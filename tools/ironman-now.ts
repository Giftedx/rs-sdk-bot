// The `ironman` lines of tools/now.ts, from the rows of scripts/ironman-live-run/live-rows.ts.
import type { IronmanRow } from '../scripts/ironman-live-run/live-rows';

export * from '../scripts/ironman-live-run/live-rows';
// live-runner.ts STAGE_OVERRUN_FACTOR: a stage past this many times its planner ticks is an overrun.
export const OVERRUN_FACTOR = 2;

/** One `ironman` line for each run, and the alerts: an account offline with no runner and no hold, and a stage overrun. */
export function ironmanLines(rows: readonly IronmanRow[]): { lines: string[]; alerts: string[] } {
    const lines: string[] = [];
    const offline: string[] = [], over: string[] = [];
    for (const r of rows) {
        const parts: string[] = [];
        parts.push(r.online ? 'online' : `OFFLINE${r.seenAgoMs === null ? ' (no status file)' : ` ${ageText(r.seenAgoMs)}`}`);
        parts.push(r.runner === null ? 'runner not known' : r.runner ? 'runner up' : 'no runner');
        if (r.stage) {
            const t = r.tail;
            let stage = `${r.stage.stage} ${r.stage.status}`;
            if (t && t.stage === r.stage.stage) {
                const ticks = Math.max(t.ticks, r.stageTicks ?? 0);
                stage += `, ${t.partial ? '>=' : ''}${ticks}`;
                if (r.planned) {
                    const ratio = ticks / r.planned;
                    stage += ` of ${r.planned} plan ticks (${ratio.toFixed(1)}x)`;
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
    const alerts: string[] = [];
    if (offline.length) alerts.push(`ironman offline with no runner and no stop file (${offline.join(', ')})`);
    if (over.length) alerts.push(`ironman stage over ${OVERRUN_FACTOR}x plan (${over.join(', ')})`);
    return { lines, alerts };
}

function ageText(ms: number): string {
    const s = Math.max(0, ms) / 1000;
    if (s < 90) return `${Math.round(s)} s`;
    if (s < 5400) return `${Math.round(s / 60)} min`;
    return `${(s / 3600).toFixed(1)} h`;
}

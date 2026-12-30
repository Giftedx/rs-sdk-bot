// The rows of a practice route that ran again after a failure for which the live run stops. A play with drops enters a
// failed row again by itself. The live runner does that only for the failures that its own rules name
// (stage-receipt.ts, contested-defer.ts), so this module asks those rules and holds none.
import { isRowContested } from '../ironman-live-run/contested-defer';
import { isTransientStageFailure, stallRerunsOf } from '../ironman-live-run/stage-receipt';

export interface LiveStop { row: string; /** Counts from 1. */ entry: number; result: string }

/** The log line of one stop, after a route and in the qualification error. */
export const liveStopLine = (seed: number, stop: LiveStop): string => `ROUTE_LIVE_STOP ${JSON.stringify({ seed, ...stop })}`;

/** Each failed entry of a row in `log` that a later entry follows and for which the live run waits for a person. */
export function liveStops(log: string): LiveStop[] {
    // The lines of an earlier entry have a prefix (cut-row.ts firstEntryLine).
    const parts = log.replace(/^CUT1\| /gm, '').split(/^(?=PLAN_ROW_START \{)/m).filter(p => p.startsWith('PLAN_ROW_START {'));
    const entries = parts.map(text => ({ text, ...JSON.parse(/^PLAN_ROW_START (\{.*\})\r?$/m.exec(text)![1]!) as { stage: string; row: string } }));
    const seen = new Map<string, number>(), reruns = new Map<string, number>(), stops: LiveStop[] = [];
    entries.forEach(({ text, stage, row }, i) => {
        const entry = (seen.get(stage) ?? 0) + 1;
        seen.set(stage, entry);
        if (!entries.slice(i + 1).some(e => e.stage === stage)) return;
        // Only this line ends a stage with a failure. plan-row-live.ts also prints the text of a failure that the row handled,
        // inside its own line, and a planned drop has no such line.
        if (!/^\[run-module\] Stage failed: /m.test(text)) return;
        if (isRowContested(text) || isTransientStageFailure(1, text)) return;
        const allowed = stallRerunsOf(1, text), key = `${stage}:${allowed}`, used = reruns.get(key) ?? 0;
        if (used < allowed) { reruns.set(key, used + 1); return; }
        stops.push({ row, entry, result: (text.match(/^RESULT fail .*$/gm)?.at(-1) ?? 'no RESULT line').slice(0, 200) });
    });
    return stops;
}

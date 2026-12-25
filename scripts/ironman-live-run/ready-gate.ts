// The ready gate of an Iron Man run (live-runner.ts --ready-only). A run with the flag plays only the stages of its
// account's order before the first stage whose plan row is not in ready-rows.json, and stops there logged out. A row is
// ready when its stage review is done: the fixes merged and deployed, a practice run of the row passed the code check
// (tools/ironman-stage-review.ts --measure, READY_ROW), and the reviewer recorded why its method is the best measured
// option. Only the coordinating session writes rows to the file.
//
// ready-rows.json: { "about": "...", "rows": { "<plan row id>": { "reviews": ["#<PR>", ...], "practice": "<proof>", "method": "<evidence>", "note"?: "..." } } }
//   reviews   the merged review PRs of the row (one or more, each "#<number>")
//   practice  where the passing practice run is: a hosted run id and seed, or a bench case result
//   method    the evidence that the method (tool, gear, site, order) is the best measured option for the ticks above the
//             floor that code cannot cut: server chance timers, combat hit rolls
// An account whose order has cuts (ironman-seeds.json) plays some rows in another way than the reviewed one. It also needs
// "orders": { "<account>": { "practice": "<a whole practice route of the account, qualified on three seeds>", "cuts": [...] } }
// with the cuts that it plays. Without it the run stops before the first row that the cuts or the row order change.
// A stop at the gate is a normal end: the runner prints READY_STOP and RESULT ok, exits 0, and the swarm's supervisor
// ends the job as done (packages/practice/src/supervise.ts). The account waits logged out. When a later ready-rows.json
// holds the stop row, the swarm starts the job again (packages/fleet/src/swarm-stop.ts startable).
import { join, resolve } from 'node:path';
import { READY_ONLY_FLAG, loadReadyRows as loadReadyRowsFile, parseReadyRows, type ReadyOrder, type ReadyRow } from '../../packages/core/src/ironman-ready-rows';
import { stageRowId } from '../../packages/core/src/tick-record';

export { READY_ONLY_FLAG, parseReadyRows, type ReadyRow };
export const READY_ROWS_FILE = resolve(import.meta.dir, 'ready-rows.json');

/** The ready rows of the run's ready-rows.json (ironman-ready-rows.ts loadReadyRows). */
export const loadReadyRows = (file = READY_ROWS_FILE): Map<string, ReadyRow | ReadyOrder> => loadReadyRowsFile(file);

export { stageRowId };

/** `row` is what the ready list lacks: the row, or the key of the account's own order (readyOrderKey). */
export interface ReadyStop { stage: string; row: string; index: number }

/**
 * The stages a --ready-only run plays: those before the first stage whose row is not ready, in order. `stop` names that
 * stage, or is null when every stage is ready. `own` holds the key and the changed rows of an order with cuts (cutOrder).
 */
export function readyCut<T extends { id: string }>(plan: readonly T[], ready: ReadonlyMap<string, unknown>, own?: { key: string; rows: ReadonlySet<string> }): { run: T[]; stop: ReadyStop | null } {
    const missing = (row: string) => (!ready.has(row) ? row : own?.rows.has(row) && !ready.has(own.key) ? own.key : undefined);
    const index = plan.findIndex(s => missing(stageRowId(s.id)));
    if (index < 0) return { run: [...plan], stop: null };
    return { run: plan.slice(0, index), stop: { stage: plan[index]!.id, row: missing(stageRowId(plan[index]!.id))!, index } };
}

/** The lines a ready stop prints last: a READY_STOP record and the RESULT ok that ends the swarm job as done. */
export function readyStopLines(stop: ReadyStop, played: number): string[] {
    const file = join('scripts', 'ironman-live-run', 'ready-rows.json').replace(/\\/g, '/');
    return [
        `READY_STOP ${JSON.stringify({ stage: stop.stage, row: stop.row, played })}`,
        `RESULT ok ready-stop before ${stop.stage}: row ${stop.row} is not in ${file}; ${played} ready stage(s) played, logged out`,
    ];
}

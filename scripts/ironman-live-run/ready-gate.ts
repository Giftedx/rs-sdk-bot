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
// A stop at the gate is a normal end: the runner prints READY_STOP and RESULT ok, exits 0, and the swarm's supervisor
// ends the job as done (packages/practice/src/supervise.ts), so no restart and no login follows.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stageRowId } from '../../packages/core/src/tick-record';

export const READY_ONLY_FLAG = '--ready-only';
export const READY_ROWS_FILE = resolve(import.meta.dir, 'ready-rows.json');

export interface ReadyRow {
    reviews: string[];
    practice: string;
    method: string;
    note?: string;
}

/** The ready rows of a ready-rows.json text. A malformed file throws: the gate fails closed before any login. */
export function parseReadyRows(text: string, file = 'ready-rows.json'): Map<string, ReadyRow> {
    let json: unknown;
    try { json = JSON.parse(text); } catch (e) { throw Error(`${file}: not JSON: ${e instanceof Error ? e.message : String(e)}`); }
    const rows = (json as { rows?: unknown } | null)?.rows;
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw Error(`${file}: expected an object "rows" keyed by plan row id`);
    const out = new Map<string, ReadyRow>();
    for (const [row, value] of Object.entries(rows as Record<string, unknown>)) {
        const v = value as Partial<ReadyRow> | null;
        if (!/^[a-z0-9][a-z0-9-]*$/.test(row)) throw Error(`${file}: row id ${JSON.stringify(row)} is not a plan row id (lower case, digits and -)`);
        if (!v || typeof v !== 'object') throw Error(`${file}: row ${row}: expected an object`);
        if (!Array.isArray(v.reviews) || v.reviews.length === 0 || !v.reviews.every(r => typeof r === 'string' && /^#\d+$/.test(r))) {
            throw Error(`${file}: row ${row}: "reviews" must list one or more review PRs as "#<number>"`);
        }
        if (typeof v.practice !== 'string' || !v.practice.trim()) throw Error(`${file}: row ${row}: "practice" must name the practice proof`);
        if (typeof v.method !== 'string' || !v.method.trim()) throw Error(`${file}: row ${row}: "method" must name the evidence that the method is the best measured option`);
        if (v.note !== undefined && typeof v.note !== 'string') throw Error(`${file}: row ${row}: "note" must be text`);
        out.set(row, { reviews: v.reviews, practice: v.practice, method: v.method, ...(v.note !== undefined ? { note: v.note } : {}) });
    }
    return out;
}

export function loadReadyRows(file = READY_ROWS_FILE): Map<string, ReadyRow> {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch (e) { throw Error(`${READY_ONLY_FLAG}: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`); }
    return parseReadyRows(text, file);
}

export { stageRowId };

export interface ReadyStop { stage: string; row: string; index: number }

/**
 * The stages a --ready-only run plays: those before the first stage whose row is not ready, in order. `stop` names that
 * stage, or is null when every stage is ready.
 */
export function readyCut<T extends { id: string }>(plan: readonly T[], ready: ReadonlyMap<string, unknown>): { run: T[]; stop: ReadyStop | null } {
    const index = plan.findIndex(s => !ready.has(stageRowId(s.id)));
    if (index < 0) return { run: [...plan], stop: null };
    return { run: plan.slice(0, index), stop: { stage: plan[index]!.id, row: stageRowId(plan[index]!.id), index } };
}

/** The lines a ready stop prints last: a READY_STOP record and the RESULT ok that ends the swarm job as done. */
export function readyStopLines(stop: ReadyStop, played: number): string[] {
    const file = join('scripts', 'ironman-live-run', 'ready-rows.json').replace(/\\/g, '/');
    return [
        `READY_STOP ${JSON.stringify({ stage: stop.stage, row: stop.row, played })}`,
        `RESULT ok ready-stop before ${stop.stage}: row ${stop.row} is not in ${file}; ${played} ready stage(s) played, logged out`,
    ];
}

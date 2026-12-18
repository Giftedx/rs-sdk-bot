// The ready list of the Iron Man runs: scripts/ironman-live-run/ready-rows.json, the plan rows whose stage review is
// done (scripts/ironman-live-run/ready-gate.ts has the file format). The --ready-only live-runner reads it before its
// first login, and the swarm reads it to start a job again that stopped logged out before a row that was not ready.
// Both use this one reader, so a row is ready for the swarm only when it is ready for the runner.
import { readFileSync, statSync } from 'node:fs';

export const READY_ONLY_FLAG = '--ready-only';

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

export function loadReadyRows(file: string): Map<string, ReadyRow> {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch (e) { throw Error(`${READY_ONLY_FLAG}: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`); }
    return parseReadyRows(text, file);
}

/** The stop of a ready-stop RESULT line (ready-gate.ts readyStopLines), or undefined. */
export function readyStopOf(result: string | undefined): { stage: string; row: string } | undefined {
    const m = /^RESULT ok ready-stop before (\S+): row (\S+) is not in /.exec(result?.trim() ?? '');
    return m ? { stage: m[1]!, row: m[2]! } : undefined;
}

/**
 * A check that a row is in the ready list at `file`. It reads the file again only when its modified time changes. A
 * missing or malformed file makes every row not ready (the gate fails closed), and `onError` gets the reason once for
 * each file time.
 */
export function readyRowCheck(file: string, onError?: (why: string) => void): (row: string) => boolean {
    let seen: { mtimeMs: number; rows: ReadonlySet<string> } | undefined;
    let failedAt: number | undefined;
    return row => {
        let mtimeMs = -1;
        try {
            mtimeMs = statSync(file).mtimeMs;
            if (seen?.mtimeMs !== mtimeMs) seen = { mtimeMs, rows: new Set(loadReadyRows(file).keys()) };
            return seen.rows.has(row);
        } catch (e) {
            seen = undefined;
            if (failedAt !== mtimeMs) { failedAt = mtimeMs; onError?.(e instanceof Error ? e.message : String(e)); }
            return false;
        }
    };
}

// What the hiscores said at the last read, kept over a restart of the server in .practice/rank-latest.json: the ranks and
// the Iron Man status of our accounts, and the first rows of each board. A new server shows them at once, each with the
// time of its own read, and asks again only for what is due.
import { readFileSync } from 'node:fs';
import { createCoalescedAtomicWriter } from '../core/src/atomic-file';

/** Reads by account or board name. `at` is the time of the read. */
type Reads = Readonly<Record<string, Map<string, { at: number }>>>;
// The server reads each account and board many times a day, so an entry this old is of an account that left the fleet.
const KEEP_MS = 7 * 86_400_000;

/** Fills `maps` from the file. Returns the function that writes them, which does nothing while no read changed them. */
export function keptReads(file: string, maps: Reads, opts: { readOnly?: boolean; now?: number } = {}): () => void {
    const now = opts.now ?? Date.now();
    let saved = '';
    try {
        saved = readFileSync(file, 'utf8');
        const doc = JSON.parse(saved) as Record<string, Record<string, { at: number }>>;
        for (const [key, map] of Object.entries(maps)) for (const [name, entry] of Object.entries(doc[key] ?? {})) {
            if (entry.at <= now && now - entry.at < KEEP_MS) map.set(name, entry);
        }
    } catch { /* no file, or a damaged one: the first pass reads everything */ }
    if (opts.readOnly) return () => {};
    const writer = createCoalescedAtomicWriter(file, { onError: e => console.error(`ranks not kept: ${String(e)}`) });
    return () => {
        const text = JSON.stringify(Object.fromEntries(Object.entries(maps).map(([key, map]) => [key, Object.fromEntries(map)])));
        if (text !== saved) writer.schedule(saved = text);
    };
}

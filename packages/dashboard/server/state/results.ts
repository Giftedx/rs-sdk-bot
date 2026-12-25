import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { failLoops, LOOP_WINDOW_MS } from '../../../core/src/fail-loops';
import { LEASE_MAX_AGE_MS, SIDE_NAME } from '../../../core/src/fleet';
import { append, FILES, MAIN, practice, root, scanJsonl, type Status } from '../config';

// ---------- RESULT lines: every new result a status file shows, with pass/fail streaks per script ----------
type Res = { at: number; name: string; goal: string; ok: boolean; text: string; started?: number };
const RESULT_KEEP = 5000;
const MAX_TRACKED_ACCOUNTS = 1024;
const allResults: Res[] = [];
const died = (text: string) => /\bdied=true\b/.test(text) || /\bdied (?!=)/.test(text);
// Per account, the newest result and the newest death. They do not drop out of the 300-row list when practice runs
// fill it (three live farmer deaths vanished from the page that way). Cap maps with LRU eviction so ephemeral
// practice accounts from historical results.jsonl do not accumulate tens of thousands of entries in RAM.
const lastResult = new Map<string, { text: string; started?: number }>(), newestRes = new Map<string, Res>(), newestDeath = new Map<string, Res>();
function capMap<V>(map: Map<string, V>, limit: number) {
    if (map.size > limit) map.delete(map.keys().next().value!);
}
const noteRes = (r: Res) => {
    const lower = r.name.toLowerCase();
    if (lastResult.has(lower)) lastResult.delete(lower);
    const key = r.name.toLowerCase(); lastResult.set(key, { text: r.text, started: r.started });
    if (newestRes.has(key)) newestRes.delete(key); newestRes.set(key, r);
    if (died(r.text)) { if (newestDeath.has(key)) newestDeath.delete(key); newestDeath.set(key, r); }
    capMap(lastResult, MAX_TRACKED_ACCOUNTS);
    capMap(newestRes, MAX_TRACKED_ACCOUNTS);
    capMap(newestDeath, MAX_TRACKED_ACCOUNTS);
};
// Stream the last 100,000 rows without holding all 100,000 parsed objects or the temporary ring in module scope; keep only the newest RESULT_KEEP.
(() => {
    const ring = new Array<Res>(RESULT_KEEP);
    let ringCount = 0;
    scanJsonl<Res>(FILES.results, 100_000, r => {
        noteRes(r);
        ring[ringCount % RESULT_KEEP] = r;
        ringCount++;
    });
    if (ringCount <= RESULT_KEEP) {
        for (let i = 0; i < ringCount; i++) allResults.push(ring[i]!);
    } else {
        const start = ringCount % RESULT_KEEP;
        for (let i = 0; i < RESULT_KEEP; i++) allResults.push(ring[(start + i) % RESULT_KEEP]!);
    }
    if (ringCount > 1000) Bun.gc(true);
})();
const results: Res[] = allResults.slice(-300).reverse();
function trackResult(s: Status) {
    const text = String(s.result ?? '');
    // Two runs can end with the same text: the run start tells them apart.
    const last = lastResult.get(s.name.toLowerCase()), started = typeof s.started === 'number' ? s.started : undefined;
    if (!text || (last?.text === text.slice(0, 240) && (last.started === undefined || started === undefined || last.started === started))) return;
    const r: Res = { started, at: s.at, name: s.name, goal: String(s.goal ?? '').replace(/\.ts$/, ''), ok: /^ok\b/.test(text), text: text.slice(0, 240) };
    noteRes(r);
    allResults.push(r);
    if (allResults.length > RESULT_KEEP) allResults.splice(0, allResults.length - RESULT_KEEP);
    results.unshift(r);
    results.length = Math.min(results.length, 300);
    append(FILES.results, r);
}
function scripts() {
    const by = new Map<string, Res[]>();
    // A swarm run reports its job's goal text, a hand run its script name: count both under the script.
    const key = (g: string) => /^gold farm/i.test(g) ? 'goldfarm' : /^food chain: fish/i.test(g) ? 'fishcook' : /^food chain: courier/i.test(g) ? 'foodcourier' : g;
    for (const r of results) { const k = key(r.goal), l = by.get(k) ?? []; l.push(r); by.set(k, l); }
    return [...by].map(([goal, l]) => {
        let streak = 0;
        for (const r of l) { if (r.ok === l[0]!.ok) streak++; else break; }
        return { goal, runs: l.length, ok: l.filter(r => r.ok).length, streak, streakOk: l[0]!.ok, last: l[0]!.at, recent: l.slice(0, 12).map(r => r.ok) };
    }).sort((a, b) => b.last - a.last);
}

type LeaseDiagnostic = { side: string; host: string | null; pid: number | null; at: number | null; ageMs: number | null; stale: boolean | null; retired?: boolean };
// A side with no lease write for this long runs no controller any more. It is history, not a fault to look at.
const LEASE_RETIRED_MS = 7 * 86_400_000;
function readLeaseDiagnostics(dir: string, now: number): LeaseDiagnostic[] {
    if (!existsSync(dir)) return [];
    try {
        return readdirSync(dir)
            .filter(f => f.endsWith('.json') && SIDE_NAME.test(f.slice(0, -5)))
            .sort()
            .map(file => {
                const side = file.slice(0, -5);
                try {
                    const row = JSON.parse(readFileSync(join(dir, file), 'utf8'));
                    if (row?.side !== side) return { side, host: null, pid: null, at: null, ageMs: null, stale: null };
                    const pid = Number.isSafeInteger(row.pid) && row.pid > 0 ? row.pid : null;
                    const at = Number.isSafeInteger(row.at) && row.at > 0 && row.at <= now ? row.at : null;
                    const host = typeof row.host === 'string' && row.host.trim() ? row.host.trim() : null;
                    const ageMs = at !== null ? now - at : null;
                    return { side, host, pid, at, ageMs, stale: ageMs !== null ? ageMs >= LEASE_MAX_AGE_MS : null };
                } catch {
                    return { side, host: null, pid: null, at: null, ageMs: null, stale: null };
                }
            });
    } catch { return []; }
}
let leaseDiagCache: { dir: string; at: number; leases: LeaseDiagnostic[] } | null = null;
let failLoopsCache: { len: number; head: Res | undefined; tail: Res | undefined; at: number; loops: ReturnType<typeof failLoops> } | null = null;
function fleetDiagnostics(now: number) {
    const syncedLeases = join(FILES.fleet, 'leases'), localLeases = join(root, 'fleet', 'leases');
    const leaseDir = existsSync(syncedLeases) ? syncedLeases : localLeases;
    if (!leaseDiagCache || leaseDiagCache.dir !== leaseDir || now < leaseDiagCache.at || now - leaseDiagCache.at >= 5_000) {
        leaseDiagCache = { dir: leaseDir, at: now, leases: readLeaseDiagnostics(leaseDir, now) };
    }
    const leases = leaseDiagCache.leases
        .map(l => ({ ...l, ageMs: l.at !== null ? now - l.at : null, stale: l.at !== null ? now - l.at >= LEASE_MAX_AGE_MS : null, retired: l.at !== null && now - l.at >= LEASE_RETIRED_MS }));
    const head = allResults[0];
    const tail = allResults.length ? allResults[allResults.length - 1] : undefined;
    if (
        !failLoopsCache ||
        failLoopsCache.len !== allResults.length ||
        failLoopsCache.head !== head ||
        failLoopsCache.tail !== tail ||
        now < failLoopsCache.at ||
        now - failLoopsCache.at >= 5_000
    ) {
        const mainLower = MAIN.toLowerCase();
        const cutoff = now - LOOP_WINDOW_MS;
        const recent = allResults.filter(r => r.at >= cutoff && r.name.toLowerCase() !== mainLower);
        failLoopsCache = { len: allResults.length, head, tail, at: now, loops: failLoops(recent, now) };
    }
    return {
        at: now,
        windowMs: LOOP_WINDOW_MS,
        leaseMaxAgeMs: LEASE_MAX_AGE_MS,
        failLoops: failLoopsCache.loops,
        leases,
    };
}

export {
    died,
    fleetDiagnostics,
    newestDeath,
    newestRes,
    results,
    scripts,
    trackResult,
};

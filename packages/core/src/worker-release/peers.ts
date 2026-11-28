// Runtime worker release enforcement, live cohort compatibility checks, and peer lifecycle closure rules.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isLocalServer } from '../localserver';
import { lifecycleRootForRead, liveRoot, statusReadDirs } from '../practice-paths';
import { commandLine, laterProcessHolds, processInfoBatchAsync, processStartTimes, type ProcessTableInfo } from '../proc';
import { listAttemptsSince, readAttemptReceiptById, readLogoutProof, resolveLifecycleRoot, type LogoutProof } from '../session-lifecycle';
import { COMPUTE_WORKER_URL } from './compute-worker';
import { root, type ReleaseMemo } from './paths';
import { cachedReleaseFor, cachedReleaseForAsync, onForgetReleaseMemory, releaseEntries } from './revision';

void COMPUTE_WORKER_URL;

const POOL_RELEASE_CACHE_TTL_MS = 3_000;
const STATUS_READ_BATCH = 32;
const peerStatusCache = new Map<string, { at: number; rows: { dir: string; row: any }[] }>();
const standingCache = new Map<string, { mtimeMs: number; size: number; accounts: Set<string> }>();

onForgetReleaseMemory(() => {
    peerStatusCache.clear();
    standingCache.clear();
});

function attemptTimestampFloor(attemptId: string): number {
    const raw = Number(attemptId.slice(0, 13));
    return Number.isFinite(raw) && raw > 0 ? Math.max(0, raw - 1_000) : 0;
}

// The pin must equal the current release of the process's WORKER_ENTRY, or the launch release when it has none.
export function assertWorkerRelease(
    env: Record<string, string | undefined> = process.env,
    base = root,
    _memo: ReleaseMemo = new Map(),
    opts: { ttlMs?: number; now?: number } = {},
): string {
    const pin = env.WORKER_RELEASE;
    if (!pin || !/^[a-f0-9]{64}$/.test(pin)) throw Error('no worker progress: release pin missing; live starts paused');
    if (cachedReleaseFor(releaseEntries(env.WORKER_ENTRY), base, opts) !== pin) throw Error('no worker progress: release source changed; live starts paused');
    return pin;
}

// Non-blocking sibling of assertWorkerRelease for host pool loops: verifies release stamps asynchronously and
// offloads cold AST/digest recomputation to an ephemeral Worker thread.
export async function assertWorkerReleaseAsync(
    env: Record<string, string | undefined> = process.env,
    base = root,
    _memo: ReleaseMemo = new Map(),
    opts: { ttlMs?: number; now?: number } = {},
): Promise<string> {
    const pin = env.WORKER_RELEASE;
    if (!pin || !/^[a-f0-9]{64}$/.test(pin)) throw Error('no worker progress: release pin missing; live starts paused');
    if (await cachedReleaseForAsync(releaseEntries(env.WORKER_ENTRY), base, opts) !== pin) {
        throw Error('no worker progress: release source changed; live starts paused');
    }
    return pin;
}

// A standing peer runs the source its swarm pinned at start and is exempt from release equality, like its own start
// (assertLiveWorkerRelease). It must be an account a standing job in swarm.json names, carry a revision, and have no
// run id. Any other unfinished peer on another release (a manual session, a managed run) is incompatible.
export function standingPeer(row: any, standingAccounts: ReadonlySet<string>): boolean {
    return typeof row?.name === 'string' && standingAccounts.has(row.name.toLowerCase()) && row.coordinatorRunId == null
        && typeof row.workRevision === 'string' && /^[a-f0-9]{64}$/.test(row.workRevision);
}
// current gives a peer's current release; assertLiveWorkerRelease uses the release of the peer's own workEntry.
export function assertCompatibleWorkers(pin: string, server: string, statuses: readonly any[], now = Date.now(), closed: (row: any) => boolean = () => false, standing: (row: any) => boolean = () => false, current: (row: any) => string = () => pin): void {
    const unfinished = openPeerRows(server, statuses, now, closed);
    if (unfinished.some(s => unknownPeerRow(s, now)))
        throw Error('no worker progress: release peer state unknown; verify offline before rollout');
    if (unfinished.some(s => !standing(s) && s.workRevision !== current(s)))
        throw Error('no worker progress: active legacy/different release; wait offline for coordinated rollout');
}
// A live session's row beats every 5 s (status.ts statusHeartbeatMs); a row older than PEER_STALE_MS names a peer whose
// state the gate does not know.
export const PEER_STALE_MS = 30_000;
// The server forces the logout of a client that sent no bytes for 1000 ticks, 400 s at its 400 ms tick (engine World.ts
// TIMEOUT_NO_RESPONSE), whatever the state of its socket. A session's status row beats on the same event loop that
// sends the client's packets, so a row silent for that long names no session on the server: its process is dead, its
// session is closed or its event loop is blocked. The limit covers 1000 ticks of up to 800 ms (twice the nominal tick)
// and 100 s for the logout itself. Such a row is closed whatever its producer lifecycle or owner PID show, so a hung or
// killed worker, or a legacy row with no lifecycle, cannot refuse every login on the server. A peer that comes back from a blocked loop checks its own release
// again before it logs in (assertLiveWorkerRelease).
export const SILENT_SESSION_DROP_MS = 900_000;
export const silentSessionRow = (row: any, now = Date.now()): boolean =>
    Number.isFinite(row?.at) && row.at > 0 && row.at <= now && now - row.at >= SILENT_SESSION_DROP_MS;
const unknownPeerRow = (s: any, now: number) => !Number.isFinite(s.at) || s.at <= 0 || s.at > now || now - s.at >= PEER_STALE_MS;
const openPeerRows = (server: string, statuses: readonly any[], now: number, closed: (row: any) => boolean) =>
    statuses.filter(s => s?.server === server && !s.result && !silentSessionRow(s, now) && !closed(s));
// Every standing job counts, on or off: a job just turned off still owns its open session. Unreadable means none.
export function standingAccounts(base = root): Set<string> {
    const file = join(base, 'swarm.json');
    try {
        const st = statSync(file);
        const hit = standingCache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.accounts;
        const jobs = JSON.parse(readFileSync(file, 'utf8')).jobs;
        const accounts = new Set((Array.isArray(jobs) ? jobs : []).filter((j: any) => j?.standing === true)
            .flatMap((j: any) => j.accounts ?? (j.account ? [j.account] : [])).filter((a: unknown) => typeof a === 'string').map((a: string) => a.toLowerCase()));
        standingCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, accounts });
        return accounts;
    } catch { return new Set(); }
}

export function isWorkerReleaseHold(result: string): boolean {
    return /^RESULT fail (?:login: )?(?:Error: )?no worker progress: (?:release (?:pin missing|source changed|peer state unknown|build in progress|update pending)|active legacy\/different release)/.test(result);
}

// Recheck before the network boundary, including workers launched by an old
// in-memory supervisor. Existing connected sessions are never polled or killed.
// A status file of only null bytes (or none) is what a power cut leaves of a write whose data never reached the disk:
// the rename was kept, the bytes were not. Only a crash makes it, and the crash ended its writer. The writer's session
// can still be open on the server until the lost-session window ends, so the file names no peer only once its last
// write is LOST_SESSION_DROP_MS old; before that it stays unknown evidence.
export const crashResidue = (raw: Uint8Array, writtenAt: number, now = Date.now()) => raw.every(b => b === 0) && Number.isFinite(writtenAt) && now - writtenAt >= LOST_SESSION_DROP_MS;
export function assertLiveWorkerRelease(server: string, env: Record<string, string | undefined> = process.env, base = root): void {
    if (isLocalServer(server)) return;
    // A standing owner job (swarm STANDING=1) runs the current source, so neither a publish lock nor release pin holds it.
    if (env.STANDING === '1') return;
    if (existsSync(join(liveRoot(base), 'build-lock.json'))) throw Error('no worker progress: release build in progress; live starts paused');
    const memo: ReleaseMemo = new Map(), pin = assertWorkerRelease(env, base, memo), statuses = readPeerStatuses(base).map(s => s.row);
    const owners = standingAccounts(base);
    // A peer whose entries are gone or do not resolve has no current release, so it counts as stale.
    const releases = new Map<string, string>(), current = (row: any) => {
        const key = typeof row?.workEntry === 'string' ? row.workEntry : '';
        if (!releases.has(key)) { let value = ''; try { value = cachedReleaseFor(releaseEntries(key), base); } catch { /* stale */ } releases.set(key, value); }
        return releases.get(key)!;
    };
    assertCompatibleWorkers(pin, server, statuses, Date.now(), peerClosed(server, base), row => standingPeer(row, owners), current);
}

async function standingAccountsAsync(base = root): Promise<Set<string>> {
    const file = join(base, 'swarm.json');
    try {
        const st = await stat(file);
        const hit = standingCache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.accounts;
        const jobs = JSON.parse(await readFile(file, 'utf8')).jobs;
        const accounts = new Set((Array.isArray(jobs) ? jobs : []).filter((j: any) => j?.standing === true)
            .flatMap((j: any) => j.accounts ?? (j.account ? [j.account] : [])).filter((a: unknown) => typeof a === 'string').map((a: string) => a.toLowerCase()));
        standingCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, accounts });
        return accounts;
    } catch { return new Set(); }
}

async function readPeerStatusesAsync(base = root, opts: { ttlMs?: number; now?: number } = {}): Promise<{ dir: string; row: any }[]> {
    const ttlMs = opts.ttlMs ?? 0;
    const now = opts.now ?? Date.now();
    if (ttlMs > 0) {
        const hit = peerStatusCache.get(base);
        if (hit && now - hit.at < ttlMs) return hit.rows;
    }
    const out: { dir: string; row: any }[] = [], seenEntries = new Set<string>();
    let foundStatusDir = false;
    try {
        for (const statusDir of statusReadDirs(base)) {
            let entries: string[];
            try { entries = await readdir(statusDir); }
            catch (error) {
                if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
                throw error;
            }
            foundStatusDir = true;
            const pendingFiles: string[] = [];
            for (const entry of entries) {
                if (!entry.endsWith('.json') || seenEntries.has(entry.toLowerCase())) continue;
                seenEntries.add(entry.toLowerCase());
                pendingFiles.push(entry);
            }
            for (let i = 0; i < pendingFiles.length; i += STATUS_READ_BATCH) {
                const batch = pendingFiles.slice(i, i + STATUS_READ_BATCH);
                const rows = await Promise.all(batch.map(async entry => {
                    const file = join(statusDir, entry);
                    const [raw, st] = await Promise.all([readFile(file), stat(file)]);
                    if (crashResidue(raw, st.mtimeMs)) return null;
                    return { dir: statusDir, row: JSON.parse(raw.toString('utf8')) };
                }));
                for (const item of rows) if (item) out.push(item);
            }
        }
        if (!foundStatusDir) throw Error('missing status directories');
    } catch { throw Error('no worker progress: release peer state unknown; unreadable status evidence'); }
    if (ttlMs > 0) peerStatusCache.set(base, { at: now, rows: out });
    return out;
}

// Non-blocking sibling of assertLiveWorkerRelease for shared pool processes: verifies release revisions off-thread
// or via async stamps, reads status files asynchronously, and pre-fetches process start times and command lines for
// all stale peer rows in one async batch so openBot never blocks the event loop.
export async function assertLiveWorkerReleaseAsync(
    server: string,
    env: Record<string, string | undefined> = process.env,
    base = root,
    opts: {
        fetchProcessInfo?: (pids: readonly number[]) => Promise<ReadonlyMap<number, ProcessTableInfo> | null>;
        alive?: (pid: number) => boolean;
        now?: number;
        statusTtlMs?: number;
        releaseTtlMs?: number;
    } = {},
): Promise<void> {
    if (isLocalServer(server)) return;
    if (env.STANDING === '1') return;
    if (await access(join(liveRoot(base), 'build-lock.json')).then(() => true, () => false)) {
        throw Error('no worker progress: release build in progress; live starts paused');
    }
    const now = opts.now ?? Date.now();
    const hostedPool = !!(globalThis as { __rsBotHost?: unknown }).__rsBotHost;
    const releaseTtlMs = opts.releaseTtlMs ?? (hostedPool ? POOL_RELEASE_CACHE_TTL_MS : 0);
    const statusTtlMs = opts.statusTtlMs ?? (hostedPool ? POOL_RELEASE_CACHE_TTL_MS : 0);
    const memo: ReleaseMemo = new Map();
    const [pin, peerRows, owners] = await Promise.all([
        assertWorkerReleaseAsync(env, base, memo, { ttlMs: releaseTtlMs, now }),
        readPeerStatusesAsync(base, { ttlMs: statusTtlMs, now }),
        standingAccountsAsync(base),
    ]);
    const statuses = peerRows.map(s => s.row);
    const alive = opts.alive ?? pidAlive;
    const candidatePids = new Set<number>();
    for (const row of statuses) {
        if (row?.server !== server || row.result || silentSessionRow(row, now)) continue;
        if (typeof row.name !== 'string' || typeof row.sessionAttemptId !== 'string' || !row.sessionAttemptId) continue;
        if (!Number.isFinite(row.at) || now - row.at < LOST_SESSION_DROP_MS) continue;
        const lifeRoot = resolveLifecycleRoot(row.name, server, base);
        let latest: LogoutProof;
        try { latest = readLogoutProof(row.name, server, { root: lifeRoot }); } catch { continue; }
        if (latest.state !== 'held' || latest.attemptId < row.sessionAttemptId) continue;
        try {
            const attempts = listAttemptsSince(row.name, server, attemptTimestampFloor(row.sessionAttemptId), { root: lifeRoot })
                .filter(a => a.attemptId >= row.sessionAttemptId);
            for (const a of attempts) {
                const pid = a.receipt?.owner?.pid;
                if (Number.isSafeInteger(pid) && pid! > 0 && alive(pid!)) candidatePids.add(pid!);
            }
        } catch { /* closedSessionRow handles unreadable attempts conservatively */ }
    }
    const infoMap = candidatePids.size ? await (opts.fetchProcessInfo ?? processInfoBatchAsync)([...candidatePids]) : new Map<number, ProcessTableInfo>();
    const startsMap = infoMap ? new Map<number, number>([...infoMap].filter(([, v]) => v.createdAt !== null).map(([k, v]) => [k, v.createdAt!])) : null;
    const closed = (row: any) => closedSessionRow(row, server, {
        root: typeof row?.name === 'string' ? resolveLifecycleRoot(row.name, server, base) : lifecycleRootForRead(server, base),
        starts: () => startsMap,
        commandLine: pid => infoMap?.get(pid)?.commandLine ?? null,
    }, alive, now);
    const unfinished = openPeerRows(server, statuses, now, closed);
    const peerEntryKeys = new Set<string>();
    for (const row of unfinished) {
        if (unknownPeerRow(row, now) || standingPeer(row, owners)) continue;
        peerEntryKeys.add(typeof row?.workEntry === 'string' ? row.workEntry : '');
    }
    const releases = new Map<string, string>();
    if (peerEntryKeys.size > 0) {
        const resolved = await Promise.all([...peerEntryKeys].map(async key => {
            let value = '';
            try { value = await cachedReleaseForAsync(releaseEntries(key), base, { ttlMs: releaseTtlMs, now }); } catch { /* stale */ }
            return [key, value] as const;
        }));
        for (const [key, value] of resolved) releases.set(key, value);
    }
    const current = (row: any) => {
        const key = typeof row?.workEntry === 'string' ? row.workEntry : '';
        return releases.get(key) ?? '';
    };
    assertCompatibleWorkers(pin, server, statuses, now, closed, row => standingPeer(row, owners), current);
}
// The status rows the release gate reads: the live directory first, then the legacy one; one row per account file.
export function readPeerStatuses(base = root, opts: { ttlMs?: number; now?: number } = {}): { dir: string; row: any }[] {
    const ttlMs = opts.ttlMs ?? 0;
    const now = opts.now ?? Date.now();
    if (ttlMs > 0) {
        const hit = peerStatusCache.get(base);
        if (hit && now - hit.at < ttlMs) return hit.rows;
    }
    const out: { dir: string; row: any }[] = [], seenEntries = new Set<string>();
    let foundStatusDir = false;
    try {
        for (const statusDir of statusReadDirs(base)) {
            if (!existsSync(statusDir)) continue;
            foundStatusDir = true;
            for (const entry of readdirSync(statusDir)) {
                if (!entry.endsWith('.json') || seenEntries.has(entry.toLowerCase())) continue;
                seenEntries.add(entry.toLowerCase());
                const file = join(statusDir, entry), raw = readFileSync(file);
                if (crashResidue(raw, statSync(file).mtimeMs)) continue;
                out.push({ dir: statusDir, row: JSON.parse(raw.toString('utf8')) });
            }
        }
        if (!foundStatusDir) throw Error('missing status directories');
    } catch { throw Error('no worker progress: release peer state unknown; unreadable status evidence'); }
    if (ttlMs > 0) peerStatusCache.set(base, { at: now, rows: out });
    return out;
}
const peerClosed = (server: string, base: string) => (row: any) =>
    closedSessionRow(row, server, { root: typeof row?.name === 'string' ? resolveLifecycleRoot(row.name, server, base) : lifecycleRootForRead(server, base) });
export type LoginBlocker = { name: string; dir: string; ageMs: number | null; attemptId: string | null; ownerPid: number | null; ownerAlive: boolean | null };
// Read only: the rows that make assertLiveWorkerRelease refuse "peer state unknown" on `server` now, with the owner of
// each row's own lifecycle attempt. tools/now.ts prints them.
export function loginBlockers(server: string, base = root, now = Date.now(), alive: (pid: number) => boolean = pidAlive): LoginBlocker[] {
    const rows = readPeerStatuses(base), closed = peerClosed(server, base);
    const open = new Set(openPeerRows(server, rows.map(r => r.row), now, closed).filter(s => unknownPeerRow(s, now)));
    return rows.filter(r => open.has(r.row)).map(({ dir, row }) => {
        const attemptId = typeof row.sessionAttemptId === 'string' && row.sessionAttemptId ? row.sessionAttemptId : null;
        let ownerPid: number | null = null;
        if (attemptId && typeof row.name === 'string') {
            try {
                const pid = readAttemptReceiptById(row.name, server, attemptId, { root: resolveLifecycleRoot(row.name, server, base) })?.receipt?.owner?.pid;
                if (Number.isSafeInteger(pid) && pid! > 0) ownerPid = pid!;
            } catch { /* no readable attempt: the owner is not known */ }
        }
        return { name: String(row.name), dir, ageMs: Number.isFinite(row.at) && row.at > 0 ? now - row.at : null, attemptId, ownerPid, ownerAlive: ownerPid === null ? null : alive(ownerPid) };
    });
}

// The server drops a session whose client is gone after 200 s.
export const LOST_SESSION_DROP_MS = 200_000;
// A live status row without a result is a closed session only when the account's own producer lifecycle says so:
// its newest attempt (the row's attempt or a later one) confirmed logout, or the row is older than the server's
// lost-session drop and every attempt from the row's own onward has a gone owner (a dead process, or a PID reused by a
// different script) and, for a later attempt, a receipt last written before that drop too. A worker killed mid-session
// leaves its row unfinished and its attempt held; a later login the release gate refused leaves a newer held attempt
// with no live owner either, and neither ever confirms logout, while the server dropped the session 200 s after its
// client went. A held attempt whose owner still runs, or whose receipt is younger than the drop (its session may still
// stand on the server), holds the row. A live PID whose process started after the attempt was created is a later process
// (the owner wrote createdAt itself, so it started before it), also when its command line reads as empty, as a system
// process's does. A start time that cannot be read proves nothing; then an unreadable command line or missing producer
// script cannot prove a live PID changed owner.
export function closedSessionRow(row: any, server: string, opts: { root?: string; commandLine?: (pid: number) => string | null; starts?: (pids: readonly number[]) => ReadonlyMap<number, number> | null } = {}, alive: (pid: number) => boolean = pidAlive, now = Date.now()): boolean {
    if (typeof row?.name !== 'string' || typeof row.sessionAttemptId !== 'string' || !row.sessionAttemptId) return false;
    let latest: LogoutProof; try { latest = readLogoutProof(row.name, server, opts); } catch { return false; }
    if (latest.state === 'confirmed') return latest.attemptId >= row.sessionAttemptId;
    if (latest.state !== 'held' || latest.attemptId < row.sessionAttemptId || !Number.isFinite(row.at) || now - row.at < LOST_SESSION_DROP_MS) return false;
    try {
        const attempts = listAttemptsSince(row.name, server, attemptTimestampFloor(row.sessionAttemptId), opts)
            .filter(a => a.attemptId >= row.sessionAttemptId);
        if (!attempts.some(a => a.attemptId === row.sessionAttemptId)) return false;
        const normalize = (s: string) => s.replaceAll('\\', '/').toLowerCase();
        for (const a of attempts) {
            const owner = a.receipt?.owner, pid = owner?.pid;
            if (!Number.isSafeInteger(pid) || !pid || pid < 1) return false;
            if (a.attemptId !== row.sessionAttemptId && (!Number.isFinite(a.receipt?.updatedAt) || now - a.receipt!.updatedAt < LOST_SESSION_DROP_MS)) return false;
            if (!alive(pid)) continue;
            if (laterProcessHolds(pid, a.receipt!.createdAt, (opts.starts ?? processStartTimes)([pid]))) continue;
            if (typeof owner?.script !== 'string' || !owner.script.endsWith('.ts')) return false;
            const line = (opts.commandLine ?? commandLine)(pid);
            if (!line?.trim() || normalize(line).includes(normalize(owner.script))) return false;
        }
        return true;
    } catch { return false; }
}
function pidAlive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; } }

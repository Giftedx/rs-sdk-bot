// Runtime worker release enforcement, live cohort compatibility checks, and peer lifecycle closure rules.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sleepSync } from '../atomic-file';
import { isLocalServer } from '../localserver';
import { lifecycleRootForRead, liveRoot, statusReadDirs } from '../practice-paths';
import { beforeBoot, commandLine, laterProcessHolds, pidAlive, processInfoBatchAsync, processStartTimes, type ProcessTableInfo } from '../proc';
import {
    listAttemptsSince, listAttemptsSinceAsync, readAttemptReceiptById, readLogoutProof, readLogoutProofAsync,
    resolveLifecycleRoot, type AttemptReceipt, type LogoutProof,
} from '../session-lifecycle';
import { activePin } from '../release-pin-load';
import { COMPUTE_WORKER_URL } from './compute-worker';
import { root, type ReleaseMemo } from './paths';
import { cachedReleaseFor, cachedReleaseForAsync, onForgetReleaseMemory, releaseEntries } from './revision';

void COMPUTE_WORKER_URL;

const POOL_RELEASE_CACHE_TTL_MS = 3_000;
const STATUS_READ_BATCH = 32;
const peerStatusCache = new Map<string, { at: number; rows: { dir: string; row: any }[] }>();
type PeerOwners = { standing: Set<string>; ironman: Set<string> };
const standingCache = new Map<string, { mtimeMs: number; size: number; owners: PeerOwners }>();

onForgetReleaseMemory(() => {
    peerStatusCache.clear();
    standingCache.clear();
});

function attemptTimestampFloor(attemptId: string): number {
    const raw = Number(attemptId.slice(0, 13));
    return Number.isFinite(raw) && raw > 0 ? Math.max(0, raw - 1_000) : 0;
}

// A process that runs the launch release from a release pin (release-pin-load.ts) runs the pinned code whatever the
// checkout holds: its release is the pin's while no file that stays on disk has changed. null when the process has no
// pin or runs a WORKER_ENTRY release.
export function pinnedReleaseHold(pin: string, env: Record<string, string | undefined>, held = activePin()): string | null | undefined {
    if (!held || releaseEntries(env.WORKER_ENTRY).length) return undefined;
    return held.release === pin && held.drift().length === 0 ? null : 'no worker progress: release source changed; live starts paused';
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
    const pinned = pinnedReleaseHold(pin, env);
    if (pinned !== undefined) { if (pinned) throw Error(pinned); return pin; }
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
    const pinned = pinnedReleaseHold(pin, env);
    if (pinned !== undefined) { if (pinned) throw Error(pinned); return pin; }
    if (await cachedReleaseForAsync(releaseEntries(env.WORKER_ENTRY), base, opts) !== pin) {
        throw Error('no worker progress: release source changed; live starts paused');
    }
    return pin;
}

// A row of an account in `accounts` that carries a revision and has no run id.
function pinnedPeer(row: any, accounts: ReadonlySet<string>): boolean {
    return typeof row?.name === 'string' && accounts.has(row.name.toLowerCase()) && row.coordinatorRunId == null
        && typeof row.workRevision === 'string' && /^[a-f0-9]{64}$/.test(row.workRevision);
}
// A standing peer runs the source its swarm pinned at start and is exempt from release equality, like its own start
// (assertLiveWorkerRelease). It must be an account a standing job in swarm.json names, carry a revision, and have no
// run id. Any other unfinished peer on another release (a manual session, a managed run) is incompatible.
export function standingPeer(row: any, standingAccounts: ReadonlySet<string>): boolean {
    return pinnedPeer(row, standingAccounts);
}
// An Ironman run is solo: it trades with no account, takes no fleet order and holds no trade claim. Its stages run the
// launch release that the runner checked before the stage (ironman-live-run/live-runner.ts liveStageEnv), and the
// runner stops at a later stage edge when the release moved. A login on another release shares no protocol with
// such a session, so the session is exempt from release equality, and the two Ironman runs do not hold each other
// offline for a stage after a merge. It must be the --account of a swarm.json job that runs the Ironman live runner,
// carry a revision, and have no run id. A partner account of the run (--alt) is not exempt: other jobs can use it.
export function ironmanRunPeer(row: any, ironmanAccounts: ReadonlySet<string>): boolean {
    return pinnedPeer(row, ironmanAccounts);
}
// current gives a peer's current release; assertLiveWorkerRelease uses the release of the peer's own workEntry.
export function assertCompatibleWorkers(
    pin: string,
    server: string,
    statuses: readonly any[],
    now = Date.now(),
    closed: (row: any) => boolean = () => false,
    standing: (row: any) => boolean = () => false,
    current: (row: any) => string = () => pin,
    skewMs = 0,
    solo: (row: any) => boolean = () => false,
): void {
    const unfinished = openPeerRows(server, statuses, now, closed);
    if (unfinished.some(s => unknownPeerRow(s, now, skewMs) && !quietSoloRow(s, now, solo)))
        throw Error('no worker progress: release peer state unknown; verify offline before rollout');
    if (unfinished.some(s => !standing(s) && s.workRevision !== current(s)))
        throw Error('no worker progress: active legacy/different release; wait offline for coordinated rollout');
}
// A live session's row beats every 5 s (status.ts statusHeartbeatMs); a row older than PEER_STALE_MS names a peer whose
// state the gate does not know.
export const PEER_STALE_MS = 30_000;
export const PEER_CLOCK_SKEW_MS = 5_000;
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
const unknownPeerRow = (s: any, now: number, skewMs = 0) => !Number.isFinite(s.at) || s.at <= 0 || s.at > now + skewMs || now - s.at >= PEER_STALE_MS;
// A silent Ironman run holds no login. Its release is no matter to the others while it beats (ironmanRunPeer), so its
// silence hides nothing that the gate compares. A lost line of this PC silences all runs at once, and each of them stands
// in the game until it logs in again. A row with no beat, or with one from the future, still refuses.
const quietSoloRow = (s: any, now: number, solo: (row: any) => boolean) => Number.isFinite(s.at) && s.at > 0 && s.at <= now && solo(s);
const openPeerRows = (server: string, statuses: readonly any[], now: number, closed: (row: any) => boolean) =>
    statuses.filter(s => s?.server === server && !s.result && !silentSessionRow(s, now) && !closed(s));
// The live runner of an Ironman run (planner ironman-hiscores.ts RUNNER_SCRIPT). A regular expression, not a path
// string: the release closure reads a path string as an input (worker-release/closure.ts literalPaths).
const IRONMAN_RUNNER_SCRIPT = /(^|\/)scripts\/ironman-live-run\/live-runner\.ts$/;
// The account a job of the Ironman live runner plays: its --account argument, else its account field (planner
// ironman-hiscores.ts ironmanAccounts). null for any other job.
export function ironmanJobAccount(j: any): string | null {
    if (typeof j?.script !== 'string' || !IRONMAN_RUNNER_SCRIPT.test(j.script.replace(/\\/g, '/'))) return null;
    const args: string[] = Array.isArray(j.args) ? j.args.map(String) : [], at = args.indexOf('--account');
    const named = at >= 0 ? args[at + 1] : undefined;
    return named && !named.startsWith('--') ? named : typeof j.account === 'string' ? j.account : null;
}
// The accounts whose peers are exempt from release equality. Every standing job and every Ironman runner job counts,
// on or off: a job just turned off still owns its open session.
function peerOwnersOf(jobs: unknown): PeerOwners {
    const list: any[] = Array.isArray(jobs) ? jobs : [];
    const standing = new Set(list.filter(j => j?.standing === true)
        .flatMap(j => j.accounts ?? (j.account ? [j.account] : [])).filter((a: unknown) => typeof a === 'string').map((a: string) => a.toLowerCase()));
    const ironman = new Set(list.map(ironmanJobAccount).filter((a): a is string => !!a).map(a => a.toLowerCase()));
    return { standing, ironman };
}
const NO_OWNERS = (): PeerOwners => ({ standing: new Set(), ironman: new Set() });
// Unreadable means none.
function peerOwners(base = root): PeerOwners {
    const file = join(base, 'swarm.json');
    try {
        const st = statSync(file);
        const hit = standingCache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.owners;
        const owners = peerOwnersOf(JSON.parse(readFileSync(file, 'utf8')).jobs);
        standingCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, owners });
        return owners;
    } catch { return NO_OWNERS(); }
}
export function standingAccounts(base = root): Set<string> {
    return peerOwners(base).standing;
}
const soloPeer = (owners: PeerOwners) => (row: any) => ironmanRunPeer(row, owners.ironman);
const exemptPeer = (owners: PeerOwners) => (row: any) => standingPeer(row, owners.standing) || ironmanRunPeer(row, owners.ironman);

export function isWorkerReleaseHold(result: string): boolean {
    return /^(?:\[[^\]]+\]\s+)?RESULT fail (?:login: |script threw: )?(?:Error: )?no worker progress: (?:release (?:pin missing|source changed|peer state unknown|build in progress|update pending)|active legacy\/different release)/.test(result);
}

// Recheck before the network boundary, including workers launched by an old
// in-memory supervisor. Existing connected sessions are never polled or killed.
// A status file of only null bytes (or none) is what a power cut leaves of a write whose data never reached the disk:
// the rename was kept, the bytes were not. Only a crash makes it, and the crash ended its writer. The writer's session
// can still be open on the server until the lost-session window ends, so the file names no peer only once its last
// write is LOST_SESSION_DROP_MS old; before that it stays unknown evidence. A write from before the start of this PC
// needs no wait: its writer ended with the PC, and nothing plays its session.
export const crashResidue = (raw: Uint8Array, writtenAt: number, now = Date.now(), boot?: number) => raw.every(b => b === 0) && Number.isFinite(writtenAt)
    && (now - writtenAt >= LOST_SESSION_DROP_MS || beforeBoot(writtenAt, boot));
export function assertLiveWorkerRelease(server: string, env: Record<string, string | undefined> = process.env, base = root): void {
    if (isLocalServer(server)) return;
    // A standing owner job (swarm STANDING=1) runs the current source, so neither a publish lock nor release pin holds it.
    if (env.STANDING === '1') return;
    if (existsSync(join(liveRoot(base), 'build-lock.json'))) throw Error('no worker progress: release build in progress; live starts paused');
    const memo: ReleaseMemo = new Map(), pin = assertWorkerRelease(env, base, memo), statuses = readPeerStatuses(base).map(s => s.row);
    const owners = peerOwners(base), exempt = exemptPeer(owners);
    // A peer whose entries are gone or do not resolve has no current release, so it counts as stale.
    const releases = new Map<string, string>(), current = (row: any) => {
        const key = typeof row?.workEntry === 'string' ? row.workEntry : '';
        if (!releases.has(key)) { let value = ''; try { value = cachedReleaseFor(releaseEntries(key), base); } catch { /* stale */ } releases.set(key, value); }
        return releases.get(key)!;
    };
    assertCompatibleWorkers(pin, server, statuses, Date.now(), peerClosed(server, base), exempt, current, 0, soloPeer(owners));
}

async function peerOwnersAsync(base = root): Promise<PeerOwners> {
    const file = join(base, 'swarm.json');
    try {
        const st = await stat(file);
        const hit = standingCache.get(file);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.owners;
        const owners = peerOwnersOf(JSON.parse(await readFile(file, 'utf8')).jobs);
        standingCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, owners });
        return owners;
    } catch { return NO_OWNERS(); }
}

const TRANSIENT_STATUS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOENT']);
const STATUS_READ_RETRIES = 3;

async function readStatusEntryAsync(statusDir: string, entry: string): Promise<{ dir: string; row: any } | null> {
    const file = join(statusDir, entry);
    for (let attempt = 0; ; attempt++) {
        try {
            const [raw, st] = await Promise.all([readFile(file), stat(file)]);
            if (crashResidue(raw, st.mtimeMs)) return null;
            return { dir: statusDir, row: JSON.parse(raw.toString('utf8')) };
        } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT' && attempt >= 1) return null;
            if ((code && TRANSIENT_STATUS_CODES.has(code)) && attempt < STATUS_READ_RETRIES) {
                await Bun.sleep(15 * (attempt + 1));
                continue;
            }
            throw error;
        }
    }
}

function readStatusEntrySync(statusDir: string, entry: string): { dir: string; row: any } | null {
    const file = join(statusDir, entry);
    for (let attempt = 0; ; attempt++) {
        try {
            const raw = readFileSync(file);
            if (crashResidue(raw, statSync(file).mtimeMs)) return null;
            return { dir: statusDir, row: JSON.parse(raw.toString('utf8')) };
        } catch (error) {
            const code = (error as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT' && attempt >= 1) return null;
            if ((code && TRANSIENT_STATUS_CODES.has(code)) && attempt < STATUS_READ_RETRIES) {
                sleepSync(15 * (attempt + 1));
                continue;
            }
            throw error;
        }
    }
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
                const rows = await Promise.all(batch.map(entry => readStatusEntryAsync(statusDir, entry)));
                for (const item of rows) if (item) out.push(item);
            }
        }
        if (!foundStatusDir) throw Error('missing status directories');
    } catch { throw Error('no worker progress: release peer state unknown; unreadable status evidence'); }
    if (ttlMs > 0) peerStatusCache.set(base, { at: now, rows: out });
    return out;
}

type AttemptEntry = { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null };

function evaluatePeerRowClosed(
    row: any,
    latest: LogoutProof,
    attempts: readonly AttemptEntry[] | null,
    opts: { commandLine?: (pid: number) => string | null; starts?: (pids: readonly number[]) => ReadonlyMap<number, number> | null },
    alive: (pid: number) => boolean,
    now: number,
    allowDeadPidDropWithoutWait: boolean,
): boolean {
    if (latest.state === 'confirmed') return latest.attemptId >= row.sessionAttemptId;
    if (latest.state !== 'held' || latest.attemptId < row.sessionAttemptId || !Number.isFinite(row.at)) return false;
    const pastDrop = now - row.at >= LOST_SESSION_DROP_MS;
    if (!pastDrop && !(allowDeadPidDropWithoutWait && now - row.at >= PEER_STALE_MS)) return false;
    if (!attempts || !attempts.some(a => a.attemptId === row.sessionAttemptId)) return false;
    const normalize = (s: string) => s.replaceAll('\\', '/').toLowerCase();
    for (const a of attempts) {
        const owner = a.receipt?.owner, pid = owner?.pid;
        if (!Number.isSafeInteger(pid) || !pid || pid < 1) return false;
        if (pastDrop && a.attemptId !== row.sessionAttemptId && (!Number.isFinite(a.receipt?.updatedAt) || now - a.receipt!.updatedAt < LOST_SESSION_DROP_MS)) return false;
        if (!alive(pid)) continue;
        if (laterProcessHolds(pid, a.receipt!.createdAt, (opts.starts ?? processStartTimes)([pid]))) continue;
        if (typeof owner?.script !== 'string' || !owner.script.endsWith('.ts')) return false;
        const line = (opts.commandLine ?? commandLine)(pid);
        if (!line?.trim() || normalize(line).includes(normalize(owner.script))) return false;
    }
    return true;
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
    const readAt = opts.now ?? Date.now();
    const hostedPool = !!(globalThis as { __rsBotHost?: unknown }).__rsBotHost;
    const releaseTtlMs = opts.releaseTtlMs ?? (hostedPool ? POOL_RELEASE_CACHE_TTL_MS : 0);
    const statusTtlMs = opts.statusTtlMs ?? (hostedPool ? POOL_RELEASE_CACHE_TTL_MS : 0);
    const memo: ReleaseMemo = new Map();
    const [pin, peerRows, owners] = await Promise.all([
        assertWorkerReleaseAsync(env, base, memo, { ttlMs: releaseTtlMs, now: readAt }),
        readPeerStatusesAsync(base, { ttlMs: statusTtlMs, now: readAt }),
        peerOwnersAsync(base),
    ]);
    const exempt = exemptPeer(owners);
    const statuses = peerRows.map(s => s.row);
    const alive = opts.alive ?? pidAlive;
    const candidatePids = new Set<number>();
    const preCheckNow = opts.now ?? Date.now();
    const rowEvidence = new Map<any, { proof: LogoutProof; attempts: AttemptEntry[] | null }>();
    const unfinishedCandidates = statuses.filter(
        row => row?.server === server && !row.result && !silentSessionRow(row, preCheckNow)
            && typeof row.name === 'string' && typeof row.sessionAttemptId === 'string' && row.sessionAttemptId,
    );
    await Promise.all(unfinishedCandidates.map(async row => {
        const lifeRoot = resolveLifecycleRoot(row.name, server, base);
        let latest: LogoutProof;
        try { latest = await readLogoutProofAsync(row.name, server, { root: lifeRoot }); } catch { return; }
        if (latest.state === 'confirmed') {
            rowEvidence.set(row, { proof: latest, attempts: null });
            return;
        }
        if (latest.state !== 'held' || latest.attemptId < row.sessionAttemptId) return;
        if (!Number.isFinite(row.at) || preCheckNow - row.at < PEER_STALE_MS) return;
        try {
            const attempts = (await listAttemptsSinceAsync(row.name, server, attemptTimestampFloor(row.sessionAttemptId), { root: lifeRoot }))
                .filter(a => a.attemptId >= row.sessionAttemptId);
            rowEvidence.set(row, { proof: latest, attempts });
            for (const a of attempts) {
                const pid = a.receipt?.owner?.pid;
                if (Number.isSafeInteger(pid) && pid! > 0 && alive(pid!)) candidatePids.add(pid!);
            }
        } catch { /* evaluatePeerRowClosed treats missing attempts conservatively */ }
    }));
    const infoMap = candidatePids.size ? await (opts.fetchProcessInfo ?? processInfoBatchAsync)([...candidatePids]) : new Map<number, ProcessTableInfo>();
    const startsMap = infoMap ? new Map<number, number>([...infoMap].filter(([, v]) => v.createdAt !== null).map(([k, v]) => [k, v.createdAt!])) : null;
    const checkNow = opts.now ?? Date.now();
    const closed = (row: any) => {
        const ev = rowEvidence.get(row);
        if (!ev) return false;
        return evaluatePeerRowClosed(
            row,
            ev.proof,
            ev.attempts,
            { starts: () => startsMap, commandLine: pid => infoMap?.get(pid)?.commandLine ?? null },
            alive,
            checkNow,
            true,
        );
    };
    const skewMs = opts.now === undefined ? PEER_CLOCK_SKEW_MS : 0;
    const unfinished = openPeerRows(server, statuses, checkNow, closed);
    const peerEntryKeys = new Set<string>();
    for (const row of unfinished) {
        if (unknownPeerRow(row, checkNow, skewMs) || exempt(row)) continue;
        peerEntryKeys.add(typeof row?.workEntry === 'string' ? row.workEntry : '');
    }
    const releases = new Map<string, string>();
    if (peerEntryKeys.size > 0) {
        const resolved = await Promise.all([...peerEntryKeys].map(async key => {
            let value = '';
            try { value = await cachedReleaseForAsync(releaseEntries(key), base, { ttlMs: releaseTtlMs, now: checkNow }); } catch { /* stale */ }
            return [key, value] as const;
        }));
        for (const [key, value] of resolved) releases.set(key, value);
    }
    const finalNow = opts.now ?? Date.now();
    const current = (row: any) => {
        const key = typeof row?.workEntry === 'string' ? row.workEntry : '';
        return releases.get(key) ?? '';
    };
    assertCompatibleWorkers(pin, server, statuses, finalNow, closed, exempt, current, skewMs, soloPeer(owners));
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
                const item = readStatusEntrySync(statusDir, entry);
                if (item) out.push(item);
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
    const rows = readPeerStatuses(base), closed = peerClosed(server, base), solo = soloPeer(peerOwners(base));
    const open = new Set(openPeerRows(server, rows.map(r => r.row), now, closed).filter(s => unknownPeerRow(s, now) && !quietSoloRow(s, now, solo)));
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

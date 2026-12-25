import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { createExclusiveAtomic, sleepSync, writeAtomicFile } from './atomic-file';
import { LEASE_MAX_AGE_MS, SIDE_NAME } from './fleet';
import { keepTreePriority } from './process-priority';
import { maskUrlCredentials } from './url-mask';

export const FLEET_LEASE_TTL_MS = 10 * 60_000;
export const FLEET_LEASE_RENEW_MS = 3 * 60_000;
// How soon a renewal that did not land is tried again. The lease stands for eight minutes after its last confirmed
// record, so a controller has about fifteen tries before it must stop.
export const FLEET_LEASE_RETRY_MS = 20_000;
// Stop locally before another host may claim. This leaves time for logout and clock skew.
const DRAIN_MS = 2 * 60_000;
// The budget of the ref check after a failed renewal.
const REF_CHECK_MS = 5_000;
const GIT_DEADLINE_MS = 11_000;
const HOLDER = /^[0-9a-f-]{36}$/;
const WORKER_HOLDER = /^[a-z][a-z0-9-]{0,23}:[0-9a-f-]{36}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const LEGACY_REF = 'refs/heads/fleet-data';
type RemoteLease = { side: string; host: string; holder: string; epoch: string; pid: number; at: number };

// Git errors of the network, not of the refs: a retry inside the budget can pass. A rejected push (another writer moved
// the ref) is never one of these, so a claim keeps exactly one winner. Git on Windows writes "Recv failure: Connection
// was reset".
export const TRANSIENT_GIT = /Could not resolve host|Failed to connect|(?:Recv|Send) failure|Empty reply from server|Connection (?:was )?(?:reset|refused|timed out)|Operation timed out|early EOF|unexpected disconnect|RPC failed|The requested URL returned error: 5\d\d|gnutls|SSL|TLS|schannel/i;
export const NETWORK_RETRIES = 2;
const REF_REJECTION = /\b(?:non-fast-forward|fetch first|stale info|cannot lock ref|cannot update ref|reference already exists)\b/i;
// True for a failure that says nothing about the ref: the time budget ended, the Git process timed out or the network
// failed. A rejected push is never one, so a caller that tries again keeps exactly one winner.
export const fleetGitRetryable = (error: unknown): boolean => {
    const text = String((error as Error)?.message ?? error);
    return !REF_REJECTION.test(text) && (/ timed out$|\bETIMEDOUT\b/.test(text) || TRANSIENT_GIT.test(text));
};
// A push that the remote did not take for a transient remote state (ref locked, update failed, or recently pushed
// objects still propagating) is not final for the ref. Only a push of the exact same commit may retry after it:
// if that commit already landed it is a no-op, and fast-forward refuses it if another writer advanced the ref.
const REMOTE_BUSY = /\[remote rejected\][^\n]*\((?:failed|failed to lock|failed to update ref|missing necessary objects|Internal Server Error)\)/i;
export const fleetPushRetryable = (error: unknown): boolean => fleetGitRetryable(error) || REMOTE_BUSY.test(String((error as Error)?.message ?? error));
const sanitizeGitError = maskUrlCredentials;
// Keep the first cause and bounded tail after removing URL credentials. Classification uses the complete text.
export function gitErrorDetail(text: string): string {
    const clean = sanitizeGitError(text), flat = clean.replace(/\s+/g, ' ').trim();
    if (flat.length <= 320) return flat;
    const first = clean.split(/\r?\n/).find(line => /\b(?:fatal|error|rejected|failed|unable|denied)\b/i.test(line)) ?? flat;
    return first.replace(/\s+/g, ' ').trim().slice(0, 155) + ' ... ' + flat.slice(-160);
}
const pause = sleepSync;
const asyncPause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Each Git command of an authority within one time budget. A failure names the authority and ends with Git's own error
// text, so a log tells a network fault from a moved ref.
export function fleetGitWindow(root: string, authority = 'fleet controller lease authority', budgetMs = GIT_DEADLINE_MS,
    run: (args: string[], options: { input?: string; timeout: number }) => string = (args, { input, timeout }) => execFileSync('git', args, {
        cwd: root, input, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8', timeout, killSignal: 'SIGKILL', windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    })) {
    const deadline = performance.now() + budgetMs;
    return (args: string[], input?: string): string => {
        let network = 0;
        for (let attempt = 0; ; attempt++) {
            const timeout = Math.floor(deadline - performance.now());
            if (timeout <= 0) throw Error(authority + ' timed out');
            try {
                return run(args, { input, timeout }).trim();
            } catch (error) {
                const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
                // Windows Bun can report an empty timeout before Git starts after an idle period.
                if (attempt === 0 && process.platform === 'win32' && failure.code === 'ETIMEDOUT'
                    && !failure.stdout?.length && !failure.stderr?.length && performance.now() < deadline) continue;
                const full = sanitizeGitError(String(failure.stderr ?? '') || failure.message || ''), detail = gitErrorDetail(full);
                // A network fault: try again after a short pause while the budget lasts.
                const wait = 300 * (network + 1);
                if (network < NETWORK_RETRIES && !REF_REJECTION.test(full) && TRANSIENT_GIT.test(full) && performance.now() + wait < deadline) { network++; pause(wait); continue; }
                throw Error(authority + ' unavailable or changed' + (detail ? ': ' + detail : ''));
            }
        }
    };
}

async function killGitTreeAsync(pid: number | undefined, killSelf: () => void): Promise<void> {
    if (pid && Number.isSafeInteger(pid) && pid > 0) {
        if (process.platform === 'win32') {
            try {
                const killer = Bun.spawn(['taskkill', '/PID', String(pid), '/T', '/F'], {
                    stdin: 'ignore',
                    stdout: 'ignore',
                    stderr: 'ignore',
                    windowsHide: true,
                });
                let killerTimer: ReturnType<typeof setTimeout> | undefined;
                try {
                    const done = await Promise.race([
                        killer.exited.then(() => true),
                        new Promise<boolean>(resolve => {
                            killerTimer = setTimeout(() => resolve(false), 1500);
                            killerTimer.unref?.();
                        }),
                    ]);
                    if (!done) {
                        try { killer.kill('SIGKILL'); } catch { /* already exited */ }
                    }
                } finally {
                    if (killerTimer) clearTimeout(killerTimer);
                }
            } catch { /* fallback to direct kill below */ }
        } else {
            try { process.kill(-pid, 'SIGKILL'); } catch { /* process group already gone */ }
        }
    }
    try { killSelf(); } catch { /* already exited */ }
}

async function spawnGitAsync(root: string, args: string[], { input, timeout }: { input?: string; timeout: number }): Promise<string> {
    const child = spawn('git', args, {
        cwd: root,
        stdio: [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    });
    const stopPriority = keepTreePriority(child.pid);
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout?.on('data', chunk => { outChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); });
    child.stderr?.on('data', chunk => { errChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); });
    if (input !== undefined && child.stdin) {
        child.stdin.on('error', () => { /* ignore EPIPE if git exits before reading stdin */ });
        child.stdin.end(input, 'utf8');
    }

    let closed = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const closePromise = new Promise<{ kind: 'closed'; code: number | null } | { kind: 'error'; error: Error }>(resolve => {
        child.once('error', error => { closed = true; resolve({ kind: 'error', error }); });
        child.once('close', code => { closed = true; resolve({ kind: 'closed', code }); });
    });

    try {
        const outcome = await Promise.race([
            closePromise,
            new Promise<{ kind: 'timeout' }>(resolve => {
                timer = setTimeout(() => {
                    timedOut = true;
                    resolve({ kind: 'timeout' });
                }, timeout);
                timer.unref?.();
            }),
        ]);
        if (timer) { clearTimeout(timer); timer = undefined; }
        if (outcome.kind === 'timeout' || timedOut) {
            await killGitTreeAsync(child.pid, () => { child.kill('SIGKILL'); });
            let drainTimer: ReturnType<typeof setTimeout> | undefined;
            try {
                await Promise.race([
                    closePromise.then(() => undefined),
                    new Promise<void>(resolve => {
                        drainTimer = setTimeout(resolve, 250);
                        drainTimer.unref?.();
                    }),
                ]);
            } finally {
                if (drainTimer) clearTimeout(drainTimer);
            }
            child.stdout?.destroy();
            child.stderr?.destroy();
            const stdout = Buffer.concat(outChunks).toString('utf8');
            const stderr = Buffer.concat(errChunks).toString('utf8');
            throw Object.assign(Error('spawn git ETIMEDOUT'), { code: 'ETIMEDOUT', stdout, stderr });
        }
        if (outcome.kind === 'error') throw outcome.error;
        const stdout = Buffer.concat(outChunks).toString('utf8');
        const stderr = Buffer.concat(errChunks).toString('utf8');
        if (outcome.code !== 0) {
            throw Object.assign(Error(stderr.trim() || `git exited with code ${outcome.code}`), { code: outcome.code, stdout, stderr });
        }
        return stdout;
    } finally {
        stopPriority();
        if (timer) clearTimeout(timer);
        if (!closed && child.exitCode === null && child.signalCode === null) {
            await killGitTreeAsync(child.pid, () => { child.kill('SIGKILL'); });
        }
    }
}

export type FleetGitAsync = (args: string[], input?: string) => Promise<string>;

// Non-blocking Git command runner within one time budget: keeps shared-host event loops responsive
// while preserving the exact retry, deadline, ref-rejection, and credential-redaction rules.
export function fleetGitWindowAsync(
    root: string,
    authority = 'fleet controller lease authority',
    budgetMs = GIT_DEADLINE_MS,
    run: (args: string[], options: { input?: string; timeout: number }) => Promise<string> = (args, options) => spawnGitAsync(root, args, options),
): FleetGitAsync {
    const deadline = performance.now() + budgetMs;
    return async (args: string[], input?: string): Promise<string> => {
        let network = 0;
        for (let attempt = 0; ; attempt++) {
            const timeout = Math.floor(deadline - performance.now());
            if (timeout <= 0) throw Error(authority + ' timed out');
            try {
                return (await run(args, { input, timeout })).trim();
            } catch (error) {
                const failure = error as NodeJS.ErrnoException & { stdout?: string; stderr?: string };
                if (attempt === 0 && process.platform === 'win32' && failure.code === 'ETIMEDOUT'
                    && !failure.stdout?.length && !failure.stderr?.length && performance.now() < deadline) continue;
                const full = sanitizeGitError(String(failure.stderr ?? '') || failure.message || ''), detail = gitErrorDetail(full);
                const wait = 300 * (network + 1);
                if (network < NETWORK_RETRIES && !REF_REJECTION.test(full) && TRANSIENT_GIT.test(full) && performance.now() + wait < deadline) {
                    network++;
                    await asyncPause(wait);
                    continue;
                }
                throw Error(authority + ' unavailable or changed' + (detail ? ': ' + detail : ''));
            }
        }
    };
}

type FleetGit = ReturnType<typeof fleetGitWindow>;

function parseFleetGitRefs(output: string, refs: readonly string[]) {
    const found = new Map<string, string>();
    for (const line of output.split('\n').filter(Boolean)) {
        const [sha, name] = line.trim().split(/\s+/);
        if (!sha || !SHA.test(sha) || !name || !refs.some(ref => ref.endsWith('*') ? name.startsWith(ref.slice(0, -1)) : name === ref)) {
            throw Error('fleet Git authority has an invalid ref');
        }
        found.set(name, sha);
    }
    return found;
}

export function readFleetGitRefs(git: FleetGit, refs: readonly string[]) {
    return parseFleetGitRefs(git(['ls-remote', '--refs', 'origin', ...refs]), refs);
}

export async function readFleetGitRefsAsync(git: FleetGitAsync, refs: readonly string[]) {
    return parseFleetGitRefs(await git(['ls-remote', '--refs', 'origin', ...refs]), refs);
}

// Publishing a child of the observed head gives one winner without forcing the remote ref.
export function commitFleetGitRecord(git: FleetGit, head: string | undefined, tree: string, message: string) {
    return git(['-c', 'user.name=Fleet Controller', '-c', 'user.email=fleet-controller@users.noreply.github.com',
        'commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], message + '\n');
}
export function commitFleetGitRecordAsync(git: FleetGitAsync, head: string | undefined, tree: string, message: string) {
    return git(['-c', 'user.name=Fleet Controller', '-c', 'user.email=fleet-controller@users.noreply.github.com',
        'commit-tree', tree, ...(head ? ['-p', head] : []), '-F', '-'], message + '\n');
}
export function pushFleetGitRecord(git: FleetGit, ref: string, commit: string) {
    git(['-c', 'push.followTags=false', 'push', '--quiet', 'origin', commit + ':' + ref]);
}
export async function pushFleetGitRecordAsync(git: FleetGitAsync, ref: string, commit: string) {
    await git(['-c', 'push.followTags=false', 'push', '--quiet', 'origin', commit + ':' + ref]);
}
export function appendFleetGitRecord(git: FleetGit, ref: string, head: string | undefined, tree: string, message: string) {
    const next = commitFleetGitRecord(git, head, tree, message);
    pushFleetGitRecord(git, ref, next);
    return next;
}
export async function appendFleetGitRecordAsync(git: FleetGitAsync, ref: string, head: string | undefined, tree: string, message: string) {
    const next = await commitFleetGitRecordAsync(git, head, tree, message);
    await pushFleetGitRecordAsync(git, ref, next);
    return next;
}

export function fleetCheckoutId(root: string): string {
    const dir = join(root, '.practice'), file = join(dir, 'fleet-controller-id');
    createExclusiveAtomic(file, randomUUID(), { ensureDir: true });
    const holder = readFileSync(file, 'utf8').trim();
    if (!HOLDER.test(holder)) throw Error('fleet controller identity unreadable');
    return holder;
}

const fenceFile = (root: string) => join(root, '.practice', 'fleet-controller-fence.json');
const fenceCache = new Map<string, { mtimeMs: number; size: number; holder: unknown; until: unknown }>();

export function fleetLeaseAllowsWorker(root: string, holder = process.env.SWARM_LEASE_HOLDER, now = Date.now()): boolean {
    if (holder === undefined) return true; // Workers launched outside swarm have their own admission path.
    if (!WORKER_HOLDER.test(holder)) return false;
    const path = fenceFile(root);
    try {
        const st = statSync(path);
        let entry = fenceCache.get(path);
        if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
            const fence = JSON.parse(readFileSync(path, 'utf8'));
            entry = { mtimeMs: st.mtimeMs, size: st.size, holder: fence?.holder, until: fence?.until };
            fenceCache.set(path, entry);
        }
        return entry.holder === holder && Number.isSafeInteger(entry.until) && now < (entry.until as number);
    } catch {
        fenceCache.delete(path);
        return false;
    }
}

export function writeFence(root: string, holder: string, until: number, rename?: (from: string, to: string) => void) {
    const path = fenceFile(root);
    writeAtomicFile(path, JSON.stringify({ holder, until }), { ensureDir: true, rename });
    fenceCache.delete(path);
}

function deadLocalPid(pid: number): boolean {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
}

function parseRemote(raw: string, side: string): RemoteLease {
    const lease = JSON.parse(raw);
    if (lease?.side !== side || typeof lease.host !== 'string' || !lease.host || !HOLDER.test(lease.holder) || !HOLDER.test(lease.epoch)
        || !Number.isSafeInteger(lease.pid) || lease.pid <= 0 || !Number.isSafeInteger(lease.at) || lease.at <= 0) {
        throw Error('fleet controller lease authority has an invalid record');
    }
    return lease;
}

// The newest renewal a side's controller recorded: its lease ref, or the older heartbeat file on fleet-data. null: none.
export function fleetLeaseLastSeen(git: FleetGit, side: string): number | null {
    if (!SIDE_NAME.test(side)) throw Error('invalid fleet lease side');
    const ref = 'refs/heads/fleet-lease/' + side, refs = readFleetGitRefs(git, [ref, LEGACY_REF]);
    let seen: number | null = null;
    const head = refs.get(ref);
    if (head) {
        git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', head]);
        seen = parseRemote(git(['show', '-s', '--format=%B', head]), side).at;
    }
    const legacy = refs.get(LEGACY_REF);
    if (legacy) {
        git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', legacy]);
        const path = 'fleet/leases/' + side + '.json';
        if (git(['ls-tree', '--name-only', legacy, '--', path]) === path) {
            const old = JSON.parse(git(['show', legacy + ':' + path]));
            if (!Number.isSafeInteger(old?.at) || old.at <= 0) throw Error('legacy fleet lease has an invalid record');
            seen = Math.max(seen ?? 0, old.at);
        }
    }
    return seen;
}

export async function fleetLeaseLastSeenAsync(git: FleetGitAsync, side: string): Promise<number | null> {
    if (!SIDE_NAME.test(side)) throw Error('invalid fleet lease side');
    const ref = 'refs/heads/fleet-lease/' + side, refs = await readFleetGitRefsAsync(git, [ref, LEGACY_REF]);
    let seen: number | null = null;
    const head = refs.get(ref);
    if (head) {
        await git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', head]);
        seen = parseRemote(await git(['show', '-s', '--format=%B', head]), side).at;
    }
    const legacy = refs.get(LEGACY_REF);
    if (legacy) {
        await git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', legacy]);
        const path = 'fleet/leases/' + side + '.json';
        if (await git(['ls-tree', '--name-only', legacy, '--', path]) === path) {
            const old = JSON.parse(await git(['show', legacy + ':' + path]));
            if (!Number.isSafeInteger(old?.at) || old.at <= 0) throw Error('legacy fleet lease has an invalid record');
            seen = Math.max(seen ?? 0, old.at);
        }
    }
    return seen;
}

// The newest renewal of every side in one round trip: each fleet-lease/<side> ref's head, and the older heartbeat files
// in `legacyDir` (a synced fleet-data worktree's fleet/leases). A side with neither is absent from the map.
export function allLeaseLastSeen(git: FleetGit, legacyDir?: string): Map<string, number> {
    const prefix = 'refs/heads/fleet-lease/', refs = readFleetGitRefs(git, [prefix + '*']), seen = new Map<string, number>();
    const heads = [...refs].filter(([ref]) => SIDE_NAME.test(ref.slice(prefix.length)));
    if (heads.length) {
        git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', ...heads.map(([, sha]) => sha)]);
        for (const [ref, sha] of heads) {
            const side = ref.slice(prefix.length);
            try { seen.set(side, parseRemote(git(['show', '-s', '--format=%B', sha]), side).at); } catch { /* an unreadable record proves nothing */ }
        }
    }
    if (legacyDir && existsSync(legacyDir)) for (const f of readdirSync(legacyDir).filter(f => f.endsWith('.json'))) {
        const side = f.slice(0, -5);
        if (!SIDE_NAME.test(side)) continue;
        try { const at = JSON.parse(readFileSync(join(legacyDir, f), 'utf8')).at; if (Number.isSafeInteger(at) && at > 0) seen.set(side, Math.max(seen.get(side) ?? 0, at)); } catch { /* skip */ }
    }
    return seen;
}

// The newest renewal one checkout recorded on its side's lease ref (each renewal is a child commit, so the ref's
// history is the side's controller record), with the record at the head. seen is null when the checkout is not among
// the last `depth` records; head is null when the side has no lease ref.
const MISSING_GIT_OBJECT = /bad object|unknown revision|not a valid object|does not exist/i;

function sideLeaseHistory(git:FleetGit,side:string,depth=600):RemoteLease[]{
    if(!SIDE_NAME.test(side))throw Error('invalid fleet lease side');
    const ref = 'refs/heads/fleet-lease/' + side, tip = readFleetGitRefs(git, [ref]).get(ref);
    if (!tip) return [];
    // Commit SHAs bind exact content and ancestry (never shallow-fetched); read locally when present.
    let raw: string;
    try { raw = git(['log', '-n', String(depth), '--format=%B%x00', tip]); }
    catch (error) {
        if (!MISSING_GIT_OBJECT.test(String(error))) throw error;
        git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', tip]);
        raw = git(['log', '-n', String(depth), '--format=%B%x00', tip]);
    }
    return raw.split('\0').map(r => r.trim()).filter(Boolean).map(r => parseRemote(r, side));
}
async function sideLeaseHistoryAsync(git: FleetGitAsync, side: string, depth = 600): Promise<RemoteLease[]> {
    if (!SIDE_NAME.test(side)) throw Error('invalid fleet lease side');
    const ref = 'refs/heads/fleet-lease/' + side, tip = (await readFleetGitRefsAsync(git, [ref])).get(ref);
    if (!tip) return [];
    let raw: string;
    try { raw = await git(['log', '-n', String(depth), '--format=%B%x00', tip]); }
    catch (error) {
        if (!MISSING_GIT_OBJECT.test(String(error))) throw error;
        await git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', tip]);
        raw = await git(['log', '-n', String(depth), '--format=%B%x00', tip]);
    }
    return raw.split('\0').map(r => r.trim()).filter(Boolean).map(r => parseRemote(r, side));
}
export function fleetCheckoutLastSeen(git: FleetGit, side: string, checkout: string, depth = 600): { head: RemoteLease | null; seen: number | null } {
    if (!SIDE_NAME.test(side) || !HOLDER.test(checkout)) throw Error('invalid fleet lease checkout');
    const records=sideLeaseHistory(git,side,depth);
    const head = records[0] ?? null, mine = records.find(r => r.holder === checkout);
    return { head, seen: mine ? mine.at : null };
}
export async function fleetCheckoutLastSeenAsync(git: FleetGitAsync, side: string, checkout: string, depth = 600): Promise<{ head: RemoteLease | null; seen: number | null }> {
    if (!SIDE_NAME.test(side) || !HOLDER.test(checkout)) throw Error('invalid fleet lease checkout');
    const records = await sideLeaseHistoryAsync(git, side, depth);
    const head = records[0] ?? null, mine = records.find(r => r.holder === checkout);
    return { head, seen: mine ? mine.at : null };
}

function matchRecoveryHostLease(records: readonly RemoteLease[], checkout: string, previousHost: string, now: number) {
    const current = records[0], previous = records.find(r => r.holder === checkout && r.host === previousHost);
    if (!current || !previous || current.host !== hostname() || current.host === previousHost || current.holder !== checkout
        || current.epoch === previous.epoch || current.at > now || now - current.at >= FLEET_LEASE_TTL_MS
        || current.at < previous.at + FLEET_LEASE_TTL_MS) return null;
    return { current, previous };
}

// Evidence only: callers still need the spent recovery permit and exact inherited producer.
export function recoveryHostLease(git:FleetGit,side:string,checkout:string,previousHost:string,now:number){
    return matchRecoveryHostLease(sideLeaseHistory(git,side),checkout,previousHost,now);
}
export async function recoveryHostLeaseAsync(git: FleetGitAsync, side: string, checkout: string, previousHost: string, now: number) {
    return matchRecoveryHostLease(await sideLeaseHistoryAsync(git, side), checkout, previousHost, now);
}

// The remote ref is the authority. A contender writes a child of the exact head it read.
// An ordinary fast-forward push lets only one child of that head win. No local branch,
// worktree, remote-tracking ref, or fleet-data index is changed by an acquisition or renewal.
// `window` makes the Git runner of the acquisition and of its ref check; tests pass one that fails on purpose.
export function acquireFleetLease(root: string, side: string, now = Date.now, window: typeof fleetGitWindow = fleetGitWindow) {
    if (!SIDE_NAME.test(side)) throw Error('invalid fleet lease side');
    const holder = fleetCheckoutId(root), host = hostname(), pid = process.pid;
    let epoch: string = randomUUID();
    const ref = 'refs/heads/fleet-lease/' + side;
    const git = window(root);
    const refs = readFleetGitRefs(git, [ref, LEGACY_REF]);
    let head = refs.get(ref);
    if (head) {
        let body: string;
        try { body = git(['show', '-s', '--format=%B', head]); }
        catch (error) {
            if (!MISSING_GIT_OBJECT.test(String(error))) throw error;
            git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', head]);
            body = git(['show', '-s', '--format=%B', head]);
        }
        const old = parseRemote(body, side);
        const localSuccessor = old.host === host && old.holder === holder && deadLocalPid(old.pid);
        if (now() - old.at < FLEET_LEASE_TTL_MS && !localSuccessor) throw Error('fleet controller lease held by ' + old.host + ' pid ' + old.pid);
        // A routine controller rollout can adopt detached workers. After an expiry or
        // remote takeover, use a new epoch so an old orphan cannot start another session.
        if (localSuccessor && now() - old.at < FLEET_LEASE_TTL_MS - DRAIN_MS
            && fleetLeaseAllowsWorker(root, side + ':' + old.epoch, now())) epoch = old.epoch;
    } else {
        const legacy = refs.get(LEGACY_REF);
        if (legacy) {
            git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', legacy]);
            const path = 'fleet/leases/' + side + '.json';
            if (git(['ls-tree', '--name-only', legacy, '--', path]) === path) {
                const old = JSON.parse(git(['show', legacy + ':' + path]));
                if (typeof old?.host !== 'string' || !Number.isSafeInteger(old?.at) || !Number.isSafeInteger(old?.pid)) throw Error('legacy fleet lease has an invalid record');
                if (now() - old.at < LEASE_MAX_AGE_MS && !(old.host === host && deadLocalPid(old.pid))) {
                    throw Error('legacy fleet controller lease held by ' + old.host + ' pid ' + old.pid);
                }
            }
        }
    }
    const workerHolder = side + ':' + epoch, at = now(), deadline = performance.now() + FLEET_LEASE_TTL_MS - DRAIN_MS;
    const tree = git(['hash-object', '-w', '-t', 'tree', '--stdin'], '');
    const record: RemoteLease = { side, host, holder, epoch, pid, at };
    const commit = commitFleetGitRecord(git, head, tree, JSON.stringify(record));
    try { pushFleetGitRecord(git, ref, commit); }
    catch (error) {
        // A lost push reply is not a lost acquisition when the authority names this exact record.
        let remote: string | undefined;
        try { remote = readFleetGitRefs(window(root, undefined, REF_CHECK_MS), [ref]).get(ref); } catch { /* unconfirmed */ }
        if (remote !== commit) throw error;
    }
    writeFence(root, workerHolder, at + FLEET_LEASE_TTL_MS - DRAIN_MS);
    return {
        holder: workerHolder, at, commit,
        allows: () => performance.now() < deadline && now() < at + FLEET_LEASE_TTL_MS - DRAIN_MS && fleetLeaseAllowsWorker(root, workerHolder, now()),
    };
}

// On a full CPU one lease push takes 31 s (gh.exe, which gives Git the credential, starts twice). A renewal blocks no
// loop, and the lease deadline still ends it, so the long budget costs nothing.
export const FLEET_LEASE_GIT_BUDGET_MS = 60_000;
// A read of the ref starts gh.exe too. The last look starts early enough to end before the lease does.
const LOOK_BUDGET_MS = 30_000;
const LAST_LOOK_MS = LOOK_BUDGET_MS + 5_000;

export type AsyncFleetLease = {
    readonly holder: string;
    readonly consecutiveFailures: number;
    allows(): boolean;
    /** Puts the next record on the ref. After a failure `allows` tells whether the lease still stands. */
    renewAsync(): Promise<void>;
    /** Shortly before the lease ends: a read of the ref for a record that was sent and not seen to land, else null. It
     *  gives true when that record is there and the lease goes on from it. */
    lastLook(): Promise<boolean> | null;
};

/**
 * The lease of a running controller; no call blocks its loop. A renewal that does not land is not a lost lease. Another
 * checkout may take the lease only ten minutes after this controller's last record, and this controller stops at eight,
 * so until then the ref decides. A push that was given up can still land, also after a look at the ref. So the ref is
 * read again before the next record is sent and once more before the lease ends: a record of this controller there counts
 * from its own time and is the parent of the next one. A record of another controller ends the lease at once. A ref that
 * cannot be read says nothing, and the deadline stands.
 */
export async function acquireAsyncFleetLease(root: string, side: string, opts: {
    now?: () => number;
    perfNow?: () => number;
    window?: typeof fleetGitWindowAsync;
    acquireInitial?: typeof acquireFleetLease;
    fence?: typeof writeFence;
} = {}): Promise<AsyncFleetLease> {
    const now = opts.now ?? Date.now, perfNow = opts.perfNow ?? (() => performance.now()), window = opts.window ?? fleetGitWindowAsync, fence = opts.fence ?? writeFence;
    // The default budget of a sync window is 11 s: on a full CPU the first push failed and the controller stayed down.
    const startWindow: typeof fleetGitWindow = (dir, authority, budgetMs = FLEET_LEASE_GIT_BUDGET_MS, run) => fleetGitWindow(dir, authority, budgetMs, run);
    const first = (opts.acquireInitial ?? acquireFleetLease)(root, side, now, startWindow);
    const workerHolder = first.holder, ref = 'refs/heads/fleet-lease/' + side;
    const owner = { side, host: hostname(), holder: fleetCheckoutId(root), epoch: workerHolder.slice(workerHolder.indexOf(':') + 1), pid: process.pid };
    const tree = await window(root, undefined, FLEET_LEASE_GIT_BUDGET_MS)(['hash-object', '-w', '-t', 'tree', '--stdin'], '');
    let head = first.commit, at = first.at, lost = false, failures = 0;
    let deadline = perfNow() + at + FLEET_LEASE_TTL_MS - DRAIN_MS - now();
    // Each record of this controller. An older one than `head` on the ref is the answer of a replica that lags.
    const mine = new Map([[head, { at, deadline }]]);
    let sent = head;

    const left = () => lost ? 0 : Math.min(deadline - perfNow(), at + FLEET_LEASE_TTL_MS - DRAIN_MS - now());
    const allows = () => left() > 0 && fleetLeaseAllowsWorker(root, workerHolder, now());
    // The fence comes first: a record that the workers cannot see extends nothing, and the next look takes it up again.
    const confirm = (commit: string): void => {
        const record = mine.get(commit)!;
        if (lost || commit === head || record.at < at) return;
        fence(root, workerHolder, record.at + FLEET_LEASE_TTL_MS - DRAIN_MS);
        head = commit;
        ({ at, deadline } = record);
        failures = 0;
    };
    const lose = () => {
        lost = true;
        // A failed invalidation leaves the previous conservative deadline in place.
        try { fence(root, workerHolder, 0); } catch { /* expiry remains the fence */ }
    };
    const look = async (): Promise<boolean> => {
        let remote: string | undefined;
        try { remote = (await readFleetGitRefsAsync(window(root, undefined, LOOK_BUDGET_MS), [ref])).get(ref); } catch { return false; }
        if (!remote) return false;
        if (mine.has(remote)) {
            const before = head;
            confirm(remote);
            return head !== before;
        }
        lose();
        throw Error('fleet controller lease authority unavailable or changed: the ref shows a record of another controller');
    };
    return {
        holder: workerHolder,
        allows,
        get consecutiveFailures() { return failures; },
        async renewAsync() {
            if (!allows()) { lose(); throw Error('fleet controller lease expired'); }
            let next: string | undefined, cause: unknown;
            try {
                if (sent !== head) await look();
                const git = window(root, undefined, FLEET_LEASE_GIT_BUDGET_MS);
                const record = { at: now(), deadline: perfNow() + FLEET_LEASE_TTL_MS - DRAIN_MS };
                sent = next = await commitFleetGitRecordAsync(git, head, tree, JSON.stringify({ ...owner, at: record.at }));
                mine.set(next, record);
                await pushFleetGitRecordAsync(git, ref, next);
                return confirm(next);
            } catch (error) { cause = error; }
            if (!lost) try { await look(); } catch (error) { cause = error; }
            if (head === next) return;
            failures++;
            if (!allows()) { lose(); throw cause; }
            throw Error('fleet controller lease renewal did not land; the lease stands until its deadline: ' + String((cause as Error)?.message ?? cause));
        },
        lastLook: () => sent !== head && allows() && left() < LAST_LOOK_MS ? look() : null,
    };
}

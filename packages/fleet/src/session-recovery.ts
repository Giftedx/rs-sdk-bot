// Standalone automatic session-recovery orchestration wrapping core recovery primitives without coordinator proposal queues.
// Evaluates held live sessions, honors owner pauses and global infra circuit-breaker backoff, archives stale recovery
// leases, and runs direct session cleanup retries with bounded per-end attempt tracking.
// Usage: bun packages/fleet/src/session-recovery.ts [--dry] [--json] [--root=<dir>] | --refund=<account> --reason=<text>
import { LIVE_SERVER } from '../../core/src/websocket-proxy';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { loadOwners, mySide } from '../../core/src/fleet';
import { readFleetAccountClaim } from '../../core/src/fleet-trade-claim';
import { leanBunEnv } from '../../core/src/lean-bun-env';
import { isLocalServer } from '../../core/src/localserver';
import { atomicJson, ownerPlanPath } from '../../core/src/plan-lock';
import {
    findStopFile,
    hasStopFile,
    lifecycleReadRoots,
    liveRoot,
    readStopFile,
    statusReadDirs,
} from '../../core/src/practice-paths';
import { processMatchesRecent, processStartTimes } from '../../core/src/proc';
import { BOOTSTRAP_STATUS_AGE_MS } from '../../core/src/session-admission';
import { attemptOutcome, lifecycleServerDir, listAttempts, localSwarmObservation, readLogoutProof, resolveLifecycleRoot, type LogoutProof } from '../../core/src/session-lifecycle';
import { isFleetAccountName } from '../../core/src/account-name';
import { savedProcessAlive, type ProcessStarts } from '../../core/src/session-takeover';
import {
    RECOVERY_SCHEMA,
    RECOVERY_SCRIPT,
    recoverSession,
    recoveryCloseModal,
    recoveryReady,
    validateRecoveryRequest,
    type RecoveryRequest,
} from '../../core/src/session-recovery';
import {
    FLEET_HEARTBEAT_MAX_MS,
    checkRecoveryAssignments,
    heldRecoveryOwners,
    verifyNativeRecoveryProof,
    type ControlledRecoveryRequest,
} from '../../core/src/session-recovery-permit';
import { PROTECTED_IRONMAN_ACCOUNTS, ironmanPartners } from '../../core/src/ironman-accounts';
import { RESERVED_ACCOUNTS } from '../../core/src/specialist-boards';
import { swarmWroteStop } from '../../core/src/stop-text';
import { cachedLaunchRevision, cachedReleaseFor } from '../../core/src/worker-release';
import { InfraCircuitBreaker, classifyInfraFault } from './infra-circuit-breaker';

export {
    RECOVERY_SCHEMA,
    RECOVERY_SCRIPT,
    recoverSession,
    recoveryCloseModal,
    recoveryReady,
    validateRecoveryRequest,
    type RecoveryRequest,
};

export { LIVE_SERVER };
export const MAX_RECOVERY_ATTEMPTS = 2;
export const RECOVERY_BUDGET_COOLDOWN_MS = 30 * 60_000;
export const MAX_CONCURRENT_RECOVERIES = 3;
// An Iron Man run account takes its dropped session back through its own live-runner job (swarm live repair).
export const NEVER_RECOVERED: readonly string[] = [...RESERVED_ACCOUNTS, 'afknight', ...PROTECTED_IRONMAN_ACCOUNTS];
const NEVER_RECOVERED_SET = new Set<string>(NEVER_RECOVERED);
export { RECOVERABLE_END, recoveryEndOf } from '../../core/src/session-mission';
import { RECOVERABLE_END, recoveryEndOf } from '../../core/src/session-mission';
export const END_SETTLE_MS = BOOTSTRAP_STATUS_AGE_MS + 5 * 60_000;
// The start of the reason a live recovery is deferred with when no native qualification matches the current source.
// The watchdog reads it to dispatch the hosted qualification (recovery-qualify.ts ensureHostedQualification).
export const QUALIFICATION_MISSING = 'current native recovery qualification missing';

export type EndRecord = { at: number; reason: string; revision?: string };
export type ClaimView = { phase: 'held' | 'released'; kind?: string; orderId?: string; pid?: number; host?: string; at?: number } | null;
export type Eligibility = { eligible: true; endedAt: number } | { eligible: false; reason: string; log: boolean };
export type LeaseState = 'none' | 'held' | 'stale';

// `refund`: the owner gave back the attempts that this end spent so far (session-recovery.ts --refund). It carries
// `ok: true`, so an older reader does not count it as a failure.
export type StandaloneRecoveryRecord = {
    at: number;
    account: string;
    endedAt: number;
    ok: boolean;
    infraFault?: boolean;
    refund?: true;
    recoveryRelease?: string;
    reason: string;
};

export function recoveryClosureDigest(root: string): string | undefined {
    try {
        return cachedReleaseFor(['scripts/session-check.ts', RECOVERY_SCRIPT], root);
    } catch {
        return undefined;
    }
}

const stamp = (now: number) => new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'z').toLowerCase();
const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const readJson = (file: string, fallback: any) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };

// Recovery clears or ignores only a stop file that holds one of the exact texts the swarm writes (core stop-text.ts,
// as scripts/cloud-recover.ts does). A fleet-health pause and any other text are holds that recovery keeps.
export function swarmWroteStopText(text: string): boolean {
    return swarmWroteStop(text);
}

export function clearSwarmStops(root: string, accounts: readonly string[]): string[] {
    if (hasStopFile('swarm', root)) return [];
    const cleared: string[] = [];
    for (const account of accounts) {
        const file = findStopFile(account, root);
        if (!file) continue;
        let text = '';
        try { text = readFileSync(file, 'utf8'); } catch { continue; }
        if (!swarmWroteStopText(text)) continue;
        try { rmSync(file, { force: true }); cleared.push(account); } catch { /* keep if held open */ }
    }
    return cleared;
}

export function endSettled(end: Pick<EndRecord, 'at' | 'reason'>, now: number): boolean {
    return end.reason.startsWith('exit orphaned: attempt ') || now - end.at >= END_SETTLE_MS;
}

export function assessRecoveryEligibility(v: {
    proof: LogoutProof;
    claim: ClaimView;
    end: EndRecord | undefined;
    stopText: string | undefined;
    pidAlive: (pid: number) => boolean;
    processStarts?: ProcessStarts;
    host: string;
    retried?: boolean;
    now?: number;
}): Eligibility {
    if (v.proof.state !== 'held') return { eligible: false, reason: `logout proof ${v.proof.state}`, log: false };
    if (v.stopText !== undefined && !swarmWroteStopText(v.stopText)) {
        return { eligible: false, reason: 'owner stop file holds the account', log: true };
    }
    const claimOwnerAlive = (claim: NonNullable<ClaimView>): boolean =>
        claim.host === v.host && typeof claim.pid === 'number' && (
            Number.isFinite(claim.at)
                ? savedProcessAlive(claim.pid, claim.at!, v.processStarts, v.pidAlive)
                : v.pidAlive(claim.pid)
        );
    const isReleasedTrade = v.claim?.phase === 'released'
        && (typeof v.claim.orderId === 'string' || (typeof v.claim.kind === 'string' && v.claim.kind !== 'swarm'))
        && v.proof.reason !== 'session active or outcome unknown';
    if (!v.claim || v.claim.phase !== 'held') {
        if (!v.end) return { eligible: false, reason: 'end record gone; manual diagnosis required', log: true };
        if (isReleasedTrade) {
            if (claimOwnerAlive(v.claim!)) {
                return { eligible: false, reason: 'worker still alive', log: false };
            }
        } else if (!v.end.reason.startsWith(`exit orphaned: attempt ${v.proof.attemptId} `)) {
            return { eligible: false, reason: 'no held fleet account claim', log: endSettled(v.end, v.now ?? Date.now()) };
        }
    } else {
        const ownerAlive = claimOwnerAlive(v.claim);
        // A trade worker that still runs holds its claim by design, so that refusal is not logged. A held trade claim
        // with no live worker on this host is logged: it can block the account until its trade is reconciled.
        if (v.claim.kind !== 'swarm') return { eligible: false, reason: 'claim is held by a trade order', log: !ownerAlive };
        if (ownerAlive) return { eligible: false, reason: 'worker still alive', log: false };
    }
    if (!v.end) return { eligible: false, reason: 'end record gone; manual diagnosis required', log: true };
    const started = /^\d{13}-/.test(v.proof.attemptId) ? Number(v.proof.attemptId.slice(0, 13)) : NaN;
    if (!isReleasedTrade && v.end.at < started && !v.retried) return { eligible: false, reason: 'waiting: supervisor has not ended the held attempt', log: endSettled(v.end, v.now ?? Date.now()) };
    if (/^died\b/.test(v.end.reason)) return { eligible: false, reason: 'death requires diagnosis before recovery', log: true };
    if (!RECOVERABLE_END.test(v.end.reason)) return { eligible: false, reason: `end reason not recoverable: ${v.end.reason}`, log: true };
    return { eligible: true, endedAt: v.end.at };
}

const leaseFile = (root: string, account: string) =>
    join(root, '.practice', 'coordinator', 'session-recovery', 'accounts', account.toLowerCase(), 'lease.json');

export function recoveryLeaseState(root: string, account: string, alive: (pid: number) => boolean = pidAlive, now = Date.now()): LeaseState {
    if (!existsSync(leaseFile(root, account))) return 'none';
    return heldRecoveryOwners(root, [], alive, now).some(h => h.account.toLowerCase() === account.toLowerCase()) ? 'held' : 'stale';
}

export function archiveStaleLease(root: string, account: string, now: number): string {
    const file = leaseFile(root, account);
    const dir = resolve(file, '..');
    const baseName = `lease-stale-${stamp(now)}`;
    let to = join(dir, `${baseName}.json`);
    if (existsSync(to)) {
        to = join(dir, `${baseName}-${randomUUID().slice(0, 6)}.json`);
    }
    renameSync(file, to);
    return to;
}

export function standaloneHistoryFile(root: string): string {
    return join(liveRoot(root), 'session-recovery', 'history.jsonl');
}

export function readStandaloneHistory(root: string): StandaloneRecoveryRecord[] {
    const file = standaloneHistoryFile(root);
    if (!existsSync(file)) return [];
    const out: StandaloneRecoveryRecord[] = [];
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
            const parsed = JSON.parse(line);
            if (typeof parsed?.account === 'string' && Number.isFinite(parsed?.endedAt) && typeof parsed?.ok === 'boolean') {
                out.push(parsed as StandaloneRecoveryRecord);
            }
        } catch { /* ignore truncated line */ }
    }
    return out;
}

export function recordStandaloneAttempt(root: string, entry: StandaloneRecoveryRecord): void {
    const file = standaloneHistoryFile(root);
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify(entry) + '\n');
}

export interface RecoveryBudgetResetOptions {
    readonly now?: number;
    readonly currentRelease?: string;
    readonly cooldownMs?: number;
}

// The spent attempts of each `account|endedAt`: the failures that were no infrastructure fault, after its newest refund.
// When reset options are supplied, entries from a prior recoveryRelease or older than cooldownMs automatically reset.
export function spentAttemptsByEnd(
    history: readonly StandaloneRecoveryRecord[],
    opts?: RecoveryBudgetResetOptions,
): Map<string, number> {
    const spent = new Map<string, number>();
    const lastFailureAt = new Map<string, number>();
    const currentRelease = opts?.currentRelease;
    for (const r of history) {
        const key = `${r.account.toLowerCase()}|${r.endedAt}`;
        if (r.refund === true) {
            spent.delete(key);
            lastFailureAt.delete(key);
        } else if (!r.ok && !r.infraFault) {
            if (currentRelease && r.recoveryRelease && r.recoveryRelease !== currentRelease) {
                continue;
            }
            spent.set(key, (spent.get(key) ?? 0) + 1);
            lastFailureAt.set(key, Math.max(lastFailureAt.get(key) ?? 0, r.at));
        }
    }
    if (opts?.now !== undefined) {
        const cooldownMs = opts.cooldownMs ?? RECOVERY_BUDGET_COOLDOWN_MS;
        for (const [key, at] of lastFailureAt) {
            if (opts.now - at >= cooldownMs) spent.delete(key);
        }
    }
    return spent;
}

// The `account|endedAt` keys that a recovery was tried for, with any outcome. A recovery can leave a producer attempt
// newer than the end (assessRecoveryEligibility `retried`), and a refund gives back attempts, not the fact of a try.
export function triedEnds(
    history: readonly StandaloneRecoveryRecord[],
    opts?: RecoveryBudgetResetOptions,
): Set<string> {
    const tried = new Set<string>();
    const lastTriedAt = new Map<string, number>();
    const currentRelease = opts?.currentRelease;
    for (const r of history) {
        if (!r.ok || r.refund === true) {
            if (currentRelease && r.recoveryRelease && r.recoveryRelease !== currentRelease) {
                continue;
            }
            const key = `${r.account.toLowerCase()}|${r.endedAt}`;
            tried.add(key);
            lastTriedAt.set(key, Math.max(lastTriedAt.get(key) ?? 0, r.at));
        }
    }
    if (opts?.now !== undefined) {
        const cooldownMs = opts.cooldownMs ?? RECOVERY_BUDGET_COOLDOWN_MS;
        for (const [key, at] of lastTriedAt) {
            if (opts.now - at >= cooldownMs) tried.delete(key);
        }
    }
    return tried;
}

export function spentStandaloneAttempts(
    history: readonly StandaloneRecoveryRecord[],
    account: string,
    endedAt: number,
    opts?: RecoveryBudgetResetOptions,
): number {
    return spentAttemptsByEnd(history, opts).get(`${account.toLowerCase()}|${endedAt}`) ?? 0;
}

export function recoveryBudgetExhaustedAccounts(
    root: string,
    opts?: RecoveryBudgetResetOptions & {
        readonly history?: readonly StandaloneRecoveryRecord[];
        readonly ended?: ReadonlyMap<string, EndRecord>;
    },
): Set<string> {
    const now = opts?.now ?? Date.now();
    const currentRelease = opts?.currentRelease ?? recoveryClosureDigest(root);
    const history = opts?.history ?? readStandaloneHistory(root);
    const ended = opts?.ended ?? loadEndedRecords(join(root, '.practice', 'swarm-deaths.json'));
    const spent = spentAttemptsByEnd(history, { now, currentRelease, cooldownMs: opts?.cooldownMs });
    const exhausted = new Set<string>();
    const partners = ironmanPartners(readJson(ownerPlanPath(root), {}));
    for (const lower of new Set([...ended.keys(), ...partners.keys()])) {
        const end = recoveryEndOf(lower, ended, partners);
        if (!end) continue;
        if ((spent.get(`${lower}|${end.at}`) ?? 0) >= MAX_RECOVERY_ATTEMPTS) {
            exhausted.add(lower);
        }
    }
    return exhausted;
}

// Gives back the attempts that the account's current end spent, for a fault the budget should not have counted. The
// account must still be held and its end recorded; the reason is written beside the refund.
export function refundStandaloneAttempts(root: string, account: string, reason: string, now = Date.now(), server = LIVE_SERVER): StandaloneRecoveryRecord {
    const lower = account.trim().toLowerCase();
    if (!/^[a-z0-9_ -]{1,12}$/.test(lower)) throw Error('refund: invalid account');
    if (!reason.trim()) throw Error('refund: a reason is required');
    const end = recoveryEndOf(lower, loadEndedRecords(join(root, '.practice', 'swarm-deaths.json')), ironmanPartners(readJson(ownerPlanPath(root), {})));
    if (!end) throw Error(`refund: ${lower} has no recorded end`);
    const proof = readLogoutProof(lower, server, { root: resolveLifecycleRoot(lower, server, root) });
    if (proof.state !== 'held') throw Error(`refund: ${lower} logout proof is ${proof.state}, not held`);
    const spent = spentStandaloneAttempts(readStandaloneHistory(root), lower, end.at);
    if (spent === 0) throw Error(`refund: ${lower} has spent no attempt for its end`);
    const record: StandaloneRecoveryRecord = { at: now, account: lower, endedAt: end.at, ok: true, refund: true, reason: `refund of ${spent}: ${reason.trim().slice(0, 300)}` };
    recordStandaloneAttempt(root, record);
    return record;
}

export function findAccountStatus(root: string, account: string, server?: string): any {
    const target = `${account.toLowerCase()}.json`;
    const serverLower = server?.toLowerCase();
    for (const dir of statusReadDirs(root)) {
        if (!existsSync(dir)) continue;
        const exact = join(dir, `${account}.json`);
        const lowerFile = join(dir, target);
        let matchPath: string | null = existsSync(exact) ? exact : (exact !== lowerFile && existsSync(lowerFile) ? lowerFile : null);
        if (!matchPath) {
            try {
                const match = readdirSync(dir).find(f => f.toLowerCase() === target);
                if (match) matchPath = join(dir, match);
            } catch { continue; }
        }
        if (!matchPath) continue;
        const row = readJson(matchPath, null);
        if (row && (!serverLower || (typeof row.server === 'string' && row.server.toLowerCase() === serverLower))) return row;
    }
    return null;
}

export function loadEndedRecords(file: string): Map<string, EndRecord> {
    const raw = readJson(file, {});
    const map = new Map<string, EndRecord>();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map;
    for (const [k, v] of Object.entries(raw as Record<string, any>)) {
        if (typeof k === 'string' && Number.isFinite(v?.at) && typeof v?.reason === 'string') {
            map.set(k.toLowerCase(), { at: v.at, reason: v.reason, ...(typeof v.revision === 'string' ? { revision: v.revision } : {}) });
        }
    }
    return map;
}

export type StandaloneRecoveryPassOptions = {
    root?: string;
    side?: string;
    server?: string;
    account?: string;
    dry?: boolean;
    now?: () => number;
    pidAlive?: (pid: number) => boolean;
    host?: string;
    breaker?: InfraCircuitBreaker;
    owners?: ReadonlyMap<string, { side: string; server: string }>;
    readClaim?: (account: string) => ClaimView;
    executeRecovery?: (target: { account: string; endedAt: number; server: string }) => Promise<{ ok: boolean; detail: string; deferred?: boolean }>;
    log?: (line: string) => void;
    processStarts?: ProcessStarts;
    passChoosingWaitMs?: number;
    maxConcurrent?: number;
};

export type StandaloneRecoveryPassResult = {
    ok: boolean;
    dry: boolean;
    blockedByStop?: string;
    blockedByCircuit?: string;
    blockedByPass?: number;
    targets: { account: string; endedAt: number }[];
    recovered: string[];
    failed: string[];
    // endedAt: the end the deferred recovery waits on (a qualification must be newer than it).
    skipped: { account: string; reason: string; endedAt?: number }[];
};

// One pass at a time. A pass with several recoveries (about 70 s each) outlives the watchdog's five-minute interval, and
// a second pass then meets the first one's repair lease and its recoveries. Admission is Lamport's bakery over one
// record per pass in this folder, each written atomically under its own name: a pass marks itself `choosing`, takes a
// ticket one above every live ticket it reads, clears `choosing`, waits a bounded time while another live pass is
// choosing, and runs only if no live pass is still choosing or holds a lower ticket (a tie goes to the lower pid). A
// pass that started late, or was delayed before its record, reads the ticket of the pass that runs and takes a higher
// one, so it defers. A record whose process is gone is removed; no pass removes a live one. Deferring never waits for
// a whole pass: the next watchdog pass tries again.
export const recoveryPassDir = (root: string): string => join(liveRoot(root), 'session-recovery', 'passes');
export const PASS_CHOOSING_WAIT_MS = 10_000;
type PassRecord = { pid: number; at: number; choosing: boolean; ticket: number };
export const passAhead = (other: Pick<PassRecord, 'pid' | 'ticket'>, mine: Pick<PassRecord, 'pid' | 'ticket'>): boolean =>
    other.ticket < mine.ticket || (other.ticket === mine.ticket && other.pid < mine.pid);

export async function runStandaloneRecoveryPass(opts: StandaloneRecoveryPassOptions = {}): Promise<StandaloneRecoveryPassResult> {
    if (opts.dry === true) return runOneRecoveryPass(opts);
    const root = resolve(opts.root ?? resolve(import.meta.dir, '../../..'));
    const log = opts.log ?? ((line: string) => console.log(`FLEET_RECOVERY ${line}`));
    const alive = opts.pidAlive ?? pidAlive;
    const dir = recoveryPassDir(root), at = Date.now(), own = join(dir, `${process.pid}-${at}.json`);
    const others = (): PassRecord[] => readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        if (!name.endsWith('.json') || path === own) return [];
        const r = readJson(path, null);
        if (!Number.isSafeInteger(r?.pid) || r.pid <= 0 || !Number.isFinite(r?.at) || typeof r?.choosing !== 'boolean' || !Number.isSafeInteger(r?.ticket)) return [];
        if (!savedProcessAlive(r.pid, r.at, opts.processStarts, alive)) { rmSync(path, { force: true }); return []; }
        return [r as PassRecord];
    });
    mkdirSync(dir, { recursive: true });
    atomicJson(own, { pid: process.pid, at, choosing: true, ticket: 0 } satisfies PassRecord);
    try {
        const mine: PassRecord = { pid: process.pid, at, choosing: false, ticket: 1 + Math.max(0, ...others().map(o => o.ticket)) };
        atomicJson(own, mine);
        const until = Date.now() + (opts.passChoosingWaitMs ?? PASS_CHOOSING_WAIT_MS);
        let seen = others();
        while (seen.some(o => o.choosing) && Date.now() < until) { await Bun.sleep(200); seen = others(); }
        const ahead = seen.find(o => o.choosing || passAhead(o, mine));
        if (ahead) {
            log(`deferred: recovery pass pid ${ahead.pid} ${ahead.choosing ? 'still choosing' : 'still running'}`);
            return { ok: true, dry: false, blockedByPass: ahead.pid, targets: [], recovered: [], failed: [], skipped: [] };
        }
        return await runOneRecoveryPass(opts);
    } finally {
        rmSync(own, { force: true });
    }
}

async function runOneRecoveryPass(opts: StandaloneRecoveryPassOptions): Promise<StandaloneRecoveryPassResult> {
    const root = resolve(opts.root ?? resolve(import.meta.dir, '../../..'));
    const dry = opts.dry === true;
    const nowFn = opts.now ?? Date.now;
    const now = nowFn();
    const alive = opts.pidAlive ?? pidAlive;
    const host = opts.host ?? hostname();
    const server = opts.server ?? LIVE_SERVER;
    const side = opts.side ?? mySide();
    const log = opts.log ?? ((line: string) => console.log(`FLEET_RECOVERY ${line}`));
    const breaker = opts.breaker ?? new InfraCircuitBreaker({
        stateFile: join(liveRoot(root), 'infra-circuit-breaker.json'),
        now: nowFn,
    });

    for (const flag of ['coordinator', 'swarm', 'session-recovery']) {
        if (hasStopFile(flag, root)) {
            const msg = `refused: stop-${flag} active`;
            log(msg);
            return { ok: true, dry, blockedByStop: flag, targets: [], recovered: [], failed: [], skipped: [] };
        }
    }

    const circuit = breaker.canProceed();
    if (!circuit.allowed) {
        log(`deferred by infra circuit breaker (${circuit.reason})`);
        return { ok: true, dry, blockedByCircuit: circuit.reason, targets: [], recovered: [], failed: [], skipped: [] };
    }

    const owners = opts.owners ?? loadOwners();
    const ended = loadEndedRecords(join(root, '.practice', 'swarm-deaths.json'));
    const plan = readJson(ownerPlanPath(root), {});
    const partners = ironmanPartners(plan);
    const history = readStandaloneHistory(root);
    const cloud = side !== 'local';
    const readClaim = opts.readClaim ?? ((account: string) => readFleetAccountClaim(root, { account, server }) as ClaimView);

    const targets: { account: string; endedAt: number }[] = [];
    const skipped: { account: string; reason: string; endedAt?: number }[] = [];

    const accountFilter = opts.account?.trim().toLowerCase();
    const serverLower = server.toLowerCase();
    const currentRecoveryRelease = recoveryClosureDigest(root);
    const budgetOpts: RecoveryBudgetResetOptions = { now, currentRelease: currentRecoveryRelease };
    const spentAttemptCounts = spentAttemptsByEnd(history, budgetOpts), tried = triedEnds(history, budgetOpts);
    let heldRecoverySet: Set<string> | null = null;
    const isRecoveryLeaseHeld = (account: string): boolean => {
        if (!existsSync(leaseFile(root, account))) return false;
        heldRecoverySet ??= new Set(heldRecoveryOwners(root, [], alive, now).map(h => h.account.toLowerCase()));
        return heldRecoverySet.has(account.toLowerCase());
    };

    const candidates = new Set(owners.keys());
    if (!cloud) {
        for (const name of ended.keys()) if (isFleetAccountName(name)) candidates.add(name);
        for (const lifecycle of lifecycleReadRoots(root)) {
            const dir = lifecycleServerDir(server, lifecycle);
            if (!existsSync(dir)) continue;
            for (const name of readdirSync(dir)) if (isFleetAccountName(name)) candidates.add(name.toLowerCase());
        }
    }
    for (const lower of candidates) {
        const owner = owners.get(lower);
        if (accountFilter && lower !== accountFilter) continue;
        if (owner && (owner.side !== side || owner.server.toLowerCase() !== serverLower)) continue;
        if (NEVER_RECOVERED_SET.has(lower)) continue;

        const proof = readLogoutProof(lower, server, { root: resolveLifecycleRoot(lower, server, root) });
        if (proof.state !== 'held') continue;

        const status = findAccountStatus(root, lower, server);
        if (status && !status.result && Number.isFinite(status.at) && now - status.at < 60_000) continue;

        let claim: ClaimView = null;
        try {
            claim = readClaim(lower);
            breaker.recordSuccess('remote_git_claim');
        } catch (err) {
            const tripped = breaker.recordFailure(err);
            const reason = `claim unreadable: ${String(err).slice(0, 140)}`;
            skipped.push({ account: lower, reason });
            log(`${lower}: ${reason}`);
            if (tripped.tripped) {
                const statusNow = breaker.canProceed();
                log(`infra circuit breaker tripped (${tripped.kind}); halting remaining claim checks`);
                return { ok: true, dry, blockedByCircuit: statusNow.reason, targets, recovered: [], failed: [], skipped };
            }
            continue;
        }

        const stopText = readStopFile(lower, root);
        const end = recoveryEndOf(lower, ended, partners);
        // An unlisted account defaults to local in Brain. A matching historical claim identifies the session,
        // but only an explicit owner can authorize a recovery login.
        if (!owner) {
            const local = typeof status?.name === 'string' && status.name.toLowerCase() === lower && status.sessionAttemptId === proof.attemptId
                && localSwarmObservation(root, status, claim, host);
            const reason = (local ? 'local swarm session has no listed owner' : 'local ownership unverified') + ': ' + proof.reason;
            skipped.push({ account: lower, reason, endedAt: end?.at });
            log(lower + ': refused: ' + reason);
            continue;
        }
        const attempts = end ? (spentAttemptCounts.get(`${lower}|${end.at}`) ?? 0) : 0;
        const e = assessRecoveryEligibility({
            proof,
            claim,
            end,
            stopText,
            pidAlive: alive,
            processStarts: opts.processStarts,
            host,
            retried: end !== undefined && tried.has(`${lower}|${end.at}`),
            now,
        });
        if (!e.eligible) {
            if (e.log) {
                skipped.push({ account: lower, reason: e.reason });
                log(`${lower}: refused: ${e.reason}`);
            }
            continue;
        }
        try {
            checkRecoveryAssignments(root, lower, plan, partners.get(lower) ?? [], nowFn);
        } catch (error) {
            const reason = error instanceof Error && error.message.startsWith('recovery ') ? error.message : 'recovery assignment evidence unavailable';
            skipped.push({ account: lower, reason, endedAt: e.endedAt });
            log(lower + ': refused: ' + reason);
            continue;
        }
        if (attempts >= MAX_RECOVERY_ATTEMPTS) {
            const reason = `attempt budget reached (${attempts}/${MAX_RECOVERY_ATTEMPTS})`;
            skipped.push({ account: lower, reason });
            log(`${lower}: refused: ${reason}`);
            continue;
        }
        if (!cloud && !endSettled(end!, now)) {
            continue;
        }
        if (isRecoveryLeaseHeld(lower)) {
            const reason = 'active recovery child lease held';
            skipped.push({ account: lower, reason });
            log(`${lower}: refused: ${reason}`);
            continue;
        }
        targets.push({ account: lower, endedAt: e.endedAt });
    }

    if (!targets.length) {
        return { ok: true, dry, targets: [], recovered: [], failed: [], skipped };
    }

    if (dry) {
        for (const t of targets) log(`${t.account}: would recover standalone (endedAt=${t.endedAt})`);
        return { ok: true, dry: true, targets, recovered: [], failed: [], skipped };
    }

    const recovered: string[] = [];
    const failed: string[] = [];
    const runner = opts.executeRecovery ?? (async (target: { account: string; endedAt: number; server: string }) => {
        if (!isLocalServer(target.server)) {
            return executeControlledLiveRecovery(target, { root, now: nowFn, pidAlive: alive, useSlot: true });
        }
        return { ok: false, detail: 'direct recovery session runner required for local execution' };
    });

    const concurrency = Math.max(1, Math.min(opts.maxConcurrent ?? MAX_CONCURRENT_RECOVERIES, targets.length));
    let nextIdx = 0;
    let blockedByCircuit: string | undefined;
    let haltRemaining = false;

    const runOne = async (target: { account: string; endedAt: number }) => {
        if (haltRemaining) return;
        const gate = breaker.canProceed();
        if (!gate.allowed) {
            if (!blockedByCircuit) {
                blockedByCircuit = gate.reason;
                haltRemaining = true;
                log(`paused before ${target.account}: ${gate.reason}`);
            }
            return;
        }
        if (recoveryLeaseState(root, target.account, alive, nowFn()) === 'stale') {
            const archived = archiveStaleLease(root, target.account, nowFn());
            log(`${target.account}: archived stale recovery lease at ${archived}`);
        }
        clearSwarmStops(root, [target.account]);
        try {
            const res = await runner({ account: target.account, endedAt: target.endedAt, server });
            if (res.deferred) {
                skipped.push({ account: target.account, reason: res.detail, endedAt: target.endedAt });
                log(`${target.account}: deferred without burning budget (${res.detail})`);
                return;
            }
            const faultKind = res.ok ? null : classifyInfraFault(res.detail);
            if (faultKind) {
                breaker.recordFailure(res.detail, faultKind);
                recordStandaloneAttempt(root, {
                    at: nowFn(),
                    account: target.account,
                    endedAt: target.endedAt,
                    ok: false,
                    infraFault: true,
                    reason: res.detail.slice(0, 200),
                });
                skipped.push({ account: target.account, reason: `infra fault (${faultKind}): ${res.detail}` });
                log(`${target.account}: deferred on ${faultKind} without burning budget`);
                haltRemaining = true;
                return;
            }
            if (res.ok) {
                breaker.recordSuccess();
                recovered.push(target.account);
                recordStandaloneAttempt(root, {
                    at: nowFn(),
                    account: target.account,
                    endedAt: target.endedAt,
                    ok: true,
                    ...(currentRecoveryRelease ? { recoveryRelease: currentRecoveryRelease } : {}),
                    reason: res.detail.slice(0, 200),
                });
                log(`${target.account}: recovered (${res.detail})`);
            } else {
                failed.push(target.account);
                recordStandaloneAttempt(root, {
                    at: nowFn(),
                    account: target.account,
                    endedAt: target.endedAt,
                    ok: false,
                    ...(currentRecoveryRelease ? { recoveryRelease: currentRecoveryRelease } : {}),
                    reason: res.detail.slice(0, 200),
                });
                log(`${target.account}: recovery failed (${res.detail})`);
            }
        } catch (err) {
            const faultKind = classifyInfraFault(err);
            const detail = String(err).slice(0, 200);
            if (faultKind) {
                breaker.recordFailure(err, faultKind);
                recordStandaloneAttempt(root, {
                    at: nowFn(),
                    account: target.account,
                    endedAt: target.endedAt,
                    ok: false,
                    infraFault: true,
                    reason: detail,
                });
                skipped.push({ account: target.account, reason: `infra fault (${faultKind}): ${detail}` });
                log(`${target.account}: deferred on ${faultKind}: ${detail}`);
                haltRemaining = true;
                return;
            }
            failed.push(target.account);
            recordStandaloneAttempt(root, {
                at: nowFn(),
                account: target.account,
                endedAt: target.endedAt,
                ok: false,
                ...(currentRecoveryRelease ? { recoveryRelease: currentRecoveryRelease } : {}),
                reason: detail,
            });
            log(`${target.account}: recovery threw (${detail})`);
        }
    };

    const workers = Array.from({ length: concurrency }, async () => {
        while (!haltRemaining && nextIdx < targets.length) {
            const target = targets[nextIdx++]!;
            await runOne(target);
        }
    });
    await Promise.all(workers);

    return {
        ok: failed.length === 0,
        dry,
        ...(blockedByCircuit ? { blockedByCircuit } : {}),
        targets,
        recovered,
        failed,
        skipped,
    };
}

export type RecoveryQualificationRef = {
    delivery: { path: string; sha256: string };
    proof: { path: string; sha256: string };
};

const sha256Buf = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');

export function findCurrentNativeRecoveryQualification(
    root: string,
    source?: string,
    endedAt = 0,
    now = Date.now(),
    expectedCapRev?: string,
): RecoveryQualificationRef | null {
    const resolvedRoot = resolve(root);
    const deliveriesRoot = join(resolvedRoot, '.practice', 'deliveries');
    if (!existsSync(deliveriesRoot)) return null;
    const runnerPath = join(resolvedRoot, RECOVERY_SCRIPT);
    if (!existsSync(runnerPath)) return null;
    let resolvedSource: string;
    let expectedCapabilityRev: string;
    try {
        const closureRev = source === undefined || expectedCapRev === undefined
            ? cachedReleaseFor(['scripts/session-check.ts', RECOVERY_SCRIPT], resolvedRoot)
            : '';
        resolvedSource = source ?? closureRev;
        expectedCapabilityRev = expectedCapRev ?? closureRev;
    } catch {
        return null;
    }
    let runnerSha256: string | null = null;
    const getRunnerSha256 = () => (runnerSha256 ??= sha256Buf(readFileSync(runnerPath)));

    let best: { at: number; ref: RecoveryQualificationRef } | null = null;
    let entries: string[] = [];
    try { entries = readdirSync(deliveriesRoot); } catch { return null; }
    let realDeliveriesAllowed: string | null = null;

    for (const dirName of entries) {
        const deliveryDir = join(deliveriesRoot, dirName);
        const reportPath = join(deliveryDir, 'report.json');
        let reportBytes: Buffer;
        let report: any;
        try {
            reportBytes = readFileSync(reportPath);
            report = JSON.parse(reportBytes.toString('utf8'));
        } catch { continue; }
        if (
            report?.ok !== true
            || report.stage !== 'delivered'
            || report.id !== 'session-recovery-only'
            || report.runtimeRevision !== expectedCapabilityRev
            || !Number.isFinite(report.at)
            || report.at <= endedAt
            || report.at > now
            || !Array.isArray(report.checks)
            || report.checks.some((c: any) => c?.exitCode !== 0 || c?.timedOut)
        ) continue;

        const gate = report.checks.find((c: any) => c?.id === 'native-session-recovery' && c?.phase === 'practice');
        if (!gate) continue;
        let stdoutPath: string;
        try {
            const detail = JSON.parse(gate.detail);
            if (typeof detail?.stdout !== 'string') continue;
            stdoutPath = realpathSync(resolve(resolvedRoot, detail.stdout));
        } catch { continue; }
        let realDeliveryDir: string;
        try { realDeliveryDir = realpathSync(deliveryDir); } catch { continue; }
        if (!stdoutPath.startsWith(realDeliveryDir + sep)) continue;

        let markers: string[];
        try {
            markers = readFileSync(stdoutPath, 'utf8').split(/\r?\n/).filter(l => l.startsWith('RECOVERY_NATIVE_PROOF '));
        } catch { continue; }
        if (markers.length !== 1) continue;

        let proofRef: { path?: unknown; sha256?: unknown };
        try { proofRef = JSON.parse(markers[0]!.slice('RECOVERY_NATIVE_PROOF '.length)); } catch { continue; }
        if (typeof proofRef?.path !== 'string' || !/^[a-f0-9]{64}$/.test(String(proofRef.sha256 ?? ''))) continue;

        let realProofPath: string;
        try {
            realProofPath = realpathSync(resolve(resolvedRoot, proofRef.path));
            if (realDeliveriesAllowed === null) realDeliveriesAllowed = realpathSync(deliveriesRoot) + sep;
        } catch { continue; }
        if (!realProofPath.startsWith(realDeliveriesAllowed)) continue;

        let proofBytes: Buffer;
        let proof: any;
        try {
            proofBytes = readFileSync(realProofPath);
            if (sha256Buf(proofBytes) !== proofRef.sha256) continue;
            proof = JSON.parse(proofBytes.toString('utf8'));
            verifyNativeRecoveryProof(proof, dirname(realProofPath), { runtimeRevision: resolvedSource, runnerSha256: getRunnerSha256() });
        } catch { continue; }

        if (!best || report.at > best.at) {
            best = {
                at: report.at,
                ref: {
                    delivery: { path: relative(resolvedRoot, reportPath).replaceAll('\\', '/'), sha256: sha256Buf(reportBytes) },
                    proof: { path: relative(resolvedRoot, realProofPath).replaceAll('\\', '/'), sha256: String(proofRef.sha256) },
                },
            };
        }
    }
    return best?.ref ?? null;
}

/**
 * The qualification of the recovery code that this checkout runs now: a native recovery proof made for the revision of
 * session-check.ts and RECOVERY_SCRIPT (recoveryClosureDigest), not the whole launch revision. A merge that does not
 * change that code keeps the proof. The recovery pass and the hosted qualification (recovery-qualify.ts) both use it.
 */
export function currentRecoveryQualification(
    root: string,
    endedAt = 0,
    now = Date.now(),
    deps: { rev?: (root: string) => string | undefined; find?: typeof findCurrentNativeRecoveryQualification } = {},
): { rev: string | undefined; ref: RecoveryQualificationRef | null } {
    const rev = (deps.rev ?? recoveryClosureDigest)(root);
    return { rev, ref: rev ? (deps.find ?? findCurrentNativeRecoveryQualification)(root, rev, endedAt, now, rev) : null };
}

export const REPAIR_LEASE_MAX_MS = 900_000;

export function acquireRepairLease(
    leaseFile: string,
    payload: { pid: number; runId: string; nonce: string; at: number },
    opts: {
        now?: number;
        pidAlive?: (pid: number) => boolean;
        processStarts?: ProcessStarts;
        maxAgeMs?: number;
    } = {},
): void {
    const serialized = JSON.stringify(payload);
    try {
        writeFileSync(leaseFile, serialized, { flag: 'wx' });
        return;
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }

    const now = opts.now ?? payload.at;
    const alive = opts.pidAlive ?? pidAlive;
    const starts = opts.processStarts ?? processStartTimes;
    const maxAgeMs = opts.maxAgeMs ?? REPAIR_LEASE_MAX_MS;

    let raw: string;
    let mtimeMs: number;
    try {
        raw = readFileSync(leaseFile, 'utf8');
        mtimeMs = statSync(leaseFile).mtimeMs;
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            writeFileSync(leaseFile, serialized, { flag: 'wx' });
            return;
        }
        throw err;
    }

    let parsed: { pid?: unknown; at?: unknown } | null = null;
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
    const ownerPid = Number(parsed?.pid);
    const ownerAt = Number.isFinite(parsed?.at) ? Number(parsed!.at) : mtimeMs;
    const expired = now - ownerAt >= maxAgeMs && now - mtimeMs >= maxAgeMs;
    const ownerLive = Number.isSafeInteger(ownerPid) && ownerPid > 0 && savedProcessAlive(ownerPid, ownerAt, starts, alive);
    if (ownerLive && !expired) {
        throw Error(`repair lease held by active pid ${ownerPid}`);
    }

    const moved = `${leaseFile}.${process.pid}.${randomUUID()}.stale`;
    try {
        renameSync(leaseFile, moved);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            writeFileSync(leaseFile, serialized, { flag: 'wx' });
            return;
        }
        throw err;
    }
    try {
        const movedRaw = readFileSync(moved, 'utf8');
        if (movedRaw !== raw) {
            try { linkSync(moved, leaseFile); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
            throw Error('repair lease changed during reclamation');
        }
    } finally {
        rmSync(moved, { force: true });
    }

    writeFileSync(leaseFile, serialized, { flag: 'wx' });
}

export type ControlledDispatchOneOptions = {
    root: string;
    account: string;
    endedAt: number;
    server: string;
    runId: string;
    nonce: string;
    source: string;
    qualification: RecoveryQualificationRef;
    timeoutMs?: number;
    pollMs?: number;
    now?: () => number;
    pidAlive?: (pid: number) => boolean;
    processStarts?: ProcessStarts;
    ownerPid?: number;
    useSlot?: boolean;
};

// Setup refusals that issue no lease, leave the account untouched and clear by themselves: the controller's capacity,
// its runtime source owner, its own release pin (missing until it restarts on the fix, or behind a newer source until
// it reloads), or a swarm heartbeat that a slow Git push held back or a restart changed. They defer the recovery and
// spend none of its attempts.
const DISPATCH_WAIT_CAUSES = new Set([
    'recovery admission waiting: memory',
    'recovery admission waiting: maxBots',
    'recovery waits for runtime source owner',
    'no worker progress: release pin missing; live starts paused',
    'no worker progress: release source changed; live starts paused',
    'recovery fleet ownership unresolved: stale',
    'recovery fleet ownership unresolved: controller',
]);

export function dispatchRefusalWaits(reason: string, cause: string, leaseReleased = false): boolean {
    return (reason === 'recovery setup refused; no lease issued; no retry' && DISPATCH_WAIT_CAUSES.has(cause))
        || (leaseReleased && DISPATCH_WAIT_CAUSES.has(cause))
        || reason.startsWith('existing recovery lease held;');
}

export type ControlledDispatchResult = { ok: boolean; detail: string; deferred?: boolean };

export async function runControlledDispatchOne(
    opts: ControlledDispatchOneOptions,
): Promise<ControlledDispatchResult> {
    const resolvedRoot = resolve(opts.root);
    const runDir = join(liveRoot(resolvedRoot), 'fleet-runs', opts.runId);
    mkdirSync(runDir, { recursive: true });

    const holderProc = typeof opts.ownerPid === 'number'
        ? null
        : Bun.spawn([process.execPath, '--smol', '-e', 'setInterval(() => {}, 60_000)', opts.runId], {
            cwd: resolvedRoot,
            env: leanBunEnv(process.env),
            windowsHide: true,
            stdin: 'ignore',
            stdout: 'ignore',
            stderr: 'ignore',
        });
    try {
        return await dispatchWithOwner(opts, resolvedRoot, runDir, opts.ownerPid ?? holderProc?.pid ?? process.pid);
    } finally {
        // The private holder owns a Windows directory handle even before the lease exists.
        if (holderProc) {
            holderProc.kill('SIGKILL');
            await holderProc.exited;
        }
    }
}

async function dispatchWithOwner(
    opts: ControlledDispatchOneOptions, resolvedRoot: string, runDir: string, ownerPid: number,
): Promise<ControlledDispatchResult> {
    const nowFn = opts.now ?? Date.now;
    const timeoutMs = opts.timeoutMs ?? 180_000;
    const pollMs = opts.pollMs ?? 500;
    const recoveryRecord = {
        status: 'running',
        runId: opts.runId,
        pid: ownerPid,
        spec: {
            kind: 'run',
            capability: 'session-recovery-only',
            account: opts.account,
            script: 'scripts/session-check.ts',
            sessionRecovery: { account: opts.account, endedAt: opts.endedAt },
            repairs: [{ account: opts.account, endedAt: opts.endedAt }],
        },
    };
    atomicJson(join(runDir, 'recovery.json'), recoveryRecord);
    atomicJson(join(runDir, 'owner.json'), { runId: opts.runId, pid: ownerPid });

    const request: ControlledRecoveryRequest = {
        schema: RECOVERY_SCHEMA,
        kind: 'session-recovery',
        account: opts.account,
        server: opts.server,
        runId: opts.runId,
        nonce: opts.nonce,
        endedAt: opts.endedAt,
        source: opts.source,
        qualification: opts.qualification,
    };
    validateRecoveryRequest(request);

    const slotsDir = join(resolvedRoot, '.practice', 'swarm-repair-slots');
    const repairFile = opts.useSlot
        ? join(slotsDir, `${opts.account.toLowerCase()}.json`)
        : join(resolvedRoot, '.practice', 'swarm-repair.json');
    if (opts.useSlot) mkdirSync(slotsDir, { recursive: true });
    const leaseFile = `${repairFile}.lease`;
    const resultsFile = join(resolvedRoot, '.practice', 'swarm-repair.json.results.jsonl');

    try {
        acquireRepairLease(
            leaseFile,
            { pid: ownerPid, runId: opts.runId, nonce: opts.nonce, at: nowFn() },
            {
                now: nowFn(),
                pidAlive: opts.pidAlive,
                processStarts: opts.processStarts,
            },
        );
    } catch (err) {
        atomicJson(join(runDir, 'recovery.json'), { ...recoveryRecord, status: 'failed' });
        // Another recovery holds the one repair lease: this account was not touched, so the attempt waits for a later pass.
        return { ok: false, deferred: true, detail: `repair lease busy: ${String(err).slice(0, 120)}` };
    }

    let finalStatus: 'succeeded' | 'failed' = 'failed';
    try {
        atomicJson(repairFile, request);
        const deadline = Date.now() + timeoutMs;
        let matchedResult: any = null;
        let readOffset = 0;
        let lastSize = -1;
        let lineTail = '';

        while (Date.now() < deadline) {
            if (existsSync(resultsFile)) {
                let size = 0;
                try { size = statSync(resultsFile).size; } catch { size = 0; }
                if (size !== lastSize) {
                    lastSize = size;
                    if (size < readOffset) {
                        readOffset = 0;
                        lineTail = '';
                    }
                    if (size > readOffset) {
                        const fd = openSync(resultsFile, 'r');
                        try {
                            const delta = size - readOffset;
                            const buf = Buffer.allocUnsafe(delta);
                            const nRead = readSync(fd, buf, 0, delta, readOffset);
                            readOffset += nRead;
                            const chunk = lineTail + buf.subarray(0, nRead).toString('utf8');
                            const lines = chunk.split(/\r?\n/);
                            lineTail = lines.pop() ?? '';
                            for (let i = lines.length - 1; i >= 0; i--) {
                                const line = lines[i]?.trim();
                                if (!line) continue;
                                try {
                                    const row = JSON.parse(line);
                                    const rawReq = typeof row?.raw === 'string' ? JSON.parse(row.raw) : null;
                                    if (rawReq?.runId === opts.runId && rawReq?.nonce === opts.nonce) {
                                        matchedResult = row.result;
                                        break;
                                    }
                                } catch { /* ignore partial line */ }
                            }
                            if (!matchedResult && lineTail.trim()) {
                                try {
                                    const row = JSON.parse(lineTail.trim());
                                    const rawReq = typeof row?.raw === 'string' ? JSON.parse(row.raw) : null;
                                    if (rawReq?.runId === opts.runId && rawReq?.nonce === opts.nonce) {
                                        matchedResult = row.result;
                                    }
                                } catch { /* partial trailing line */ }
                            }
                        } finally {
                            closeSync(fd);
                        }
                    }
                }
                if (matchedResult) break;
            }
            await Bun.sleep(pollMs);
        }

        if (!matchedResult) {
            return { ok: false, detail: `controlled recovery timed out after ${timeoutMs}ms` };
        }
        if (matchedResult.sessionRecovered !== true) {
            const reason = String(matchedResult.reason ?? 'controlled recovery did not confirm sessionRecovered');
            const cause = typeof matchedResult.setup?.cause === 'string'
                ? matchedResult.setup.cause
                : typeof matchedResult.child?.cause === 'string'
                  ? matchedResult.child.cause
                  : '';
            const leaseReleased = matchedResult.child?.leaseReleased === true;
            if (dispatchRefusalWaits(reason, cause, leaseReleased)) {
                return { ok: false, deferred: true, detail: cause ? `${reason}: ${cause}` : reason };
            }
            return { ok: false, detail: reason };
        }
        const proof = readLogoutProof(opts.account, opts.server, { root: resolveLifecycleRoot(opts.account, opts.server, resolvedRoot) });
        if (proof.state !== 'confirmed') {
            return { ok: false, detail: `logout proof after recovery is ${proof.state}` };
        }
        finalStatus = 'succeeded';
        return { ok: true, detail: `controlled recovery confirmed (${proof.attemptId})` };
    } finally {
        try {
            const cur = readJson(leaseFile, null);
            if (cur?.pid === ownerPid && cur?.runId === opts.runId && cur?.nonce === opts.nonce) {
                rmSync(leaseFile, { force: true });
            }
        } catch { /* ignore */ }
        atomicJson(join(runDir, 'recovery.json'), { ...recoveryRecord, status: finalStatus });
    }
}

export function checkRecoveryPreflightFreshness(
    root: string,
    controllerPid: number,
    now = Date.now(),
): { ok: true } | { ok: false; reason: string } {
    const statePath = join(root, '.practice', 'swarm-state.json');
    if (existsSync(statePath)) {
        const state = readJson(statePath, null);
        if (!state || typeof state !== 'object' || !Number.isFinite(state.at)) {
            return { ok: false, reason: 'controller heartbeat unreadable' };
        }
        if (state.controllerPid !== controllerPid) {
            return { ok: false, reason: 'controller heartbeat pid mismatch' };
        }
        const ageMs = now - state.at;
        if (ageMs < 0 || ageMs > FLEET_HEARTBEAT_MAX_MS) {
            return { ok: false, reason: `controller heartbeat stale (${Math.round(ageMs)}ms)` };
        }
    }
    const fencePath = join(root, '.practice', 'fleet-controller-fence.json');
    if (existsSync(fencePath)) {
        const fence = readJson(fencePath, null);
        if (!fence || typeof fence !== 'object' || !Number.isSafeInteger(fence.until) || now >= fence.until) {
            return { ok: false, reason: 'fleet controller lease fence expired' };
        }
    }
    return { ok: true };
}

export async function executeControlledLiveRecovery(
    target: { account: string; endedAt: number; server: string },
    opts: { root: string; now?: () => number; pidAlive?: (pid: number) => boolean; useSlot?: boolean },
): Promise<{ ok: boolean; detail: string; deferred?: boolean }> {
    const resolvedRoot = resolve(opts.root);
    const nowFn = opts.now ?? Date.now;
    const alive = opts.pidAlive ?? pidAlive;
    const ownerFile = join(liveRoot(resolvedRoot), 'swarm-owner.json');
    const owner = readJson(ownerFile, null);

    if (
        !owner
        || !Number.isSafeInteger(owner.pid)
        || owner.pid < 1
        || typeof owner.nonce !== 'string'
        || !owner.nonce
        || !alive(owner.pid)
        || !processMatchesRecent(owner.pid, owner.nonce)
    ) {
        return { ok: false, deferred: true, detail: 'swarm controller unavailable or source mismatch for controlled recovery' };
    }

    const preflight = checkRecoveryPreflightFreshness(resolvedRoot, owner.pid, nowFn());
    if (!preflight.ok) {
        return { ok: false, deferred: true, detail: `deferred: ${preflight.reason}` };
    }

    let source: string;
    try {
        source = cachedLaunchRevision(resolvedRoot);
    } catch {
        return { ok: false, deferred: true, detail: 'swarm controller unavailable or source revision unreadable for controlled recovery' };
    }

    if (owner.source !== source) {
        return { ok: false, deferred: true, detail: 'swarm controller unavailable or source mismatch for controlled recovery' };
    }

    const { rev: recoveryProofRev, ref: qualification } = currentRecoveryQualification(resolvedRoot, target.endedAt, nowFn());
    if (!qualification) {
        return {
            ok: false,
            deferred: true,
            detail: `${QUALIFICATION_MISSING} for recovery code ${recoveryProofRev?.slice(0, 12) ?? 'unreadable'} (source ${source.slice(0, 12)}); `
                + 'the watchdog runs scripts/measure/session-recovery-qualify.ts on the CI measure job',
        };
    }

    const runId = `fleet-recovery-${nowFn()}-${randomUUID().slice(0, 8)}`;
    const nonce = randomUUID();
    const childArgs = [
        '--smol',
        join(resolvedRoot, 'packages', 'fleet', 'src', 'session-recovery.ts'),
        '--dispatch-one',
        `--root=${resolvedRoot}`,
        `--account=${target.account}`,
        `--ended-at=${target.endedAt}`,
        `--server=${target.server}`,
        `--run-id=${runId}`,
        `--nonce=${nonce}`,
        `--source=${source}`,
        `--qualification=${Buffer.from(JSON.stringify(qualification), 'utf8').toString('base64url')}`,
        ...(opts.useSlot ? ['--slot'] : []),
    ];

    return new Promise((resolvePromise) => {
        const child = spawn(process.execPath, childArgs, {
            cwd: resolvedRoot,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...leanBunEnv(process.env), BUN_JSC_useBaselineJIT: '0' },
        });
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', chunk => { stdout += String(chunk); });
        child.stderr?.on('data', chunk => { stderr += String(chunk); });
        child.on('error', err => resolvePromise({ ok: false, detail: `dispatch child spawn failed: ${String(err).slice(0, 160)}` }));
        child.on('close', code => {
            const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            const marker = [...lines].reverse().find(l => l.startsWith('FLEET_DISPATCH_RESULT '));
            if (marker) {
                try {
                    const parsed = JSON.parse(marker.slice('FLEET_DISPATCH_RESULT '.length));
                    if (typeof parsed?.ok === 'boolean' && typeof parsed?.detail === 'string') {
                        resolvePromise({
                            ok: parsed.ok,
                            detail: parsed.detail,
                            ...(parsed.deferred === true ? { deferred: true } : {}),
                        });
                        return;
                    }
                } catch { /* fall through */ }
            }
            resolvePromise({
                ok: code === 0,
                detail: `${stdout} ${stderr}`.trim().slice(-200) || `dispatch child exited ${code}`,
            });
        });
    });
}

export async function runLocalRecoveryDirect(
    account: string,
    server: string,
    deps: Parameters<typeof recoverSession>[1],
    root = resolve(import.meta.dir, '../../..'),
    source?: string,
): Promise<ReturnType<typeof recoverSession>> {
    if (!isLocalServer(server)) {
        throw new Error('live authenticated recovery requires explicit authorized live transport');
    }
    const request: RecoveryRequest = {
        schema: RECOVERY_SCHEMA,
        account,
        server,
        runId: `fleet-recovery-${Date.now()}`,
        nonce: crypto.randomUUID(),
        endedAt: Date.now(),
        source: source ?? cachedLaunchRevision(root),
    };
    validateRecoveryRequest(request);
    return recoverSession(request, deps);
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    const argVal = (prefix: string) => argv.find(a => a.startsWith(prefix))?.slice(prefix.length);
    if (argv.includes('--dispatch-one')) {
        try {
            const root = resolve(argVal('--root=') ?? resolve(import.meta.dir, '../../..'));
            const account = argVal('--account=') ?? '';
            const endedAt = Number(argVal('--ended-at=') ?? 'NaN');
            const server = argVal('--server=') ?? LIVE_SERVER;
            const runId = argVal('--run-id=') ?? '';
            const nonce = argVal('--nonce=') ?? '';
            const source = argVal('--source=') ?? cachedLaunchRevision(root);
            const qualB64 = argVal('--qualification=') ?? '';
            if (!account || !Number.isFinite(endedAt) || endedAt < 0 || !runId || !nonce || !qualB64) {
                throw Error('missing or invalid --dispatch-one arguments');
            }
            const qualification = JSON.parse(Buffer.from(qualB64, 'base64url').toString('utf8')) as RecoveryQualificationRef;
            const useSlot = argv.includes('--slot');
            // This --dispatch-one process already carries --run-id=<runId> in its OS command line, so it acts
            // directly as the recovery task owner PID without spawning a redundant idle keepalive Bun child.
            const res = await runControlledDispatchOne({ root, account, endedAt, server, runId, nonce, source, qualification, ownerPid: process.pid, useSlot });
            console.log(`FLEET_DISPATCH_RESULT ${JSON.stringify(res)}`);
            process.exit(res.ok ? 0 : 1);
        } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            console.log(`FLEET_DISPATCH_RESULT ${JSON.stringify({ ok: false, detail })}`);
            process.exit(1);
        }
    }
    // The owner's refund of one account's spent attempts: it writes one history record and recovers nothing.
    if (argv.some(a => a.startsWith('--refund='))) {
        const extra = argv.find(a => !a.startsWith('--refund=') && !a.startsWith('--reason=') && !a.startsWith('--root='));
        const who = argVal('--refund=') ?? '', why = argVal('--reason=') ?? '';
        if (extra || !who || !why) {
            console.error('usage: bun packages/fleet/src/session-recovery.ts --refund=<account> --reason=<why the budget should not have counted it> [--root=<dir>]');
            process.exit(2);
        }
        try { console.log('FLEET_RECOVERY refunded ' + JSON.stringify(refundStandaloneAttempts(resolve(argVal('--root=') ?? resolve(import.meta.dir, '../../..')), who, why))); }
        catch (error) { console.error(`FLEET_RECOVERY ${String(error).slice(0, 200)}`); process.exit(1); }
        process.exit(0);
    }
    const unknown = argv.find(a => a !== '--dry' && a !== '--json' && !a.startsWith('--root=') && !a.startsWith('--account='));
    if (unknown) {
        console.error(`usage: bun packages/fleet/src/session-recovery.ts [--dry] [--json] [--root=<dir>] [--account=<name>] | --refund=<account> --reason=<text> (unexpected ${unknown})`);
        process.exit(2);
    }
    const dry = argv.includes('--dry');
    const jsonOut = argv.includes('--json');
    const root = resolve(argVal('--root=') ?? resolve(import.meta.dir, '../../..'));
    const hasAccountFlag = argv.some(a => a.startsWith('--account='));
    const account = argVal('--account=')?.trim();
    if (hasAccountFlag && !account) {
        console.error('session-recovery: --account= requires a non-empty account name');
        process.exit(2);
    }
    const res = await runStandaloneRecoveryPass({ root, dry, ...(account ? { account } : {}) });
    if (jsonOut) console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
}

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { access, readdir, readFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { isAbsolute,relative,join,resolve } from 'node:path';
import { sleepSync } from './atomic-file';
import { isLocalServer } from './localserver';
import { isLiveWorld } from './websocket-proxy';
import { lifecycleReadRoots, lifecycleRootForServer, liveLifecycleRoot, practiceRoot, repoRoot, simLifecycleRoot } from './practice-paths';

// Per-account session lifecycle receipts. The in-process session producer (inprocess.ts connectInProcess) writes
// one attempt file before its network attempt and records only events from that exact session: connect, START,
// the server end reason, logout result and close. A latest pointer moves only when a new attempt begins, so a late
// callback from an older attempt updates its own file and never the current one. Only a server-observed
// 'logged-out' end confirms logout. Credentials never enter a receipt. Practice and live servers use separate trees.
//
// Layout: <root>/<domain>/<server key>/<account key>/attempts/<attemptId>.json and .../latest.json

export const LIFECYCLE_SCHEMA = 'session-lifecycle/1';
export const DEFAULT_LIFECYCLE_ROOT = liveLifecycleRoot(repoRoot);
export const SIM_LIFECYCLE_ROOT = simLifecycleRoot(repoRoot);
export type LifecycleDomain = 'practice' | 'live';
export type LifecycleEventKind = 'connecting' | 'connected' | 'connect-failed' | 'ready' | 'ready-failed' | 'ended' | 'cut' | 'died' | 'logout' | 'closed';
export type LifecycleEvent = { at: number; kind: LifecycleEventKind; detail?: string };
export type LifecycleOwner = { pid: number; machine?: string; coordinatorRunId: string | null; workerRelease: string | null; script: string; role: string | null; participants: string[] | null; sharedClaimNonce?: string;
    specialistAuthorization?: {ticket: string; mission: string; return?: {n: number; after: string}} };
export type AttemptReceipt = {
    schema: typeof LIFECYCLE_SCHEMA; attemptId: string; account: string; server: string; domain: LifecycleDomain;
    owner: LifecycleOwner; config: { members: boolean | null }; createdAt: number; updatedAt: number; events: LifecycleEvent[];
};
export type LatestPointer = { schema: typeof LIFECYCLE_SCHEMA; account: string; server: string; domain: LifecycleDomain; attemptId: string; at: number };
export type SessionAttempt = { readonly attemptId: string; readonly account: string; readonly server: string; readonly domain: LifecycleDomain; record(kind: LifecycleEventKind, detail?: string): boolean;
    /** The end reason when this session was cut (cutReason), else null. */
    readonly cut?: string | null };

const ACCOUNT = /^[A-Za-z0-9_ -]{1,12}$/;
const SERVER = /^[A-Za-z0-9.:[\]-]{1,253}$/;
const ATTEMPT = /^\d{13}-\d{1,10}-\d{1,10}$/;
export const domainOf = (server: string): LifecycleDomain => isLocalServer(server) ? 'practice' : 'live';
const serverKey = (server: string) => server.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '_');
export function lifecycleServerDir(server: string, root: string): string {
    if (!SERVER.test(server)) throw new Error('invalid lifecycle identity');
    return join(root, domainOf(server), serverKey(server));
}
export function accountDir(account: string, server: string, root = lifecycleRootForServer(server, repoRoot)): string {
    if (!ACCOUNT.test(account)) throw new Error('invalid lifecycle identity');
    return join(lifecycleServerDir(server, root), account.toLowerCase().replace(/ /g, '_'));
}

function writeAtomic(path: string, text: string, exclusive = false): void {
    const temporary = `${path}.tmp-${process.pid}-${++sequence}`;
    try {
        writeFileSync(temporary, text);
        if (!exclusive) { replaceFile(temporary, path); return; }
        linkSync(temporary, path);
    } catch (e) {
        try { rmSync(temporary, { force: true }); } catch { /* keep the original error */ }
        throw e;
    }
    try { rmSync(temporary, { force: true }); } catch { /* temporary cleanup is best-effort after link */ }
}
// Windows refuses a rename over a file that another process (antivirus, indexer, a reader) holds open for a moment
// (EPERM/EACCES/EBUSY). Standalone processes retry up to 200 ms; shared host pools cap synchronous retries at 150 ms so a
// locked receipt never stalls sibling bots before falling back to an in-place copy.
const RENAME_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_DEADLINE_MS = 200;
const POOL_RENAME_DEADLINE_MS = 150;
function replaceFile(from: string, to: string): void {
    const hosted = !!(globalThis as { __rsBotHost?: unknown }).__rsBotHost;
    const deadlineMs = hosted ? POOL_RENAME_DEADLINE_MS : RENAME_DEADLINE_MS;
    const maxStepMs = 25;
    const start = Date.now();
    for (let attempt = 0; ; attempt++) {
        try { renameSync(from, to); return; }
        catch (e: any) {
            if (!RENAME_RETRY.has(e?.code)) throw e;
            if (Date.now() - start >= deadlineMs) {
                // The holder still has the old file open. A copy writes into that file in place, which Windows permits
                // when the holder shares write access (a scanner does). A lost receipt holds the account, so this
                // write that is not atomic is the better failure.
                try { copyFileSync(from, to); rmSync(from, { force: true }); return; } catch { throw e; }
            }
            sleepSync(Math.min(5 * (attempt + 1), maxStepMs));
        }
    }
}
let sequence = 0;
function writeReceipt(path: string, text: string, exclusive: boolean, directPractice: boolean): void {
    if (directPractice) {
        writeFileSync(path, text, exclusive ? { flag: 'wx' } : undefined);
        return;
    }
    writeAtomic(path, text, exclusive);
}
const knownAttemptDirs = new Set<string>();
function ensureAttemptsDir(attempts: string): void {
    if (knownAttemptDirs.has(attempts)) return;
    mkdirSync(attempts, { recursive: true });
    knownAttemptDirs.add(attempts);
}
let lastAt = 0;
const lastAtByRoot = new Map<string, number>();

// Diagnostic text from errors. The password never enters a receipt, even inside an error message.
function clean(detail: string | undefined, secret: string | undefined): string | undefined {
    if (detail === undefined) return undefined;
    let text = String(detail);
    if (secret) text = text.split(secret).join('[redacted]');
    return text.slice(0, 300);
}

const producerArgv=[...process.argv],producerCwd=process.cwd(),producerRepo=resolve(import.meta.dir,'../../..');
/** The machine whose process ids an owner names. WSL has the name of its Windows host, but process ids of its own. */
export const ownerMachine = (): string => `${hostname()}/${process.platform}`;
export function lifecycleOwner(env: Record<string, string | undefined> = process.env, argv = producerArgv): LifecycleOwner {
    let participants: string[] | null = null;
    try { const p = JSON.parse(env.COORDINATOR_PARTICIPANTS || 'null'); if (Array.isArray(p) && p.every(a => typeof a === 'string')) participants = p; } catch { /* absent */ }
    const entry=(value:string|undefined)=>{
        if(!value||value.startsWith('-'))return '';
        const path=relative(producerRepo,resolve(producerCwd,value)).replaceAll('\\','/');
        return !isAbsolute(path)&&path&&!path.startsWith('../')&&/\.ts$/i.test(path)?path:'';
    };
    let script=entry(argv[1]);
    if(script.toLowerCase()==='packages/core/src/host.ts'){
        // The host CLI accepts its two value flags anywhere. Custom/eval hosts have no
        // supported worker entry here; a goal label must never fill that missing identity.
        let selected:string|undefined;
        for(let i=2;i<argv.length;i++){
            const value=argv[i]!;
            if(value.startsWith('--')){if(!['--stagger-ms','--mem-every-s'].includes(value)){selected=undefined;break;}i++;continue;}
            selected=value;break;
        }
        script=entry(selected);
    }
    return { pid: process.pid, machine: ownerMachine(), coordinatorRunId: env.FLEET_RUN_ID || env.COORDINATOR_RUN_ID || null, workerRelease: env.WORKER_RELEASE || null,
        script, role: env.BOT_ROLE || null, participants };
}

// Records intent before any network attempt. It throws, and the caller must not connect, when the attempt file or
// the latest pointer cannot be written. An attempt file whose pointer failed is removed: no network attempt exists.
export function beginSessionAttempt(identity: { account: string; server: string; members?: boolean; secret?: string },
    opts: { root?: string; now?: () => number; owner?: LifecycleOwner } = {}): SessionAttempt {
    const root = opts.root ?? lifecycleRootForServer(identity.server, repoRoot), now = opts.now ?? Date.now;
    const rootKey = resolve(root);
    const usesWallClock = !opts.now || opts.now === Date.now;
    const dir = accountDir(identity.account, identity.server, root), attempts = join(dir, 'attempts');
    ensureAttemptsDir(attempts);
    const domain = domainOf(identity.server);
    // Live receipts and non-lockstep tests always use temp+link/rename atomic writes.
    // Single-owner local lockstep practice writes the same paths directly (wx for exclusive create).
    const directPractice = domain === 'practice' && process.env.SIM_LOCKSTEP === '1';
    // Only wall-clock callers share the process-wide monotonic floor so custom test clocks never shift later wall-clock attempts.
    const floor = Math.max(usesWallClock ? lastAt : 0, lastAtByRoot.get(rootKey) ?? 0);
    const createdAt = Math.max(now(), floor);
    if (usesWallClock) lastAt = createdAt;
    lastAtByRoot.set(rootKey, createdAt);
    // Fixed-width parts: file-name order is (time, pid, sequence) order.
    const attemptId = `${String(createdAt).padStart(13, '0')}-${String(process.pid).padStart(10, '0')}-${String(++sequence).padStart(10, '0')}`;
    const receipt: AttemptReceipt = { schema: LIFECYCLE_SCHEMA, attemptId, account: identity.account, server: identity.server, domain,
        owner: opts.owner ?? lifecycleOwner(), config: { members: identity.members ?? null }, createdAt, updatedAt: createdAt, events: [{ at: createdAt, kind: 'connecting' }] };
    const file = join(attempts, `${attemptId}.json`);
    const receiptText = JSON.stringify(receipt);
    try {
        writeReceipt(file, receiptText, true, directPractice);
    } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
            knownAttemptDirs.delete(attempts);
            ensureAttemptsDir(attempts);
            writeReceipt(file, receiptText, true, directPractice);
        } else {
            throw e;
        }
    }
    const pointer: LatestPointer = { schema: LIFECYCLE_SCHEMA, account: identity.account, server: identity.server, domain: receipt.domain, attemptId, at: createdAt };
    try { writeReceipt(join(dir, 'latest.json'), JSON.stringify(pointer), false, directPractice); }
    catch (e) { try { unlinkSync(file); } catch { /* the reader then reports the unpointed attempt as inconsistent */ } throw e; }
    let ended = false;
    return {
        attemptId, account: identity.account, server: identity.server, domain: receipt.domain,
        get cut() { return cutReason(receipt); },
        // Updates touch only this attempt's file. The first server end is kept; later ends cannot replace it.
        record(kind, detail) {
            if (kind === 'ended' && ended) return false;
            const prevUpdatedAt = receipt.updatedAt;
            const prevLength = receipt.events.length;
            const at = Math.max(now(), prevUpdatedAt);
            receipt.events.push({ at, kind, ...(detail !== undefined ? { detail: clean(detail, identity.secret) } : {}) });
            receipt.updatedAt = at;
            try {
                writeReceipt(file, JSON.stringify(receipt), false, directPractice);
                if (kind === 'ended') {
                    ended = true;
                    if (detail === 'logged-out') pruneSupersededAttempts(dir, ATTEMPT_KEEP_CONFIRMED, receipt.attemptId, receipt.owner.coordinatorRunId);
                }
                return true;
            } catch (e) {
                receipt.events.length = prevLength;
                receipt.updatedAt = prevUpdatedAt;
                console.error(`[lifecycle] ${identity.account}: receipt update failed`, String(e));
                return false;
            }
        },
    };
}

/**
 * The reason of a cut: the session ended, and at that time nobody had asked it to stop and its script had not finished.
 * `watchUnexpectedEnd` (bot/rules.ts) writes the event, and no other code does. A script that is told to stop, that ends its
 * work or that loses its process leaves no such event.
 */
export function cutReason(r: Pick<AttemptReceipt, 'events'>): string | null {
    const end = r.events.findIndex(e => e.kind === 'ended');
    const cut = r.events.findIndex(e => e.kind === 'cut');
    return end > 0 && cut > end && r.events[cut]!.detail === r.events[end]!.detail ? r.events[cut]!.detail ?? null : null;
}

/**
 * The time at which the latest session of the account lost its connection, or null when its latest attempt is anything
 * else: a logout, a session that was told to stop (cutReason) or that a death ended, an open session or a failed login.
 */
export function droppedSessionAt(account: string, server: string, opts: { root?: string; base?: string } = {}): number | null {
    const latest = readLatestAttemptReceipt(account, server, opts)?.receipt;
    if (!latest || cutReason(latest) !== 'disconnected' || latest.events.some(e => e.kind === 'died')) return null;
    return latest.events.find(e => e.kind === 'ended')!.at;
}

// The read contract for admission and repair. Only `confirmed` permits a release step. A `held` session starts again
// through the authenticated recovery path (session-recovery-permit.ts) or the dead pre-connect rule of session-admission.ts.
export type LogoutProof =
    | { state: 'confirmed'; account: string; server: string; domain: LifecycleDomain; attemptId: string; loggedOutAt: number; ownerRun: string | null; receiptSha256: string }
    | { state: 'none'; account: string; server: string; domain: LifecycleDomain }
    | { state: 'held'; account: string; server: string; domain: LifecycleDomain; attemptId: string; reason: string }
    | { state: 'invalid'; account: string; server: string; reason: string };

function validReceipt(r: any): r is AttemptReceipt {
    return !!r && r.schema === LIFECYCLE_SCHEMA && typeof r.attemptId === 'string' && ATTEMPT.test(r.attemptId)
        && typeof r.account === 'string' && typeof r.server === 'string' && (r.domain === 'practice' || r.domain === 'live')
        && Number.isFinite(r.createdAt) && Number.isFinite(r.updatedAt) && Array.isArray(r.events) && r.events.length > 0
        && r.events[0].kind === 'connecting' && r.events.every((e: any) => e && Number.isFinite(e.at) && typeof e.kind === 'string')
        && !!r.owner && typeof r.owner === 'object';
}

// Classifies one attempt. No end, an unknown end, a logout timeout or a disconnect is held, never confirmed.
export function attemptOutcome(r: AttemptReceipt): { confirmed: true; at: number } | { confirmed: false; reason: string } {
    const end = r.events.find(e => e.kind === 'ended');
    if (end?.detail === 'logged-out') return { confirmed: true, at: end.at };
    if (end?.detail === 'stopped' && r.events.some(e => e.kind === 'logout' && e.detail === 'timeout' && e.at <= end.at))
        return { confirmed: false, reason: 'ended stopped after logout timeout' };
    if (end) return { confirmed: false, reason: `ended ${end.detail ?? 'unknown'}` };
    const failed = r.events.find(e => e.kind === 'connect-failed');
    if (failed) return { confirmed: false, reason: 'connect failed without an observed end' };
    const logout = [...r.events].reverse().find(e => e.kind === 'logout');
    if (logout) return { confirmed: false, reason: `logout ${logout.detail ?? 'unknown'} without an observed end` };
    return { confirmed: false, reason: r.events.some(e => e.kind === 'ready') ? 'session active or outcome unknown' : 'connection attempt before START, outcome unknown' };
}

const isNullCrashBytes = (raw: Uint8Array): boolean => raw.length > 0 && raw.every(b => b === 0);

function newestAttemptId(names: readonly string[]): string {
    let newest = '';
    for (let i = 0; i < names.length; i++) {
        const id = names[i]!.slice(0, -5);
        if (ATTEMPT.test(id) && id > newest) newest = id;
    }
    return newest;
}

// A power cut can zero-fill latest.json while the newest attempt receipt remains intact. Never promote that
// state to 'confirmed'; fail safe to 'held' so admission/recovery still applies its own checks.
function nullPointerHeldProof(
    account: string,
    server: string,
    domain: 'live' | 'practice',
    newest: string,
    rawAttempt: Buffer | null,
): LogoutProof {
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (!newest || !rawAttempt) return { state: 'invalid', account, server, reason: 'malformed latest pointer' };
    let receipt: any;
    try { receipt = JSON.parse(rawAttempt.toString('utf8')); }
    catch { return { state: 'invalid', account, server, reason: 'malformed latest pointer' }; }
    if (!validReceipt(receipt) || receipt.attemptId !== newest || !same(receipt.account, account) || receipt.server !== server || receipt.domain !== domain) {
        return { state: 'invalid', account, server, reason: 'malformed latest pointer' };
    }
    const outcome = attemptOutcome(receipt);
    return {
        state: 'held',
        account,
        server,
        domain,
        attemptId: receipt.attemptId,
        reason: outcome.confirmed ? 'latest pointer lost after crash' : outcome.reason,
    };
}

function readLogoutProofAt(account: string, server: string, root?: string): LogoutProof {
    let dir: string;
    try { dir = accountDir(account, server, root); } catch { return { state: 'invalid', account, server, reason: 'invalid identity' }; }
    const domain = domainOf(server), attempts = join(dir, 'attempts'), same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    let names: string[] = [];
    try { names = existsSync(attempts) ? readdirSync(attempts).filter(n => n.endsWith('.json')) : []; }
    catch (e) { return { state: 'invalid', account, server, reason: `attempts unreadable: ${String(e).slice(0, 120)}` }; }
    const latestFile = join(dir, 'latest.json');
    if (!existsSync(latestFile)) return names.length ? { state: 'invalid', account, server, reason: 'attempts without a latest pointer' } : { state: 'none', account, server, domain };
    let pointer: any, pointerBytes: Buffer, raw: Buffer, receipt: any;
    try { pointerBytes = readFileSync(latestFile); } catch { return { state: 'invalid', account, server, reason: 'malformed latest pointer' }; }
    try { pointer = JSON.parse(pointerBytes.toString('utf8')); } catch {
        if (!isNullCrashBytes(pointerBytes)) return { state: 'invalid', account, server, reason: 'malformed latest pointer' };
        const newest = newestAttemptId(names);
        let rawAttempt: Buffer | null = null;
        if (newest) { try { rawAttempt = readFileSync(join(attempts, `${newest}.json`)); } catch { rawAttempt = null; } }
        return nullPointerHeldProof(account, server, domain, newest, rawAttempt);
    }
    if (!pointer || pointer.schema !== LIFECYCLE_SCHEMA || typeof pointer.attemptId !== 'string' || !ATTEMPT.test(pointer.attemptId)
        || typeof pointer.account !== 'string' || !same(pointer.account, account) || pointer.server !== server || pointer.domain !== domain)
        return { state: 'invalid', account, server, reason: 'latest pointer identity mismatch' };
    try { raw = readFileSync(join(attempts, `${pointer.attemptId}.json`)); receipt = JSON.parse(raw.toString('utf8')); }
    catch { return { state: 'invalid', account, server, reason: 'latest attempt missing or malformed' }; }
    if (!validReceipt(receipt) || receipt.attemptId !== pointer.attemptId || !same(receipt.account, account) || receipt.server !== server || receipt.domain !== domain)
        return { state: 'invalid', account, server, reason: 'latest attempt identity mismatch' };
    // A newer attempt file than the pointer means an unrecorded owner; it can never be older proof.
    let newest = '';
    for (let i = 0; i < names.length; i++) {
        const id = names[i]!.slice(0, -5);
        if (ATTEMPT.test(id) && id > receipt.attemptId && id > newest) newest = id;
    }
    if (newest) return { state: 'held', account, server, domain, attemptId: receipt.attemptId, reason: `newer attempt ${newest} is not the latest pointer` };
    const outcome = attemptOutcome(receipt);
    if (!outcome.confirmed) return { state: 'held', account, server, domain, attemptId: receipt.attemptId, reason: outcome.reason };
    return { state: 'confirmed', account, server, domain, attemptId: receipt.attemptId, loggedOutAt: outcome.at,
        ownerRun: receipt.owner.coordinatorRunId ?? null, receiptSha256: createHash('sha256').update(raw).digest('hex') };
}

function candidateLifecycleRoots(server: string, base: string): string[] {
    return isLocalServer(server)
        ? [simLifecycleRoot(base), join(practiceRoot(base), 'session-lifecycle')]
        : lifecycleReadRoots(base);
}

// Picks the lifecycle root holding this account on `server` under `base`, preferring .practice/live (or .practice/sim
// for local servers) over legacy .practice/session-lifecycle.
export function resolveLifecycleRoot(account: string, server: string, base = repoRoot): string {
    const candidates = candidateLifecycleRoots(server, base);
    try {
        for (const candidate of candidates) {
            if (existsSync(accountDir(account, server, candidate))) return candidate;
        }
    } catch { /* invalid identity falls through to directory/default lookup */ }
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
    }
    return candidates[0]!;
}

export const ATTEMPT_KEEP_CONFIRMED = 20;

/**
 * Removes superseded confirmed-logout attempt files beyond the latest `keep` entries for one account directory,
 * preserving unconfirmed/held attempts and any attempt belonging to `preserveRunId`.
 */
export function pruneSupersededAttempts(
    dir: string,
    keep = ATTEMPT_KEEP_CONFIRMED,
    newestConfirmedId?: string,
    preserveRunId?: string | null,
    maxRemove = 8,
): number {
    const attempts = join(dir, 'attempts');
    if (keep < 1 || maxRemove <= 0) return 0;
    let rawNames: string[];
    try { rawNames = readdirSync(attempts); }
    catch { return 0; }
    const names: string[] = [];
    for (let i = 0; i < rawNames.length; i++) {
        const n = rawNames[i]!;
        if (n.endsWith('.json')) names.push(n);
    }
    if (names.length <= keep) return 0;
    names.sort();
    let pointerId = newestConfirmedId ?? '';
    if (!pointerId) {
        try {
            const ptr = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8')) as { attemptId?: string };
            if (typeof ptr?.attemptId === 'string') pointerId = ptr.attemptId;
        } catch { return 0; }
    }
    if (!pointerId) return 0;
    const candidates = names.slice(0, names.length - keep);
    let removed = 0;
    for (const fileName of candidates) {
        if (removed >= maxRemove) break;
        const id = fileName.slice(0, -5);
        if (!ATTEMPT.test(id) || id >= pointerId) continue;
        const full = join(attempts, fileName);
        try {
            const receipt = JSON.parse(readFileSync(full, 'utf8'));
            if (!validReceipt(receipt)) continue;
            if (!attemptOutcome(receipt).confirmed) continue;
            if (preserveRunId && receipt.owner?.specialistAuthorization && receipt.owner.coordinatorRunId === preserveRunId) continue;
            unlinkSync(full);
            removed++;
        } catch { /* concurrent removal or busy file */ }
    }
    return removed;
}

export function readLogoutProof(account: string, server: string, opts: { root?: string; base?: string } = {}): LogoutProof {
    if (opts.root) return readLogoutProofAt(account, server, opts.root);
    if (isLocalServer(server) && !opts.base) return readLogoutProofAt(account, server);
    const base = opts.base ?? repoRoot;
    const candidates = candidateLifecycleRoots(server, base);
    for (const candidate of candidates) {
        const res = readLogoutProofAt(account, server, candidate);
        if (res.state !== 'none') return res;
    }
    return readLogoutProofAt(account, server, candidates[0]!);
}

async function readLogoutProofAtAsync(account: string, server: string, root?: string): Promise<LogoutProof> {
    let dir: string;
    try { dir = accountDir(account, server, root); } catch { return { state: 'invalid', account, server, reason: 'invalid identity' }; }
    const domain = domainOf(server), attempts = join(dir, 'attempts'), same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    let names: string[] = [];
    try {
        const entries = await readdir(attempts);
        names = entries.filter(n => n.endsWith('.json'));
    } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            return { state: 'invalid', account, server, reason: `attempts unreadable: ${String(e).slice(0, 120)}` };
        }
    }
    const latestFile = join(dir, 'latest.json');
    let pointerBytes: Buffer;
    try {
        pointerBytes = await readFile(latestFile);
    } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
            return names.length ? { state: 'invalid', account, server, reason: 'attempts without a latest pointer' } : { state: 'none', account, server, domain };
        }
        return { state: 'invalid', account, server, reason: 'malformed latest pointer' };
    }
    let pointer: any, raw: Buffer, receipt: any;
    try { pointer = JSON.parse(pointerBytes.toString('utf8')); } catch {
        if (!isNullCrashBytes(pointerBytes)) return { state: 'invalid', account, server, reason: 'malformed latest pointer' };
        const newest = newestAttemptId(names);
        let rawAttempt: Buffer | null = null;
        if (newest) { try { rawAttempt = await readFile(join(attempts, `${newest}.json`)); } catch { rawAttempt = null; } }
        return nullPointerHeldProof(account, server, domain, newest, rawAttempt);
    }
    if (!pointer || pointer.schema !== LIFECYCLE_SCHEMA || typeof pointer.attemptId !== 'string' || !ATTEMPT.test(pointer.attemptId)
        || typeof pointer.account !== 'string' || !same(pointer.account, account) || pointer.server !== server || pointer.domain !== domain)
        return { state: 'invalid', account, server, reason: 'latest pointer identity mismatch' };
    try { raw = await readFile(join(attempts, `${pointer.attemptId}.json`)); receipt = JSON.parse(raw.toString('utf8')); }
    catch { return { state: 'invalid', account, server, reason: 'latest attempt missing or malformed' }; }
    if (!validReceipt(receipt) || receipt.attemptId !== pointer.attemptId || !same(receipt.account, account) || receipt.server !== server || receipt.domain !== domain)
        return { state: 'invalid', account, server, reason: 'latest attempt identity mismatch' };
    let newest = '';
    for (let i = 0; i < names.length; i++) {
        const id = names[i]!.slice(0, -5);
        if (ATTEMPT.test(id) && id > receipt.attemptId && id > newest) newest = id;
    }
    if (newest) return { state: 'held', account, server, domain, attemptId: receipt.attemptId, reason: `newer attempt ${newest} is not the latest pointer` };
    const outcome = attemptOutcome(receipt);
    if (!outcome.confirmed) return { state: 'held', account, server, domain, attemptId: receipt.attemptId, reason: outcome.reason };
    return { state: 'confirmed', account, server, domain, attemptId: receipt.attemptId, loggedOutAt: outcome.at,
        ownerRun: receipt.owner.coordinatorRunId ?? null, receiptSha256: createHash('sha256').update(raw).digest('hex') };
}

export async function readLogoutProofAsync(account: string, server: string, opts: { root?: string; base?: string } = {}): Promise<LogoutProof> {
    if (opts.root) return readLogoutProofAtAsync(account, server, opts.root);
    if (isLocalServer(server) && !opts.base) return readLogoutProofAtAsync(account, server);
    const base = opts.base ?? repoRoot;
    const candidates = candidateLifecycleRoots(server, base);
    for (const candidate of candidates) {
        const res = await readLogoutProofAtAsync(account, server, candidate);
        if (res.state !== 'none') return res;
    }
    return readLogoutProofAtAsync(account, server, candidates[0]!);
}

function readLatestAttemptReceiptAt(
    account: string,
    server: string,
    root?: string,
): { attemptId: string; receipt: AttemptReceipt; sha256: string } | null {
    let dir: string;
    try { dir = accountDir(account, server, root); } catch { return null; }
    const latestFile = join(dir, 'latest.json');
    if (!existsSync(latestFile)) return null;
    const domain = domainOf(server), same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    let pointer: any, raw: Buffer, receipt: any;
    try { pointer = JSON.parse(readFileSync(latestFile, 'utf8')); } catch { return null; }
    if (!pointer || pointer.schema !== LIFECYCLE_SCHEMA || typeof pointer.attemptId !== 'string' || !ATTEMPT.test(pointer.attemptId)
        || typeof pointer.account !== 'string' || !same(pointer.account, account) || pointer.server !== server || pointer.domain !== domain) {
        return null;
    }
    try {
        raw = readFileSync(join(dir, 'attempts', `${pointer.attemptId}.json`));
        receipt = JSON.parse(raw.toString('utf8'));
    } catch {
        return null;
    }
    if (!validReceipt(receipt) || receipt.attemptId !== pointer.attemptId || !same(receipt.account, account) || receipt.server !== server || receipt.domain !== domain) {
        return null;
    }
    return {
        attemptId: pointer.attemptId,
        receipt,
        sha256: createHash('sha256').update(raw).digest('hex'),
    };
}

// A local observation can corroborate a snapshot or diagnose an omitted owner. It cannot grant a login.
export function localSwarmObservation(base: string, status: any, claim: any, host: string): boolean {
    if (!status || status.practice === true || !isLiveWorld(status.server) || typeof status.name !== 'string'
        || !claim || claim.kind !== 'swarm' || claim.side !== 'local' || claim.host !== host
        || (claim.phase !== 'held' && claim.phase !== 'released') || claim.server !== status.server
        || typeof claim.account !== 'string' || claim.account.toLowerCase() !== status.name.toLowerCase()
        || typeof claim.nonce !== 'string' || !claim.nonce || !Number.isSafeInteger(claim.pid) || claim.pid <= 0) return false;
    const root = resolveLifecycleRoot(status.name, status.server, base);
    const latest = readLatestAttemptReceipt(status.name, status.server, { root });
    if (!latest || latest.attemptId !== status.sessionAttemptId || latest.receipt.owner.sharedClaimNonce !== claim.nonce
        || latest.receipt.owner.pid !== claim.pid || !Number.isFinite(status.at) || status.at < latest.receipt.createdAt) return false;
    const proof = readLogoutProof(status.name, status.server, { root });
    return (proof.state === 'confirmed' || proof.state === 'held' && !proof.reason.startsWith('newer attempt '))
        && proof.attemptId === latest.attemptId;
}

// O(1) lookup of the latest attempt receipt referenced by latest.json without scanning historical attempts.
export function readLatestAttemptReceipt(
    account: string,
    server: string,
    opts: { root?: string; base?: string } = {},
): { attemptId: string; receipt: AttemptReceipt; sha256: string } | null {
    if (opts.root) return readLatestAttemptReceiptAt(account, server, opts.root);
    if (isLocalServer(server) && !opts.base) return readLatestAttemptReceiptAt(account, server);
    const base = opts.base ?? repoRoot;
    const candidates = candidateLifecycleRoots(server, base);
    for (const candidate of candidates) {
        const res = readLatestAttemptReceiptAt(account, server, candidate);
        if (res) return res;
    }
    return readLatestAttemptReceiptAt(account, server, candidates[0]!);
}

function readAttemptEntry(attemptsDir: string, fileName: string): { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null } {
    const attemptId = fileName.slice(0, -5);
    try {
        const raw = readFileSync(join(attemptsDir, fileName));
        const r = JSON.parse(raw.toString('utf8'));
        return { attemptId, receipt: validReceipt(r) ? r : null, sha256: createHash('sha256').update(raw).digest('hex') };
    } catch {
        return { attemptId, receipt: null, sha256: null };
    }
}

export function readAttemptReceiptById(
    account: string,
    server: string,
    attemptId: string,
    opts: { root?: string; base?: string } = {},
): { attemptId: string; receipt: AttemptReceipt; sha256: string } | null {
    if (!ATTEMPT.test(attemptId)) return null;
    const readAt = (root?: string) => {
        let dir: string;
        try { dir = accountDir(account, server, root); } catch { return null; }
        const file = join(dir, 'attempts', `${attemptId}.json`);
        if (!existsSync(file)) return null;
        const entry = readAttemptEntry(join(dir, 'attempts'), `${attemptId}.json`);
        if (!entry.receipt || !entry.sha256) return null;
        return { attemptId: entry.attemptId, receipt: entry.receipt, sha256: entry.sha256 };
    };
    if (opts.root) return readAt(opts.root);
    if (isLocalServer(server) && !opts.base) return readAt();
    const base = opts.base ?? repoRoot;
    const candidates = candidateLifecycleRoots(server, base);
    for (const candidate of candidates) {
        const res = readAt(candidate);
        if (res) return res;
    }
    return null;
}

export function scanAttemptsNewestFirst(
    account: string,
    server: string,
    visit: (entry: { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }) => boolean,
    opts: { root?: string; base?: string } = {},
): void {
    const scanAt = (root?: string) => {
        const attempts = join(accountDir(account, server, root), 'attempts');
        if (!existsSync(attempts)) return false;
        const names = readdirSync(attempts).filter(n => n.endsWith('.json')).sort();
        if (!names.length) return false;
        for (let i = names.length - 1; i >= 0; i--) {
            if (!visit(readAttemptEntry(attempts, names[i]!))) break;
        }
        return true;
    };
    if (opts.root) { scanAt(opts.root); return; }
    if (isLocalServer(server) && !opts.base) { scanAt(); return; }
    const base = opts.base ?? repoRoot;
    for (const candidate of candidateLifecycleRoots(server, base)) {
        if (scanAt(candidate)) return;
    }
}

export function listAttemptsSince(
    account: string,
    server: string,
    minCreatedAt: number,
    opts: { root?: string; base?: string } = {},
): { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }[] {
    if (minCreatedAt === Infinity) return [];
    const floor = Number.isFinite(minCreatedAt) ? Math.max(0, Math.floor(minCreatedAt)) : 0;
    const prefix = floor <= 9_999_999_999_999 ? String(floor).padStart(13, '0') : '';
    const listAt = (root?: string) => {
        const attempts = join(accountDir(account, server, root), 'attempts');
        if (!existsSync(attempts)) return [];
        const names = readdirSync(attempts).filter(n => {
            if (!n.endsWith('.json')) return false;
            const id = n.slice(0, -5);
            if (!ATTEMPT.test(id)) return true;
            return prefix ? id.slice(0, 13) >= prefix : Number(id.slice(0, id.indexOf('-'))) >= floor;
        }).sort();
        return names.map(n => readAttemptEntry(attempts, n));
    };
    if (opts.root) return listAt(opts.root);
    if (isLocalServer(server) && !opts.base) return listAt();
    const base = opts.base ?? repoRoot;
    for (const candidate of candidateLifecycleRoots(server, base)) {
        const attemptsDir = join(accountDir(account, server, candidate), 'attempts');
        if (existsSync(attemptsDir) && readdirSync(attemptsDir).some(n => n.endsWith('.json'))) return listAt(candidate);
    }
    return [];
}

async function readAttemptEntryAsync(attemptsDir: string, fileName: string): Promise<{ attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }> {
    const attemptId = fileName.slice(0, -5);
    try {
        const raw = await readFile(join(attemptsDir, fileName));
        const r = JSON.parse(raw.toString('utf8'));
        return { attemptId, receipt: validReceipt(r) ? r : null, sha256: createHash('sha256').update(raw).digest('hex') };
    } catch {
        return { attemptId, receipt: null, sha256: null };
    }
}

export async function listAttemptsSinceAsync(
    account: string,
    server: string,
    minCreatedAt: number,
    opts: { root?: string; base?: string } = {},
): Promise<{ attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }[]> {
    if (minCreatedAt === Infinity) return [];
    const floor = Number.isFinite(minCreatedAt) ? Math.max(0, Math.floor(minCreatedAt)) : 0;
    const prefix = floor <= 9_999_999_999_999 ? String(floor).padStart(13, '0') : '';
    const listAt = async (root?: string) => {
        const attempts = join(accountDir(account, server, root), 'attempts');
        let entries: string[];
        try { entries = await readdir(attempts); }
        catch { return []; }
        const names = entries.filter(n => {
            if (!n.endsWith('.json')) return false;
            const id = n.slice(0, -5);
            if (!ATTEMPT.test(id)) return true;
            return prefix ? id.slice(0, 13) >= prefix : Number(id.slice(0, id.indexOf('-'))) >= floor;
        }).sort();
        return Promise.all(names.map(n => readAttemptEntryAsync(attempts, n)));
    };
    if (opts.root) return listAt(opts.root);
    if (isLocalServer(server) && !opts.base) return listAt();
    const base = opts.base ?? repoRoot;
    for (const candidate of candidateLifecycleRoots(server, base)) {
        const attemptsDir = join(accountDir(account, server, candidate), 'attempts');
        const has = await readdir(attemptsDir).then(ns => ns.some(n => n.endsWith('.json')), () => false);
        if (has) return listAt(candidate);
    }
    return [];
}

function listAttemptsAt(account: string, server: string, root?: string): { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }[] {
    const attempts = join(accountDir(account, server, root), 'attempts');
    if (!existsSync(attempts)) return [];
    return readdirSync(attempts).filter(n => n.endsWith('.json')).sort().map(n => readAttemptEntry(attempts, n));
}

// Every recorded attempt for one identity, oldest first. Malformed files are reported, never dropped.
export function listAttempts(account: string, server: string, opts: { root?: string; base?: string } = {}): { attemptId: string; receipt: AttemptReceipt | null; sha256: string | null }[] {
    if (opts.root) return listAttemptsAt(account, server, opts.root);
    if (isLocalServer(server) && !opts.base) return listAttemptsAt(account, server);
    const base = opts.base ?? repoRoot;
    for (const candidate of candidateLifecycleRoots(server, base)) {
        const res = listAttemptsAt(account, server, candidate);
        if (res.length) return res;
    }
    return [];
}

// Retained legacy format is diagnostic only: hashes bind bytes, but anonymous START/LOGOUT
// lines do not attribute those bytes to the adjacent status account, server or session.
export type LegacyLogoutClaim = { kind: 'legacy-logout'; account: string; server: string; statusPath: string; statusSha256: string; statusAt: number; logPath: string; logSha256: string };
export type LegacyLogoutProof = { state: 'legacy-confirmed'; account: string; server: string; statusAt: number; statusSha256: string; logSha256: string } | { state: 'refused'; reason: string };
export function verifyLegacyLogout(claim: any, opts: { root?: string } = {}): LegacyLogoutProof {
    if (!claim || claim.kind !== 'legacy-logout' || typeof claim.account !== 'string' || typeof claim.server !== 'string'
        || typeof claim.statusPath !== 'string' || typeof claim.logPath !== 'string' || !Number.isFinite(claim.statusAt)
        || !/^[0-9a-f]{64}$/.test(claim.statusSha256 ?? '') || !/^[0-9a-f]{64}$/.test(claim.logSha256 ?? '')) return { state: 'refused', reason: 'invalid legacy claim' };
    const current = readLogoutProof(claim.account, claim.server, opts);
    if (current.state !== 'none') return { state: 'refused', reason: `producer evidence exists: ${current.state}` };
    let status: Buffer, log: Buffer;
    try { status = readFileSync(claim.statusPath); log = readFileSync(claim.logPath); } catch { return { state: 'refused', reason: 'legacy evidence missing' }; }
    const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
    if (sha(status) !== claim.statusSha256 || sha(log) !== claim.logSha256) return { state: 'refused', reason: 'legacy evidence hash changed' };
    let doc: any;
    try { doc = JSON.parse(status.toString('utf8')); } catch { return { state: 'refused', reason: 'legacy status malformed' }; }
    if (!doc || typeof doc.name !== 'string' || doc.name.toLowerCase() !== claim.account.toLowerCase() || doc.server !== claim.server || doc.at !== claim.statusAt)
        return { state: 'refused', reason: 'legacy status identity mismatch' };
    const text = log.toString('utf8'), logouts = text.match(/^LOGOUT .*$/gm) ?? [], starts = text.match(/^START /gm) ?? [];
    if (starts.length !== 1 || logouts.length !== 1 || logouts[0]!.trim() !== 'LOGOUT logged-out') return { state: 'refused', reason: 'legacy log lacks exactly one START and one LOGOUT logged-out' };
    return { state:'refused',reason:'anonymous legacy log has no independent account/server/session attribution' };
}

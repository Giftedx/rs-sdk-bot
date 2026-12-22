import { test, expect } from 'bun:test';
import { appendFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { startInProcessSession, connectInProcess, type Session } from '../src/inprocess';
import { watchUnexpectedEnd, logoutSession, awaitBotReady, settle } from '../src/bot';
import {
    ATTEMPT_KEEP_CONFIRMED, beginSessionAttempt, listAttemptsSince, pruneSupersededAttempts, readAttemptReceiptById,
    readLatestAttemptReceipt, readLogoutProof, readLogoutProofAsync, listAttempts, accountDir,
    DEFAULT_LIFECYCLE_ROOT, lifecycleOwner, scanAttemptsNewestFirst,
} from '../src/session-lifecycle';
import { withPlanWrite } from '../src/plan-lock';
import { acquireFleetTradeClaim, readFleetAccountClaim } from '../src/fleet-trade-claim';
import { fleetGitWindow } from '../src/fleet-lease';

test('producer script identity comes from the actual CLI entry, never a descriptive goal',()=>{
 const repo=resolve(import.meta.dir,'../../..'),env={BOT_GOAL:'scripts/gather-fire-combat.ts',WORKER_RELEASE:'a'.repeat(64)};
 expect(lifecycleOwner(env,['bun',join(repo,'scripts/shark-supply.ts'),'Rod']).script).toBe('scripts/shark-supply.ts');
 expect(lifecycleOwner(env,['bun',join(repo,'packages/core/src/host.ts'),'--stagger-ms','0',join(repo,'scripts/shark-supply.ts'),'Rod']).script).toBe('scripts/shark-supply.ts');
 expect(lifecycleOwner(env,['bun',join(repo,'packages/core/src/host.ts'),join(repo,'scripts/shark-supply.ts'),'Rod','--stagger-ms','2000']).script).toBe('scripts/shark-supply.ts');
 expect(lifecycleOwner(env,['bun',join(repo,'packages/core/src/host.ts'),'--stagger-ms']).script).toBe('');
 expect(lifecycleOwner(env,['bun',join(repo,'packages/core/src/host.ts'),'--unknown','scripts/shark-supply.ts','Rod']).script).toBe('');
 expect(lifecycleOwner(env,['bun',join(tmpdir(),'foreign-worker.ts')]).script).toBe('');
 expect(lifecycleOwner(env,['bun','-e','anything']).script).toBe('');
});

// Bounded local multi-session component scenario. A fake lite session stands in for the network; the lifecycle
// producer, readiness, logout and settle code are the real core modules. Receipts go to a test-owned root.
const SECRET = 'fixture-pass-7Q';
const owner = { pid: 1, coordinatorRunId: 'run-test', workerRelease: 'rel', script: 'shark-supply.ts', role: null, participants: ['Ana', 'Bob'] };
type Behaviour = { fail?: boolean; endDuringStart?: string; logoutEnds?: string };
function fakeStart(b: Behaviour, calls: string[]) {
    return async (o: any) => {
        calls.push(o.username);
        if (b.fail) throw new Error(`login refused for ${o.username} with ${o.password}`);
        let tick: (() => void) | null = null, resolveStopped!: (v: unknown) => void, done = false;
        const stopped = new Promise(r => { resolveStopped = r; });
        const end = (reason: string) => { if (done) return; done = true; o.onEnd({ reason }); resolveStopped({ reason }); };
        const client: any = {
            collectBotState: (t: number) => ({ tick: t, inGame: true, player: { worldX: 2809, worldZ: 3441, level: 0 }, skills: [{ name: 'Hitpoints', level: 43, baseLevel: 43 }], inventory: [] }),
            executeBotAction: (a: any) => { if (a?.type === 'clickComponent') queueMicrotask(() => end(b.logoutEnds ?? 'logged-out')); return { success: true }; },
            setOnGameTickCallback: (cb: (() => void) | null) => { tick = cb; },
            fire: () => tick?.(),
            end,
        };
        o.onClient(client);
        if (b.endDuringStart) end(b.endDuringStart);
        return { client, stop: () => end('stopped'), stopped };
    };
}
class FakeActions { constructor(public sdk: unknown) {} }
async function open(root: string, name: string, b: Behaviour = {}, calls: string[] = [], server = 'localhost:8888'): Promise<Session> {
    const sdk = new BotSDK({ botUsername: name, password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any);
    return startInProcessSession({ name, password: SECRET, server }, { startSession: fakeStart(b, calls), sdk, Actions: FakeActions as any, cacheDir: root,
        lifecycle: { root, owner }, recordOwned: () => {} });
}
async function ready(s: Session) { (s.client as any).fire(); await awaitBotReady(s, () => {}); s.lifecycle!.record('ready', 'fixture'); }
const kinds = (root: string, name: string, server = 'localhost:8888') => listAttempts(name, server, { root }).map(a => a.receipt?.events.map(e => e.kind + (e.detail ? `:${e.detail}` : '')));
function noSecret(root: string) {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [readFileSync(join(d, e.name), 'utf8')]);
    expect(walk(root).some(t => t.includes(SECRET))).toBe(false);
}

test('the network boundary fences a trade-held account and releases only its own confirmed swarm logout', async () => {
    const parent = resolve(tmpdir()), base = mkdtempSync(join(parent, 'lifecycle-shared-'));
    try {
        const tplDir = join(base, 'tpl'), tplOrigin = join(tplDir, 'origin.git'), tplWork = join(tplDir, 'work');
        const tplOriginUrl = tplOrigin.replaceAll('\\', '/');
        mkdirSync(tplWork, { recursive: true });
        const git = (cwd: string, ...args: string[]) => fleetGitWindow(cwd, 'session lifecycle fixture Git', 5000)([
            '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args,
        ]);
        git(tplDir, 'init', '--template=', '--bare', tplOrigin);
        appendFileSync(join(tplOrigin, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
        git(tplWork, 'init', '--template=');
        git(tplWork, 'remote', 'add', 'origin', tplOriginUrl);
        appendFileSync(join(tplWork, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
        const tplCfg = readFileSync(join(tplWork, '.git', 'config'), 'utf8');
        const cloneRepo = (name: string) => {
            const dir = join(base, name), work = join(dir, 'work');
            cpSync(tplDir, dir, { recursive: true });
            writeFileSync(join(work, '.git', 'config'), tplCfg.replaceAll(tplOriginUrl, join(dir, 'origin.git').replaceAll('\\', '/')));
            return work;
        };

        const server = 'rs-sdk-demo.fly.dev';
        const makeConnect = (work: string, root: string, identity: { account: string; server: string; side: string }, calls: string[]) =>
            (beforeConnect?: () => void) => startInProcessSession({ name: identity.account, password: SECRET, server: identity.server }, {
                startSession: fakeStart({}, calls), sdk: new BotSDK({ botUsername: identity.account, password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any),
                Actions: FakeActions as any, cacheDir: work, lifecycle: { root }, recordOwned: () => {}, beforeConnect, sharedAccount: { root: work, side: 'local' },
            });

        const sessWork = cloneRepo('sessions');
        const bobWork = cloneRepo('bob');
        const tradeWork = tplWork;

        const runSessions = async () => {
            const root = join(sessWork, '.practice/session-lifecycle');
            const identity = { account: 'Ana', server, side: 'local' };
            const calls: string[] = [];
            const connect = makeConnect(sessWork, root, identity, calls);
            const first = await connect();
            (first.client as any).end('logged-out');
            await first.close();
            expect(readFleetAccountClaim(sessWork, identity)).toMatchObject({ kind: 'swarm', phase: 'released' });
            const second = await connect();
            (second.client as any).end('disconnected');
            await second.close();
            expect(calls).toEqual(['Ana', 'Ana']);
            expect(readFleetAccountClaim(sessWork, identity)).toMatchObject({ kind: 'swarm', phase: 'held' });
        };

        const runBob = async () => {
            const root = join(bobWork, '.practice/session-lifecycle');
            const tradeTarget = { account: 'Bob', server, side: 'local' };
            let prepared = '';
            await expect(startInProcessSession({ name: tradeTarget.account, password: SECRET, server: tradeTarget.server }, {
                sdk: new BotSDK({ botUsername: tradeTarget.account, password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any),
                Actions: FakeActions as any, cacheDir: bobWork, lifecycle: { root }, planLock: join(bobWork, 'plan'), recordOwned: () => {},
                sharedAccount: { root: bobWork, side: 'local', trade: { orderId: 'armed-trade', role: 'from', check() {}, prepare(claim) {
                    expect(existsSync(join(bobWork, 'plan', 'plan-write-lock.json'))).toBe(true);
                    prepared = claim.nonce;
                } } },
                async startSession() {
                    expect(prepared).toMatch(/^[a-f0-9-]{36}$/);
                    expect(listAttempts(tradeTarget.account, tradeTarget.server, {root})[0]?.receipt?.owner.sharedClaimNonce).toBe(prepared);
                    expect(existsSync(join(bobWork, '.practice/fleet-account-pending', prepared + '.json'))).toBe(false);
                    throw Error('trade network failed');
                },
            })).rejects.toThrow('trade network failed');
            expect(readFleetAccountClaim(bobWork, tradeTarget)).toMatchObject({ nonce: prepared, phase: 'held' });
        };

        const runTradeAndPause = async () => {
            const root = join(tradeWork, '.practice/session-lifecycle');
            const identity = { account: 'Ana', server, side: 'local' };
            const calls: string[] = [];
            const connect = makeConnect(tradeWork, root, identity, calls);
            const trade = acquireFleetTradeClaim(tradeWork, { ...identity, orderId: 'test-trade', role: 'from' });
            await expect(connect()).rejects.toThrow('fleet trade claim held');
            expect(calls).toEqual([]);
            expect(readLogoutProof(identity.account, identity.server, { root }).state).toBe('none');
            trade.release();
            let checks = 0;
            await expect(connect(() => { if (++checks === 2) throw Error('paused during Git'); })).rejects.toThrow('paused during Git');
            expect(readFleetAccountClaim(tradeWork, identity)?.phase).toBe('released');
            expect(calls).toEqual([]);
        };

        // Start fully async session/trade checks before the sync acquireFleetTradeClaim call so Git subprocesses overlap.
        await Promise.all([runSessions(), runBob(), runTradeAndPause()]);
    } finally {
        if (resolve(base, '..') === parent) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}, 30_000);

test('two identities in one worker log keep separate receipts; a failed non-first participant never borrows the first logout', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-two-')), log: string[] = [];
    try {
        const a = await open(root, 'Ana');
        await ready(a);
        // The second composed participant fails before START, inside the same process and log.
        await expect(open(root, 'Bob', { fail: true })).rejects.toThrow('login refused');
        expect(await settle([a], true, 'work ok', { log: l => log.push(l) })).toBe(true);
        expect(log).toContain('LOGOUT logged-out');
        const ana = readLogoutProof('Ana', 'localhost:8888', { root }), bob = readLogoutProof('Bob', 'localhost:8888', { root });
        expect(ana).toMatchObject({ state: 'confirmed', domain: 'practice', attemptId: a.lifecycle!.attemptId, ownerRun: 'run-test' });
        expect(bob).toMatchObject({ state: 'held', reason: 'connect failed without an observed end' });
        expect(kinds(root, 'Ana')).toEqual([['connecting', 'connected', 'ready:fixture', 'ended:logged-out', 'logout:logged-out', 'closed']]);
        expect(listAttempts('Ana', 'localhost:8888', { root })[0]!.receipt!.owner).toEqual(owner);
        // The connect error contained the password; the receipt holds a redaction.
        expect(kinds(root, 'Bob')[0]![1]).toBe('connect-failed:Error: login refused for Bob with [redacted]');
        noSecret(root);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a bootstrap HTTP failure names its request in connect-failed and restores fetch', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-http-')), native = globalThis.fetch;
    const stub = (async (input: any) => {
        if (String(input).endsWith('/api/version')) return new Response('{}', { status: 200, headers: { 'content-length': '2' } });
        throw new Error('The socket connection was closed unexpectedly');
    }) as typeof fetch;
    globalThis.fetch = stub;
    try {
        const sdk = new BotSDK({ botUsername: 'Ana', password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any);
        await expect(startInProcessSession({ name: 'Ana', password: SECRET, server: 'localhost:8890' }, {
            sdk, Actions: FakeActions as any, cacheDir: root, lifecycle: { root, owner }, recordOwned: () => {},
            async startSession(o: any) {
                await fetch(`http://${o.host}/api/version`);
                await fetch(`http://${o.host}/crc`);
                throw new Error('unreachable');
            },
        })).rejects.toThrow('closed unexpectedly');
        expect(globalThis.fetch).toBe(stub);
        const detail = listAttempts('Ana', 'localhost:8890', { root })[0]!.receipt!.events.find(e => e.kind === 'connect-failed')!.detail!;
        const rows = JSON.parse(detail.slice(detail.indexOf(' http=') + 6));
        expect(rows.map((r: any) => [r.url, r.status ?? null, r.error ?? null])).toEqual([
            ['localhost:8890/api/version', 200, null], ['localhost:8890/crc', null, 'Error: The socket connection was closed unexpectedly']]);
        expect(readLogoutProof('Ana', 'localhost:8890', { root })).toMatchObject({ state: 'held', reason: 'connect failed without an observed end' });
        noSecret(root);
    } finally { globalThis.fetch = native; rmSync(root, { recursive: true, force: true }); }
});

test('first and non-first partial connections before START supersede older proof with stale or absent status', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-partial-'));
    try {
        for (const name of ['Ana', 'Bob']) { const s = await open(root, name); await ready(s); await settle([s], true, 'ok', { log: () => {} }); }
        expect(readLogoutProof('Bob', 'localhost:8888', { root }).state).toBe('confirmed');
        // First participant: connected, no START, no end yet. No status file exists anywhere in this root.
        const first = await open(root, 'Ana');
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'held', attemptId: first.lifecycle!.attemptId, reason: 'connection attempt before START, outcome unknown' });
        // Non-first participant: the server drops it during startup, before START.
        await open(root, 'Bob', { endDuringStart: 'disconnected' });
        expect(readLogoutProof('Bob', 'localhost:8888', { root })).toMatchObject({ state: 'held', reason: 'ended disconnected' });
        expect(listAttempts('Bob', 'localhost:8888', { root }).length).toBe(2);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a local stop following a logout timeout keeps the timeout visible and never confirms logout', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-stop-'));
    try {
        const server = 'localhost:8888', account = 'Worker';
        const attempt = beginSessionAttempt({ account, server }, { root });
        attempt.record('connected');
        attempt.record('ready');
        attempt.record('logout', 'timeout');
        attempt.record('ended', 'stopped');
        attempt.record('closed');
        const expected = { state: 'held', attemptId: attempt.attemptId, reason: 'ended stopped after logout timeout' };
        expect(readLogoutProof(account, server, { root })).toMatchObject(expected);
        expect(await readLogoutProofAsync(account, server, { root })).toMatchObject(expected);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('logout after failed work is confirmed; disconnected cleanup stays held and fails settle', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-cleanup-')), lines: string[] = [];
    try {
        const failed = await open(root, 'Ana');
        await ready(failed);
        expect(await settle([failed], false, 'work failed', { log: l => lines.push(l) })).toBe(false);
        expect(lines.at(-1)).toBe('RESULT fail work failed');
        expect(readLogoutProof('Ana', 'localhost:8888', { root }).state).toBe('confirmed');
        const unknown = await open(root, 'Bob', { logoutEnds: 'disconnected' });
        await ready(unknown);
        expect(await settle([unknown], true, 'work ok', { log: l => lines.push(l) })).toBe(false);
        expect(readLogoutProof('Bob', 'localhost:8888', { root })).toMatchObject({ state: 'held', reason: 'ended disconnected' });
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a late callback from an older attempt updates only its own file and never the latest pointer', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-late-'));
    try {
        const old = await open(root, 'Ana');
        await ready(old);
        const fresh = await open(root, 'Ana');
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'held', attemptId: fresh.lifecycle!.attemptId });
        // The old session's server logout lands late: still not proof for the current attempt.
        (old.client as any).end('logged-out');
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'held', attemptId: fresh.lifecycle!.attemptId });
        await ready(fresh);
        await settle([fresh], true, 'ok', { log: () => {} });
        const latest = readLogoutProof('Ana', 'localhost:8888', { root });
        expect(latest).toMatchObject({ state: 'confirmed', attemptId: fresh.lifecycle!.attemptId });
        // A second end callback cannot replace the first recorded end.
        expect(old.lifecycle!.record('ended', 'disconnected')).toBe(false);
        await old.close();
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toEqual(latest);
        expect(kinds(root, 'Ana')[0]).toEqual(['connecting', 'connected', 'ready:fixture', 'ended:logged-out', 'closed']);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('pre-connect refusal and unrecordable intent create no network attempt and keep older proof', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-refuse-')), calls: string[] = [];
    try {
        const s = await open(root, 'Ana', {}, calls);
        await ready(s);
        await settle([s], true, 'ok', { log: () => {} });
        const before = readLogoutProof('Ana', 'localhost:8888', { root });
        // The latest pointer cannot be replaced: no connection starts and the attempt file is removed.
        const latest = join(accountDir('Ana', 'localhost:8888', root), 'latest.json'), saved = readFileSync(latest);
        rmSync(latest); mkdirSync(latest);
        await expect(open(root, 'Ana', {}, calls)).rejects.toThrow();
        expect(calls).toEqual(['Ana']);
        rmSync(latest, { recursive: true }); writeFileSync(latest, saved);
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toEqual(before);
        // An unwritable root refuses before the network as well.
        const blocked = join(root, 'file-root'); writeFileSync(blocked, 'x');
        const sdk = new BotSDK({ botUsername: 'Bob', password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any);
        await expect(startInProcessSession({ name: 'Bob', password: SECRET }, { startSession: fakeStart({}, calls), sdk, Actions: FakeActions as any, cacheDir: root, lifecycle: { root: blocked, owner }, recordOwned: () => {} })).rejects.toThrow();
        expect(calls).toEqual(['Ana']);
        // The main-account login gate refuses before any receipt is written in the default root.
        const mainDir = accountDir('haggis', 'localhost:8888', DEFAULT_LIFECYCLE_ROOT), existed = existsSync(mainDir);
        await expect(connectInProcess({ name: 'haggis', password: SECRET })).rejects.toThrow('Haggis login refused');
        expect(existsSync(mainDir)).toBe(existed);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('plan-locked admission sees a pause written during lock contention and unlocks before connecting', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-admission-')), calls: string[] = [];
    try {
        const planLock = join(root, 'plan'), lockFile = join(planLock, 'plan-write-lock.json');
        const sdk = new BotSDK({ botUsername: 'Bob', password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any);
        const identity = { name: 'Bob', password: SECRET }, proof = () => readLogoutProof('Bob', 'localhost:8888', { root });
        let paused = false, release!: () => void;
        const writer = withPlanWrite(async () => {
            await new Promise<void>(resolve => { release = resolve; });
            paused = true;
        }, planLock);
        const start = () => startInProcessSession(identity, {
            sdk, Actions: FakeActions as any, cacheDir: root, lifecycle: { root, owner }, planLock, recordOwned: () => {},
            beforeConnect: () => {
                expect(existsSync(lockFile)).toBe(true);
                if (paused) throw Error('paused by owner');
            },
            startSession: args => {
                expect(existsSync(lockFile)).toBe(false);
                expect(proof().state).toBe('held');
                return fakeStart({}, calls)(args);
            },
        });
        const waiting = start();
        release();
        await writer;
        await expect(waiting).rejects.toThrow('paused by owner');
        expect(calls).toEqual([]);
        expect(proof().state).toBe('none');
        paused = false;
        const session = await start();
        expect(calls).toEqual(['Bob']);
        await session.close();
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('practice and live identities stay in separate trees; crossed or malformed receipts are invalid', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-cross-'));
    try {
        const s = await open(root, 'Ana');
        await ready(s);
        await settle([s], true, 'ok', { log: () => {} });
        expect(readLogoutProof('Ana', 'localhost:8888', { root }).state).toBe('confirmed');
        expect(readLogoutProof('Ana', 'rs-sdk-demo.fly.dev', { root })).toEqual({ state: 'none', account: 'Ana', server: 'rs-sdk-demo.fly.dev', domain: 'live' });
        expect(readLogoutProof('Bob', 'localhost:8888', { root }).state).toBe('none');
        const live = beginSessionAttempt({ account: 'Ana', server: 'rs-sdk-demo.fly.dev' }, { root, owner });
        expect(live.domain).toBe('live');
        expect(readLogoutProof('Ana', 'localhost:8888', { root }).state).toBe('confirmed');
        const dir = accountDir('Ana', 'localhost:8888', root), file = join(dir, 'attempts', `${s.lifecycle!.attemptId}.json`), raw = readFileSync(file, 'utf8');
        writeFileSync(file, raw.replace('"server":"localhost:8888"', '"server":"rs-sdk-demo.fly.dev"'));
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'invalid', reason: 'latest attempt identity mismatch' });
        writeFileSync(file, '');
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'invalid', reason: 'latest attempt missing or malformed' });
        rmSync(file);
        expect(readLogoutProof('Ana', 'localhost:8888', { root })).toMatchObject({ state: 'invalid', reason: 'latest attempt missing or malformed' });
        expect(readLogoutProof('../x', 'localhost:8888', { root })).toMatchObject({ state: 'invalid', reason: 'invalid identity' });
        // An attempt newer than the pointer (an owner that failed to move it) is never older proof.
        const b = await open(root, 'Bob'); await ready(b); await settle([b], true, 'ok', { log: () => {} });
        const bobDir = accountDir('Bob', 'localhost:8888', root), pointer = readFileSync(join(bobDir, 'latest.json'));
        beginSessionAttempt({ account: 'Bob', server: 'localhost:8888' }, { root, owner, now: () => Date.now() + 1000 });
        writeFileSync(join(bobDir, 'latest.json'), pointer);
        expect(readLogoutProof('Bob', 'localhost:8888', { root })).toMatchObject({ state: 'held', reason: expect.stringMatching(/^newer attempt .* is not the latest pointer$/) });
    } finally { rmSync(root, { recursive: true, force: true }); }
});


test('custom settlement owns original raw bookkeeping before logout ends the session', async () => {
 const root=mkdtempSync(join(tmpdir(),'lifecycle-owned-settle-')),lines:string[]=[];
 try{const s=await open(root,'Ana');await ready(s);let settling=false,unexpected=0,paid=0;
 watchUnexpectedEnd(s,()=>settling,()=>false,async()=>{unexpected++;});
 const ok=await settle([s],true,'owned work',{log:l=>lines.push(l),onReported:()=>{settling=true;},logout:async raw=>{expect(raw).toBe(s);expect(settling).toBe(true);paid++;return logoutSession(raw);}});
 expect(ok).toBe(true);expect(unexpected).toBe(0);expect(paid).toBe(1);expect(lines.filter(l=>l.startsWith('RESULT '))).toEqual(['RESULT ok owned work']);expect(readLogoutProof('Ana','localhost:8888',{root}).state).toBe('confirmed');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('rejected guarded logout never falls back to raw logout or close',async()=>{
 let closes=0,inputs=0;const s={name:'guard-reject',close:async()=>{closes++;},direct:async()=>{inputs++;return{success:true};},tick:()=>0}as unknown as Session;
 await expect(settle([s],true,'foreign',{log:()=>{},logout:async()=>{throw Error('owner replaced');}})).rejects.toThrow('owner replaced');expect(inputs).toBe(0);expect(closes).toBe(0);
});

test('readLatestAttemptReceipt matches listAttempts().at(-1) in O(1) without scanning history', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-latest-'));
    try {
        expect(readLatestAttemptReceipt('Ana', 'localhost:8888', { root })).toBeNull();
        const first = await open(root, 'Ana');
        await ready(first);
        await settle([first], true, 'first', { log: () => {} });
        const second = await open(root, 'Ana');
        await ready(second);
        await settle([second], true, 'second', { log: () => {} });

        const expected = listAttempts('Ana', 'localhost:8888', { root }).at(-1)!;
        const fast = readLatestAttemptReceipt('Ana', 'localhost:8888', { root });
        expect(fast).not.toBeNull();
        expect(fast!.attemptId).toBe(expected.attemptId);
        expect(fast!.sha256).toBe(expected.sha256!);
        expect(fast!.receipt).toEqual(expected.receipt!);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('readAttemptReceiptById, listAttemptsSince, and scanAttemptsNewestFirst match listAttempts without scanning full history', () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-targeted-'));
    try {
        let clock = 1_700_000_000_000;
        const a1 = beginSessionAttempt({ account: 'Ana', server: 'localhost:8888' }, { root, now: () => clock });
        a1.record('ended', 'logged-out');
        clock += 10_000;
        const a2 = beginSessionAttempt({ account: 'Ana', server: 'localhost:8888' }, { root, now: () => clock });
        a2.record('ended', 'disconnected');
        clock += 10_000;
        const a3 = beginSessionAttempt({ account: 'Ana', server: 'localhost:8888' }, { root, now: () => clock });
        a3.record('ended', 'logged-out');

        const all = listAttempts('Ana', 'localhost:8888', { root });
        expect(readAttemptReceiptById('Ana', 'localhost:8888', a2.attemptId, { root })).toEqual({
            attemptId: all[1]!.attemptId,
            receipt: all[1]!.receipt!,
            sha256: all[1]!.sha256!,
        });
        expect(readAttemptReceiptById('Ana', 'localhost:8888', 'not-an-id', { root })).toBeNull();
        expect(readAttemptReceiptById('Ana', 'localhost:8888', '1700000000000-0000000001-0000000099', { root })).toBeNull();

        expect(listAttemptsSince('Ana', 'localhost:8888', 1_700_000_010_000, { root }).map(a => a.attemptId)).toEqual([a2.attemptId, a3.attemptId]);
        expect(listAttemptsSince('Ana', 'localhost:8888', NaN, { root }).map(a => a.attemptId)).toEqual([a1.attemptId, a2.attemptId, a3.attemptId]);
        expect(listAttemptsSince('Ana', 'localhost:8888', -Infinity, { root }).map(a => a.attemptId)).toEqual([a1.attemptId, a2.attemptId, a3.attemptId]);
        expect(listAttemptsSince('Ana', 'localhost:8888', Infinity, { root })).toEqual([]);
        expect(listAttemptsSince('Ana', 'localhost:8888', 1e21, { root })).toEqual([]);

        const visited: string[] = [];
        scanAttemptsNewestFirst('Ana', 'localhost:8888', entry => {
            visited.push(entry.attemptId);
            return entry.attemptId !== a2.attemptId;
        }, { root });
        expect(visited).toEqual([a3.attemptId, a2.attemptId]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('confirmed logged-out prunes superseded attempts down to ATTEMPT_KEEP_CONFIRMED and readLogoutProofAsync matches sync', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-prune-'));
    try {
        let clock = 1_750_000_000_000;
        const total = ATTEMPT_KEEP_CONFIRMED + 6;
        let lastId = '';
        for (let i = 0; i < total; i++) {
            clock += 1_000;
            const a = beginSessionAttempt({ account: 'Pruner', server: 'localhost:8888' }, { root, now: () => clock });
            a.record('ended', 'logged-out');
            lastId = a.attemptId;
        }
        const remaining = listAttempts('Pruner', 'localhost:8888', { root });
        expect(remaining.length).toBe(ATTEMPT_KEEP_CONFIRMED);
        expect(remaining.at(-1)!.attemptId).toBe(lastId);
        const syncProof = readLogoutProof('Pruner', 'localhost:8888', { root });
        const asyncProof = await readLogoutProofAsync('Pruner', 'localhost:8888', { root });
        expect(asyncProof).toEqual(syncProof);

        // Incremental pruning caps per-call unlinks at maxRemove (default 8) and drains remaining entries across calls.
        const dir = accountDir('Pruner', 'localhost:8888', root);
        const attemptsDir = join(dir, 'attempts');
        const template = readFileSync(join(attemptsDir, `${remaining[0]!.attemptId}.json`), 'utf8');
        const extraIds: string[] = [];
        for (let i = 0; i < 12; i++) {
            const fakeId = `1740000000${String(i).padStart(3, '0')}-0000000001-0000000001`;
            extraIds.push(fakeId);
            writeFileSync(join(attemptsDir, `${fakeId}.json`), template.replace(remaining[0]!.attemptId, fakeId));
        }
        expect(pruneSupersededAttempts(dir, ATTEMPT_KEEP_CONFIRMED, lastId)).toBe(8);
        expect(listAttempts('Pruner', 'localhost:8888', { root }).length).toBe(ATTEMPT_KEEP_CONFIRMED + 4);
        expect(pruneSupersededAttempts(dir, ATTEMPT_KEEP_CONFIRMED, lastId)).toBe(4);
        expect(listAttempts('Pruner', 'localhost:8888', { root }).length).toBe(ATTEMPT_KEEP_CONFIRMED);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('a power-cut null-filled latest pointer falls back to held from the newest intact attempt, never confirmed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-null-pointer-'));
    try {
        const server = 'rs-sdk-demo.fly.dev';
        const active = beginSessionAttempt({ account: 'CrashActive', server }, { root });
        active.record('connected');
        active.record('ready', '3012 3206 0');
        const activeLatest = join(accountDir('CrashActive', server, root), 'latest.json');
        writeFileSync(activeLatest, Buffer.alloc(171));
        const activeExpected = { state: 'held', attemptId: active.attemptId, reason: 'session active or outcome unknown' };
        expect(readLogoutProof('CrashActive', server, { root })).toMatchObject(activeExpected);
        expect(await readLogoutProofAsync('CrashActive', server, { root })).toMatchObject(activeExpected);

        // Even when the newest attempt ended logged-out, a corrupt latest pointer must stay held.
        const loggedOut = beginSessionAttempt({ account: 'CrashLogged', server }, { root });
        loggedOut.record('connected');
        loggedOut.record('ready', '3012 3206 0');
        loggedOut.record('ended', 'logged-out');
        const loggedLatest = join(accountDir('CrashLogged', server, root), 'latest.json');
        writeFileSync(loggedLatest, Buffer.alloc(171));
        const loggedExpected = { state: 'held', attemptId: loggedOut.attemptId, reason: 'latest pointer lost after crash' };
        expect(readLogoutProof('CrashLogged', server, { root })).toMatchObject(loggedExpected);
        expect(await readLogoutProofAsync('CrashLogged', server, { root })).toMatchObject(loggedExpected);

        // Non-null garbage and empty 0-byte latest.json remain invalid.
        for (const bad of [Buffer.from('{'), Buffer.alloc(0)]) {
            writeFileSync(activeLatest, bad);
            expect(readLogoutProof('CrashActive', server, { root })).toMatchObject({ state: 'invalid', reason: 'malformed latest pointer' });
            expect(await readLogoutProofAsync('CrashActive', server, { root })).toMatchObject({ state: 'invalid', reason: 'malformed latest pointer' });
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('lockstep local practice receipts match logout proof, prune cleanly, and recreate removed attempt dirs', () => {
    const prev = process.env.SIM_LOCKSTEP;
    const root = mkdtempSync(join(tmpdir(), 'lifecycle-lockstep-'));
    process.env.SIM_LOCKSTEP = '1';
    try {
        let clock = 1_760_000_000_000;
        let lastId = '';
        for (let i = 0; i < ATTEMPT_KEEP_CONFIRMED + 3; i++) {
            clock += 500;
            const a = beginSessionAttempt({ account: 'LockBot', server: 'localhost:8888' }, { root, now: () => clock });
            expect(a.record('connected')).toBe(true);
            expect(a.record('ready', '2655 3283 0')).toBe(true);
            expect(a.record('ended', 'logged-out')).toBe(true);
            expect(a.record('closed')).toBe(true);
            lastId = a.attemptId;
        }
        expect(listAttempts('LockBot', 'localhost:8888', { root }).length).toBe(ATTEMPT_KEEP_CONFIRMED);
        const proof = readLogoutProof('LockBot', 'localhost:8888', { root });
        expect(proof.state).toBe('confirmed');
        if (proof.state === 'confirmed') expect(proof.attemptId).toBe(lastId);

        // Removing the attempts directory externally still recovers cleanly on the next attempt.
        rmSync(join(accountDir('LockBot', 'localhost:8888', root), 'attempts'), { recursive: true, force: true });
        clock += 500;
        const recovered = beginSessionAttempt({ account: 'LockBot', server: 'localhost:8888' }, { root, now: () => clock });
        expect(recovered.record('ended', 'logged-out')).toBe(true);
        const proof2 = readLogoutProof('LockBot', 'localhost:8888', { root });
        expect(proof2.state).toBe('confirmed');
        if (proof2.state === 'confirmed') expect(proof2.attemptId).toBe(recovered.attemptId);
    } finally {
        if (prev === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = prev;
        rmSync(root, { recursive: true, force: true });
    }
});

import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { loginAfterDrop, releaseCheckPauseMs } from '../src/bot/relog';
import { startInProcessSession, type Session } from '../src/inprocess';
import { loginWaitOf } from '../src/relog-chain';
import { beginSessionAttempt, droppedSessionAt } from '../src/session-lifecycle';
import { rejection } from './fixtures/rejection';

// A real session with real receipts, a fake game client and a fake fleet claim, on a clock that only the pauses move.
const NAME = 'Dropped', SERVER = 'localhost:8888', SECRET = 'fixture-pass-7Q';
const NO_NAME = 'fleet swarm claim authority unavailable or changed: fatal: unable to access: Could not resolve host: github.com';
const BUSY = 'fleet swarm claim authority unavailable or changed: The requested URL returned error: 503';
const PEER = 'no worker progress: release peer state unknown; verify offline before rollout';
class FakeActions { constructor(public sdk: unknown) {} }
const bases: string[] = [];
afterEach(() => { for (const b of bases.splice(0)) rmSync(b, { recursive: true, force: true, maxRetries: 5 }); });

async function world() {
    const base = mkdtempSync(join(tmpdir(), 'login-after-drop-')), root = join(base, 'lifecycle');
    bases.push(base);
    const w = { claims: 0, givenBack: 0, logins: 0, seconds: 0, claimError: (): string | null => null, socketFails: false, stop: null as string | null, answers: () => true, lines: [] as string[] };
    const startSession = async (o: any) => {
        w.logins++;
        if (w.socketFails) throw { [Symbol.toStringTag]: 'WebSocket' };
        let stopped!: (v: unknown) => void;
        const done = new Promise(r => { stopped = r; });
        const end = (reason: string) => { o.onEnd({ reason }); stopped({ reason }); };
        const client: any = { collectBotState: () => ({}), executeBotAction: () => ({ success: true }), setOnGameTickCallback: () => {}, end };
        o.onClient(client);
        return { client, stop: () => end('stopped'), stopped: done };
    };
    const claimSwarm = (() => {
        w.claims++;
        const error = w.claimError();
        if (error) throw Error(error);
        return { nonce: `00000000-0000-4000-8000-00000000000${w.claims % 10}`, armNetwork() {}, abortBeforeNetwork() { w.givenBack++; }, releaseAfterLogout() {} };
    }) as any;
    const open = (): Promise<Session> => startInProcessSession({ name: NAME, password: SECRET, server: SERVER }, {
        startSession, sdk: new BotSDK({ botUsername: NAME, password: SECRET, autoLaunchBrowser: false, autoReconnect: false } as any), Actions: FakeActions as any,
        cacheDir: base, lifecycle: { root }, recordOwned: () => {}, sharedAccount: { root: base, side: 'local' }, claimSwarm });
    const droppedAt = () => droppedSessionAt(NAME, SERVER, { root });
    const lose = async (reason = 'disconnected', cut = true, died = false) => {
        const s = await open();
        (s.client as any).end(reason);
        await s.ended;
        if (cut) s.lifecycle?.record('cut', reason);
        if (died) s.lifecycle?.record('died');
        w.claims = w.logins = 0;
    };
    const login = (gate: () => void = () => {}) => {
        const from = droppedAt()!;
        return loginAfterDrop({
            name: NAME,
            droppedAt, answers: async () => w.answers(), open: async () => { gate(); return open(); }, stopped: () => w.stop,
            log: l => w.lines.push(l), now: () => from + w.seconds * 1000, sleep: async ms => { w.seconds += ms / 1000; },
        });
    };
    return Object.assign(w, { root, lose, login, droppedAt });
}

test('only a session whose connection was lost opens the window', async () => {
    const w = await world();
    expect(w.droppedAt()).toBeNull();
    await w.lose('logged-out');
    expect(w.droppedAt()).toBeNull();
    // A stop had asked for the logout, or the script had ended: the end is no cut.
    await w.lose('disconnected', false);
    expect(w.droppedAt()).toBeNull();
    // A death ended it: the receipt of the watcher in open.ts.
    await w.lose('disconnected', true, true);
    expect(w.droppedAt()).toBeNull();
    await w.lose();
    expect(Math.abs(Date.now() - w.droppedAt()!)).toBeLessThan(5_000);
});

test.each([[40, 42], [120, 120]])('a claim that fails for %i s after a drop: one login, %i s after the drop', async (bad, at) => {
    const w = await world();
    await w.lose();
    w.claimError = () => w.seconds < bad ? NO_NAME : null;
    const s = await w.login();
    expect([w.seconds, w.logins]).toEqual([at, 1]);
    expect(w.lines[0]).toStartWith('DROP_LOGIN_RETRY 1 since=0s next=6s');
    (s.client as any).end('logged-out');
});

test('a release gate that knows no state of a peer is asked again, before any claim', async () => {
    const w = await world();
    await w.lose();
    const s = await w.login(() => { if (w.seconds < 40) throw Error(PEER); });
    expect([w.seconds, w.claims, w.logins]).toEqual([42, 1, 1]);
    (s.client as any).end('logged-out');
});

test('a game host that gives no answer costs no claim and no login, and the window ends after 200 s', async () => {
    const w = await world();
    await w.lose();
    w.answers = () => false;
    expect(String(await rejection(w.login()))).toContain('ECONNREFUSED the game host gives no answer');
    expect([w.claims, w.logins]).toEqual([0, 0]);
    expect(w.seconds).toBeGreaterThan(180);
    expect(w.seconds).toBeLessThanOrEqual(200);
    w.seconds = 0;
    w.answers = () => w.seconds >= 40;
    const s = await w.login();
    expect([w.seconds, w.claims, w.logins]).toEqual([42, 1, 1]);
    (s.client as any).end('logged-out');
});

test('a socket that fails after the claim is no second login', async () => {
    const w = await world();
    await w.lose();
    w.socketFails = true;
    expect(String(await rejection(w.login()))).toContain('the game socket failed before the session opened');
    expect([w.seconds, w.claims, w.logins]).toEqual([0, 1, 1]);
    // The failed login is now the latest attempt, so the next one has no window.
    expect(w.droppedAt()).toBeNull();
});

test('a claim that GitHub answered with a failure is tried 3 times', async () => {
    const w = await world();
    await w.lose();
    w.claimError = () => BUSY;
    expect(String(await rejection(w.login()))).toContain('error: 503');
    expect([w.seconds, w.claims, w.logins]).toEqual([36, 3, 0]);
});

test.each(['fleet account claim held by swarm', 'LIVE_ACCOUNT_CAP: no place for this login', 'no worker progress: active legacy/different release'])('%s ends the tries at once', async text => {
    const w = await world();
    await w.lose();
    w.claimError = () => text;
    expect(String(await rejection(w.login()))).toContain(text);
    expect([w.seconds, w.claims, w.logins]).toEqual([0, 1, 0]);
});

test('a second process that takes the account in the window ends the tries', async () => {
    const w = await world();
    await w.lose();
    w.claimError = () => w.seconds < 20 ? NO_NAME : 'fleet account claim held by swarm';
    expect(String(await rejection(w.login()))).toContain('fleet account claim held by swarm');
    expect([w.seconds, w.claims, w.logins]).toEqual([24, 5, 0]);
});

test('a login of a second process, seen in the receipts, ends the tries before the next claim', async () => {
    const w = await world();
    await w.lose();
    w.claimError = () => { if (w.claims === 2) beginSessionAttempt({ account: NAME, server: SERVER }, { root: w.root }); return NO_NAME; };
    expect(String(await rejection(w.login()))).toContain('Could not resolve host');
    expect([w.seconds, w.claims, w.logins]).toEqual([12, 2, 0]);
});

test('a stop file in the pause ends the tries', async () => {
    const w = await world();
    await w.lose();
    w.claimError = () => { w.stop = 'stop file present'; return NO_NAME; };
    expect(String(await rejection(w.login()))).toContain('stop file present');
    expect([w.claims, w.logins]).toEqual([1, 0]);
});

test('a hold that is there before the first try lets no login start', async () => {
    const w = await world();
    await w.lose();
    w.stop = 'held';
    expect(String(await rejection(w.login()))).toContain('held');
    expect([w.claims, w.logins]).toEqual([0, 0]);
});

test('a hold that comes while the game server is asked lets no login start', async () => {
    const w = await world();
    await w.lose();
    w.answers = () => { w.stop = 'stop file present'; return true; };
    expect(String(await rejection(w.login()))).toContain('stop file present');
    expect([w.claims, w.logins]).toEqual([0, 0]);
});

test('a hold that comes while the claim runs gives the claim back before the socket opens', async () => {
    const w = await world();
    await w.lose();
    w.claimError = () => { w.stop = 'held'; return null; };
    expect(String(await rejection(w.login()))).toContain('login after a lost connection ended: held');
    expect([w.claims, w.givenBack, w.logins]).toEqual([1, 1, 0]);
    expect(loginWaitOf(NAME)).toBeUndefined();
});

test('the release check of a runner waits 5 times 10 s, and after a drop to the end of the window', () => {
    expect([1, 5, 6].map(n => releaseCheckPauseMs(n, null, 0))).toEqual([10_000, 10_000, null]);
    expect([0, 59_000, 60_000, 185_000].map(t => releaseCheckPauseMs(9, 0, t))).toEqual([6_000, 6_000, 15_000, 15_000]);
    expect(releaseCheckPauseMs(9, 0, 186_000)).toBeNull();
});

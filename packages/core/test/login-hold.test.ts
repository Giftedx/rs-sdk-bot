import { afterAll, afterEach, expect, test } from 'bun:test';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { createShim } from '../src/inprocess';
import { endLoginHold, endStepHold, holdForLogin, holdForStepChange, isGameSocket, LOGIN_HOLD_MS, loginHoldLeft, stepHoldLeft, watchedSocket } from '../src/login-hold';
import { gameSocketOptions } from '../src/websocket-proxy';

const native = globalThis.WebSocket, lockstep = process.env.SIM_LOCKSTEP;
class FakeSocket extends EventTarget {
    sent: unknown[] = [];
    readonly args: unknown;
    constructor(_url?: unknown, args?: unknown) { super(); this.args = args; }
    send(data: unknown): void { this.sent.push(data); }
}
globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
const setLockstep = (on: boolean) => { if (on) process.env.SIM_LOCKSTEP = '1'; else delete process.env.SIM_LOCKSTEP; };
afterEach(() => { for (const name of ['partner', 'second']) endLoginHold(name); });
afterAll(() => {
    globalThis.WebSocket = native;
    if (lockstep === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = lockstep;
});

/** A logged-in session whose game ticks the test fires by hand. `acks` counts the packets that let the engine go on. */
function session() {
    let notify: (() => void) | null = null;
    const state = { inGame: true, player: { worldX: 3094, worldZ: 3491, level: 0 }, skills: [], inventory: [], gameMessages: [], opFeedback: { opRejectedCount: 0 } };
    const out = { pos: 0 }, seen = { acks: 0 };
    const client = {
        collectBotState: (tick: number) => structuredClone({ ...state, tick }),
        executeBotAction: () => ({ success: true, message: 'dispatched' }),
        setOnGameTickCallback: (cb: (() => void) | null) => { notify = cb; },
        conn: { out },
        writeOpcode() { out.pos++; },
        flush() { if (out.pos) seen.acks++; out.pos = 0; },
    };
    const sdk = new BotSDK({ botUsername: 'holdtest', password: 'fixture', autoLaunchBrowser: false, autoReconnect: false } as any);
    const shim = createShim(client as any, sdk);
    shim.start();
    return { seen, sdk, shim, fire: () => notify?.() };
}

test('without lockstep a login holds nothing and the WebSocket class stays the same', async () => {
    setLockstep(false);
    const before = globalThis.WebSocket;
    holdForLogin('partner');
    holdForStepChange('main');
    expect(loginHoldLeft()).toBe(0);
    expect(stepHoldLeft(false)).toBe(0);
    expect(globalThis.WebSocket).toBe(before);
});

test('the tick waits until the partner has sent its login block, also while the script of the session waits for a tick', async () => {
    setLockstep(true);
    const s = session();
    try {
        const wait = s.sdk.waitForCondition(st => st.tick >= 2, 30_000);
        holdForLogin('partner');
        s.fire();
        await Bun.sleep(30);
        expect(s.seen.acks).toBe(0);
        const socket = new WebSocket('ws://localhost:1', 'binary');
        socket.send(new Uint8Array(2));
        await Bun.sleep(10);
        expect(s.seen.acks).toBe(0);
        socket.send(new Uint8Array(90));
        await Bun.sleep(10);
        expect(s.seen.acks).toBe(1);
        s.fire();
        await wait;
    } finally { s.shim.stop('fixture-ended'); }
});

test('a login that fails ends its hold, and one that hangs lets the world go on after the bound', () => {
    setLockstep(true);
    holdForLogin('Partner');
    expect(loginHoldLeft()).toBeGreaterThan(0);
    endLoginHold('partner');
    expect(loginHoldLeft()).toBe(0);
    holdForLogin('partner');
    expect(loginHoldLeft(performance.now() + LOGIN_HOLD_MS + 1)).toBe(0);
});

test('an account that is online gives its session back with no login, so it holds nothing', () => {
    setLockstep(true);
    holdForLogin('partner', () => true);
    expect(loginHoldLeft()).toBe(0);
});

test('a second call for the same login keeps the first bound', () => {
    setLockstep(true);
    const start = performance.now();
    holdForLogin('partner');
    Bun.sleepSync(5);
    holdForLogin('partner');
    expect(loginHoldLeft(start + LOGIN_HOLD_MS + 4)).toBe(0);
});

test('between two steps the tick waits although the listener of a monitor is on, and a wait of the row gets its ticks', async () => {
    setLockstep(true);
    const s = session();
    try {
        s.fire();
        await Bun.sleep(10);
        s.shim.onTick(() => {});
        const before = s.seen.acks;
        holdForStepChange('main');
        s.fire();
        await Bun.sleep(30);
        expect(s.seen.acks).toBe(before);
        const wait = s.sdk.waitForCondition(st => st.tick >= 3, 30_000);
        await Bun.sleep(10);
        expect(s.seen.acks).toBe(before + 1);
        s.fire();
        await wait;
        endStepHold('main');
        expect(stepHoldLeft(false)).toBe(0);
    } finally { endStepHold('main'); s.shim.stop('fixture-ended'); }
});

type Socket = Parameters<typeof watchedSocket>[0];
/** The wrapper that installGameWebSocketProxy puts over a class on a side with a proxy. */
const proxied = (Native: Socket): Socket => class extends Native {
    constructor(url: string | URL, args?: ConstructorParameters<Socket>[1]) { super(url, gameSocketOptions(url, args, 'http://proxy.test:8080')); }
};
const LIVE_URL = 'wss://rs-sdk.maxbittker.com';

test('two writes end the hold with the proxy wrapper over the watcher, and with the watcher over the proxy wrapper', () => {
    setLockstep(true);
    holdForLogin('partner'); // The global class is the watcher from here.
    const over = proxied(globalThis.WebSocket as unknown as Socket);
    const under = watchedSocket(proxied(FakeSocket as unknown as Socket));
    for (const order of [over, under]) {
        holdForLogin('partner');
        const socket = new order('ws://localhost:1', 'binary');
        socket.send(new Uint8Array(2));
        expect(loginHoldLeft()).toBeGreaterThan(0);
        socket.send(new Uint8Array(90));
        expect(loginHoldLeft()).toBe(0);
    }
});

test('a game socket is known by the string, the array and the options object', () => {
    for (const args of ['binary', ['binary'], { protocols: 'binary' }, { protocols: ['binary'] }]) expect(isGameSocket(args as never)).toBe(true);
    for (const args of [undefined, 'json', [], {}, { proxy: 'http://proxy.test:8080' }]) expect(isGameSocket(args as never)).toBe(false);
});

test('the watcher hands its second argument on unchanged, also the options object with a proxy', () => {
    const Watched = watchedSocket(FakeSocket as unknown as Socket);
    const options = gameSocketOptions(LIVE_URL, 'binary', 'http://proxy.test:8080');
    expect(options).toMatchObject({ proxy: 'http://proxy.test:8080' });
    for (const args of ['binary', ['binary'], options, undefined]) {
        expect((new Watched(LIVE_URL, args as never) as unknown as FakeSocket).args).toBe(args);
    }
});

test('each of two logins holds until its own block is out, and other sockets and later packets end no hold', () => {
    setLockstep(true);
    holdForLogin('partner');
    holdForLogin('second');
    const gateway = new WebSocket('ws://localhost:1'), first = new WebSocket('ws://localhost:1', 'binary');
    for (let i = 0; i < 3; i++) gateway.send('state');
    for (let i = 0; i < 5; i++) first.send(new Uint8Array(1));
    expect(loginHoldLeft()).toBeGreaterThan(0);
    const other = new WebSocket('ws://localhost:1', 'binary');
    for (let i = 0; i < 2; i++) other.send(new Uint8Array(1));
    expect(loginHoldLeft()).toBe(0);
});

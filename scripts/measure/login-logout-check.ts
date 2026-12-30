// Practice-only checks of the login slot, of the logout under poison and of a silent game line, against a real server. The live login takes a
// slot (packages/core/src/live-account-cap.ts); a practice login takes none, so `slot` calls it around two real logins.
// `silent` holds back what the socket receives and gives the session the live limits, which practice does not have.
// Usage: bun scripts/measure/login-logout-check.ts <account> slot|poison|silent
// Bench cases: extra:login-slot-takeover, extra:logout-after-poison and extra:silent-line.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { transportParts } from '../../packages/core/src/inprocess/transport';
import { takeLiveAccountPlace } from '../../packages/core/src/live-account-cap';
import { isLocalServer } from '../../packages/core/src/localserver';
import { ownSplats, POISON_HITMARK } from '../../packages/core/src/own-hitsplats';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { LIVE_TICK_STALL_MS, startTickStallWatch } from '../../packages/core/src/tick-stall';
import { LIVE_TICK_IDLE_MS } from '../../packages/core/src/tick-stream';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';

const [name = '', mode = ''] = process.argv.slice(2);
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || !['slot', 'poison', 'silent'].includes(mode)) throw Error('Usage: login-logout-check.ts <account> slot|poison|silent');
if (!isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8')))) throw Error('login-logout-check refuses a live server');

/** Two logins of one account, the second one while the first plays. The slot follows the session that is online. */
async function slot(): Promise<boolean> {
    const dir = mkdtempSync(join(tmpdir(), 'login-slot-')), file = join(dir, name.toLowerCase());
    const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : null);
    const place = () => takeLiveAccountPlace(name, { owned: new Set([name.toLowerCase()]), dir, online: async () => [], renewMs: 300 });
    const facts: Record<string, unknown> = {};
    try {
        const firstPlace = await place(), first = await openBot(name, { onSessionEnd: async () => {} });
        let firstEnd: string | null = null;
        void first.ended.then(e => { firstEnd = e.reason; });
        firstPlace(first);
        const firstText = text();
        const secondPlace = await place(), pending = text();
        const second = await openBot(name, { onSessionEnd: async () => {} });
        secondPlace(second);
        const secondText = text();
        await waitTicks(second, 5);
        Object.assign(facts, { firstText, pending, secondText, firstEnd, afterTakeover: text() });
        const out = await settle([second], true, 'login slot check');
        Object.assign(facts, { out, afterLogout: text() });
        return out && firstEnd !== null && !!secondText?.startsWith('online') && secondText !== firstText && facts.afterTakeover === secondText && facts.afterLogout === null;
    } finally {
        console.log(`LOGIN_SLOT_CHECK ${JSON.stringify(facts)}`);
        rmSync(dir, { recursive: true, force: true });
    }
}

/** A logout right after a poison splat with no attacker near. The server closes the logout only for a hit of an attacker. */
async function poison(): Promise<boolean> {
    const s = await openBot(name);
    const hurt = await waitUntil(s, () => ownSplats(s.client)?.some(h => h.type === POISON_HITMARK) === true, { timeoutTicks: 80 });
    const from = s.tick();
    let last = from;
    s.onTick(() => { last = s.tick(); });
    const out = await settle([s], hurt, 'logout after poison');
    console.log(`POISON_LOGOUT_CHECK ${JSON.stringify({ hurt, out, ticks: last - from })}`);
    return out && hurt;
}

/** Holds back what the socket receives. The result gives the client all of it at once, as a line that comes back does. */
function mute(client: unknown): () => void {
    const socket = transportParts(client).socket as { onmessage?: ((e: unknown) => void) | null } | undefined, read = socket?.onmessage;
    if (!socket || !read) throw Error('no socket to hold back');
    const held: unknown[] = [];
    socket.onmessage = e => { held.push(e); };
    return () => { socket.onmessage = read; for (const e of held) read.call(socket, e); };
}

/** A silence of 10 s ends no wait, a longer one ends it at the live limit, the watch fires after it, and a new login plays. */
async function silent(): Promise<boolean> {
    const SHORT_MS = 10_000, first = await openBot(name, { onSessionEnd: async () => {} });
    first.tickIdleMs = LIVE_TICK_IDLE_MS;
    const wait = async () => { const at = performance.now(), error = await waitTicks(first, 5).then(() => null, e => String(e?.message ?? e)); return { ms: Math.round(performance.now() - at), error }; };
    let back = mute(first.client);
    setTimeout(() => back(), SHORT_MS);
    const short = await wait();
    back = mute(first.client);
    const from = performance.now();
    const watch = new Promise<number>(done => { startTickStallWatch(first, () => done(Math.round(performance.now() - from)), { ms: LIVE_TICK_STALL_MS }); });
    const long = await wait(), watchMs = await watch;
    const again = openBot(name, { onSessionEnd: async () => {} });
    back();
    const second = await again;
    await waitTicks(second, 5);
    const out = await settle([second], true, 'silent line check');
    console.log(`SILENT_LINE_CHECK ${JSON.stringify({ short, long, watchMs, out })}`);
    return out && short.error === null && short.ms >= SHORT_MS && /stalled/.test(long.error ?? '') && long.ms >= LIVE_TICK_IDLE_MS && long.ms < LIVE_TICK_IDLE_MS + 2_000
        && watchMs >= LIVE_TICK_STALL_MS && watchMs < LIVE_TICK_STALL_MS + 8_000;
}

const ok = await (mode === 'slot' ? slot() : mode === 'poison' ? poison() : silent());
console.log(`RESULT ${ok ? 'ok' : 'fail'} login-logout-check ${mode}`);
process.exit(ok ? 0 : 1);

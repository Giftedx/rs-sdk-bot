// Practice-only: some of the clicks reach the server one tick late, as on the live server. A lockstep engine waits for each
// bot, so each click lands on time there, and a loop that loses a whole cycle for one late click looks perfect.
// stack.ts preloads this module into a local practice engine when SIM_LATE_CLICKS=1.
//
// The unit is the tick: the live line carries the writes of one tick together. On a late tick the engine leaves the bytes of
// the player in the socket, and it reads them with those of the next tick, in their order. No pinned source changes: the
// module wraps decodeIn of the engine's NetworkPlayer. The world's own random stream does not move.
//
// A probe, a route or a bench takes it as a setting: --set SIM_LATE_CLICKS=1. A share such as 0.04 makes a stress test. With `live` the
// share also grows with the time that the bot takes to answer (LIVE_LATE_CURVE), so a slow search before a click costs ticks here too.
// The idea is of UberMouse/rs-sdk conductor/local/late-clicks.ts (MIT); no code is copied.
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { shelfRandom } from './live-shelves';
import { countEvent } from './world-events';

export const LATE_ENV = 'SIM_LATE_CLICKS';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LATE_CLICKS and may import this module. */
export const ENGINE_LATE_ENV = 'SIM_ENGINE_LATE_CLICKS';
/**
 * The share of late ticks on the live line, from the LATE line of tools/measure/click-delay.ts --account Haggisnt: 29 of 3,476
 * ticks with a clean click, in 17 sessions with 4 at most. Practice records without this module read 5 of 13,321.
 */
export const LIVE_LATE_SHARE = 0.008;

/**
 * SIM_LATE_CLICKS=live: the share grows with the time from the packets of a tick to the answer of the bot. Points are [ms, share]. Measured
 * live on 2026-12-31 from this PC: one account changed its attack style on each of 600 ticks, a set delay after the tick packet. 120 sends
 * without a delay gave 1 late one, 109 sends after 60 and 90 ms 5, 170 ms 26 of 52, and 200 ms 57 of 60. The server is busy for the rest.
 */
export const LIVE_LATE_CURVE: readonly (readonly [number, number])[] = [[0, LIVE_LATE_SHARE], [30, LIVE_LATE_SHARE], [75, 0.046], [120, 0.16], [140, 0.25], [155, 0.33], [170, 0.5], [185, 0.7], [200, 0.95], [215, 1]];
/** A search takes about this many times longer on the PC of the live runs, which plays up to 11 accounts, than on a hosted runner. */
export const LIVE_LOAD = 2.5;
export const LATE_LIVE = 'live';

/** The share of late ticks when the answer leaves `ms` after the tick packet. */
export function lateAfter(ms: number): number {
    const at = LIVE_LATE_CURVE.findIndex(([x]) => x >= ms);
    if (at < 0) return 1;
    if (at === 0) return LIVE_LATE_CURVE[0]![1];
    const [x0, y0] = LIVE_LATE_CURVE[at - 1]!, [x1, y1] = LIVE_LATE_CURVE[at]!;
    return y0 + (y1 - y0) * (ms - x0) / (x1 - x0);
}

/** The share of SIM_LATE_CLICKS: 0 when it is off, the live one for 1. */
export function lateShare(value: string | undefined): number {
    if (!value) return 0;
    if (value === '1') return LIVE_LATE_SHARE;
    const share = Number(value);
    if (!(share >= 0 && share <= 0.5)) throw Error(`${LATE_ENV} takes 0, 1 or a share of up to 0.5`);
    return share;
}

/** Is this tick of this player late? A name counts by its order, because each bench run makes new names. */
export function lateRule(share: number | ((ms: number) => number), seed: number): (name: string, tick: number, ms?: number) => boolean {
    const order = new Map<string, number>();
    return (name, tick, ms = 0) => {
        const nth = order.get(name) ?? order.set(name, order.size).get(name)!;
        return shelfRandom(`late ${seed} ${nth} ${tick}`)() < (typeof share === 'number' ? share : share(ms));
    };
}

interface LatePlayer { username: string; userPath: number[]; opcalled: boolean; lastConnected: number; client: { available: number; lastRecvAt?: number }; decodeIn(): boolean; encodeOut?(): void }

export function holdLateWrites(
    proto: { decodeIn(): boolean; encodeOut?(): void }, world: { currentTick: number; simAnchorTick: number }, late: (name: string, tick: number, ms?: number) => boolean, write: (line: string) => void,
): void {
    const decodeIn = proto.decodeIn, encodeOut = proto.encodeOut;
    // When the packets of a tick left for each player.
    const sentAt = new WeakMap<object, number>();
    if (encodeOut) proto.encodeOut = function (this: LatePlayer) { encodeOut.call(this); sentAt.set(this, performance.now()); } as () => void;
    proto.decodeIn = function (this: LatePlayer) {
        const bytes = this.client.available;
        // One byte is the answer of an idle bot (NO_TIMEOUT).
        const sent = sentAt.get(this), ms = sent === undefined ? 0 : Math.max(0, (this.client.lastRecvAt ?? 0) - sent);
        if (bytes <= 1 || !late(this.username, world.currentTick - world.simAnchorTick, ms)) return decodeIn.call(this);
        write(JSON.stringify({ t: world.currentTick, player: this.username, bytes, ...(sent === undefined ? {} : { ms: Math.round(ms) }) }));
        countEvent('late');
        // What decodeIn leaves when nothing came.
        this.userPath = [];
        this.opcalled = false;
        this.lastConnected = world.currentTick;
        return true;
    } as () => boolean;
}

/** The late ticks stand beside the tick record of the case, else in the engine log. */
function lateWriter(env: Readonly<Record<string, string | undefined>>): (line: string) => void {
    const beside = env.SIM_TRACE_FILE ?? env.SIM_ACTION_FILE;
    if (!beside) return line => console.log(`SIM_LATE ${line}`);
    const file = join(dirname(beside), 'late.ndjson');
    return line => appendFileSync(file, line + '\n');
}

async function install(engineRoot: string, setting: string) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as { currentTick: number; simAnchorTick: number };
    const { NetworkPlayer } = await load('src/engine/entity/NetworkPlayer.ts') as { NetworkPlayer?: { prototype: { decodeIn(): boolean; encodeOut?(): void } } };
    if (typeof NetworkPlayer?.prototype.decodeIn !== 'function' || typeof World.simAnchorTick !== 'number') throw Error('the engine has no decodeIn to wrap');
    holdLateWrites(NetworkPlayer.prototype, World, lateRule(setting === LATE_LIVE ? ms => lateAfter(ms * LIVE_LOAD) : Number(setting), Number(process.env.SIM_SEED ?? 0)), lateWriter(process.env));
    console.log(`SIM_LATE_CLICKS ${setting}`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_LATE_ENV]) await install(process.cwd(), process.env[ENGINE_LATE_ENV]!);

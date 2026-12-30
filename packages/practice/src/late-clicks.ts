// Practice-only: some of the clicks reach the server one tick late, as on the live server. A lockstep engine waits for each
// bot, so each click lands on time there, and a loop that loses a whole cycle for one late click looks perfect.
// stack.ts preloads this module into a local practice engine when SIM_LATE_CLICKS=1.
//
// The unit is the tick: the live line carries the writes of one tick together. On a late tick the engine leaves the bytes of
// the player in the socket, and it reads them with those of the next tick, in their order. No pinned source changes: the
// module wraps decodeIn of the engine's NetworkPlayer. The world's own random stream does not move.
//
// A probe, a route or a bench takes it as a setting: --set SIM_LATE_CLICKS=1. A share such as 0.04 makes a stress test.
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

/** The share of SIM_LATE_CLICKS: 0 when it is off, the live one for 1. */
export function lateShare(value: string | undefined): number {
    if (!value) return 0;
    if (value === '1') return LIVE_LATE_SHARE;
    const share = Number(value);
    if (!(share >= 0 && share <= 0.5)) throw Error(`${LATE_ENV} takes 0, 1 or a share of up to 0.5`);
    return share;
}

/** Is this tick of this player late? A name counts by its order, because each bench run makes new names. */
export function lateRule(share: number, seed: number): (name: string, tick: number) => boolean {
    const order = new Map<string, number>();
    return (name, tick) => {
        const nth = order.get(name) ?? order.set(name, order.size).get(name)!;
        return shelfRandom(`late ${seed} ${nth} ${tick}`)() < share;
    };
}

interface LatePlayer { username: string; userPath: number[]; opcalled: boolean; lastConnected: number; client: { available: number }; decodeIn(): boolean }

export function holdLateWrites(
    proto: { decodeIn(): boolean }, world: { currentTick: number; simAnchorTick: number }, late: (name: string, tick: number) => boolean, write: (line: string) => void,
): void {
    const decodeIn = proto.decodeIn;
    proto.decodeIn = function (this: LatePlayer) {
        const bytes = this.client.available;
        // One byte is the answer of an idle bot (NO_TIMEOUT).
        if (bytes <= 1 || !late(this.username, world.currentTick - world.simAnchorTick)) return decodeIn.call(this);
        write(JSON.stringify({ t: world.currentTick, player: this.username, bytes }));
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

async function install(engineRoot: string, share: number) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as { currentTick: number; simAnchorTick: number };
    const { NetworkPlayer } = await load('src/engine/entity/NetworkPlayer.ts') as { NetworkPlayer?: { prototype: { decodeIn(): boolean } } };
    if (typeof NetworkPlayer?.prototype.decodeIn !== 'function' || typeof World.simAnchorTick !== 'number') throw Error('the engine has no decodeIn to wrap');
    holdLateWrites(NetworkPlayer.prototype, World, lateRule(share, Number(process.env.SIM_SEED ?? 0)), lateWriter(process.env));
    console.log(`SIM_LATE_CLICKS ${share}`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_LATE_ENV]) await install(process.cwd(), Number(process.env[ENGINE_LATE_ENV]));

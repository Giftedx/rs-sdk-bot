// Practice-only: other players use the doors and gates, as on the live server. A fresh engine always starts with the doors
// of the map files, and only the account changes them, so a rehearsal cannot show a walk that expects a closed door and
// finds it open, or a door that closes in front of the account. stack.ts preloads this module when SIM_LIVE_DOORS=1.
// It changes no pinned source: a player without a client clicks the door, and the server runs its own door script.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_LIVE_DOORS=1".
//
// Idea: rs-stun-toolkit simdoors.ts (MIT). No code is copied.
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { shelfRandom } from './live-shelves';
import { countEvent } from './world-events';

export const DOORS_ENV = 'SIM_LIVE_DOORS';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LIVE_DOORS and may import this module. */
export const ENGINE_DOORS_ENV = 'SIM_ENGINE_LIVE_DOORS';

export const DOORS_FILE = join(import.meta.dir, 'live-doors.json');
/** tools/live-doors.ts writes it: the share of looks that found the closed door of a place (`x z level`) open, and the share of the other places. */
export interface LiveDoors { rest: number; places: Record<string, number> }

/** `first`: the chance that a closed door stands open when the account comes into view. `shut`: the chance for each tick in view that a player closes an open one. */
export interface DoorOdds { first(key: string): number; shut: number }

/**
 * SIM_LIVE_DOORS: off for 0. 1 gives the live odds. Live, an open door in view closes once in 509 ticks, no more than the
 * timer of the server gives, so here too only the timer closes it. `hard` closes doors in view, for a search of weak walks.
 */
export function doorOdds(value: string | undefined): DoorOdds | undefined {
    if (!value || value === '0') return undefined;
    if (value === 'hard') return { first: () => 0.5, shut: 0.02 };
    if (value !== '1') throw Error(`${DOORS_ENV} takes 0, 1 or hard`);
    const live = JSON.parse(readFileSync(DOORS_FILE, 'utf8')) as LiveDoors;
    return { first: key => live.places[key] ?? live.rest, shut: 0 };
}

/** The scripts that only swap the open and the closed form of a door for some time. A door with a rule of a quest is not here. */
export const DOOR_SCRIPT = /^\[oploc1,_(?:reverse_)?door_(?:(?:left|right)_)?(?:closed|opened)\]$|^\[oploc1,_gate_(?:main|outer)_(?:closed|open)\]$|^\[oploc1,loc_152[89]\]$/;
export const isOpenForm = (script: string) => /_open(?:ed)?\]$|loc_1529\]$/.test(script);

/** The tiles around the account whose doors other players use. */
const VIEW = 15;
/** Out of view for this long, the place is new again. The server puts a door back after 500 ticks. */
export const NEW_AFTER = 1_000;

export interface DoorAt { key: string; x: number; z: number; open: boolean }

/**
 * Which doors in view does another player click on this tick? The answer of a door that comes into view does not depend on
 * the path of the account, only on the seed, the door and the number of the visit.
 */
export function doorClicks(odds: DoorOdds, seed: string): (doors: Iterable<DoorAt>, tick: number) => DoorAt[] {
    const visits = new Map<string, { last: number; nth: number; random: () => number }>();
    return (doors, tick) => {
        const out: DoorAt[] = [];
        for (const door of doors) {
            const seen = visits.get(door.key), fresh = !seen || tick - seen.last > NEW_AFTER;
            const visit = fresh ? { last: tick, nth: (seen?.nth ?? 0) + 1, random: shelfRandom(`door ${seed} ${door.key} ${(seen?.nth ?? 0) + 1}`) } : seen;
            if (fresh) visits.set(door.key, visit);
            visit.last = tick;
            if (visit.random() < (door.open ? (fresh ? 0 : odds.shut) : fresh ? odds.first(door.key) : 0)) out.push(door);
        }
        return out;
    };
}

/** The server puts a door back 500 ticks after the click. The account comes into view at any time of these. */
const HELD = 500;

/** The clicks stand beside the tick record of the case, else in the engine log. */
function doorWriter(env: Readonly<Record<string, string | undefined>>): (line: string) => void {
    const beside = env.SIM_TRACE_FILE ?? env.SIM_ACTION_FILE;
    if (!beside) return line => console.log(`SIM_DOOR ${line}`);
    const file = join(dirname(beside), 'doors.ndjson');
    return line => appendFileSync(file, line + '\n');
}

interface EngineLoc { x: number; z: number; level: number; type: number; isActive: boolean; lifecycleTick: number; setLifeCycle(ticks: number): void }
interface EngineWorld {
    currentTick: number;
    playerLoop: { all(): Iterable<{ x: number; z: number; level: number }> };
    gameMap: { getZone(x: number, z: number, level: number): { getAllLocsSafe(): Iterable<EngineLoc>; getAllLocsUnsafe(): Iterable<EngineLoc> } };
    processCleanup(): void;
}

async function install(engineRoot: string, odds: DoorOdds) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as EngineWorld;
    const LocType = (await load('src/cache/config/LocType.ts')).default as { get(id: number): { category: number } };
    const Scripts = (await load('src/engine/script/ScriptProvider.ts')).default as { getByTrigger(trigger: number, type: number, category: number): { name: string } | undefined };
    const Runner = (await load('src/engine/script/ScriptRunner.ts')).default as { init(script: unknown, self: unknown, target: unknown): unknown; execute(state: unknown): number };
    const OPLOC1 = ((await load('src/engine/script/ServerTriggerType.ts')).default as Record<string, number>).OPLOC1;
    const Player = (await load('src/engine/entity/Player.ts')).default as new (name: string, name37: bigint, hash64: bigint) => object;
    const { toBase37 } = await load('src/util/JString.ts') as { toBase37(name: string): bigint };
    if (OPLOC1 === undefined) throw Error('the engine has no OPLOC1 trigger');

    const scripts = new Map<number, { name: string } | null>();
    const scriptOf = (type: number) => {
        let s = scripts.get(type);
        if (s === undefined) {
            const found = Scripts.getByTrigger(OPLOC1, type, LocType.get(type).category);
            scripts.set(type, s = found && DOOR_SCRIPT.test(found.name) ? found : null);
        }
        return s;
    };
    const visitor = Object.assign(new Player('door ghost', toBase37('door ghost'), toBase37('door ghost')), { x: 0, z: 0, level: 0 });
    const seed = process.env.SIM_SEED ?? '0', clicks = doorClicks(odds, seed), rest = shelfRandom(`door time ${seed}`), write = doorWriter(process.env), cleanup = World.processCleanup;
    World.processCleanup = function (this: EngineWorld) {
        cleanup.call(World);
        const doors = new Map<string, DoorAt & { loc: EngineLoc }>();
        for (const p of World.playerLoop.all()) {
            for (let x = p.x - VIEW; x <= p.x + VIEW + 7; x += 8) for (let z = p.z - VIEW; z <= p.z + VIEW + 7; z += 8) {
                for (const loc of World.gameMap.getZone(x, z, p.level).getAllLocsSafe()) {
                    const script = scriptOf(loc.type);
                    if (!script || Math.max(Math.abs(loc.x - p.x), Math.abs(loc.z - p.z)) > VIEW) continue;
                    const key = `${loc.x} ${loc.z} ${loc.level}`;
                    doors.set(key, { key, x: loc.x, z: loc.z, open: isOpenForm(script.name), loc });
                }
            }
        }
        for (const door of clicks(doors.values(), World.currentTick) as (DoorAt & { loc: EngineLoc })[]) {
            // A click on one leaf of a pair moves the other leaf too.
            if (!door.loc.isActive) continue;
            Runner.execute(Runner.init(scriptOf(door.loc.type), visitor, door.loc));
            const left = 1 + Math.floor(rest() * HELD);
            if (!door.open) for (const x of [door.x - 8, door.x, door.x + 8]) for (const z of [door.z - 8, door.z, door.z + 8]) {
                for (const loc of World.gameMap.getZone(x, z, door.loc.level).getAllLocsUnsafe()) {
                    if (loc.lifecycleTick === HELD && Math.max(Math.abs(loc.x - door.x), Math.abs(loc.z - door.z)) <= 3) loc.setLifeCycle(left);
                }
            }
            write(JSON.stringify({ t: World.currentTick, door: door.key, ...(door.open ? { to: 'shut' } : { to: 'open', left }) }));
            countEvent('doors');
        }
    };
    console.log(`${DOORS_ENV} ${process.env[ENGINE_DOORS_ENV]}`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_DOORS_ENV]) await install(process.cwd(), doorOdds(process.env[ENGINE_DOORS_ENV])!);

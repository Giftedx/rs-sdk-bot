// Practice-only: other players fight the monsters and use the obstacles, as on the live server. A practice world has one
// player, so each monster there is free and no pipe is ever in use.
// stack.ts preloads this module into a local practice engine when SIM_LIVE_CROWD=1.
//
// live-crowd.json holds, for each monster and map square, the share of them that other players fight while an account of
// ours stands near, and the ticks that one such fight takes. A taken monster faces a player that is not there, refuses an
// attack ("Someone else is fighting that.") and dies at the end of its fight as often as a live one. It then respawns at its
// own rate.
// For each obstacle that one player at a time can use, the file holds the ticks between two other players.
// tools/live-crowd.ts fits the file to the live tick records. No pinned source changes: the module wraps one World method.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_LIVE_CROWD=1".
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { nextBuyer, shelfRandom } from './live-shelves';

export const CROWD_ENV = 'SIM_LIVE_CROWD';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LIVE_CROWD and may import this module. */
export const ENGINE_CROWD_ENV = 'SIM_ENGINE_LIVE_CROWD';
export const CROWD_FILE = resolve(import.meta.dir, 'live-crowd.json');

/** `share`: of the monsters in view, the part that other players fight. `hold`: mean ticks of one such fight. `dies`: the part of the fights that kill it. */
export interface CrowdFight { readonly share: number; readonly hold: number; readonly dies: number }
export interface Crowd {
    /** For each monster id and map square, as `49 44_153`. */
    readonly npcs: Readonly<Record<string, CrowdFight>>;
    /** For each shared varp of an obstacle: the mean ticks from the end of its lock to the next other player. */
    readonly locks: Readonly<Record<string, number>>;
}

/** An obstacle that one player at a time can use. The server holds it for `lock` ticks in the shared varp. */
export const LOCKS: Readonly<Record<string, { readonly x: number; readonly z: number; readonly depth: number; readonly lock: number }>> = {
    gnome_obstacle_pipe_used: { x: 2484, z: 3431, depth: 6, lock: 12 },
    gnome_obstacle_pipe_used2: { x: 2487, z: 3431, depth: 6, lock: 12 },
};

export const crowdKey = (id: number, x: number, z: number): string => `${id} ${x >> 6}_${z >> 6}`;

export function crowdOn(value: string | undefined): boolean {
    if (value && value !== '1') throw Error(`${CROWD_ENV} takes only 1`);
    return value === '1';
}

/** The chance for each tick that another player takes a free monster, so that `share` of them are taken over time. */
export const takeChance = ({ share, hold }: Pick<CrowdFight, 'share' | 'hold'>): number => Math.min(1, share / (1 - Math.min(0.95, share)) / hold);

/** The distance at which an account of ours sees a monster. No fight of another player starts farther away. */
const NEAR = 20;
/** The server keeps a monster for its fighter for this many ticks after the last hit. */
const COMBAT_TICKS = 8;

export interface CrowdNpc { readonly type: number; readonly startX: number; readonly startZ: number; readonly x: number; readonly z: number; readonly level: number; readonly isActive: boolean }
export interface CrowdPlayer { readonly x: number; readonly z: number; readonly level: number }
/** What the crowd does to the world. `busy`: an account of ours fights the monster. */
export interface CrowdWorld<N extends CrowdNpc> {
    busy(npc: N): boolean;
    hold(npc: N): void;
    free(npc: N): void;
    kill(npc: N): void;
    lock(name: string, tick: number): void;
}

/** One call for each world tick, with every monster of the world on the first call. */
export function crowdTicks<N extends CrowdNpc>(crowd: Crowd, npcs: Iterable<N>, world: CrowdWorld<N>, random: () => number) {
    const spots = new Map<string, { x: number; z: number; list: { npc: N; fight: CrowdFight; until: number }[]; seen: number }>();
    for (const npc of npcs) {
        const fight = crowd.npcs[crowdKey(npc.type, npc.startX, npc.startZ)];
        if (!fight) continue;
        const key = `${npc.startX >> 6}_${npc.startZ >> 6}`;
        const spot = spots.get(key) ?? spots.set(key, { x: npc.startX >> 6, z: npc.startZ >> 6, list: [], seen: -Infinity }).get(key)!;
        spot.list.push({ npc, fight, until: 0 });
    }
    const locks = Object.entries(crowd.locks).filter(([name]) => LOCKS[name]).map(([name, every]) => ({ name, every, at: LOCKS[name]!, next: -1 }));
    const near = (p: CrowdPlayer, x: number, z: number) => Math.max(Math.abs(p.x - x), Math.abs(p.z - z)) <= NEAR;
    return (players: readonly CrowdPlayer[], tick: number): void => {
        for (const spot of spots.values()) {
            const here = players.filter(p => p.x >= spot.x * 64 - NEAR && p.x < spot.x * 64 + 64 + NEAR && p.z >= spot.z * 64 - NEAR && p.z < spot.z * 64 + 64 + NEAR);
            if (!here.length) continue;
            // The crowd is there already when an account arrives.
            const arrival = tick - spot.seen > 100;
            spot.seen = tick;
            for (const row of spot.list) {
                const { npc, fight } = row;
                if (!npc.isActive) { row.until = 0; continue; }
                if (row.until) {
                    if (world.busy(npc)) row.until = 0;
                    else if (tick < row.until) world.hold(npc);
                    else {
                        row.until = 0;
                        if (random() < fight.dies) world.kill(npc); else world.free(npc);
                    }
                } else if (here.some(p => p.level === npc.level && near(p, npc.x, npc.z)) && !world.busy(npc)
                    && random() < (arrival ? fight.share : takeChance(fight))) {
                    row.until = tick + nextBuyer(fight.hold, random);
                    world.hold(npc);
                }
            }
        }
        for (const l of locks) {
            if (!players.some(p => p.level === 0 && near(p, l.at.x, l.at.z))) { l.next = -1; continue; }
            if (l.next < 0) l.next = tick + nextBuyer(l.every, random);
            if (tick < l.next) continue;
            world.lock(l.name, tick + l.at.lock);
            l.next = tick + l.at.lock + nextBuyer(l.every, random);
        }
    };
}

interface EngineNpc extends CrowdNpc { nid: number; target: unknown; faceEntity: number; masks: number; entitymask: number; vars: Int32Array; setFaceEntity(): void }
interface EngineWorld {
    currentTick: number;
    vars: Int32Array;
    npcs: { get(nid: number): EngineNpc | undefined; forEachActive(use: (npc: EngineNpc) => void): void };
    playerLoop: { all(): Iterable<CrowdPlayer> };
    demoteNpcFast(npc: EngineNpc): void;
    markNpcInfoDirty(npc: EngineNpc): void;
    markNpcCleanup(npc: EngineNpc, level: number): void;
    removeNpc(npc: EngineNpc, ticks: number): void;
    processCleanup?: () => void;
}
/** The face target and the uid of a player that is not there. No practice world fills its last slot. */
const NOBODY_FACE = 32768 + 2046, NOBODY_UID = 0x7ffffff0;

async function install(engineRoot: string) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as EngineWorld;
    type Named = { getId(name: string): number };
    const NpcType = (await load('src/cache/config/NpcType.ts')).default as { get(id: number): { respawnrate: number } };
    const VarNpc = (await load('src/cache/config/VarNpcType.ts')).default as Named, VarShared = (await load('src/cache/config/VarSharedType.ts')).default as Named;
    const id = (type: Named, name: string) => {
        const found = type.getId(name);
        if (!(found >= 0)) throw Error(`the engine has no ${name}`);
        return found;
    };
    const crowd = JSON.parse(readFileSync(CROWD_FILE, 'utf8')) as Crowd;
    const cleanup = World.processCleanup;
    if (!cleanup) throw Error('the engine has no processCleanup to wrap');
    const random = shelfRandom(`crowd ${process.env.SIM_SEED ?? 0} ${basename(process.env.SIM_TRACE_FILE ?? '')}`);
    const count = { taken: 0, killed: 0, locked: 0 };
    let first: EngineNpc | undefined, step: ReturnType<typeof crowdTicks<EngineNpc>> | undefined;
    const start = () => {
        const lastCombat = id(VarNpc, 'npc_lastcombat'), fighter = id(VarNpc, 'npc_aggressive_player');
        const free = (npc: EngineNpc) => { delete (npc as Partial<EngineNpc>).setFaceEntity; };
        const turn = (npc: EngineNpc, face: number) => {
            npc.faceEntity = face;
            npc.masks |= npc.entitymask;
            World.markNpcInfoDirty(npc);
            World.markNpcCleanup(npc, 2);
        };
        const all: EngineNpc[] = [];
        World.npcs.forEachActive(npc => { all.push(npc); });
        first = all[0];
        step = crowdTicks(crowd, all, {
            busy(npc) {
                const ours = npc.target !== null || (npc.vars[fighter] !== NOBODY_UID && npc.vars[lastCombat]! + COMBAT_TICKS > World.currentTick);
                if (ours) free(npc);
                return ours;
            },
            hold(npc) {
                World.demoteNpcFast(npc);
                npc.vars[lastCombat] = World.currentTick;
                npc.vars[fighter] = NOBODY_UID;
                if (npc.faceEntity === NOBODY_FACE) return;
                count.taken++;
                turn(npc, NOBODY_FACE);
                // The engine turns a monster with no target away at its next turn.
                npc.setFaceEntity = () => {};
            },
            free(npc) {
                free(npc);
                turn(npc, -1);
            },
            kill(npc) {
                count.killed++;
                free(npc);
                npc.faceEntity = -1;
                World.removeNpc(npc, NpcType.get(npc.type).respawnrate);
            },
            lock(name, tick) {
                count.locked++;
                World.vars[id(VarShared, name)] = tick;
            },
        }, random);
    };
    // After the cleanup, which clears the marks of the tick: the next update then shows the turned face.
    World.processCleanup = function (this: EngineWorld) {
        cleanup.call(World);
        const players = [...World.playerLoop.all()];
        if (!players.length) return;
        // A content reload makes new monsters.
        if (!step || !first || World.npcs.get(first.nid) !== first) start();
        step!(players, World.currentTick);
        if (World.currentTick % 5_000 === 0) console.log(`SIM_LIVE_CROWD ${JSON.stringify({ tick: World.currentTick, ...count })}`);
    };
    console.log(`SIM_LIVE_CROWD ${Object.keys(crowd.npcs).length} monster places, ${Object.keys(crowd.locks).length} obstacles`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_CROWD_ENV]) await install(process.cwd());

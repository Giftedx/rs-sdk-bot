// Practice-only: other players fight the monsters and use the obstacles, as on the live server. A practice world has one
// player, so each monster there is free and no pipe is ever in use.
// stack.ts preloads this module into a local practice engine when SIM_LIVE_CROWD=1.
//
// live-crowd.json holds, for each monster and map square, the share of them that other players fight while an account of
// ours stands near, and the ticks that one such fight takes. A taken monster faces a player that is not there, refuses an
// attack ("Someone else is fighting that.") and dies at the end of its fight as often as a live one. It then respawns at its
// own rate.
// For each obstacle that one player at a time can use, the file holds the ticks between two other players.
// tools/live-crowd.ts fits the file to the live tick records. No pinned source changes: the module wraps World methods.
//
// live-tapes.ts plays recorded players back where the live records show the place. Those players are in view of the account,
// and they take the monsters and pipes that they took on the live server. live-crowd.json serves the other places. It also
// holds, for each rock, tree and stall, how often other players empty it and how long it stays empty. The game also brings rocks, trees, stalls, monsters and items back sooner when more players are online:
// the practice world counts ONLINE players.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_LIVE_CROWD=1".
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { nextBuyer, shelfRandom } from './live-shelves';
import { attackTicks } from './live-attack';
import { readTapes, tapeTicks, type Tape, type TapeWorld } from './live-tapes';
import { countEvent } from './world-events';

export const CROWD_ENV = 'SIM_LIVE_CROWD';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LIVE_CROWD and may import this module. */
export const ENGINE_CROWD_ENV = 'SIM_ENGINE_LIVE_CROWD';
/** `<npc id> <square>=<share>,...`: the share of a feed watch in place of the one in the file. The recorded players of that square then stay away. */
export const SHARES_ENV = 'SIM_CROWD_SHARES';
export const CROWD_FILE = resolve(import.meta.dir, 'live-crowd.json');

/** `share`: of the monsters in view, the part that other players fight. `hold`: mean ticks of one such fight. `dies`: the part of the fights that kill it. */
export interface CrowdFight { readonly share: number; readonly hold: number; readonly dies: number }
export interface Crowd {
    /** For each monster id and map square, as `49 44_153`. */
    readonly npcs: Readonly<Record<string, CrowdFight>>;
    /** For each shared varp of an obstacle: the mean ticks from the end of its lock to the next other player. */
    readonly locks: Readonly<Record<string, number>>;
    /** For each rock, tree and stall, by `x z level`: the full loc, the empty loc, how often another player empties it in 100,000 full ticks, and the ticks until it is full again. */
    readonly stock: Readonly<Record<string, CrowdStock>>;
}
export type CrowdStock = readonly [full: number, empty: number, takes: number, hold: number];

/** The magic trees with a bank near them. No live record shows them for long enough to fit them, so the rows are an estimate:
 *  the players in the world feed beside each tree, 260 ticks for one player to fell it (34 live visits to Seers fit it), and its respawn of 400 ticks at ONLINE players. */
export const MAGIC_STOCK: Crowd['stock'] = Object.fromEntries(([['2690 3427 0', 6], ['2691 3424 0', 6], ['2696 3423 0', 6], ['2490 3414 0', 2], ['2432 3410 0', 4], ['2371 3426 0', 1]] as const)
    .map(([key, players]) => [key, [1306, 1342, Math.round(players * 100_000 / 260), 284]]));

/** The players online on the live server. `/playercount` of that server names them. */
export const ONLINE = 1163;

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

/** The crowd with the shares of SIM_CROWD_SHARES, and the squares that they name. */
export function withShares(crowd: Crowd, value: string | undefined): { crowd: Crowd; squares: ReadonlySet<string> } {
    const npcs = { ...crowd.npcs }, squares = new Set<string>();
    for (const row of value ? value.split(',') : []) {
        const m = /^(\d+ (\d+_\d+))=(0(?:\.\d+)?)$/.exec(row), fight = m && npcs[m[1]!];
        if (!m || !fight) throw Error(`${SHARES_ENV} takes <npc id> <square>=<share below 1> of a place in live-crowd.json, not ${row}`);
        npcs[m[1]!] = { ...fight, share: Number(m[3]) };
        squares.add(m[2]!);
    }
    return { crowd: { ...crowd, npcs }, squares };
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
            if (!here.length) {
                for (const row of spot.list) if (row.until) { row.until = 0; if (row.npc.isActive && !world.busy(row.npc)) world.free(row.npc); }
                continue;
            }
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

/** One call for each world tick, with every account: each rock, tree and stall near one is emptied as often as on the live server. */
export function stockTicks(stock: Crowd['stock'], empty: (x: number, z: number, level: number, full: number, empty: number, ticks: number) => void, random: () => number) {
    const squares = new Map<string, { x: number; z: number; level: number; of: CrowdStock; seen: number }[]>();
    for (const [key, of] of Object.entries(stock)) {
        const [x, z, level] = key.split(' ').map(Number) as [number, number, number], square = `${x >> 5}_${z >> 5}`;
        (squares.get(square) ?? squares.set(square, []).get(square)!).push({ x, z, level, of, seen: -Infinity });
    }
    return (players: readonly CrowdPlayer[], tick: number): void => {
        for (const p of players) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            for (const row of squares.get(`${(p.x >> 5) + dx}_${(p.z >> 5) + dz}`) ?? []) {
                if (row.seen === tick || row.level !== p.level || Math.max(Math.abs(p.x - row.x), Math.abs(p.z - row.z)) > NEAR) continue;
                const [full, none, takes, hold] = row.of, chance = takes / 100_000;
                // Other players also emptied them while no account was near, and a short absence is enough for that.
                const away = tick - row.seen;
                if (away > 1) { if (random() < chance * hold / (1 + chance * hold) * (1 - Math.exp(-away * (chance + 1 / hold)))) empty(row.x, row.z, row.level, full, none, 1 + Math.floor(random() * hold)); }
                else if (random() < chance) empty(row.x, row.z, row.level, full, none, hold);
                row.seen = tick;
            }
        }
    };
}

interface EngineNpc extends CrowdNpc { nid: number; target: unknown; faceEntity: number; masks: number; entitymask: number; vars: Int32Array; setFaceEntity(): void }
interface EngineLoc { x: number; z: number; level: number; type: number; shape: number; angle: number }
interface EnginePlayer extends CrowdPlayer {
    x: number; z: number; level: number; slot: number; tele: boolean; walkDir: number; runDir: number; combatLevel: number; isActive: boolean;
    username: string; playtime: number; levels: ArrayLike<number>; vars: Int32Array; hash64: bigint;
    heroPoints: { addHero(hash64: bigint, points: number): void };
    preventLogoutMessage: string | null; preventLogoutUntil: number;
    enqueueScript(script: unknown, type: number, delay: number, args: number[]): void;
    faceEntity: number; masks: number; entitymask: number;
    getInventory(inv: number): { items: ({ id: number } | null)[]; set(slot: number, item: { id: number; count: number }): void } | null;
    buildAppearance(inv: number): void; resetEntity(respawn: boolean): void; unlink(): void;
}
interface EngineWorld {
    currentTick: number;
    vars: Int32Array;
    players: unknown[];
    npcs: { get(nid: number): EngineNpc | undefined; forEachActive(use: (npc: EngineNpc) => void): void };
    playerLoop: { all(): Iterable<CrowdPlayer>; add(key: bigint, player: EnginePlayer): void };
    demoteNpcFast(npc: EngineNpc): void;
    markNpcInfoDirty(npc: EngineNpc): void;
    markNpcCleanup(npc: EngineNpc, level: number): void;
    removeNpc(npc: EngineNpc, ticks: number): void;
    getLoc(x: number, z: number, level: number, type: number): EngineLoc | null;
    changeLoc(loc: EngineLoc, type: number, shape: number, angle: number, ticks: number): void;
    getTotalPlayers(): number;
    getPlayerByUsername(name: string): EnginePlayer | undefined;
    getPlayerByHash64(hash64: bigint): EnginePlayer | undefined;
    processInfo?: () => void;
    processCleanup?: () => void;
}
/** The face target and the uid of a player that is not there. No practice world fills its last slots. */
const LAST_SLOT = 2046, FACE = 32768, NOBODY_FACE = FACE + LAST_SLOT, NOBODY_UID = 0x7ffffff0;
/** A recorded fight starts near the tile of its monster. In practice the monster of that id stands elsewhere in the room. */
const FIGHT_REACH = 10;
const HITPOINTS = 3, WEAPON_SLOT = 3;
/** The varp of each protect prayer, and the style that it covers (player_combat_stat.rs2 check_protect_prayer). */
const COVERS = [['prayer14', 0], ['prayer13', 1], ['prayer12', 2]] as const;

async function install(engineRoot: string) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as EngineWorld;
    type Named = { getId(name: string): number };
    const NpcType = (await load('src/cache/config/NpcType.ts')).default as { get(id: number): { respawnrate: number } };
    const VarNpc = (await load('src/cache/config/VarNpcType.ts')).default as Named, VarShared = (await load('src/cache/config/VarSharedType.ts')).default as Named;
    const Player = (await load('src/engine/entity/Player.ts')).default as new (name: string, name37: bigint, hash64: bigint) => EnginePlayer;
    const InvType = (await load('src/cache/config/InvType.ts')).default as { WORN: number };
    const { CoordGrid } = await load('src/engine/CoordGrid.ts') as { CoordGrid: { face(x: number, z: number, toX: number, toZ: number): number } };
    const rsbuf = await load('src/network/rsbuf/index.ts') as { addPlayer(slot: number): void; removePlayer(slot: number): void };
    const { toBase37 } = await load('src/util/JString.ts') as { toBase37(name: string): bigint };
    const VarPlayer = (await load('src/cache/config/VarPlayerType.ts')).default as Named;
    const scripts = (await load('src/engine/script/ScriptProvider.ts')).default as { getByName(name: string): unknown };
    const { PlayerQueueType } = await load('src/engine/entity/PlayerQueueRequest.ts') as { PlayerQueueType: { STRONG: number } };
    const id = (type: Named, name: string) => {
        const found = type.getId(name);
        if (!(found >= 0)) throw Error(`the engine has no ${name}`);
        return found;
    };
    const { crowd, squares } = withShares(JSON.parse(readFileSync(CROWD_FILE, 'utf8')) as Crowd, process.env[SHARES_ENV]);
    const tapes: Tape[] = readTapes().filter(t => !squares.has(`${t.x >> 6}_${t.z >> 6}`));
    const cleanup = World.processCleanup, info = World.processInfo, total = World.getTotalPlayers;
    if (!cleanup || !info || !total) throw Error('the engine has no processCleanup, processInfo or getTotalPlayers to wrap');
    World.getTotalPlayers = () => total.call(World) && ONLINE;
    // A login is refused above this count, and the default is 1,000.
    const { node } = (await load('src/util/Environment.ts')).default as { node: { maxConnected: number } };
    node.maxConnected = Math.max(node.maxConnected, 2 * ONLINE);
    const random = shelfRandom(`crowd ${process.env.SIM_SEED ?? 0} ${basename(process.env.SIM_TRACE_FILE ?? '')}`);
    const count = { shown: 0, taken: 0, killed: 0, locked: 0, emptied: 0 };
    const people = new Map<number, EnginePlayer>();
    // The death script asks for the player with the most damage: a kill by a player drops the goods for that player, and
    // the account returns with 1 hitpoint. An attacker stays known after it left the view.
    const attackers = new Map<bigint, EnginePlayer>(), byHash = World.getPlayerByHash64;
    World.getPlayerByHash64 = hash => byHash.call(World, hash) ?? attackers.get(hash);
    const queue = (name: string, to: EnginePlayer, arg: number) => {
        const script = scripts.getByName(`[queue,${name}]`);
        if (!script) throw Error(`the engine has no queue script ${name}`);
        to.enqueueScript(script, PlayerQueueType.STRONG, 0, [arg]);
    };
    let first: EngineNpc | undefined, step: ((players: readonly CrowdPlayer[], tick: number) => void) | undefined;
    const start = () => {
        const lastCombat = id(VarNpc, 'npc_lastcombat'), fighter = id(VarNpc, 'npc_aggressive_player');
        const turn = (npc: EngineNpc, face: number) => {
            npc.faceEntity = face;
            npc.masks |= npc.entitymask;
            World.markNpcInfoDirty(npc);
            World.markNpcCleanup(npc, 2);
        };
        const free = (npc: EngineNpc) => { delete (npc as Partial<EngineNpc>).setFaceEntity; };
        const busy = (npc: EngineNpc) => {
            const ours = npc.target !== null || (npc.vars[fighter] !== NOBODY_UID && npc.vars[lastCombat]! + COMBAT_TICKS > World.currentTick);
            if (ours) free(npc);
            return ours;
        };
        const hold = (npc: EngineNpc, face = NOBODY_FACE) => {
            World.demoteNpcFast(npc);
            npc.vars[lastCombat] = World.currentTick;
            npc.vars[fighter] = NOBODY_UID;
            if (npc.faceEntity === face) return;
            count.taken++;
            countEvent('crowd');
            turn(npc, face);
            // The engine turns a monster with no target away at its next turn.
            npc.setFaceEntity = () => {};
        };
        const world: CrowdWorld<EngineNpc> = {
            busy, hold,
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
                countEvent('crowd');
                World.vars[id(VarShared, name)] = tick;
            },
        };
        const all: EngineNpc[] = [];
        World.npcs.forEachActive(npc => { all.push(npc); });
        first = all[0];
        const byType = new Map<number, EngineNpc[]>();
        for (const npc of all) (byType.get(npc.type) ?? byType.set(npc.type, []).get(npc.type)!).push(npc);
        const fights = new Map<EngineNpc, { until: number; dies: boolean; face: number }>();
        const inPipe = (x: number, z: number, level: number) => level === 0 ? Object.keys(LOCKS).find(n => LOCKS[n]!.x === x && z >= LOCKS[n]!.z && z <= LOCKS[n]!.z + LOCKS[n]!.depth) : undefined;
        const locked = new Map<string, number>();
        const enter = (x: number, z: number, level: number) => {
            const name = inPipe(x, z, level);
            if (!name || (locked.get(name) ?? -1) > World.currentTick) return;
            locked.set(name, World.currentTick + LOCKS[name]!.lock);
            world.lock(name, World.currentTick + LOCKS[name]!.lock);
        };
        const freeSlots: number[] = [];
        let nextSlot = LAST_SLOT - 1;
        const stageOf: TapeWorld = {
            show(person, combat, x, z, level) {
                const slot = freeSlots.pop() ?? nextSlot--;
                if (World.players[slot]) return;
                const name = `ghost ${person % 100_000}`, player = new Player(name, toBase37(name), toBase37(name));
                Object.assign(player, { x, z, level, slot, tele: true, isActive: true, combatLevel: combat });
                player.buildAppearance(InvType.WORN);
                rsbuf.addPlayer(slot);
                people.set(person, player);
                count.shown++;
                countEvent('crowd');
                enter(x, z, level);
            },
            move(person, x, z) {
                const p = people.get(person);
                if (!p) return;
                const dx = x - p.x, dz = z - p.z, sx = p.x + Math.sign(dx), sz = p.z + Math.sign(dz);
                if (Math.max(Math.abs(dx), Math.abs(dz)) > 2) p.tele = true;
                else {
                    p.walkDir = CoordGrid.face(p.x, p.z, sx, sz);
                    if (sx !== x || sz !== z) p.runDir = CoordGrid.face(sx, sz, x, z);
                }
                p.x = x;
                p.z = z;
                enter(x, z, p.level);
            },
            hide(person) {
                const p = people.get(person);
                if (!p) return;
                people.delete(person);
                rsbuf.removePlayer(p.slot);
                freeSlots.unshift(p.slot);
            },
            fight(person, type, x, z, level, ticks, dies) {
                const away = (n: EngineNpc) => Math.max(Math.abs(n.x - x), Math.abs(n.z - z));
                const npc = (byType.get(type) ?? []).filter(n => n.isActive && n.level === level && away(n) <= FIGHT_REACH && !fights.has(n) && !busy(n)).sort((a, b) => away(a) - away(b))[0];
                if (npc) fights.set(npc, { until: World.currentTick + ticks, dies, face: FACE + (people.get(person)?.slot ?? LAST_SLOT) });
            },
        };
        const play = tapeTicks(tapes, stageOf, random);
        const attack = attackTicks({
            ...stageOf,
            wield(person, weapon, account) {
                const p = people.get(person), of = World.getPlayerByUsername(account), worn = p?.getInventory(InvType.WORN);
                if (!p || !of || !worn) return;
                if (worn.items[WEAPON_SLOT]?.id !== weapon) {
                    worn.set(WEAPON_SLOT, { id: weapon, count: 1 });
                    p.buildAppearance(InvType.WORN);
                }
                if (p.faceEntity !== FACE + of.slot) {
                    p.faceEntity = FACE + of.slot;
                    p.masks |= p.entitymask;
                }
            },
            hit(account, damage, person) {
                const p = World.getPlayerByUsername(account), by = people.get(person);
                if (!p) return;
                if (by) { attackers.set(by.hash64, by); p.heroPoints.addHero(by.hash64, damage); }
                p.vars[id(VarPlayer, 'lastcombat_pvp')] = World.currentTick;
                p.preventLogoutMessage = "You can't log out until 10 seconds after the end of combat.";
                p.preventLogoutUntil = World.currentTick + 16;
                queue('damage_player', p, damage);
            },
            hold(account, ticks) {
                const p = World.getPlayerByUsername(account);
                if (p) queue('npc_freeze_player', p, ticks);
            },
        });
        const rest = crowdTicks(crowd, all, world, random);
        const stock = stockTicks({ ...MAGIC_STOCK, ...crowd.stock }, (x, z, level, from, to, ticks) => {
            const loc = World.getLoc(x, z, level, from);
            if (!loc) return;
            count.emptied++;
            World.changeLoc(loc, to, loc.shape, loc.angle, ticks);
        }, random);
        step = (players, tick) => {
            attack((players as readonly EnginePlayer[]).map(p => ({ username: p.username, playtime: p.playtime, x: p.x, z: p.z, level: p.level, hp: p.levels[HITPOINTS]!, cover: COVERS.find(([prayer]) => p.vars[id(VarPlayer, prayer)] === 1)?.[1] ?? null })));
            rest(play(players), tick);
            stock(players, tick);
            for (const [npc, f] of fights) {
                if (!npc.isActive || busy(npc)) fights.delete(npc);
                else if (tick < f.until) hold(npc, f.face);
                else {
                    fights.delete(npc);
                    if (f.dies) world.kill(npc); else world.free(npc);
                }
            }
        };
    };
    // The recorded players take no turn, no save and no login: the world knows them only while it tells the client who is near.
    World.processInfo = function (this: EngineWorld) {
        for (const p of people.values()) World.playerLoop.add(0n, p);
        try { info.call(World); } finally { for (const p of people.values()) p.unlink(); }
    };
    // After the cleanup, which clears the marks of the tick: the next update then shows the turned face.
    World.processCleanup = function (this: EngineWorld) {
        cleanup.call(World);
        for (const p of people.values()) p.resetEntity(false);
        const players = [...World.playerLoop.all()];
        if (!players.length) {
            // The engine writes no player update for an empty world: a recorded player that stays loses its looks.
            if (people.size) step?.([], World.currentTick);
            return;
        }
        // A content reload makes new monsters.
        if (!step || !first || World.npcs.get(first.nid) !== first) start();
        step!(players, World.currentTick);
        if (World.currentTick % 5_000 === 0) console.log(`SIM_LIVE_CROWD ${JSON.stringify({ tick: World.currentTick, ...count })}`);
    };
    console.log(`SIM_LIVE_CROWD ${Object.keys(crowd.npcs).length} monster places, ${Object.keys(crowd.locks).length} obstacles, ${Object.keys(crowd.stock).length} rocks, trees and stalls, ${tapes.length} tapes, ${ONLINE} players online`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_CROWD_ENV]) await install(process.cwd());

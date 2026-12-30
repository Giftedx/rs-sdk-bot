// Glarial's tomb holds three level 84 Moss giants (npc 1681, maps/m39_153.jm2). When their melee roll misses they roll
// again against magic defence, and no prayer stops that hit (roving_tomb.rs2 ai_opplayer2): 1 attack in 28 lands through
// Protect from Melee, for up to 14 against the 10 Hitpoints of a fresh account. So the walk passes them only while they
// cannot attack. Two server rules decide that (Npc.ts huntPlayers, npc_combat.rs2 npc_check_notcombat):
// - a giant notices a player within 2 tiles of its south-west tile, in line of sight;
// - nothing notices or attacks a player whom another monster attacked in the last 8 ticks. A blocked hit counts.
// planTombTick samples the next steps of the giants and gives the move of one tick: run on when the risk is small, else
// fetch a zombie or a skeleton, whose blocked hits give the 8 ticks.

import type { Session } from '../../../core/src/inprocess';
import { waitTicks } from '../../../core/src/ticks';

export type Tile = { x: number; z: number };
export type TombTerrain = {
    canStep(x: number, z: number, dx: number, dz: number, size: number): boolean;
    sees(from: Tile, to: Tile): boolean;
};
export type TombNpc = Tile & { index: number; id: number; targetsMe: boolean };
export type TombView = {
    me: Tile;
    npcs: readonly TombNpc[];
    /** Where each giant stood one tick earlier, by index. */
    before?: ReadonlyMap<number, Tile>;
    /** Ticks since the last attack of a monster that is not a giant. */
    sinceHit: number;
};
export type TombMove = { path: Tile[]; speed: 0 | 1 | 2; why: 'arrived' | 'run' | 'pass' | 'follow' | 'hold' | 'back' | 'refuge' | 'fetch' };

export const TOMB_GIANT = 1681;
export const TOMB_CHEST_STAND: Tile = { x: 2531, z: 9844 };
export const TOMB_COFFIN_STAND: Tile = { x: 2542, z: 9810 };
export const TOMB_LADDER_STAND: Tile = { x: 2555, z: 9844 };
const GIANT_SPAWNS: readonly Tile[] = [{ x: 2528, z: 9843 }, { x: 2541, z: 9845 }, { x: 2542, z: 9819 }];
const REFUGES: readonly Tile[] = [{ x: 2554, z: 9844 }, { x: 2545, z: 9832 }, TOMB_COFFIN_STAND, { x: 2535, z: 9845 }];
const WANDER = 3;
const NOTICE = 2;
const SHIELD_TICKS = 7;
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
const FETCH_TILES = 14;
const SAMPLES = 60;

const key = (t: Tile) => t.x * 16384 + t.z;
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;

export class TombMap {
    private readonly near = new Map<number, Tile[]>();
    private readonly fields = new Map<number, Map<number, number>>();
    readonly tiles: Tile[] = [];
    private readonly zone = new Set<number>();
    constructor(readonly terrain: TombTerrain, start: Tile = TOMB_LADDER_STAND) {
        const seen = new Set([key(start)]);
        const queue = [start];
        while (queue.length && queue.length < 5000) {
            const tile = queue.shift()!;
            this.tiles.push(tile);
            for (const n of this.around(tile)) if (!seen.has(key(n))) { seen.add(key(n)); queue.push(n); }
        }
        for (const tile of this.tiles) for (const s of GIANT_SPAWNS) for (let x = s.x - WANDER; x <= s.x + WANDER; x++) for (let z = s.z - WANDER; z <= s.z + WANDER; z++) {
            if (seen.has(key({ x, z })) && cheb(tile, { x, z }) <= NOTICE && terrain.sees(tile, { x, z })) this.zone.add(key(tile));
        }
    }
    around(tile: Tile): Tile[] {
        let r = this.near.get(key(tile));
        if (!r) {
            r = DIRS.filter(([dx, dz]) => this.terrain.canStep(tile.x, tile.z, dx, dz, 1)).map(([dx, dz]) => ({ x: tile.x + dx, z: tile.z + dz }));
            this.near.set(key(tile), r);
        }
        return r;
    }
    /** Steps from every tile to `to`. */
    distances(to: Tile): ReadonlyMap<number, number> {
        let f = this.fields.get(key(to));
        if (!f) {
            f = new Map([[key(to), 0]]);
            const queue = [to];
            for (let i = 0; i < queue.length; i++) {
                const d = f.get(key(queue[i]!))!;
                for (const n of this.around(queue[i]!)) if (!f.has(key(n))) { f.set(key(n), d + 1); queue.push(n); }
            }
            this.fields.set(key(to), f);
        }
        return f;
    }
    path(from: Tile, to: Tile): Tile[] {
        const f = this.distances(to);
        const out: Tile[] = [];
        let at = from;
        for (let d = f.get(key(from)) ?? 0; d > 0; d--) {
            const next = this.around(at).find(n => f.get(key(n)) === d - 1);
            if (!next) return out;
            out.push(at = next);
        }
        return out;
    }
    /** Whether a giant can notice a player here from a tile of its walk. */
    watched(tile: Tile): boolean { return this.zone.has(key(tile)); }
}

function besides(t: TombTerrain, sw: Tile, size: number, p: Tile): boolean {
    const inX = p.x >= sw.x && p.x < sw.x + size, inZ = p.z >= sw.z && p.z < sw.z + size;
    if (inX && p.z === sw.z - 1) return t.canStep(p.x, p.z, 0, 1, 1);
    if (inX && p.z === sw.z + size) return t.canStep(p.x, p.z, 0, -1, 1);
    if (inZ && p.x === sw.x - 1) return t.canStep(p.x, p.z, 1, 0, 1);
    if (inZ && p.x === sw.x + size) return t.canStep(p.x, p.z, -1, 0, 1);
    return false;
}
function stepTo(t: TombTerrain, at: Tile, to: Tile, size: number): Tile {
    const dx = Math.sign(to.x - at.x), dz = Math.sign(to.z - at.z);
    if (dx && dz && t.canStep(at.x, at.z, dx, dz, size)) return { x: at.x + dx, z: at.z + dz };
    if (dx && t.canStep(at.x, at.z, dx, 0, size)) return { x: at.x + dx, z: at.z };
    if (dz && t.canStep(at.x, at.z, 0, dz, size)) return { x: at.x, z: at.z + dz };
    return at;
}
const home = (giant: Tile) => GIANT_SPAWNS.reduce((a, b) => (cheb(b, giant) < cheb(a, giant) ? b : a));

/** Share of the sampled futures in which a giant attacks a player who takes `path` and then stays `stay` ticks. */
export function giantRisk(map: TombMap, view: TombView, path: readonly Tile[], stay: number, speed = 2, samples = SAMPLES, random: () => number = Math.random): number {
    const ticks = Math.ceil(path.length / speed) + stay + 1;
    const shield = Math.max(0, SHIELD_TICKS - view.sinceHit);
    const giants = view.npcs.filter(n => n.id === TOMB_GIANT && [view.me, ...path].some(p => cheb(p, n) <= NOTICE + 1 + Math.min(ticks, 6)));
    if (!giants.length) return 0;
    let bad = 0;
    for (let k = 0; k < samples; k++) {
        const hit = giants.some(g => {
            const spawn = home(g), prior = view.before?.get(g.index);
            let at: Tile = { x: g.x, z: g.z }, chases = g.targetsMe, me = view.me, i = 0;
            let goal: Tile = prior ? { x: g.x + (g.x - prior.x) * 3, z: g.z + (g.z - prior.z) * 3 } : at;
            for (let t = 1; t <= ticks; t++) {
                const shielded = t <= shield;
                if (!chases && !shielded && cheb(me, at) <= NOTICE && map.terrain.sees(me, at)) chases = true;
                if (chases) {
                    if (!besides(map.terrain, at, 2, me)) at = stepTo(map.terrain, at, me, 2);
                    if (besides(map.terrain, at, 2, me)) { if (!shielded) return true; chases = false; }
                    goal = at;
                } else {
                    if (random() < 0.125) goal = { x: spawn.x + Math.round(random() * 2 * WANDER - WANDER), z: spawn.z + Math.round(random() * 2 * WANDER - WANDER) };
                    if (!same(goal, at)) at = stepTo(map.terrain, at, goal, 2);
                }
                for (let s = 0; s < speed && i < path.length; s++) me = path[i++]!;
            }
            return false;
        });
        if (hit) bad++;
    }
    return bad / samples;
}

/** The move of one tick towards `to`, where the player stays `stay` ticks. `risk` is the share of passes that may meet an attack. */
export function planTombTick(map: TombMap, view: TombView, to: Tile, stay: number, risk = 0.06, random: () => number = Math.random): TombMove {
    const { me } = view;
    const here = map.watched(me);
    const arrived = same(me, to);
    if (arrived && !here) return { path: [], speed: 0, why: 'arrived' };
    const path = map.path(me, to);
    const first = here ? 0 : path.findIndex(p => map.watched(p));
    if (first < 0 || first >= 2) return { path, speed: 2, why: 'run' };
    let end = path.findIndex((p, i) => i >= first && !map.watched(p)) + 1;
    if (end === 0) end = path.length;
    const chance = (p: readonly Tile[], s: number, speed = 2) => giantRisk(map, view, p, s, speed, SAMPLES, random);
    const pass = chance(path.slice(0, end), end === path.length && map.watched(to) ? stay : 0);
    if (pass <= risk) return arrived ? { path, speed: 0, why: 'arrived' } : { path, speed: 2, why: 'pass' };
    const left = Math.max(0, SHIELD_TICKS - view.sinceHit);
    const chaser = view.npcs.some(n => n.id !== TOMB_GIANT && n.targetsMe && cheb(n, me) <= 1);
    const nearest = (tiles: readonly Tile[]) => {
        const f = map.distances(me);
        return map.path(me, tiles.reduce((a, b) => ((f.get(key(b)) ?? 1e9) < (f.get(key(a)) ?? 1e9) ? b : a)));
    };
    if (here) {
        const options: { cost: number; move: TombMove }[] = arrived ? [] : [{ cost: pass, move: { path, speed: 2, why: 'pass' } }];
        if (chaser && left >= 2) options.push({ cost: chance([], 1), move: { path: [], speed: 0, why: 'hold' } });
        if (chaser && left >= 3) options.push({ cost: chance(path.slice(0, 2), 1, 1) - 0.005, move: { path, speed: 1, why: 'follow' } });
        const back = nearest(map.tiles.filter(t => !map.watched(t)));
        options.push({ cost: chance(back, 0) + 0.03, move: { path: back, speed: 2, why: 'back' } });
        return options.reduce((a, b) => (b.cost < a.cost ? b : a)).move;
    }
    const refuge = nearest(REFUGES);
    if (refuge.length && chance([], 3) > 0.02) return { path: refuge, speed: 2, why: 'refuge' };
    let fetch: Tile[] | undefined;
    const steps = map.distances(me);
    for (const n of view.npcs) {
        if (n.id === TOMB_GIANT) continue;
        for (const [dx, dz] of DIRS.slice(0, 4)) {
            const beside = { x: n.x + dx, z: n.z + dz };
            const d = steps.get(key(beside));
            if (d === undefined || d > FETCH_TILES || (fetch && fetch.length <= d)) continue;
            const p = map.path(me, beside);
            if (!p.some(t => map.watched(t)) || chance(p, 2) <= risk) fetch = p;
        }
    }
    return { path: fetch ?? [], speed: 2, why: 'fetch' };
}

/**
 * The risk to accept after `ticks` in the tomb. The runes of the quest lie outside for 300 ticks, so the walk may not wait
 * for ever.
 */
export function tombRisk(ticks: number): number {
    return ticks < 150 ? 0.06 : ticks < 210 ? 0.15 : 1;
}

type SeenState = {
    tick: number;
    player?: { worldX?: number; worldZ?: number; spotanimId?: number } | null;
    nearbyNpcs?: readonly { index: number; id: number; x: number; z: number; tileX?: number; tileZ?: number; targetIndex?: number }[];
    combatEvents?: readonly { tick: number; type: string; sourceType?: string }[];
};
/** The effect that an attack of a giant plays on the player (roving_mossgiant_impact). */
const GIANT_IMPACT = 339;
/** An NPC that targets a player holds the player index plus this. */
const TARGETS_PLAYER = 32768;

/** Keeps the last tick of the giants and the last attack of another monster. Call `see` once for each tick. */
export class TombWatch {
    private last = new Map<number, Tile>();
    private before = new Map<number, Tile>();
    private seenTick = -1;
    private hitTick = -99;
    private giantHitTick = -99;
    see(state: SeenState): TombView | null {
        const p = state.player;
        if (p?.worldX === undefined || p.worldZ === undefined) return null;
        const npcs = (state.nearbyNpcs ?? []).map(n => ({ index: n.index, id: n.id, x: n.tileX ?? n.x, z: n.tileZ ?? n.z, targetsMe: (n.targetIndex ?? -1) >= TARGETS_PLAYER }));
        if (state.tick !== this.seenTick) {
            this.before = this.last;
            this.last = new Map(npcs.map(n => [n.index, { x: n.x, z: n.z }]));
            this.seenTick = state.tick;
            if (p.spotanimId === GIANT_IMPACT) this.giantHitTick = state.tick;
        }
        for (const e of state.combatEvents ?? []) {
            if (e.type === 'damage_taken' && e.sourceType === 'npc' && e.tick > this.hitTick && e.tick !== this.giantHitTick) this.hitTick = e.tick;
        }
        // One tick more than seen: the event can show a tick after the attack.
        return { me: { x: p.worldX, z: p.worldZ }, npcs, before: this.before, sinceHit: state.tick - this.hitTick + 1 };
    }
}

export function loadTombTerrain(): TombTerrain {
    const paths = require('../../../../vendor/rs-sdk/sdk/pathfinding') as typeof import('../../../../vendor/rs-sdk/sdk/pathfinding');
    const rsmod = require('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    paths.initPathfinding();
    return {
        canStep: (x, z, dx, dz, size) => rsmod.canTravel(0, x, z, dx, dz, size, 0, rsmod.CollisionType.NORMAL),
        sees: (a, b) => rsmod.hasLineOfSight(0, a.x, a.z, b.x, b.z, 1, 1, 1, 1, 0),
    };
}

/** One visit to the tomb: the walks share the clock, the watch and the counts of the moves. */
export class TombVisit {
    private readonly from: number;
    private readonly watch = new TombWatch();
    readonly moves: Record<string, number> = {};
    private static map: TombMap | undefined;
    constructor(private readonly s: Session, private readonly check: () => Promise<void> = async () => {}) { this.from = s.tick(); }
    get ticks(): number { return this.s.tick() - this.from; }
    /** Walks to `to`, where the player stays `stay` ticks. False when the visit takes too long. */
    async walk(to: Tile, stay: number): Promise<boolean> {
        const map = (TombVisit.map ??= new TombMap(loadTombTerrain()));
        for (let i = 0; i < 300; i++) {
            await this.check();
            const view = this.watch.see(this.s.sdk.getState() as unknown as SeenState);
            if (view) {
                const move = planTombTick(map, view, to, stay, tombRisk(this.ticks));
                if (move.why === 'arrived') return true;
                this.moves[move.why] = (this.moves[move.why] ?? 0) + 1;
                // The step of a walk may carry on: only the next tick of it counts, since the next one is planned again.
                const aim = move.path[move.speed === 1 ? 0 : Math.min(3, move.path.length - 1)] ?? view.me;
                void this.s.direct({ type: 'walkTo', x: aim.x, z: aim.z, running: move.speed !== 1, reason: 'SDK' });
            }
            await waitTicks(this.s, 1);
        }
        return false;
    }
}

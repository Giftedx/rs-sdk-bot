// Rock rotation and 3-tick knife reset for at-site mining.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseConfigs } from '../../../knowledge/src/config';
import { parseJm2 } from '../../../knowledge/src/jm2';
import type { BotWorldState, NearbyLoc } from '../../../../vendor/rs-sdk/sdk/types';
import { KNIFE, NORMAL_LOGS, USER_EVENT_CAP, knifeCut, knifeDelay } from './knife-reset';
import type { MiningAction, MiningDriver, MiningProfile } from './types';
import { countById } from '../../../core/src/inventory-count';

export { KNIFE, knifeDelay, NORMAL_LOGS, type MiningAction };

export type Tile = { x: number; z: number; level: number };

const content = resolve(import.meta.dir, '../../../../vendor/rs-sdk/server/content');
const EMPTY_ID_SET: ReadonlySet<number> = new Set();
const packXZ = (x: number, z: number) => x * 65536 + z;

function locPackNameToId(): Map<string, number> {
    const text = readFileSync(resolve(content, 'pack/loc.pack'), 'utf8');
    const names = new Map<string, number>();
    let pos = 0;
    while (pos < text.length) {
        let end = text.indexOf('\n', pos);
        if (end < 0) end = text.length;
        const lineEnd = end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
        const eq = text.indexOf('=', pos);
        if (eq > pos && eq < lineEnd) {
            const id = Number(text.slice(pos, eq));
            if (Number.isInteger(id) && id >= 0) names.set(text.slice(eq + 1, lineEnd), id);
        }
        pos = end + 1;
    }
    return names;
}

let fastIds: Set<number> | undefined;
export function oreLag(p: MiningProfile, rock = p.rocks[0]!): number {
    if (!fastIds) {
        const names = locPackNameToId();
        const files = ['scripts/skill_mining/configs/rocks.loc', 'scripts/quests/quest_hauntedmine/configs/hauntedmine.loc'];
        fastIds = new Set(
            files
                .flatMap(f => parseConfigs(readFileSync(resolve(content, f), 'utf8'), f))
                .filter(b => (b.props.category ?? []).includes('mining_rock_fast'))
                .map(b => names.get(b.name)!)
                .filter(n => n !== undefined),
        );
    }
    return p.gemRock || fastIds.has(rock) ? 0 : 1;
}

export function respawnTicks(base: number, players = 1): number {
    return Math.trunc(((4000 - Math.min(players, 2000)) * base) / 4000);
}

export function firstRoll(delay: number, arrival: number, rate: number): { roll: number; delay: number } {
    return delay < arrival ? { roll: arrival + rate, delay: arrival + rate } : { roll: delay, delay };
}

let mapFileSet: Set<string> | undefined;
const squareRocksCache = new Map<string, Map<number, Tile[]>>();
let mapRocksById: Map<number, Tile[]> | undefined;

function mapFiles(): Set<string> {
    if (!mapFileSet) {
        const dir = resolve(content, 'maps');
        mapFileSet = new Set();
        for (const f of readdirSync(dir)) {
            if (f.endsWith('.jm2')) mapFileSet.add(f);
        }
    }
    return mapFileSet;
}

function squareRocksById(file: string): Map<number, Tile[]> {
    let byId = squareRocksCache.get(file);
    if (byId) return byId;
    byId = new Map();
    const dir = resolve(content, 'maps');
    const locs = parseJm2(file, readFileSync(resolve(dir, file), 'utf8'), { npcs: false, objIds: EMPTY_ID_SET }).locs;
    for (let i = 0; i < locs.length; i++) {
        const l = locs[i]!;
        let list = byId.get(l.id);
        if (!list) {
            list = [];
            byId.set(l.id, list);
        }
        list.push({ x: l.x, z: l.z, level: l.level });
    }
    squareRocksCache.set(file, byId);
    return byId;
}

function allRocksById(): Map<number, Tile[]> {
    if (mapRocksById) return mapRocksById;
    const byId = new Map<number, Tile[]>();
    for (const f of mapFiles()) {
        for (const [id, tiles] of squareRocksById(f)) {
            let list = byId.get(id);
            if (!list) {
                list = [];
                byId.set(id, list);
            }
            for (let i = 0; i < tiles.length; i++) list.push(tiles[i]!);
        }
    }
    mapRocksById = byId;
    return byId;
}

const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export function siteRocks(p: MiningProfile, center: Tile, radius: number): Tile[] {
    const out: Tile[] = [];
    const seenIds = p.rocks.length > 1 ? new Set<number>() : undefined;
    const minMx = (center.x - radius) >> 6;
    const maxMx = (center.x + radius) >> 6;
    const minMz = (center.z - radius) >> 6;
    const maxMz = (center.z + radius) >> 6;
    const squareCount = (maxMx - minMx + 1) * (maxMz - minMz + 1);
    const collectFrom = (byId: Map<number, Tile[]>) => {
        if (seenIds) seenIds.clear();
        for (let ri = 0; ri < p.rocks.length; ri++) {
            const rockId = p.rocks[ri]!;
            if (seenIds) {
                if (seenIds.has(rockId)) continue;
                seenIds.add(rockId);
            }
            const list = byId.get(rockId);
            if (!list) continue;
            for (let i = 0; i < list.length; i++) {
                const r = list[i]!;
                if (r.level === center.level && Math.abs(r.x - center.x) <= radius && Math.abs(r.z - center.z) <= radius) {
                    out.push({ x: r.x, z: r.z, level: r.level });
                }
            }
        }
    };
    if (!mapRocksById && squareCount > 0 && squareCount <= 16) {
        const files = mapFiles();
        for (let mx = minMx; mx <= maxMx; mx++) {
            for (let mz = minMz; mz <= maxMz; mz++) {
                const f = `m${mx}_${mz}.jm2`;
                if (files.has(f)) collectFrom(squareRocksById(f));
            }
        }
    } else {
        collectFrom(allRocksById());
    }
    return out.sort((a, b) => a.x - b.x || a.z - b.z);
}

export function contentSites(p: MiningProfile, gap = 3): { center: Tile; rocks: Tile[] }[] {
    const byId = allRocksById();
    const left: Tile[] = [];
    const seenIds = p.rocks.length > 1 ? new Set<number>() : undefined;
    for (let ri = 0; ri < p.rocks.length; ri++) {
        const rockId = p.rocks[ri]!;
        if (seenIds) {
            if (seenIds.has(rockId)) continue;
            seenIds.add(rockId);
        }
        const list = byId.get(rockId);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
            const r = list[i]!;
            left.push({ x: r.x, z: r.z, level: r.level });
        }
    }
    const out: { center: Tile; rocks: Tile[] }[] = [];
    while (left.length) {
        const site = [left.pop()!];
        for (let grew = true; grew;) {
            grew = false;
            for (let i = left.length - 1; i >= 0; i--) {
                if (site.some(r => r.level === left[i]!.level && cheb(r, left[i]!) <= gap)) {
                    site.push(left.splice(i, 1)[0]!);
                    grew = true;
                }
            }
        }
        const x = Math.round(site.reduce((n, r) => n + r.x, 0) / site.length);
        const z = Math.round(site.reduce((n, r) => n + r.z, 0) / site.length);
        out.push({ center: { x, z, level: site[0]!.level }, rocks: site.sort((a, b) => a.x - b.x || a.z - b.z) });
    }
    return out.sort((a, b) => b.rocks.length - a.rocks.length);
}

export interface MiningSite {
    key: string;
    profile: string;
    center: Tile;
    radius: number;
    bank: Tile;
    more?: readonly { center: Tile; radius: number }[];
}

export const MINING_SITES: readonly MiningSite[] = [
    { key: 'ardougne-zoo-iron', profile: 'iron_rock_table', center: { x: 2603, z: 3235, level: 0 }, radius: 3, bank: { x: 2655, z: 3283, level: 0 } },
    // Bench extra:mining-zoo9-knife-99 and extra:mining-zoo9-knife-49 against extra:mining-zoo-knife-99 and -49.
    {
        key: 'ardougne-zoo-iron-9',
        profile: 'iron_rock_table',
        center: { x: 2603, z: 3235, level: 0 },
        radius: 3,
        bank: { x: 2655, z: 3283, level: 0 },
        more: [{ center: { x: 2591, z: 3232, level: 0 }, radius: 2 }],
    },
    // The 4 coal rocks 11 tiles south of the zoo iron (maps/m40_50.jm2 43,24 44,23 47,24 48,23). A rock is back after 100
    // ticks, less than one banked iron trip, so runBankedRotationMining takes them as the side site of an iron trip.
    { key: 'ardougne-zoo-coal', profile: 'coal_rock_table', center: { x: 2606, z: 3224, level: 0 }, radius: 3, bank: { x: 2655, z: 3283, level: 0 } },
    { key: 'wilderness-hobgoblin-iron', profile: 'iron_rock_table', center: { x: 3100, z: 3766, level: 0 }, radius: 2, bank: { x: 3094, z: 3493, level: 0 } },
    { key: 'varrock-east-iron', profile: 'iron_rock_table', center: { x: 3286, z: 3368, level: 0 }, radius: 3, bank: { x: 3253, z: 3420, level: 0 } },
    // Pinned maps/m45_154.jm2: Heroes' Guild basement safe non-Wilderness Runite rocks (2937,9882 id=2107; 2941,9884 id=2106).
    { key: 'heroes-guild-runite', profile: 'runite_rock_table', center: { x: 2939, z: 9883, level: 0 }, radius: 3, bank: { x: 2946, z: 3368, level: 0 } },
    // The only gem rock cluster (contentSites of gem_rock): 7 rocks (id 2111) in Shilo Village, banked at the Shilo bank.
    { key: 'shilo-gem', profile: 'gem_rock', center: { x: 2823, z: 3000, level: 0 }, radius: 3, bank: { x: 2852, z: 2955, level: 0 } },
    // Mining Guild coal cluster (29+ coal rocks around 3032,9737), banked at Falador east bank via ladder.
    { key: 'mining-guild-coal', profile: 'coal_rock_table', center: { x: 3032, z: 9737, level: 0 }, radius: 6, bank: { x: 3013, z: 3355, level: 0 } },
];

export function siteTiles(p: MiningProfile, site: MiningSite): Tile[] {
    return [site, ...(site.more ?? [])].flatMap(a => siteRocks(p, a.center, a.radius));
}

export function standTiles(rock: Tile, rocks: readonly Tile[]): Tile[] {
    return [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .map(([dx, dz]) => ({ x: rock.x + dx!, z: rock.z + dz!, level: rock.level }))
        .filter(t => !rocks.some(r => r.x === t.x && r.z === t.z && r.level === t.level));
}

const beside = (p: { x: number; z: number }, rock: Tile) => Math.abs(p.x - rock.x) + Math.abs(p.z - rock.z) === 1;

export function pathSteps(p: { x: number; z: number }, rock: Tile, rocks: readonly Tile[]): number {
    const stands = standTiles(rock, rocks);
    const goals = new Set<number>();
    for (let i = 0; i < stands.length; i++) goals.add(packXZ(stands[i]!.x, stands[i]!.z));
    const blocked = new Set<number>();
    for (let i = 0; i < rocks.length; i++) blocked.add(packXZ(rocks[i]!.x, rocks[i]!.z));
    const startKey = packXZ(p.x, p.z);
    if (goals.has(startKey)) return 0;
    const seen = new Set<number>([startKey]);
    let frontX = [p.x];
    let frontZ = [p.z];
    for (let steps = 1; frontX.length && steps <= 24; steps++) {
        const nextX: number[] = [];
        const nextZ: number[] = [];
        for (let fi = 0; fi < frontX.length; fi++) {
            const tx = frontX[fi]!;
            const tz = frontZ[fi]!;
            for (let dx = -1; dx <= 1; dx++) {
                for (let dz = -1; dz <= 1; dz++) {
                    if (!dx && !dz) continue;
                    const x = tx + dx;
                    const z = tz + dz;
                    const k = packXZ(x, z);
                    if (seen.has(k) || blocked.has(k)) continue;
                    if (dx && dz && (blocked.has(packXZ(tx + dx, tz)) || blocked.has(packXZ(tx, tz + dz)))) continue;
                    if (goals.has(k)) return steps;
                    seen.add(k);
                    nextX.push(x);
                    nextZ.push(z);
                }
            }
        }
        frontX = nextX;
        frontZ = nextZ;
    }
    let best = Infinity;
    for (let i = 0; i < stands.length; i++) {
        const d = cheb(p, stands[i]!);
        if (d < best) best = d;
    }
    return best;
}

const runTicks = (p: { x: number; z: number }, rock: Tile, rocks: readonly Tile[]) =>
    beside(p, rock) ? 0 : Math.ceil(pathSteps(p, rock, rocks) / 2);

export interface RotationOptions {
    maximum: number;
    cap: number;
    idleTicks: number;
    knife: boolean;
    drop: boolean;
    bankWhenFull?: boolean;
    /** Give a route its partial load at the deadline so it can choose a different site. */
    returnAtLimit?: boolean;
    keepLastLoad?: boolean;
    /** End the run when a finished knife cut used the only log. Without a log the rotation takes about 6 ticks an ore, not 3. */
    endWithoutLog?: boolean;
    keep?: readonly number[];
    make1: number;
    logId?: number;
    players?: number;
    rocks?: readonly Tile[];
    pick?: 'roll' | 'nearest';
    // Mine a rock with another player beside it, after the free rocks (default on; false skips such rocks). A race for
    // a few rocks loses every rock a rival stands by when it skips them: live IronKilt shared the 7 Shilo gem rocks
    // with one rival, and live MoreHaggis plan-20 shared the 6 Ardougne zoo iron rocks with two (4.18 ticks an ore
    // against 3.00 alone; 474 of its wait ticks had only rocks beside a rival up).
    contest?: boolean;
}

export interface RotationResult {
    made: number;
    sideGems: number;
    attempts: number;
    outputs: Record<number, number>;
    xp: number;
    ticks: number;
    banked: 0;
    dropped: number;
    knifeCuts: number;
    preArms: number;
    fletches: number;
    respawn: number;
    rolls: number[];
    waitTicks: number;
}

const stockOf = (s: BotWorldState) => {
    const r: Record<number, number> = {};
    for (const i of s.inventory) r[i.id] = (r[i.id] ?? 0) + i.count;
    return r;
};
const xpOf = (s: BotWorldState) => s.skills.find(k => k.name === 'Mining')?.experience ?? 0;
const hpOf = (s: BotWorldState) => s.skills.find(k => k.name === 'Hitpoints')?.level ?? 0;

export async function runRotationMining(
    d: MiningDriver,
    p: MiningProfile,
    o: RotationOptions,
    rate: number,
    gems: readonly number[],
): Promise<RotationResult> {
    const send = d.send;
    if (!send) throw Error('rotation mining needs a driver that sends actions in one tick');
    const initial = d.state();
    if (!initial?.player) throw Error('mining state unknown');
    const start = d.tick();
    const me = initial.player;
    const resetLogId = o.logId ?? NORMAL_LOGS;
    const keep = new Set([...(o.keep ?? []), KNIFE, resetLogId]);
    const near3 = o.rocks ?? siteRocks(p, { x: me.worldX, z: me.worldZ, level: me.level }, 3);
    const rocks = (o.rocks ?? (near3.length >= 5 ? near3 : siteRocks(p, { x: me.worldX, z: me.worldZ, level: me.level }, 6))).filter(r => r.level === me.level);
    if (!rocks.length) throw Error('no ' + p.name + ' rocks at this site in the map files');
    const key = (t: Tile) => `${t.x},${t.z}`;
    const initialEquipment = initial.equipment.map(i => ({ id: i.id, slot: i.slot })).sort((a, b) => a.slot - b.slot);
    const equipmentUnchanged = (eq: readonly { id: number; slot: number }[]) => {
        if (eq.length !== initialEquipment.length) return false;
        for (let i = 0; i < initialEquipment.length; i++) {
            const want = initialEquipment[i]!;
            const direct = eq[i];
            if (direct && direct.slot === want.slot && direct.id === want.id) continue;
            let matched = false;
            for (let j = 0; j < eq.length; j++) {
                if (eq[j]!.slot === want.slot && eq[j]!.id === want.id) {
                    matched = true;
                    break;
                }
            }
            if (!matched) return false;
        }
        return true;
    };
    const initialHp = hpOf(initial);
    const state = () => {
        const s = d.state();
        if (!s?.player) throw Error('mining session ended');
        if (d.stop()) throw Error('mining stopped');
        if (!o.returnAtLimit && d.tick() - start >= o.cap) throw Error('mining tick cap');
        if (s.player.isDead || s.player.lifeId !== me.lifeId || s.player.level !== me.level || hpOf(s) < initialHp) {
            throw Error('mining health or life changed');
        }
        if (!equipmentUnchanged(s.equipment)) {
            throw Error('mining equipment changed');
        }
        return s;
    };
    let respawn = respawnTicks(p.respawn, o.players ?? 1);
    const depleted = new Map<string, number>();
    const seen = new Map<string, boolean>();
    let delay = -Infinity;
    let made = 0;
    let sideGems = 0;
    let attempts = 0;
    let dropped = 0;
    let knifeCuts = 0;
    let preArms = 0;
    let fletches = 0;
    let progress = start;
    let waitTicks = 0;
    const outputs: Record<number, number> = {};
    const rolls: number[] = [];
    let active: { rock: Tile; loc: NearbyLoc; sent: number; arrival?: number; roll?: number } | undefined;
    let walkingTo: string | undefined;
    let armedFor: number | undefined;
    const side = gems.filter(id => !p.products.includes(id));
    const watched = [...new Set([...p.products, ...side])];
    const pend = new Map<number, { id: number; count: number; tick: number }>();
    const pendingOf = (id: number) => countById([...pend.values()], id);
    const settle = (id: number, lost: number) => {
        for (const [slot, v] of pend) {
            if (lost <= 0) break;
            if (v.id !== id) continue;
            const t = Math.min(lost, v.count);
            v.count -= t;
            lost -= t;
            if (!v.count) pend.delete(slot);
        }
    };
    const first = state();
    let prevXp = xpOf(first);
    let prevInv = stockOf(first);
    const rockIdSet = new Set(p.rocks);
    const mineOptionRe = /^mine$/i;
    const indexMineableLocs = (s: BotWorldState): Map<number, NearbyLoc> => {
        const map = new Map<number, NearbyLoc>();
        const locs = s.nearbyLocs;
        for (let i = 0; i < locs.length; i++) {
            const l = locs[i]!;
            if (l.level !== me.level || !rockIdSet.has(l.id)) continue;
            const k = packXZ(l.x, l.z);
            if (map.has(k)) continue;
            const opts = l.optionsWithIndex;
            for (let oi = 0; oi < opts.length; oi++) {
                const v = opts[oi]!;
                if (v.opIndex === 1 && mineOptionRe.test(v.text)) {
                    map.set(k, l);
                    break;
                }
            }
        }
        return map;
    };
    let tickLocs = indexMineableLocs(first);
    const locAt = (t: Tile) => (t.level === me.level ? tickLocs.get(packXZ(t.x, t.z)) : undefined);

    for (;;) {
        const s = state();
        tickLocs = indexMineableLocs(s);
        const n = d.tick();
        const pos = { x: s.player!.worldX, z: s.player!.worldZ };
        const xp = xpOf(s);
        const inv = stockOf(s);
        const delta = (id: number) => (inv[id] ?? 0) - (prevInv[id] ?? 0);
        if (delta(resetLogId) < 0) fletches -= delta(resetLogId);
        let oreId: number | undefined;
        if (xp > prevXp) {
            oreId = p.products.find(id => delta(id) === 1) ?? p.products.find(id => delta(id) <= 1 && 1 - delta(id) <= pendingOf(id));
            if (oreId === undefined) throw Error('mining XP without one own ore');
            made++;
            rolls.push(n);
            outputs[oreId] = (outputs[oreId] ?? 0) + 1;
            progress = n;
            delay = n - oreLag(p, active?.loc.id);
            active = undefined;
        }
        for (const id of watched) {
            const g = delta(id) - (id === oreId ? 1 : 0);
            if (g > 0) {
                if (!side.includes(id) || (xp > prevXp && id !== oreId && p.products.includes(id))) {
                    throw Error('mining ore without XP');
                }
                sideGems += g;
                outputs[id] = (outputs[id] ?? 0) + g;
            } else if (-g > pendingOf(id)) {
                throw Error('mining item lost without a drop');
            } else if (g < 0) {
                dropped -= g;
                settle(id, -g);
            }
        }
        prevXp = xp;
        prevInv = inv;
        if (made >= o.maximum) break;
        if (o.endWithoutLog && o.knife && fletches > 0 && !inv[resetLogId]) break;
        if (o.returnAtLimit && (n - start >= o.cap || n - progress >= o.idleTicks)) break;
        if (n - progress >= o.idleTicks) throw Error('mining no useful ore progress');
        for (const r of rocks) {
            const k = key(r);
            const up = !!locAt(r);
            const was = seen.get(k);
            if (was === true && !up) depleted.set(k, n);
            if (was === false && up && depleted.has(k)) {
                respawn = n - depleted.get(k)!;
                depleted.delete(k);
            }
            seen.set(k, up);
        }
        // Server truth (mining.rs2:158): non-fast rocks (coal, mithril, adamantite, runite, gold, silver, ...) run
        // p_delay(0) on a winning roll, setting player.delayed=true before depletion and ore/XP arrive on the next
        // tick. Sending knife+interactLoc while delayed is 100% refused and overcounts knifeCuts/attempts.
        if (s.player?.delayed) {
            await d.step();
            continue;
        }
        const actions: MiningAction[] = [];
        const stepCache = new Map<number, number>();
        const stepsTo = (r: Tile) => {
            const k = packXZ(r.x, r.z);
            let dSteps = stepCache.get(k);
            if (dSteps === undefined) {
                dSteps = pathSteps(pos, r, rocks);
                stepCache.set(k, dSteps);
            }
            return dSteps;
        };
        const ticksTo = (r: Tile) => (beside(pos, r) ? 0 : Math.ceil(stepsTo(r) / 2));
        const slot = (id: number) => s.inventory.find(i => i.id === id)?.slot;
        const knifeSlots = o.knife ? { k: slot(KNIFE), l: slot(resetLogId) } : undefined;
        const canCut = !!knifeSlots && knifeSlots.k !== undefined && knifeSlots.l !== undefined;
        const cut = () => {
            actions.push(
                { type: 'useItemOnItem', sourceSlot: knifeSlots!.k!, targetSlot: knifeSlots!.l! },
                { type: 'clickComponent', componentId: o.make1 },
            );
            delay = knifeDelay(delay, n + 1);
            knifeCuts++;
        };
        const drops = (most: number) => {
            // Recheck space on every roll. A gem can take the spare slot before the last ore.
            if (!o.drop || (o.keepLastLoad && o.maximum - made < 28 - s.inventory.length)) return;
            for (const i of s.inventory
                .filter(i => !keep.has(i.id) && (p.products.includes(i.id) || gems.includes(i.id)))
                .filter(i => {
                    const v = pend.get(i.slot);
                    return !v || v.id !== i.id || n - v.tick >= 3;
                })
                .slice(0, most)) {
                actions.push({ type: 'dropItem', slot: i.slot });
                const v = pend.get(i.slot);
                if (v && v.id === i.id) v.tick = n;
                else pend.set(i.slot, { id: i.id, count: i.count, tick: n });
            }
        };
        if (!o.drop && s.inventory.length >= 28) {
            // Incidental gems can consume more than the spare slot. Only the
            // bank loop can settle this partial load and request the remainder.
            if (o.bankWhenFull && made + sideGems > 0) break;
            throw Error('mining pack full; retain ore for owned bank route');
        }
        if (active && !locAt(active.rock)) active = undefined;
        // The server dropped the click. A player beside the rock looks as if it mines, so without this it waits there for good.
        const sent = active?.sent;
        if (sent !== undefined && s.gameMessages?.some(m => m.tick >= sent && m.tick >= n - 2 && /can't reach/i.test(m.text))) active = undefined;
        const modal = !!(s.dialog?.isOpen || s.interface?.isOpen || (s as any).modalOpen);
        if (active && ((modal && n >= active.sent) || (active.arrival === undefined && n >= active.sent + 8))) active = undefined;
        if (active) {
            if (active.arrival === undefined && n >= active.sent && beside(pos, active.rock)) {
                active.arrival = n + 1;
                const f = firstRoll(delay, n + 1, rate);
                active.roll = f.roll;
                delay = f.delay;
            } else if (
                active.arrival === undefined &&
                canCut &&
                delay < n + 1 &&
                ticksTo(active.rock) <= 2 &&
                actions.length + 3 <= USER_EVENT_CAP
            ) {
                // Pre-arm knife reset mid-run once within 2 run-ticks (<=4 tiles) of a distant rock so action_delay
                // does not expire before arrival and trigger a full slow-pickaxe cycle.
                cut();
                actions.push({ type: 'interactLoc', x: active.loc.x, z: active.loc.z, locId: active.loc.id, optionIndex: 1 });
                active.sent = n + 1;
            }
            if (active.roll !== undefined && n >= active.roll) {
                if (canCut) {
                    cut();
                    actions.push({ type: 'interactLoc', x: active.loc.x, z: active.loc.z, locId: active.loc.id, optionIndex: 1 });
                    attempts++;
                    active.roll = Math.max(delay, n + 1);
                } else {
                    delay = n + 1 + rate;
                    active.roll = delay;
                }
            }
        }
        if (!active) {
            const crowded = (r: Tile) => s.nearbyPlayers.some(q => cheb(q, r) <= 1);
            const free = rocks
                .map(r => ({ r, loc: locAt(r) }))
                .filter(v => v.loc && v.loc.reachable !== false && (o.contest !== false || !crowded(v.r)));
            const freeRoll = (r: Tile) => {
                const op = n + 1 + ticksTo(r);
                return delay >= op ? delay : canCut ? Math.max(op, n + 3) : op + rate;
            };
            const waitRoll = (r: Tile, back: number) => {
                const click = Math.max(back + 1, n + 1 + ticksTo(r));
                return canCut ? Math.max(click, n + 3) : click + rate;
            };
            const byRoll = (o.pick ?? (canCut ? 'roll' : 'nearest')) === 'roll';
            const best = free
                .map(v => ({ ...v, roll: freeRoll(v.r) }))
                .sort((a, b) => Number(crowded(a.r)) - Number(crowded(b.r)) || (byRoll ? a.roll - b.roll : 0) || stepsTo(a.r) - stepsTo(b.r))[0];
            const soon = rocks
                .filter(r => depleted.has(key(r)))
                .map(r => ({ r, back: depleted.get(key(r))! + respawn }))
                .map(v => ({ ...v, roll: waitRoll(v.r, v.back) }))
                .sort((a, b) => a.roll - b.roll || a.back - b.back)[0];
            if (best && !(byRoll && soon && soon.roll < best.roll)) {
                const pick = best;
                if (s.inventory.length >= 27) drops(1);
                if (modal && actions.length < USER_EVENT_CAP) actions.push({ type: 'closeModal' });
                if (canCut && delay < n + 1 && ticksTo(pick.r) <= 2 && actions.length + 2 < USER_EVENT_CAP) cut();
                actions.push({ type: 'interactLoc', x: pick.loc!.x, z: pick.loc!.z, locId: pick.loc!.id, optionIndex: 1 });
                attempts++;
                active = { rock: pick.r, loc: pick.loc!, sent: n + 1 };
                walkingTo = undefined;
                armedFor = undefined;
                if (beside(pos, pick.r)) {
                    active.arrival = n + 1;
                    const f = firstRoll(delay, n + 1, rate);
                    active.roll = f.roll;
                    delay = f.delay;
                }
            } else {
                waitTicks++;
                const next = soon;
                const arm = !!next && canCut && n + 2 === next.back && delay < n + 1 && armedFor !== next.back;
                const stands = next ? standTiles(next.r, rocks).sort((a, b) => cheb(pos, a) - cheb(pos, b)) : [];
                const walk = !!next && !stands.some(t => t.x === pos.x && t.z === pos.z) && walkingTo !== key(stands[0]!);
                const dropRoom = Math.max(0, USER_EVENT_CAP - (walk ? 1 : 0) - (arm ? 2 : 0) - (arm || modal ? 1 : 0));
                drops(dropRoom);
                if (walk) {
                    actions.push({ type: 'walkTo', x: stands[0]!.x, z: stands[0]!.z });
                    walkingTo = key(stands[0]!);
                }
                if (arm) {
                    cut();
                    preArms++;
                    armedFor = next!.back;
                }
                if (arm || modal) actions.push({ type: 'closeModal' });
            }
        }
        if (process.env.MINING_DEBUG === '1') {
            console.log(
                `MDBG n=${n} logs=${inv[resetLogId] ?? 0} pos=${pos.x},${pos.z} made=${made} delay=${delay} active=${
                    active ? `${active.rock.x},${active.rock.z} a=${active.arrival} r=${active.roll}` : '-'
                } up=${rocks.map(r => (locAt(r) ? 1 : 0)).join('')} locs=${s.nearbyLocs.length} dlg=${!!s.dialog?.isOpen}/${!!s.interface?.isOpen}/${!!(s as any).modalOpen} acts=${actions.map(a => a.type).join(',')}`,
            );
        }
        // Without the close, a rock that another player takes in this tick leaves the cut queued, and the cut takes the log.
        // It goes last: past the packet limit it runs one tick later, and the cut runs two ticks later.
        if (actions.some(a => a.type === 'useItemOnItem') && !actions.some(a => a.type === 'closeModal')) actions.push({ type: 'closeModal' });
        if (actions.length) await send(actions);
        await d.step();
    }
    return {
        made,
        sideGems,
        attempts,
        outputs,
        xp: xpOf(state()) - xpOf(initial),
        ticks: d.tick() - start,
        banked: 0,
        dropped,
        knifeCuts,
        preArms,
        fletches,
        respawn,
        rolls,
        waitTicks,
    };
}

import type { Session } from '../../../core/src/inprocess';
import { waitTicks } from '../../../core/src/ticks';
import { equipBatchFastOrBot } from './tick-combat';

/**
 * Rock crabs of the beach east of Rellekka, shot with a bow from beside them. A crab sleeps as a rock with no attack option until a player
 * stands within one tile of it (huntrange 1). It then stays awake for 1,000 ticks. The beach is multi-way combat, so a rock also wakes
 * while another crab attacks. This is no safespot camp (ranged.ts runRangedCamp): the account stands in reach of the crabs, whose blows are 1
 * at most, and an account with 10 Hitpoints can start here.
 */
export const CRAB_BEACH = { x: 2706, z: 3720, level: 0 };
/** The only road from Catherby to the beach. The planner closes the ground of a wolf (6 tiles of this road) and of a black unicorn (41 tiles) to an
 *  account with few Hitpoints, but an account that stands on such ground may walk out of it (danger/guard.ts guardWalk). So a part ends on the first tile
 *  of each ground. The damage check of the walk still judges each part. Without the parts, the walker turned to the dead end at 2693,3596. */
export const CRAB_ROAD: readonly { x: number; z: number; tol: number }[] = [
    { x: 2656, z: 3588, tol: 0 }, { x: 2673, z: 3626, tol: 2 }, { x: 2695, z: 3652, tol: 0 }, { ...CRAB_BEACH, tol: 4 },
];
/** The parts of the road that are still ahead of a tile. East of the wolf, up to z 3600, are pockets between walls: from there it goes back to the first part. */
export const roadAhead = (t: { x: number; z: number }): typeof CRAB_ROAD =>
    CRAB_ROAD.slice(t.z < 3588 || (t.z < 3600 && t.x > 2657) ? 0 : t.z < 3625 ? 1 : t.z < 3652 ? 2 : 3);
/** The road from Catherby to the beach has four tiles in reach of a wolf that hits up to 6, with walls on the other side. The walk guard wants more than
 *  12 Hitpoints for it. So a new account first shoots the people beside the arrow shop: 7 Hitpoints each, hits up to 1, and none attacks first. */
export const CATHERBY_PEOPLE: CrabField = { ids: new Set([1, 2, 3, 4, 5, 6]), at: { x: 2816, z: 3440 }, holds: t => far(t, { x: 2810, z: 3436 }) <= 14 };
export const WOLF_ROAD_HITPOINTS = 13;
export interface CrabField { ids: ReadonlySet<number>; at: CrabTile; holds: (t: CrabTile) => boolean }
export const CRABS: ReadonlySet<number> = new Set([1265, 1267]), CRAB_ROCKS: ReadonlySet<number> = new Set([1266, 1268]);
export interface CrabTile { x: number; z: number }
/** The rocks of the field and three tiles south of it: the way out of the idle zones. */
export const CRAB_SPOTS: readonly CrabTile[] = [[2694, 3724], [2700, 3718], [2701, 3728], [2703, 3716], [2704, 3727], [2705, 3725],
    [2708, 3719], [2711, 3715], [2712, 3719], [2712, 3725], [2715, 3729], [2716, 3721], [2719, 3719], [2700, 3702], [2706, 3702], [2712, 3702]].map(([x, z]) => ({ x: x!, z: z! }));
/** Water ends the field in the west: the rock at 2687,3724 is 19 tiles from the beach, and the way to it is 181 tiles long. */
export const inCrabField = (t: CrabTile): boolean => t.x >= 2690 && far(t, CRAB_BEACH) <= 22;

/**
 * The server's idle zones (Player.ts updateAfkZones): two squares of 21 tiles, around the last two tiles where the player left both. After
 * 1,000 ticks inside them no monster wakes for the player any more. The first tick outside both starts the count again.
 */
export class IdleZones {
    ticks = 0;
    private zones: CrabTile[] = [];
    inside(t: CrabTile, margin = 0): boolean { return this.zones.some(z => far(z, t) <= 10 + margin); }
    see(at: CrabTile): void {
        this.ticks++;
        if (this.inside(at)) return;
        this.zones = [{ x: at.x, z: at.z }, ...this.zones].slice(0, 2);
        this.ticks = 0;
    }
    /** The nearest of these tiles that is outside both squares, also for a player beside it. */
    way(me: CrabTile, spots: readonly CrabTile[]): CrabTile | undefined { return nearest(me, spots.filter(t => !this.inside(t, 1))); }
}
export interface CrabSeen {
    me: CrabTile;
    crabs: readonly (CrabTile & { index: number; hp?: number | null })[];
    rocks: readonly (CrabTile & { index: number })[];
    /** The own arrows on the ground. */
    piles: readonly (CrabTile & { id: number; count: number })[];
    target?: number;
    /** Ticks since the last arrow left the bow. */
    sinceShot: number;
    /** Step back from the crabs in the free ticks of the bow. */
    kite?: boolean;
    /** Rocks that did not wake with the account beside them. */
    dead: ReadonlySet<number>;
    /** The tile outside the idle zones, when the rocks stop waking soon. */
    leave?: CrabTile;
    /** Where the archer waits (default CRAB_BEACH). */
    home?: CrabTile;
}
export type CrabStep = { do: 'shoot'; index: number } | { do: 'take'; x: number; z: number; id: number } | { do: 'wake'; index: number; x: number; z: number } | { do: 'back'; x: number; z: number } | { do: 'wait' };

/**
 * A shortbow on Rapid shoots each 3 ticks, so the account can run 4 tiles between two shots and lose none. It uses that time for the
 * arrows of the crab before, and, when the crab has few hitpoints left, for the way to the next rock, which then wakes in time. The
 * arrows under a live crab stay there: nobody shoots a crab from its own tile.
 */
const FREE_TICKS = 2, WAKE_AT_HP = 16, NEAR_PILE = 4, SHOOT_FROM = 6;
const far = (a: CrabTile, b: CrabTile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const nearest = <T extends CrabTile>(me: CrabTile, list: readonly T[], most = Infinity): T | undefined =>
    list.filter(t => far(t, me) <= most).sort((a, b) => far(a, me) - far(b, me))[0];

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
export function crabStep(seen: CrabSeen): CrabStep {
    const { me, crabs, home = CRAB_BEACH } = seen, target = crabs.find(c => c.index === seen.target);
    const rocks = seen.rocks.filter(r => !seen.dead.has(r.index)), worth = (p: { count: number } & CrabTile) => p.count > 1 || far(p, me) <= 1;
    if (target) {
        if (seen.sinceShot < FREE_TICKS) {
            const old = nearest(me, seen.piles.filter(p => !crabs.some(c => far(c, p) === 0)), 2 * (FREE_TICKS - seen.sinceShot));
            if (old) return { do: 'take', x: old.x, z: old.z, id: old.id };
            const next = crabs.length === 1 && (target.hp ?? Infinity) <= WAKE_AT_HP ? nearest(me, rocks, 12) : undefined;
            if (next && far(next, me) > 1) return { do: 'wake', index: next.index, x: next.x, z: next.z };
            if (seen.kite && seen.sinceShot === 0 && crabs.some(c => far(c, me) <= 1)) {
                const gap = (t: CrabTile) => Math.min(...crabs.map(c => far(c, t)));
                const back = SIDES.map(([dx, dz]) => ({ x: me.x + 2 * dx, z: me.z + 2 * dz })).filter(t => far(t, CRAB_BEACH) <= 8)
                    .sort((a, b) => gap(b) - gap(a) || far(a, CRAB_BEACH) - far(b, CRAB_BEACH))[0];
                if (back) return { do: 'back', ...back };
            }
        }
        return { do: 'shoot', index: target.index };
    }
    if (seen.leave) return { do: 'back', x: seen.leave.x, z: seen.leave.z };
    const pile = nearest(me, seen.piles.filter(worth), NEAR_PILE);
    if (pile && !nearest(me, crabs, SHOOT_FROM)) return { do: 'take', x: pile.x, z: pile.z, id: pile.id };
    const awake = nearest(me, crabs, SHOOT_FROM);
    if (awake) return { do: 'shoot', index: awake.index };
    const rock = nearest(me, rocks), last = rock ? undefined : nearest(me, crabs);
    if (last) return { do: 'shoot', index: last.index };
    return rock ? { do: 'wake', index: rock.index, x: rock.x, z: rock.z } : far(me, home) > 3 ? { do: 'back', x: home.x, z: home.z } : { do: 'wait' };
}

export interface CrabCamp { kills: number; shots: number; taken: number; ticks: number; idle: number; /** Ticks past the 3 of the bow: in a fight, and from the last shot at a crab to the first at the next. */ lateInFight: number; lateBetween: number; why: 'goal' | 'stop' | 'arrows' | 'ended' }
/**
 * Longrange gives half of the XP to Defence and shoots each 4 ticks. A few levels of Defence cut the crab's hits by more than half,
 * and each saved Hitpoint is about one tick at the cake stall. `from` is the Ranged level where it starts: an early shot earns less.
 */
export interface CrabDefence { from: number; to: number }
export const crabStyle = (level: { ranged: number; defence: number }, d?: CrabDefence): number =>
    d && level.ranged >= d.from && level.defence < d.to ? LONGRANGE : RAPID;
const RAPID = 1, LONGRANGE = 2;

/** A rock counts as dead after this many ticks beside it with no crab, or without a step on the way to it: water shuts some rocks in. */
const DEAD_ROCK_TICKS = 40, WAKE_TICKS = 5, LOW_QUIVER = 15;
/** One crab can take 100 ticks at a low level, and the way out of the zones takes about 10. */
const LEAVE_ZONES_AT = 850, DEAD_ROCKS = 3, MOST_TAKES = 3;

/** Shoots crabs until `goal` or `stop`, or until no arrow is left. The session's guard eats. */
export async function shootCrabs(s: Session, o: { arrows: readonly number[]; goal: () => boolean; stop: () => boolean; kite?: boolean; defence?: CrabDefence; zones?: IdleZones; field?: CrabField }): Promise<CrabCamp> {
    const field = o.field ?? { ids: CRABS, at: CRAB_BEACH, holds: inCrabField };
    const zones = o.zones ?? new IdleZones(), shut = new Set<CrabTile>();
    let leave: CrabTile | undefined;
    const start = s.tick(), dead = new Map<number, number>();
    const worn = () => s.sdk.getEquipment().find(i => i.slot === 13 && o.arrows.includes(i.id))?.count ?? 0;
    /** Arrows of the pack that join the quiver, or the next kind when the quiver is empty: two small stacks of two kinds change places for ever. */
    const pack = () => { const id = s.sdk.getEquipment().find(i => i.slot === 13)?.id, all = s.sdk.getInventory().filter(i => o.arrows.includes(i.id)); return all.find(i => i.id === id) ?? (worn() === 0 ? o.arrows.map(a => all.find(i => i.id === a)).find(Boolean) : undefined); };
    /** Takes per pile since the last arrow came in: the Iron Man guard refuses a pile that it did not see the account make. */
    const refused = new Map<string, number>(), pileKey = (g: { id: number; x: number; z: number }) => `${g.id} ${g.x},${g.z}`;
    let held = 0;
    const out: CrabCamp = { kills: 0, shots: 0, taken: 0, ticks: 0, idle: 0, lateInFight: 0, lateBetween: 0, why: 'stop' };
    let target: number | undefined, last = '', sentAt = -99, quiver = worn(), shotAt = -99, shotTarget: number | undefined, xp = s.sdk.getSkillXp('Ranged') ?? 0, xpAt = s.tick(), still = 0, was = '', life: number | undefined, styleAt = -99;
    for (;; await waitTicks(s, 1)) {
        const state = s.sdk.getState(), p = state?.player, now = s.tick();
        out.ticks = now - start;
        if (!state || !p) { out.why = 'ended'; return out; }
        life ??= p.lifeId;
        if (p.isDead || p.lifeId !== life) { out.why = 'ended'; return out; }
        if (o.goal()) { out.why = 'goal'; return out; }
        if (o.stop()) return out;
        const style = crabStyle({ ranged: s.sdk.getSkill('Ranged')?.baseLevel ?? 1, defence: s.sdk.getSkill('Defence')?.baseLevel ?? 1 }, o.defence);
        if (state.combatStyle && state.combatStyle.currentStyle !== style && now - styleAt > 5) {
            styleAt = now; last = '';
            await s.direct({ type: 'setCombatStyle', style, reason: 'SDK' });
        }
        const count = worn(), me = { x: p.worldX, z: p.worldZ };
        if (count === quiver - 1) {
            if (out.shots++) out[shotTarget === target ? 'lateInFight' : 'lateBetween'] += Math.max(0, now - shotAt - (style === LONGRANGE ? 4 : 3));
            shotAt = now; shotTarget = target;
        }
        quiver = count;
        const gained = s.sdk.getSkillXp('Ranged') ?? 0;
        if (gained > xp) { xp = gained; xpAt = now; }
        const npcs = (state.nearbyNpcs ?? []).map(n => ({ index: n.index, id: n.id, hp: n.hp, shut: n.reachable === false, x: n.tileX ?? n.x, z: n.tileZ ?? n.z }));
        const crabs = npcs.filter(n => field.ids.has(n.id) && n.hp !== 0 && field.holds(n) && !(o.field && n.shut && n.index !== target)), rocks = npcs.filter(n => CRAB_ROCKS.has(n.id) && inCrabField(n));
        const all = count + s.sdk.getInventory().filter(i => o.arrows.includes(i.id)).reduce((n, i) => n + (i.count ?? 1), 0);
        if (all > held) refused.clear();
        held = all;
        const piles = (state.groundItems ?? []).filter(g => o.arrows.includes(g.id) && field.holds(g) && (refused.get(pileKey(g)) ?? 0) < MOST_TAKES).map(g => ({ id: g.id, x: g.x, z: g.z, count: g.count ?? 1 }));
        if (target !== undefined && !crabs.some(c => c.index === target)) { out.kills++; target = undefined; last = ''; }
        const spare = pack();
        if (spare && (count < LOW_QUIVER || (target === undefined && spare.count > 20))) {
            await equipBatchFastOrBot(s as any, [spare.id], { timeoutTicks: 3, stackIds: new Set([spare.id]) });
            quiver = worn(); last = '';
            continue;
        }
        if (!count && !spare && !piles.length) { out.why = 'arrows'; return out; }
        for (const [index, at] of dead) if (now - at > DEAD_ROCK_TICKS) dead.delete(index);
        if (!o.zones) zones.see(me);
        if (leave && zones.inside(leave, 1)) { leave = undefined; dead.clear(); }
        if (!o.field && target === undefined && (zones.ticks >= LEAVE_ZONES_AT || dead.size >= DEAD_ROCKS)) leave ??= zones.way(me, CRAB_SPOTS.filter(t => !shut.has(t)));
        const step = crabStep({ me, leave, home: field.at, crabs, rocks, piles, target, sinceShot: now - shotAt, kite: o.kite, dead: new Set(dead.keys()) });
        if (now - xpAt > 20 && target !== undefined) { last = ''; xpAt = now; }
        const key = step.do === 'shoot' || step.do === 'wake' ? `${step.do} ${step.index}` : step.do === 'wait' ? 'wait' : `${step.do} ${step.x},${step.z}`;
        const here = `${me.x},${me.z}`;
        still = (step.do === 'wake' || leave) && target === undefined && here === was ? still + 1 : 0;
        was = here;
        if (step.do === 'wake' && still > WAKE_TICKS) { dead.set(step.index, now); still = 0; continue; }
        if (leave && still > WAKE_TICKS) { shut.add(leave); leave = undefined; still = 0; continue; }
        if (step.do === 'wait') out.idle++;
        if (key === last && now - sentAt < 8) continue;
        last = key; sentAt = now;
        if (step.do === 'shoot') {
            target = step.index;
            const op = state.nearbyNpcs?.find(n => n.index === step.index)?.optionsWithIndex?.find(x => /^attack$/i.test(x.text))?.opIndex ?? 2;
            await s.direct({ type: 'interactNpc', npcIndex: step.index, optionIndex: op, reason: 'SDK' });
        } else if (step.do === 'take') {
            out.taken++;
            refused.set(pileKey(step), (refused.get(pileKey(step)) ?? 0) + 1);
            await s.direct({ type: 'pickupItem', x: step.x, z: step.z, itemId: step.id, reason: 'SDK' });
        } else if (step.do === 'back') {
            await s.direct({ type: 'walkTo', x: step.x, z: step.z, running: true, reason: 'SDK' });
        } else if (step.do === 'wake' && far(me, step) > 1) {
            const side = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: step.x + dx!, z: step.z + dz! })).sort((a, b) => far(a, me) - far(b, me))[0]!;
            await s.direct({ type: 'walkTo', ...side, running: true, reason: 'SDK' });
        }
    }
}

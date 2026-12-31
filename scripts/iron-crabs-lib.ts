// The choices of the rock crab trainer (scripts/iron-crabs.ts): which crab next, where to stand to wake one, when to eat.
import { xpForLevel } from '../packages/core/src/xp-curve';

export interface CrabNpc {
    index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; hp: number | null;
    targetIndex: number; inCombat: boolean; optionsWithIndex?: readonly { text: string; opIndex: number }[];
}
type Spot = { x: number; z: number };

/**
 * The east half of the field: 14 of the 34 rocks (server maps m42_58). Five hobgoblins walk about in the west half (m41_58, x 2656 to 2675),
 * and they dealt 261 of the 301 hitpoints that an account with Defence 1 lost there in 1,000 ticks (hosted run 52927706342).
 */
export const CRAB_FIELD = { minX: 2690, maxX: 2722, minZ: 3711, maxZ: 3736, stops: [{ x: 2704, z: 3724 }, { x: 2706, z: 3718 }, { x: 2714, z: 3722 }, { x: 2698, z: 3721 }] };
const ZONE = 21;
/** Spots outside the field for a new area, 13 tiles or so from the rocks. Each has a route from the field: (2684,3704) has none
 * (hosted run 52929857929). */
export const AREA_SPOTS: readonly Spot[] = [{ x: 2706, z: 3700 }, { x: 2690, z: 3698 }, { x: 2726, z: 3704 }];
/** Out of the reach of the crabs, to rest without a meal. */
/** The prayers for Strength. `cost`: the points for one tick, which the server takes for each tick that a prayer is on (prayer.rs2). */
export const STRENGTH_PRAYERS = [{ index: 1, level: 4, factor: 1.05, cost: 3 / 60 }, { index: 4, level: 13, factor: 1.1, cost: 6 / 60 }, { index: 10, level: 31, factor: 1.15, cost: 12 / 60 }] as const;
/** The highest hit with an aggressive style (combat formula of the server: level + 3 + 8, bonus + 64, over 640). */
export const maxHit = (level: number, bonus: number, factor = 1): number => Math.floor(0.5 + (Math.floor(level * factor) + 11) * (bonus + 64) / 640);
/**
 * The prayer for the swings at the present level, or undefined to save the points: they go first to the levels where one point adds
 * the most damage up to the goal. A prayer is on for one tick a swing.
 */
export function swingPrayer(level: number, goal: number, points: number, prayerLevel: number, bonus: number): number | undefined {
    const steps: { level: number; index: number; rate: number; cost: number }[] = [];
    for (let at = level; at < goal; at++) {
        const base = maxHit(at, bonus);
        const swings = (xpForLevel(at + 1) - xpForLevel(at)) / 100 / (base / 2);
        let gain = 0, cost = 0;
        for (;;) {
            const next = STRENGTH_PRAYERS.filter(p => prayerLevel >= p.level && p.cost > cost && maxHit(at, bonus, p.factor) - base > gain)
                .map(p => ({ p, rate: (maxHit(at, bonus, p.factor) - base - gain) / (p.cost - cost) })).sort((a, b) => b.rate - a.rate)[0];
            if (!next) break;
            steps.push({ level: at, index: next.p.index, rate: next.rate, cost: swings * (next.p.cost - cost) });
            gain = maxHit(at, bonus, next.p.factor) - base; cost = next.p.cost;
        }
    }
    steps.sort((a, b) => b.rate - a.rate || a.level - b.level);
    let left = points, found: number | undefined;
    for (const step of steps) {
        if (left <= 0) break;
        left -= step.cost;
        if (step.level === level) found = step.index;
    }
    return found;
}
export const REST_SPOT: Spot = { x: 2690, z: 3698 };
/**
 * A rock wakes only for a player who came into a new area in the last 1,000 ticks (engine Player.ts updateAfkZones): the two last areas
 * count, each 21 by 21 tiles round the tile where the player came in. This follows the same rule.
 */
export class Areas {
    private corners: Spot[] = [];
    private since = -Infinity;
    private known(p: Spot): boolean { return this.corners.some(c => p.x >= c.x && p.x < c.x + ZONE && p.z >= c.z && p.z < c.z + ZONE); }
    /** Reads the tile of the player in this tick. Gives the ticks since he came into a new area. */
    age(me: Spot, tick: number): number {
        if (!this.known(me)) {
            this.corners = [{ x: me.x - 10, z: me.z - 10 }, ...this.corners].slice(0, 2);
            this.since = tick;
        }
        return tick - this.since;
    }
    /** The same count without a look at the player. Between two ticks his tile is that of the picture, which can be one behind, and one
     * such look gave an area that the server did not have: the count was then too low by hundreds of ticks. */
    ticks(tick: number): number { return tick - this.since; }
    /** The nearest spot that is a new area. Two areas count, so one of the three spots always is. */
    fresh(me: Spot): Spot {
        const far = (p: Spot) => Math.max(Math.abs(p.x - me.x), Math.abs(p.z - me.z));
        return AREA_SPOTS.filter(p => !this.known(p)).sort((a, b) => far(a) - far(b))[0] ?? AREA_SPOTS[0]!;
    }
}

/**
 * Waits until the player stands in a new area. A walk ends up to two tiles before its spot, and the player still runs then, so a look
 * in the same tick finds the old area. False when he does not come into one in `ticks`.
 */
export async function cameIntoNewArea(areas: Pick<Areas, 'age'>, at: () => Spot, tick: () => number, wait: () => Promise<unknown>, limit: number, ticks = 6): Promise<boolean> {
    for (let left = ticks; ; left--) {
        if (areas.age(at(), tick()) < limit) return true;
        if (left <= 0) return false;
        await wait();
    }
}

/** The south edge of the field, more than one tile from each spawn. */
export const CRAB_EDGE: Spot = { x: 2698, z: 3713 };
export const inField = (p: Spot, slack = 0): boolean => p.x >= CRAB_FIELD.minX - slack && p.x <= CRAB_FIELD.maxX + slack && p.z >= CRAB_FIELD.minZ - slack && p.z <= CRAB_FIELD.maxZ + slack;

const tile = (n: CrabNpc): Spot => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
export const isCrab = (n: CrabNpc): boolean => /^rock crab$/i.test(n.name);
export const isRock = (n: CrabNpc): boolean => /^rocks$/i.test(n.name);
export const attackOp = (n: CrabNpc): number | undefined => isCrab(n) ? n.optionsWithIndex?.find(o => /^attack$/i.test(o.text))?.opIndex : undefined;

/** The nearest awake crab. One whose hitpoints are lower goes first at the same distance. */
export function pickCrab(npcs: readonly CrabNpc[], reach = 6): CrabNpc | undefined {
    return npcs.filter(n => attackOp(n) !== undefined && n.hp !== 0 && n.distance <= reach && inField(tile(n), 8))
        .sort((a, b) => a.distance - b.distance || (a.hp ?? 50) - (b.hp ?? 50) || a.index - b.index)[0];
}

/**
 * Each rock beside the player woke within one tick in 410 of 410 cases of hosted runs 52957630211, 52957638423 and 52957642483. So after
 * this many ticks beside one the server has shut the field for him, and he leaves for a new area at once.
 */
export const DEAF_TICKS = 4;
/** Without the rocks west of the field: from the spot in the south-west one of them is near, but no way leads to it. */
export const fieldRocks = (npcs: readonly CrabNpc[]): CrabNpc[] => npcs.filter(n => !isRock(n) || inField(tile(n), 2));

/** The tile beside the nearest sleeping rock, on the side of the player. */
export function wakeTile(npcs: readonly CrabNpc[], me: Spot): Spot | undefined {
    const far = (p: Spot) => Math.max(Math.abs(p.x - me.x), Math.abs(p.z - me.z));
    const rock = npcs.filter(n => isRock(n) && inField(tile(n), 8)).map(tile).sort((a, b) => far(a) - far(b) || a.x - b.x || a.z - b.z)[0];
    if (!rock) return undefined;
    return { x: rock.x + Math.sign(me.x - rock.x), z: rock.z + Math.sign(me.z - rock.z) };
}

/**
 * Each crab within reach can take one hitpoint in one tick, the meal lands a tick later, and a crab that wakes behind the player comes on
 * top. With 10 hitpoints or so the line stays low enough that a bite of a cake (4) is not wasted.
 */
export const eatLine = (near: number, max = 99): number => Math.max(3, Math.min(max - 3, Math.max(8, 2 * near + 5)));

/** Strength bonus and ticks a swing of the weapons that the quests and shops of the route can give, by item id (all.obj). */
const WEAPONS: Readonly<Record<number, { strength: number; speed: number }>> = {
    1277: { strength: 5, speed: 4 }, 1279: { strength: 7, speed: 4 }, 1281: { strength: 12, speed: 4 }, 1285: { strength: 17, speed: 4 },
    35: { strength: 25, speed: 5 }, 1325: { strength: 14, speed: 4 }, 1329: { strength: 20, speed: 4 },
};
export const weaponStrength = (id: number | undefined): number => WEAPONS[id ?? -1]?.strength ?? 0;
/** The weapon with the most damage a tick, among the ids that the account carries or wears. */
export function bestWeapon(ids: readonly number[]): number | undefined {
    const rate = (id: number) => (WEAPONS[id]!.strength + 64) / WEAPONS[id]!.speed;
    return ids.filter(id => WEAPONS[id]).sort((a, b) => rate(b) - rate(a))[0];
}

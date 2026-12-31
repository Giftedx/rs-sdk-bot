// The choices of the rock crab trainer (scripts/iron-crabs.ts): which crab next, where to stand to wake one, when to eat.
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
/** Burst of Strength (5%): index 1, a point each 20 ticks. */
export const BURST = { index: 1, factor: 1.05 };
/** The highest hit with an aggressive style (combat formula of the server: level + 3 + 8, bonus + 64, over 640). */
export const maxHit = (level: number, bonus: number, factor = 1): number => Math.floor(0.5 + (Math.floor(level * factor) + 11) * (bonus + 64) / 640);
/** True where the prayer lifts the highest hit by one. At the other levels its points buy nothing. */
export const burstPays = (level: number, bonus: number): boolean => maxHit(level, bonus, BURST.factor) > maxHit(level, bonus);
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
    /** The nearest spot that is a new area. Two areas count, so one of the three spots always is. */
    fresh(me: Spot): Spot {
        const far = (p: Spot) => Math.max(Math.abs(p.x - me.x), Math.abs(p.z - me.z));
        return AREA_SPOTS.filter(p => !this.known(p)).sort((a, b) => far(a) - far(b))[0] ?? AREA_SPOTS[0]!;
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

// The choices of the rock crab trainer (scripts/iron-crabs.ts): which crab next, where to stand to wake one, when to eat.
export interface CrabNpc {
    index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; hp: number | null;
    targetIndex: number; inCombat: boolean; optionsWithIndex?: readonly { text: string; opIndex: number }[];
}
type Spot = { x: number; z: number };

/** The 34 spawns lie in x 2663 to 2719, z 3713 to 3733 (server maps). The stops lead along them when the view holds no rock. */
export const CRAB_FIELD = { minX: 2660, maxX: 2722, minZ: 3711, maxZ: 3736, stops: [{ x: 2675, z: 3718 }, { x: 2675, z: 3728 }, { x: 2704, z: 3724 }, { x: 2706, z: 3718 }] };
/** The two halves of the field, 30 tiles apart. */
export const CRAB_SIDES: readonly Spot[] = [{ x: 2675, z: 3720 }, { x: 2705, z: 3720 }];
const ZONE = 21;
/**
 * A rock wakes only for a player who came into a new area in the last 1,000 ticks (engine Player.ts updateAfkZones): the two last areas
 * count, each 21 by 21 tiles round the tile where the player came in. This follows the same rule.
 */
export class Areas {
    private corners: Spot[] = [];
    private since = -Infinity;
    /** Reads the tile of the player in this tick. Gives the ticks since he came into a new area. */
    age(me: Spot, tick: number): number {
        if (!this.corners.some(c => me.x >= c.x && me.x < c.x + ZONE && me.z >= c.z && me.z < c.z + ZONE)) {
            this.corners = [{ x: me.x - 10, z: me.z - 10 }, ...this.corners].slice(0, 2);
            this.since = tick;
        }
        return tick - this.since;
    }
}
/** The half of the field that the player is not in. */
export const otherSide = (me: Spot): Spot => Math.abs(me.x - CRAB_SIDES[0]!.x) > Math.abs(me.x - CRAB_SIDES[1]!.x) ? CRAB_SIDES[0]! : CRAB_SIDES[1]!;

/** The south edge of the field, more than one tile from each spawn. */
export const CRAB_EDGE: Spot = { x: 2673, z: 3712 };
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
/** The weapon with the most damage a tick, among the ids that the account carries or wears. */
export function bestWeapon(ids: readonly number[]): number | undefined {
    const rate = (id: number) => (WEAPONS[id]!.strength + 64) / WEAPONS[id]!.speed;
    return ids.filter(id => WEAPONS[id]).sort((a, b) => rate(b) - rate(a))[0];
}

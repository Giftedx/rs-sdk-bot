import { expect, test } from 'bun:test';
import { callTile, clickLanding, dropSlots, isBesideTree, knightComes, logChance, nextSwings, OBJ_LOGS, OBJ_WILLOW_LOGS, outOfGuardReach, rankStands, wantsPrayer, TWIN_TREES, WOODCUTTING_SPECIALIST_SUPPLIES } from './woodcutting-specialist';

const NEAR_OAKS = { x: 3117, z: 3242 };

test('the kit fits in the 25 free slots after the junk drop', () => {
    const stackables = new Set([556, 558]);
    const slots = Object.entries(WOODCUTTING_SPECIALIST_SUPPLIES).reduce((n, [id, count]) => n + (stackables.has(Number(id)) ? 1 : count), 0);
    expect(slots).toBeLessThanOrEqual(25);
});

test('the stand between two oaks wins, and the willow stand is one tile from the next willow', () => {
    const oak = rankStands(TWIN_TREES, NEAR_OAKS, 20, 3)[0]!;
    expect(TWIN_TREES.filter(t => t.kind === 'oak' && isBesideTree(oak.x, oak.z, t))).toHaveLength(2);
    const willow = rankStands(TWIN_TREES, { x: 3090, z: 3229 }, 90, 2.5)[0]!;
    expect({ x: willow.x, z: willow.z }).toEqual({ x: 3089, z: 3229 });
});

test('oaks win at level 40 and willows win at level 90', () => {
    expect(rankStands(TWIN_TREES, NEAR_OAKS, 40, 2.5)[0]!.tree.kind).toBe('oak');
    expect(rankStands(TWIN_TREES, { x: 3092, z: 3229 }, 90, 2.5)[0]!.tree.kind).toBe('willow');
});

test('a rune axe always takes an oak log from level 60 and no willow log below level 30', () => {
    expect(logChance('oak', 61)).toBe(1);
    expect(logChance('willow', 29)).toBe(0);
    expect(logChance('willow', 99)).toBeCloseTo(176 / 256, 5);
});

test('the drops keep three normal logs for the knife', () => {
    const inv = [...Array.from({ length: 4 }, (_, slot) => ({ id: OBJ_LOGS, slot })), { id: OBJ_WILLOW_LOGS, slot: 9 }];
    expect(dropSlots(inv)).toEqual([9, 3]);
});

test('the first normal trees are out of reach of the guards and the jail oaks are not', () => {
    expect(outOfGuardReach(3111, 3249)).toBe(true);
    expect(outOfGuardReach(3117, 3242)).toBe(false);
});

test('the beat tells two attackers apart, and an overdue swing keeps its attacker', () => {
    expect(nextSwings([], 100)).toEqual([100]);
    expect(nextSwings([100], 105)).toEqual([105]);
    expect(nextSwings([100], 102)).toEqual([100, 102]);
    expect(nextSwings([100, 102], 107)).toEqual([100, 107]);
    expect(nextSwings([100], 108)).toEqual([108]);
    expect(nextSwings([100], 107, true)).toEqual([105]);
});

test('the prayer is on for the tick of a swing, for an overdue swing, and while no beat is known', () => {
    expect(wantsPrayer([], 100)).toBe(true);
    expect([101, 102, 103, 104, 105].map(t => wantsPrayer([100], t))).toEqual([false, false, false, false, true]);
    expect(wantsPrayer([100], 107)).toBe(true);
    expect([106, 107, 110].map(t => wantsPrayer([102, 105], t))).toEqual([false, true, true]);
});

test('a click ends on the side that the client finds first', () => {
    const middle = { x: 3087, z: 3231, kind: 'willow' as const }, north = { x: 3088, z: 3234, kind: 'willow' as const };
    const blocked = (x: number, z: number) => [middle, north].some(t => x >= t.x && x < t.x + 2 && z >= t.z && z < t.z + 2);
    expect(clickLanding({ x: 3089, z: 3231 }, north, blocked)).toEqual({ x: 3089, z: 3233 });
    expect(clickLanding({ x: 3089, z: 3233 }, middle, blocked)).toEqual({ x: 3088, z: 3233 });
    expect(clickLanding({ x: 3095, z: 3231 }, middle, blocked)).toBeUndefined();
});

test('a tree in the straight way stops the knight', () => {
    const blocked = (x: number, z: number) => x >= 3092 && x <= 3095 && z >= 3220 && z <= 3223 && !(x >= 3094 && z <= 3221);
    expect(knightComes({ x: 3094, z: 3220 }, { x: 3089, z: 3231 }, blocked)).toBe(false);
    expect(knightComes({ x: 3101, z: 3226 }, { x: 3089, z: 3231 }, blocked)).toBe(true);
});

test('the player walks to a tile that the held knight can reach', () => {
    const blocked = (x: number, z: number) => x >= 3092 && x <= 3095 && z >= 3220 && z <= 3223 && !(x >= 3094 && z <= 3221);
    const tile = callTile({ x: 3094, z: 3220 }, { x: 3089, z: 3231 }, blocked, () => true)!;
    expect(knightComes({ x: 3094, z: 3220 }, tile, blocked)).toBe(true);
    expect(callTile({ x: 3094, z: 3220 }, { x: 3089, z: 3231 }, blocked, () => false)).toBeUndefined();
});

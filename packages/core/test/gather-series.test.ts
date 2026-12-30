import { expect, test } from 'bun:test';
import { KILL_SOURCES, USE_SOURCES, gatherPlan, killChanceAt, killSpawns, seriesSpawns } from '../src/gather';

const GOBLIN_MAIL = 288, VIAL = 229, VIAL_OF_WATER = 227;
const inVillage = (t: { x: number; z: number }) => t.x >= 2940 && t.x <= 2970 && t.z >= 3470 && t.z <= 3520;
const lumbridge = { x: 3222, z: 3218, level: 0 }, lumbridgeGoblins = { x: 3250, z: 3240, level: 0 }, faladorWest = { x: 2946, z: 3368, level: 0 };

// goblin.rs2: goblin_drop_table gives goblin mail on 5 of 128 rolls, goblin_village_drop_table (298, 299) on 10.
test('a Goblin Village goblin drops goblin mail at 10 of 128, the other goblins at 5 of 128', () => {
    const tiles = killSpawns(GOBLIN_MAIL);
    const village = tiles.find(inVillage)!;
    const other = tiles.find(t => !inVillage(t))!;
    expect(killChanceAt(GOBLIN_MAIL, village)).toBe(10 / 128);
    expect(killChanceAt(GOBLIN_MAIL, other)).toBe(5 / 128);
    expect(KILL_SOURCES[GOBLIN_MAIL]!.chance).toBe(5 / 128);
});

// IronHaggis plan-29: 100 Lumbridge goblin kills (1,957 ticks) gave 3 goblin mail.
test('three goblin mail from Lumbridge go to the Goblin Village; one mail by the Lumbridge goblins stays there', () => {
    expect(inVillage(seriesSpawns(GOBLIN_MAIL, 3, lumbridge)[0]!)).toBe(true);
    expect(inVillage(seriesSpawns(GOBLIN_MAIL, 1, lumbridgeGoblins)[0]!)).toBe(false);
    expect(inVillage(seriesSpawns(GOBLIN_MAIL, 1, faladorWest)[0]!)).toBe(true);
});

// goblin.rs2: goblin_drop_table gives an air talisman on 1 of 128 rolls, goblin_village_drop_table none.
test('an air talisman comes from the goblins outside the Goblin Village, with kills enough for its chance', () => {
    const air = KILL_SOURCES[1438]!;
    expect(air.chance).toBe(1 / 128);
    expect(1 - (1 - air.chance) ** air.minAttempts!).toBeGreaterThan(0.98);
    const places = seriesSpawns(1438, 1, { x: 3253, z: 3420, level: 0 });
    expect(places.length).toBeGreaterThan(0);
    expect(places.some(inVillage)).toBe(false);
});

test('a kill source with one chance ranks its dense spawns by distance', () => {
    const imps = seriesSpawns(1470, 1, lumbridge);
    expect(imps.length).toBeGreaterThan(0);
    const d = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - lumbridge.x), Math.abs(t.z - lumbridge.z));
    expect(imps.map(d)).toEqual([...imps.map(d)].sort((a, b) => a - b));
});

test('seriesSpawns ranks dense clusters by walk-to + walk-to-destination when dest is supplied (Tourist Trap feathers)', () => {
    const draynor = { x: 3092, z: 3245, level: 0 };
    const shantay = { x: 3304, z: 3123, level: 0 };
    // Without dest, nearest cluster is Falador Farm (west backtrack).
    const nearestOnly = seriesSpawns(314, 50, draynor)[0]!;
    expect(nearestOnly.x).toBeLessThan(3050);
    // With Shantay Pass dest, Lumbridge West chickens (3185..3191, 3277..3279) beat Falador Farm by >100 tiles.
    const onWay = seriesSpawns(314, 50, draynor, shantay)[0]!;
    expect(onWay.x).toBeGreaterThanOrEqual(3180);
    expect(onWay.x).toBeLessThanOrEqual(3235);
    // Goblin Village still wins for 3 goblin mail when heading to Goblin Village.
    expect(inVillage(seriesSpawns(GOBLIN_MAIL, 3, lumbridge, { x: 2956, z: 3512, level: 0 })[0]!)).toBe(true);
});

// water_sources.rs2: a sink or fountain fills an empty vial; a well fills only a bucket.
test('an empty vial fills at a sink or fountain, not at the Rimmington well', () => {
    expect(USE_SOURCES[VIAL_OF_WATER]!.uses).toEqual([VIAL]);
    for (const well of [{ x: 2956, z: 3212, level: 0 }, { x: 2639, z: 3369, level: 0 }]) expect(USE_SOURCES[VIAL_OF_WATER]!.tiles).not.toContainEqual(well);
    // The house of the sink at 2675,3310 has only locked doors.
    expect(USE_SOURCES[1929]!.tiles).not.toContainEqual({ x: 2675, z: 3310, level: 0 });
    // The fountain 4 tiles from the Camelot teleport.
    expect(USE_SOURCES[VIAL_OF_WATER]!.tiles).toContainEqual({ x: 2761, z: 3479, level: 0 });
    expect(USE_SOURCES[1929]!.tiles).toContainEqual({ x: 2956, z: 3212, level: 0 });
    const ardougne = { x: 2655, z: 3283, level: 0 };
    const plan = gatherPlan([{ id: VIAL_OF_WATER, count: 2 }], ardougne, () => [], (id) => (id === VIAL ? 50 : Infinity));
    expect(plan.gathers).toEqual([{ id: VIAL_OF_WATER, count: 2, how: 'use' }]);
    expect(plan.still).toEqual([{ id: VIAL, count: 2 }]);
});

test('a vial of water seller nearer than any water source is still bought', () => {
    const ardougne = { x: 2655, z: 3283, level: 0 };
    const plan = gatherPlan([{ id: VIAL_OF_WATER, count: 2 }], ardougne, () => [], (id) => (id === VIAL_OF_WATER ? 1 : Infinity));
    expect(plan.gathers).toEqual([]);
    expect(plan.still).toEqual([{ id: VIAL_OF_WATER, count: 2 }]);
});

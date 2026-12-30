import { describe, expect, test } from 'bun:test';
import { RIVER_FIRE_LOAD, planRiverFire, riverCooksLeft, riverFireLog, riverFireLogs, riverFirePack, shiloResultLine, shiloTickSplit, shiloWalkRedirect, shiloWalkSteps } from '../src/gather/fishing';
import { xpForLevel } from '../../core/src/xp-curve';

describe('Shilo fishing RESULT', () => {
    test('the tick split counts walks, bank work and fishing; a nested timed call counts once, for the outer part', async () => {
        let now = 0;
        const split = shiloTickSplit(() => now);
        await split.time('walk', async () => { now += 40; });
        await split.time('bank', async () => {
            now += 3;
            await split.time('walk', async () => { now += 5; });
        });
        await split.time('fish', async () => { now += 100; });
        await expect(split.time('bank', async () => { now += 2; throw Error('bank refused'); })).rejects.toThrow('bank refused');
        expect(split.ticks).toEqual({ walk: 40, bank: 10, fish: 100, cook: 0 });
    });

    test('the line names the walk, bank, fish and other ticks of the run', () => {
        const line = shiloResultLine({
            method: 'fly', ok: true, level: 99, banked: 560, bankedByProduct: { 335: 300, 331: 260 }, target: 'L99', trips: 21, ticks: 2821,
            split: { walk: 400, bank: 300, fish: 2000 },
        });
        expect(line).toBe('shilo_fly ok=true level=99 banked=560 trout=300 salmon=260 target=L99 trips=21 ticks=2821 walkTicks=400 bankTicks=300 fishTicks=2000 otherTicks=121');
    });

    test('a run that cooked at the river names the cooked fish, the fires and the cook ticks', () => {
        const line = shiloResultLine({
            method: 'fly', ok: true, level: 99, banked: 0, bankedByProduct: {}, target: 'L99', trips: 3, ticks: 3000,
            split: { walk: 50, bank: 20, fish: 1400 }, river: { cooked: 500, burnt: 12, fires: 30, food: 190, ticks: 1500 },
        });
        expect(line).toEndWith('fishTicks=1400 otherTicks=30 cooked=500 burnt=12 fires=30 food=190 cookTicks=1500');
    });

    test('a failed run keeps its failure after the tick parts', () => {
        const line = shiloResultLine({
            method: 'riverBait', ok: false, level: 40, banked: 0, bankedByProduct: {}, target: 24, trips: 0, ticks: 10,
            split: { walk: 6, bank: 0, fish: 0 }, failure: 'shilo riverBait: feathers exhausted at Fishing 40',
        });
        expect(line).toEndWith('walkTicks=6 bankTicks=0 fishTicks=0 otherTicks=4 failure=shilo riverBait: feathers exhausted at Fishing 40');
    });
});

describe('cooking on a fire beside the Shilo river', () => {
    test('the fire log is the banked log the account holds most of, never the knife reset log', () => {
        // FastHaggis: 151 willow logs from the early Woodcutting rows.
        expect(riverFireLog([{ id: 1511, count: 500 }, { id: 1519, count: 151 }, { id: 1521, count: 9 }], 99)).toBe(1519);
        expect(riverFireLog([{ id: 1511, count: 500 }], 99)).toBeUndefined();
        // Below Firemaking 43 a light can fail.
        expect(riverFireLog([{ id: 1519, count: 151 }], 42)).toBeUndefined();
    });

    test('a load holds no more logs than the fish left to cook need', () => {
        expect(riverCooksLeft(xpForLevel(99))).toBe(0);
        expect(riverCooksLeft(xpForLevel(99) - 1751)).toBe(2);
        // 12 logs would cook packs of 11 to 22 fish, 198 in all.
        expect(riverFireLogs(500, 151, 12)).toBe(12);
        expect(riverFireLogs(198, 151, 12)).toBe(12);
        expect(riverFireLogs(500, 151)).toBe(RIVER_FIRE_LOAD);
        expect(riverFireLogs(22, 151)).toBe(1);
        expect(riverFireLogs(23, 151)).toBe(2);
        expect(riverFireLogs(500, 1)).toBe(1);
        expect(riverFireLogs(0, 151)).toBe(0);
    });

    test('a run that goes on at the river cooks on the log and the tinderbox of its pack, with no bank seen', () => {
        const pack = [{ id: 590, count: 1 }, { id: 1519, count: 1 }, { id: 1511, count: 1 }, { id: 335, count: 1 }];
        expect(riverFirePack(pack, 99, 50)).toBe(1519);
        // The log of the knife reset is no fire log, salmon needs Cooking 25, and without a log the bank gives the next ones.
        expect(riverFirePack(pack.filter(i => i.id !== 1519), 99, 50)).toBeUndefined();
        expect(riverFirePack(pack.filter(i => i.id !== 590), 99, 50)).toBeUndefined();
        expect(riverFirePack(pack, 99, 24)).toBeUndefined();
        expect(riverFirePack(pack, 42, 50)).toBeUndefined();
    });

    test('the fire goes on a tile whose push lands the player beside the spot', () => {
        // The river is north of z 10; the spot is at 5,11 and the player stands at 5,10.
        const water = (x: number, z: number) => z > 10;
        expect(planRiverFire({ x: 5, z: 10 }, { x: 5, z: 11 }, water)).toEqual({ x: 6, z: 10, land: { x: 5, z: 10 } });
        // A refused tile east of the stand: the next best tile is not the stand itself.
        const next = planRiverFire({ x: 5, z: 10 }, { x: 5, z: 11 }, (x, z) => water(x, z) || (x === 6 && z === 10))!;
        expect({ x: next.x, z: next.z }).not.toEqual({ x: 5, z: 10 });
        expect(planRiverFire({ x: 5, z: 10 }, { x: 5, z: 11 }, () => true)).toBeUndefined();
    });
});

test('a walk to the cheapest spot is not sent back to the picker for a spot that costs more', () => {
    const spot = (index: number, x: number, z: number, distance: number) => ({ index, id: 317, name: 'Fishing spot', x, z, distance, reachable: true, optionsWithIndex: [{ text: 'Lure', opIndex: 1 }] });
    const target = spot(1, 2841, 2971, 6), other = spot(2, 2834, 2974, 3);
    const state = { player: { worldX: 2835, worldZ: 2975, level: 0 }, nearbyNpcs: [target, other] } as any;
    const steps: Record<number, number> = { 1: 16, 2: 17 };
    const cost = (n: { index: number }) => steps[n.index]!;
    // The walker's own path is 21 steps long: with it the other spot (17 steps) wins, and the picker returns the target.
    expect(shiloWalkRedirect(state, 'fly', target, 21, cost)).toMatchObject({ index: 2 });
    expect(shiloWalkRedirect(state, 'fly', target, shiloWalkSteps(steps[1], 21), cost)).toBeUndefined();
    expect(shiloWalkSteps(undefined, 21)).toBe(21);
});

test('a fire never burns on the stand tile of any Shilo spot', () => {
    // The ground at the river: row z=2975 is open from x=2831, the row z=2974 is water at the two north spots.
    const water = (_x: number, z: number) => z <= 2974;
    // Beside the spot 2835,2974 the tile west of the player (2834,2975) is the stand tile of the spot 2834,2974.
    const fire = planRiverFire({ x: 2835, z: 2975 }, { x: 2835, z: 2974 }, water)!;
    expect(fire).toMatchObject({ x: 2836, z: 2975, land: { x: 2835, z: 2975 } });
    const next = planRiverFire({ x: 2835, z: 2975 }, { x: 2835, z: 2974 }, (x, z) => water(x, z) || (x === 2836 && z === 2975))!;
    expect(['2834,2975', '2835,2975']).not.toContain(`${next.x},${next.z}`);
});

import { describe, expect, test } from 'bun:test';
import { gateRerunLogin, gateSiteOf, playersIn, siteBox, type RosterRow } from '../../core/src/site-census';
import { objSpawns } from '../../core/src/spawn-index';
import { isContestedWait, shouldWaitOffline } from '../../core/src/wait-offline';
import { LIVE_SERVER } from '../../core/src/websocket-proxy';
import { bonesToKeep, boneYardSpawns, keepWaitOver, mealToDrop, nextYardBone, VISITOR_CLEAR_MS, yardHunterError, yardMeals, YardVisitors, YardWatch, type YardSpawn } from '../src/gather/bone-yard';

const bones = (x: number): YardSpawn => ({ x, z: 0, id: 526, xp: 112.5, respawn: 100 });
const big = (x: number): YardSpawn => ({ x, z: 0, id: 532, xp: 375, respawn: 50 });

describe('bone yard', () => {
    test('the server maps hold 34 bones and 6 big bones', () => {
        const spawns = boneYardSpawns(objSpawns());
        expect(spawns.filter(s => s.id === 526)).toHaveLength(34);
        expect(spawns.filter(s => s.id === 532)).toHaveLength(6);
        expect(spawns.find(s => s.id === 532)).toMatchObject({ xp: 375, respawn: 50 });
    });
    test('a big bone pays a longer run than a small one', () => {
        expect(nextYardBone([bones(4), big(8)], [0, 0], { x: 6, z: 0 }, 0, 2)).toBe(1);
        expect(nextYardBone([bones(2), big(60)], [0, 0], { x: 0, z: 0 }, 0, 2)).toBe(0);
    });
    test('a bone that is not back yet waits', () => {
        expect(nextYardBone([bones(2), bones(10)], [90, 0], { x: 0, z: 0 }, 0, 2)).toBe(1);
        expect(nextYardBone([], [], { x: 0, z: 0 }, 0, 2)).toBe(-1);
    });
    test('the bones of a later quest stay in the pack for the last XP, and one slot waits for the next burial', () => {
        expect([20_000, 7_501, 7_500, 1, 0, -200].map(short => bonesToKeep(25, short))).toEqual([0, 0, 24, 24, 25, 25]);
        expect([20_000, 1, 0].map(short => bonesToKeep(0, short))).toEqual([0, 0, 0]);
        // At the level, a yard that another player empties holds the trip for one respawn time and no longer.
        expect([keepWaitOver(1, 5_000), keepWaitOver(0, 99), keepWaitOver(0, 100), keepWaitOver(-200, 140)]).toEqual([false, false, true, true]);
    });
    test('a trip takes ten meals of all kinds that the bank holds, and a full pack gives a meal for the next bone', () => {
        // One tuna and many salmon in the bank: the live trip that a hunter ended had no meal at all.
        expect(yardMeals({ 361: 1, 329: 40 }, [379, 361, 329], 10)).toEqual([{ id: 361, amount: 1 }, { id: 329, amount: 9 }]);
        expect(yardMeals({}, [379, 361, 329], 10)).toEqual([]);
        const pack = [...Array(24).fill({ id: 526 }), { id: 361 }, { id: 329 }, { id: 329 }, { id: 329 }];
        expect(mealToDrop(pack, [379, 361, 329], 28)).toEqual({ id: 329 });
        expect(mealToDrop(pack.slice(1), [379, 361, 329], 28)).toBeUndefined();
        expect(mealToDrop(Array(28).fill({ id: 526 }), [379, 361, 329], 28)).toBeUndefined();
    });
    test('the respawn cut is learned from a spawn that comes back in view', () => {
        const watch = new YardWatch([big(5)]);
        watch.taken(0, 100);
        expect(watch.due[0]).toBe(135);
        for (let t = 101; t < 134; t++) watch.observe({ x: 0, z: 0 }, t, () => false);
        watch.observe({ x: 0, z: 0 }, 134, () => true);
        expect(watch.scale).toBeCloseTo(0.68);
        watch.taken(0, 200);
        expect(watch.due[0]).toBe(234);
    });
    test('no bone is taken near another player, or for a time after it left', () => {
        const yard = new YardVisitors(0, 'HaggisNew');
        expect(yard.clear(VISITOR_CLEAR_MS - 1, true)).toBe(false);
        expect(yard.clear(VISITOR_CLEAR_MS, true)).toBe(true);
        yard.accept([{ name: 'haggisnew', x: 3229, z: 3741 }, { name: 'Far', x: 3224, z: 3674 }], 70_000);
        expect(yard.clear(70_000, true)).toBe(true);
        yard.accept([{ name: 'Near', x: 3190, z: 3741 }], 80_000);
        expect(yard.clear(100_000, true)).toBe(false);
        expect(yard.clear(80_000 + VISITOR_CLEAR_MS, true)).toBe(true);
    });
    test('a player who can attack stops the trip a run away, and a weak one only in the yard', () => {
        const row = (name: string, x: number, z: number, combat: number): RosterRow => [1, name, x, z, 0, combat];
        const near = (...rows: RosterRow[]) => playersIn(rows, siteBox('bone-yard', 124), new Set(['own']));
        expect(near(row('Killer', 3170, 3650, 126), row('Weak', 3214, 3673, 91), row('Own', 3230, 3740, 126))).toEqual(['Killer']);
        expect(near(row('Weak', 3230, 3740, 40))).toEqual(['Weak']);
        // A weaker account has weaker hunters.
        expect(playersIn([row('Weak', 3214, 3673, 91)], siteBox('bone-yard', 100))).toEqual(['Weak']);
        // The place where the killers stand between two hunts, and Edgeville.
        expect(near(row('Post', 3078, 3640, 126), row('Bank', 3094, 3493, 126))).toEqual([]);
    });
    test('the stop for a hunter waits logged out until the census finds the yard empty', async () => {
        const result = `RESULT fail ${yardHunterError(['Killer'], 124)}`;
        let now = 0;
        const looks: RosterRow[][] = [[[1, 'Killer', 3170, 3650, 0, 126]]];
        const gate = await gateRerunLogin({
            result, account: 'own', server: LIVE_SERVER, owned: () => [], sides: () => [], now: () => now,
            sleep: async ms => { now += ms; }, read: async () => looks.shift() ?? [[1, 'Weak', 3214, 3673, 0, 91]],
        });
        expect([gate?.end, gate?.samples]).toEqual(['clear', 5]);
        expect([gateSiteOf(result, LIVE_SERVER), isContestedWait(result), shouldWaitOffline(result, 0)]).toEqual(['bone-yard', true, 75]);
    });
    test('a dead feed blocks the yard', () => {
        const yard = new YardVisitors(0, 'HaggisNew');
        expect(yard.clear(200_000, false)).toBe(false);
        expect(yard.clear(200_001, true)).toBe(false);
        expect(yard.clear(200_000 + VISITOR_CLEAR_MS, true)).toBe(true);
    });
    test('a spawn that left the view gives no sample', () => {
        const watch = new YardWatch([big(5)]);
        watch.taken(0, 100);
        watch.observe({ x: 50, z: 0 }, 110, () => false);
        watch.observe({ x: 0, z: 0 }, 190, () => true);
        expect(watch.scale).toBe(0.7);
    });
});

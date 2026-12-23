import { describe, expect, test } from 'bun:test';
import { crandorPlankPlan, OUTPOST_PLANKS, outpostPlankPlan, passingShort, passingStopsOn, passingWithdraw } from '../src/quest/passing-stops';
import { needs } from '../src/quest/sweep-needs';
import { presetFor } from '../src/quest/sweep-plan';

const flags = (dragon: string, observatory: string) => [{ name: 'Dragon Slayer', state: dragon }, { name: 'Observatory Quest', state: observatory }];
const NEW = flags('not started', 'not started');
const ON = { QUEST_PASSING_STOPS: '1' };
const BUCKET = 1925, SAND = 1783, GLASS = 1775, PLANK = 960;

describe('passing stops', () => {
    test('a stop takes what quests not yet started need and the account does not own', () => {
        const uses = [{ quest: 'Dragon Slayer', count: 3 }, { quest: 'Observatory Quest', count: 3 }];
        expect(passingShort(NEW, 0, uses)).toBe(6);
        expect(passingShort(NEW, 4, uses)).toBe(2);
        expect(passingShort(NEW, 7, uses)).toBe(0);
        expect(passingShort(flags('complete', 'not started'), 0, uses)).toBe(3);
        expect(passingShort(flags('complete', 'started'), 0, uses)).toBe(0);
        expect(passingShort(null, 0, uses)).toBe(0);
    });

    test('the units are the ones the sweeps of the later quests ask for', () => {
        const kit = (key: string) => needs(presetFor(key), false, key);
        expect(kit('dragon').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(GLASS)).toBe(1);
    });

    test('the outpost walk runs for Dragon Slayer; the Observatory plank there is a spare', () => {
        expect(outpostPlankPlan(NEW, 0)).toEqual({ count: 4, spare: 1 });
        expect(OUTPOST_PLANKS).toHaveLength(4);
        expect(outpostPlankPlan(NEW, 2)).toEqual({ count: 4, spare: 3 });
        expect(outpostPlankPlan(flags('not started', 'complete'), 0)).toEqual({ count: 3, spare: 0 });
        // Planks owned already, or Dragon Slayer done: the Observatory's planks alone come from Crandor or its own sweep.
        expect(outpostPlankPlan(NEW, 3)).toBeNull();
        expect(outpostPlankPlan(flags('complete', 'not started'), 0)).toBeNull();
    });

    test('the Holy Grail sweep withdraws one bucket for the Entrana glass, and only then', () => {
        const bank = [{ id: BUCKET, count: 10 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, ON)).toEqual([{ id: BUCKET, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: SAND, count: 1 }], free: 19 }, ON)).toEqual([{ id: SAND, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, {})).toEqual([]);
        expect(passingWithdraw('merlin', NEW, { pack, bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 5 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack: [{ id: BUCKET, count: 1 }], bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: GLASS, count: 1 }], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', flags('not started', 'complete'), { pack, bank, free: 19 }, ON)).toEqual([]);
    });

    test('Crandor gives the Observatory at most the 2 planks in reach', () => {
        const dragonDone = flags('started', 'not started');
        expect(crandorPlankPlan(dragonDone, 1)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 2)).toBe(1);
        expect(crandorPlankPlan(dragonDone, 0)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 3)).toBe(0);
        expect(crandorPlankPlan(flags('started', 'complete'), 0)).toBe(0);
    });

    test('no stop runs without the plan row flag', () => {
        expect(passingStopsOn({})).toBe(false);
        expect(passingStopsOn(ON)).toBe(true);
    });
});

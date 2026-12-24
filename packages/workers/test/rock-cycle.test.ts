import { describe, expect, test } from 'bun:test';
import { idleCutDue, rockCycle } from '../src/gather/rock-cycle';

const A = { x: 2823, z: 2999 }, B = { x: 2821, z: 3000 }, C = { x: 2823, z: 3002 };

describe('rock-cycle: the opening clock of a contested rock site', () => {
    test('learns the respawn time from the first rock that comes back and orders the next openings', () => {
        const c = rockCycle();
        c.observe([A], 1375);
        c.observe([], 1379);
        c.observe([B], 1380);
        c.observe([], 1384);
        c.observe([C], 1385);
        c.observe([], 1389);
        expect(c.next(1400)).toBeUndefined();
        c.observe([A], 1515);
        expect(c.next(1515)).toEqual({ ...B, due: 1520 });
        c.observe([], 1519);
        c.observe([B], 1520);
        expect(c.next(1521)).toEqual({ ...C, due: 1525 });
        // An opening that did not come stops being the next one.
        expect(c.next(1530)).toEqual({ ...A, due: 1655 });
    });

    test('the cut goes out 2 ticks before a known opening, so the roll lands on its first tick', () => {
        const cuts = (due?: number) => {
            const out: number[] = [];
            let last = -9;
            for (let t = 100; t < 112; t++) if (idleCutDue(t, last, due)) { out.push(t); last = t; }
            return out;
        };
        expect(cuts(110)).toEqual([105, 108, 111]);
        expect(cuts(160)).toEqual([]);
        expect(cuts()).toEqual([100, 103, 106, 109]);
    });
});

import { describe, expect, test } from 'bun:test';
import { TREUS_LONG_DAMAGE, treusCovered, treusNorthLeg, treusReserve, treusSteadyPrayer, treusTopUp, treusTrackFree } from '../src/quest/treus';
import { equipFirstOwned, type QuestPrepHandle } from '../src/quest/prep-utils';

describe('quest food and weapon lists', () => {
    test('the Treus reserve counts the bass and cake that the sweep stages', () => {
        // Bass heals 13 and a whole cake 12 (three bites of 4). MINE_FOOD names neither.
        const pack = [{ id: 365, count: 2 }, { id: 1891, count: 1 }];
        expect(treusReserve(50, pack, true).effective).toBe(50 + 2 * 13 + 12);
    });

    test('the Treus food counts healing and takes the owned pies', () => {
        const pack = [{ id: 329, count: 10 }];
        expect(treusCovered(99, pack)).toBe(false);
        const extra = treusTopUp(99, pack, [{ id: 2327, count: 3 }, { id: 2293, count: 1 }, { id: 995, count: 500 }], 8);
        expect(extra).toEqual([{ id: 2293, count: 1 }, { id: 2327, count: 3 }]);
        expect(treusCovered(99, [...pack, ...extra])).toBe(true);
        expect(treusTopUp(99, pack, [{ id: 2327, count: 3 }], 0)).toEqual([]);
        expect(treusTopUp(99, [{ id: 385, count: 9 }], [{ id: 2327, count: 3 }], 8)).toEqual([]);
        // The lost fight started with 3 sharks and 8 salmon. Owned salmon in free slots carries the longer fight.
        const lost = [{ id: 385, count: 3 }, { id: 329, count: 8 }];
        expect(treusCovered(99, lost)).toBe(true);
        expect(treusTopUp(99, lost, [{ id: 329, count: 40 }], 12, TREUS_LONG_DAMAGE)).toEqual([{ id: 329, count: 7 }]);
    });

    test('the north track of the Treus room is crossed right after an attack', () => {
        expect(treusNorthLeg(2781, 4461, 2787, 4461)).toBe(true);
        expect(treusNorthLeg(2787, 4461, 2781, 4461)).toBe(true);
        // The way up the west side and the push recovery to 2786,4461 stay off the track or must not wait on it.
        expect(treusNorthLeg(2781, 4457, 2781, 4461)).toBe(false);
        expect(treusNorthLeg(2786, 4462, 2786, 4461)).toBe(false);
        expect(treusTrackFree({ animId: -1, hp: 40 })).toBe(false);
        expect(treusTrackFree({ animId: 1435, hp: 40 })).toBe(true);
        expect(treusTrackFree({ animId: -1, hp: 0 })).toBe(true);
        expect(treusTrackFree(undefined)).toBe(true);
    });

    test('equipFirstOwned reports a refused wield as no weapon', async () => {
        const lines: string[] = [];
        const log = console.log;
        console.log = (line: string) => { lines.push(line); };
        try {
            const q = {
                st: () => ({ equipment: [] }),
                inv: () => [{ id: 1329, slot: 0, count: 1 }],
                s: { bot: { equipItem: async () => ({ success: false }) } },
                waitUntil: async (pred: () => boolean) => pred(),
            } as unknown as QuestPrepHandle;
            expect(await equipFirstOwned(q, [1333, 1329])).toBeUndefined();
        } finally {
            console.log = log;
        }
        expect(lines.some(l => l.startsWith('EQUIP_REFUSED {"id":1329'))).toBe(true);
    });
});

test('Protect from Missiles rests only on the tile that no Treus attack reaches', () => {
    const home = { x: 2782, z: 4456 };
    expect(treusSteadyPrayer({ x: 2786, z: 4454 }, home, 40)).toBe(true);
    expect(treusSteadyPrayer(home, home, 40)).toBe(false);
    expect(treusSteadyPrayer({ x: 2786, z: 4454 }, home, 0)).toBe(false);
    expect(treusSteadyPrayer({ x: 2800, z: 4453 }, home, 40)).toBe(false);
});

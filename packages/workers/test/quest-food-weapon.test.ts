import { describe, expect, test } from 'bun:test';
import { treusCovered, treusReserve, treusTopUp } from '../src/quest/treus';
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

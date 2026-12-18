import { describe, expect, test } from 'bun:test';
import { treusReserve } from '../src/quest/treus';
import { equipFirstOwned, type QuestPrepHandle } from '../src/quest/prep-utils';

describe('quest food and weapon lists', () => {
    test('the Treus reserve counts the bass and cake that the sweep stages', () => {
        // Bass heals 13 and a whole cake 12 (three bites of 4). MINE_FOOD names neither.
        const pack = [{ id: 365, count: 2 }, { id: 1891, count: 1 }];
        expect(treusReserve(50, pack, true).effective).toBe(50 + 2 * 13 + 12);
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

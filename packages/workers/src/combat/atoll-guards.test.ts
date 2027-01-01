import { expect, test } from 'bun:test';
import { ATOLL_MIN_TASK, ATOLL_STATUE, atollGuardsPay, GREEGREE, inAtollVillage, MSPEAK_AMULET, prayAtAtollStatue, type AtollGuardsInput } from './atoll-guards';

const ready: AtollGuardsInput = { trip: true, questDone: true, owns: id => id === GREEGREE || id === MSPEAK_AMULET, level: () => 99, casts: 20, left: 30 };

test('the guards need the trip, the quest, both items, the levels, the runes and a task that pays', () => {
    expect(atollGuardsPay(ready)).toBe(true);
    const short: Partial<AtollGuardsInput>[] = [{ trip: false }, { questDone: false }, { owns: id => id === MSPEAK_AMULET }, { casts: 3 }, { left: ATOLL_MIN_TASK - 1 },
        { level: skill => skill === 'Prayer' ? 42 : 99 }, { level: skill => skill === 'Hitpoints' ? 89 : 99 }, { level: skill => skill === 'Magic' ? 30 : 99 }];
    for (const change of short) expect(atollGuardsPay({ ...ready, ...change })).toBe(false);
});

test('the village holds the temple and not the landing', () => {
    expect(inAtollVillage({ worldX: 2797, worldZ: 2793, level: 0 })).toBe(true);
    expect(inAtollVillage({ worldX: 2801, worldZ: 2707, level: 0 })).toBe(false);
    expect(inAtollVillage(undefined)).toBe(false);
});

test('a blocked tile south of the statue does not delay the prayer request', async () => {
    let prayerPoints = 14;
    const requests: number[][] = [];
    const s = {
        tick: () => 997,
        sdk: {
            getState: () => ({ prayers: { prayerPoints } }),
            sendInteractLoc: async (...args: number[]) => { requests.push(args); prayerPoints = 81; },
        },
    } as unknown as Parameters<typeof prayAtAtollStatue>[0];
    await prayAtAtollStatue(s, () => false);
    expect(requests).toEqual([[ATOLL_STATUE.x, ATOLL_STATUE.z, ATOLL_STATUE.id, 1]]);
});

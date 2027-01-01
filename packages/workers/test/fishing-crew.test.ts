import { expect, test } from 'bun:test';
import {
    crewFaults, CrewClock, FISHING_CASTER_RUNES, FISHING_CREW_SUPPLIES, logToLight, nextTryTick, spareSlots,
} from '../src/logistics/fishing-crew';

const LOGS = 1511, OAK = 1521, TINDERBOX = 590;
const asItems = (counts: Readonly<Record<number, number>>) => Object.entries(counts).map(([id, count]) => ({ id: Number(id), count }));

test('oak burns from level 15, and one normal log stays for the knife', () => {
    expect(logToLight(1, 15, 7)).toBe(LOGS);
    expect(logToLight(14, 2, 7)).toBe(LOGS);
    expect(logToLight(15, 15, 7)).toBe(OAK);
    expect(logToLight(15, 15, 0)).toBe(LOGS);
    expect(logToLight(20, 1, 0)).toBeUndefined();
    expect(logToLight(30, 15, 7)).toBeUndefined();
});

test('the next try waits for the pause of the server, and a refused click costs one tick only', () => {
    const miss = { lit: false, logUsed: true, firstTry: false };
    expect(nextTryTick(101, 100, { ...miss, firstTry: true })).toBe(103);
    expect(nextTryTick(101, 100, miss)).toBe(104);
    expect(nextTryTick(101, 100, { ...miss, lit: true, firstTry: true })).toBe(104);
    expect(nextTryTick(101, 100, { ...miss, logUsed: false })).toBe(101);
});

test('the drop takes the spare logs and the items outside the kit, up to the limit', () => {
    const items = [{ id: 314, slot: 0 }, { id: LOGS, slot: 1 }, { id: LOGS, slot: 2 }, { id: OAK, slot: 3 }, { id: TINDERBOX, slot: 4 }];
    expect(spareSlots(items, new Set([314]), 4)).toEqual([2, 3, 4]);
    expect(spareSlots(items, new Set([314, TINDERBOX]), 1)).toEqual([2]);
});

test('the kit and the tinderbox fit in the backpack', () => {
    const slots = Object.entries(FISHING_CREW_SUPPLIES).reduce((n, [id, count]) => n + (Number(id) === 314 ? 1 : count), 1);
    expect(slots).toBeLessThanOrEqual(28);
});

test('a helper without its kit or its level is named before the new account logs in', () => {
    const supplier = asItems(FISHING_CREW_SUPPLIES), runes = asItems(FISHING_CASTER_RUNES);
    expect(crewFaults(supplier, { magic: 90, items: runes })).toEqual([]);
    expect(crewFaults([], { magic: 90, items: runes })).toHaveLength(supplier.length);
    expect(crewFaults(supplier, { magic: 89, items: [] })).toHaveLength(runes.length + 1);
});

test('the clock of the crew never goes back', () => {
    const clock = new CrewClock();
    clock.set('quest-done');
    clock.set('traded');
    expect(clock.reached('caroline')).toBe(true);
    expect(clock.reached('river')).toBe(false);
});

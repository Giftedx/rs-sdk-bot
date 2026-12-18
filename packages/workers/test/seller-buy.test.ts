import { expect, test } from 'bun:test';
import { sellerBuy } from '../src/quest/sweep-travel';
import { nearest, USE_SOURCES } from '../../core/src/gather/sources';

test('a seller buy goes to the nearest seller and keeps every other seller as an alt', () => {
    // Live HaggisIron plan-66: the potion step tried only Aemad (0 vials) and then farmed chaos druids. From the Brimhaven
    // agility arena, Jiminua's Jungle Store is the nearest vial of water seller, and Aemad is an alt.
    const b = sellerBuy(227, 2, { x: 2809, z: 3193, level: 0 })!;
    expect(b).toMatchObject({ id: 227, name: 'Vial of water', count: 2, npc: 'Jiminua', tile: { x: 2767, z: 3122, level: 0 } });
    expect(b.alts!.map(a => a.npc)).toContain('Aemad');
    // From Ardougne, Aemad is first and Jiminua an alt.
    const ardy = sellerBuy(227, 2, { x: 2616, z: 3332, level: 0 })!;
    expect(ardy.npc).toBe('Aemad');
    expect(ardy.alts!.map(a => a.npc)).toContain('Jiminua');
});

test('an empty vial fills at an East Ardougne sink 21 tiles from the north bank', () => {
    // The Agility potion step fills banked empty vials (229) there before any shop or druid trip.
    const src = USE_SOURCES[227]!;
    expect(src.uses).toEqual([229]);
    const [sink] = nearest(src.tiles, { x: 2616, z: 3332, level: 0 });
    expect(Math.max(Math.abs(sink!.x - 2616), Math.abs(sink!.z - 3332))).toBeLessThanOrEqual(21);
});

test('no seller buy for a count of 0 or an item that no shop sells', () => {
    expect(sellerBuy(227, 0, { x: 2809, z: 3193, level: 0 })).toBeNull();
    expect(sellerBuy(4151, 1, { x: 2809, z: 3193, level: 0 })).toBeNull(); // abyssal whip
});

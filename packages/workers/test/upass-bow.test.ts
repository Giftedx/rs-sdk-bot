import { expect, test } from 'bun:test';
import { bridgeBow, ibanCollapse, templeSpace, withOwnedBridgeBow } from '../src/quest/upass-bow';

test('only the confirmed Iban cutscene locks temple inputs, ending immediately on landing', () => {
    const player = { worldX: 2140, worldZ: 4647, level: 1 };
    const gameMessages = [{ type: 0, tick: 100, text: 'You throw the doll of Iban into the pit...' }];
    expect(ibanCollapse({ player }, 100)).toBe(false);
    expect(ibanCollapse({ player, gameMessages }, 116)).toBe(true);
    expect(ibanCollapse({ player, gameMessages }, 121)).toBe(false);
    expect(ibanCollapse({ player: { ...player, level: 0 }, gameMessages }, 117)).toBe(false);
});

test('temple reserves room for the last gauntlets and both altar rewards after wearing robes', () => {
    const pack = [995,555,1486,590,1925,2331,1385,2331,2295,1492,423,2487,1035,1033,1153,426,329,329,329,329,329,329,329,329,329,428,861,1191].map(id => ({ id }));
    expect(templeSpace(pack, 1)).toBe(1);
    expect(templeSpace(pack.filter(i => i.id !== 1486), 1)).toBe(0);
    expect(templeSpace([...pack.slice(2), { id: 554 }, { id: 560 }], 3)).toBe(1);
});

test('Underground Pass stages an owned bow in place of the shop shortbow', () => {
    const base = new Map([[841, 1], [884, 5]]);
    // A yew shortbow in the bank at Ranged 99: no shortbow to buy.
    const out = withOwnedBridgeBow(base, [{ id: 857, count: 1 }], 99);
    expect(out.has(841)).toBe(false);
    expect(out.get(857)).toBe(1);
    expect(out.get(884)).toBe(5);
    // An owned shop shortbow, or no bow the Ranged level allows, keeps the need.
    expect(withOwnedBridgeBow(base, [{ id: 841, count: 1 }, { id: 861, count: 1 }], 99).get(841)).toBe(1);
    expect(withOwnedBridgeBow(base, [{ id: 861, count: 1 }], 30).get(841)).toBe(1);
});

test('the bridge shot takes the best held bow the Ranged level allows', () => {
    const held = new Set([841, 857, 861]);
    expect(bridgeBow(id => held.has(id), 99)).toBe(861);
    expect(bridgeBow(id => held.has(id), 45)).toBe(857);
    expect(bridgeBow(() => false, 99)).toBeUndefined();
});

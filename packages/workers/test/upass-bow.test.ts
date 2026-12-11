import { expect, test } from 'bun:test';
import { bridgeBow, withOwnedBridgeBow } from '../src/quest/upass-bow';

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

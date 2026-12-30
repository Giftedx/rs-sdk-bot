import { expect, test } from 'bun:test';
import { BRIDGE_ARROWS, bridgeBow, emptyBowSwap, ibanCollapse, ROPE_MISS_RE, shootBridge, SURE_PASS_ROLL_LEVEL, templeSpace, withOwnedBridgeBow, withSpareBridgeArrows } from '../src/quest/upass-bow';
import { withExitRunes, withPassBow } from '../src/quest/sweep-plan';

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

test('a Ranged level that can miss the rope takes spare owned arrows', () => {
    const base = new Map([[884, 2]]);
    expect(withSpareBridgeArrows(base, [{ id: 884, count: 40 }], SURE_PASS_ROLL_LEVEL - 1).get(884)).toBe(BRIDGE_ARROWS);
    // Never a need above the owned arrows and the quest's own need, so nothing is bought for the spares.
    expect(withSpareBridgeArrows(base, [{ id: 884, count: 3 }], 1).get(884)).toBe(3);
    expect(withSpareBridgeArrows(base, [], 1).get(884)).toBe(2);
    expect(withSpareBridgeArrows(base, [{ id: 884, count: 40 }], SURE_PASS_ROLL_LEVEL).get(884)).toBe(2);
    // Live WeeHaggis went on at stage 11 with one arrow left, and only the second crossing was ahead.
    expect(withSpareBridgeArrows(base, [{ id: 884, count: 1 }], 99, 11).get(884)).toBe(1);
    expect(withSpareBridgeArrows(base, [{ id: 884, count: 1 }], 99, 10).get(884)).toBe(2);
    // A stage past the bridges needs no arrow.
    expect(withSpareBridgeArrows(new Map(), [{ id: 884, count: 40 }], 1).has(884)).toBe(false);
});

test('a bow with no arrow left gives its place to the melee weapon', () => {
    const bow = { id: 861, slot: 3 }, arrows = { id: 884, slot: 13 };
    expect(emptyBowSwap([bow, arrows], [{ id: 1333 }], 1333)).toBeUndefined();
    expect(emptyBowSwap([bow], [{ id: 1333 }], 1333)).toBe(1333);
    expect(emptyBowSwap([bow], [{ id: 884 }, { id: 1333 }], 1333)).toBe(884);
    expect(emptyBowSwap([bow], [], undefined)).toBe('unwield');
    // A melee weapon in the hand needs no arrow.
    expect(emptyBowSwap([{ id: 1333, slot: 3 }], [], undefined)).toBeUndefined();
});

test('the sure level is the first one whose stat_random(level, 160, 300) cannot fail', () => {
    // PlayerOps.ts STAT_RANDOM: the roll passes when this value is above a number from 0 to 255.
    const value = (level: number) => Math.floor(160 * (99 - level) / 98) + Math.floor(300 * (level - 1) / 98) + 1;
    expect(value(SURE_PASS_ROLL_LEVEL)).toBeGreaterThanOrEqual(256);
    expect(value(SURE_PASS_ROLL_LEVEL - 1)).toBeLessThan(256);
    expect(ROPE_MISS_RE.test('The arrow just misses the rope.')).toBe(true);
});

test('each miss of the bridge rope lights a new arrow', async () => {
    const seen: string[] = [];
    let across = false;
    const ops = { across: () => across, light: async (n: number) => { seen.push(`light ${n}`); }, shoot: async () => { seen.push('shoot'); across = seen.length === 6; } };
    expect(await shootBridge(ops)).toBe(3);
    expect(seen).toEqual(['light 1', 'shoot', 'light 2', 'shoot', 'light 3', 'shoot']);
    expect(await shootBridge(ops)).toBe(0);
});

test('the magic shortbow does the kills of the pass when the account owns no strong melee weapon', () => {
    const base = new Map([[841, 1], [884, 5], [590, 1]]);
    const level = (l: Record<string, number>) => (k: string) => l[k] ?? 1;
    // The account of the next run at this row: Attack 81, Strength 80, Ranged 73, a mithril scimitar.
    const next = level({ Attack: 81, Strength: 80, Defence: 78, Ranged: 73 });
    const owned = [{ id: 861, count: 1 }, { id: 884, count: 789 }, { id: 1329, count: 1 }];
    expect(Object.fromEntries(withPassBow(base, owned, next))).toEqual({ 861: 1, 884: 220, 590: 1 });
    // A rune scimitar does more damage. A small stack stays for the later rows.
    expect(withPassBow(base, [...owned, { id: 1333, count: 1 }], next)).toEqual(base);
    expect(withPassBow(base, [owned[0]!, { id: 884, count: 149 }, owned[2]!], next)).toEqual(base);
    // The camp with the baby dragons leaves 73 to 191 iron arrows. The bow takes 140, and 10 keep it in the hand.
    for (const [count, kit] of [[230, 220], [190, 190], [150, 150]] as const) expect(withPassBow(base, [owned[0]!, { id: 884, count }, owned[2]!], next).get(884)).toBe(kit);
    expect(withPassBow(base, owned, level({ Attack: 81, Strength: 80, Ranged: 49 }))).toEqual(base);
});

test('Underground Pass takes the runes of the Ardougne Teleport from the bank, and never needs them', () => {
    const base = new Map([[884, 5]]), exit = withExitRunes(base, new Map(), 'upass', 51);
    expect(exit.base).toEqual(base);
    expect(Object.fromEntries(exit.food)).toEqual({ 563: 2, 555: 2 });
    expect(withExitRunes(base, new Map(), 'upass', 50).food.size).toBe(0);
});

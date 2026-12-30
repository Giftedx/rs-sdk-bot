import { expect, test } from 'bun:test';
import { presetFor } from '../src/quest/sweep-plan';
import { biohazardMissingGowns, blackknightNeedsHelm, COINS, inGuidorsRoom, needs, PRINCE_BEER_LOW_COMBAT, PRINCE_BEER_MIN, PRINCE_BEER_SAFE_ATTACK, PRINCE_BEER_SAFE_COMBAT, princeBeerTarget, vikingNeedsBeer, withOwnedCrestMoulds } from '../src/quest/sweep-needs';
import { vampireHasBeerOrCoins } from '../../../scripts/generated/quest-vampire';

test('Family Crest stages no moulds: the quest buys them from Dommik on its own Al Kharid visit', () => {
    const preset = presetFor('crest');
    expect((preset.inventory ?? []).some(i => i.id === 1592)).toBe(true);
    const crest = new Map([...needs(preset, false, 'crest'), ...needs(preset, true, 'crest')]);
    expect(crest.has(1592)).toBe(false);
    expect(crest.has(1597)).toBe(false);
    // The rest of the jewellery kit is still staged.
    expect(crest.get(2365)).toBeGreaterThan(0);
    expect(crest.get(1603)).toBeGreaterThan(0);
});

test('Family Crest stages the moulds the account owns and leaves the others to Dommik', () => {
    const base = new Map([[2365, 1]]);
    const staged = withOwnedCrestMoulds(base, [{ id: 1592, count: 1 }, { id: 1597, count: 0 }]);
    expect(staged.get(1592)).toBe(1);
    expect(staged.has(1597)).toBe(false);
    expect(staged.get(2365)).toBe(1);
    expect(base.has(1592)).toBe(false);
});

test('Biohazard stages 20 coins for the priest gowns of the Fancy dress shop and 20 for the toll gate of Al Kharid', () => {
    const preset = presetFor('biohazard');
    expect((preset.inventory ?? []).some(i => i.id === 426)).toBe(true);
    expect((preset.inventory ?? []).some(i => i.id === 428)).toBe(true);
    const base = needs(preset, false, 'biohazard');
    const food = needs(preset, true, 'biohazard');
    expect(base.has(426)).toBe(false);
    expect(base.has(428)).toBe(false);
    // The preset holds the two ship fares. From the Al Kharid bank the glider to Ardougne is behind the toll gate (10 coins a
    // crossing), and with 20 coins less the account stood at the shop with 4 coins for the second gown at 6.
    expect(base.get(COINS)).toBe((preset.coins ?? 0) + 40);
    expect(food.get(563)).toBe(4);
    expect(food.get(555)).toBe(4);
    expect(biohazardMissingGowns(() => false, () => false)).toEqual([426, 428]);
    expect(biohazardMissingGowns(id => id === 426, id => id === 428)).toEqual([]);
    expect(biohazardMissingGowns(id => id === 428, () => false)).toEqual([426]);
});

test("the fancy dress shop is as far east as Guidor's room and is not the room", () => {
    expect(inGuidorsRoom({ x: 3283, z: 3396 })).toBe(false);
    expect(inGuidorsRoom({ x: 3282, z: 3382 })).toBe(false);
    for (const at of [{ x: 3283, z: 3382 }, { x: 3283, z: 3380 }, { x: 3286, z: 3384 }]) expect(inGuidorsRoom(at)).toBe(true);
});

test('Vampire Slayer stages 2 coins instead of pre-quest Barbarian Village beer (bought from Jolly Boar bartender)', () => {
    const preset = presetFor('vampire');
    expect((preset.inventory ?? []).some(i => i.id === 1917)).toBe(true);
    const base = needs(preset, false, 'vampire');
    expect(base.has(1917)).toBe(false);
    expect(base.get(2347)).toBe(1);
    expect(base.get(1550)).toBe(1);
    expect(base.get(COINS)).toBe(2);
    expect(vampireHasBeerOrCoins(true, 0)).toBe(true);
    expect(vampireHasBeerOrCoins(false, 2)).toBe(true);
    expect(vampireHasBeerOrCoins(false, 1)).toBe(false);
});

test('Prince Ali Rescue stages +10 coins instead of pre-quest Barbarian Village beers (bought at Rusty Anchor Inn)', () => {
    const preset = presetFor('prince');
    expect((preset.inventory ?? []).filter(i => i.id === 1917).length).toBe(5);
    const base = needs(preset, false, 'prince');
    expect(base.has(1917)).toBe(false);
    expect(base.get(COINS)).toBe((preset.coins ?? 0) + 10);
    // Remaining quest items stay staged.
    expect(base.get(1759)).toBe(3);
    expect(base.get(954)).toBe(1);
    expect(princeBeerTarget(PRINCE_BEER_SAFE_ATTACK, 10)).toBe(PRINCE_BEER_MIN);
    expect(princeBeerTarget(1, PRINCE_BEER_SAFE_COMBAT)).toBe(PRINCE_BEER_MIN);
    expect(princeBeerTarget(PRINCE_BEER_SAFE_ATTACK - 1, PRINCE_BEER_SAFE_COMBAT - 1)).toBe(PRINCE_BEER_LOW_COMBAT);
});

test("Black Knights' Fortress stages +35 coins instead of pre-quest Peksa bronze med helm (bought on the way north)", () => {
    const preset = presetFor('blackknight');
    expect((preset.inventory ?? []).some(i => i.id === 1139)).toBe(true);
    expect((preset.inventory ?? []).some(i => i.id === 1101)).toBe(true);
    const base = needs(preset, false, 'blackknight');
    expect(base.has(1139)).toBe(false);
    expect(base.get(1101)).toBe(1);
    expect(base.get(1965)).toBe(1);
    expect(base.get(COINS)).toBe((preset.coins ?? 0) + 35);
    expect(blackknightNeedsHelm(() => false, () => false)).toBe(true);
    expect(blackknightNeedsHelm(id => id === 1139, () => false)).toBe(false);
    expect(blackknightNeedsHelm(() => false, id => id === 1139)).toBe(false);
});

test("The Fremennik Trials stages +2 coins instead of pre-quest Barbarian Village beer (bought at Forester's Arms)", () => {
    const preset = presetFor('viking');
    expect((preset.inventory ?? []).some(i => i.id === 1917)).toBe(true);
    const base = needs(preset, false, 'viking');
    expect(base.has(1917)).toBe(false);
    expect(base.get(1965)).toBe(1);
    expect(base.get(1942)).toBe(1);
    expect(base.get(1957)).toBe(1);
    expect(base.get(383)).toBe(1);
    const presetCoins = (preset.coins ?? 0) + (preset.inventory ?? []).filter(i => i.id === COINS).reduce((n, i) => n + i.count, 0);
    expect(base.get(COINS)).toBe(presetCoins + 2);
    expect(vikingNeedsBeer(() => false)).toBe(true);
    expect(vikingNeedsBeer(id => id === 1917)).toBe(false);
    expect(vikingNeedsBeer(id => id === 3713)).toBe(false);
});

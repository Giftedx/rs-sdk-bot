import { expect, test } from 'bun:test';
import { KNIGHT_COINS_PER_TICK, openRowSweeps, rowCoinFarm, type AccountView } from './plan-row-live';
import { planRowInfo } from './plan-stages';
import { stageSupply, supplyCoinShort } from './stage-supply';

// IronHaggis XP at the plan-44 receipt, the state that plan-45 started from.
const SKILLS = {
    Attack: 2554875, Defence: 1413750, Strength: 2492125, Hitpoints: 1351075, Ranged: 26975, Prayer: 341262,
    Magic: 129700, Cooking: 146180, Thieving: 2985027,
};
const DEATH = 560, FIRE = 554, LAW = 563;
const ALL_DRAINED = (_npc: number, item: number) => item === DEATH;

test('plan-45: the stage start names the 9 death runes that the horror sweep failed to buy, with every seller drained', () => {
    // plan-44 STAGE_STATE: Death rune 31, Fire rune 202, Coins 3,171. plan-45 log:80 "bought 0 of 9 Death rune from 3
    // sellers"; SHOP_SEEN Betty, Magic Store owner and Aubury with Death rune 0.
    const owned = new Map([[DEATH, 31], [FIRE, 202]]);
    const s = stageSupply(['horror', 'viking', 'misc', 'ikov'], SKILLS, id => owned.get(id) ?? 0, 3171, ALL_DRAINED);
    const death = s.items.find(i => i.id === DEATH)!;
    expect(death).toMatchObject({ name: 'Death rune', owned: 31, short: 9, sold: true, drained: true });
    expect(death.need).toBe(40);
    expect(s.items[0]!.short).toBeGreaterThanOrEqual(9);
    expect(s.items.find(i => i.id === FIRE)).toMatchObject({ short: 0, drained: false });
    expect(s.coins.held).toBe(3171);
});

test('regicide counts its 5 law runes; a held stock leaves no shortfall and adds no coins', () => {
    const none = stageSupply(['regicide'], SKILLS, () => 0, 0, () => false);
    expect(none.items.find(i => i.id === LAW)).toMatchObject({ need: 5, short: 5, sold: true, drained: false });
    const held = stageSupply(['regicide'], SKILLS, id => (id === LAW ? 5 : 0), 0, () => false);
    expect(held.items.find(i => i.id === LAW)!.short).toBe(0);
    // The 5 law runes are worth 40 each: holding them takes 200 coins off the floor.
    expect(none.coins.floor - held.coins.floor).toBe(200);
});

test('the coin floor counts the preset coins and the lacking shop items at their value', () => {
    // Mort'ton's preset carries 4,000 coins; the vials of water are worth 2 each.
    const s = stageSupply(['mortton'], SKILLS, () => 0, 0, () => false);
    expect(s.coins.floor).toBeGreaterThanOrEqual(4000);
    expect(s.items.find(i => i.id === 227)).toMatchObject({ need: 2, short: 2, sold: true });
    expect(supplyCoinShort(s)).toBe(s.coins.floor);
    expect(supplyCoinShort({ ...s, coins: { held: s.coins.floor + 1, floor: s.coins.floor } })).toBe(0);
});

const view = (coins: number, thieving: number, complete: string[] = []): AccountView => ({
    skills: { ...SKILLS, Thieving: thieving }, completeQuests: new Set(complete.map(q => q.toLowerCase())), coins,
});

test('the knight farm covers the sweeps\' coin floor only with Thieving at 99', () => {
    expect(rowCoinFarm(0, 5000, view(3171, 2985027))).toEqual({
        text: `scripts/aio-skiller.ts thieving knights TICKS=${Math.ceil(1829 / KNIGHT_COINS_PER_TICK)}`, short: 1829,
    });
    expect(rowCoinFarm(0, 5000, view(3171, 500000))).toBeNull();
    expect(rowCoinFarm(0, 3000, view(3171, 2985027))).toBeNull();
    // The row's own cost still fails without Thieving 99, as before.
    expect(rowCoinFarm(4000, 0, view(3171, 500000))).toEqual({ error: 'row needs 829 more coins and Thieving is below 99' });
    expect(rowCoinFarm(0, 5000, null)).toBeNull();
});

test('a complete quest takes no part in the stage count', () => {
    const info = planRowInfo('plan-34-qp-mid-skilling');
    if (!info || 'gap' in info.spec) throw new Error('plan-34 has no row');
    expect(openRowSweeps(info.spec.steps, view(0, 0))).toEqual(['elemental', 'chompybird', 'totem', 'scorpion', 'zanaris', 'junglepotion', 'tbwt']);
    expect(openRowSweeps(info.spec.steps, view(0, 0, ['Elemental Workshop', 'Jungle Potion']))).toEqual(['chompybird', 'totem', 'scorpion', 'zanaris', 'tbwt']);
});

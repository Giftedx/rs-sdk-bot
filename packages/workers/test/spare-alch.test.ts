import { expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { objPack } from '../../core/src/obj-pack';
import { itemMagicRecipe } from '../src/bank-artisan/magic';
import { affordableNatures, SPARE_ALCH_ITEMS, spareAlchPlan, type SpareAlchView } from '../src/market/spare-alch';
import { loadItems } from '../../knowledge/src/runtime-catalog';

const xp99 = xpForLevel(99);
const SKILLS = ['Magic', 'Mining', 'Runecraft', 'Smithing', 'Woodcutting', 'Firemaking', 'Fletching', 'Ranged'];
// The stock of live DeadHaggis at the end of rc-fire-yanille.
const view = (o: { coins?: number; own?: [number, number][]; skills?: Record<string, number>; quests?: string[] } = {}): SpareAlchView => ({
    skills: { ...Object.fromEntries(SKILLS.map(k => [k, xp99])), ...o.skills },
    completeQuests: new Set(o.quests ?? ['underground pass', 'regicide']),
    coins: o.coins ?? 346,
    ownedCounts: new Map<number, number>([[554, 14_762], ...SPARE_ALCH_ITEMS.map(i => [i.id, 1] as [number, number]), ...(o.own ?? [])]),
});

test('the costs match the item catalog', () => {
    const cost = new Map(loadItems().map(i => [i.id, i.cost]));
    for (const i of SPARE_ALCH_ITEMS) expect([i.name, cost.get(i.id)]).toEqual([i.name, i.cost]);
});

test('each item has a High Alchemy recipe of one nature and five fire runes', () => {
    for (const i of SPARE_ALCH_ITEMS) {
        expect(itemMagicRecipe('high-alch', objPack().get(i.id)!)).toMatchObject({ target: i.id, inputs: { 554: 5, 561: 1, [i.id]: 1 } });
    }
});

test('the spare gear covers the Slayer budget, so the row needs no knight farm', () => {
    const plan = spareAlchPlan(view(), 55_000 - 346)!;
    expect(plan.items.slice(0, 3)).toEqual([1409, 1275, 1359]);
    expect(plan.gain).toBeGreaterThanOrEqual(55_000 - 346);
    expect(plan.atStore).toBe(true);
});

test('the plan stops at the shortfall and takes the dearest item first', () => {
    expect(spareAlchPlan(view(), 20_000)!.items).toEqual([1409]);
});

test('gear that a later row can need stays banked', () => {
    expect(spareAlchPlan(view({ skills: { Mining: 0 } }), 60_000)!.items).not.toContain(1275);
    expect(spareAlchPlan(view({ quests: ['underground pass'] }), 60_000)!.items).not.toContain(1409);
});

test('held nature runes need no store', () => {
    expect(spareAlchPlan(view({ own: [[561, 1]], coins: 0 }), 20_000)).toEqual({ items: [1409], gain: 25_500, natures: 1, atStore: false });
});

test('no plan without a gain that pays, coins for the runes, fire runes or the spell', () => {
    expect(spareAlchPlan(view(), 0)).toBeNull();
    expect(spareAlchPlan(view({ own: [[1409, 0], [1275, 0], [1359, 0]] }), 55_000)).toBeNull();
    expect(spareAlchPlan(view({ coins: 200 }), 55_000)).toBeNull();
    expect(spareAlchPlan(view({ own: [[554, 4]] }), 55_000)).toBeNull();
    expect(spareAlchPlan(view({ skills: { Magic: xp99 - 1 } }), 55_000)).toBeNull();
});

test('a short shelf or few coins still buy the rune of the dearest item', () => {
    expect(affordableNatures(6, 1000, 20, 346)).toBe(6);
    expect(affordableNatures(6, 56, 120, 346)).toBe(2);
    expect(affordableNatures(6, 1, 120, 120)).toBe(1);
    expect(affordableNatures(6, 0, 120, 346)).toBe(0);
    expect(affordableNatures(6, 10, 120, 119)).toBe(0);
});

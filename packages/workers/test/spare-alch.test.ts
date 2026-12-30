import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { xpForLevel } from '../../core/src/xp-curve';
import { objPack } from '../../core/src/obj-pack';
import { itemMagicRecipe } from '../src/bank-artisan/magic';
import { affordableNatures, fightChaos, fightRunesShort, GUILD_TRAVEL_LAWS, guildAffordable, guildAlchPlan, guildBankAfter, guildElementShelf, guildOrderFrom, guildLawsTooFew, guildLawTicks, guildMissingCoins, guildRunesCost, guildRunesOrder, guildRunesShort, pickaxeSaleNear, SPARE_ALCH_ITEMS, spareGear, spareGearCounts, spareAlchPlan, type SpareAlchView, wornSpareGear } from '../src/market/spare-alch';
import { lundailShelfCost } from '../src/market/lundail-shelf';
import { loadItems } from '../../knowledge/src/runtime-catalog';

const xp99 = xpForLevel(99);
const SKILLS = ['Magic', 'Mining', 'Runecraft', 'Smithing', 'Woodcutting', 'Firemaking', 'Fletching', 'Ranged', 'Slayer', 'Prayer'];
// The stock of live DeadHaggis at the end of rc-fire-yanille.
const view = (o: { coins?: number; own?: [number, number][]; skills?: Record<string, number>; quests?: string[] } = {}): SpareAlchView => ({
    skills: { ...Object.fromEntries(SKILLS.map(k => [k, xp99])), ...o.skills },
    completeQuests: new Set(o.quests ?? ['underground pass', 'regicide', 'legends quest']),
    coins: o.coins ?? 346,
    ownedCounts: new Map<number, number>([[554, 14_762], [1287, 1], ...SPARE_ALCH_ITEMS.map(i => [i.id, 1] as [number, number]), ...(o.own ?? [])]),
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
    expect(plan.items.slice(0, 3)).toEqual([1409, 1275, 1231]);
    expect(plan.gain).toBeGreaterThanOrEqual(55_000 - 346);
    expect(plan.atStore).toBe(true);
});

test('the guild visit takes off the worn dagger that no later row needs, and nothing before Slayer 99', () => {
    const v = view();
    expect(wornSpareGear([1169, 1231, 1540, 3105], v)).toEqual([1231]);
    expect(wornSpareGear([1231], view({ skills: { Slayer: xp99 - 1 } }))).toEqual([]);
});

test('the guild visit sells the dagger beside the adamant sword that stays', () => {
    const own = (id: number) => id === 1231 || id === 1287 ? 1 : 0;
    expect(guildAlchPlan(own, spareGear({ ...view(), ownedCounts: spareGearCounts(own) }))).toEqual([{ id: 1231, name: 'Dragon dagger(p)', count: 1 }]);
    const alone = (id: number) => id === 1231 ? 1 : 0;
    expect(spareGear({ ...view(), ownedCounts: spareGearCounts(alone) })).toEqual([]);
});

test('the plan stops at the shortfall and takes the dearest item first', () => {
    expect(spareAlchPlan(view(), 20_000)!.items).toEqual([1409]);
});

test('gear that a later row can need stays banked', () => {
    expect(spareAlchPlan(view({ skills: { Mining: 0 } }), 60_000)!.items).not.toContain(1275);
    expect(spareAlchPlan(view({ quests: ['underground pass'] }), 60_000)!.items).not.toContain(1409);
    // The dragon dagger fights until Slayer and Prayer are at 99, and only another weapon frees it.
    for (const o of [{ skills: { Slayer: 0 } }, { skills: { Prayer: 0 } }, { own: [[1287, 0]] }] as Parameters<typeof view>[0][]) expect(spareGear(view(o)).map(i => i.id)).not.toContain(1231);
});

test('held nature runes need no store', () => {
    expect(spareAlchPlan(view({ own: [[561, 1]], coins: 0 }), 20_000)).toEqual({ items: [1409], gain: 25_500, natures: 1, atStore: false });
});

test('no plan without a gain that pays, coins for the runes, fire runes or the spell', () => {
    expect(spareAlchPlan(view(), 0)).toBeNull();
    expect(spareAlchPlan(view({ own: [[1409, 0], [1275, 0], [1231, 0], [1359, 0]] }), 55_000)).toBeNull();
    expect(spareAlchPlan(view({ coins: 200 }), 55_000)).toBeNull();
    // With the runes of the Watchtower Teleport no gate or ferry takes coins: the first nature rune costs 120 at most.
    expect(spareAlchPlan(view({ coins: 120, own: [[563, 2], [557, 2]] }), 55_000)).not.toBeNull();
    expect(spareAlchPlan(view({ coins: 119, own: [[563, 2], [557, 2]] }), 55_000)).toBeNull();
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

const owned = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

test('the Guild prices match the shop script and the store file', () => {
    const inv = readFileSync(`${import.meta.dir}/../../../vendor/rs-sdk/server/content/scripts/areas/area_yanille/configs/magic_guild/magic_guild.inv`, 'utf8').split('[magicguildshop2]')[0]!;
    for (const [name, stock] of [['firerune', 3000], ['waterrune', 3000], ['airrune', 3000], ['earthrune', 3000], ['naturerune', 1000], ['lawrune', 1000], ['deathrune', 1000], ['chaosrune', 1000]]) {
        expect(inv).toContain(`=${name},${stock},`);
    }
    expect(inv).toContain('=lawrune,1000,300'); // guildLawsTooFew
    expect(inv).not.toContain('cosmicrune');
    // The first law costs its base price, and 100 laws take the shelf 10% down: twice the base price.
    // magic_guild.inv stock15: the store sells the blood rune, and Lundail does not.
    expect(guildRunesOrder({ RUNES_HELD: '565:1' }).held).toEqual({ 565: 1 });
    expect(guildRunesCost([{ id: 565, short: 1 }])).toBe(50);
    const one = guildRunesCost([{ id: 563, short: 1 }]);
    expect(guildRunesCost([{ id: 563, short: 107 }])).toBeGreaterThan(107 * one);
    expect(guildRunesCost([{ id: 563, short: 107 }])).toBeLessThan(lundailShelfCost(563, 107));
});

test('a low shelf makes the laws dearer, and the knight farm for them takes off the ticks they save', () => {
    // Live HaggisAgain: 3,413 coins bought 27 laws and 19 airs from a shelf of 803.
    const paid = guildRunesCost([{ id: 563, short: 27 }, { id: 556, short: 19 }], 803);
    expect(paid).toBeLessThanOrEqual(3413);
    expect(guildRunesCost([{ id: 563, short: 28 }, { id: 556, short: 19 }], 803)).toBeGreaterThan(3413);
    expect(guildLawTicks(30, 1000, 20)).toBeGreaterThan(500);
    expect(guildLawTicks(30, 134, 20)).toBeLessThan(260);
    expect(guildLawTicks(30, 0, 20)).toBe(0);
});

test('the Guild visit buys what its coins pay for and no more', () => {
    const cost = guildRunesCost([{ id: 563, short: 40 }]);
    expect(guildAffordable(563, 62, 1000, cost)).toBe(40);
    expect(guildAffordable(563, 62, 1000, cost - 1)).toBe(39);
    expect(guildAffordable(563, 62, 5, 1_000_000)).toBe(5);
    expect(guildAffordable(563, 62, 0, 1_000_000)).toBe(0);
});

test('a visit names the coins that its order still needs, and not a shelf that is empty', () => {
    const lines = [{ id: 563, short: 18, got: 0 }], cost = guildRunesCost(lines);
    expect(guildMissingCoins(lines, () => 1000, 1_598, 4_000)).toBe(4_000 + cost);
    expect(guildMissingCoins(lines, () => 1000, 4_000 + cost, 4_000)).toBeNull();
    // The farm trip casts four laws: 16 of 28 laws came at 240 coins each, and the second visit was four short.
    expect(guildMissingCoins([{ id: 563, short: 28, got: 16 }], () => 100, 6_454, 6_450, 4)! - guildMissingCoins([{ id: 563, short: 28, got: 16 }], () => 100, 6_454, 6_450)!).toBe(4 * 240);
    expect(guildMissingCoins(lines, () => 1000, 4_000 + cost, 4_000, 4)).toBeNull();
    // Four spare laws are worth no second trip. A fifth one sends the row for all of them.
    expect(guildMissingCoins([{ id: 563, short: 28, got: 24 }], () => 760, 6_450, 6_450, 4, 4)).toBeNull();
    expect(guildMissingCoins([{ id: 563, short: 28, got: 23 }], () => 100, 6_450, 6_450, 4, 4)).toBe(6_450 + 9 * 240);
    expect(guildRunesOrder({ LAWS: '28', NEED_ALL: '1', LAW_SPARE: '4' })).toMatchObject({ needAll: true, spareLaws: 4 });
    expect(() => guildRunesOrder({ LAW_SPARE: 'x' })).toThrow('LAW_SPARE');
    expect(guildMissingCoins(lines, () => 0, 0)).toBeNull();
    expect(guildMissingCoins([{ id: 563, short: 18, got: 18 }], () => 982, 0)).toBeNull();
    expect(guildRunesOrder({ LAWS: '18', NEED_ALL: '1' }).needAll).toBe(true);
    expect(guildRunesOrder({ LAWS: '18' })).not.toHaveProperty('needAll');
});

test('the Guild casts stop where a cast pays less than the knight farm', () => {
    // Live FastHaggis: 10 iron platebodies and 354 willow longbows.
    const plan = guildAlchPlan(owned({ 1115: 10, 847: 354 }));
    expect(plan[0]).toEqual({ id: 1115, name: 'iron_platebody', count: 10 });
    const bows = plan[1]!.count;
    expect(bows).toBeGreaterThan(200);
    expect(bows).toBeLessThanOrEqual(354);
    // Owned natures cost nothing, so they add casts.
    expect(guildAlchPlan(owned({ 847: 1000, 561: 50 }))[0]!.count).toBe(guildAlchPlan(owned({ 847: 1000 }))[0]!.count + 50);
    expect(guildAlchPlan(owned({}))).toEqual([]);
    // Spare gear goes first: one nature rune turns the staff of Iban into 25,500 coins.
    const gear = spareGear(view());
    expect(gear.map(i => i.id)).toEqual(SPARE_ALCH_ITEMS.map(i => i.id));
    expect(guildAlchPlan(owned({ 1409: 1, 1275: 1, 1231: 1, 847: 5 }), gear.slice(0, 3)).map(i => [i.id, i.count])).toEqual([[1409, 1], [1275, 1], [1231, 1], [847, 5]]);
    expect(spareGear(view({ skills: { Magic: xp99 - 1 } }))).toEqual([]);
    // Legends' Quest cuts its totem trees with the axe.
    expect(spareGear(view({ quests: ['underground pass', 'regicide'] })).map(i => i.id)).not.toContain(1359);
});

test('the Guild visit is skipped while the last look and the refill give too few laws', () => {
    const order = guildRunesOrder({ LAWS: '142' });
    const look = (at: number, laws: number) => ({ at, tick: 1, bot: 'x', shop: 'magic-guild-store', items: [{ id: 563, name: 'Law rune', count: laws }] });
    const hour = 3_600_000;
    expect(guildLawsTooFew(order, [look(hour, 786), look(2 * hour, 0)], 2 * hour)).toBe(0);
    // 400 ms a tick and 300 ticks a law: 30 laws an hour, and 36 are a quarter of 142.
    expect(guildLawsTooFew(order, [look(0, 0)], hour)).toBe(30);
    expect(guildLawsTooFew(order, [look(0, 0)], 2 * hour)).toBeNull();
    expect(guildLawsTooFew(order, [], hour)).toBeNull();
    // The stock of the late quests goes by the last five looks: other players took each law that came back (live-server looks).
    const stock = guildRunesOrder({ LAWS: '28', NEED_ALL: '1' }), camped = [1000, 1, 2, 0, 0, 3].map((laws, i) => look(i * hour, laws));
    expect(guildLawsTooFew(stock, camped, 8 * hour)).toBe(3);
    expect(guildLawsTooFew({ ...stock, needAll: false }, camped, 8 * hour)).toBeNull();
    // The death runes of Desert Treasure come from no other step, so an empty law shelf does not cancel that visit.
    expect(guildLawsTooFew({ ...stock, held: { 560: 185 } }, camped, 8 * hour)).toBeNull();
    expect(guildLawsTooFew(stock, camped.slice(0, 5), 8 * hour)).toBeNull();
    expect(guildLawsTooFew(stock, [...camped, look(6 * hour, 40)], 6 * hour)).toBeNull();
    expect(guildLawsTooFew(guildRunesOrder({ RUNES_HELD: '556:20' }), [look(0, 0)], hour)).toBeNull();
    // The Runecraft loop makes its own laws, but it cannot run without the staff of water and the air runes of the store.
    expect(guildLawsTooFew(guildRunesOrder({ LAWS: '36', WATER_STAFF: '1', RUNES_HELD: '555:40,556:620' }), [look(0, 0)], 0)).toBeNull();
});

test('the Guild order replaces only the nature runes spent from the nail reserve', () => {
    const rows = [{ id: 561, count: 19 }, { id: 563, count: 6 }];
    const banked = guildBankAfter(rows, [{ id: 561, amount: 3 }]);
    const order = guildRunesOrder({ LAWS: '8', RUNES_HELD: '561:19' });
    const short = (left: number) => guildRunesShort(id => banked(id) + (id === 561 ? left : 0), order);
    expect(short(1)).toEqual([{ id: 563, short: 2 }, { id: 561, short: 2 }]);
    expect(short(3)).toEqual([{ id: 563, short: 2 }]);
    expect(rows[0]!.count).toBe(19);
});

test('the rune pickaxe goes to Nurmof from the Body altar when no nature rune is owned', () => {
    const at = { x: 2523, z: 4838 };
    expect(pickaxeSaleNear(view(), at)).toBe(!view().ownedCounts!.get(561));
    const none = { ...view(), ownedCounts: new Map([[1275, 1], [554, 100]]) };
    expect(pickaxeSaleNear(none, at)).toBe(true);
    expect(pickaxeSaleNear(none, { x: 3053, z: 3445 })).toBe(true);
    expect(pickaxeSaleNear(none, { x: 3094, z: 3491 })).toBe(true);
    expect(pickaxeSaleNear(none, { x: 2655, z: 3283 })).toBe(false);
    // The altars stand 64 tiles apart on one map strip: the Fire altar is not the Body altar.
    expect(pickaxeSaleNear(none, { x: 2576, z: 4848 })).toBe(false);
    expect(pickaxeSaleNear(none, undefined)).toBe(false);
    expect(pickaxeSaleNear({ ...none, ownedCounts: new Map([[1275, 1], [561, 1]]) }, at)).toBe(false);
    expect(pickaxeSaleNear({ ...view({ skills: { Mining: 0 } }), ownedCounts: none.ownedCounts }, at)).toBe(false);
});

test('the price of the elemental runes follows the shelf of the last visit', () => {
    const at = 1_000_000, look = { at, bot: 'x', shop: 'magic-guild-store', items: [{ id: 556, name: 'Air rune', count: 2659 }] } as never;
    expect(guildElementShelf([])).toEqual({});
    // 179 runes come back in 3,222 ticks of 400 ms.
    expect(guildElementShelf([look], at + 179 * 18 * 400)[556]).toBe(2838);
    expect(guildElementShelf([look], at + 100_000_000)[556]).toBe(3000);
    const airs = [{ id: 556, short: 470 }];
    expect([guildRunesCost(airs), guildRunesCost(airs, undefined, { 556: 2838 })]).toEqual([6065, 8823]);
    expect(guildRunesCost(airs, undefined, {})).toBe(guildRunesCost(airs));
    // An empty shelf refills before the visit: all 470 count, each at the top price.
    expect(guildRunesCost(airs, undefined, { 556: 0 })).toBe(470 * 24);
});

test('a visit that counts a far bank buys the laws of the teleport to the store as well', () => {
    const yanille = { x: 2612, z: 3093 }, ardougne = { x: 2655, z: 3283 };
    const loop = guildRunesOrder({ LAWS: '36', WATER_STAFF: '1', RUNES_HELD: '556:620' });
    expect(guildOrderFrom(loop, ardougne, yanille)).toEqual({ ...loop, laws: 36 + GUILD_TRAVEL_LAWS });
    expect(guildOrderFrom(loop, { x: 2613, z: 3092 }, yanille)).toBe(loop);
    const noLaws = guildRunesOrder({ RUNES_HELD: '556:620' });
    expect(guildOrderFrom(noLaws, ardougne, yanille)).toBe(noLaws);
    expect(guildRunesShort(owned({ 563: 21, 556: 620, 1383: 1 }), guildOrderFrom(loop, ardougne, yanille))).toEqual([{ id: 563, short: 17 }]);
});

test('the Guild order buys the laws first and refuses cosmic runes', () => {
    const o = guildRunesOrder({ ALCH: '1', LAWS: '107', RUNES_HELD: '554:70,556:200' });
    expect(o).toEqual({ alch: true, laws: 107, held: { 554: 70, 556: 200 } });
    expect(guildRunesShort(owned({ 563: 7, 556: 200 }), o)).toEqual([{ id: 563, short: 100 }, { id: 554, short: 70 }]);
    // The Runecraft loop cannot start without the staff and the air runes, and it makes its own laws.
    const loop = guildRunesOrder({ LAWS: '36', WATER_STAFF: '1', RUNES_HELD: '556:560' });
    expect(guildRunesShort(owned({ 563: 6, 556: 60 }), loop)).toEqual([{ id: 1383, short: 1 }, { id: 556, short: 500 }, { id: 563, short: 30 }]);
    // Desert Treasure cannot go on without its one blood rune, and the piles in front of it took the last coins.
    expect(guildRunesShort(owned({}), { laws: 0, held: { 560: 185, 562: 30, 565: 1 } })).toEqual([{ id: 565, short: 1 }, { id: 560, short: 185 }, { id: 562, short: 30 }]);
    expect(guildRunesCost([{ id: 1383, short: 1 }])).toBe(1500);
    // Water and earth runes at the low shelf that a live visit found, not at the full one.
    expect(guildRunesCost([{ id: 555, short: 27 }])).toBe(27 * 24);
    expect(() => guildRunesOrder({ RUNES_HELD: '564:3' })).toThrow('no cosmic runes');
    expect(() => guildRunesOrder({ LAWS: '-1' })).toThrow('LAWS=-1');
    // The runes of the next step's teleports stay in the pack.
    expect(guildRunesOrder({ LAWS: '31', CARRY: '563:6,555:5' })).toEqual({ alch: false, laws: 31, held: {}, carry: { 563: 6, 555: 5 } });
    expect(guildRunesOrder({ LAWS: '45', KEEP_COINS: '900' })).toEqual({ alch: false, laws: 45, held: {}, keepCoins: 900 });
    expect(() => guildRunesOrder({ KEEP_COINS: '-5' })).toThrow('KEEP_COINS=-5');
    expect(() => guildRunesOrder({ CARRY: '563' })).toThrow('CARRY=563');
});

test('the runes of the Desert Treasure fights wait for an empty shelf, and other orders do not', () => {
    const kit = guildRunesOrder({ NEED_ALL: '1', LAWS: '32', RUNES_HELD: '554:60,555:100,556:900,557:20,560:185,562:30,565:1' }), bolts = guildRunesOrder({ NEED_ALL: '1', RUNES_HELD: '562:280' });
    const line = (id: number, short: number, got: number) => ({ id, short, got });
    // Deaths and laws have another way, and one blood rune comes back in 300 ticks.
    expect(fightRunesShort(kit, [line(560, 167, 24), line(563, 32, 0), line(562, 30, 30)], 30)).toBeNull();
    expect(fightRunesShort(kit, [line(565, 1, 0), line(556, 497, 187)], 30)).toEqual({ missing: 310, every: 18 });
    expect(fightRunesShort(kit, [line(565, 1, 0)], 30)).toEqual({ missing: 1, every: 300 });
    // Each death rune saves bolts. Practice seed 8 had 42 death and 44 chaos runes, and the quest did not start.
    expect(fightChaos(bolts, 0)).toBe(278);
    const chaos = fightChaos(bolts, 42);
    expect(chaos).toBe(222);
    expect(fightRunesShort(bolts, [line(562, chaos - 30, 14)], chaos)).toEqual({ missing: 134, every: 100 });
    expect(fightRunesShort(bolts, [line(562, chaos - 30, chaos - 74)], chaos)).toBeNull();
    // After the coin farm it still waits, and that one farm pays the runes that the shelf lacked: 96 at 90 coins, 73 on the shelf.
    expect(fightRunesShort(guildRunesOrder({ NEED_ALL: 'paid', RUNES_HELD: '562:280' }), [line(562, 158, 22)], 218)).toEqual({ missing: 93, every: 100 });
    const lack = [{ id: 562, short: 169, got: 73 }];
    expect(guildMissingCoins(lack, () => 0, 1_562, 1_500)).toBeNull();
    expect(guildMissingCoins(lack, () => 0, 1_562, 1_500, 0, 0, id => id === 562)).toBe(1_500 + 96 * guildRunesCost([{ id: 562, short: 1 }], undefined, { 562: 1 }));
    expect(fightRunesShort(guildRunesOrder({ NEED_ALL: '1', LAWS: '28', RUNES_HELD: '554:2,556:85' }), [line(556, 85, 0)], 0)).toBeNull();
    expect(fightRunesShort(guildRunesOrder({ RUNES_HELD: '562:280' }), [line(562, 250, 0)], 280)).toBeNull();
});

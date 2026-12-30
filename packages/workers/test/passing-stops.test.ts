import { describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadItems } from '../../knowledge/src/runtime-catalog';
import { shopRules } from '../src/market/shop-price';
import { monkRobesShort, aemadShort, aemadStop, aggieCheeseStop, bearDue, BETTY_SHOP, bettyPurse, bettySale, bettyTrade, CHOMPY_SEASONINGS, coalShort, crandorPlankPlan, digKitDue, digKitShort, dyeStopCount, dyeWithdraw, ENTRANA_VIAL_STAND, ENTRANA_VIALS, entranaVialsShort, gobdipDyesOwed, HORROR_MEAL_COINS, horrorMealsShort, mealsThatFit, HUDO_COINS, hudoShort, montaiWantsLogs, OUTPOST_PLANKS, outpostPlankPlan, passingShort, passingStopsOn, passingSlots, passingWithdraw, RAW_BEAR, RAW_RAT, routeHandle, seaslugBearDue, towerLogsStop, urhneyGlovesStop, waterfallKitShort, waterfallKitStop, WYDIN_ERRANDS, wydinShort, HORROR_RUNES, horrorRuneCoins, horrorRunesShort, SARIM_SHOPS_ENV, sarimPurse, toadLegsShort } from '../src/quest/passing-stops';
import { ENTRANA_SANDPIT_STAND } from '../src/bank-artisan/crafting';
import { resolveHorrorCastRunes } from '../src/quest/sweep';
import { needs } from '../src/quest/sweep-needs';
import { CHOMPY_NEVER_ASKED, presetFor } from '../src/quest/sweep-plan';

const flags = (dragon: string, observatory: string) => [{ name: 'Dragon Slayer', state: dragon }, { name: 'Observatory Quest', state: observatory }];
const NEW = flags('not started', 'not started');
const ON = { QUEST_PASSING_STOPS: '1' };
const BUCKET = 1925, SAND = 1783, GLASS = 1775, PLANK = 960;

describe('passing stops', () => {
    test('a stop takes what quests not yet started need and the account does not own', () => {
        const uses = [{ quest: 'Dragon Slayer', count: 3 }, { quest: 'Observatory Quest', count: 3 }];
        expect(passingShort(NEW, 0, uses)).toBe(6);
        expect(passingShort(NEW, 4, uses)).toBe(2);
        expect(passingShort(NEW, 7, uses)).toBe(0);
        expect(passingShort(flags('complete', 'not started'), 0, uses)).toBe(3);
        expect(passingShort(flags('complete', 'started'), 0, uses)).toBe(0);
        expect(passingShort(null, 0, uses)).toBe(0);
    });

    test('the units are the ones the sweeps of the later quests ask for', () => {
        const kit = (key: string) => needs(presetFor(key), false, key);
        expect(kit('dragon').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(PLANK)).toBe(3);
        expect(kit('itgronigen').get(GLASS)).toBe(1);
    });

    test('the outpost walk runs for Dragon Slayer; the Observatory plank there is a spare', () => {
        expect(outpostPlankPlan(NEW, 0)).toEqual({ count: 4, spare: 1 });
        expect(OUTPOST_PLANKS).toHaveLength(4);
        expect(outpostPlankPlan(NEW, 2)).toEqual({ count: 4, spare: 3 });
        expect(outpostPlankPlan(flags('not started', 'complete'), 0)).toEqual({ count: 3, spare: 0 });
        // Planks owned already, or Dragon Slayer done: the Observatory's planks alone come from Crandor or its own sweep.
        expect(outpostPlankPlan(NEW, 3)).toBeNull();
        expect(outpostPlankPlan(flags('complete', 'not started'), 0)).toBeNull();
    });

    test('the Entrana stop takes the empty vials of the Digsite Quest and Heroes\' Quest from the two spawns of the map', () => {
        const of = (dig: string, hero: string) => [{ name: 'Digsite Quest', state: dig }, { name: "Hero's Quest", state: hero }];
        expect(entranaVialsShort(of('not started', 'not started'), 0)).toBe(2);
        expect(entranaVialsShort(of('not started', 'not started'), 1)).toBe(1);
        expect(entranaVialsShort(of('complete', 'not started'), 0)).toBe(1);
        expect(entranaVialsShort(of('complete', 'complete'), 0)).toBe(0);
        expect(entranaVialsShort(null, 0)).toBe(0);
        const map = readFileSync('vendor/rs-sdk/server/content/maps/m43_52.jm2', 'utf8');
        for (const t of ENTRANA_VIALS) {
            expect(map).toMatch(new RegExp(`^0 ${t.x - 43 * 64} ${t.z - 52 * 64}: 229 `, 'm'));
            // Both lie on a table: the take reaches them only from the tile beside it.
            expect(Math.abs(t.x - ENTRANA_VIAL_STAND.x) + Math.abs(t.z - ENTRANA_VIAL_STAND.z)).toBe(1);
            // The sandpit of the glass stands beside them.
            expect(Math.max(Math.abs(t.x - ENTRANA_SANDPIT_STAND.x), Math.abs(t.z - ENTRANA_SANDPIT_STAND.z))).toBeLessThanOrEqual(8);
        }
    });

    test('the Holy Grail sweep withdraws one bucket for the Entrana glass, and only then', () => {
        const bank = [{ id: BUCKET, count: 10 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, ON)).toEqual([{ id: BUCKET, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: SAND, count: 1 }], free: 19 }, ON)).toEqual([{ id: SAND, count: 1 }]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 19 }, {})).toEqual([]);
        expect(passingWithdraw('merlin', NEW, { pack, bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank, free: 5 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack: [{ id: BUCKET, count: 1 }], bank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', NEW, { pack, bank: [...bank, { id: GLASS, count: 1 }], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('grail', flags('not started', 'complete'), { pack, bank, free: 19 }, ON)).toEqual([]);
    });

    test('the Scorpion Catcher sweep takes coins for the Chompy seasonings at Hudo', () => {
        const kit = needs(presetFor('chompybird'), false, 'chompybird');
        for (const { id } of CHOMPY_SEASONINGS) expect(kit.get(id)).toBe(1);
        for (const id of CHOMPY_NEVER_ASKED) expect(kit.has(id)).toBe(false);
        const chompy = (state: string) => [{ name: 'Big Chompy Bird Hunting', state }], TOMATO = 1982, COINS = 995;
        expect(hudoShort(chompy('not started'), id => id === TOMATO ? 1 : 0).map(i => i.id)).toEqual([2128, 1957]);
        expect(hudoShort(chompy('complete'), () => 0)).toEqual([]);
        // The stew of The Fremennik Trials takes an onion too, and a row with the Port Sarim shops passes no onion field after it.
        const trials = [...chompy('not started'), { name: 'The Fremennik Trials', state: 'not started' }], onions = (env: Record<string, string>, own = 0) => hudoShort(trials, () => own, env).find(i => i.id === 1957)?.count;
        expect([onions({}), onions({ [SARIM_SHOPS_ENV]: '1' }), onions({ [SARIM_SHOPS_ENV]: '1' }, 1), onions({}, 1)]).toEqual([1, 2, 1, undefined]);
        expect(needs(presetFor('viking'), false, 'viking').get(1957)).toBe(1);
        const rich = [{ id: COINS, count: 2_000 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: rich, free: 19 }, ON)).toEqual([{ id: COINS, count: HUDO_COINS }]);
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: [{ id: COINS, count: 100 }], free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', chompy('complete'), { pack, bank: rich, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', chompy('not started'), { pack, bank: rich, free: 19 }, {})).toEqual([]);
    });

    test('the bar tour takes the toad legs that the Agility potion of Tai Bwo Wannai Trio lacks', () => {
        const trio = (state: string) => [{ name: 'Tai Bwo Wannai Trio', state }], own = (id: number, n: number) => (x: number) => (x === id ? n : 0);
        expect([0, 1, 2].map(n => toadLegsShort(trio('not started'), own(2152, n)))).toEqual([2, 1, 0]);
        expect(toadLegsShort(trio('not started'), own(3032, 1))).toBe(0);
        expect(toadLegsShort(trio('started'), () => 0)).toBe(0);
        expect(toadLegsShort(undefined, () => 0)).toBe(0);
    });

    test("Scorpion Catcher takes the monk's robes that the account does not own, and only with the setting", () => {
        const on = { QUEST_PASSING_STOPS: '1', QUEST_MONK_ROBES: '1' }, ids = (owned: number[], env: Record<string, string> = on) => monkRobesShort(id => (owned.includes(id) ? 1 : 0), env).map(r => r.id);
        expect([ids([]), ids([544]), ids([542, 544]), ids([], { QUEST_PASSING_STOPS: '1' })]).toEqual([[544, 542], [542], [], []]);
    });

    test('the Scorpion Catcher sweep takes coins for the meals of Horror from the Deep only when meals are short', () => {
        const horror = (state: string) => [{ name: 'Horror from the Deep', state }], COINS = 995, SALMON = 329;
        const own = (n: number) => (id: number) => id === SALMON ? n : 0;
        const buys = (n: number) => horrorMealsShort(horror('not started'), own(n)).map(i => [i.id, i.count]);
        expect([buys(0), buys(3), buys(9)]).toEqual([[[373, 2], [379, 3], [361, 4]], [[373, 2], [379, 3], [361, 1]], [[373, 2]]]);
        expect(horrorMealsShort(horror('not started'), own(12))).toEqual([]);
        // A full pack takes the best meals first.
        expect(mealsThatFit(horrorMealsShort(horror('not started'), own(0)), 4).map(i => [i.id, i.count])).toEqual([[373, 2], [379, 2]]);
        expect(mealsThatFit(horrorMealsShort(horror('not started'), own(0)), -1)).toEqual([]);
        expect(horrorMealsShort(horror('complete'), own(0))).toEqual([]);
        const pack: { id: number; count: number }[] = [], bank = (coins: number, salmon: number) => [{ id: COINS, count: coins }, { id: SALMON, count: salmon }];
        const take = (coins: number, salmon: number, env: Record<string, string> = ON) => passingWithdraw('scorpion', horror('not started'), { pack, bank: bank(coins, salmon), free: 19 }, env);
        expect(take(48_000, 3)).toEqual([{ id: COINS, count: HORROR_MEAL_COINS }]);
        expect(take(48_000, 12)).toEqual([]);
        expect(take(1_000, 3)).toEqual([]);
        expect(take(48_000, 3, {})).toEqual([]);
        // The bank visit keeps the slots of the meals free of the next quests' kit.
        const slots = (coins: number, salmon: number, env: Record<string, string> = ON) => passingSlots('scorpion', horror('not started'), { pack, bank: bank(coins, salmon) }, env);
        expect([slots(48_000, 3), slots(48_000, 12), slots(1_000, 3), slots(48_000, 3, {})]).toEqual([6, 0, 0, 0]);
        expect(passingSlots('grail', horror('not started'), { pack, bank: bank(48_000, 3) }, ON)).toBe(0);
        // The coins of the two shops come as one withdrawal.
        const both = [...horror('not started'), { name: 'Big Chompy Bird Hunting', state: 'not started' }];
        expect(passingWithdraw('scorpion', both, { pack, bank: bank(48_000, 0), free: 19 }, ON)).toEqual([{ id: COINS, count: HORROR_MEAL_COINS + HUDO_COINS }]);
    });

    test('the bar tour buys the runes that the preparation of Horror from the Deep lacks', () => {
        const horror = (state: string) => [{ name: 'Horror from the Deep', state }], COINS = 995;
        // The account before Scorpion Catcher (hosted run 52644549592, seed 8): 131 air, 23 water and 19 earth runes were left.
        const left: Record<number, number> = { 556: 140, 555: 25, 557: 20 }, own = (id: number) => left[id] ?? 0;
        const short = horrorRunesShort(horror('not started'), own);
        expect(short.map(i => [i.id, i.count])).toEqual([[562, 50], [557, 85], [555, 80], [556, 90]]);
        expect(horrorRunesShort(horror('complete'), own)).toEqual([]);
        expect(horrorRunesShort(horror('not started'), id => id === 565 ? 40 : own(id))).toEqual([]);
        // The preparation then goes to no shop: each rune that it stages is owned.
        const all = HORROR_RUNES.map(i => ({ id: i.id, count: i.count }));
        const staged = resolveHorrorCastRunes(new Map([[556, 200], [555, 100], [557, 100], [565, 40]]), [...all, { id: 554, count: 200 }], 99, { liveServer: false });
        for (const [id, count] of staged) if (id !== 554) expect([id, all.find(i => i.id === id)!.count >= count]).toEqual([id, true]);
        // Betty took 911 coins for 50 chaos runes there.
        expect(horrorRuneCoins([{ id: 562, name: /x/, count: 50 }])).toBe(911);
        const cost = Math.ceil(1.25 * horrorRuneCoins(short)), pack = Object.entries(left).map(([id, count]) => ({ id: Number(id), count })), env = { ...ON, [SARIM_SHOPS_ENV]: '1' };
        const bank = (coins: number) => [{ id: COINS, count: coins }, { id: 329, count: 12 }];
        expect(sarimPurse(horror('not started'), { pack, bank: bank(9_000) }, env)).toEqual({ coins: cost, slots: 1 });
        // A shelf that other players emptied asks more, and the stop then leaves it.
        expect(horrorRuneCoins(short, () => 400)).toBeGreaterThan(cost);
        // The feathers of Big Chompy Bird Hunting come from Gerrant, on the way to the ship.
        const both = [...horror('not started'), { name: 'Big Chompy Bird Hunting', state: 'not started' }];
        expect(sarimPurse(both, { pack, bank: bank(9_000) }, env)).toEqual({ coins: cost + 250, slots: 2 });
        expect(sarimPurse(both, { pack: [...pack, { id: 314, count: 68 }], bank: bank(9_000) }, env)).toEqual({ coins: cost, slots: 1 });
        expect(needs(presetFor('chompybird'), false, 'chompybird').get(314)).toBe(68);
        expect(sarimPurse(horror('not started'), { pack, bank: bank(9_000) }, ON).coins).toBe(0);
        expect(sarimPurse(horror('not started'), { pack, bank: bank(cost + 500) }, env).coins).toBe(0);
        expect(passingWithdraw('scorpion', horror('not started'), { pack, bank: bank(9_000), free: 19 }, env)).toEqual([{ id: COINS, count: cost }]);
        // The chaos runes take the one new slot.
        expect(passingSlots('scorpion', horror('not started'), { pack, bank: bank(9_000) }, env)).toBe(1);
    });

    test('the Scorpion Catcher sweep takes the best pickaxe for the coal of Elemental Workshop', () => {
        const COAL = 453, STEEL = 1269, BRONZE = 1265;
        expect(needs(presetFor('elemental'), false, 'elemental').get(COAL)).toBe(4);
        const elemental = (state: string) => [{ name: 'Elemental Workshop', state }];
        expect(coalShort(elemental('not started'), 1)).toBe(3);
        expect(coalShort(elemental('complete'), 0)).toBe(0);
        const bank = [{ id: BRONZE, count: 1 }, { id: STEEL, count: 1 }], pack: { id: number; count: number }[] = [];
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack: [{ id: BRONZE, count: 1 }], bank, free: 19 }, ON)).toEqual([]);
        // The log of the 3-tick swing: only with a knife, once, and with room for it.
        const LOG = { id: 1511, count: 1 }, kitBank = [...bank, { id: 946, count: 1 }, { id: 1511, count: 2 }];
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: kitBank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }, LOG]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack: [LOG], bank: kitBank, free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: [...bank, LOG], free: 19 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: kitBank, free: 7 }, ON)).toEqual([{ id: STEEL, count: 1 }]);
        expect(passingWithdraw('scorpion', elemental('complete'), { pack, bank: kitBank, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('scorpion', elemental('not started'), { pack, bank: [...bank, { id: COAL, count: 4 }], free: 19 }, ON)).toEqual([]);
    });

    test('Crandor gives the Observatory at most the 2 planks in reach', () => {
        const dragonDone = flags('started', 'not started');
        expect(crandorPlankPlan(dragonDone, 1)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 2)).toBe(1);
        expect(crandorPlankPlan(dragonDone, 0)).toBe(2);
        expect(crandorPlankPlan(dragonDone, 3)).toBe(0);
        expect(crandorPlankPlan(flags('started', 'complete'), 0)).toBe(0);
    });

    const GOB = (state: string) => [...NEW, { name: 'Goblin Diplomacy', state }];
    const REDBERRY = 1951, WOAD = 1793, ONION = 1957, COINS = 995;
    const of = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;

    test('the dye chain runs until Goblin Diplomacy is complete or a dye is owned', () => {
        expect(gobdipDyesOwed(GOB('not started'), of({}))).toBe(true);
        expect(gobdipDyesOwed(GOB('started'), of({}))).toBe(true);
        expect(gobdipDyesOwed(GOB('complete'), of({}))).toBe(false);
        expect(gobdipDyesOwed(NEW, of({}))).toBe(false);
        expect(gobdipDyesOwed(null, of({}))).toBe(false);
        for (const id of [1763, 1765, 1767, 1769, 286, 287]) expect(gobdipDyesOwed(GOB('started'), of({ [id]: 1 }))).toBe(false);
    });

    test('each dye stop runs only when the account owns what the stop before gave', () => {
        const run = (stop: Parameters<typeof dyeStopCount>[0], owned: Record<number, number>, coins = 0) => dyeStopCount(stop, GOB('started'), of(owned), coins);
        expect(run('redberries', {})).toBe(3);
        expect(run('redberries', { [REDBERRY]: 1 })).toBe(2);
        expect(run('woad', {}, 80)).toBe(0);
        expect(run('woad', { [REDBERRY]: 3 }, 80)).toBe(2);
        // Holy Grail keeps 60 coins for its Karamja boats.
        expect(run('woad', { [REDBERRY]: 3 }, 79)).toBe(0);
        expect(run('onions', { [REDBERRY]: 3 })).toBe(0);
        expect(run('onions', { [REDBERRY]: 3, [WOAD]: 2 })).toBe(2);
        expect(run('onions', { [REDBERRY]: 3, [WOAD]: 2, [ONION]: 2 })).toBe(0);
        expect(dyeStopCount('redberries', GOB('complete'), of({}), 0)).toBe(0);
    });

    test('the Draynor pass withdraws what the pack lacks for Aggie, or nothing when the account cannot pay all three dyes', () => {
        const owned = { [REDBERRY]: 3, [WOAD]: 2, [ONION]: 2, [COINS]: 300 };
        const pack = { [ONION]: 2, [COINS]: 300 };
        expect(dyeWithdraw(GOB('started'), of(owned), of(pack))).toEqual([{ id: REDBERRY, amount: 3 }, { id: WOAD, amount: 2 }]);
        expect(dyeWithdraw(GOB('started'), of(owned), of(owned))).toEqual([]);
        for (const id of [REDBERRY, WOAD, ONION, COINS]) expect(dyeWithdraw(GOB('started'), of({ ...owned, [id]: 1 }), of(pack))).toBeNull();
        expect(dyeWithdraw(GOB('complete'), of(owned), of(pack))).toBeNull();
    });

    test('Holy Grail withdraws the coins for Wyson when the redberries are owned', () => {
        const glassOwned = [{ id: GLASS, count: 1 }, { id: COINS, count: 500 }];
        expect(passingWithdraw('grail', GOB('not started'), { pack: [], bank: [...glassOwned, { id: REDBERRY, count: 3 }], free: 19 }, ON)).toEqual([{ id: COINS, count: 20 }]);
        expect(passingWithdraw('grail', GOB('not started'), { pack: [], bank: glassOwned, free: 19 }, ON)).toEqual([]);
        expect(passingWithdraw('dragon', GOB('not started'), { pack: [], bank: [...glassOwned, { id: REDBERRY, count: 3 }], free: 19 }, ON)).toEqual([]);
    });

    test('Aemad sells the ropes and the wool that the quests to come still need', () => {
        const quests = (state: string) => ['Digsite Quest', 'Shilo Village', 'Monkey Madness'].map(name => ({ name, state }));
        const plan = (flags: ReturnType<typeof quests> | null, owned: Record<number, number>) => aemadShort(flags, of(owned)).map(i => [i.id, i.count]);
        expect(plan(quests('not started'), { 954: 1 })).toEqual([[1759, 1], [954, 2]]);
        expect(plan(quests('not started'), { 954: 3, 1759: 1 })).toEqual([]);
        expect(plan(quests('complete'), {})).toEqual([]);
        expect(plan(null, {})).toEqual([]);
    });

    test('a new account buys the rope and two earth runes of Waterfall Quest with its 25 coins and its starter runes', () => {
        const run = (state: string, owned: Record<number, number>, pack: Record<number, number>) => waterfallKitShort([{ name: 'Waterfall Quest', state }], of(owned), of({ ...owned, ...pack }));
        expect(run('not started', { 557: 4 }, { 995: 25 })).toEqual({ rope: true, earth: 2 });
        // After Ned, and on a new start with the kit in the pack or the bank.
        expect(run('not started', { 557: 4, 954: 1 }, { 995: 10 })).toEqual({ rope: false, earth: 2 });
        expect(run('not started', { 557: 6, 954: 1 }, { 995: 2 })).toEqual({ rope: false, earth: 0 });
        expect(run('started', {}, { 995: 25 })).toEqual({ rope: false, earth: 0 });
        // One coin is left after Ned: the mind runes pay a full shelf, and without them nobody walks to Betty.
        expect(run('not started', { 557: 4 }, { 995: 16, 558: 14 })).toEqual({ rope: true, earth: 2 });
        expect(run('not started', { 557: 4 }, { 995: 16 })).toEqual({ rope: true, earth: 0 });
        // No rope and no coins for it: six earth runes in the pack stand for the whole kit.
        expect(run('not started', { 557: 4 }, { 995: 14, 558: 14 })).toEqual({ rope: false, earth: 0 });
    });

    const AIR = 556, EARTH = 557, MIND = 558, BODY = 559;
    /** The pack after Ned: the 25 coins less 15, the starter runes less the mind rune that the bank keeps. */
    const AFTER_NED = { [COINS]: 10, [AIR]: 25, [EARTH]: 4, [MIND]: 14, [BODY]: 2 };
    test("the prices of Betty's shop are those of the content", () => {
        const [rule] = shopRules(/^betty$/i, { x: 3012, z: 3259 }), items = loadItems();
        expect([rule!.inv, rule!.sell, rule!.delta]).toEqual(['magicshop', BETTY_SHOP.sell, BETTY_SHOP.delta]);
        for (const [id, cost] of Object.entries(BETTY_SHOP.cost)) {
            const item = items.find(i => i.id === Number(id))!;
            expect([item.debugname, item.cost, rule!.stock.get(item.debugname)]).toEqual([item.debugname, cost, BETTY_SHOP.base]);
        }
        const configs = new URL('../../../vendor/rs-sdk/server/content/scripts/areas/area_port_sarim/configs/', import.meta.url);
        const block = (name: string, of: string) => readFileSync(new URL(`port_sarim.${of}`, configs), 'utf8').split(`[${name}]`)[1]!.split('\n[')[0]!;
        expect(Number(/shop_buy_multiplier,(\d+)/.exec(block('betty', 'npc'))![1])).toBe(BETTY_SHOP.buy);
        // One earth rune comes back each 10 ticks: two of them within the wait of bettyTrade.
        expect(/=earthrune,1000,(\d+)/.exec(block('magicshop', 'inv'))![1]).toBe('10');
    });

    test('the starter runes pay for two earth runes at each shelf that the live runs found', () => {
        const sale = (earth: number, pack: Record<number, number> = AFTER_NED, air = 1000) =>
            bettySale(2, pack[COINS] ?? 0, id => id === EARTH ? earth : id === AIR ? air : 1000, of(pack));
        const junk = [{ id: MIND, count: 14 }, { id: BODY, count: 2 }];
        expect(sale(1000)).toEqual({ cost: 8, coins: 26, sell: junk });
        expect(sale(876)).toEqual({ cost: 17, coins: 26, sell: junk });
        // From 752 on the mind and body runes are enough.
        expect(sale(752)).toEqual({ cost: 26, coins: 26, sell: junk });
        expect(sale(751)).toEqual({ cost: 27, coins: 28, sell: [...junk, { id: AIR, count: 1 }] });
        for (const shelf of [500, 58, 21, 16, 1, 0]) expect(sale(shelf)).toEqual({ cost: 48, coins: 48, sell: [...junk, { id: AIR, count: 11 }] });
        // A sale that does not reach keeps the air runes, and six of them always stay for the quest.
        expect(sale(21, { [COINS]: 10, [AIR]: 25 })).toEqual({ cost: 48, coins: 10, sell: [] });
        expect(sale(21, { ...AFTER_NED, [AIR]: 16 })).toEqual({ cost: 48, coins: 26, sell: junk });
        // Betty pays 1 for an air rune when her shelf holds 11 more than usual.
        expect(sale(700, AFTER_NED, 1011)).toEqual({ cost: 32, coins: 32, sell: [...junk, { id: AIR, count: 6 }] });
    });

    test('The Knight\'s Sword takes the ritual meats and the cheese that later quests need', () => {
        const druid = needs(presetFor('druid'), false, 'druid'), ball = needs(presetFor('ball'), false, 'ball');
        const [BEEF, CHICKEN, CHEESE] = WYDIN_ERRANDS.map(i => i.id);
        for (const id of [BEEF!, CHICKEN!, RAW_RAT]) expect(druid.get(id)).toBe(1);
        expect(ball.get(CHEESE!)).toBe(1);
        const state = (ritual: string, house: string) => [{ name: 'Druidic Ritual', state: ritual }, { name: "Witch's House", state: house }];
        const short = (f: Parameters<typeof wydinShort>[0], owned: Record<number, number> = {}) => wydinShort(f, of(owned)).map(i => i.id);
        expect(short(state('not started', 'not started'))).toEqual([BEEF!, CHICKEN!, CHEESE!]);
        expect(short(state('not started', 'not started'), { [CHEESE!]: 1, [BEEF!]: 1 })).toEqual([CHICKEN!]);
        expect(short(state('started', 'complete'))).toEqual([]);
        expect(short(null)).toEqual([]);
    });

    test('Fight Arena takes the bear meat while Tree Gnome Village is ahead and each of its logs keeps a slot', () => {
        expect(needs(presetFor('druid'), false, 'druid').get(RAW_BEAR)).toBe(1);
        const state = (ritual: string, village: string) => [{ name: 'Druidic Ritual', state: ritual }, { name: 'Tree Gnome Village', state: village }];
        const due = (f: Parameters<typeof bearDue>[0], owned: Record<number, number> = {}, free = 7, logs = 0) => bearDue(f, of(owned), { free, logs });
        expect(due(state('not started', 'started'))).toBe(true);
        expect(due(state('not started', 'started'), {}, 6)).toBe(false);
        expect(due(state('not started', 'started'), {}, 6, 1)).toBe(true);
        expect(due(state('not started', 'complete'))).toBe(false);
        expect(due(state('complete', 'started'))).toBe(false);
        expect(due(state('not started', 'started'), { [RAW_BEAR]: 1 })).toBe(false);
        expect(due(null)).toBe(false);
    });

    test('Sea Slug takes the bear meat only when melee beats a level-21 bear and the pack has room', () => {
        const state = (ritual: string) => [{ name: 'Druidic Ritual', state: ritual }];
        const due = (f: Parameters<typeof seaslugBearDue>[0], owned: Record<number, number> = {}, free = 1, attack = 99, strength = 83) =>
            seaslugBearDue(f, of(owned), { free, attack, strength });
        expect(due(state('not started'))).toBe(true);
        expect(due(state('not started'), {}, 1, 1, 1)).toBe(false);
        expect(due(state('not started'), {}, 1, 21, 20)).toBe(false);
        expect(due(state('not started'), {}, 0)).toBe(false);
        expect(due(state('not started'), { [RAW_BEAR]: 1 })).toBe(false);
        expect(due(state('started'))).toBe(false);
        expect(due(state('complete'))).toBe(false);
        expect(due(null)).toBe(false);
    });

    test('no stop runs without the plan row flag', () => {
        expect(passingStopsOn({})).toBe(false);
        expect(passingStopsOn(ON)).toBe(true);
    });
});

// A session whose takes land on the tick after the send. The quest list has every quest at one state (quest-status.ts colours).
const NOT_STARTED = 0xf80000, COMPLETE = 0x00f800;
type Stack = { id: number; count: number };
function roadside(o: { colour?: number; worn?: number[]; pack?: (number | Stack)[]; level?: number; ground: { id: number; x: number; z: number; reachable?: boolean }[] }) {
    let tick = 100;
    // A drop leaves its slot empty and moves no other item.
    const pack: (Stack | null)[] = (o.pack ?? []).map(i => typeof i === 'number' ? { id: i, count: 1 } : { ...i }), ground = [...o.ground], sent: any[] = [], listeners = new Set<(state: any) => void>();
    const inventory = () => pack.flatMap((i, slot) => i ? [{ ...i, name: String(i.id), slot }] : []);
    const state = () => ({
        tick, player: { worldX: 3234, worldZ: 3157, level: o.level ?? 0 }, inventory: inventory(), equipment: (o.worn ?? []).map(id => ({ id, count: 1 })),
        groundItems: ground.map(g => ({ reachable: true, ...g, count: 1 })), dialog: { isOpen: false, options: [] },
    });
    const s = {
        name: 'roadside', client: { ingame: true, ifType: () => ({ colour: o.colour ?? NOT_STARTED }) }, tick: () => tick,
        onTick: (cb: (state: any) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (action: any) => {
            sent.push(action);
            const i = action.type === 'pickupItem' ? ground.findIndex(g => g.id === action.itemId && g.x === action.x && g.z === action.z) : -1;
            if (i >= 0) { ground.splice(i, 1); pack.push({ id: action.itemId, count: 1 }); }
            if (action.type === 'dropItem') pack[action.slot] = null;
            return { success: true };
        },
        sdk: { getState: state, getInventory: inventory },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(state()); }, 1);
    return { q: routeHandle(s as any), sent, pack, ticks: () => tick - 100, end: () => clearInterval(timer) };
}

// Betty's counter in the engine's tick order: up to five clicks of the pack in arrival order (shop.rs2 buy_item and sell_item),
// the state to the client, then the restock. `rival` is what another player buys before the first click is read.
function counter(o: { shelf: number; pack: Record<number, number>; restock?: boolean; rival?: number }) {
    const EARTH = 557, ids = [554, 555, 556, 557, 558, 559], cost: Record<number, number> = { 556: 4, 557: 4, 558: 3, 559: 3 };
    let tick = 0, rival = o.rival ?? 0;
    const stock = new Map(ids.map(id => [id, id === EARTH ? o.shelf : 1000])), pack = new Map(Object.entries(o.pack).map(([id, n]) => [Number(id), n]));
    const slots = [...pack.keys()], clicks: any[] = [], ticks: number[] = [], refusals: string[] = [], listeners = new Set<(state: any) => void>();
    const view = () => ({
        inventory: slots.flatMap((id, slot) => pack.get(id) ? [{ id, name: String(id), count: pack.get(id)!, slot }] : []),
        shop: { isOpen: true, shopItems: ids.map((id, slot) => ({ id, name: String(id), slot, count: stock.get(id)! })) }, player: { worldX: 3012, worldZ: 3259, level: 0 },
    });
    let shown = view();
    const add = (id: number, n: number) => pack.set(id, (pack.get(id) ?? 0) + n);
    const run = (click: any) => {
        const id = click.type === 'shopSell' ? slots[click.slot]! : ids[click.slot]!;
        for (let k = 0; k < click.amount; k++) {
            const off = stock.get(id)! - 1000, coins = pack.get(995) ?? 0;
            if (click.type === 'shopSell') {
                if (!pack.get(id)) return;
                add(995, Math.floor(Math.max(100, 600 - Math.max(0, off) * 10) * cost[id]! / 1000));
                add(id, -1);
                stock.set(id, stock.get(id)! + 1);
                continue;
            }
            const price = Math.floor((1000 - Math.max(-5000, off * 10)) * cost[id]! / 1000);
            if (price > coins || stock.get(id)! <= 0) { refusals.push(price > coins ? 'coins' : 'stock'); return; }
            add(995, -price);
            add(id, 1);
            stock.set(id, stock.get(id)! - 1);
        }
    };
    const step = () => {
        tick++;
        if (clicks.length) { stock.set(EARTH, stock.get(EARTH)! - rival); rival = 0; ticks.push(tick); }
        for (const click of clicks.splice(0, 5)) run(click);
        shown = view();
        for (const cb of [...listeners]) cb(shown);
        if (o.restock !== false && tick % 10 === 0 && stock.get(EARTH)! < 1000) stock.set(EARTH, stock.get(EARTH)! + 1);
    };
    const s = {
        name: 'counter', client: { ingame: true, ifType: () => ({ colour: NOT_STARTED }) }, tick: () => tick,
        onTick: (cb: (state: any) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (action: any) => { clicks.push(action); return { success: true }; },
        sdk: { getState: () => shown, getInventory: () => shown.inventory },
    };
    const timer = setInterval(step, 1);
    return { q: routeHandle(s as any), held: (id: number) => pack.get(id) ?? 0, clickTicks: () => ticks.length, refusals, ticks: () => tick, end: () => clearInterval(timer) };
}

describe("two earth runes at Betty's", () => {
    const COINS = 995, AIR = 556, EARTH = 557, MIND = 558, BODY = 559;
    const START = { [COINS]: 10, [AIR]: 25, [EARTH]: 4, [MIND]: 14, [BODY]: 2 };
    const trade = async (o: Parameters<typeof counter>[0]) => {
        const c = counter(o), why = await bettyTrade(c.q, 2);
        c.end();
        return { ...c, why };
    };
    const left = (c: Awaited<ReturnType<typeof trade>>) => [COINS, AIR, EARTH, MIND, BODY].map(c.held);

    test('the starter runes pay for a full, a dear and a low shelf, and no mind or body rune stays in the pack', async () => {
        for (const [shelf, coins, airs, clickTicks] of [[1000, 18, 25, 1], [876, 9, 25, 1], [500, 0, 14, 2], [58, 0, 14, 2], [21, 0, 14, 2], [2, 0, 14, 2]] as const) {
            const c = await trade({ shelf, pack: START });
            expect([shelf, c.why, ...left(c)]).toEqual([shelf, null, coins, airs, 6, 0, 0]);
            expect(c.refusals).toEqual([]);
            expect(c.clickTicks()).toBe(clickTicks);
            expect(c.ticks()).toBeLessThanOrEqual(clickTicks + 2);
        }
    });
    test('it waits at an empty shelf for the two runes that come back, and gives up when none comes', async () => {
        for (const shelf of [0, 1]) {
            const c = await trade({ shelf, pack: START });
            expect([c.why, ...left(c)]).toEqual([null, 0, 14, 6, 0, 0]);
            expect(c.ticks()).toBeLessThanOrEqual(24);
        }
        const c = await trade({ shelf: 0, pack: START, restock: false });
        expect(c.why).toBe('not bought 557');
        expect(c.ticks()).toBeLessThanOrEqual(30);
    });
    test('a buyer who comes first makes the runes dearer: the next clicks sell what is short', async () => {
        const c = await trade({ shelf: 876, pack: START, rival: 400 });
        expect(c.why).toBeNull();
        expect(c.held(EARTH)).toBe(6);
        expect(c.held(AIR)).toBeGreaterThanOrEqual(6);
    });
    test('a pack that cannot pay both keeps its coins and its air runes', async () => {
        const c = await trade({ shelf: 21, pack: { [COINS]: 10, [AIR]: 25, [EARTH]: 4 } });
        expect(c.why).toBe('2 earth runes cost 48 coins and the pack holds 10');
        expect(left(c)).toEqual([10, 25, 4, 0, 0]);
    });
});

describe('the stops of the first rows', () => {
    const GLOVES = 1059, ground = [{ id: GLOVES, x: 3234, z: 3151 }];
    test('The Restless Ghost takes the gloves of the witch and wears them', async () => {
        const r = roadside({ ground });
        await urhneyGlovesStop(r.q);
        r.end();
        expect(r.sent.map(a => a.type)).toEqual(['pickupItem', 'useInventoryItem']);
        expect(r.sent[1]).toMatchObject({ slot: 0, optionIndex: 2 });
    });
    test('it leaves the gloves when the account wears a pair or the quest is done, and goes on when the spawn is empty', async () => {
        for (const o of [{ ground, worn: [GLOVES] }, { ground, colour: COMPLETE }, { ground: [] }]) {
            const r = roadside(o);
            await urhneyGlovesStop(r.q);
            r.end();
            expect(r.sent).toEqual([]);
            expect(r.ticks()).toBeLessThanOrEqual(4);
        }
    });

    const CHEESE = 1985, cheese = [{ id: CHEESE, x: 3083, z: 3260, reachable: false }];
    test('the cheese on the table of Aggie is taken from the next tile, and an empty table costs 2 ticks', async () => {
        for (const [ground, takes] of [[cheese, 1], [[], 0]] as const) {
            const r = roadside({ ground: [...ground] }), walks: { x: number; z: number; level: number }[] = [];
            await aggieCheeseStop(r.q, async to => { walks.push(to); return { ok: true }; });
            r.end();
            expect(walks).toEqual([{ x: 3084, z: 3260, level: 0 }]);
            expect(r.sent.map(a => a.type)).toEqual(Array(takes).fill('pickupItem'));
            expect(r.q.cnt(CHEESE)).toBe(takes);
            expect(r.ticks()).toBeLessThanOrEqual(4);
        }
    });
    test('no walk to the cheese of Aggie with a cheese in the pack, a full pack or the witch served', async () => {
        for (const o of [{ ground: cheese, pack: [CHEESE] }, { ground: cheese, pack: Array(28).fill(946) }, { ground: cheese, colour: COMPLETE }]) {
            const r = roadside(o);
            await aggieCheeseStop(r.q);
            r.end();
            expect(r.sent).toEqual([]);
            expect(r.ticks()).toBeLessThanOrEqual(1);
        }
    });

    // The pack that fm-unlock.ts sorts: knife, pickaxe, six logs, bread and five stacks, beside the 14 mind and 2 body runes.
    const ROPE = 954, stacks = (o: Record<number, number>) => Object.entries(o).map(([id, count]) => ({ id: Number(id), count }));
    const SORTED = [946, 1265, 2309, ...Array(6).fill(1511), ...stacks({ 995: 25, 555: 6, 556: 25, 557: 4, 558: 14, 559: 2 })];
    const kitStop = async (o: Parameters<typeof roadside>[0], ned: 'sells' | 'gone', betty: 'sells' | 'closed') => {
        const r = roadside(o), visits: string[] = [];
        await waterfallKitStop(r.q, false, {
            ned: async () => { visits.push('ned'); if (ned === 'sells') r.pack.push({ id: ROPE, count: 1 }); },
            betty: async earth => { visits.push(`betty ${earth}`); if (betty === 'sells') r.pack.forEach((i, slot) => { if (i && (i.id === 558 || i.id === 559)) r.pack[slot] = null; }); },
        });
        r.end();
        return { visits, dropped: r.sent.filter(a => a.type === 'dropItem').length, items: r.pack.filter(Boolean).length };
    };
    test("Doric's Quest starts with at most 14 items, and Betty is not asked when Ned sold no rope", async () => {
        expect(await kitStop({ ground: [], pack: SORTED }, 'sells', 'sells')).toEqual({ visits: ['ned', 'betty 2'], dropped: 0, items: 14 });
        expect(await kitStop({ ground: [], pack: SORTED }, 'sells', 'closed')).toEqual({ visits: ['ned', 'betty 2'], dropped: 2, items: 14 });
        expect(await kitStop({ ground: [], pack: SORTED }, 'gone', 'sells')).toEqual({ visits: ['ned'], dropped: 2, items: 13 });
        // The quest is done, or the kit is in the pack: the runes are no one's to sell or drop.
        expect(await kitStop({ ground: [], pack: SORTED, colour: COMPLETE }, 'sells', 'sells')).toEqual({ visits: [], dropped: 0, items: 15 });
        const kit = [ROPE, 946, ...stacks({ 557: 6, 558: 15, 559: 2 }), ...Array(12).fill(1511)];
        expect(await kitStop({ ground: [], pack: kit }, 'sells', 'sells')).toEqual({ visits: [], dropped: 0, items: 17 });
        expect(bettyPurse(roadside({ ground: [], pack: kit }).q)).toEqual([]);
    });

    test('a stop at Aemad that cannot run says why, and Montai takes logs until his quest is complete', async () => {
        const lines: string[] = [], log = spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
        const poor = roadside({ ground: [], pack: stacks({ 995: 99 }) });
        try { await aemadStop(poor.q); } finally { log.mockRestore(); poor.end(); }
        expect(lines).toEqual(['QUEST_PASSING_STOP {"stop":"aemad","item":1759,"took":0,"why":"27 free slots, 99 coins"}']);
        for (const [colour, wants] of [[NOT_STARTED, true], [0xff0000, true], [COMPLETE, false]] as const) {
            const r = roadside({ ground: [], colour });
            r.end();
            expect(montaiWantsLogs(r.q)).toBe(wants);
        }
    });

    test('the Digsite Quest buys the gloves and boots that the account does not wear or carry, and only with coins and room', () => {
        expect(digKitShort(() => 0).map(i => i.id)).toEqual([1059, 1061]);
        const before = process.env.QUEST_PASSING_STOPS;
        const due = (o: { worn?: number[]; pack?: (number | Stack)[] }): boolean => { const r = roadside({ ...o, ground: [] }); r.end(); return digKitDue(r.q); };
        const coins = stacks({ 995: 20 });
        try {
            process.env.QUEST_PASSING_STOPS = '1';
            expect(due({ pack: coins })).toBe(true);
            expect(due({ worn: [1059], pack: coins })).toBe(true);
            expect(due({ worn: [1059], pack: [...coins, 1061] })).toBe(false);
            expect(due({ pack: stacks({ 995: 19 }) })).toBe(false);
            expect(due({ worn: [1059], pack: [...coins, ...Array(26).fill(946)] })).toBe(true);
            expect(due({ pack: [...coins, ...Array(26).fill(946)] })).toBe(false);
            delete process.env.QUEST_PASSING_STOPS;
            expect(due({ pack: coins })).toBe(false);
        } finally {
            if (before === undefined) delete process.env.QUEST_PASSING_STOPS; else process.env.QUEST_PASSING_STOPS = before;
        }
    });

    const LOG = 1511, tower = [[3106, 3160], [3106, 3159], [3105, 3159]].map(([x, z]) => ({ id: LOG, x: x!, z: z! }));
    test('the tower gives three of the six logs of Montai, and one slot stays free for the skull', async () => {
        for (const [o, takes] of [[{ ground: tower }, 3], [{ ground: tower, pack: Array(4).fill(LOG) }, 2], [{ ground: tower, pack: Array(6).fill(LOG) }, 0],
            [{ ground: tower, pack: Array(26).fill(946) }, 1], [{ ground: tower, pack: Array(27).fill(946) }, 0], [{ ground: tower, colour: COMPLETE }, 0]] as const) {
            const r = roadside({ ...o, ground: [...o.ground], pack: [...('pack' in o ? o.pack as number[] : [])] });
            await towerLogsStop(r.q);
            r.end();
            expect(r.sent.filter(a => a.type === 'pickupItem')).toHaveLength(takes);
        }
    });
});

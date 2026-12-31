import { parseSiteToken, siteBox } from '../../packages/core/src/site-census';
import { restockWait, shouldWaitOffline, waitRestockText } from '../../packages/core/src/wait-offline';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { appendShopSeen } from '../../packages/core/src/shop-seen';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { onlySlashInPack, lundailCoinsShort, lundailBladeMissing, LUNDAIL_TOPUP_MIN, lundailLawsBought, lundailRuneReport, lundailNatureShelfShort, parseLawsMin, parseNatureWait, lundailRawLawShort, lundailSuperheatShort, lundailTripLawShort, lundailTripPays, parseSuperheatTopUp, lundailHeldShort, lundailNaturesShort, lundailTripRunes, lundailRunesShort, mergeRuneShort, lundailFundedRunes, parseLapsToAgility, parseLundailLawArgs, parseNaturesToLevel, parseRunesHeld } from './lundail-laws';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { shopBuyAmount, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import {
    acquireCosmicRunes,
    ARDY_LEVER_TELEPORT_TICKS,
    GUNDAI_BANK_TILE,
    LUNDAIL_COIN_MARGIN,
    LUNDAIL_COIN_SPARE,
    LUNDAIL_WILD_HP_GAP,
    inLundailCellar,
    lundailBuyOrder,
    lundailCoinNeed,
    lundailCoinTake,
    lundailSlashSource,
    lundailTopUpFood,
    lundailWayIn,
    lapMeals,
    lapMealTake,
    lundailWayOut,
    inLundailHut,
    onLundailWay,
    onWildLapsWay,
    openGundaiBank,
    pickArdyLeverDialogOption,
    pullArdyLever,
} from '../../packages/workers/src/quest/legends-prep';
import { HIGH_ALCH_XP, LUNDAIL_DELTA, LUNDAIL_SELL, LUNDAIL_SHELF, lundailMaxAffordableNatures, lundailNatureCostRange, lundailSelfFundPlan, lundailShelfCost, parseLateQuests, pendingQuestMagicXp } from '../../packages/workers/src/market/lundail-shelf';
import { pendingQuestAgilityXp, WILDERNESS_LAP_XP, WILDERNESS_RIDGE_XP, wildernessLapsTo } from '../../packages/workers/src/agility/courses';
import { shopRules, shopUnitPrice } from '../../packages/workers/src/market/shop-price';
import { loadItems } from '../../packages/knowledge/src/runtime-catalog';
import { lundailLawTrip } from './regicide-prep';
import { lundailExitLaws, lundailExitWaters, lundailHeldWait, lundailLawLines, lundailLawLook, lundailLawWait, lundailThinWait, lundailMayGoOn, lundailMayStart, lundailWaited, lundailWayOpen, wildHunterError, type LundailGuard } from '../../packages/workers/src/quest/legends-prep';

test('lundail-laws takes an account and a law count of 0 to 250 (the Lundail shelf)', () => {
    expect(parseLundailLawArgs(['Acct', '10'])).toEqual({ account: 'Acct', want: 10 });
    expect(() => parseLundailLawArgs(['Acct'])).toThrow();
    expect(parseLundailLawArgs(['Acct', '0'])).toEqual({ account: 'Acct', want: 0 });
    expect(() => parseLundailLawArgs(['Acct', '-1'])).toThrow();
    expect(() => parseLundailLawArgs(['Acct', '251'])).toThrow();
});

test('the trip buys only the laws short of the count, with a slash item and coins banked', () => {
    const knife = 946, coins = 995, law = 563;
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116 }, 10)).toBe(10);
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116, [law]: 3 }, 10)).toBe(7);
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116, [law]: 10 }, 10)).toBe(0);
    expect(lundailLawTrip({ [coins]: 2116 }, 10)).toBe(0);
});

test('the trip also buys the Family Crest and Biohazard runes the bank lacks that Lundail stocks', () => {
    const knife = 946, death = 560, fire = 554, water = 555;
    // Live IronKilt: 0 death runes after crest-prep, the other crest runes banked.
    const bank = { [knife]: 1, [fire]: 109, 556: 100, [water]: 16, 557: 15 };
    expect(lundailRunesShort(bank, PRESETS as any).map((r) => [r.id, r.short])).toEqual([[death, 24]]);
    expect(lundailRunesShort({ ...bank, [death]: 24 }, PRESETS as any)).toEqual([]);
    expect(lundailRunesShort({ ...bank, [death]: 20, [water]: 10 }, PRESETS as any).map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!)).toEqual([[water, 6], [death, 4]]);
    // No slash item: no web passage, no trip.
    expect(lundailRunesShort({ [fire]: 0 }, PRESETS as any)).toEqual([]);
});

test('NATURES_TO_LEVEL buys the natures for High Alchemy casts to the level, at most the 250 of the shelf', () => {
    const axe = 1359, nature = 561;
    // Live IronKilt after Watch Tower: Magic 660,297 XP, 0 natures, a rune axe banked: 209 casts of 1,625 XP to 99.
    expect(lundailNaturesShort({ [axe]: 1 }, 660_297, 99).map((r) => [r.id, r.short])).toEqual([[nature, Math.ceil((xpForLevel(99) - 660_297) / 1625)]]);
    expect(Math.ceil((xpForLevel(99) - 660_297) / 1625)).toBe(209);
    expect(lundailNaturesShort({ [axe]: 1, [nature]: 200 }, 660_297, 99).map((r) => r.short)).toEqual([9]);
    expect(lundailNaturesShort({ [axe]: 1, [nature]: 209 }, 660_297, 99)).toEqual([]);
    // At most one nature for each item to cast on.
    expect(lundailNaturesShort({ [axe]: 1, [nature]: 10 }, 660_297, 99, 60).map((r) => r.short)).toEqual([50]);
    expect(lundailNaturesShort({ [axe]: 1 }, 660_297, 99, 0)).toEqual([]);
    // Magic 99,500: more casts than the shelf holds.
    expect(lundailNaturesShort({ [axe]: 1 }, 99_500, 99).map((r) => r.short)).toEqual([250]);
    expect(lundailNaturesShort({ [axe]: 1 }, xpForLevel(99), 99)).toEqual([]);
    // No level or no slash item: no natures.
    expect(lundailNaturesShort({ [axe]: 1 }, 660_297, undefined)).toEqual([]);
    expect(lundailNaturesShort({}, 660_297, 99)).toEqual([]);
    expect(parseNaturesToLevel(undefined)).toBeUndefined();
    expect(parseNaturesToLevel('99')).toBe(99);
    expect(() => parseNaturesToLevel('40')).toThrow();
});

test('the nature buy takes every banked coin: IronKilt banks 14,456 of 19,682 for 209 natures (16,630 coins)', () => {
    // 209 natures cost 16,630 from a full shelf, more than the bank holds, so the trip withdraws the whole stack. The 5,226
    // pack coins stay in the pack (openBankChecked deposits nothing), so the trip carries all 19,682.
    const nature = 561;
    expect(lundailShelfCost(nature, 209)).toBe(16_630);
    expect(lundailCoinTake(14_456, [{ id: nature, short: 209 }])).toBe(14_456);
    expect(lundailCoinTake(14_456, [{ id: nature, short: 209 }]) + 5_226).toBe(19_682);
    expect(lundailCoinTake(50_000, [{ id: nature, short: 209 }])).toBe(Math.ceil(16_630 * LUNDAIL_COIN_MARGIN) + LUNDAIL_COIN_SPARE);
    expect(lundailCoinTake(50_000, [])).toBe(0);
    expect(lundailCoinTake(0, [{ id: nature, short: 209 }])).toBe(0);
});

test('the teleport float takes the coins of its runes, not the whole bank, into the Wilderness', () => {
    // HaggisIron before lundail-runes: 8,950 banked coins, 24 air, 5 fire, 3 water, 10 earth. The float buys 24 laws and
    // the runes short of RUNES_HELD (83 air, 4 fire, 4 water): 2,015 coins from a full shelf.
    const lines = [{ id: 563, short: 24 }, { id: 556, short: 83 }, { id: 554, short: 4 }, { id: 555, short: 4 }];
    const price = lines.reduce((n, l) => n + lundailShelfCost(l.id, l.short), 0);
    expect(price).toBe(2_015);
    expect(lundailCoinTake(8_950, lines)).toBe(Math.ceil(price * LUNDAIL_COIN_MARGIN) + LUNDAIL_COIN_SPARE);
    expect(lundailCoinTake(8_950, lines)).toBeLessThan(3_200);
    // The margin covers a law shelf that other players bought 30 units down: 24 laws from 220 cost more than from 250.
    const shelf = LUNDAIL_SHELF[563]!;
    let bought = 0;
    for (let k = 0; k < 24; k++) bought += shopUnitPrice(shelf.cost, LUNDAIL_SELL, LUNDAIL_DELTA, shelf.base - 30 - k, shelf.base);
    expect(bought - lundailShelfCost(563, 24) + price).toBeLessThan(lundailCoinTake(8_950, lines));
    // Lundail sells no unit past its shelf count.
    expect(lundailShelfCost(564, 25)).toBe(lundailShelfCost(564, 20));
    expect(lundailShelfCost(995, 10)).toBe(0);
});

test('LUNDAIL_SHELF matches the content: mage_arena.inv stock, item cost, the npc sell and delta', () => {
    const [rule] = shopRules(/^lundail$/i, { x: 2536, z: 4719 });
    expect(rule?.inv).toBe('magearena_runeshop');
    expect([rule!.sell, rule!.delta]).toEqual([LUNDAIL_SELL, LUNDAIL_DELTA]);
    const items = loadItems();
    for (const [id, line] of Object.entries(LUNDAIL_SHELF)) {
        const item = items.find((i) => i.id === Number(id))!;
        expect([item.debugname, item.cost, rule!.stock.get(item.debugname)]).toEqual([item.debugname, line.cost, line.base]);
    }
    expect(Object.keys(LUNDAIL_SHELF).length).toBe(rule!.stock.size);
});

test('a trip for natures alone waits until the shelf can hold them (live Haggisnt: 286 ticks for a shelf of 5)', () => {
    const base = mkdtempSync(join(tmpdir(), 'lundail-seen-'));
    try {
        const seen = (at: number, count: number) => appendShopSeen('live', { at, tick: 1, bot: 'Haggisnt', shop: "lundails-arena-side-rune-shop", items: [{ id: 561, name: 'Nature rune', count }] }, base);
        const short = (natures: number, now: number) => lundailNatureShelfShort('Haggisnt', natures, now, base);
        const pays = (lawShort: number, natures: number, now: number, laps = 0) => lundailTripPays(lawShort, [{ id: 561, short: natures }], {}, laps, (n) => short(n, now));
        const empty = 1_798_514_839_596, back = 1_798_518_389_752;
        expect(pays(0, 35, back)).toBe(true); // No look on record: the shelf counts as full.
        seen(empty - 10_000, 250);
        expect(pays(0, 35, back)).toBe(true);
        seen(empty, 0);
        expect(pays(0, 35, back)).toBe(false);
        expect(pays(1, 35, back)).toBe(true); // Laws or laps carry the trip.
        expect(pays(0, 35, back, 3)).toBe(true);
        expect(pays(0, 35, empty + 36 * 300 * 400 * 1.2)).toBe(true);
        // A large shortfall does not wait for the whole shelf.
        expect(pays(0, 240, empty + 90 * 300 * 400)).toBe(false);
        expect(pays(0, 240, empty + 101 * 300 * 400 * 1.2)).toBe(true);
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('the trip reports the runes that came and the ones that are still short', () => {
    // Run 52710924730: the shelf held 62 of 199 air runes, and the bank had 8.
    expect(lundailRuneReport([{ id: 556, short: 199 }, { id: 554, short: 129 }], { 556: 8 }, { 556: 70, 554: 129 })).toEqual([
        { id: 556, want: 199, bought: 62, short: 137, banked: 70 }, { id: 554, want: 129, bought: 129, short: 0, banked: 129 }]);
});

test('the trip reports the laws that came, not the laws that it asked for', () => {
    expect(lundailLawsBought(0, 19, 94)).toEqual({ bought: 19, short: 75 }); // Live plan-10-lundail-runes: 19 on the shelf.
    expect(lundailLawsBought(0, 94, 94)).toEqual({ bought: 94, short: 0 });
    expect(lundailLawsBought(5, 34, 32)).toEqual({ bought: 27, short: 0 });
    expect(lundailLawsBought(107, 107, 107)).toEqual({ bought: 0, short: 0 });
    expect(lundailLawsBought(10, 8, 107)).toEqual({ bought: 0, short: 99 });
});

test('RUNES_HELD buys the teleport runes the bank lacks on the same trip, one stock line for each rune', () => {
    const knife = 946, air = 556, fire = 554, water = 555, earth = 557;
    expect(parseRunesHeld(undefined)).toEqual({});
    expect(parseRunesHeld('556:107,554:9')).toEqual({ [air]: 107, [fire]: 9 });
    expect(() => parseRunesHeld('563:5')).toThrow('RUNES_HELD');
    expect(() => parseRunesHeld('556:0')).toThrow('RUNES_HELD');
    expect(() => parseRunesHeld('556')).toThrow('RUNES_HELD');
    // HaggisIron's bank: 24 air, 5 fire, 3 water, 10 earth and a knife.
    const bank = { [knife]: 1, [air]: 24, [fire]: 5, [water]: 3, [earth]: 10 };
    const held = { [air]: 107, [fire]: 9, [water]: 7, [earth]: 3 };
    expect(lundailHeldShort(bank, held).map((r) => [r.id, r.short])).toEqual([[fire, 4], [water, 4], [air, 83]]);
    expect(lundailHeldShort({ ...bank, [knife]: 0 }, held)).toEqual([]);
    const merged = mergeRuneShort(lundailHeldShort(bank, held), [{ id: water, pattern: /^water rune$/i, short: 6 }]);
    expect(merged.map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!)).toEqual([[fire, 4], [water, 6], [air, 83]]);
});

test('the natures of RUNES_HELD come before the laws, and the natures of the alchs after them', () => {
    const air = 556, nature = 561, law = 563, bank = { 946: 1 };
    const order = (lines: ReturnType<typeof lundailTripRunes>) => lundailBuyOrder([{ id: law, pattern: /^law rune$/i, short: 94 }], lines).map((r) => r.id);
    expect(order(lundailTripRunes(bank, {}, 0, undefined, { [air]: 219, [nature]: 21 }))).toEqual([air, nature, law]);
    // The alch trip asks for hundreds of natures: its line is the larger one, and the laws come first.
    expect(order(lundailTripRunes(bank, {}, 500_000, 99, { [air]: 100, [nature]: 21 }))).toEqual([air, law, nature]);
});

test('with RUNES_HELD the trip buys that list and not the preset runes; without it, the presets as before', () => {
    const knife = 946, air = 556, fire = 554, water = 555, earth = 557, death = 560;
    // HaggisIron's bank: no death runes, which the Family Crest preset wants.
    const bank = { [knife]: 1, [air]: 24, [fire]: 5, [water]: 3, [earth]: 10 };
    const held = { [air]: 107, [fire]: 9, [water]: 7, [earth]: 3 };
    const ids = (rs: { id: number; short: number }[]) => rs.map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!);
    expect(ids(lundailTripRunes(bank, PRESETS as any, 0, undefined, held))).toEqual([[fire, 4], [water, 4], [air, 83]]);
    expect(ids(lundailTripRunes(bank, PRESETS as any, 0, undefined, {})).some(([id]) => id === death)).toBe(true);
});

test('a Superheat top-up buys the natures short of its bars and leaves the alch row its count on the shelf', () => {
    const knife = { 946: 1 };
    expect(parseSuperheatTopUp({})).toBeUndefined();
    expect(parseSuperheatTopUp({ NATURES_TOTAL: '685', NATURES_LEAVE: '87' })).toEqual({ total: 685, leave: 87 });
    expect(() => parseSuperheatTopUp({ NATURES_TOTAL: '685' })).toThrow('NATURES_LEAVE');
    expect(lundailSuperheatShort(knife, 685, 87).map(r => [r.id, r.short, r.leave])).toEqual([[561, 685, 87]]);
    expect(lundailSuperheatShort({ ...knife, 561: 600 }, 685, 87).map(r => r.short)).toEqual([85]);
    // Too few to pay for the trip, or no slash item for the webs: no buy.
    expect(lundailSuperheatShort({ ...knife, 561: 685 - LUNDAIL_TOPUP_MIN + 1 }, 685, 87)).toEqual([]);
    expect(lundailSuperheatShort({}, 685, 87)).toEqual([]);
});

test('the Lundail trip takes the first slash weapon worn or banked, the worn one on a tie', () => {
    expect(lundailSlashSource({ 1333: 1 }, [1359])).toEqual({ id: 1333, worn: false });
    expect(lundailSlashSource({}, [1359, 1115])).toEqual({ id: 1359, worn: true });
    expect(lundailSlashSource({ 995: 500 }, [1115])).toBeUndefined();
    // HaggisIron plan-61: the Mithril scimitar worn, the rune axe just banked. The scimitar stays.
    expect(lundailSlashSource({ 1359: 1 }, [1151, 1329])).toEqual({ id: 1329, worn: true });
    expect(lundailSlashSource({ 1329: 1 }, [1329])).toEqual({ id: 1329, worn: true });
});

test('a Lundail trip takes food to top HP up before the Wilderness lever, beyond its 4 carried', () => {
    const carried = [{ id: 385, amount: 4 }];
    // Live HaggisIron at the plan-69 restart: HP 28 of 99 entered the Wilderness with no eat.
    // 28 to 80 is 52 HP: 2 more sharks (40), then 2 salmon (18).
    expect(lundailTopUpFood(28, 99, { 385: 6, 329: 50 }, carried)).toEqual([{ id: 385, amount: 2 }, { id: 329, amount: 2 }]);
    expect(lundailTopUpFood(28, 99, { 385: 4, 329: 184, 333: 289 }, carried)).toEqual([{ id: 329, amount: 6 }]);
    // At the line already: nothing extra.
    expect(lundailTopUpFood(99 - LUNDAIL_WILD_HP_GAP + 1, 99, { 385: 10 }, carried)).toEqual([]);
    expect(lundailTopUpFood(28, 99, {}, [])).toEqual([]);
});

test('lundailSelfFundPlan self-funds 250 natures + laws/presets from banked iron platebodies & willow longbows in 3 rounds', () => {
    const otherRunesCost = lundailShelfCost(563, 53) + lundailShelfCost(556, 100) + lundailShelfCost(555, 16) + lundailShelfCost(557, 15) + lundailShelfCost(554, 70) + lundailShelfCost(560, 24) + lundailShelfCost(564, 4);
    const bank = { 1387: 1, 1115: 49, 847: 401 };
    const plan = lundailSelfFundPlan({ magicXp: xpForLevel(56), toLevel: 99, bank, otherRunesCost });
    expect(plan.eligible).toBe(true);
    expect(plan.naturesNeeded).toBe(250);
    expect(plan.seedCoins).toBe(lundailNatureCostRange(0, 20) + 100);
    expect(plan.seedCoins).toBeLessThan(700);
    expect(plan.rounds).toBeLessThanOrEqual(4);
    expect(plan.alchPlan).toEqual([
        { id: 1115, name: 'iron_platebody', count: 49 },
        { id: 847, name: 'willow_longbow', count: 201 },
    ]);
    expect(plan.endCoins).toBeGreaterThan(20_000);
    // Exact boundary checks: below Magic 55, missing fire staff, or insufficient alchables fall back cleanly.
    expect(lundailSelfFundPlan({ magicXp: xpForLevel(54), toLevel: 99, bank, otherRunesCost }).eligible).toBe(false);
    expect(lundailSelfFundPlan({ magicXp: xpForLevel(56), toLevel: 99, bank: { 1115: 49, 847: 401 }, otherRunesCost }).eligible).toBe(false);
    expect(lundailSelfFundPlan({ magicXp: xpForLevel(56), toLevel: 99, bank: { 1387: 1, 847: 10 }, otherRunesCost }).eligible).toBe(false);
    expect(lundailMaxAffordableNatures(lundailNatureCostRange(0, 20), 250, 250)).toBe(20);
    expect(lundailMaxAffordableNatures(lundailNatureCostRange(0, 20) - 1, 250, 250)).toBe(19);
});

test('a self-fund trip that stopped goes on with its notes, natures and coins, and asks for no more coins than it has', () => {
    const casts = 150, otherRunesCost = 9_000, magicXp = xpForLevel(99) - casts * HIGH_ALCH_XP;
    const at = (coins: number, natures: number, owned: Record<number, number>) =>
        lundailSelfFundPlan({ magicXp, toLevel: 99, bank: { 1387: 1, 995: coins, 561: natures, ...owned }, otherRunesCost });
    const seedCoins = lundailNatureCostRange(0, 20) + 100;
    // Right after a buy: 3 coins, 40 natures, and notes for all but 5 of the casts.
    const mid = at(3, 40, { 848: casts - 5, 847: 200 });
    expect(mid).toMatchObject({ eligible: true, seedCoins: 3, naturesHeld: 40, naturesNeeded: casts - 40 });
    expect(mid.alchPlan).toEqual([{ id: 847, name: 'willow_longbow', count: casts }]);
    // The natures of the last buy, and none left to buy.
    expect(at(50, casts, { 848: casts })).toMatchObject({ eligible: true, seedCoins: 50, naturesHeld: casts, naturesNeeded: 0, rounds: 0 });
    // Before the first buy the trip holds the seed.
    expect(at(seedCoins, 0, { 1116: 49, 848: casts })).toMatchObject({ eligible: true, seedCoins, naturesHeld: 0 });
    // Natures in the bank without notes are no trip: they stay for the alch step after it.
    expect(at(3, 40, { 847: 401 })).toMatchObject({ eligible: true, seedCoins, naturesHeld: 0, naturesNeeded: casts - 40 });
});

// The Wilderness from the Deserted Keep lever to Lundail's cellar: three webs and three levers. A walk that meets a
// web which stands has no way.
function lundailWorld(x: number, z: number, worn: number) {
    const at = { worldX: x, worldZ: z, level: 0 }, labels: string[] = [];
    const web = (wx: number, wz: number) => ({ id: 733, x: wx, z: wz, name: 'Web', optionsWithIndex: [{ text: 'Slash', opIndex: 1 }] });
    const webs = [web(3158, 3951), web(3095, 3957), web(3093, 3957)];
    const locs = [...webs, { id: 5959, x: 3090, z: 3956, name: 'Lever' }, { id: 5960, x: 2539, z: 4712, name: 'Lever' }, { id: 1815, x: 3153, z: 3923, name: 'Lever' }];
    // Web k stands between room k and room k + 1: the lever, the way, the gap between the two webs, the hut.
    const room = (p: { x: number; z: number }) => p.z > 10000 ? -30 : p.z > 4600 ? -10 : p.z < 3500 ? -20 : inLundailHut({ worldX: p.x, worldZ: p.z, level: 0 }) ? (p.x <= 3092 ? 3 : 2) : p.x > 3085 && p.z <= 3950 ? 0 : 1;
    const go = (p: { x: number; z: number }) => {
        const [from, to] = [room({ x: at.worldX, z: at.worldZ }), room(p)];
        if (from !== to && (from < 0 || to < 0)) throw Error(`no way from ${at.worldX},${at.worldZ} to ${p.x},${p.z}`);
        for (let k = Math.min(from, to); k < Math.max(from, to); k++) if (locs.includes(webs[k]!)) throw Error(`web ${k + 1} stands on the way to ${p.x},${p.z}`);
        Object.assign(at, { worldX: p.x, worldZ: p.z });
    };
    const lands: Record<number, [number, number]> = { 5959: [2539, 4712], 5960: [3090, 3956], 1815: [2562, 3311], 2307: [2998, 3916], 1755: [3005, 3962] };
    const st = () => ({ tick: 1, player: at, equipment: [{ id: worn }], nearbyNpcs: [], gameMessages: [], bank: { isOpen: false, items: [] } });
    const q = {
        s: {
            sdk: { getState: st, getSkill: () => ({ baseLevel: 99 }), getSkillXp: () => 315_612 },
            tick: () => 1,
            direct: async (a: { type: string; x: number; z: number }) => { if (a.type === 'walkTo') go(a); },
        },
        st, inv: () => [], has: () => false, cnt: () => 0, hp: () => 99, pos: () => at, lvl: () => 0,
        cheb: (a: number, b: number) => Math.max(Math.abs(a - at.worldX), Math.abs(b - at.worldZ)),
        dialogOpen: () => false, guard: async () => {}, waitTicks: async () => {}, waitUntil: async (pred: () => boolean) => pred(),
        findLoc: (pred: (l: unknown) => boolean) => locs.find((l) => Math.abs(l.x - at.worldX) <= 14 && Math.abs(l.z - at.worldZ) <= 14 && pred(l)),
        walk: async (label: string, points: { x: number; z: number }[]) => { labels.push(label); for (const p of points) go(p); },
        opLoc: async (l: { id: number }) => {
            labels.push(`op ${l.id}`);
            if (l.id === 733) locs.splice(locs.indexOf(l as never), 1);
            else Object.assign(at, { worldX: lands[l.id]![0], worldZ: lands[l.id]![1] });
        },
        fail: async (msg: string) => { throw Error(msg); },
    };
    // The two webs of the hut stand no more for a player who came through them.
    const open = () => { for (const w of webs.slice(1)) locs.splice(locs.indexOf(w), 1); };
    return { q: q as unknown as QuestPrepHandle, labels, at, open };
}
const RUNE_SCIMITAR = 1333, ARDOUGNE_LEVER = { worldX: 2562, worldZ: 3311 };

test('from each place where a Lundail trip can stop, the way in ends in the cellar and the way out at Ardougne', async () => {
    for (const [x, z] of [[3154, 3924], [3158, 3950], [3158, 3952], [3140, 3957], [3104, 3955], [3096, 3957], [3094, 3957], [3092, 3957], [3091, 3958], [3092, 3959], [3094, 3955], [3088, 3957]] as const) {
        expect(onLundailWay({ worldX: x, worldZ: z, level: 0 })).toBe(true);
        const inward = lundailWorld(x, z, RUNE_SCIMITAR);
        await lundailWayIn(inward.q, RUNE_SCIMITAR);
        expect(inLundailCellar(inward.at)).toBe(true);
        const outward = lundailWorld(x, z, RUNE_SCIMITAR);
        await lundailWayOut(outward.q, RUNE_SCIMITAR);
        expect(outward.at).toMatchObject(ARDOUGNE_LEVER);
    }
    for (const [x, z] of [[2561, 3311], [3185, 3440], [3091, 3500]] as const) expect(onLundailWay({ worldX: x, worldZ: z, level: 0 })).toBe(false);
});

/** Laps in the fake world: each takes the player from the start of the course to the foot of its rocks. */
function fakeLaps(world: ReturnType<typeof lundailWorld>, laps: number, fail?: string) {
    let left = laps;
    return {
        left: () => left,
        run: async (n: number) => {
            world.labels.push(`laps ${n}`);
            if (fail) return { ok: false, detail: fail };
            left -= n;
            Object.assign(world.at, { worldX: 2995, worldZ: 3933 });
            return { ok: true, detail: 'done' };
        },
    };
}

test('the laps of the Wilderness course lie between the webs of the hut and the lever, and a stopped trip goes on with them', async () => {
    const out = ['to lundail lever out', 'op 5960', 'op 733', 'op 733', 'laps 4', 'op 2307', 'to wildy web 1 out', 'op 733', 'to wildoutlever lundail', 'op 1815'];
    const cellar = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    await lundailWayOut(cellar.q, RUNE_SCIMITAR, fakeLaps(cellar, 4));
    expect(cellar.labels).toEqual(out);
    expect(cellar.at).toMatchObject(ARDOUGNE_LEVER);
    // On the course, in its pit and in the wolf pit the webs of the hut are behind the player.
    for (const [x, z] of [[2996, 3955], [3004, 10357], [3001, 3923], [3040, 3928]] as const) {
        expect(onWildLapsWay({ worldX: x, worldZ: z, level: 0 })).toBe(true);
        const world = lundailWorld(x, z, RUNE_SCIMITAR);
        world.open();
        await lundailWayOut(world.q, RUNE_SCIMITAR, fakeLaps(world, 2));
        expect(world.labels.slice(0, 2)).toEqual(['laps 2', 'op 2307']);
        expect(world.at).toMatchObject(ARDOUGNE_LEVER);
    }
    for (const [x, z] of [[3096, 3957], [2561, 3311], [2543, 4713]] as const) expect(onWildLapsWay({ worldX: x, worldZ: z, level: 0 })).toBe(false);
    // With no lap left to run the trip goes to the lever at once.
    const done = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    await lundailWayOut(done.q, RUNE_SCIMITAR, fakeLaps(done, 0));
    expect(done.labels).toEqual(out.filter((l) => !['laps 4', 'op 2307'].includes(l)));
});

test('laps that fail leave the trip its way out, and a death on the course ends it in Lumbridge', async () => {
    const tired = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    await lundailWayOut(tired.q, RUNE_SCIMITAR, fakeLaps(tired, 4, 'low HP: no owned food'));
    expect(tired.labels.filter((l) => l.startsWith('laps'))).toEqual(['laps 4']);
    expect(tired.at).toMatchObject(ARDOUGNE_LEVER);
    // Hosted route, seed 9: the eighth fall left the player in the pit without food, and no walk leads out of it.
    const fallen = lundailWorld(2535, 4719, RUNE_SCIMITAR), lap = fakeLaps(fallen, 4);
    await lundailWayOut(fallen.q, RUNE_SCIMITAR, { ...lap, run: async (n) => { await lap.run(n); Object.assign(fallen.at, { worldX: 3004, worldZ: 10357 }); return { ok: false, detail: 'low HP: no owned food' }; } });
    expect(fallen.labels.slice(4, 7)).toEqual(['laps 4', 'op 1755', 'op 2307']);
    expect(fallen.at).toMatchObject(ARDOUGNE_LEVER);
    const dead = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    const laps = fakeLaps(dead, 4);
    await lundailWayOut(dead.q, RUNE_SCIMITAR, { ...laps, run: async (n) => { await laps.run(n); Object.assign(dead.at, { worldX: 3222, worldZ: 3218 }); return { ok: false, detail: 'died' }; } });
    expect(dead.at).toMatchObject({ worldX: 3222, worldZ: 3218 });
    expect(dead.labels.at(-1)).toBe('laps 4');
});

test('the pack holds the 4 meals of the trip for 4 laps, and one more for each two laps beyond them', () => {
    expect([0, 1, 4, 5, 6, 10, 13].map((n) => lapMeals(n))).toEqual([4, 4, 4, 5, 5, 7, 9]);
});

test('the meals fill the pack before the laps, because a player can attack there', () => {
    const salmon = (n: number) => Array.from({ length: n }, () => ({ id: 329, count: 1 })), slash = { id: RUNE_SCIMITAR, count: 1 };
    // The bank of live WeeHaggis at the trip where a player took 163 HP and the 8 meals of the pack ran out.
    const bank = { 329: 16, 333: 14, 361: 3 };
    expect(lapMealTake(13, [slash, ...salmon(4)], bank)).toEqual([{ id: 361, amount: 3 }, { id: 329, amount: 16 }, { id: 333, amount: 2 }]);
    // Two slots stay free, also when the pack holds other items.
    expect(lapMealTake(4, [slash, slash, slash, ...salmon(20)], bank)).toEqual([{ id: 361, amount: 3 }]);
    expect(lapMealTake(4, [slash, ...salmon(4)], {})).toEqual([]);
    // No laps to run: the 4 meals of the trip are enough.
    expect(lapMealTake(0, [slash, ...salmon(4)], bank)).toEqual([]);
});

test('the alch row runs the laps that the quests to Troll Romance leave to Agility 99', () => {
    const pending = (late: string[]) => pendingQuestAgilityXp(() => false, new Set(late));
    // The Agility XP of six route runs at the row: 315,612 to 316,000.
    for (const xp of [315_612, 316_000]) expect(wildernessLapsTo(xp, 99, pending(['The Fremennik Trials']), 2)).toBe(4);
    expect(wildernessLapsTo(315_612, 99, pending([]), 2)).toBe(0);
    // One lap without its bonus leaves one more to run.
    const after = 315_612 + 4 * WILDERNESS_LAP_XP + WILDERNESS_RIDGE_XP;
    expect(wildernessLapsTo(after, 99, pending(['The Fremennik Trials']), 1)).toBe(0);
    expect(wildernessLapsTo(after - 12_472, 99, pending(['The Fremennik Trials']), 1)).toBe(1);
    // Every quest done: the course alone trains the rest.
    expect(pendingQuestAgilityXp(() => true)).toBe(0);
    expect(parseLapsToAgility(undefined)).toBeUndefined();
    expect(parseLapsToAgility('99')).toBe(99);
    expect(parseLapsToAgility('99', '1')).toBeUndefined();
    expect(parseLapsToAgility('99', '0')).toBe(99);
    expect(() => parseLapsToAgility('40')).toThrow('LAPS_TO_AGILITY');
    expect([...parseLateQuests('Horror from the Deep, The Fremennik Trials')]).toEqual(['Horror from the Deep', 'The Fremennik Trials']);
    expect(pendingQuestMagicXp(() => false, parseLateQuests('Horror from the Deep'))).toBe(pendingQuestMagicXp(() => false) - 116_550);
});

test('a trip that stopped in the cellar with nothing left to buy leaves by the lever of the cellar, not by the Ardougne lever', async () => {
    const world = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    let banked: Record<number, number> | undefined;
    await acquireCosmicRunes(world.q, { [RUNE_SCIMITAR]: 1 }, 0, 0, [], { onGundaiBanked: (info) => { banked = info.bank; } });
    expect(world.labels).toEqual(['to lundail lever out', 'op 5960', 'op 733', 'op 733', 'to wildy web 1 out', 'op 733', 'to wildoutlever lundail', 'op 1815']);
    expect(world.at).toMatchObject(ARDOUGNE_LEVER);
    expect(banked).toBeDefined();
    // On the surface a trip with nothing to buy does not start.
    const surface = lundailWorld(2618, 3332, RUNE_SCIMITAR);
    await acquireCosmicRunes(surface.q, { [RUNE_SCIMITAR]: 1 }, 0, 0);
    expect(surface.labels).toEqual([]);
});

test('lundailTripLawShort buys full law shortfall when cellar self-fund pays despite seed-only bank coins', () => {
    // Probe 50691161825 s7/s8 regression: bank had 666 gp (seed coins only) and 42 laws (want=51 -> rawShort=9).
    // lundailLawTrip gates on (9+2)*100 = 1100 gp and returns 0, while self-fund alching earns >34k gp in the cellar.
    const bank = { 946: 1, 995: 666, 563: 42, 555: 16 };
    expect(lundailLawTrip(bank, 51)).toBe(0);
    expect(lundailRawLawShort(bank, 51)).toBe(9);
    expect(lundailTripLawShort(bank, 51, false)).toBe(0);
    expect(lundailTripLawShort(bank, 51, true)).toBe(9);
    // Without a slash item or when already at target, still returns 0.
    expect(lundailTripLawShort({ 995: 666, 563: 42 }, 51, true)).toBe(0);
    expect(lundailTripLawShort({ 946: 1, 995: 666, 563: 51 }, 51, true)).toBe(0);
});

test('openGundaiBank talks to Gundai, waits across ticks for gundai.rs2 continues/choice2/isWaiting, and returns bank counts', async () => {
    let stage = 0;
    let pendingStage: number | null = null;
    let pendingDelay = 0;
    const clicks: number[] = [];
    const advanceTick = () => {
        if (pendingStage !== null) {
            if (pendingDelay > 0) {
                pendingDelay--;
            } else {
                stage = pendingStage;
                pendingStage = null;
            }
        }
    };
    const st = () => ({
        player: { worldX: GUNDAI_BANK_TILE.x, worldZ: GUNDAI_BANK_TILE.z, level: 0 },
        nearbyNpcs: [{ index: 902, name: 'Gundai', x: GUNDAI_BANK_TILE.x, z: GUNDAI_BANK_TILE.z }],
        dialog: stage === 1
            ? { isOpen: true, isWaiting: false, text: 'Hello, what are you doing out here?', options: [] }
            : stage === 2
                ? { isOpen: true, isWaiting: true, text: 'waiting...', options: [] }
                : stage === 3
                    ? { isOpen: true, isWaiting: false, text: "I'm a banker, the only one around these dangerous parts.", options: [] }
                    : stage === 4
                        ? { isOpen: true, isWaiting: false, text: 'Select an Option', options: [{ index: 0, text: "Cool, I'd like to access my bank account please." }, { index: 1, text: 'Well, now I know.' }] }
                        : { isOpen: false, isWaiting: false, options: [] },
        bank: stage >= 5
            ? { isOpen: true, items: [{ id: 1387, count: 1 }, { id: 1115, count: 49 }] }
            : { isOpen: false, items: [] },
    });
    const q: any = {
        s: {
            sdk: {
                getState: st,
                sendClickDialog: async (idx: number) => {
                    clicks.push(idx);
                    // Never mutate state synchronously: server processes click on the next tick (2 ticks for choice -> @openbank).
                    if (stage === 1) { pendingStage = 2; pendingDelay = 0; }
                    else if (stage === 3) { pendingStage = 4; pendingDelay = 0; }
                    else if (stage === 4) { pendingStage = 5; pendingDelay = 1; }
                    return { success: true };
                },
            },
        },
        st,
        cheb: () => 1,
        dialogOpen: () => st().dialog.isOpen,
        guard: async () => {},
        walk: async () => {},
        talkTo: async () => { pendingStage = 1; pendingDelay = 0; },
        waitTicks: async (n = 1) => {
            for (let i = 0; i < n; i++) {
                if (stage === 2 && pendingStage === null) stage = 3;
                else advanceTick();
            }
        },
        waitUntil: async (pred: () => boolean, ticks = 6) => {
            for (let i = 0; i < ticks; i++) {
                if (pred()) return true;
                advanceTick();
            }
            return pred();
        },
        fail: async (msg: string) => { throw Error(msg); },
    };
    const counts = await openGundaiBank(q);
    expect(clicks).toEqual([0, 0, 0]);
    expect(counts).toEqual({ 1387: 1, 1115: 49 });
});

test('pickArdyLeverDialogOption prefers permanent warning suppression over option 1', () => {
    const opts = [
        { text: "Yes I'm brave.", index: 1 },
        { text: 'Eep! The wilderness... No thank you.', index: 2 },
        { text: "Yes please, don't show this message again.", index: 3 },
    ];
    expect(pickArdyLeverDialogOption(opts)?.index).toBe(3);
    expect(pickArdyLeverDialogOption(opts.slice(0, 2))?.index).toBe(1);
    expect(pickArdyLeverDialogOption([])).toBeUndefined();
});

test('pullArdyLever suppresses warning on first pull and never re-clicks lever during the 7-tick teleport delay', async () => {
    expect(ARDY_LEVER_TELEPORT_TICKS).toBeGreaterThanOrEqual(7);
    let warningOff = false;
    for (const trip of [1, 2] as const) {
        let tick = 0;
        let wz = 3311;
        let delayedUntil = -1;
        let landAt = -1;
        let stage: 0 | 1 | 2 = 0;
        const clicks: number[] = [];
        let opCount = 0;
        const refusedOps: number[] = [];
        const st = () => ({
            player: { worldX: wz > 3800 ? 3154 : 2561, worldZ: wz, level: 0 },
            dialog: stage === 1
                ? { isOpen: true, isWaiting: false, options: [{ text: 'Click here to continue', index: 0 }] }
                : stage === 2
                    ? {
                        isOpen: true,
                        isWaiting: false,
                        options: [
                            { text: "Yes I'm brave.", index: 1 },
                            { text: 'Eep! The wilderness... No thank you.', index: 2 },
                            { text: "Yes please, don't show this message again.", index: 3 },
                        ],
                    }
                    : { isOpen: false, isWaiting: false, options: [] },
        });
        const q: any = {
            s: {
                sdk: {
                    getState: st,
                    sendClickDialog: async (idx: number) => {
                        clicks.push(idx);
                        if (stage === 1) {
                            stage = 2;
                        } else if (stage === 2) {
                            if (idx === 3) warningOff = true;
                            stage = 0;
                            delayedUntil = tick + 7;
                            landAt = tick + 7;
                        }
                        return { success: true };
                    },
                },
            },
            st,
            pos: () => st().player,
            dialogOpen: () => st().dialog.isOpen,
            findLoc: () => ({ id: 1814, x: 2561, z: 3311 }),
            guard: async () => {},
            opLoc: async () => {
                opCount++;
                if (tick < delayedUntil) {
                    refusedOps.push(tick);
                    return;
                }
                if (!warningOff) stage = 1;
                else {
                    delayedUntil = tick + 7;
                    landAt = tick + 7;
                }
            },
            waitTicks: async (n = 1) => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    if (landAt >= 0 && tick >= landAt) wz = 3924;
                }
            },
            fail: async (msg: string) => { throw Error(msg); },
        };
        await pullArdyLever(q);
        expect(wz).toBe(3924);
        expect(opCount).toBe(1);
        expect(refusedOps).toEqual([]);
        expect(clicks).toEqual(trip === 1 ? [0, 3] : []);
    }
});

test('RUNES_IF_FUNDED lines come only when the alch coins pay for the runes they add', () => {
    const chaos = { id: 562, pattern: /^chaos rune$/i, short: 50 }, air = { id: 556, pattern: /^air rune$/i, short: 200 };
    const lines = [{ id: 556, short: 100 }];
    // The price of the added runes: all the chaos, and the airs beyond the 100 that the trip buys in any case.
    const added = lundailShelfCost(562, 50) + lundailShelfCost(556, 200) - lundailShelfCost(556, 100);
    expect(lundailFundedRunes(lines, [chaos, air], added)).toEqual([chaos, air]);
    expect(lundailFundedRunes(lines, [chaos, air], added - 1)).toEqual([]);
    expect(lundailFundedRunes(lines, [], 0)).toEqual([]);
});

test('the look after a wait carries the coins for a shelf that holds only the missing runes', () => {
    // 19 natures came back to the empty shelf: each costs near the price cap of 120, and a full shelf sells them from 20.
    const lines = [{ id: 561, short: 19 }], price = lundailShelfCost(561, 19, 19);
    expect(lundailCoinTake(14_869, lines)).toBeLessThan(price);
    expect(lundailCoinTake(14_869, lines, true)).toBeGreaterThanOrEqual(price);
    expect(lundailCoinTake(14_869, lines, true)).toBeLessThan(2 * price);
    expect(lundailCoinTake(1_000, lines, true)).toBe(1_000);
    expect(lundailCoinTake(14_869, [], true)).toBe(0);
});

test('a rich bank carries the coins for a law shelf that other runs bought down, at most a third of them', () => {
    const lines = [{ id: 563, short: 29 }];
    // 29 laws from a shelf at 120 of 250: the full-shelf take buys fewer than half of them.
    const shelf = LUNDAIL_SHELF[563]!;
    const buys = (coins: number) => { let n = 0; for (let left = coins; n < 29 && (left -= shopUnitPrice(shelf.cost, LUNDAIL_SELL, LUNDAIL_DELTA, 120 - n, shelf.base)) >= 0; n++); return n; };
    expect(buys(lundailCoinNeed(lines))).toBeLessThan(15);
    expect(lundailCoinTake(16_038, lines)).toBe(5_346);
    expect(buys(lundailCoinTake(16_038, lines))).toBeGreaterThanOrEqual(24);
    // The price cap of 240 a law bounds the take of a richer bank, and a poor bank carries what it did.
    expect(lundailCoinTake(100_000, lines)).toBe(lundailCoinNeed(lines) + 29 * 240);
    expect(lundailCoinTake(5_279, lines)).toBe(lundailCoinNeed(lines));
    expect(lundailCoinTake(100_000, [{ id: 561, short: 29 }])).toBe(lundailCoinNeed([{ id: 561, short: 29 }]));
});

test('a few natures alone start no trip', () => {
    // Live WeeHaggis after its alchs: the laws and the other runes banked, 16 natures short.
    expect(lundailTripPays(0, [{ id: 561, short: 16 }])).toBe(false);
    expect(lundailTripPays(0, [])).toBe(false);
    expect(lundailTripPays(0, [{ id: 561, short: LUNDAIL_TOPUP_MIN }])).toBe(true);
    expect(lundailTripPays(0, [{ id: 561, short: 8 }, { id: 560, short: 1 }])).toBe(true);
    expect(lundailTripPays(1, [{ id: 561, short: 8 }])).toBe(true);
});

test('laps that are still due start a trip for them alone', () => {
    // Live WeeHaggis after its death on the course: the 107 laws banked, 37,450 Agility XP short. It ran them as 17 gnome laps in 1,671 ticks.
    expect(lundailTripPays(0, [{ id: 561, short: 8 }], {}, 3)).toBe(true);
    expect(lundailTripPays(0, [], {}, 2)).toBe(false);
    expect(lundailTripPays(0, [], {}, 0)).toBe(false);
});

test('an element rune of a preset starts no trip; one that the step orders does', () => {
    // Live WeeHaggis: 38 laws, 28 deaths and 33 fires for the 70 fires of Family Crest.
    const short = lundailRunesShort({ [RUNE_SCIMITAR]: 1, 563: 38, 560: 28, 554: 33, 555: 59, 556: 102, 557: 15 }, PRESETS as any);
    expect(short.map((r) => [r.id, r.short])).toEqual([[554, 37]]);
    expect(lundailTripPays(0, short)).toBe(false);
    expect(lundailTripPays(0, short, { 554: 70 })).toBe(true);
    expect(lundailTripPays(0, [...short, { id: 560, short: 1 }])).toBe(true);
});

test('laps stop for a hunter: the step asks for the logged-out wait at the course, and goes on when laps are done', async () => {
    const world = lundailWorld(2535, 4719, RUNE_SCIMITAR), lap = fakeLaps(world, 4);
    let near: string[] = [];
    const laps = { ...lap, hunters: () => near, combat: () => 90, run: async () => { await lap.run(1); near = ['Goondelf']; return { ok: false, detail: 'session interrupted' }; } };
    const text = await lundailWayOut(world.q, RUNE_SCIMITAR, laps).then(() => '', (e) => String(e));
    expect(text).toContain('Goondelf');
    expect(text).toContain('combat=90');
    expect(parseSiteToken(text)).toBe('wild-laps');
    expect(shouldWaitOffline(text, 0)).toBe(75);
    // The account stays on the course: the ridge and the way to the lever are open to the hunter.
    expect(onWildLapsWay(world.at)).toBe(true);
    // The rerun stands on the course with its laps, and a hunter who comes after the last lap holds nothing.
    near = [];
    world.open();
    await lundailWayOut(world.q, RUNE_SCIMITAR, { ...lap, hunters: () => (lap.left() ? [] : ['Goondelf']) });
    expect(world.at).toMatchObject(ARDOUGNE_LEVER);
});

test('a hunter closes the way when he reaches a point of it before the account has left that point', () => {
    const lever = { x: 3154, z: 3924 }, hut = { x: 3090, z: 3956 };
    // A camper of the course and a player who comes from Edgeville both close the way before the first tile.
    expect([lundailWayOpen(lever, true, [{ x: 3000, z: 3940 }]), lundailWayOpen(hut, false, [{ x: 3100, z: 3830 }])]).toEqual([false, false]);
    expect([lundailWayOpen(lever, true, []), lundailWayOpen(hut, false, [])]).toEqual([true, true]);
    // Two tiles before the lever the account goes on: the same player is too far away for the last ticks. One in view is not.
    expect([lundailWayOpen({ x: 3154, z: 3926 }, false, [{ x: 3100, z: 3830 }]), lundailWayOpen({ x: 3154, z: 3926 }, false, [{ x: 3150, z: 3940 }])]).toEqual([true, false]);
    // What he can reach only behind the account counts for nothing.
    const behind = [{ x: 3240, z: 3900 }];
    expect([lundailWayOpen({ x: 3092, z: 3957 }, true, behind), lundailWayOpen({ x: 3092, z: 3957 }, false, behind)]).toEqual([true, false]);
});

test('a hunter who does not come closes no way, and a trip on its way goes on until the logout needs the ticks', () => {
    const lever = { x: 3154, z: 3924 }, on = { x: 3125, z: 3954 };
    // 100 tiles south of the way. The race alone holds the trip for both.
    const leaves = { x: 3125, z: 3854, vx: 1, vz: -2 }, comes = { ...leaves, vx: 0, vz: 2 };
    expect([leaves, comes].map((h) => lundailWayOpen(on, true, [h]))).toEqual([false, false]);
    expect([leaves, comes].map((h) => lundailMayStart(on, true, [h]))).toEqual([true, false]);
    expect(lundailMayStart(lever, true, [{ x: 3000, z: 3940 }])).toBe(false);
    // On the way the same hunter at 100 tiles stops nothing, and at 40 tiles he ends it.
    expect([comes, { ...comes, z: 3914 }].map((h) => lundailMayGoOn(on, true, [{ ...h, age: 10 }]))).toEqual([true, false]);
    // At a web the trip may be held, so it stops for a hunter at 55 tiles there and not between the webs.
    expect([{ x: 3096, z: 3957 }, { x: 3115, z: 3957 }].map((at) => lundailMayGoOn(at, true, [{ x: at.x, z: 3902, age: 10 }]))).toEqual([false, true]);
});

test('a hunter near the way holds the trip in the cellar, where nobody can attack', async () => {
    const world = lundailWorld(2535, 4719, RUNE_SCIMITAR);
    const guard: LundailGuard = { inward: true, blocked: (at) => (guard.inward || at.x !== 3090 ? undefined : wildHunterError(['Goondelf'], 90)) };
    const text = await lundailWayOut(world.q, RUNE_SCIMITAR, undefined, guard).then(() => '', (e) => String(e));
    expect(text).toContain('site=wild-course combat=90');
    expect(shouldWaitOffline(text, 0)).toBe(75);
    expect(inLundailCellar(world.at)).toBe(true);
    // The census before the next login counts each player that the level of the account lets attack it.
    expect([siteBox('wild-course', 90).minCombat, siteBox('wild-course').minCombat]).toEqual([34, 70]);
});

test('a weapon that a death left in the pack goes to the bank when it is the only one', () => {
    const pack = [{ id: 1329 }, { id: 995 }];
    expect(onlySlashInPack({ 995: 5000 }, [], pack)).toBe(true);
    expect([onlySlashInPack({ 1329: 1 }, [], pack), onlySlashInPack({}, [{ id: 1329 }], pack), onlySlashInPack({}, [], [{ id: 995 }])]).toEqual([false, false, false]);
});

test('a trip that casts out of the cellar buys the runes of the cast above its order', () => {
    expect(lundailExitLaws(true, false)).toBe(2);
    expect([lundailExitLaws(false, false), lundailExitLaws(true, true)]).toEqual([0, 0]);
    const air = { id: 556, pattern: /^air rune$/i, short: 9 }, water = { id: 555, pattern: /^water rune$/i, short: 4, first: true as const };
    expect(lundailExitWaters([water, air], 0)).toEqual([water, air]);
    expect(lundailExitWaters([water, air], 2)).toEqual([air, { ...water, short: 6 }]);
    expect(lundailExitWaters([air], 2)).toEqual([air, { id: 555, pattern: /^water rune$/i, short: 2 }]);
});

test('a shelf that leaves fewer laws than LAWS_MIN asks for a logged-out wait in the cellar, one law for each 300 ticks', () => {
    // The live shelf held 5 laws at the lowest of 57 visits.
    expect(lundailLawWait(5, 15)).toBe(3_000);
    expect(shouldWaitOffline(`RESULT fail wait_offline=${lundailLawWait(12, 15)}`, 0)).toBe(900);
    expect(lundailLawWait(15, 15)).toBe(0);
    expect(lundailLawWait(0, undefined)).toBe(0);
    // One wait holds at most 20 minutes.
    expect(lundailLawWait(0, 38)).toBe(3_000);
    expect(parseLawsMin(undefined)).toBeUndefined();
    expect(parseLawsMin('15')).toBe(15);
    expect(() => parseLawsMin('-1')).toThrow('LAWS_MIN');
});

test('a law shelf below LAWS_MIN gets logged-out looks before the purchase, until its laws pay from the coins', () => {
    const look = (key: string, o: { owned?: number; shelf: number; coins?: number; min?: number; maxTicks?: number }) =>
        lundailLawLook(key, { owned: 0, coins: 34_000, min: 119, maxTicks: 108_000, ...o });
    // Hosted run 52738254054 found 28 laws: the row then took 408 ticks to Tutab and 287 to the Magic Guild.
    expect(look('Low', { shelf: 28 })).toBe(9_000);
    expect(look('Low', { shelf: 58 })).toBe(9_000);
    expect(look('Low', { shelf: 88 })).toBe(9_000);
    expect(look('Low', { shelf: 118 })).toBe(300);
    expect(look('Low', { shelf: 119 })).toBe(0);
    // Laws of the bank count, and a shelf that holds the rest needs no look.
    expect(look('Half', { owned: 77, shelf: 42 })).toBe(0);
    expect(look('Half', { owned: 77, shelf: 28 })).toBe(14 * 300);
    // 119 laws from a shelf of 119 cost 27,761 coins. A fuller shelf sells them for the coins at hand.
    expect(lundailShelfCost(563, 119, 119)).toBe(27_761);
    const wait = look('Poor', { shelf: 119, coins: 26_000 }), full = 119 + wait / 300;
    expect(wait).toBeGreaterThan(0);
    expect(lundailShelfCost(563, 119, full)).toBeLessThanOrEqual(26_000);
    expect(lundailShelfCost(563, 119, full - 1)).toBeGreaterThan(26_000);
    // No shelf sells them for these coins, and a trip with no minimum or no wait takes what the shelf holds.
    expect(look('Broke', { shelf: 28, coins: 5_000 })).toBe(0);
    expect(look('Free', { shelf: 28, min: undefined })).toBe(0);
    expect(look('Now', { shelf: 28, maxTicks: 0 })).toBe(0);
    // Another player buys the restock: the row goes on to the next shop.
    expect(look('Camped', { shelf: 28 })).toBe(9_000);
    expect(look('Camped', { shelf: 30 })).toBe(0);
});

test('a thin law shelf gets one logged-out wait before the purchase, and the laws that Tutab sells cheaper stay on it', () => {
    const wait = (key: string, shelf: number, laws = 22, maxTicks: number | undefined = 36_000, waited = 0) => lundailThinWait(key, { laws, shelf, maxTicks, waited });
    // Shelves of whole routes: 132, 85 and 63 laws. The runner sleeps the whole wait in one piece.
    expect(wait('Half', 132)).toBe(118 * 300);
    expect(wait('Half', 132)).toBe(0);
    expect(wait('Thin', 85)).toBe(36_000);
    expect(wait('Thinner', 63)).toBe(36_000);
    expect(shouldWaitOffline('RESULT fail thin shelf=laws (wait_restock=36000)', 0)).toBe(36_000);
    // Too few laws for the trip: the wait pays also when 125 laws are not much cheaper.
    expect(wait('Empty', 5)).toBe(36_000);
    // Near full the coins do not pay for the relog.
    expect(wait('Full', 250)).toBe(0);
    expect(wait('Near', 220)).toBe(0);
    expect(wait('Now', 63, 22, 0)).toBe(0);
    // A deploy ends the process in the wait. The next one waits the rest of the 4 hours, and none when they are over.
    expect(wait('Restarted', 85, 22, 36_000, 18_000)).toBe(18_000);
    expect(wait('Over', 120, 22, 36_000, 36_000)).toBe(0);
    const now = 1_800_000_000_000, hour = 3_600_000, seen = (hours: number, bot = 'Solo') => ({ at: now - hours * hour, tick: 1, bot, shop: 'x', items: [{ id: 563, name: 'Law rune', count: 9 }] });
    expect(lundailWaited('Solo', now, [seen(2), seen(1), seen(0)])).toBe(2 * 9_000);
    expect(lundailWaited('Solo', now, [seen(3, 'Other')])).toBe(0);
    // A look of another day belongs to another trip.
    expect(lundailWaited('Solo', now, [seen(30), seen(0)])).toBe(0);
    // 38 laws from a full shelf, 28 from 240, and the 22 of the floor from a thin one.
    const bought = (shelf: number) => lundailLawLines(38, 22).reduce((had, l) => had + shopBuyAmount(l.units - had, shelf - had, l.leave), 0);
    expect([250, 240, 230, 132].map(bought)).toEqual([38, 28, 22, 22]);
    expect(lundailLawLines(38)).toEqual([{ units: 38 }]);
    expect(lundailLawLines(5, 22)).toEqual([{ units: 5 }]);
});

test('a trip that emptied the nature shelf waits logged out for the natures of the Smithing rows, and a trip that got them does not', () => {
    const wait = (key: string, short: number, found: number | undefined, bought: number, maxTicks: number | undefined = 12_600, coins = 5_000) => lundailHeldWait(key, { short, found, bought, coins, maxTicks });
    // Hosted run 52737741183 seed 49 found 2 of 21.
    expect(wait('Thin', 19, 2, 2)).toBe(19 * 300);
    expect(wait('Thin', 0, 19, 19)).toBe(0);
    expect(wait('One', 1, 20, 20)).toBe(300);
    // Another player bought most of the restock: the trip looks again. With nothing back it goes on, and it ends at the limit.
    expect(wait('Slow', 21, 0, 0)).toBe(6_300);
    expect(wait('Slow', 16, 5, 5)).toBe(4_800);
    expect(wait('Slow', 12, 4, 4)).toBe(1_500);
    expect(wait('Slow', 11, 1, 1)).toBe(0);
    // Players on the way out send the trip back into the cellar: the ended wait does not start again.
    expect(wait('Slow', 9, 2, 2)).toBe(0);
    // Another player took one of the 3 natures between the look and the purchase. The account still has coins.
    expect(wait('Raced', 19, 3, 2)).toBe(5_700);
    expect(wait('Camped', 21, 0, 0)).toBe(6_300);
    expect(wait('Camped', 21, 0, 0)).toBe(0);
    // The coins ended before the shelf did, no shop was seen, or the row asks for no wait.
    expect(wait('Poor', 11, 40, 10, 12_600, 119)).toBe(0);
    expect(wait('Unseen', 21, undefined, 0)).toBe(0);
    expect(lundailHeldWait('Now', { short: 19, found: 2, bought: 2, coins: 5_000, maxTicks: 0 })).toBe(0);
});

test('a thin nature shelf gets one hour offline at a time, until the natures are there, another player buys, or the limit ends', () => {
    const look = (key: string, missing: number, found: number, maxTicks = 54_000) => restockWait(key, { missing, found, left: 0, every: 300, maxTicks, least: 2 });
    // The shelf of 77 natures leaves 173 missing. Each hour gives 30.
    expect(look('a', 173, 77)).toBe(9_000);
    expect(look('a', 143, 30)).toBe(9_000);
    expect(look('a', 20, 30)).toBe(6_000);
    expect(look('a', 0, 20)).toBe(0);
    // Another player buys most of the restock. Two natures still pay for a look, one does not: the trip goes on, and a later
    // trip starts a new count.
    expect(look('b', 173, 77)).toBe(9_000);
    expect(look('b', 159, 14)).toBe(9_000);
    expect(look('b', 157, 2)).toBe(9_000);
    expect(look('b', 156, 1)).toBe(0);
    expect(look('b', 156, 1)).toBe(9_000);
    // The next look is as short as the natures that are missing, so its catch counts at the growth of the last one.
    expect([look('e', 40, 0), look('e', 10, 15), look('e', 1, 5)]).toEqual([9_000, 3_000, 0]);
    // The limit is the sum of the waits.
    expect([look('c', 173, 0, 12_000), look('c', 143, 30, 12_000), look('c', 133, 10, 12_000)]).toEqual([9_000, 3_000, 0]);
    expect(look('d', 173, 0, 0)).toBe(0);
    // The runner takes this wait whole and lets it repeat, where another wait ends at 3,000 ticks and 5 reruns.
    expect(shouldWaitOffline(`RESULT fail natures short (${waitRestockText(9_000)})`, 7)).toBe(9_000);
    expect(shouldWaitOffline(`RESULT fail natures short (${waitRestockText(90_000)})`, 0)).toBe(36_000);
    expect(shouldWaitOffline('RESULT fail x wait_offline=9000', 0)).toBe(3_000);
    expect(shouldWaitOffline('RESULT fail x wait_offline=9000', 5)).toBeNull();
    expect(parseNatureWait('54000')).toBe(54_000);
    expect(parseNatureWait(undefined)).toBe(0);
    expect(() => parseNatureWait('x')).toThrow('NATURE_WAIT');
    expect(() => parseNatureWait('x', 'HELD_WAIT')).toThrow('HELD_WAIT');
});

test('a look at the shelf walks in, opens the shop, buys nothing and walks out', async () => {
    const world = lundailWorld(3154, 3924, RUNE_SCIMITAR);
    let open = false, seen: { id: number; count: number }[] | undefined;
    const q = world.q as unknown as { st: () => object; opIndex: () => number; s: { direct: (a: { type: string }) => Promise<void>; bot?: object } };
    const st = q.st, direct = q.s.direct, sent: string[] = [];
    q.st = () => ({ ...st(), nearbyNpcs: [{ index: 1, name: 'Lundail', x: 2536, z: 4719, distance: 1 }], shop: { isOpen: open, shopItems: [{ id: 561, name: 'Nature rune', count: 5 }] } });
    q.opIndex = () => 1;
    q.s.direct = async (a) => { sent.push(a.type); if (a.type === 'interactNpc') open = true; else await direct(a); };
    q.s.bot = { closeShop: async () => { open = false; }, buyFromShop: async () => { throw Error('a look buys nothing'); } };
    Object.assign(world.at, { worldX: 2539, worldZ: 4712 });
    await acquireCosmicRunes(world.q, { [RUNE_SCIMITAR]: 1 }, 0, 0, [], { look: (shelf) => { seen = shelf; } });
    expect(seen).toEqual([{ id: 561, count: 5 }]);
    expect(open).toBe(false);
    expect(world.at).toMatchObject(ARDOUGNE_LEVER);
});

test('a trip with something to buy and nothing that cuts the webs names the missing knife', () => {
    const blade = (bank: Record<number, number>, want = 0, held: Record<number, number> = {}, natures: { topUp?: { total: number; leave: number }; toLevel?: number } = {}) =>
        lundailBladeMissing(bank, want, held, { magicXp: 0, ...natures });
    expect(blade({ 995: 5000 }, 38)).toBe(true);
    expect(blade({ 995: 5000, 563: 38 }, 38, { 564: 4 })).toBe(true);
    expect(blade({ 995: 5000 }, 0, {}, { topUp: { total: 684, leave: 250 } })).toBe(true);
    // Nothing to buy, or a knife or a blade: the row plays on as it is.
    expect(blade({ 995: 5000, 563: 38 }, 38)).toBe(false);
    expect(blade({ 995: 5000, 946: 1 }, 38)).toBe(false);
    expect(blade({ 995: 5000, 1205: 1 }, 38)).toBe(false);
});

test('a trip that the coins do not pay for says so, with the coins that it needs', () => {
    const knife = 946, coins = 995, law = 563;
    // 10 laws and the trip's own at 100 coins each.
    expect(lundailCoinsShort({ [knife]: 1, [coins]: 400 }, 10, false)).toMatch(/^ coins=400 need=1[0-3]00$/);
    expect(lundailCoinsShort({ [knife]: 1, [coins]: 2_116 }, 10, false)).toBe('');
    // The laws are there, the alchs in the cellar pay, or the blade is what lacks.
    expect(lundailCoinsShort({ [knife]: 1, [coins]: 0, [law]: 10 }, 10, false)).toBe('');
    expect(lundailCoinsShort({ [knife]: 1, [coins]: 400 }, 10, true)).toBe('');
    expect(lundailCoinsShort({ [coins]: 400 }, 10, false)).toBe('');
});

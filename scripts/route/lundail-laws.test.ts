import { expect, test } from 'bun:test';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { LUNDAIL_TOPUP_MIN, lundailRawLawShort, lundailSuperheatShort, lundailTripLawShort, parseSuperheatTopUp, lundailHeldShort, lundailNaturesShort, lundailTripRunes, lundailRunesShort, mergeRuneShort, lundailFundedRunes, parseLundailLawArgs, parseNaturesToLevel, parseRunesHeld } from './lundail-laws';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import {
    ARDY_LEVER_TELEPORT_TICKS,
    GUNDAI_BANK_TILE,
    LUNDAIL_COIN_MARGIN,
    LUNDAIL_COIN_SPARE,
    LUNDAIL_WILD_HP_GAP,
    lundailCoinNeed,
    lundailCoinTake,
    lundailSlashSource,
    lundailTopUpFood,
    openGundaiBank,
    pickArdyLeverDialogOption,
    pullArdyLever,
} from '../../packages/workers/src/quest/legends-prep';
import { LUNDAIL_DELTA, LUNDAIL_SELL, LUNDAIL_SHELF, lundailMaxAffordableNatures, lundailNatureCostRange, lundailSelfFundPlan, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { shopRules, shopUnitPrice } from '../../packages/workers/src/market/shop-price';
import { loadItems } from '../../packages/knowledge/src/runtime-catalog';
import { lundailLawTrip } from './regicide-prep';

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

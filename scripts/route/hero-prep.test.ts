import { expect, test } from 'bun:test';
import { DRUID_FOOD_MIN, DRUID_IGNORE_NON_HARRA_IDS, druidIgnore, druidLeanIgnore, druidRoomDrop } from '../../packages/workers/src/quest/hero-herb';
import { HERO_ARMOUR, HERO_BLACKARM, HERO_RUNE_PRICE_MAX, heroRowCoins, heroTeleportBill } from '../../packages/workers/src/quest/hero-resume';
import { shopRules } from '../../packages/workers/src/market/shop-price';
import { unitsWithin } from '../../packages/workers/src/quest/prep-utils';
import { auburyRunePrice, buildDruidPrepWithdraw, buildHeroPrepPackRequests, canDeferGerrantSupplies, HERO_COIN_RESERVE, HERO_PREP_ITEMS, heroAuburyKeep, heroAuburyRuneBuy, heroDirectKit, heroHerbVial, heroStartTeleRunes, planHeroArmourCoins, gerrantEarlyBuy } from './hero-prep';

test('buildHeroPrepPackRequests keeps <=23 inventory slots while staging dusty key, runes, and 8 food', () => {
    const bank: Record<number, number> = {
        [HERO_PREP_ITEMS.coins]: 11_534,
        [HERO_PREP_ITEMS.harralanderUnf]: 1,
        [HERO_PREP_ITEMS.rod]: 1,
        [HERO_PREP_ITEMS.bait]: 25,
        [HERO_PREP_ITEMS.pickaxe]: 2,
        [HERO_PREP_ITEMS.logs]: 1,
        [HERO_PREP_ITEMS.tinderbox]: 1,
        [HERO_PREP_ITEMS.blackHelm]: 1,
        [HERO_PREP_ITEMS.blackBody]: 1,
        [HERO_PREP_ITEMS.blackLegs]: 1,
        [HERO_PREP_ITEMS.dustyKey]: 1,
        [HERO_PREP_ITEMS.lawRune]: 5,
        [HERO_PREP_ITEMS.airRune]: 50,
        [HERO_PREP_ITEMS.waterRune]: 15,
        [HERO_PREP_ITEMS.fireRune]: 15,
        329: 173,
    };
    const reqs = buildHeroPrepPackRequests(bank);
    const byId = new Map(reqs.map(r => [r.id, r.amount]));
    expect(byId.get(HERO_PREP_ITEMS.dustyKey)).toBe(1);
    expect(byId.get(HERO_PREP_ITEMS.lawRune)).toBe(5);
    expect(byId.get(HERO_PREP_ITEMS.airRune)).toBe(50);
    expect(byId.get(HERO_PREP_ITEMS.waterRune)).toBe(15);
    expect(byId.get(HERO_PREP_ITEMS.fireRune)).toBe(15);
    expect(byId.get(329)).toBe(8);
    const stackable = new Set<number>([
        HERO_PREP_ITEMS.coins,
        HERO_PREP_ITEMS.bait,
        HERO_PREP_ITEMS.lawRune,
        HERO_PREP_ITEMS.airRune,
        HERO_PREP_ITEMS.waterRune,
        HERO_PREP_ITEMS.fireRune,
    ]);
    const totalSlots = reqs.reduce((acc, r) => acc + (stackable.has(r.id) ? 1 : r.amount), 0);
    expect(totalSlots).toBe(23);
});

test('buildHeroPrepPackRequests omits absent dusty key and runes while capping rune stacks', () => {
    const reqs = buildHeroPrepPackRequests({
        [HERO_PREP_ITEMS.coins]: 5000,
        [HERO_PREP_ITEMS.lawRune]: 40,
        [HERO_PREP_ITEMS.airRune]: 500,
        385: 5,
        329: 10,
    });
    const byId = new Map(reqs.map(r => [r.id, r.amount]));
    expect(byId.has(HERO_PREP_ITEMS.dustyKey)).toBe(false);
    expect(byId.get(HERO_PREP_ITEMS.lawRune)).toBe(10);
    expect(byId.get(HERO_PREP_ITEMS.airRune)).toBe(60);
    expect(byId.has(HERO_PREP_ITEMS.waterRune)).toBe(false);
    expect(byId.get(385)).toBe(5);
    expect(byId.get(329)).toBe(3);
});

test('planHeroArmourCoins sells Horvik armour for the seed-9 Black platelegs shortfall and drops optional teleport runes', () => {
    // 40-heroes-quest s9 (hosted run 48216282627): 5,792 coins bought body + helm + runes, then had 235 for 1,920 legs.
    const need = { body: true, helm: true, legs: true, tinder: false, teleRunes: true };
    const p = planHeroArmourCoins({ [HERO_PREP_ITEMS.coins]: 5792, 1115: 135, 1101: 1 }, need);
    expect(p.buyTeleRunes).toBe(false);
    expect(p.estimatedCost).toBe(Math.ceil((3840 + 1056 + 1920) * 1.12) + HERO_COIN_RESERVE);
    expect(p.shortfall).toBe(p.estimatedCost - 5792);
    expect(p.sell).toEqual([{ id: 1115, amount: Math.ceil(p.shortfall / 150) }]);
    expect(p.sell.reduce((n, s) => n + s.amount, 0)).toBeLessThanOrEqual(19);

    const rich = planHeroArmourCoins({ [HERO_PREP_ITEMS.coins]: 11_534, 1115: 135 }, need);
    expect(rich.buyTeleRunes).toBe(true);
    expect(rich.shortfall).toBe(0);
    expect(rich.sell).toEqual([]);

    const nothingToSell = planHeroArmourCoins({ [HERO_PREP_ITEMS.coins]: 1000 }, need);
    expect(nothingToSell.shortfall).toBeGreaterThan(0);
    expect(nothingToSell.sell).toEqual([]);

    // 40-heroes-quest s7 (hosted run 48219508467): 6,204 coins; the target keeps >= 60 coins for Barnaby + customs ships.
    const s7 = planHeroArmourCoins({ [HERO_PREP_ITEMS.coins]: 6204, 1115: 135 }, need);
    expect(s7.estimatedCost - Math.ceil((3840 + 1056 + 1920) * 1.12)).toBeGreaterThanOrEqual(60 + 50);
    expect(s7.sell[0]?.id).toBe(1115);
});

test('a start near Port Sarim buys the rod and bait at Gerrant with the 94 pack coins', () => {
    expect(gerrantEarlyBuy(94, false, 0)).toEqual({ rod: true, baitTotal: 21 });
    expect(gerrantEarlyBuy(200, false, 0)).toEqual({ rod: true, baitTotal: 25 });
    expect(gerrantEarlyBuy(30, true, 10)).toEqual({ rod: false, baitTotal: 17 });
    // Coins for fewer than 15 bait: the bank pass buys them later.
    expect(gerrantEarlyBuy(50, false, 0)).toBeUndefined();
});

const { lawRune: LAW, airRune: AIR, waterRune: WATER, fireRune: FIRE, coins: COINS } = HERO_PREP_ITEMS;

test('heroTeleportBill is the runes of the six quest teleports', () => {
    expect(heroTeleportBill()).toEqual({ [LAW]: 6, [AIR]: 20, [WATER]: 3, [FIRE]: 2 });
});

test('heroAuburyRuneBuy buys the bill with the airs first, then the float, and nothing when the bill is held', () => {
    // Live NotHaggis: 84 laws, 28 fires, 2 waters, no air.
    const have = { [LAW]: 84, [FIRE]: 28, [WATER]: 2 };
    expect(heroAuburyRuneBuy(have, {}).map(b => [b.id, b.wantTotal])).toEqual([[AIR, 20], [WATER, 1], [AIR, 45], [WATER, 8]]);
    // The pack counts on top: the buy reads pack totals.
    expect(heroAuburyRuneBuy(have, have)[1]).toMatchObject({ id: WATER, wantTotal: 3 });
    expect(heroAuburyRuneBuy({ [LAW]: 50, [FIRE]: 2, [WATER]: 3, [AIR]: 20 }, {})).toEqual([]);
    expect(heroAuburyRuneBuy({}, {})).toEqual([]);
});

test('the rune buy stops at the live shelf price that would take the coins of Valaine, Gerrant and the ships', () => {
    // The server's shop of Aubury and its price rule.
    const rule = shopRules(/^aubury$/i, { x: 3253, z: 3401 })[0]!;
    expect([rule.sell, rule.delta, rule.stock.get('airrune'), rule.stock.get('waterrune')]).toEqual([1000, 10, 2000, 2000]);
    expect([auburyRunePrice(2000), auburyRunePrice(8)]).toEqual([4, HERO_RUNE_PRICE_MAX]);
    const keep = heroAuburyKeep(84, { helm: true, legs: true });
    expect(keep).toBe(1372 + 2496 + 135);
    // Live NotHaggis had 4,106 coins after Horvik: 20 airs fit, then no water at 24 coins.
    const coins = 7946 - 3840 - keep;
    const airs = unitsWithin(coins, 20, 2000, auburyRunePrice);
    expect(airs).toBe(20);
    expect(unitsWithin(coins - airs * 4, 3, 8, auburyRunePrice)).toBe(0);
    // The row's coins cover the bill at the highest price.
    const row = heroRowCoins(id => ({ [LAW]: 84 }[id] ?? 0));
    expect(row - 3840 - keep).toBeGreaterThanOrEqual(25 * HERO_RUNE_PRICE_MAX);
});

test('a started quest past Garv packs no armour and takes its quest goods along', () => {
    const bank = { 995: 900, 97: 1, 307: 1, 313: 25, 1265: 1, 1511: 1, 590: 1, 563: 6, 1580: 1, 1577: 2, 329: 20 };
    const ids = (stage: number) => buildHeroPrepPackRequests(bank, { attackLevel: 99, stage }).map(r => r.id);
    expect(ids(9)).toContain(1125);
    for (const id of [1125, 1165, 1077]) expect(ids(HERO_BLACKARM.mansion)).not.toContain(id);
    expect(buildHeroPrepPackRequests(bank, { stage: 13 })).toContainEqual({ id: 1577, amount: 2 });
    expect(ids(13)).toContain(1580);
    // The row has no armour in the price of a started quest: hero-prep.ts names the coins before Garv.
    expect(heroRowCoins(() => 0, true)).toBeLessThan(400);
});

test('heroRowCoins prices what is not owned and never less than the budget that sells armour', () => {
    const owned = (ids: number[]) => (id: number) => ids.includes(id) ? 100 : 0;
    const armour = HERO_ARMOUR.map(a => a.id);
    expect(heroRowCoins(owned([]))).toBe(Math.ceil(6816 * 1.12) + HERO_COIN_RESERVE);
    expect(heroRowCoins(owned([LAW, AIR, WATER, FIRE]))).toBe(Math.ceil(6816 * 1.12) + HERO_COIN_RESERVE);
    expect(heroRowCoins(owned([LAW]))).toBe(3840 + 1372 + 2496 + 25 * HERO_RUNE_PRICE_MAX + 135 + 60);
    expect(heroRowCoins(owned([...armour, LAW, AIR, WATER, FIRE]))).toBe(HERO_COIN_RESERVE);
    for (const id of armour) {
        const need = { body: id !== 1125, helm: id !== 1165, legs: id !== 1077, tinder: false, teleRunes: true };
        expect(planHeroArmourCoins({ [COINS]: heroRowCoins(owned([id, LAW])) }, need).shortfall).toBe(0);
    }
});

test('Hero\'s Quest leaves the laws of a later row in the bank', () => {
    const laws = (hold?: string) => {
        const prev = process.env.WALK_RESERVE_COUNTS;
        if (hold === undefined) delete process.env.WALK_RESERVE_COUNTS; else process.env.WALK_RESERVE_COUNTS = hold;
        try {
            return buildHeroPrepPackRequests({ 563: 10 }).find(r => r.id === 563)?.amount;
        } finally {
            if (prev === undefined) delete process.env.WALK_RESERVE_COUNTS; else process.env.WALK_RESERVE_COUNTS = prev;
        }
    };
    expect([laws(), laws('lawrune:2'), laws('lawrune:10')]).toEqual([10, 8, undefined]);
});

test('heroDirectKit packs the quest kit and every coin from the start bank with a vial in place of the potion', () => {
    // The bank of live NotHaggis before the row.
    const bank = { [COINS]: 8500, [LAW]: 84, [FIRE]: 28, [WATER]: 2, 229: 1, 1511: 3, 590: 1, 1265: 1, 1329: 1, 1590: 1, 333: 319, 329: 176 };
    const kit = heroDirectKit(bank, 99)!;
    const by = new Map(kit.map(r => [r.id, r.amount]));
    expect(by.get(COINS)).toBe(8500);
    for (const id of [229, 1511, 590, 1265, 1329, 1590]) expect(by.get(id)).toBe(1);
    for (const r of kit) expect(bank[r.id as keyof typeof bank]).toBeGreaterThanOrEqual(r.amount);
    // Three armour pieces, an air stack and Gerrant's rod and bait still fit.
    const stacks = new Set<number>([COINS, LAW, AIR, FIRE, WATER]);
    expect(kit.reduce((n, r) => n + (stacks.has(r.id) ? 1 : r.amount), 0) + 6).toBeLessThanOrEqual(28);
    for (const id of [229, 1511, 590, 1265]) expect(heroDirectKit({ ...bank, [id]: 0 }, 99)).toBeUndefined();
    // A held potion needs no vial; a held herb is brewed at a bank first.
    expect(heroDirectKit({ ...bank, 229: 0, 97: 1 }, 99)!.some(r => r.id === 97)).toBe(true);
    expect(heroHerbVial({ ...bank, 205: 1 })).toBeUndefined();
});

test('the druid hunt makes room without a bank trip: spare food first, then it leaves all loot but the harralander', () => {
    const pack = (ids: number[]) => ids.map((id, slot) => ({ id, slot }));
    // The combat worker banks when it starts with less than DRUID_FOOD_MIN food, so that much stays.
    const food = Array.from({ length: DRUID_FOOD_MIN }, () => 329);
    expect(druidRoomDrop(pack([207, 329, 333, ...food]))).toBe(2);
    expect(druidRoomDrop(pack([207, ...food]))).toBeUndefined();
    // With one free slot the worker banks too: a herb goes, never the harralander.
    expect(druidRoomDrop(pack([...food, 205, 207, 203, ...Array.from({ length: 19 }, () => 1511)]))).toBe(7);
    const left = druidLeanIgnore(pack([563, 556]));
    for (const id of [203, 207, 211, 217, 227, 561]) expect(left).toContain(id);
    for (const id of [205, 563, 556]) expect(left).not.toContain(id);
});

test('heroStartTeleRunes carries Varrock + Falador tele runes from nearest start bank when slots allow', () => {
    const bank = {
        [HERO_PREP_ITEMS.lawRune]: 50,
        [HERO_PREP_ITEMS.airRune]: 90,
        [HERO_PREP_ITEMS.fireRune]: 4,
        [HERO_PREP_ITEMS.waterRune]: 0,
    };
    // Far from Varrock (Ardougne) with Water planned at Aubury: withdraws 2 law, 6 air, 1 fire.
    expect(heroStartTeleRunes(bank, 55, false, true, 0)).toEqual({
        varrock: true,
        falador: true,
        withdraw: [
            { id: HERO_PREP_ITEMS.lawRune, amount: 2 },
            { id: HERO_PREP_ITEMS.airRune, amount: 6 },
            { id: HERO_PREP_ITEMS.fireRune, amount: 1 },
        ],
    });
    // Already near Varrock with Water banked: withdraws Falador Tele only (1 law, 3 air, 1 water).
    expect(heroStartTeleRunes({ ...bank, [HERO_PREP_ITEMS.waterRune]: 5 }, 55, true, false, 0)).toEqual({
        varrock: false,
        falador: true,
        withdraw: [
            { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
            { id: HERO_PREP_ITEMS.airRune, amount: 3 },
            { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
        ],
    });
    // Heavy armour sale fills pack: skips carrying tele runes so pack never overflows.
    expect(heroStartTeleRunes(bank, 55, false, true, 16)).toEqual({ varrock: false, falador: false, withdraw: [] });
});

test('buildHeroPrepPackRequests stages Attack-gated Ice Queen melee weapon while keeping <=23 slots', () => {
    const bank: Record<number, number> = {
        [HERO_PREP_ITEMS.coins]: 5000,
        [HERO_PREP_ITEMS.harralanderUnf]: 1,
        [HERO_PREP_ITEMS.rod]: 1,
        [HERO_PREP_ITEMS.bait]: 25,
        [HERO_PREP_ITEMS.pickaxe]: 1,
        [HERO_PREP_ITEMS.logs]: 1,
        [HERO_PREP_ITEMS.tinderbox]: 1,
        [HERO_PREP_ITEMS.blackHelm]: 1,
        [HERO_PREP_ITEMS.blackBody]: 1,
        [HERO_PREP_ITEMS.blackLegs]: 1,
        [HERO_PREP_ITEMS.dustyKey]: 1,
        [HERO_PREP_ITEMS.lawRune]: 10,
        [HERO_PREP_ITEMS.airRune]: 60,
        [HERO_PREP_ITEMS.waterRune]: 20,
        [HERO_PREP_ITEMS.fireRune]: 20,
        1329: 1, // Mithril scimitar
        35: 1,   // Excalibur
        329: 100,
    };
    const reqs = buildHeroPrepPackRequests(bank, { attackLevel: 99 });
    const byId = new Map(reqs.map(r => [r.id, r.amount]));
    expect(byId.get(1329)).toBe(1);
    expect(byId.has(35)).toBe(false);
    expect(byId.get(329)).toBe(7);
    const stackable = new Set<number>([
        HERO_PREP_ITEMS.coins,
        HERO_PREP_ITEMS.bait,
        HERO_PREP_ITEMS.lawRune,
        HERO_PREP_ITEMS.airRune,
        HERO_PREP_ITEMS.waterRune,
        HERO_PREP_ITEMS.fireRune,
    ]);
    expect(reqs.reduce((acc, r) => acc + (stackable.has(r.id) ? 1 : r.amount), 0)).toBe(23);
    // Low Attack (<20) skips Mithril scimitar and keeps 8 food.
    const lowAtk = buildHeroPrepPackRequests(bank, { attackLevel: 10 });
    expect(lowAtk.some(r => r.id === 1329)).toBe(false);
    expect(lowAtk.find(r => r.id === 329)?.amount).toBe(8);
});

test('canDeferGerrantSupplies skips Port Sarim detour only when rod/bait are the sole missing supplies and coins cover Gerrant + fares', () => {
    const onlyGerrant = { rod: true, bait: true, pick: false, tinder: false, logs: false };
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 165, [HERO_PREP_ITEMS.lawRune]: 50 }, onlyGerrant)).toBe(true);
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 125, [HERO_PREP_ITEMS.lawRune]: 3 }, onlyGerrant)).toBe(true);
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 124, [HERO_PREP_ITEMS.lawRune]: 3 }, onlyGerrant)).toBe(false);
    // Without >=3 law runes, customs ship adds 30 gp margin -> requires >=155 gp.
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 154, [HERO_PREP_ITEMS.lawRune]: 2 }, onlyGerrant)).toBe(false);
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 155, [HERO_PREP_ITEMS.lawRune]: 2 }, onlyGerrant)).toBe(true);
    // Any other missing supply disables deferral.
    expect(canDeferGerrantSupplies({ [HERO_PREP_ITEMS.coins]: 500, [HERO_PREP_ITEMS.lawRune]: 50 }, { ...onlyGerrant, logs: true })).toBe(false);
});

test('buildDruidPrepWithdraw bundles melee weapon, 5 plain food, Falador Teleport runes, and vial for fast inline brew', () => {
    const plan = buildDruidPrepWithdraw({
        1329: 1,
        329: 20,
        [HERO_PREP_ITEMS.lawRune]: 10,
        [HERO_PREP_ITEMS.airRune]: 40,
        [HERO_PREP_ITEMS.waterRune]: 12,
        [HERO_PREP_ITEMS.vialEmpty]: 1,
    }, 1329, 55);
    expect(plan.canFallyTele).toBe(true);
    expect(plan.requests).toEqual([
        { id: 1329, amount: 1 },
        { id: 329, amount: 5 },
        { id: HERO_PREP_ITEMS.lawRune, amount: 1 },
        { id: HERO_PREP_ITEMS.airRune, amount: 3 },
        { id: HERO_PREP_ITEMS.waterRune, amount: 1 },
        { id: HERO_PREP_ITEMS.vialEmpty, amount: 1 },
    ]);
    // Low Magic (<37) skips teleport runes cleanly.
    const noTele = buildDruidPrepWithdraw({ 1329: 1, 329: 3, 333: 5, [HERO_PREP_ITEMS.vialWater]: 1 }, 1329, 30);
    expect(noTele.canFallyTele).toBe(false);
    expect(noTele.requests).toEqual([
        { id: 1329, amount: 1 },
        { id: 329, amount: 3 },
        { id: 333, amount: 2 },
        { id: HERO_PREP_ITEMS.vialWater, amount: 1 },
    ]);
});

test('the harralander hunt takes the herbs that herb-druids brews and leaves guam and marrentill', () => {
    const left = new Set<number>(DRUID_IGNORE_NON_HARRA_IDS);
    for (const herb of [203, 205, 207, 209, 211, 213, 215, 217, 219]) expect(left.has(herb)).toBe(false);
    for (const herb of [199, 201]) expect(left.has(herb)).toBe(true);
});

test('the harralander hunt takes the guam and marrentill that later quests lack', () => {
    const before = process.env.HERB_RESERVE;
    try {
        delete process.env.HERB_RESERVE;
        expect(druidIgnore([{ id: 227 }])).toEqual([...DRUID_IGNORE_NON_HARRA_IDS, 227]);
        process.env.HERB_RESERVE = '249:2,251:1';
        expect(druidIgnore([{ id: 199 }])).not.toContain(199);
        expect(druidIgnore([{ id: 199 }, { id: 199 }, { id: 201 }])).toEqual([...DRUID_IGNORE_NON_HARRA_IDS]);
    } finally {
        if (before === undefined) delete process.env.HERB_RESERVE; else process.env.HERB_RESERVE = before;
    }
});

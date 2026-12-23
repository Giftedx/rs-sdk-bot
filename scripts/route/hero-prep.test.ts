import { expect, test } from 'bun:test';
import { DRUID_IGNORE_NON_HARRA_IDS, buildDruidPrepWithdraw, buildHeroPrepPackRequests, canDeferGerrantSupplies, HERO_COIN_RESERVE, HERO_PREP_ITEMS, heroAuburyRuneBuy, heroStartTeleRunes, planHeroArmourCoins, gerrantEarlyBuy } from './hero-prep';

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

test('heroAuburyRuneBuy buys Water + Fire runes within live coins left after Horvik while preserving Valaine + Gerrant + Barnaby', () => {
    // 40-heroes-quest s7: started with 7,939 gp, spent 3,840 on Black platebody -> 4,099 gp left before Aubury.
    // Valaine exact = 1,372 + 2,496 = 3,868 gp; reserve = 135 gp -> 96 gp rune budget -> buys 15 Water (60) + 7 Fire (28).
    const have = {
        [HERO_PREP_ITEMS.lawRune]: 49,
        [HERO_PREP_ITEMS.airRune]: 87,
        [HERO_PREP_ITEMS.waterRune]: 0,
        [HERO_PREP_ITEMS.fireRune]: 3,
    };
    const buy = heroAuburyRuneBuy(have, {}, 4099, { helm: true, legs: true, tinder: false });
    expect(buy).toEqual([
        { id: HERO_PREP_ITEMS.waterRune, pattern: /^water rune$/i, wantTotal: 15 },
        { id: HERO_PREP_ITEMS.fireRune, pattern: /^fire rune$/i, wantTotal: 7 },
    ]);
    // Tight budget (only 52 gp over Valaine + reserve): prioritizes 13 Water runes (52 gp) first, skips Fire.
    const tight = heroAuburyRuneBuy(have, {}, 3868 + 135 + 52, { helm: true, legs: true, tinder: false });
    expect(tight).toEqual([
        { id: HERO_PREP_ITEMS.waterRune, pattern: /^water rune$/i, wantTotal: 13 },
    ]);
    // No spare budget above Valaine + reserve: buys nothing (never risks running short at Valaine/Gerrant/Barnaby).
    expect(heroAuburyRuneBuy(have, {}, 3868 + 135, { helm: true, legs: true, tinder: false })).toEqual([]);
    // Already holding 15 Water, 10 Fire, 45 Air: buys nothing.
    expect(heroAuburyRuneBuy({ ...have, [HERO_PREP_ITEMS.waterRune]: 15, [HERO_PREP_ITEMS.fireRune]: 10 }, {}, 6000, { helm: true, legs: true, tinder: false })).toEqual([]);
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

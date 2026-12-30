import { expect, test } from 'bun:test';
import { planSteelKit, steelKitFromEnv, bankedKitWithdrawals, irksolRubyRing, irksolRubyRingBound, IRKSOL_RUBY_RING_STOCK, forgingRingsPlan, irksolRubyRingCost, ironOreTopUp, planBankedStandardTeleport, planFirstBankedStandardTeleport, planSmithFurnaceLoop, selectSuperheatFireStaff, smithFurnaceBank, superheatBarsFor, smithFurnaceLegLine, smithFurnaceTickFields, SMITH_FURNACE_PARTS } from '../src/bank-artisan/smithing';
import { MINING_SITES, computeMineTripGoal, mineTripLine, miningProfiles, sideOreGoal } from '../src/gather/mining';
import { siteTiles } from '../src/gather/mining-rotation';
import { xpForLevel } from '../../core/src/xp-curve';
import { tickSplit } from '../../core/src/tick-split';

test('a relog after smelting inspects Shilo stock without walking back to Ardougne before the prepared Draynor leg', () => {
    const at = { worldX: 2853, worldZ: 2956, level: 0 };
    const fallback = { x: 2655, z: 3283, level: 0 };
    const member = { ingame: true, membersAccount: 1, ifType: (id: number) => ({ colour: id === 7376 ? 0x00f800 : 0xf80000 }) };
    expect(smithFurnaceBank(at, member, fallback)).toEqual({ x: 2852, z: 2955, level: 0 });
    expect(smithFurnaceBank(at, { ...member, membersAccount: 0 }, fallback)).toEqual(fallback);
    expect(smithFurnaceBank(at, { ...member, ifType: () => ({ colour: 0xf8f800 }) }, fallback)).toEqual(fallback);
    expect(smithFurnaceBank(at, { ...member, ingame: false }, fallback)).toEqual(fallback);
    expect(smithFurnaceBank({ ...at, level: 1 }, member, fallback)).toEqual(fallback);
    expect(smithFurnaceBank({ ...at, worldX: 2856 }, member, fallback)).toEqual(fallback);
    expect(smithFurnaceBank({ ...at, worldX: 3092, worldZ: 3243 }, member, fallback)).toEqual({ x: 3092, z: 3243, level: 0 });
});

test('the steel kit plans only the missing nails and hammer, nails first when coal is short', () => {
    const want = { nails: 38, warhammers: 1 }, none = { nails: 0, warhammers: 0, steelBars: 0 };
    expect(planSteelKit(want, none)).toEqual({ nailBars: 19, hammerBars: 3, barsToSmelt: 22, coal: 44, xp: 22 * 437.5 + 22 * 937.5 });
    // A restart after the smelt has the bars, and one after the anvil has the goods.
    expect(planSteelKit(want, { ...none, steelBars: 22 })).toMatchObject({ barsToSmelt: 0, coal: 0, nailBars: 19, hammerBars: 3 });
    expect(planSteelKit(want, { nails: 38, warhammers: 1, steelBars: 0 })).toEqual({ nailBars: 0, hammerBars: 0, barsToSmelt: 0, coal: 0, xp: 0 });
    expect(planSteelKit(want, none, 20)).toMatchObject({ nailBars: 19, hammerBars: 0, barsToSmelt: 19 });
    expect(planSteelKit(want, none, 5)).toMatchObject({ nailBars: 5, hammerBars: 0, barsToSmelt: 5 });
    expect(planSteelKit(want, none, 0)).toEqual({ nailBars: 0, hammerBars: 0, barsToSmelt: 0, coal: 0, xp: 0 });
    expect(steelKitFromEnv('38,1')).toEqual(want);
    expect(steelKitFromEnv(undefined)).toBeUndefined();
    expect(() => steelKitFromEnv('38')).toThrow('STEEL_KIT');
});

test('an iron trip takes one coal a standing rock and keeps a slot for the iron', () => {
    expect(sideOreGoal(4, 44, 26)).toBe(4);
    expect(sideOreGoal(4, 2, 26)).toBe(2);
    expect(sideOreGoal(0, 44, 26)).toBe(0);
    expect(sideOreGoal(4, 44, 3)).toBe(2);
    expect(sideOreGoal(4, 44, 0)).toBe(0);
    const coal = MINING_SITES.find(t => t.key === 'ardougne-zoo-coal')!, iron = MINING_SITES.find(t => t.key === 'ardougne-zoo-iron')!;
    expect(coal.bank).toEqual(iron.bank);
    expect(siteTiles(miningProfiles().find(p => p.name === coal.profile)!, coal).map(r => [r.x, r.z])).toEqual([[2603, 3224], [2604, 3223], [2607, 3224], [2608, 3223]]);
});

test('a short furnace batch can leave enough ore to finish without another mining trip', () => {
    expect(ironOreTopUp(405 - 17, 845)).toBe(0);
    expect(ironOreTopUp(388, 776)).toBe(0);
    expect(ironOreTopUp(388, 400)).toBe(436);
    expect(ironOreTopUp(388, 0)).toBe(836);
    expect(ironOreTopUp(1, 0)).toBe(14);
    expect(ironOreTopUp(0, 0)).toBe(0);
});

test('planSmithFurnaceLoop sizes iron bars and platebodies to reach 99 while reserving 119 bars', () => {
    const xp87 = xpForLevel(87);
    const plan = planSmithFurnaceLoop({
        xpNow: xp87,
        targetLevel: 99,
        barsHave: 0,
        oresHave: 0,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(plan.platesToSmith).toBeGreaterThan(0);
    expect(plan.ironBarsToSmelt).toBe(119 + plan.platesToSmith * 5);
    expect(plan.ironOresNeeded).toBe(plan.ironBarsToSmelt * 2);
    expect(plan.coalNeeded).toBe(0);
    const gained = plan.ironBarsToSmelt * 312.5 + plan.platesToSmith * 3125;
    expect(xp87 + gained).toBeGreaterThanOrEqual(xpForLevel(99));
});

test('a short Shilo round finishes at the anvil with whole bars, the arrow order and the reserve intact', () => {
    const input = { xpNow: 756247, barsHave: 404, oresHave: 0, reserveIronBars: 14, ironArrowTarget: 1578 };
    const finish = planSmithFurnaceLoop(input);
    expect(finish).toMatchObject({ tipBars: 108, platesToSmith: 56, ironBarsToSmelt: 0, ironOresNeeded: 0 });
    expect(input.xpNow + (finish.tipBars + 5 * finish.platesToSmith) * 625).toBe(998747);
    expect(planSmithFurnaceLoop({ ...input, barsHave: 402 }).ironOresNeeded).toBe(0);
    expect(planSmithFurnaceLoop({ ...input, barsHave: 401 }).ironOresNeeded).toBeGreaterThan(0);
    expect(planSmithFurnaceLoop({ ...input, ironTipsHave: 1620, barsHave: 296, xpNow: 823747 }))
        .toMatchObject({ tipBars: 0, platesToSmith: 56, ironBarsToSmelt: 0 });
    const atTarget = { ...input, xpNow: xpForLevel(99), barsHave: 119 };
    expect(planSmithFurnaceLoop(atTarget).ironBarsToSmelt).toBe(1);
});

test('the arrow order replaces plate XP while keeping the Horror and splash bars', () => {
    const base = { xpNow: 629997, barsHave: 0, oresHave: 0, reserveIronBars: 14, ironArrowTarget: 1578 };
    const plan = planSmithFurnaceLoop(base);
    expect(plan).toMatchObject({ tipBars: 106, platesToSmith: 57, ironBarsToSmelt: 405, ironOresNeeded: 810 });
    expect(plan.ironBarsToSmelt - plan.tipBars - 5 * plan.platesToSmith).toBe(14);
    const xp = base.xpNow + plan.ironBarsToSmelt * 312.5 + plan.tipBars * 625 + plan.platesToSmith * 3125;
    expect(xp).toBeGreaterThanOrEqual(xpForLevel(99));
    expect(xp - 3125).toBeLessThan(xpForLevel(99));
    // A resumed anvil session has already earned both the smelt and the first 50 tip batches.
    const resumed = { ...base, xpNow: base.xpNow + 405 * 312.5 + 50 * 625, barsHave: 355, ironTipsHave: 735, ironArrowsHave: 15 };
    expect(planSmithFurnaceLoop(resumed)).toMatchObject({ tipBars: 56, platesToSmith: 57, ironBarsToSmelt: 0 });
    expect(planSmithFurnaceLoop({ ...base, xpNow: xp, barsHave: 14, ironTipsHave: 1590 })).toMatchObject({ tipBars: 0, platesToSmith: 0, ironBarsToSmelt: 0 });
    expect(() => planSmithFurnaceLoop({ ...base, barType: 'steel' })).toThrow('invalid iron arrow target');
    expect(() => planSmithFurnaceLoop({ ...base, ironArrowTarget: -1 })).toThrow('invalid iron arrow target');
});

test('planSmithFurnaceLoop uses existing banked bars and ores and skips when already satisfied', () => {
    const done = planSmithFurnaceLoop({
        xpNow: xpForLevel(99),
        targetLevel: 99,
        barsHave: 119,
        oresHave: 0,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(done.ironBarsToSmelt).toBe(0);
    expect(done.platesToSmith).toBe(0);
    expect(done.ironOresNeeded).toBe(0);

    const partial = planSmithFurnaceLoop({
        xpNow: xpForLevel(98),
        targetLevel: 99,
        barsHave: 139,
        oresHave: 40,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(partial.ironBarsToSmelt + 139 - partial.platesToSmith * 5).toBeGreaterThanOrEqual(119);
    expect(partial.ironOresNeeded).toBe(Math.max(0, partial.ironBarsToSmelt * 2 - 40));
});

test('planSmithFurnaceLoop plans steel platebodies plus reserved iron bars cleanly', () => {
    const xp95 = xpForLevel(95);
    const plan = planSmithFurnaceLoop({
        xpNow: xp95,
        targetLevel: 99,
        barsHave: 0,
        ironBarsHave: 0,
        oresHave: 0,
        coalHave: 0,
        reserveIronBars: 119,
        barType: 'steel',
    });
    expect(plan.ironBarsToSmelt).toBe(119);
    expect(plan.steelBarsToSmelt).toBe(plan.platesToSmith * 5);
    expect(plan.coalNeeded).toBe(plan.steelBarsToSmelt * 2);
    expect(plan.ironOresNeeded).toBe(119 * 2 + plan.steelBarsToSmelt);
    const gained = plan.ironBarsToSmelt * 312.5 + plan.steelBarsToSmelt * 437.5 + plan.platesToSmith * 4687.5;
    expect(xp95 + gained).toBeGreaterThanOrEqual(xpForLevel(99));
});

test('computeMineTripGoal balances full-pack banked trips and keeps gem buffer when bankWhenFull is false', () => {
    expect(computeMineTripGoal(26, 451)).toBe(26);
    expect(computeMineTripGoal(26, 425)).toBe(25);
    expect(computeMineTripGoal(26, 450)).toBe(25);
    expect(computeMineTripGoal(25, 100)).toBe(25);
    expect(computeMineTripGoal(25, 100, false)).toBe(24);
    expect(computeMineTripGoal(25, 1)).toBe(1);
    expect(computeMineTripGoal(1, 5)).toBe(1);
    expect(computeMineTripGoal(0, 5)).toBe(0);
    expect(MINING_SITES.some(s => s.key === 'mining-guild-coal')).toBe(true);
});

test('planSmithFurnaceLoop with Superheat mines one ore a bar and keeps the same bars and platebodies', () => {
    const xp83 = xpForLevel(83);
    const furnace = planSmithFurnaceLoop({ xpNow: xp83, barsHave: 0, oresHave: 40, reserveIronBars: 119 });
    const superheat = planSmithFurnaceLoop({ xpNow: xp83, barsHave: 0, oresHave: 40, reserveIronBars: 119, superheat: true });
    expect(superheat.ironBarsToSmelt).toBe(furnace.ironBarsToSmelt);
    expect(superheat.platesToSmith).toBe(furnace.platesToSmith);
    // The Superheat loop casts on each trip's ore, so banked ore does not count.
    expect(superheat.ironOresNeeded).toBe(superheat.ironBarsToSmelt);
    expect(furnace.ironOresNeeded).toBe(furnace.ironBarsToSmelt * 2 - 40);
    expect(superheat.ironBarsToSmelt).toBe(794);
});

test('the furnace loop and the mining loop log one line a leg and a trip', () => {
    expect(smithFurnaceLegLine({ leg: 'smelt', ticks: 8200, units: 794 })).toBe('SMITH_FURNACE_LEG {"leg":"smelt","ticks":8200,"units":794}');
    expect(mineTripLine({ site: 'ardougne-zoo-iron', trip: 3, walk: 38, mine: 80, bank: 76, mined: 23, banked: 23 })).toBe(
        'MINE_TRIP {"site":"ardougne-zoo-iron","trip":3,"walk":38,"mine":80,"bank":76,"mined":23,"banked":23}',
    );
});

test('the furnace RESULT splits its ticks into walk, bank, mine, smelt and smith, and names the idle ticks by reason', async () => {
    let now = 0;
    const split = tickSplit(SMITH_FURNACE_PARTS, () => now);
    // A site-to-site walk, the walk and bank legs a mining loop measured itself, a smelt batch and an anvil batch.
    await split.time('walk', async () => { now += 300; });
    split.add('walk', 2_000);
    split.add('mine', 7_000);
    split.add('bank', 2_500);
    await split.time('smelt', async () => {
        now += 8_000;
        // A walk inside the smelt batch counts once, for the smelt.
        await split.time('walk', async () => { now += 40; });
    });
    // add() inside a timed call adds nothing: the outer part holds those ticks.
    await split.time('smith', async () => { now += 1_200; split.add('mine', 99); });
    const fields = smithFurnaceTickFields(22_407, split.ticks, { 'after:interactLoc': 900, bank: 300 });
    expect(fields).toEqual({
        walkTicks: 2_300, bankTicks: 2_500, mineTicks: 7_000, smeltTicks: 8_040, smithTicks: 1_200, otherTicks: 1_367,
        idleBy: { 'after:interactLoc': 900, bank: 300 },
    });
});

test('a short nature shelf Superheats the bars it pays for and leaves the rest to the furnace', () => {
    expect(superheatBarsFor(535, 535)).toBe(535);
    expect(superheatBarsFor(800, 535)).toBe(535);
    expect(superheatBarsFor(250, 535)).toBe(250);
    expect(superheatBarsFor(0, 535)).toBe(0);
    // When stray drops leave 1..19 natures (< LUNDAIL_TOPUP_MIN) and Zaff was skipped, fall back to furnace smelting.
    expect(superheatBarsFor(3, 470, { hasFireStaff: false, magicLevel: 74 })).toBe(0);
    expect(superheatBarsFor(250, 470, { hasFireStaff: false, magicLevel: 74 })).toBe(0);
    expect(superheatBarsFor(250, 470, { hasFireStaff: true, magicLevel: 42 })).toBe(0);
    expect(superheatBarsFor(250, 470, { hasFireStaff: true, magicLevel: 43 })).toBe(250);
});

test('selectSuperheatFireStaff finds any FIRE_STAVES variant across equipment, inventory, and bank', () => {
    expect(selectSuperheatFireStaff([], [], [])).toEqual({ worn: false });
    expect(selectSuperheatFireStaff([1387], [], [])).toEqual({ worn: true, id: 1387 });
    expect(selectSuperheatFireStaff([1393], [], [])).toEqual({ worn: true, id: 1393 });
    expect(selectSuperheatFireStaff([], [{ id: 1401, count: 1 }], [{ id: 1387, count: 1 }])).toEqual({ worn: false, id: 1401 });
    expect(selectSuperheatFireStaff([], [], [{ id: 1387, count: 1 }, { id: 1393, count: 1 }])).toEqual({ worn: false, id: 1387 });
    expect(selectSuperheatFireStaff([], [], [{ id: 1393, count: 1 }])).toEqual({ worn: false, id: 1393 });
});

test('forgingRingsPlan sizes Irksol ruby rings and Lvl-3 Enchant eligibility safely', () => {
    const base = {
        barType: 'iron' as const,
        ironBarsToSmelt: 470,
        members: true,
        lostCityDone: true,
        magicLevel: 56,
        forgingHave: 0,
        rubyRingsHave: 0,
        cosmicsHave: 4,
        fireRunesHave: 20,
        hasFireStaff: false,
        dramenStaffHave: 1,
        diamondsHave: 5,
        coinsHave: 5000,
    };
    // Irksol's sell multiplier in lostcity.npc is 500. Upstream pull request 142 makes it 1000.
    const ring = irksolRubyRing(), at = (sell: number) => ({ ...ring, rule: { ...ring.rule, sell } });
    expect(irksolRubyRing([ring.rule])).toEqual(ring);
    expect(ring.rule.stock.get('ruby_ring')).toBe(IRKSOL_RUBY_RING_STOCK);
    expect(irksolRubyRingCost(4, at(500))).toBe(4170);
    expect(irksolRubyRingBound(at(500))).toBe(1093);
    expect(irksolRubyRingCost(4, at(1000))).toBe(8220);
    expect(irksolRubyRingBound(at(1000))).toBe(2106);
    expect(forgingRingsPlan({ ...base, coinsHave: 9000 }, at(1000))).toMatchObject({ use: true, buyRubyRings: 4, irksolCoins: 8220, irksolSpendCap: 4 * 2106 + 200 });
    expect(forgingRingsPlan({ ...base, coinsHave: 4 * 2106 + 199 }, at(1000)).use).toBe(false);
    expect(forgingRingsPlan(base, at(500))).toEqual({
        use: true,
        ringsNeeded: 4,
        buyRubyRings: 4,
        enchantRings: 4,
        irksolCoins: 4170,
        irksolSpendCap: 4 * 1093 + 200,
    });
    expect(forgingRingsPlan({ ...base, lostCityDone: false, magicLevel: 1, cosmicsHave: 0, fireRunesHave: 0, diamondsHave: 0, coinsHave: 0, forgingHave: 4 }))
        .toEqual({ use: true, ringsNeeded: 4, buyRubyRings: 0, enchantRings: 0, irksolCoins: 0, irksolSpendCap: 0 });
    expect(forgingRingsPlan({ ...base, fireRunesHave: 0, hasFireStaff: true }).use).toBe(true);
    expect(forgingRingsPlan({ ...base, ironBarsToSmelt: 139 }).use).toBe(false);
    // A ring in stock costs no trip, so a short batch uses it.
    expect(forgingRingsPlan({ ...base, ironBarsToSmelt: 54, forgingHave: 1 })).toMatchObject({ use: true, ringsNeeded: 1, enchantRings: 0 });
    expect(forgingRingsPlan({ ...base, ironBarsToSmelt: 701 }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, magicLevel: 48 }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, lostCityDone: false }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, dramenStaffHave: 0 }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, diamondsHave: 1 }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, cosmicsHave: 3 }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, coinsHave: 4 * 1093 + 199 }, at(500)).use).toBe(false);
    expect(forgingRingsPlan({ ...base, barType: 'steel' }).use).toBe(false);
    expect(forgingRingsPlan({ ...base, members: false }).use).toBe(false);
});

test('planBankedStandardTeleport plans Lumbridge + Dramen staff and Varrock teleports while respecting worn staves and shortfalls', () => {
    const lum = planBankedStandardTeleport('lumbridge', {
        magicLevel: 75,
        members: true,
        worn: [],
        inv: [],
        bank: [
            { id: 563, count: 36 },
            { id: 556, count: 37 },
            { id: 557, count: 2 },
            { id: 772, count: 1 },
        ],
        extraWithdrawIds: [772],
    });
    expect(lum.ok).toBe(true);
    if (lum.ok) {
        expect(lum.spell.component).toBe('magic:lumbridge_teleport');
        expect(lum.withdraw).toEqual([
            { id: 556, amount: 3 },
            { id: 557, amount: 1 },
            { id: 563, amount: 1 },
            { id: 772, amount: 1 },
        ]);
    }
    const varrockStaff = planBankedStandardTeleport('varrock', {
        magicLevel: 25,
        members: true,
        worn: [{ id: 1387, slot: 3 }],
        inv: [{ id: 563, count: 1 }],
        bank: [{ id: 556, count: 3 }],
    });
    expect(varrockStaff.ok).toBe(true);
    if (varrockStaff.ok) {
        expect(varrockStaff.spell.component).toBe('magic:varrock_teleport');
        expect(varrockStaff.withdraw).toEqual([{ id: 556, amount: 3 }]);
    }
    expect(
        planBankedStandardTeleport('lumbridge', {
            magicLevel: 30,
            members: true,
            worn: [],
            inv: [],
            bank: [{ id: 563, count: 10 }, { id: 556, count: 10 }, { id: 557, count: 10 }],
        }),
    ).toEqual({ ok: false });
    expect(
        planBankedStandardTeleport('lumbridge', {
            magicLevel: 75,
            members: true,
            worn: [],
            inv: [],
            bank: [{ id: 563, count: 10 }, { id: 556, count: 10 }],
        }),
    ).toEqual({ ok: false });

    // Falls back to Varrock Teleport when Earth runes are 0 while preserving reserved Ring of Forging enchant fires.
    const fallbackVarrock = planFirstBankedStandardTeleport(['lumbridge', 'varrock'], {
        magicLevel: 75,
        members: true,
        worn: [],
        inv: [],
        bank: [{ id: 563, count: 42 }, { id: 556, count: 47 }, { id: 554, count: 26 }, { id: 772, count: 1 }],
        extraWithdrawIds: [772],
        reserveRunes: { 554: 20 },
    });
    expect(fallbackVarrock.ok).toBe(true);
    if (fallbackVarrock.ok) {
        expect(fallbackVarrock.spell.component).toBe('magic:varrock_teleport');
        expect(fallbackVarrock.withdraw).toEqual([
            { id: 554, amount: 1 },
            { id: 556, amount: 3 },
            { id: 563, amount: 1 },
            { id: 772, amount: 1 },
        ]);
    }
    // Refuses Varrock fallback when Fire runes are strictly equal to the enchant reserve (20 fires for 4 rings).
    expect(
        planFirstBankedStandardTeleport(['lumbridge', 'varrock'], {
            magicLevel: 75,
            members: true,
            worn: [],
            inv: [],
            bank: [{ id: 563, count: 42 }, { id: 556, count: 47 }, { id: 554, count: 20 }],
            reserveRunes: { 554: 20 },
        }),
    ).toEqual({ ok: false });
    // Refuses Varrock fallback even when inv holds >= 1 Fire rune if inv + bank still equals the enchant reserve.
    expect(
        planFirstBankedStandardTeleport(['lumbridge', 'varrock'], {
            magicLevel: 75,
            members: true,
            worn: [],
            inv: [{ id: 554, count: 1 }],
            bank: [{ id: 563, count: 42 }, { id: 556, count: 47 }, { id: 554, count: 19 }],
            reserveRunes: { 554: 20 },
        }),
    ).toEqual({ ok: false });
    // Allows Varrock fallback using the inv Fire rune when bank alone already covers the full 20-fire reserve.
    const invSurplusFire = planFirstBankedStandardTeleport(['lumbridge', 'varrock'], {
        magicLevel: 75,
        members: true,
        worn: [],
        inv: [{ id: 554, count: 1 }],
        bank: [{ id: 563, count: 42 }, { id: 556, count: 47 }, { id: 554, count: 20 }],
        reserveRunes: { 554: 20 },
    });
    expect(invSurplusFire.ok).toBe(true);
    if (invSurplusFire.ok) {
        expect(invSurplusFire.spell.component).toBe('magic:varrock_teleport');
        expect(invSurplusFire.withdraw).toEqual([
            { id: 556, amount: 3 },
            { id: 563, amount: 1 },
        ]);
    }
});

test('the forging ring trip takes its coins, diamond and enchant runes from the bank also when no teleport is affordable', () => {
    const kit = [{ id: 995, amount: 4572 }, { id: 1601, amount: 1 }, { id: 564, amount: 4 }, { id: 554, amount: 20 }, { id: 772, amount: 1 }];
    const bank = [{ id: 995, count: 23470 }, { id: 1601, count: 2 }, { id: 564, count: 4 }, { id: 554, count: 21 }, { id: 772, count: 1 }, { id: 556, count: 2 }];
    // Live NotHaggis: 2 air runes, so no teleport. The walk still carries the whole kit.
    expect(bankedKitWithdrawals(null, kit, [], bank)).toEqual(kit);
    // Coins in the pack count; an item the bank cannot cover stays out.
    expect(bankedKitWithdrawals(null, [{ id: 995, amount: 4572 }, { id: 564, amount: 5 }], [{ id: 995, count: 4000 }], bank)).toEqual([{ id: 995, amount: 572 }]);
    // A kit rune that the spell burns comes on top of the spell's cost.
    const tp = { spell: { runes: { 554: 1, 556: 3, 563: 1 } }, withdraw: [{ id: 554, amount: 1 }, { id: 556, amount: 3 }, { id: 563, amount: 1 }] };
    expect(bankedKitWithdrawals(tp, [{ id: 554, amount: 20 }], [], [{ id: 554, count: 21 }])).toEqual([{ id: 554, amount: 21 }, { id: 556, amount: 3 }, { id: 563, amount: 1 }]);
    expect(bankedKitWithdrawals(tp, [{ id: 554, amount: 20 }], [], [{ id: 554, count: 20 }])).toEqual(tp.withdraw);
});

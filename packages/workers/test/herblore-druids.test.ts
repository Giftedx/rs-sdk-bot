import { describe, expect, test } from 'bun:test';
import { planCombatReturnTeleportRunes } from '../src/combat/melee-gather';
import {
    ARDY_NORTH_BANK,
    BLUE_DRAGON_SCALE_ID,
    EDGEVILLE_BANK,
    FALADOR_WEST_BANK,
    LIMPWURT_ROOT_ID,
    LOCKPICK_ID,
    RED_SPIDERS_EGGS_ID,
    SNAPE_GRASS_ID,
    SURFACE_TRAVEL_HUBS,
    UNICORN_HORN_ID,
    VIAL_WATER_ID,
    WIZARDS_GUILD_VIALS,
    capSecondaryBatchToTargetXp,
    chooseDruidSite,
    chooseTeleportSpellForLeg,
    cleanDropJunkItems,
    planDruidCooldownPackActions,
    cleanableDirtyIds,
    druidLowHpStep,
    faladorChainedSecondary,
    herbloreDruidsCliArgs,
    identifyPackHerbs5PerTick,
    parseHerbloreDruidsOptions,
    runHerbloreDruids,
    planEmptyVialWithdraw,
    secondaryGatherProducedNothing,
    yanilleTripFoodWithdraw,
    druidTripPrayerWithdraw,
    druidTripReady,
    OBLI_REVISIT_TICKS, obliVialOrder, druidSupplyOrder,
    druidSupplyBank,
    eyesInWholeLoads,
    goutweedSupplyTrips,
    shouldBuyJatixPestle,
    DRUID_SUPPLY_SELLER,
    druidSiteMemoryFile,
    skipDruidSupplyShop,
    druidDecantLoad,
    taverleySkipHerbs,
    druidDrinkPrayerDose,
    pickBestMeleeWeapon,
    planStrictHerbloreAction,
    planSlayerStrength,
    rootCampOpen,
    stockWithoutHeldKwuarm,
    prepareSecondaryBank,
    readyStockBrewXp,
    secondaryKeepsBankOpen,
    shouldLeaveContestedSpawnPatch,
    shouldLootEdgevilleUnlockItem,
    vialsNeededForTargetXp,
} from '../src/bank-artisan/herblore-druids';
import { waypointChain } from '../src/bank-artisan/herblore';
import { BREW_XP_25X, PESTLE_AND_MORTAR, RECIPES, selectStrictBrewCandidate } from '../src/bank-artisan/herblore-recipes';

test('low HP after goutweed requires observed food before entering a secondary gathering trip', async () => {
    const inv: {id: number; count: number; slot: number}[] = [];
    const bank = { isOpen: true, items: [{ id: 329, name: 'Salmon', count: 12, slot: 0 }] };
    let hp = 12, closes = 0, withdrawals = 0;
    const session = {
        sdk: {
            getSkill: () => ({ level: hp, baseLevel: 99 }),
            getInventory: () => inv,
            getState: () => ({ bank, player: { worldX: FALADOR_WEST_BANK.x, worldZ: FALADOR_WEST_BANK.z, level: 0 } }),
        },
        bot: {
            withdrawItem: async (row: { id: number }, count: number) => {
                withdrawals++;
                inv.push({ id: row.id, count, slot: 0 });
                return { success: true };
            },
            closeBank: async () => { closes++; },
        },
        tick: () => 1,
    } as unknown as Parameters<typeof prepareSecondaryBank>[0];
    const prepare = () => prepareSecondaryBank(session, FALADOR_WEST_BANK, 'taverley_scales', () => false);
    await prepareSecondaryBank(session, FALADOR_WEST_BANK, 'taverley_scales', () => true);
    expect([withdrawals, closes]).toEqual([0, 0]);
    await prepare();
    expect(inv).toEqual([{ id: 329, count: 1, slot: 0 }]);
    await prepare();
    inv.length = 0;
    hp = 99;
    await prepare();
    expect([withdrawals, closes]).toEqual([1, 1]);
    hp = 12;
    bank.items.length = 0;
    await expect(prepare()).rejects.toThrow(/no food: taverley_scales/);
    expect(closes).toBe(2);
});

test('a combat trip that starts at its own bank keeps the bank open for the food', () => {
    const at = (b: { x: number; z: number; level: number }, dx = 0) => ({ worldX: b.x + dx, worldZ: b.z, level: b.level });
    expect(secondaryKeepsBankOpen('scales', at(FALADOR_WEST_BANK))).toBe(true);
    expect(secondaryKeepsBankOpen('scales', at(FALADOR_WEST_BANK, 5))).toBe(false);
    expect(secondaryKeepsBankOpen('scales', at(EDGEVILLE_BANK))).toBe(false);
    expect(secondaryKeepsBankOpen('unicorn', at(EDGEVILLE_BANK))).toBe(true);
    expect(secondaryKeepsBankOpen('snape', at(FALADOR_WEST_BANK))).toBe(false);
    expect(secondaryKeepsBankOpen('scales', undefined)).toBe(false);
});

test('a restart at Edgeville still checks for a bulk water order before going to Yanille', () => {
    const s = { sdk: { getState: () => ({ player: { worldX: 3094, worldZ: 3489 } }) } } as Parameters<typeof druidSupplyBank>[0];
    expect(druidSupplyBank(s, ARDY_NORTH_BANK, 643150)).toBe(EDGEVILLE_BANK);
    expect(druidSupplyBank(s, ARDY_NORTH_BANK, 59999)).toBeUndefined();
});

test('the long druid row tops up only the missing supply and leaves empty shelves after one tick', () => {
    const stock = { 995: 10000, 227: 12, 221: 4 };
    expect(druidSupplyOrder('ardy', stock, 87, 540000)).toMatchObject({
        items: '^vial of water$', stockTarget: 135, maxItems: 123, noBuyTicks: 1, maxSpend: 1500,
    });
    expect(druidSupplyOrder('betty', stock, 87, 540000)).toMatchObject({
        items: '^eye of newt$', stockTarget: 27, maxItems: 23, bankPack: true, noBuyTicks: 1, maxSpend: 500,
    });
    expect(druidSupplyOrder('betty', { ...stock, 221: 27 }, 87, 540000)).toBeUndefined();
    expect(druidSupplyOrder('ardy', { ...stock, 995: 4499 }, 87, 540000)).toBeUndefined();
    expect(druidSupplyOrder('betty', stock, 34, 540000)).toBeUndefined();
    expect(druidSupplyOrder('ardy', { ...stock, 259: 4 }, 98, 69000)).toBeUndefined();
    expect(druidSupplyOrder('ardy', stock, 98, 69000)).toMatchObject({ stockTarget: 28, maxItems: 16 });
    // Regression (MoreHaggis plan-70-herb-druids): goutweed has ~2,500-2,837 gp left after Lundail and never buys
    // Varrock druid gear, so it orders 216 vials from Aemad (leaving >=400 gp for Jatix) and 107/108 eyes from Jatix
    // (107 when reserving 1 slot on pack 1 for a 4-gp pestle and mortar to unlock kwuarm/lantadyme scale potions).
    const postLundail = { 995: 2837, 227: 0, 221: 0, 1540: 1, 1590: 1 };
    expect(druidSupplyOrder('ardy', postLundail, 92, 360_000, { herbSource: 'goutweed' })).toMatchObject({
        items: '^vial of water$', stockTarget: 216, maxItems: 216, noBuyTicks: 1, maxSpend: 1350,
    });
    expect(druidSupplyOrder('ardy', { 995: 1400, 227: 0 }, 92, 360_000, { herbSource: 'goutweed' })).toMatchObject({
        items: '^vial of water$', stockTarget: 216, maxItems: 216, maxSpend: 1000,
    });
    expect(druidSupplyOrder('taverley', { 995: 1400, 227: 216, 221: 0, 1540: 1, 1590: 1 }, 92, 360_000, { herbSource: 'goutweed' })).toMatchObject({
        profile: 'taverley', items: '^eye of newt$', stockTarget: 107, maxItems: 107, bankPack: true, noBuyTicks: 1, maxSpend: 750,
    });
    expect(druidSupplyOrder('taverley', { 995: 1400, 227: 216, 221: 0, 1540: 1, 1590: 1, [PESTLE_AND_MORTAR]: 1 }, 92, 360_000, { herbSource: 'goutweed' })).toMatchObject({
        profile: 'taverley', items: '^eye of newt$', stockTarget: 108, maxItems: 108, bankPack: true, noBuyTicks: 1, maxSpend: 750,
    });
    expect(druidSupplyOrder('taverley', { 995: 300, 227: 216, 221: 0 }, 92, 360_000, { herbSource: 'goutweed' })).toMatchObject({
        profile: 'taverley', items: '^eye of newt$', stockTarget: 108, maxItems: 108, maxSpend: 300,
    });
    expect(druidSupplyOrder('ardy', { 995: 999 }, 92, 360_000, { herbSource: 'goutweed' })).toBeUndefined();
    expect(shouldBuyJatixPestle({ 995: 50, 1540: 1, 1590: 1 }, 92, 360_000, 'goutweed')).toBe(true);
    expect(shouldBuyJatixPestle({ 995: 50, 1540: 1, 1590: 1, [PESTLE_AND_MORTAR]: 1 }, 92, 360_000, 'goutweed')).toBe(false);
    expect(shouldBuyJatixPestle({ 995: 50, 1540: 1 }, 92, 360_000, 'goutweed')).toBe(false);
    expect(shouldBuyJatixPestle({ 995: 50, 1540: 1, 1590: 1 }, 92, 360_000, 'druids')).toBe(false);
    expect(shouldBuyJatixPestle({ 995: 50, 1540: 1, 1590: 1 }, 92, 19_000, 'goutweed')).toBe(false);
});

test('a goutweed run buys the pestle at Jatix and the eyes of newt at Betty', () => {
    // Live DeadHaggis: three Jatix trips for 7 eyes in 299 ticks, then 25 irit and 106 guam left in the bank.
    expect(goutweedSupplyTrips({ needPestle: true, missingEyes: 72, eyesPerTrip: 24 })).toEqual([
        { seller: 'jatix', maxTrips: 1 }, { seller: 'betty', maxTrips: 4 },
    ]);
    expect(goutweedSupplyTrips({ needPestle: false, missingEyes: 20, eyesPerTrip: 24 })).toEqual([{ seller: 'betty', maxTrips: 2 }]);
    expect(goutweedSupplyTrips({ needPestle: true, missingEyes: 0, eyesPerTrip: 24 })).toEqual([{ seller: 'jatix', maxTrips: 1 }]);
    expect(goutweedSupplyTrips({ needPestle: false, missingEyes: 0, eyesPerTrip: 24 })).toEqual([]);
    expect([73, 80, 72, 108, 5].map(n => eyesInWholeLoads(n, 24))).toEqual([72, 80, 72, 108, 5]);
});

test('a supply seller camped or seen short is skipped only while held stock or guild vials serve', () => {
    const asked: [number, number, number][] = [];
    const skip = (o: { camped?: boolean; short?: boolean; otherSource: boolean }) => skipDruidSupplyShop({
        npcId: DRUID_SUPPLY_SELLER.ardy, itemId: VIAL_WATER_ID, want: 124, otherSource: o.otherSource,
        camped: () => !!o.camped,
        seenShort: (npcId, itemId, want) => { asked.push([npcId, itemId, want]); return !!o.short; },
    });
    // Live IronKilt plan-72 restart: Aemad's vial shelf camped (2 of 22 opens stocked), 11 vials banked.
    expect(skip({ camped: true, otherSource: true })).toBe(true);
    expect(skip({ short: true, otherSource: true })).toBe(true);
    expect(asked).toContainEqual([590, VIAL_WATER_ID, 124]);
    expect(skip({ otherSource: true })).toBe(false);
    expect(skip({ camped: true, short: true, otherSource: false })).toBe(false);
    expect(DRUID_SUPPLY_SELLER).toEqual({ ardy: 590, betty: 583, taverley: 587 });
});

test('the site memory file of a borrowed plan-row session comes from the lending session', () => {
    const lifecycle = { attemptId: '1', account: 'IronKilt', server: 'rs-sdk-demo.fly.dev', domain: 'live', record: () => true };
    const real = { lifecycle } as unknown as Parameters<typeof druidSiteMemoryFile>[0];
    const borrowed = { lifecycle: undefined, [Symbol.for('rsbot.borrowedFrom')]: real } as unknown as typeof real;
    const direct = druidSiteMemoryFile(real);
    expect(direct).toMatch(/ironkilt[\\/]druid-sites\.json$/);
    expect(druidSiteMemoryFile(borrowed)).toBe(direct!);
    expect(druidSiteMemoryFile({ lifecycle: undefined } as unknown as typeof real)).toBeUndefined();
    const practice = { lifecycle: { ...lifecycle, server: 'localhost:8888', domain: 'practice' } } as unknown as typeof real;
    expect(druidSiteMemoryFile(practice)).toBeUndefined();
});

test('vial recovery takes whole groups of four identical three-dose potions up to one pack', () => {
    const stock = { 139: 11, 145: 7, 127: 15, 151: 21, 2434: 50, 141: 10 };
    const load = (n: number) => druidDecantLoad(stock, n).map(({ family, amount }) => [family.dose3, amount]);
    expect(load(28)).toEqual([[139, 8], [145, 4], [127, 12], [151, 4]]);
    expect(load(3)).toEqual([[139, 8], [145, 4]]);
    expect(load(0)).toEqual([]);
    expect(druidDecantLoad({ 139: 3, 145: 3, 127: 3, 151: 3, 141: 6, 2434: 50 }, 10)).toEqual([]);
});

test('the unlock worker checks Digsite XP before travelling to Edgeville for herbs or law runes', async () => {
    const s = {
        tick: () => 123,
        sdk: { getSkillXp: (skill: string) => skill === 'Herblore' ? 50_000 : 0 },
    } as Parameters<typeof runHerbloreDruids>[0];
    const result = await runHerbloreDruids(s, parseHerbloreDruidsOptions(['34'], {}));
    expect(result).toMatchObject({ ok: true, targetLevel: 34, ticks: 0, druidTrips: 0, xpGain: 0, brewed: 0 });
    expect(result.level).toBeGreaterThan(34);
});

describe('herblore-recipes strict extensions', () => {
    test('includes restore, agility, and antifire recipes with exact XP and IDs', () => {
        expect(RECIPES.restore).toEqual({ key: 'restore', level: 22, dirty: 205, clean: 255, unf: 97, sec: 223, pot: 127 });
        expect(RECIPES.agility).toEqual({ key: 'agility', level: 34, dirty: 3049, clean: 2998, unf: 3002, sec: 2152, pot: 3034 });
        expect(RECIPES.antifire).toEqual({ key: 'antifire', level: 69, dirty: 2485, clean: 2481, unf: 2483, sec: 241, pot: 2454 });
        expect(BREW_XP_25X.restore).toBe(1562.5);
        expect(BREW_XP_25X.agility).toBe(2000);
        expect(BREW_XP_25X.antifire).toBe(3937.5);
    });

    test('selectStrictBrewCandidate ignores unowned eye-of-newt/vials and picks highest XP ready strict potion', () => {
        // Without vials, cannot brew Guam/Irit; with Harralander + eggs + vial, picks restore over strength.
        expect(selectStrictBrewCandidate(30, { 199: 10, 249: 10, 255: 5 })).toBeUndefined();
        expect(selectStrictBrewCandidate(30, { 249: 5, 227: 5 })).toBeUndefined();
        expect(
            selectStrictBrewCandidate(30, { 253: 5, 225: 5, 255: 5, 223: 5, 227: 5 })?.key,
        ).toBe('restore');
        expect(
            selectStrictBrewCandidate(70, { 2481: 4, 243: 4, [PESTLE_AND_MORTAR]: 1, 227: 4, 257: 4, 231: 4 })?.key,
        ).toBe('antifire');
    });
});

describe('herblore-druids planner & site selection', () => {
    test('cooldown inputs identify before dropping, reserve Tarromin and stop at the target', () => {
        const inv = [199, 201, 249, 251, 253, 253, ...Array(12).fill(257)].map((id, slot) => ({ id, slot }));
        const opts = { curXp: 800_000, targetXp: 1_000_000, dropJunk: true, bankedTarromin: 0 };
        expect(planDruidCooldownPackActions(inv, opts)).toEqual({ cleanSlots: [0, 1], dropSlots: [2, 3] });
        const clean = inv.map(item => item.id < 249 ? { ...item, id: 257 } : item);
        expect(planDruidCooldownPackActions(clean, opts).dropSlots).toEqual([2, 3]);
        expect(planDruidCooldownPackActions(clean, { ...opts, bankedTarromin: 2 }).dropSlots).toEqual([2, 3, 4, 5]);
        expect(planDruidCooldownPackActions(inv, { ...opts, dropJunk: false }).dropSlots).toEqual([]);
        expect(planDruidCooldownPackActions(inv, { ...opts, targetXp: 800_001 })).toEqual({ cleanSlots: [0], dropSlots: [] });
        expect(planDruidCooldownPackActions(inv, { ...opts, targetXp: 800_000 })).toEqual({ cleanSlots: [], dropSlots: [] });
    });
    test('chooseDruidSite picks yanille at 57+ agility & 82+ thieving, ardougne at 46+ thieving, taverley otherwise', () => {
        expect(chooseDruidSite({ agility: 60, thieving: 85, hasLockpick: true })).toBe('yanille');
        expect(chooseDruidSite({ agility: 40, thieving: 99, hasLockpick: false })).toBe('ardougne');
        expect(chooseDruidSite({ agility: 1, thieving: 1, hasLockpick: false })).toBe('taverley');
        expect(chooseDruidSite({ agility: 60, thieving: 85, hasLockpick: true, preferred: 'taverley' })).toBe('taverley');
    });

    test('cleanableDirtyIds respects current Herblore level', () => {
        expect(cleanableDirtyIds(22, { 199: 3, 205: 2, 207: 4, 209: 1 })).toEqual([199, 205]);
        expect(cleanableDirtyIds(54, { 199: 3, 207: 4, 209: 1, 213: 2, 215: 1 })).toEqual([199, 207, 209, 213]);
    });

    test('save pack space on long Taverley trips without stranding a short finish or banked secondaries', () => {
        expect(taverleySkipHerbs({}, 44000, false)).toEqual([199, 201]);
        expect(taverleySkipHerbs({ 221: 1, 235: 1 }, 44000, false)).toEqual([]);
        expect(taverleySkipHerbs({}, 973, false)).toEqual([]);
        expect(taverleySkipHerbs({}, 973, true)).toEqual([199]);
    });

    test('the last 973 XP need a single vial when a restore is ready, no fresh druid trip', () => {
        const stock = { 255: 1, [RED_SPIDERS_EGGS_ID]: 1 };
        const ctx = { xp: 657649, targetXp: 658622, level: 92, magic: 99, useWizardsVials: true, agility: 99, thieving: 99, hasLockpick: true };
        expect(planStrictHerbloreAction({ ...ctx, stock })).toEqual({ kind: 'gather_vials', want: 1 });
        expect(planStrictHerbloreAction({ ...ctx, stock, xp: 640000 }).kind).toBe('gather_druids');
        expect(planStrictHerbloreAction({ ...ctx, stock, magic: 65 }).kind).toBe('gather_druids');
    });

    test('return from the druids only when the latest bank and pack can finish the target', () => {
        const items = [{ id: 223, count: 1 }, { id: 227, count: 1 }];
        const s = {
            bankObservation: () => ({ items }),
            sdk: { getInventory: () => [{ id: 205, count: 1 }], getSkillXp: () => 657649 },
        } as unknown as Parameters<typeof druidTripReady>[0];
        expect(druidTripReady(s, 658622)).toBe(true);
        expect(druidTripReady(s, 658622, new Set(['restore']))).toBe(false);
        expect(druidTripReady(s, 662000)).toBe(false);
        items.pop();
        expect(druidTripReady(s, 658622)).toBe(false);
        expect(druidTripReady(s, 657700)).toBe(true);
    });

    test('planStrictHerbloreAction orders identify -> grind -> brew -> gather_secondary -> gather_vials -> gather_druids', () => {
        const base = {
            level: 22,
            xp: 6250,
            targetXp: 20224,
            magic: 59,
            agility: 40,
            thieving: 99,
            hasLockpick: false,
            useWizardsVials: false,
            reserveHighHerbsFor34: true,
        };
        expect(planStrictHerbloreAction({ ...base, stock: { 205: 3, 207: 2 } })).toEqual({ kind: 'identify', dirtyIds: [205] });
        expect(
            planStrictHerbloreAction({ ...base, level: 69, xp: 700_000, targetXp: 13_034_431, reserveHighHerbsFor34: false, stock: { 2481: 2, [BLUE_DRAGON_SCALE_ID]: 2, [PESTLE_AND_MORTAR]: 1, [VIAL_WATER_ID]: 2 } }),
        ).toEqual({ kind: 'grind', rawId: BLUE_DRAGON_SCALE_ID, secId: 241, count: 2 });
        expect(
            planStrictHerbloreAction({ ...base, stock: { 255: 4, [RED_SPIDERS_EGGS_ID]: 4, [VIAL_WATER_ID]: 4 } }).kind,
        ).toBe('brew');
        expect(
            planStrictHerbloreAction({ ...base, stock: { 255: 4, [VIAL_WATER_ID]: 4 } }),
        ).toEqual({ kind: 'gather_secondary', secId: RED_SPIDERS_EGGS_ID, method: 'eggs', want: 4 });
        expect(
            planStrictHerbloreAction({ ...base, reserveHighHerbsFor34: false, stock: { 253: 3, [VIAL_WATER_ID]: 3 } }),
        ).toEqual({ kind: 'gather_secondary', secId: LIMPWURT_ROOT_ID, method: 'limpwurt', want: 3 });
        expect(
            planStrictHerbloreAction({
                ...base,
                level: 70,
                xp: 800_000,
                targetXp: 13_034_431,
                magic: 66,
                useWizardsVials: true,
                reserveHighHerbsFor34: false,
                stock: { 257: 10, [SNAPE_GRASS_ID]: 10 },
            }),
        ).toEqual({ kind: 'gather_vials', want: 10 });
        expect(
            planStrictHerbloreAction({ ...base, stock: {} }),
        ).toEqual({ kind: 'gather_druids', site: 'ardougne' });
        expect(
            planStrictHerbloreAction({ ...base, level: 70, agility: 60, thieving: 99, hasLockpick: true, stock: { [LOCKPICK_ID]: 1 } }),
        ).toEqual({ kind: 'gather_druids', site: 'yanille' });
        // Shared-secondary demand aggregation: 2 kwuarm + 2 lantadyme (both dragon scale dust 241) combine to shortfall 4 >= 3.
        expect(
            planStrictHerbloreAction({
                ...base,
                level: 92,
                xp: 640_000,
                targetXp: 1_000_000,
                reserveHighHerbsFor34: false,
                stock: { 263: 2, 2481: 2, [VIAL_WATER_ID]: 10, [PESTLE_AND_MORTAR]: 1, 1540: 1, 1590: 1 },
            }),
        ).toEqual({ kind: 'gather_secondary', secId: BLUE_DRAGON_SCALE_ID, method: 'scales', want: 4 });
        // Shared-secondary demand aggregation for snape grass (ranarr + avantoe): 2 + 2 = 4 >= 3.
        expect(
            planStrictHerbloreAction({
                ...base,
                level: 92,
                xp: 640_000,
                targetXp: 1_000_000,
                reserveHighHerbsFor34: false,
                stock: { 257: 2, 261: 2, [VIAL_WATER_ID]: 10 },
            }),
        ).toEqual({ kind: 'gather_secondary', secId: SNAPE_GRASS_ID, method: 'snape', want: 4 });
        // Vial-independent path also aggregates shared-secondary demand (3 kwuarm + 3 lantadyme = 6 >= 6).
        expect(
            planStrictHerbloreAction({
                ...base,
                level: 92,
                xp: 640_000,
                targetXp: 1_000_000,
                magic: 99,
                useWizardsVials: true,
                reserveHighHerbsFor34: false,
                stock: { 263: 3, 2481: 3, [PESTLE_AND_MORTAR]: 1, 1540: 1, 1590: 1 },
            }),
        ).toEqual({ kind: 'gather_secondary', secId: BLUE_DRAGON_SCALE_ID, method: 'scales', want: 6 });
    });

    test('parseHerbloreDruidsOptions & Wizards Guild constants stay consistent', () => {
        expect(parseHerbloreDruidsOptions(['34'], {})).toMatchObject({
            targetLevel: 34,
            reserveHighHerbsFor34: true,
            useWizardsVials: false,
        });
        expect(parseHerbloreDruidsOptions(['99', 'CAP=15000', 'WIZARDS_VIALS=1', 'DRUID_SITE=yanille'], {})).toMatchObject({
            targetLevel: 99,
            cap: 15000,
            reserveHighHerbsFor34: false,
            useWizardsVials: true,
            site: 'yanille',
        });
        expect(WIZARDS_GUILD_VIALS.spawns).toEqual([
            { x: 2587, z: 3090, level: 2 },
            { x: 2588, z: 3090, level: 2 },
        ]);
        expect(WIZARDS_GUILD_VIALS.sink).toEqual({ id: 874, x: 2566, z: 3093, level: 0 });
        const toEdge = waypointChain(ARDY_NORTH_BANK, EDGEVILLE_BANK, SURFACE_TRAVEL_HUBS, 150);
        expect(toEdge && toEdge.length > 2).toBe(true);
        const toArdy = waypointChain(EDGEVILLE_BANK, ARDY_NORTH_BANK, SURFACE_TRAVEL_HUBS, 150);
        expect(toArdy && toArdy.length > 2).toBe(true);
    });

    test('pickBestMeleeWeapon prefers 1-handed Excalibur/Adamant sword over 2-handed Steel claws', () => {
        expect(pickBestMeleeWeapon({ 3097: 1, 35: 1 })).toBe(35);
        expect(pickBestMeleeWeapon({ 3097: 1, 1287: 1, 1359: 1 })).toBe(1287);
        expect(pickBestMeleeWeapon({ 3097: 1 })).toBe(3097);
    });

    test('chooseTeleportSpellForLeg gates Watchtower and supports Staff of water for Falador', () => {
        const yanille = { x: 2612, z: 3093, level: 0 };
        const falador = { x: 2946, z: 3368, level: 0 };
        expect(
            chooseTeleportSpellForLeg({
                to: yanille,
                magic: 59,
                itwatchtower: 1,
                stock: { 557: 10, 563: 10, 556: 10, 554: 10 },
            }),
        ).toBe('varrock');
        expect(
            chooseTeleportSpellForLeg({
                to: yanille,
                magic: 59,
                itwatchtower: 13,
                stock: { 557: 10, 563: 10, 556: 10, 554: 10 },
            }),
        ).toBe('watchtower');
        expect(
            chooseTeleportSpellForLeg({
                to: falador,
                magic: 66,
                itwatchtower: 13,
                stock: { 556: 10, 563: 10, 1383: 1 },
            }),
        ).toBe('falador');
        expect(
            chooseTeleportSpellForLeg({
                to: falador,
                magic: 66,
                itwatchtower: 13,
                stock: { 556: 10, 563: 10 },
            }),
        ).toBe('camelot');
    });

    test('cleanDropJunkItems reserves up to 2 Tarromin across bank and pack while dropping Guam/Marrentill and surplus', () => {
        const inv = [
            { id: 249, slot: 0 },
            { id: 251, slot: 1 },
            { id: 253, slot: 2 },
            { id: 253, slot: 3 },
            { id: 253, slot: 4 },
            { id: 255, slot: 5 },
        ];
        expect(cleanDropJunkItems(inv, 0).map(i => [i.id, i.slot])).toEqual([[249, 0], [251, 1], [253, 4]]);
        expect(cleanDropJunkItems(inv, 2).map(i => [i.id, i.slot])).toEqual([[249, 0], [251, 1], [253, 2], [253, 3], [253, 4]]);
        expect(cleanDropJunkItems([{ id: 203, slot: 0 }, { id: 253, slot: 1 }, { id: 253, slot: 2 }], 0).map(i => [i.id, i.slot])).toEqual([[253, 2]]);
    });

    test('shouldLootEdgevilleUnlockItem blocks dropped and un-cleanable high-level herbs while keeping ranarr, laws, and cleanable herbs', () => {
        const droppedLootIds = new Set([203]);
        const opts = {
            herbloreLevel: 28,
            xpDone: false,
            totalTarromin: 2,
            droppedLootIds,
        };
        expect(shouldLootEdgevilleUnlockItem(203, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(209, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(211, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(213, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(215, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(217, opts)).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(207, opts)).toBe(true);
        expect(shouldLootEdgevilleUnlockItem(563, opts)).toBe(true);
        expect(shouldLootEdgevilleUnlockItem(205, opts)).toBe(true);
        expect(shouldLootEdgevilleUnlockItem(209, { ...opts, herbloreLevel: 40 })).toBe(true);
        expect(shouldLootEdgevilleUnlockItem(205, { ...opts, xpDone: true })).toBe(false);
        expect(shouldLootEdgevilleUnlockItem(203, { ...opts, xpDone: true, totalTarromin: 1, droppedLootIds: new Set() })).toBe(true);
    });
});

describe('faladorChainedSecondary', () => {
    test('after snape, takes scales when kwuarm + lantadyme lack at least 6 dust (raw scales count with a pestle)', () => {
        const stock = { 263: 10, 2481: 4, 241: 3, [BLUE_DRAGON_SCALE_ID]: 2, [PESTLE_AND_MORTAR]: 1, 1540: 1, 1590: 1 };
        expect(faladorChainedSecondary('snape', 94, stock)).toEqual({ method: 'scales', want: 9 });
        // The scale gather needs the anti-dragon shield and the dusty key.
        expect(faladorChainedSecondary('snape', 94, { ...stock, 1540: 0 })).toBeNull();
        expect(faladorChainedSecondary('snape', 94, { ...stock, 1590: 0 })).toBeNull();
        expect(faladorChainedSecondary('snape', 94, { ...stock, [PESTLE_AND_MORTAR]: 0 })).toBeNull();
        expect(faladorChainedSecondary('snape', 59, stock)).toBeNull();
    });

    test('after scales, sums ranarr and avantoe demand on one snape pile', () => {
        expect(faladorChainedSecondary('scales', 94, { 257: 4, 105: 0, 261: 3, [SNAPE_GRASS_ID]: 1 })).toEqual({ method: 'snape', want: 6 });
        expect(faladorChainedSecondary('scales', 94, { 257: 4, 261: 3, [SNAPE_GRASS_ID]: 2 })).toBeNull();
        expect(faladorChainedSecondary('scales', 94, { 99: 30 })).toEqual({ method: 'snape', want: 27 });
    });

    test('never chains from a non-Falador source', () => {
        expect(faladorChainedSecondary('eggs', 94, { 257: 20 })).toBeNull();
        expect(faladorChainedSecondary('unicorn', 94, { 257: 20 })).toBeNull();
    });

    test('skips chaining when ready stock already satisfies remaining targetXp and caps finishing batches', () => {
        const finishingStock = {
            257: 4, // ranarr
            261: 4, // avantoe
            263: 6, // kwuarm
            [SNAPE_GRASS_ID]: 4,
            [VIAL_WATER_ID]: 8,
            [PESTLE_AND_MORTAR]: 1,
            1540: 1,
            1590: 1,
        };
        // 4 avantoe + snape = 11,250 XP > 8,346 remaining XP -> no chained scales trip needed.
        expect(readyStockBrewXp(98, finishingStock)).toBe(11_250);
        expect(faladorChainedSecondary('snape', 98, finishingStock, 8_346)).toBeNull();
        // When remXp still exceeds ready stock and vials + items >= 3, cap chained scales cleanly.
        expect(faladorChainedSecondary('snape', 98, finishingStock, 19_000)).toEqual({ method: 'scales', want: 3 });
        // Do not chain when 0 vials remain after `done` or when capped want < 3.
        expect(faladorChainedSecondary('scales', 98, { 263: 3, [BLUE_DRAGON_SCALE_ID]: 3, [PESTLE_AND_MORTAR]: 1, [VIAL_WATER_ID]: 3, 257: 12 }, 16_000)).toBeNull();
        expect(capSecondaryBatchToTargetXp('scales', 6, 8_346, 0)).toBe(3);
        // Goutweed late secondary trips (< 90k remXp) cap over-gathering to banked shortfall + expected future drop share + 2,
        // and respect maxSlots when carrying Falador return teleport runes.
        expect(capSecondaryBatchToTargetXp('snape', 7, 55_478, 0, { herbSource: 'goutweed', maxSlots: 25 })).toBe(20);
        expect(capSecondaryBatchToTargetXp('scales', 6, 55_000, 0, { herbSource: 'goutweed' })).toBe(15);
        // Blue dragon scales carry Dusty key (1) + food (6) + 3 Falador return runes = 10 slots -> 18 free slots;
        // maxSlots: 18 prevents a 21-scale target from splitting into a second 3-scale Taverley Dungeon trip.
        expect(capSecondaryBatchToTargetXp('scales', 6, 150_000, 0, { herbSource: 'goutweed', maxSlots: 18 })).toBe(18);
        expect(capSecondaryBatchToTargetXp('scales', 12, 55_000, 0, { herbSource: 'goutweed', maxSlots: 18 })).toBe(18);
        expect(capSecondaryBatchToTargetXp('snape', 10, 200_000, 0, { herbSource: 'goutweed', maxSlots: 25 })).toBe(25);
        // Taverley scales return Falador teleport rune planner respects Magic 37, worn staves, bank stock, and pack slots.
        expect(planCombatReturnTeleportRunes([], [{ id: 563, count: 10 }, { id: 556, count: 30 }, { id: 555, count: 10 }], [], 99, 'falador'))
            .toEqual([{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }]);
        expect(planCombatReturnTeleportRunes([{ id: 1381 }], [{ id: 563, count: 10 }, { id: 555, count: 10 }], [], 99, 'falador'))
            .toEqual([{ id: 563, amount: 1 }, { id: 555, amount: 1 }]);
        expect(planCombatReturnTeleportRunes([], [{ id: 563, count: 10 }, { id: 556, count: 2 }, { id: 555, count: 10 }], [], 99, 'falador'))
            .toBeNull();
        expect(planCombatReturnTeleportRunes([], [{ id: 563, count: 10 }, { id: 556, count: 30 }, { id: 555, count: 10 }], [], 36, 'falador'))
            .toBeNull();
        expect(vialsNeededForTargetXp(98, { 263: 5, 2481: 2, [BLUE_DRAGON_SCALE_ID]: 7, [PESTLE_AND_MORTAR]: 1 }, 10_000)).toBe(3);
    });

    test('chooseTeleportSpellForLeg allows Staff of earth for Watchtower teleport', () => {
        expect(chooseTeleportSpellForLeg({ to: { x: 2612, z: 3093, level: 0 }, magic: 66, stock: { 1385: 1, 563: 2 }, itwatchtower: 14 })).toBe('watchtower');
    });

    test('skips unicorn horns and limpwurt roots at high Herblore when faster Yanille/Falador methods apply', () => {
        const base = {
            level: 98,
            xp: 986_265,
            targetXp: 1_002_648,
            magic: 99,
            agility: 60,
            thieving: 99,
            hasLockpick: true,
            useWizardsVials: true,
            reserveHighHerbsFor34: false,
            stock: { 259: 3, [VIAL_WATER_ID]: 3, [PESTLE_AND_MORTAR]: 1, [LOCKPICK_ID]: 1 },
        };
        expect(planStrictHerbloreAction(base)).toEqual({ kind: 'gather_druids', site: 'yanille' });
        expect(planStrictHerbloreAction({ ...base, stock: { 263: 5, [VIAL_WATER_ID]: 5, [LOCKPICK_ID]: 1 } })).toEqual({ kind: 'gather_druids', site: 'yanille' });
    });

    test('shouldLeaveContestedSpawnPatch leaves contested ground spawns cleanly after full pass and stalled interval', () => {
        expect(shouldLeaveContestedSpawnPatch({ collected: 2, ticksSincePickup: 50, spawnsVisited: 3, spawnCount: 4 })).toBe(false);
        expect(shouldLeaveContestedSpawnPatch({ collected: 2, ticksSincePickup: 44, spawnsVisited: 4, spawnCount: 4 })).toBe(false);
        expect(shouldLeaveContestedSpawnPatch({ collected: 2, ticksSincePickup: 45, spawnsVisited: 4, spawnCount: 4 })).toBe(true);
        expect(shouldLeaveContestedSpawnPatch({ collected: 0, ticksSincePickup: 80, spawnsVisited: 4, spawnCount: 4 })).toBe(false);
        expect(shouldLeaveContestedSpawnPatch({ collected: 0, ticksSincePickup: 90, spawnsVisited: 4, spawnCount: 4 })).toBe(true);
        // Red spiders' eggs have default 100-tick respawn (potions_additives.obj): stay through one full respawn cycle.
        expect(shouldLeaveContestedSpawnPatch({ collected: 6, ticksSincePickup: 100, spawnsVisited: 6, spawnCount: 6, respawnTicks: 100 })).toBe(false);
        expect(shouldLeaveContestedSpawnPatch({ collected: 6, ticksSincePickup: 115, spawnsVisited: 6, spawnCount: 6, respawnTicks: 100 })).toBe(true);
    });

    test('identifyPackHerbs5PerTick identifies in-pack dirty herbs in 5-per-tick batches without opening the bank', async () => {
        let inv = Array.from({ length: 7 }, (_, slot) => ({ id: 207, count: 1, slot }));
        let tick = 0;
        const sent: number[] = [];
        const listeners: Array<() => void> = [];
        const session = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.push(cb); return () => {}; },
            sdk: {
                getInventory: () => inv,
                getSkillXp: () => 700_000,
                getState: () => ({ bank: { isOpen: false, items: [] } }),
                onStateUpdate: (cb: () => void) => { listeners.push(cb); return () => {}; },
            },
            direct: async (cmd: { type: string; slot?: number }) => {
                if (cmd.type === 'useInventoryItem' && cmd.slot !== undefined) {
                    sent.push(cmd.slot);
                    inv = inv.filter(i => i.slot !== cmd.slot);
                }
            },
            bot: { closeBank: async () => {} },
        } as any;
        const pump = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 2);
        try {
            const cleaned = await identifyPackHerbs5PerTick(session, new Set([207]), 998_458, () => false);
            expect(cleaned).toBe(7);
            expect(sent).toEqual([0, 1, 2, 3, 4, 5, 6]);
        } finally {
            clearInterval(pump);
        }
    });
});

describe('herblore-druids review regressions', () => {
    test('herbloreDruidsCliArgs keeps an explicit TARGET_LEVEL from args or env', () => {
        expect(parseHerbloreDruidsOptions(herbloreDruidsCliArgs(99, ['TARGET_LEVEL=56'], {}), {}).targetLevel).toBe(56);
        expect(parseHerbloreDruidsOptions(herbloreDruidsCliArgs(99, [], { TARGET_LEVEL: '56' }), { TARGET_LEVEL: '56' }).targetLevel).toBe(56);
        expect(parseHerbloreDruidsOptions(herbloreDruidsCliArgs(99, ['60'], { TARGET_LEVEL: '56' }), { TARGET_LEVEL: '56' }).targetLevel).toBe(60);
        expect(parseHerbloreDruidsOptions(herbloreDruidsCliArgs(34, ['CAP=5000'], {}), {}).targetLevel).toBe(34);
    });

    test('planEmptyVialWithdraw counts carried empty vials toward the turnaround', () => {
        expect(planEmptyVialWithdraw(1, 27)).toBe(28);
        expect(planEmptyVialWithdraw(0, 27)).toBe(27);
        expect(planEmptyVialWithdraw(40, 0)).toBe(28);
        expect(planEmptyVialWithdraw(0, 0)).toBe(0);
    });

    test('secondaryGatherProducedNothing accepts a capped partial gather-only collection', () => {
        expect(secondaryGatherProducedNothing({ ok: false, kills: 0, itemsLooted: 9 })).toBe(false);
        expect(secondaryGatherProducedNothing({ ok: false, kills: 0, itemsLooted: 0 })).toBe(true);
        expect(secondaryGatherProducedNothing({ ok: false, kills: 3, itemsLooted: 0 })).toBe(false);
        expect(secondaryGatherProducedNothing({ ok: true, kills: 0, itemsLooted: 27 })).toBe(false);
    });

    test('Yanille druid trip takes banked food at low Hitpoints and eats it before leaving', () => {
        const bank = [{ id: 1523, count: 1 }, { id: 379, count: 10 }];
        expect(yanilleTripFoodWithdraw(15, 0, bank)).toEqual({ row: bank[1], amount: 2 });
        expect(yanilleTripFoodWithdraw(15, 1, bank)).toEqual({ row: bank[1], amount: 1 });
        expect(yanilleTripFoodWithdraw(15, 2, bank)).toBeUndefined();
        expect(yanilleTripFoodWithdraw(60, 0, bank)).toBeUndefined();
        expect(yanilleTripFoodWithdraw(15, 0, [{ id: 1523, count: 1 }])).toBeUndefined();
        expect(druidLowHpStep(15, [{ id: 1523, slot: 0 }, { id: 379, slot: 4 }])).toEqual({ eatSlot: 4 });
        expect(druidLowHpStep(15, [{ id: 1523, slot: 0 }])).toBe('leave');
        expect(druidLowHpStep(30, [{ id: 379, slot: 4 }])).toBe('fight');
    });
});

describe('druid trip prayer restore', () => {
    const bank = [{ id: 2434, count: 5 }, { id: 141, count: 1 }, { id: 3024, count: 3 }];
    test('takes the fewest-dose prayer potion when points are under half the Prayer level', () => {
        expect(druidTripPrayerWithdraw(0, 99, bank)).toEqual({ row: bank[1], amount: 1 });
        expect(druidTripPrayerWithdraw(49, 99, bank)).toEqual({ row: bank[1], amount: 1 });
        expect(druidTripPrayerWithdraw(50, 99, bank)).toBeUndefined();
        expect(druidTripPrayerWithdraw(0, 99, [{ id: 3024, count: 1 }])).toEqual({ row: { id: 3024, count: 1 }, amount: 1 });
        expect(druidTripPrayerWithdraw(0, 99, [{ id: 2434, count: 0 }])).toBeUndefined();
        expect(druidTripPrayerWithdraw(0, 0, bank)).toBeUndefined();
    });
    test('drinks a dose only while the whole dose fits under the Prayer level', () => {
        expect(druidDrinkPrayerDose(2434, 0, 99)).toBe(true);
        expect(druidDrinkPrayerDose(2434, 68, 99)).toBe(true); // 68 + 31 = 99
        expect(druidDrinkPrayerDose(2434, 69, 99)).toBe(false);
        expect(druidDrinkPrayerDose(3024, 67, 99)).toBe(true); // 67 + 32 = 99
        expect(druidDrinkPrayerDose(3024, 68, 99)).toBe(false);
    });
});

// Live HaggisIron plan-69-herb-druids t1654-1723: with no free druid the loop walked to 2562,3356 every 2 ticks. The
// ladder fills that tile, so no walk moved the player, and the stand watch ended the session.
test('the Ardougne druid room wait sends no walk inside the room and never targets the ladder tile', async () => {
    const { ARDY_DRUID_STAND, LADDER_DOWN, ardyDruidRoomWalk } = await import('../src/gather/thieving');
    for (const [x, z] of [[2562, 3357], [2563, 3355], [2561, 3356], [2564, 3356], [2560, 3359]]) {
        expect(ardyDruidRoomWalk({ worldX: x, worldZ: z, level: 0 })).toBeNull();
    }
    expect(ardyDruidRoomWalk({ worldX: 2566, worldZ: 3356, level: 0 })).toEqual(ARDY_DRUID_STAND);
    expect(ardyDruidRoomWalk({ worldX: 2562, worldZ: 3356, level: 1 })).toEqual(ARDY_DRUID_STAND);
    expect(ardyDruidRoomWalk(null)).toEqual(ARDY_DRUID_STAND);
    expect(ARDY_DRUID_STAND).not.toEqual({ x: LADDER_DOWN.x, z: LADDER_DOWN.z });
});

test('identifyPackHerbs5PerTick walks toward the bank while identifying Sanfew herbs in 5-packet ticks', async () => {
    let inv = Array.from({ length: 7 }, (_, slot) => ({ id: 207, count: 1, slot }));
    let tick = 0;
    const ops: string[] = [];
    const listeners: Array<() => void> = [];
    const session = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.push(cb); return () => {}; },
        directBurst: true,
        sdk: {
            getInventory: () => inv,
            getSkillXp: () => 700_000,
            getState: () => ({
                player: { worldX: 2965, worldZ: 3378, level: 0 },
                bank: { isOpen: false, items: [] },
            }),
            onStateUpdate: (cb: () => void) => { listeners.push(cb); return () => {}; },
        },
        direct: async (cmd: { type: string; slot?: number; x?: number; z?: number }) => {
            ops.push(cmd.type === 'walkTo' ? `walk:${cmd.x},${cmd.z}` : `use:${cmd.slot}`);
            if (cmd.type === 'useInventoryItem' && cmd.slot !== undefined) {
                inv = inv.filter(i => i.slot !== cmd.slot);
            }
        },
        bot: { closeBank: async () => {} },
    } as any;
    const pump = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 2);
    try {
        const cleaned = await identifyPackHerbs5PerTick(session, new Set([207]), 998_458, () => false, { x: 2946, z: 3368, level: 0 });
        expect(cleaned).toBe(7);
        expect(ops[0]).toBe('walk:2946,3368');
        expect(ops.slice(1)).toEqual(['use:0', 'use:1', 'use:2', 'use:3', 'use:4', 'use:5', 'use:6']);
    } finally {
        clearInterval(pump);
    }
});

test('obliVialOrder buys the vials of water at Obli only when one trip beats the Wizards Guild', () => {
    const base = { shiloDone: true, stock: { 995: 5000 }, remaining: 230_000 };
    expect(obliVialOrder(base)).toMatchObject({ profile: 'obli', items: '^vial of water$', stockTarget: 50, maxItems: 50, bankPack: true });
    expect(obliVialOrder({ ...base, remaining: 60_000 })).toMatchObject({ stockTarget: 30, maxItems: 30 });
    expect(obliVialOrder({ ...base, stock: { 995: 5000, 227: 20 } })).toMatchObject({ maxItems: 30 });
    expect(obliVialOrder({ ...base, shiloDone: false })).toBeUndefined();
    expect(obliVialOrder({ ...base, stock: { 995: 699 } })).toBeUndefined();
    expect(obliVialOrder({ ...base, stock: { 995: 5000, 227: 40 } })).toBeUndefined();
    expect(obliVialOrder({ ...base, remaining: 44_999 })).toBeUndefined();
    expect(obliVialOrder({ ...base, sinceVisit: OBLI_REVISIT_TICKS - 1 })).toBeUndefined();
    expect(obliVialOrder({ ...base, sinceVisit: OBLI_REVISIT_TICKS })).toBeDefined();
});

describe('super strength for the Slayer row', () => {
    const KWUARM = 263, DIRTY = 213, DUST = 241, SUPER_STR_3 = 157;
    const base = { goal: 8, slayerXp: 0, level: 95, remXp: 200_000, hunts: 2 };
    const strict = (stock: Record<number, number>) => planStrictHerbloreAction({
        level: 95, xp: 800_000, targetXp: 998_458, stock, magic: 99, agility: 99, thieving: 99, hasLockpick: true, useWizardsVials: true,
    });

    test('splits the kwuarm: the goal waits for roots and the rest makes weapon poison', () => {
        const stock = { [KWUARM]: 12, [DUST]: 12, [VIAL_WATER_ID]: 28 };
        const plan = planSlayerStrength({ ...base, stock });
        expect(plan).toEqual({ hold: 8, brew: 0, vials: 0, roots: 8 });
        const left = stockWithoutHeldKwuarm(stock, plan.hold);
        expect(left[KWUARM]).toBe(4);
        expect(strict(left)).toMatchObject({ kind: 'brew', recipe: { key: 'weapon_poison' } });
        expect(strict(stockWithoutHeldKwuarm({ ...stock, [KWUARM]: 8 }, 8)).kind).not.toBe('brew');
    });

    test('grimy kwuarm counts and stays in the stock for the identify step', () => {
        const stock = { [DIRTY]: 5, [KWUARM]: 1 };
        const plan = planSlayerStrength({ ...base, stock });
        expect(plan.hold).toBe(6);
        expect(stockWithoutHeldKwuarm(stock, plan.hold)).toMatchObject({ [DIRTY]: 5, [KWUARM]: 0 });
    });

    test('a restart counts owned potions, roots and kwuarm', () => {
        expect(planSlayerStrength({ ...base, stock: { [SUPER_STR_3]: 3, [LIMPWURT_ROOT_ID]: 5, [KWUARM]: 6, [VIAL_WATER_ID]: 28 } }))
            .toEqual({ hold: 5, brew: 5, vials: 0, roots: 0 });
        // Six 4-dose potions hold the 24 doses of eight 3-dose potions.
        expect(planSlayerStrength({ ...base, stock: { 2440: 6, [KWUARM]: 6 } })).toEqual({ hold: 0, brew: 0, vials: 0, roots: 0 });
        expect(planSlayerStrength({ ...base, stock: { [LIMPWURT_ROOT_ID]: 8, [KWUARM]: 8, [VIAL_WATER_ID]: 3 } })).toMatchObject({ brew: 3, vials: 5, roots: 0 });
    });

    test('a crowded camp or a late stage releases the kwuarm that has no root', () => {
        expect([null, 0, 2, 3, 9].map(rootCampOpen)).toEqual([true, true, true, false, false]);
        const stock = { [LIMPWURT_ROOT_ID]: 2, [KWUARM]: 9 };
        expect(planSlayerStrength({ ...base, hunts: 0, stock })).toMatchObject({ hold: 2, roots: 0 });
        expect(planSlayerStrength({ ...base, remXp: 39_000, stock })).toMatchObject({ hold: 2, roots: 0 });
    });

    test('hunts only for the kwuarm that the rest of the stage can give', () => {
        expect(planSlayerStrength({ ...base, remXp: 100_000, stock: { [KWUARM]: 1 } }).roots).toBe(5);
        expect(planSlayerStrength({ ...base, remXp: 50_000, stock: {} }).roots).toBe(0);
    });

    test('does nothing at Slayer 99, with no goal or below Herblore 55', () => {
        const stock = { [KWUARM]: 9, [LIMPWURT_ROOT_ID]: 9, [VIAL_WATER_ID]: 9 }, none = { hold: 0, brew: 0, vials: 0, roots: 0 };
        expect(planSlayerStrength({ ...base, slayerXp: 998_458, stock })).toEqual(none);
        expect(planSlayerStrength({ ...base, goal: 0, stock })).toEqual(none);
        expect(planSlayerStrength({ ...base, level: 54, stock })).toEqual(none);
    });

    test('SLAYER_STRENGTH sets the goal and refuses a bad count', () => {
        expect(parseHerbloreDruidsOptions(['99', 'SLAYER_STRENGTH=8'], {}).slayerStrength).toBe(8);
        expect(parseHerbloreDruidsOptions(['99'], {}).slayerStrength).toBeUndefined();
        expect(() => parseHerbloreDruidsOptions(['99', 'SLAYER_STRENGTH=x'], {})).toThrow('SLAYER_STRENGTH');
    });

    test('the vial decant leaves super strength alone', () => {
        expect(druidDecantLoad({ [SUPER_STR_3]: 8 }, 7)).toEqual([]);
    });
});

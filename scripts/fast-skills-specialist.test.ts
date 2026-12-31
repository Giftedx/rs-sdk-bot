// Unit tests for all 6 fast-skill specialist supply bills, routes, and supplier kits.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateSupplies, type SupplyRequirement } from '../packages/core/src/launch-evidence';
import { TRADE_CONFIRM_ACCEPT } from '../packages/workers/src/shared/specialist-common';
import { xpForLevel } from '../packages/planner/src/curve';
import { observedSupplies } from '../packages/practice/src/specialist-rehearsal';
import { resolveSkillerStep } from './aio-skiller';
import { CRAFTING_SUPPLY_BILL } from './crafting-specialist';
import {
    assertCatalogItems,
    burstTradeInner,
    goalXp,
    ITEM_IDS,
    parseExternalSuppliers,
    parseSpecialistArgs,
    pickEligibleExternalSupplier,
    type SupplyEntry,
} from './fast-skills-lib';
import {
    HERBLORE_CARRIED_PAIRS,
    HERBLORE_KIT_BATCH,
    HERBLORE_POTIONS,
    HERBLORE_SUPPLY_BILL,
    HERBLORE_TRIPS,
    pairsUpTo,
    planBankActs,
} from './herblore-specialist';
import { arenaJunk, bestRing, magicDrink, MAGIC_SUPPLY_BILL, ringRound } from './magic-specialist';
import { SPECIALIST_FAST_SKILLS_CASES, SPECIALIST_FAST_SKILLS_EXTERNAL_CASES } from './measure/specialist-fast-skills-cases';
import { buryAllBones, PRAYER_BONES_NEEDED, PRAYER_SUPPLY_BILL } from './prayer-specialist';
import { RUNECRAFT_SUPPLY_BILL } from './runecraft-specialist';
import { SMITHING_RUNNER_QUEUE, SMITHING_SUPPLY_BILL } from './smithing-specialist';
import {
    countById,
    CRAFTING_SPECIALIST_KIT,
    hasAtLeastKit,
    hasExactKit,
    HERBLORE_SPECIALIST_KIT,
    kitSlotTotal,
    LUMBRIDGE_HANDOFF,
    MAGIC_SPECIALIST_KIT,
    parseKitArg,
    parseSupplierCliArgs,
    parseSupplierRole,
    PRAYER_SPECIALIST_KIT,
    resolveBaseId,
    resolveSupplierKit,
    resolveSupplierKitPlan,
    RUNECRAFT_SPECIALIST_KIT,
    SMITHING_SPECIALIST_KIT,
} from '../packages/workers/src/logistics';

const ROOT = resolve(import.meta.dir, '..');
const ITEMS: { id: number; name: string; tradeable?: boolean }[] = JSON.parse(
    readFileSync(join(ROOT, 'knowledge', 'items.json'), 'utf8'),
);

function toRequirements(bill: readonly SupplyEntry[]): SupplyRequirement[] {
    return [...bill]
        .sort((a, b) => a.itemId - b.itemId)
        .map(b => ({ item: b.item, count: b.count, itemId: b.itemId }));
}

function buildTradeLedgerJsonl(supplier: string, specialist: string, bill: readonly SupplyEntry[]): string {
    return bill
        .map((entry, i) =>
            JSON.stringify({
                from: supplier,
                to: specialist,
                tick: 10 + i,
                fromItems: [{ id: entry.itemId, count: entry.count }],
                toItems: [],
            }),
        )
        .join('\n');
}

test('all 6 fast-skill specialist supply bills use tradeable cataloged base IDs compatible with observedSupplies', () => {
    const bills: readonly (readonly SupplyEntry[])[] = [
        PRAYER_SUPPLY_BILL,
        SMITHING_SUPPLY_BILL,
        RUNECRAFT_SUPPLY_BILL,
        CRAFTING_SUPPLY_BILL,
        HERBLORE_SUPPLY_BILL,
        MAGIC_SUPPLY_BILL,
    ];
    const now = 1_000_000;
    const context = 'a'.repeat(64);
    for (const bill of bills) {
        expect(() => assertCatalogItems(bill)).not.toThrow();
        const ledger = buildTradeLedgerJsonl('Moneyshot', 'SpecBot', bill);
        const observed = observedSupplies(ledger + '\n', 'SpecBot', ITEMS);
        const expected = toRequirements(bill);
        expect(observed).toEqual(expected);
        const refs = new Map<string, any>([
            ['bank', { name: 'Moneyshot', server: 'rs-sdk-demo.fly.dev', bankAt: now - 1000, bank: bill.map(b => ({ id: b.itemId, count: b.count })) }],
            [
                'delivery',
                {
                    ok: true,
                    observed: true,
                    server: 'rs-sdk-demo.fly.dev',
                    from: 'Helper',
                    to: 'Moneyshot',
                    at: now - 2000,
                    before: [],
                    after: bill.map(b => ({ id: b.itemId, count: b.count })),
                    items: bill.map(b => ({ id: b.itemId, count: b.count })),
                },
            ],
        ]);
        const manifest = {
            version: 2,
            context,
            at: now - 1000,
            allocations: observed.map(req => ({
                item: req.item,
                itemId: req.itemId,
                count: req.count,
                holder: 'Moneyshot',
                recipient: 'SpecBot',
                bank: { path: 'bank' },
                delivery: { path: 'delivery' },
            })),
        };
        expect(() => validateSupplies(manifest, context, observed, ITEMS, ['Helper', 'Moneyshot'], now, ref => refs.get(ref.path), 'SpecBot')).not.toThrow();
    }
});

test('supply bill quantities cover 1-to-99 XP and Smithing runner queue totals match bill', () => {
    expect(PRAYER_BONES_NEEDED * 1800).toBeGreaterThanOrEqual(goalXp());
    expect(xpForLevel(99)).toBe(goalXp());

    const barTotals = new Map<number, number>([[ITEM_IDS.bronze_bar, 9], [ITEM_IDS.iron_bar, 17]]);
    for (const delivery of SMITHING_RUNNER_QUEUE) {
        barTotals.set(delivery.barId, (barTotals.get(delivery.barId) ?? 0) + delivery.count);
    }
    const smithingById = new Map(SMITHING_SUPPLY_BILL.map(b => [b.itemId, b.count]));
    expect(smithingById.get(ITEM_IDS.bronze_bar)).toBe(barTotals.get(ITEM_IDS.bronze_bar));
    expect(smithingById.get(ITEM_IDS.iron_bar)).toBe(barTotals.get(ITEM_IDS.iron_bar));
    expect(smithingById.get(ITEM_IDS.steel_bar)).toBe(barTotals.get(ITEM_IDS.steel_bar));
    expect(smithingById.get(ITEM_IDS.mithril_bar)).toBe(barTotals.get(ITEM_IDS.mithril_bar));
    expect(smithingById.get(ITEM_IDS.adamantite_bar)).toBe(barTotals.get(ITEM_IDS.adamantite_bar));

    const rcEss = RUNECRAFT_SUPPLY_BILL.find(b => b.itemId === ITEM_IDS.blankrune);
    expect(rcEss?.count).toBe(25 + 22 * 26 + 177 * 27);

    // The trips mix all pairs up to level 99, and each potion has its level when the player mixes it.
    const loaded = HERBLORE_TRIPS.reduce((n, t) => n + t.load, HERBLORE_CARRIED_PAIRS);
    expect(HERBLORE_TRIPS.reduce((n, t) => n + t.brew, HERBLORE_CARRIED_PAIRS)).toBe(loaded);
    let herbXp = 6250;
    pairsUpTo(loaded).forEach((n, k) => {
        const potion = HERBLORE_POTIONS[k]!;
        expect(herbXp).toBeGreaterThanOrEqual(xpForLevel(potion.level));
        expect(n).toBeLessThanOrEqual(potion.count);
        herbXp += n * potion.xp;
    });
    expect(herbXp).toBeGreaterThanOrEqual(goalXp());
    let held = 0;
    for (const trip of HERBLORE_TRIPS) {
        held += trip.load;
        expect(held).toBeLessThanOrEqual(14);
        held -= trip.brew;
        expect(held).toBeGreaterThanOrEqual(0);
    }
});

test('parseSpecialistArgs and parseExternalSuppliers handle positional settings and external supplier env', () => {
    const parsed = parseSpecialistArgs(
        ['PrayBot', 'CAP=1350', 'TARGET=99', 'HELPERS=b,c'],
        {},
        { cap: 2000, defaultHelpers: 8 },
    );
    expect(parsed.account).toBe('PrayBot');
    expect(parsed.cap).toBe(1350);
    expect(parsed.target).toBe(99);
    expect(parsed.helpers).toEqual(['b', 'c']);

    expect(parseExternalSuppliers({ PRACTICE_SUPPLIER: 'SupplierA, SupplierB' })).toEqual(['SupplierA', 'SupplierB']);
    expect(parseExternalSuppliers({ SUPPLIER: 'Moneyshot' })).toEqual(['Moneyshot']);
    expect(parseExternalSuppliers({})).toEqual([]);
});

test('specialist-supplier kits, parseKitArg, and resolveBaseId cert mapping work for all 6 fast-skill specialists', () => {
    expect(parseKitArg([])).toBe('attack');
    expect(parseKitArg(['--kit=prayer'])).toBe('prayer');
    expect(parseKitArg(['--kit=smithing'])).toBe('smithing');
    expect(parseKitArg(['--kit=runecraft'])).toBe('runecraft');
    expect(parseKitArg(['--kit=crafting'])).toBe('crafting');
    expect(parseKitArg(['--kit=herblore'])).toBe('herblore');
    expect(parseKitArg(['--kit=magic'])).toBe('magic');
    expect(() => parseKitArg(['--kit=unknown'])).toThrow('unknown --kit');

    expect(resolveSupplierKit('prayer')).toBe(PRAYER_SPECIALIST_KIT);
    expect(resolveSupplierKit('smithing')).toBe(SMITHING_SPECIALIST_KIT);
    expect(resolveSupplierKit('runecraft')).toBe(RUNECRAFT_SPECIALIST_KIT);
    expect(resolveSupplierKit('crafting')).toBe(CRAFTING_SPECIALIST_KIT);
    expect(resolveSupplierKit('herblore')).toBe(HERBLORE_SPECIALIST_KIT);
    expect(resolveSupplierKit('magic')).toBe(MAGIC_SPECIALIST_KIT);
    expect(kitSlotTotal(PRAYER_SPECIALIST_KIT)).toBe(PRAYER_BONES_NEEDED);

    const herbPlan = resolveSupplierKitPlan('herblore');
    expect(herbPlan.legs).toHaveLength(1);
    expect(herbPlan.legs[0]!.handoff).toEqual(LUMBRIDGE_HANDOFF);
    expect(herbPlan.legs[0]!.kit.map(k => ({ id: k.id, count: k.count }))).toEqual(HERBLORE_KIT_BATCH.give.map(g => ({ id: g.id, count: g.count })));

    // Base IDs remain unchanged; cert_<name> IDs from obj.pack map back to base IDs.
    expect(resolveBaseId(ITEM_IDS.dragon_bones)).toBe(ITEM_IDS.dragon_bones);
    expect(resolveBaseId(ITEM_IDS.dragon_bones + 1)).toBe(ITEM_IDS.dragon_bones);
    expect(resolveBaseId(ITEM_IDS.iron_bar + 1)).toBe(ITEM_IDS.iron_bar);
    expect(resolveBaseId(ITEM_IDS.blankrune + 1)).toBe(ITEM_IDS.blankrune);
    expect(resolveBaseId(ITEM_IDS.torstolvial + 1)).toBe(ITEM_IDS.torstolvial);

    const notedPrayerInv = [{ id: ITEM_IDS.dragon_bones + 1, count: PRAYER_BONES_NEEDED }];
    expect(countById(notedPrayerInv, ITEM_IDS.dragon_bones)).toBe(PRAYER_BONES_NEEDED);
    expect(hasExactKit(notedPrayerInv, PRAYER_SPECIALIST_KIT)).toBe(true);
    expect(hasAtLeastKit(notedPrayerInv, PRAYER_SPECIALIST_KIT)).toBe(true);
});

test('bench cases and aio-skiller routes cover all 6 fast-skill specialists', () => {
    expect(SPECIALIST_FAST_SKILLS_CASES.map(c => c.key)).toEqual([
        'skiller:prayer:specialist',
        'skiller:smithing:specialist',
        'skiller:runecraft:specialist',
        'skiller:crafting:specialist',
        'skiller:herblore:specialist',
        'skiller:magic:specialist',
    ]);

    expect(resolveSkillerStep('prayer', 'specialist', ['CAP=1350']).script).toBe('scripts/prayer-specialist.ts');
    expect(resolveSkillerStep('smithing', 'specialist', ['CAP=1350']).script).toBe('scripts/smithing-specialist.ts');
    expect(resolveSkillerStep('runecraft', 'specialist', ['CAP=2300']).script).toBe('scripts/runecraft-specialist.ts');
    expect(resolveSkillerStep('crafting', 'specialist', ['CAP=250']).script).toBe('scripts/crafting-specialist.ts');
    expect(resolveSkillerStep('herblore', 'specialist', ['CAP=600']).script).toBe('scripts/herblore-specialist.ts');
    expect(resolveSkillerStep('magic', 'specialist', ['CAP=1300']).script).toBe('scripts/magic-specialist.ts');
});

test('multi-supplier runecraft role parsing, cooldown partner selection, and external bench case', () => {
    expect(parseSupplierRole([])).toBe('auto');
    expect(parseSupplierRole(['--role=starter'])).toBe('starter');
    expect(parseSupplierRole(['--role=runner'])).toBe('runner');
    expect(parseSupplierRole([], { SUPPLIER_ROLE: 'runner' })).toBe('runner');
    expect(() => parseSupplierRole(['--role=invalid'])).toThrow('unknown --role=invalid');

    const nearby = [
        { name: 'Starter', distance: 1, x: 2523, z: 4833, worldX: 2523, worldZ: 4833, index: 1 },
        { name: 'Runner1', distance: 1, x: 2523, z: 4833, worldX: 2523, worldZ: 4833, index: 2 },
        { name: 'Runner2', distance: 2, x: 2523, z: 4834, worldX: 2523, worldZ: 4834, index: 3 },
        { name: 'FarRunner', distance: 6, x: 2528, z: 4833, worldX: 2528, worldZ: 4833, index: 4 },
    ];
    const cooldowns = new Map<string, number>([['starter', 50]]);
    const picked = pickEligibleExternalSupplier(
        nearby,
        ['Starter', 'Runner1', 'Runner2', 'FarRunner'],
        cooldowns,
        10,
        {
            maxDistance: 4,
            canStand: p => Math.max(Math.abs((p.worldX ?? p.x) - 2523), Math.abs((p.worldZ ?? p.z) - 4833)) <= 3,
        },
    );
    expect(picked?.name).toBe('Runner1');

    cooldowns.set('runner1', 55);
    const nextPicked = pickEligibleExternalSupplier(
        nearby,
        ['Starter', 'Runner1', 'Runner2', 'FarRunner'],
        cooldowns,
        10,
        { maxDistance: 4 },
    );
    expect(nextPicked?.name).toBe('Runner2');

    // LRU tie-break picks least-recently-traded runner even when distance and index favor an earlier runner.
    const lruPicked = pickEligibleExternalSupplier(
        nearby,
        ['Starter', 'Runner1', 'Runner2', 'FarRunner'],
        new Map(),
        100,
        {
            maxDistance: 4,
            lastTradedTick: new Map([['starter', 80], ['runner1', 90]]),
        },
    );
    expect(lruPicked?.name).toBe('Runner2');

    expect(SPECIALIST_FAST_SKILLS_EXTERNAL_CASES.map(c => c.key)).toEqual([
        'extra:specialist-runecraft',
        'skiller:magic:specialist-arena',
    ]);
    const rcExt = SPECIALIST_FAST_SKILLS_EXTERNAL_CASES[0]!;
    expect(rcExt.companions).toHaveLength(23);
    expect(rcExt.scriptArgs[0]!.split(',')).toHaveLength(23);
    expect(rcExt.scriptArgs).toContain('SUPPLIER_KIT=runecraft');

    expect(parseSupplierCliArgs(['Holder', 'CastMyLoad', '--kit=magic', '--batch=3', '3000'])).toMatchObject({
        kitArg: 'magic',
        batchIndex: 3,
        cap: 3000,
    });
    expect(parseSupplierCliArgs(['Holder', 'SteelRod', '--kit=smithing', '--role=runner', '--runner=1/3', '2000'])).toMatchObject({
        kitArg: 'smithing',
        runnerIndex: 1,
        runnerCount: 3,
        cap: 2000,
    });
    expect(() => parseSupplierCliArgs(['Holder', 'SteelRod', '--runner=3/3'])).toThrow(/out of bounds/);
    expect(() => parseSupplierCliArgs(['Holder', 'CastMyLoad', '--batch=abc'])).toThrow(/invalid --batch/);
});

test('burstTradeInner gates main-screen onConfirmSend on closed helper trade or confirmOverlapOnHelper + helperConfirmInMain', async () => {
    let tick = 10;
    const specActs: any[] = [];
    const helperActs: any[] = [];
    let confirmCalls = 0;
    let done = false;
    const mkSession = (name: string, invFn: () => any[], tradeFn: () => any, acts: any[]): any => {
        const onTick = (cb: () => void) => {
            const id = setTimeout(() => { tick++; cb(); }, 1);
            return () => clearTimeout(id);
        };
        return {
            name,
            tick: () => tick,
            onTick,
            sdk: {
                getInventory: invFn,
                getTradeState: tradeFn,
                getNearbyPlayers: () => [{ name: name === 'Spec' ? 'Helper' : 'Spec', index: 1, distance: 1, x: 3000, z: 3001 }],
                getState: () => ({
                    inGame: true,
                    dialog: { isOpen: false },
                    modalOpen: false,
                    player: { worldX: 3000, worldZ: 3000, level: 0 },
                    nearbyPlayers: [{ name: name === 'Spec' ? 'Helper' : 'Spec', index: 1, distance: 1, x: 3000, z: 3001 }],
                    trade: tradeFn(),
                    gameMessages: done ? [{ text: 'Accepted trade.', tick, observationId: 1 }] : [],
                }),
                onTick,
            },
            direct: async (a: any) => {
                acts.push(a);
                if (a.componentId === TRADE_CONFIRM_ACCEPT) done = true;
                return { success: true };
            },
        };
    };
    // Case 1: ht.screen === 'main' with ht.myAccepted=true (not yet confirmed) without confirmOverlapOnHelper does NOT fire onConfirmSend early.
    const specNoOverlap = mkSession('Spec', () => [], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: false, myOffer: [] }), specActs);
    const helperNoOverlap = mkSession('Helper', () => [{ id: 1436, slot: 0, count: 1, optionsWithIndex: [{ text: 'Offer-All', opIndex: 4 }] }], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: true, myOffer: [] }), helperActs);
    await burstTradeInner(specNoOverlap, helperNoOverlap, {
        giveIds: [1436],
        deadlineTick: 30,
        onConfirmSend: async () => { confirmCalls++; },
    });
    expect(confirmCalls).toBe(0);

    // Case 2: confirmOverlapOnHelper + helperConfirmInMain (ht.myAccepted=true) fires onConfirmSend in main screen when sMainActs.length < 5.
    tick = 10;
    done = false;
    confirmCalls = 0;
    const specOverlap = mkSession('Spec', () => [], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: false, myOffer: [] }), []);
    const helperOverlap = mkSession('Helper', () => [{ id: 1436, slot: 0, count: 1, optionsWithIndex: [{ text: 'Offer-All', opIndex: 4 }] }], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: true, myOffer: [] }), []);
    await burstTradeInner(specOverlap, helperOverlap, {
        giveIds: [1436],
        deadlineTick: 30,
        confirmOverlapOnHelper: true,
        onConfirmSend: async () => { confirmCalls++; },
    });
    expect(confirmCalls).toBe(1);

    // Case 3: Without confirmOverlapOnHelper and before helper accepts on main, main-screen confirm does NOT fire onConfirmSend.
    tick = 10;
    done = false;
    confirmCalls = 0;
    let helperAccepted = false;
    const spec2 = mkSession('Spec', () => [], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: false, myOffer: [] }), []);
    const helper2 = {
        ...mkSession('Helper', () => [{ id: 1436, slot: 0, count: 1, optionsWithIndex: [{ text: 'Offer-All', opIndex: 4 }] }], () => (done ? { isOpen: false } : { isOpen: true, screen: 'main', myAccepted: helperAccepted, myOffer: [] }), []),
        direct: async (a: any) => {
            if (a.componentId === TRADE_CONFIRM_ACCEPT) helperAccepted = true;
            return { success: true };
        },
    };
    await burstTradeInner(spec2, helper2, {
        giveIds: [1436],
        deadlineTick: 30,
        onConfirmSend: async () => { confirmCalls++; },
    });
    expect(confirmCalls).toBe(0);
});

test('the Prayer route buries one bone in each 2 ticks, whether the pack shows a bury 1 or 2 ticks after the click', async () => {
 for (const seenAfter of [1, 2]) {
  let tick = 0, freeAt = 0;
  const clicks: number[] = [], shown: number[] = [], listeners = new Set<() => void>();
  const held = () => 5 - shown.filter(at => at <= tick).length;
  const inventory = () => Array.from({ length: held() }, (_, i) => ({ id: 536, name: 'Dragon bones', count: 1, slot: 27 - i }));
  const s = {
   tick: () => tick,
   onTick(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
   sdk: { getState: () => ({ tick, player: {}, inventory: inventory() }), getInventory: inventory, getSkill: () => ({ level: 50, baseLevel: 50 }), getSkillXp: () => 0 },
   direct: async () => { clicks.push(tick); if (tick >= freeAt) { freeAt = tick + 2; shown.push(tick + seenAfter); } return { success: true }; },
  };
  let done = false;
  const run = buryAllBones(s as any, 99, 100).then(() => { done = true; });
  for (let i = 0; i < 40 && !done; i++) {
   for (let k = 0; k < 20; k++) await Promise.resolve();
   if (!done) { tick++; for (const l of [...listeners]) l(); }
  }
  await run;
  expect(clicks).toEqual([0, 2, 4, 6, 8]);
 }
});

test('a Magic bank round takes low rings first and keeps the diamond rings of the arena', () => {
 const bank = new Map<number, number>([[ITEM_IDS.sapphire_ring, 12], [ITEM_IDS.emerald_ring, 27], [ITEM_IDS.ruby_ring, 16], [ITEM_IDS.diamond_ring, 79]]);
 const rounds: number[] = [];
 for (let take = ringRound(bank, 24); take.length; take = ringRound(bank, 24)) {
  for (const t of take) bank.set(t.id, bank.get(t.id)! - t.count);
  rounds.push(take.reduce((n, t) => n + t.count, 0));
  expect(take.at(-1)!.all).toBe(rounds.length < 5);
 }
 expect(rounds).toEqual([24, 24, 24, 24, 22]);
 expect(bank.get(ITEM_IDS.diamond_ring)).toBe(16);
});

test('the arena enchants a diamond ring when no dragonstone ring is held, and a mind bomb adds 3 at Magic 72', () => {
 const diamond = { id: ITEM_IDS.diamond_ring, slot: 4 };
 expect(bestRing([diamond], 72)?.slot).toBe(4);
 expect(bestRing([diamond, { id: ITEM_IDS.dragonstone_ring, slot: 9 }], 72)?.slot).toBe(9);
 expect(bestRing([diamond], 56)).toBeUndefined();
 const bomb = { id: ITEM_IDS.wizards_mind_bomb };
 expect(magicDrink([bomb], 72)?.adds).toBe(3);
 expect(magicDrink([bomb, { id: ITEM_IDS.magic_potion_4 }], 72)?.adds).toBe(4);
 expect(magicDrink([], 72)).toBeUndefined();
});

test('the run drops finished rings and glasses before the cape, and keeps runes, rings to enchant and drinks', () => {
 const keep = [ITEM_IDS.bloodrune, ITEM_IDS.airrune, ITEM_IDS.diamond_ring, ITEM_IDS.wizards_mind_bomb];
 const ringOfLife = 2570, beerGlass = 1919;
 const inv = [...keep, ringOfLife, beerGlass].map((id, slot) => ({ id, slot }));
 expect(arenaJunk(inv)).toEqual([4, 5]);
});

test('planBankActs fills the pack for a Herblore trip within the packets of a tick', () => {
    const [energy, defence, ranging] = HERBLORE_POTIONS;
    const bank = [
        { id: energy!.unf, slot: 0, count: 30 },
        { id: energy!.sec, slot: 1, count: 30 },
        { id: defence!.unf, slot: 2, count: 12 },
        { id: defence!.sec, slot: 3, count: 12 },
        { id: ranging!.unf, slot: 4, count: 210 },
        { id: ranging!.sec, slot: 5, count: 210 },
    ];
    // One deposit, Withdraw X with its count, and Withdraw All: 4 packets, so the closing walk fits in the tick.
    const potions = Array.from({ length: 14 }, (_, slot) => ({ id: 169, slot, count: 1 }));
    expect(planBankActs(potions, bank, [0, 0, 14])).toEqual([
        { kind: 'deposit', slot: 0, packets: 1 },
        { kind: 'withdraw', id: ranging!.unf, slot: 4, amount: 14, packets: 2 },
        { kind: 'withdraw', id: ranging!.sec, slot: 5, amount: -1, packets: 1 },
    ]);
    // A pair from the last trip stays in the pack.
    const pair = [{ id: ranging!.unf, slot: 20, count: 1 }, { id: ranging!.sec, slot: 21, count: 1 }];
    expect(planBankActs([...potions, ...pair], bank, [0, 0, 11]).map(a => a.packets)).toEqual([1, 1, 1]);
    // The notes of the trip go to the bank first.
    const notes = [{ id: ranging!.unf + 1, slot: 0, count: 210 }, { id: energy!.unf + 1, slot: 1, count: 55 }];
    expect(planBankActs(notes, [], [12, 0, 0])).toEqual([
        { kind: 'deposit', slot: 1, packets: 1 },
        { kind: 'deposit', slot: 0, packets: 1 },
    ]);
});

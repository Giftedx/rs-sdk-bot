import { KNOCKOUT_THIEF_KIT } from '../thieving-knockout-specialist';
import { expect, test } from 'bun:test';
import { buildJogreRoute } from '../firemaking-jogre';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CRAFTING_EDGE_KITS, SPECIALIST_BOARDS, type CraftingStones } from '../../packages/core/src/specialist-boards';
import { SPECIALIST_SPECS_BY_ACCOUNT } from '../../packages/planner/src/specialists';
import { checkSpecialistSegment, resolveSegmentSuppliers } from '../../packages/practice/src/rehearse';
import { supplierKitFor } from '../specialist-companions';
import { craftingEdgeKitName, resolveSupplierKitPlan } from '../../packages/workers/src/logistics/specialist-supply';
import { CRAFTING_EDGE_SUPPLY_BILL } from '../crafting-specialist';
import { HERBLORE_SUPPLY_BILL } from '../herblore-specialist';
import { MAGIC_SUPPLY_BILL } from '../magic-specialist';
import { PRAYER_EDGEVILLE_KIT } from '../prayer-edgeville-plan';
import { RANGED_PVP_GLORY_KIT } from '../ranged-specialist';
import { MELEE_PVP_CORE_KIT } from '../combat-quest-specialists';
import { BODY_RUNNER_COUNT, RUNECRAFT_SUPPLY_BILL } from '../runecraft-specialist';
import {
    ATTACK_QUESTS_KIT,
    MINING_BEAT_KIT,
    WOODCUTTING_OAK_KIT,
    COOKING_SPECIALIST_LIVE_KIT,
    FISHING_SPECIALIST_KIT,
    FLETCHING_SPECIALIST_LIVE_KIT,
    MELEE_PVP_SCIM_KIT,
    MELEE_PVP_SCIM_WHIP_KIT,
    MELEE_PVP_WHIP_KIT,
    SLAYER_MELEE_KIT,
    MAXED_KIT,
    MAGIC_ARENA_SPECIALIST_KIT,
    MAGIC_BANK_SPECIALIST_KIT,
    SMITHING_SPECIALIST_KIT,
    RANGED_DUEL_KIT,
    MINING_SPECIALIST_LIVE_KIT,
    parseKitArg,
    resolveBaseId,
    THIEVING_SPECIALIST_LIVE_KIT,
    WOODCUTTING_SPECIALIST_LIVE_KIT,
} from '../../packages/workers/src/logistics';
import {
    aggregateKitBank,
    collectRehearsalSummary,
    expandKitToSave,
    parseCliArgs,
    READY_SPECIALIST_ACCOUNTS,
    resolveSpecialistSegment,
    resolveSpecialistTargetCap,
    runHostedRehearsal,
} from './rehearse-specialist-cli';
import { CAMP_TRADE_1, CAMP_TRADE_2, CAMP_TRADE_3, SPARE_BARS } from '../agility-camp-route';

function countSupplyMap(items: readonly { id: number; count: number }[]): Record<number, number> {
    const out: Record<number, number> = {};
    for (const item of items) {
        const base = resolveBaseId(item.id);
        out[base] = (out[base] ?? 0) + item.count;
    }
    return out;
}

test('all ready specialists construct valid --specialist segments matching board expectations and supply bills', () => {
    expect(READY_SPECIALIST_ACCOUNTS).toEqual([
        'StickyFinger',
        'TipMyShaft',
        'Saltysausage',
        'HaggisFlame',
        'Morningwood',
        'Lochnessrod',
        'Shaftshooter',
        'PouchStuffed',
        'CutMyJewels',
        'GrindMyHerb',
        'CastMyLoad',
        'BigBoner',
        'SteelRod',
        'Mineshafted',
        'Polevaulter',
        'HiltsDeep',
        'RockSolid',
        'BigSwinger',
        'FullBlooded',
        'HaggisMelee',
        'HaggisStr',
        'HaggisDef',
        'HaggisRange',
        'HaggisMagic',
        'HaggisAttack',
        'HaggisMage',
        'HaggisMining',
        'HaggisMiner',
        'HaggisFire',
        'HaggisCraft',
        'HaggisHerb',
        'HaggisSlayer',
        'HaggisSmith',
        'HaggisThief',
        'HaggisMaxed',
        'HaggisWood',
        'HaggisAgile',
        'HaggisTimber',
        'HaggisPick',
        'HaggisRunner',
        'HaggisGems',
        'HaggisSlays',
        'HaggisSwipe',
        'HaggisPinch',
        'HaggisFilch',
        'HaggisNick',
        'HaggisHeist',
        'HaggisSwag',
        'HaggisLoot',
        'HaggisCrook',
        'HaggisMaxxed',
        'HaggisPrayer',
        'HaggisBones',
        'HaggisBury',
    ]);

    const expectedBills: Record<string, readonly { id: number; count: number }[]> = {
        StickyFinger: THIEVING_SPECIALIST_LIVE_KIT.map(k => ({ id: k.id, count: k.count })),
        TipMyShaft: FLETCHING_SPECIALIST_LIVE_KIT.map(k => ({ id: k.id, count: k.count })),
        Saltysausage: COOKING_SPECIALIST_LIVE_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisFlame: Object.entries(buildJogreRoute().counts).map(([id, count]) => ({ id: Number(id), count })),
        Morningwood: WOODCUTTING_SPECIALIST_LIVE_KIT.map(k => ({ id: k.id, count: k.count })),
        Lochnessrod: FISHING_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        Shaftshooter: RANGED_PVP_GLORY_KIT.map(k => ({ id: k.id, count: k.count })),
        PouchStuffed: RUNECRAFT_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        CutMyJewels: CRAFTING_EDGE_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        GrindMyHerb: HERBLORE_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        CastMyLoad: MAGIC_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        BigBoner: PRAYER_EDGEVILLE_KIT.give.map(k => ({ id: k.id, count: k.count })),
        SteelRod: SMITHING_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        Mineshafted: MINING_SPECIALIST_LIVE_KIT.map(k => ({ id: k.id, count: k.count })),
        Polevaulter: [...CAMP_TRADE_1, ...CAMP_TRADE_2, ...CAMP_TRADE_3, ...SPARE_BARS].map(k => ({ id: k.id, count: k.count })),
        HaggisAgile: [...CAMP_TRADE_1, ...CAMP_TRADE_2, ...CAMP_TRADE_3, ...SPARE_BARS].map(k => ({ id: k.id, count: k.count })),
        HiltsDeep: MELEE_PVP_CORE_KIT.map(k => ({ id: k.id, count: k.count })),
        RockSolid: MELEE_PVP_CORE_KIT.map(k => ({ id: k.id, count: k.count })),
        BigSwinger: MELEE_PVP_CORE_KIT.map(k => ({ id: k.id, count: k.count })),
        FullBlooded: MELEE_PVP_CORE_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMelee: MELEE_PVP_SCIM_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisStr: MELEE_PVP_SCIM_WHIP_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisDef: MELEE_PVP_WHIP_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisRange: RANGED_DUEL_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMagic: MAGIC_BANK_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisAttack: ATTACK_QUESTS_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMage: MAGIC_ARENA_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMining: MINING_BEAT_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMiner: MINING_BEAT_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisWood: WOODCUTTING_OAK_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisFire: Object.entries(buildJogreRoute().counts).map(([id, count]) => ({ id: Number(id), count })),
        HaggisCraft: CRAFTING_EDGE_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        HaggisHerb: HERBLORE_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        HaggisSlayer: SLAYER_MELEE_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisSlays: SLAYER_MELEE_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisSmith: SMITHING_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMaxed: MAXED_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisMaxxed: MAXED_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisTimber: WOODCUTTING_OAK_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisPick: MINING_BEAT_KIT.map(k => ({ id: k.id, count: k.count })),
        HaggisRunner: [...CAMP_TRADE_1, ...CAMP_TRADE_2, ...CAMP_TRADE_3, ...SPARE_BARS].map(k => ({ id: k.id, count: k.count })),
        HaggisGems: CRAFTING_EDGE_SUPPLY_BILL.map(b => ({ id: b.itemId, count: b.count })),
        HaggisThief: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisSwipe: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisPinch: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisFilch: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisNick: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisHeist: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisSwag: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisLoot: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisCrook: Object.entries(KNOCKOUT_THIEF_KIT).map(([id, count]) => ({ id: Number(id), count })),
        HaggisPrayer: PRAYER_EDGEVILLE_KIT.give.map(k => ({ id: k.id, count: k.count })),
        HaggisBones: PRAYER_EDGEVILLE_KIT.give.map(k => ({ id: k.id, count: k.count })),
        HaggisBury: PRAYER_EDGEVILLE_KIT.give.map(k => ({ id: k.id, count: k.count })),
    };

    const expectedTargets: Record<string, number> = {
        StickyFinger: 2221,
        TipMyShaft: 54,
        Saltysausage: 20,
        HaggisFlame: 618,
        Morningwood: 2791,
        Lochnessrod: 2924,
        Shaftshooter: 1663,
        PouchStuffed: 1845,
        CutMyJewels: 122,
        GrindMyHerb: 372,
        CastMyLoad: 1236,
        BigBoner: 1148,
        SteelRod: 1056,
        Mineshafted: 3557,
        Polevaulter: 5321,
        HaggisAgile: 5321,
        HiltsDeep: 2554,
        RockSolid: 3937,
        BigSwinger: 3222,
        FullBlooded: 5263,
        HaggisMelee: 15532,
        HaggisStr: 12296,
        HaggisDef: 6855,
        HaggisRange: 4391,
        HaggisMagic: 1297,
        HaggisAttack: 2607,
        HaggisMage: 862,
        HaggisMining: 3557,
        HaggisMiner: 3557,
        HaggisWood: 2791,
        HaggisFire: 618,
        HaggisCraft: 122,
        HaggisHerb: 372,
        HaggisSlayer: 78_645,
        HaggisSlays: 78_645,
        HaggisSmith: 1056,
        HaggisMaxed: 90_892,
        HaggisMaxxed: 90_892,
        HaggisTimber: 2791,
        HaggisPick: 3557,
        HaggisRunner: 5321,
        HaggisGems: 122,
        HaggisThief: 1460,
        HaggisSwipe: 1460,
        HaggisPinch: 1460,
        HaggisFilch: 1460,
        HaggisNick: 1460,
        HaggisHeist: 1460,
        HaggisSwag: 1460,
        HaggisLoot: 1460,
        HaggisCrook: 1460,
        HaggisPrayer: 1148,
        HaggisBones: 1148,
        HaggisBury: 1148,
    };

    const pvpCombatAccounts = new Set(['Shaftshooter', 'HiltsDeep', 'RockSolid', 'BigSwinger', 'FullBlooded', 'HaggisMelee', 'HaggisStr', 'HaggisDef', 'HaggisRange']);

    for (const account of READY_SPECIALIST_ACCOUNTS) {
        const seg = resolveSpecialistSegment(account);
        const lower = account.toLowerCase();
        const expectedBoard = SPECIALIST_BOARDS[lower]!.name;

        expect(checkSpecialistSegment(seg, seg.specialist)).toBe(expectedBoard);
        expect(seg.specialist).toBe(account);
        expect(seg.start).toEqual({ fresh: true });
        expect(seg.expect.skills).toEqual({ [expectedBoard]: 99 });
        expect(seg.plan!.ticks).toBeGreaterThan(0);
        // Empirical whole-clock baselines above strict targetCap stay offline while targetCap tracks the 2% record margin.
        const maxPlanTicks = ({ PouchStuffed: 2200, BigBoner: 1250, Mineshafted: 3850 } as Record<string, number>)[account] ?? expectedTargets[account]!;
        expect(seg.plan!.ticks).toBeLessThanOrEqual(maxPlanTicks);
        expect(resolveSpecialistTargetCap(account)).toBe(expectedTargets[account]!);
        expect(seg.timeoutMs).toBeGreaterThanOrEqual(seg.plan!.ticks * 400 + 120_000);
        expect(Number(seg.env?.CAP)).toBeGreaterThanOrEqual(seg.plan!.ticks);

        const sups = resolveSegmentSuppliers(seg);
        expect(sups.length).toBeGreaterThanOrEqual(1);
        for (const sup of sups) {
            if (pvpCombatAccounts.has(account)) {
                expect(sup.script).toBe('scripts/measure/specialist-combat-quests-cases.ts');
                expect(sup.args?.[0]).toBe('--companion');
                expect(sup.args).toContain('{ACTOR}');
                expect(sup.env?.FLEE_GUARD).toBe('0');
                expect(sup.env?.DEATH_RECOVERY).toBe('0');
            } else if (['HaggisSlayer', 'HaggisSlays'].includes(account) && sup !== sups[0]) {
                expect(sup.args).toEqual(['--companion', '{ACTOR}', 'tank', 'slayer-melee', sup === sups[1] ? '1' : '0']);
                expect(sup.env?.FLEE_GUARD).toBe('0');
                expect(sup.env?.DEATH_RECOVERY).toBe('0');
            } else if (['HaggisMaxed', 'HaggisMaxxed'].includes(account) && sup.args?.includes('--companion')) {
                expect(sup.args).toContain('ranged-duel');
            } else if (['HaggisWood', 'HaggisTimber'].includes(account) && sup === sups[1]) {
                expect([sup.script, sup.args]).toEqual(['scripts/companion-thrower.ts', ['--check']]);
            } else if (account === 'HaggisFlame' || account === 'HaggisFire') {
                expect(sup.script).toBe('scripts/firemaking-jogre.ts');
                expect(sup.args).toEqual(['{ACTOR}', '--supplier', `--load=${sups.indexOf(sup)}`]);
            } else if (['HaggisMining', 'HaggisMiner', 'HaggisPick'].includes(account) && sup === sups[1]) {
                expect([sup.script, sup.args]).toEqual(['scripts/companion-caster.ts', ['--check']]);
            } else if (['Polevaulter', 'HaggisAgile', 'HaggisRunner'].includes(account)) {
                expect(sup).toEqual({ script: 'scripts/agility-camp-route.ts', args: [], openedBy: 'worker', save: sup.save });
            } else if (['BigBoner', 'HaggisPrayer', 'HaggisBones', 'HaggisBury'].includes(account)) {
                expect(sup).toEqual({ script: 'scripts/prayer-specialist.ts', args: [], openedBy: 'worker', save: sup.save });
            } else if (['HaggisThief', 'HaggisSwipe', 'HaggisPinch', 'HaggisFilch', 'HaggisNick', 'HaggisHeist', 'HaggisSwag', 'HaggisLoot', 'HaggisCrook'].includes(account)) {
                // The worker logs all nine in itself.
                expect([sup.script, sup.openedBy, sups.length]).toEqual(['scripts/thieving-knockout-specialist.ts', 'worker', 9]);
            } else {
                expect(sup.script).toBe('scripts/aio-logistics.ts');
                expect(['specialist-supplier', 'gathering-supplier']).toContain(sup.args?.[0] ?? '');
                expect(sup.args).toContain('{ACTOR}');
                expect(() => parseKitArg(sup.args ?? [])).not.toThrow();
            }
            expect(sup.save.inventory!.length).toBeLessThanOrEqual(28);
            expect(sup.save.position).toBeDefined();
        }

        const combined = sups.flatMap(sup => [...(sup.save.inventory ?? []), ...(sup.save.bank ?? [])]);
        const totals = countSupplyMap(combined);
        if (seg.suppliers) {
            for (const [itemId, need] of Object.entries(countSupplyMap(expectedBills[account]!))) {
                expect(totals[Number(itemId)] ?? 0).toBeGreaterThanOrEqual(need);
            }
        } else {
            expect(totals).toEqual(countSupplyMap(expectedBills[account]!));
        }
    }

    const rc = resolveSpecialistSegment('PouchStuffed');
    expect(rc.suppliers).toHaveLength(1 + BODY_RUNNER_COUNT);
    expect(1 + rc.suppliers!.length).toBeLessThanOrEqual(25);
    expect(rc.suppliers![0]!.args).toContain('--role=starter');
    expect(rc.suppliers![0]!.save.position).toEqual({ x: 3223, z: 3222, level: 0 });
    for (let i = 1; i <= BODY_RUNNER_COUNT; i++) {
        expect(rc.suppliers![i]!.args).toContain('--role=runner');
        expect(rc.suppliers![i]!.save.position).toEqual({ x: 3050, z: 3442, level: 0 });
    }

    const prayer = resolveSpecialistSegment('BigBoner');
    expect(prayer.suppliers).toHaveLength(1);

    const crafting = resolveSpecialistSegment('CutMyJewels');
    expect(crafting.suppliers).toHaveLength(1);
    expect(crafting.suppliers![0]!.args).toContain('--kit=crafting-edge');
    for (const [stones, kit] of Object.entries(CRAFTING_EDGE_KITS)) {
        const seg = resolveSpecialistSegment('HaggisCraft', { env: { CRAFTING_STONES: stones } });
        const name = craftingEdgeKitName(stones as CraftingStones), sup = seg.suppliers![0]!;
        expect([seg.plan!.ticks, seg.env!.CRAFTING_STONES, sup.args]).toEqual([kit.planTicks, stones, ['specialist-supplier', '{ACTOR}', `--kit=${name}`, '3000']]);
        expect(sup.save.inventory!.filter(i => i.count > 20).map(i => i.count)).toEqual([kit.diamond, kit.dragonstone]);
        // The launch finds the holder's kit from the counts of the receipt.
        const supplies = resolveSupplierKitPlan(name).combined.map(k => ({ item: k.name, itemId: k.id, count: k.count }));
        expect(supplierKitFor('Crafting', supplies)).toBe(name);
    }
    expect(() => resolveSpecialistSegment('HaggisCraft', { env: { CRAFTING_STONES: '205' } })).toThrow(/no kit of the Crafting run/);

    for (const account of ['GrindMyHerb', 'HaggisHerb']) {
        const herb = resolveSpecialistSegment(account);
        expect(herb.suppliers).toHaveLength(1);
        expect(herb.suppliers![0]!.args).toContain('--kit=herblore');
        expect(herb.suppliers![0]!.save.inventory!.reduce((n, i) => n + (i.count > 7 ? 1 : i.count), 0)).toBeLessThanOrEqual(28);
    }

    const magic = resolveSpecialistSegment('CastMyLoad');
    expect(magic.suppliers).toHaveLength(7);
    expect(magic.suppliers![0]!.args).toContain('--batch=0');
    expect(magic.suppliers![6]!.args).toContain('--batch=6');

    for (const account of ['SteelRod', 'HaggisSmith']) {
        const [first, caster, ...rest] = resolveSpecialistSegment(account).suppliers!;
        expect(rest).toHaveLength(0);
        expect(first!.args).toContain('--runner=0/2');
        expect(first!.save.position).toEqual({ x: 2725, z: 3492, level: 0 });
        expect(first!.save.inventory).toHaveLength(26);
        expect(caster!.args).toContain('--runner=1/2');
        expect(caster!.save.position).toEqual({ x: 3222, z: 3223, level: 0 });
        expect(caster!.save.skills).toEqual({ Magic: 90 });
    }
    const fallback = resolveSpecialistSegment('HaggisSmith', { env: { SMITH_STOCK: '200,200,345' } });
    expect(fallback.env?.SMITH_STOCK).toBe('200,200,345');
    for (const s of fallback.suppliers!) expect(s.args).toContain('--stock=200,200,345');
    const mithril = fallback.suppliers!.flatMap(s => [...s.save.inventory!, ...s.save.bank!]).filter(i => i.id === 2359);
    expect(mithril.reduce((n, i) => n + i.count, 0)).toBe(200);
});

test('account lookup is case-insensitive and rejects unknown accounts or invalid overrides', () => {
    const lower = resolveSpecialistSegment('stickyfinger');
    const upper = resolveSpecialistSegment('STICKYFINGER');
    expect(lower).toEqual(upper);
    expect(lower.specialist).toBe('StickyFinger');
    expect(lower.env?.LIVE).toBe('1');

    const ranged = resolveSpecialistSegment('shaftshooter', { planTicks: 1450, env: { SUPPLIER: 'Moneyshot' } });
    expect(ranged.plan!.ticks).toBe(1450);
    expect(ranged.env?.VARIANT).toBe('pvp-glory');
    expect(ranged.env?.SUPPLIER).toBe('Moneyshot');

    expect(lower.plan!.ticks).toBe(2142);
    expect(resolveSpecialistSegment('Shaftshooter').plan!.ticks).toBe(1575);
    expect(resolveSpecialistSegment('HiltsDeep').suppliers).toHaveLength(3);
    expect(resolveSpecialistSegment('RockSolid').suppliers).toHaveLength(3);
    expect(resolveSpecialistSegment('BigSwinger').suppliers).toHaveLength(3);
    expect(resolveSpecialistSegment('FullBlooded').suppliers).toHaveLength(3);

    const byId = (rows: readonly (readonly number[])[]) => [...rows].sort((a, b) => a[0]! - b[0]!);
    for (const [name, kit] of [['HaggisMelee', MELEE_PVP_SCIM_KIT], ['HaggisStr', MELEE_PVP_SCIM_WHIP_KIT], ['HaggisDef', MELEE_PVP_WHIP_KIT], ['HaggisRange', RANGED_DUEL_KIT], ['HaggisMagic', MAGIC_BANK_SPECIALIST_KIT], ['HaggisAttack', ATTACK_QUESTS_KIT], ['HaggisMage', MAGIC_ARENA_SPECIALIST_KIT], ['HaggisMining', MINING_BEAT_KIT], ['HaggisMiner', MINING_BEAT_KIT], ['HaggisWood', WOODCUTTING_OAK_KIT]] as const) {
        const duel = resolveSpecialistSegment(name);
        const spec = SPECIALIST_SPECS_BY_ACCOUNT.get(name.toLowerCase())!;
        expect(duel.suppliers).toHaveLength(['HaggisMagic', 'HaggisAttack', 'HaggisMage'].includes(name) ? 1 : 2);
        // The launch plays what the rehearsal played.
        expect([duel.script, duel.env, duel.plan!.ticks] as unknown[]).toEqual([spec.script, spec.defaultEnv, spec.planTicks]);
        expect(byId(spec.requiredSupplies.map(s => [s.itemId!, s.count]))).toEqual(byId(kit.map(k => [k.id, k.count])));
    }

    expect(() => resolveSpecialistSegment('Haggis')).toThrow('unknown specialist');
    expect(() => resolveSpecialistSegment('StickyFinger', { planTicks: 0 })).toThrow('invalid planTicks');
    expect(() => resolveSpecialistSegment('StickyFinger', { planTicks: -5 })).toThrow('invalid planTicks');
});

test('expandKitToSave and aggregateKitBank validate 28-slot limits and aggregate totals', () => {
    expect(() => expandKitToSave([{ id: 536, count: 29 }])).toThrow('exceeds 28 slots');
    expect(expandKitToSave([{ id: 53, count: 3600 }])).toEqual([{ id: 53, count: 3600 }]);
    expect(aggregateKitBank([{ id: 1631, count: 15 }, { id: 1631, count: 27 }])).toEqual([{ id: 1631, count: 42 }]);
});

test('parseCliArgs handles flags and positional account cleanly', () => {
    expect(parseCliArgs(['TipMyShaft'])).toEqual({
        account: 'TipMyShaft',
        dryRun: false,
        out: undefined,
        planTicks: undefined,
    });
    expect(parseCliArgs(['SteelRod', '--dry-run', '--out', '.practice/hosted-rehearse/custom', '--plan-ticks', '1220'])).toEqual({
        account: 'SteelRod',
        dryRun: true,
        out: '.practice/hosted-rehearse/custom',
        planTicks: 1220,
    });
    expect(parseCliArgs(['BigBoner', '--out=.practice/hosted-rehearse/bb', '--plan-ticks=1212'])).toEqual({
        account: 'BigBoner',
        dryRun: false,
        out: '.practice/hosted-rehearse/bb',
        planTicks: 1212,
    });
    expect(() => parseCliArgs([])).toThrow('usage:');
    expect(() => parseCliArgs(['StickyFinger', '--bogus'])).toThrow('unknown flag');
    expect(() => parseCliArgs(['StickyFinger', 'extra'])).toThrow('unexpected positional');
    expect(() => parseCliArgs(['StickyFinger', '--plan-ticks', 'abc'])).toThrow('positive integer');
    expect(parseCliArgs(['StickyFinger', '--seeds', '7,8,9']).seeds).toEqual([7, 8, 9]);
    expect(parseCliArgs(['StickyFinger', '--seed=8']).seeds).toEqual([8]);
    expect(() => parseCliArgs(['StickyFinger', '--seeds', 'foo'])).toThrow('positive integers');
    expect(() => parseCliArgs(['StickyFinger', '--seeds', '7,8x,9'])).toThrow('positive integers');
    expect(() => parseCliArgs(['StickyFinger', '--seeds', '7,,9'])).toThrow('positive integers');
    expect(() => parseCliArgs(['StickyFinger', '--seeds', '0,7'])).toThrow('positive integers');
    expect(parseCliArgs(['TipMyShaft', '--env', 'SUPPLIER=Moneyshot', '--env=CAP=150']).env).toEqual({
        SUPPLIER: 'Moneyshot',
        CAP: '150',
    });
    expect(() => parseCliArgs(['TipMyShaft', '--env', 'bad=1'])).toThrow('KEY=VALUE');

    expect(parseCliArgs(['BigSwinger', '--weapon=1333']).weapon).toBe(1333);
    expect(parseCliArgs(['RockSolid', '--weapon', '1319']).weapon).toBe(1319);
    expect(() => parseCliArgs(['BigSwinger', '--weapon=1303'])).toThrow('1319 or 1333');

    for (const acct of ['HiltsDeep', 'RockSolid', 'BigSwinger', 'FullBlooded'] as const) {
        const scim = resolveSpecialistSegment(acct, { weapon: 1333 });
        expect(scim.env?.WEAPON_ID).toBe('1333');
        expect(scim.suppliers).toHaveLength(3);
        expect(scim.suppliers![0]!.args![3]).toMatch(/-scim$/);
        expect(scim.suppliers![0]!.save.inventory?.some(i => i.id === 1333)).toBe(true);
        expect(scim.suppliers![0]!.save.inventory?.some(i => i.id === 1319)).toBe(false);
    }
    expect(resolveSpecialistSegment('BigSwinger', { env: { WEAPON_ID: '1333' } }).env?.WEAPON_ID).toBe('1333');
    expect(() => resolveSpecialistSegment('Shaftshooter', { weapon: 1333 })).toThrow('only supported for melee combat specialists');
});

test('runHostedRehearsal supports --dry-run, invokes rehearse.ts outside outDir, and reports receipt fields', async () => {
    const dryLogs: string[] = [];
    const dry = await runHostedRehearsal(['TipMyShaft', '--dry-run'], { log: line => dryLogs.push(line) });
    expect(dry.exitCode).toBe(0);
    expect(JSON.parse(dryLogs.join('\n')).specialist).toBe('TipMyShaft');

    const root = mkdtempSync(join(tmpdir(), 'hosted-rehearse-cli-'));
    try {
        await expect(runHostedRehearsal(['TipMyShaft', '--out', 'outside/dir'], { root })).rejects.toThrow('inside .practice/');

        const logs: string[] = [];
        let seenCmd: string[] = [];
        const outDir = resolve(root, '.practice/hosted-rehearse/tipmyshaft');

        const result = await runHostedRehearsal(['TipMyShaft'], {
            root,
            log: line => logs.push(line),
            spawn: async cmd => {
                seenCmd = cmd;
                // Confirm output dir does not exist before rehearse.ts runs, while segment JSON does exist.
                expect(existsSync(outDir)).toBe(false);
                const segIdx = cmd.indexOf('--specialist');
                expect(segIdx).toBeGreaterThan(-1);
                const segPath = cmd[segIdx + 1]!;
                expect(existsSync(segPath)).toBe(true);
                const writtenSeg = JSON.parse(readFileSync(segPath, 'utf8'));
                expect(writtenSeg.specialist).toBe('TipMyShaft');

                mkdirSync(outDir, { recursive: true });
                writeFileSync(join(outDir, 'tipmyshaft-fletching.json'), JSON.stringify({
                    ok: true,
                    segment: 'tipmyshaft-fletching',
                    account: 'rhnoc1',
                    start: { fresh: true },
                    plan: writtenSeg.plan,
                    ticks: { used: 54, enter: 2, leave: 56, overPlan: 0 },
                    child: { code: 0, timedOut: false },
                    checks: { exit: true, saved: true, ticksMeasured: true, settledSave: true, 'skill.Fletching>=99': true, wholeClock: true },
                    end: null,
                    scope: 'One practice rehearsal',
                }));
                writeFileSync(join(outDir, 'tipmyshaft-fletching.receipt.json'), JSON.stringify({
                    version: 2,
                    context: 'a'.repeat(64),
                    endPlaytime: 54,
                    boardTicks: { Fletching: 54 },
                    externalSupplies: [{ item: 'Headless arrow', count: 3600, itemId: 53 }],
                }));
                return 0;
            },
        });

        expect(seenCmd[0]).toBe('bun');
        expect(seenCmd[1]).toBe('packages/practice/src/rehearse.ts');
        expect(seenCmd).toContain('--start');
        expect(seenCmd).toContain('--out');
        expect(seenCmd[seenCmd.indexOf('--out') + 1]).toBe('.practice/hosted-rehearse/tipmyshaft');
        expect(result.exitCode).toBe(0);
        expect(result.summary?.wholeClock).toBe(true);
        expect(result.summary?.boardTicks).toEqual({ Fletching: 54 });
        expect(result.summary?.externalSupplies).toEqual([{ item: 'Headless arrow', count: 3600, itemId: 53 }]);
        expect(logs.some(l => l.startsWith('HOSTED_REHEARSAL_SUMMARY '))).toBe(true);

        // Existing outDir is rejected cleanly.
        await expect(runHostedRehearsal(['TipMyShaft'], { root })).rejects.toThrow('already exists');

        // Failed rehearsal summary prints log tails and non-zero exit code.
        const failOut = resolve(root, '.practice/hosted-rehearse/steelrod-fail');
        const failLogs: string[] = [];
        const failRes = await runHostedRehearsal(['SteelRod', '--out', '.practice/hosted-rehearse/steelrod-fail'], {
            root,
            log: line => failLogs.push(line),
            spawn: async () => {
                mkdirSync(failOut, { recursive: true });
                writeFileSync(join(failOut, 'steelrod-smithing.json'), JSON.stringify({
                    ok: false,
                    checks: { exit: true, wholeClock: false },
                    ticks: { used: 1290, enter: 2, leave: 1292, overPlan: 60 },
                    scope: 'evidence error: saved specialist clocks differ from the plan by more than 2%',
                }));
                writeFileSync(join(failOut, 'steelrod-smithing.log'), 'START 3222 3222 0\nLOGOUT logged-out\nRESULT ok ticks=1290\n');
                return 1;
            },
        });
        expect(failRes.exitCode).toBe(1);
        expect(failRes.summary?.wholeClock).toBe(false);
        expect(failLogs.some(l => l.includes('steelrod-smithing.log (tail)'))).toBe(true);
        expect(collectRehearsalSummary(failOut, failRes.seg).scope).toContain('differ from the plan');

        const batchLogs: string[] = [];
        const seenSeeds: Array<string | undefined> = [];
        const batchRes = await runHostedRehearsal(['TipMyShaft', '--seeds', '7,8,9', '--out', '.practice/hosted-rehearse/tip-batch'], {
            root,
            log: line => batchLogs.push(line),
            spawn: async (cmd, _cwd, extraEnv) => {
                seenSeeds.push(extraEnv?.SIM_SEED);
                const outArg = cmd[cmd.indexOf('--out') + 1]!;
                const outDirBatch = resolve(root, outArg);
                mkdirSync(outDirBatch, { recursive: true });
                writeFileSync(join(outDirBatch, 'tipmyshaft-fletching.json'), JSON.stringify({
                    ok: true,
                    checks: { exit: true, wholeClock: true },
                    ticks: { used: 77, enter: 24, leave: 101, overPlan: 23 },
                    scope: 'One practice rehearsal',
                }));
                writeFileSync(join(outDirBatch, 'tipmyshaft-fletching.receipt.json'), JSON.stringify({
                    endPlaytime: 77,
                    boardTicks: { Fletching: 54 },
                    externalSupplies: [],
                    context: 'ctx',
                }));
                return 0;
            },
        });
        expect(batchRes.exitCode).toBe(0);
        expect(seenSeeds).toEqual(['7', '8', '9']);
        expect(batchRes.summaries).toHaveLength(3);
        expect(batchLogs.some(l => l.startsWith('HOSTED_REHEARSAL_BATCH '))).toBe(true);

        let seenCombatSeed: string | undefined;
        const combatRes = await runHostedRehearsal(['Shaftshooter', '--out', '.practice/hosted-rehearse/shaft-default-seed'], {
            root,
            log: () => {},
            spawn: async (cmd, _cwd, extraEnv) => {
                seenCombatSeed = extraEnv?.SIM_SEED;
                const outArg = cmd[cmd.indexOf('--out') + 1]!;
                const outDirCombat = resolve(root, outArg);
                mkdirSync(outDirCombat, { recursive: true });
                writeFileSync(join(outDirCombat, 'shaftshooter-ranged.json'), JSON.stringify({
                    ok: true,
                    checks: { exit: true, wholeClock: true },
                    ticks: { used: 1393, enter: 4, leave: 1397, overPlan: 0 },
                    scope: 'One practice rehearsal',
                }));
                writeFileSync(join(outDirCombat, 'shaftshooter-ranged.receipt.json'), JSON.stringify({
                    endPlaytime: 1396,
                    boardTicks: { Ranged: 1393 },
                    externalSupplies: [],
                    context: 'ctx',
                }));
                return 0;
            },
        });
        expect(combatRes.exitCode).toBe(0);
        expect(seenCombatSeed).toBe('7');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

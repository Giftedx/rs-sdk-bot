// Builds the --specialist Segment JSON and runs the isolated 400 ms practice rehearsal for one ready specialist account.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { CRAFTING_EDGE_KITS, craftingStones, SPECIALIST_BOARDS, withSecondNames } from '../../packages/core/src/specialist-boards';
import { ATTACK_QUESTS_ENV, DUEL_DEFENCE_ENV, MAXED_PLAN_TICKS, MAXED_RUN_ENV, SLAYER_RUN_ENV, SLAYER_PLAN_TICKS, DUEL_MELEE_ENV, DUEL_MELEE_WHIP_ENV, DUEL_RANGED_ENV, MAGIC_ARENA_ENV, MAGIC_BANK_ENV, MINING_BEAT_ENV, OAK_BEAT_ENV } from '../../packages/planner/src/specialists';
import { checkSpecialistSegment, type RehearsalReport, type Segment, type SupplierSpec } from '../../packages/practice/src/rehearse';
import type { SaveConfig } from '../../packages/practice/src/presets';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { scoredClock } from '../../packages/practice/src/specialist-rehearsal';
import type { KitSpecItem } from '../../packages/workers/src/logistics/specialist-supply';

const require = createRequire(import.meta.url);
const loadMod = <T>(rel: string): T => require(rel) as T;
const getItemIds = () => loadMod<typeof import('../fast-skills-lib')>('../fast-skills-lib').ITEM_IDS;
const getLogisticsKits = () => loadMod<typeof import('../../packages/workers/src/logistics/specialist-supply')>('../../packages/workers/src/logistics/specialist-supply');

const ROOT = resolve(import.meta.dir, '..', '..');
const DEFAULT_OUT_BASE = '.practice/hosted-rehearse';

export type SpecialistSegmentSpec = Segment & { specialist: string };

export const READY_SPECIALIST_ACCOUNTS = [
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
    'HaggisMaxxed',
] as const;

export type ReadySpecialistAccount = (typeof READY_SPECIALIST_ACCOUNTS)[number];

let stackableSaveIdsCache: Set<number> | undefined;
function getStackableSaveIds(): Set<number> {
    if (stackableSaveIdsCache) return stackableSaveIdsCache;
    const ITEM_IDS = getItemIds();
    const { HERBLORE_NOTED_SUPPLIES } = loadMod<typeof import('../herblore-specialist')>('../herblore-specialist');
    stackableSaveIdsCache = new Set<number>([
        2, // Cannonball
        39, // Bronze arrowtips
        40, // Iron arrowtips
        41, // Steel arrowtips
        42, // Mithril arrowtips
        43, // Adamant arrowtips
        44, // Rune arrowtips
        53, // Headless arrow
        313, // Fishing bait
        314, // Feather
        881, // Barbed bolts
        884, // Iron arrow
        892, // Rune arrow
        995, // Coins
        1996, // Noted Unfermented wine
        ITEM_IDS.airrune,
        ITEM_IDS.waterrune,
        ITEM_IDS.earthrune,
        ITEM_IDS.firerune,
        ITEM_IDS.mindrune,
        ITEM_IDS.cosmicrune,
        ITEM_IDS.lawrune,
        ITEM_IDS.bloodrune,
        ITEM_IDS.bodyrune,
        ...HERBLORE_NOTED_SUPPLIES.map(s => s.certId),
        ...loadMod<typeof import('../crafting-specialist')>('../crafting-specialist').CRAFTING_CW_NOTED_SUPPLIES.map(s => s.certId),
    ]);
    return stackableSaveIdsCache;
}

const SUPPLIER_GUARD_ENV: Record<string, string> = {
    LOOT_WATCH: '0',
    PRAYER_GUARD: '0',
    EAT_GUARD: '0',
    STALL_TICKS: '0',
};

export function expandKitToSave(items: readonly Pick<KitSpecItem, 'id' | 'count'>[], stackableMap?: ReadonlySet<number>): { id: number; count: number }[] {
    const stackableIds = getStackableSaveIds();
    const out: { id: number; count: number }[] = [];
    for (const item of items) {
        const isStackable = stackableMap?.has(item.id)
            || stackableIds.has(item.id)
            || ('stackable' in item && Boolean((item as KitSpecItem).stackable));
        if (isStackable) {
            out.push({ id: item.id, count: item.count });
        } else {
            for (let i = 0; i < item.count; i++) out.push({ id: item.id, count: 1 });
        }
    }
    if (out.length > 28) {
        throw Error(`rehearse-specialist-cli: supplier inventory exceeds 28 slots (${out.length})`);
    }
    return out;
}

export function aggregateKitBank(items: readonly { id: number; count: number }[]): { id: number; count: number }[] {
    const totals = new Map<number, number>();
    for (const item of items) {
        totals.set(item.id, (totals.get(item.id) ?? 0) + item.count);
    }
    return [...totals.entries()].map(([id, count]) => ({ id, count }));
}

interface SpecialistSupplierDef {
    readonly script: 'scripts/agility-camp-route.ts' | 'scripts/aio-logistics.ts' | 'scripts/companion-caster.ts' | 'scripts/companion-thrower.ts' | 'scripts/firemaking-jogre.ts' | 'scripts/measure/specialist-combat-quests-cases.ts' | 'scripts/thieving-knockout-specialist.ts';
    readonly args: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
    readonly save: () => SaveConfig;
    /** The worker opens the account itself (packages/practice/src/rehearse/types.ts). */
    readonly openedBy?: 'worker';
}

const PVP_COMPANION_GUARD_ENV: Readonly<Record<string, string>> = {
    FLEE_GUARD: '0',
    DEATH_RECOVERY: '0',
    VALUE_GUARD: '0',
    RANDOM_EVENTS: '0',
};

type CombatPvpMode =
    | 'attack-pvp'
    | 'attack-pvp-scim'
    | 'defence'
    | 'defence-scim'
    | 'strength'
    | 'strength-scim'
    | 'hp-pvp'
    | 'hp-pvp-scim'
    | 'ranged-pvp-glory';

/** The holder with the Crafting kit that CRAFTING_STONES names. */
function craftingEdgeSuppliers(env: Readonly<Record<string, string>> = {}): readonly SpecialistSupplierDef[] {
    const { edgeGems, edgeGive } = loadMod<typeof import('../crafting-edge-route')>('../crafting-edge-route');
    const { craftingEdgeKitName } = loadMod<typeof import('../../packages/workers/src/logistics/specialist-supply')>('../../packages/workers/src/logistics/specialist-supply');
    const stones = craftingStones(env.CRAFTING_STONES);
    return [{
        script: 'scripts/aio-logistics.ts',
        args: ['specialist-supplier', '{ACTOR}', `--kit=${craftingEdgeKitName(stones)}`, '3000'],
        save: () => ({
            position: { x: 3223, z: 3222, level: 0 },
            inventory: expandKitToSave(edgeGive(edgeGems(stones))),
        }),
    }];
}

/** The plan of a Crafting kit other than the first one. */
function craftingEdgePlan(env: Readonly<Record<string, string>>): { planTicks: number; planSource: string } | undefined {
    const stones = craftingStones(env.CRAFTING_STONES);
    if (stones === '222') return undefined;
    const kit = CRAFTING_EDGE_KITS[stones];
    return { planTicks: kit.planTicks, planSource: `CRAFTING_EDGE_KITS: ${kit.dragonstone} dragonstones and ${kit.diamond} diamonds` };
}

function combatPvpSuppliers(mode: CombatPvpMode, rangedTank = false): readonly SpecialistSupplierDef[] {
    const {
        COMBAT_BENCH_MODES,
        RANGED_MID_TANK_SKILLS,
        RANGED_TANK_SKILLS,
        tankPostPresetConfig,
        tankSupplierPresetConfig,
    } = loadMod<typeof import('./specialist-combat-quests-cases')>('./specialist-combat-quests-cases');
    const kit = COMBAT_BENCH_MODES[mode].kit;
    const supSkills = rangedTank ? RANGED_TANK_SKILLS : undefined;
    const midSkills = rangedTank ? RANGED_MID_TANK_SKILLS : undefined;
    return [
        {
            script: 'scripts/measure/specialist-combat-quests-cases.ts',
            args: ['--companion', '{ACTOR}', 'supplier-tank', mode, '1'],
            env: PVP_COMPANION_GUARD_ENV,
            save: () => tankSupplierPresetConfig(kit, supSkills),
        },
        {
            script: 'scripts/measure/specialist-combat-quests-cases.ts',
            args: ['--companion', '{ACTOR}', 'tank', mode, '0'],
            env: PVP_COMPANION_GUARD_ENV,
            save: () => tankPostPresetConfig(0, midSkills),
        },
        {
            script: 'scripts/measure/specialist-combat-quests-cases.ts',
            args: ['--companion', '{ACTOR}', 'tank', mode, '2'],
            env: PVP_COMPANION_GUARD_ENV,
            save: () => tankPostPresetConfig(2),
        },
    ];
}

/** Two duel tanks with the levels of our own tanks. The first one hands over the kit too. */
function duelSuppliers(mode: 'duel-hitpoints' | 'duel-hitpoints-whip' | 'duel-defence' | 'ranged-duel'): readonly SpecialistSupplierDef[] {
    const { COMBAT_BENCH_MODES, DEFENCE_DUEL_TANKS, duelTankSaves } = loadMod<typeof import('./specialist-combat-quests-cases')>('./specialist-combat-quests-cases');
    return (['supplier-tank', 'tank'] as const).map((role, i): SpecialistSupplierDef => ({
        script: 'scripts/measure/specialist-combat-quests-cases.ts',
        args: ['--companion', '{ACTOR}', role, mode, i === 0 ? '1' : '0'],
        env: PVP_COMPANION_GUARD_ENV,
        save: () => duelTankSaves(COMBAT_BENCH_MODES[mode].kit, mode === 'duel-defence' ? DEFENCE_DUEL_TANKS : undefined)[i]!,
    }));
}

/** Two duel tanks with no kit for the specialist. */
function plainDuelTanks(mode: 'slayer-melee' | 'ranged-duel'): SpecialistSupplierDef[] {
    const tanks = loadMod<typeof import('./specialist-combat-quests-cases')>('./specialist-combat-quests-cases').duelTankSaves([]);
    return tanks.map((save, i): SpecialistSupplierDef => ({
        script: 'scripts/measure/specialist-combat-quests-cases.ts',
        args: ['--companion', '{ACTOR}', 'tank', mode, String(1 - i)],
        env: PVP_COMPANION_GUARD_ENV,
        save: () => ({ ...save, position: { ...tanks[1]!.position! }, inventory: [...tanks[1]!.inventory!] }),
    }));
}

/** The holder of both kits, with the second one in the bank, and the two duel tanks. */
function slayerSuppliers(): readonly SpecialistSupplierDef[] {
    const kits = getLogisticsKits();
    return [{
        script: 'scripts/aio-logistics.ts',
        args: ['specialist-supplier', '{ACTOR}', '--kit=slayer-run', '40000'],
        save: () => ({
            position: { x: 3223, z: 3222, level: 0 },
            inventory: expandKitToSave(kits.SLAYER_MELEE_KIT),
            bank: kits.SLAYER_SPECIALIST_KIT.map(k => ({ id: k.id, count: k.count })),
        }),
    }, ...plainDuelTanks('slayer-melee')];
}

/** The holder of the kit maxed at the chicken pen of Lumbridge, and the runners of the Body altar. */
function maxedSuppliers(): readonly SpecialistSupplierDef[] {
    const { MAXED_RUNNERS, MAXED_BANK_KIT, MAXED_ALTAR_KIT, MAXED_START_KIT, MAXED_CHICKEN_PEN } = loadMod<typeof import('../../packages/workers/src/logistics/maxed-kit')>('../../packages/workers/src/logistics/maxed-kit');
    const ITEM_IDS = getItemIds();
    return [{
        script: 'scripts/aio-logistics.ts',
        args: ['specialist-supplier', '{ACTOR}', '--kit=maxed', '50000'],
        save: () => ({
            position: { ...MAXED_CHICKEN_PEN },
            inventory: MAXED_START_KIT.map(k => ({ id: k.id, count: k.count })),
            bank: [...MAXED_ALTAR_KIT, ...MAXED_BANK_KIT].map(k => ({ id: k.id, count: k.count })),
        }),
    }, ...Array.from({ length: MAXED_RUNNERS }, (): SpecialistSupplierDef => ({
        script: 'scripts/aio-logistics.ts',
        args: ['specialist-supplier', '{ACTOR}', '--kit=runecraft', '--role=runner', '--bank-x=3094', '--bank-z=3491', '50000'],
        save: () => ({
            position: { x: 3050, z: 3442, level: 0 },
            inventory: expandKitToSave([{ id: ITEM_IDS.body_talisman, count: 1 }, { id: ITEM_IDS.blankrune, count: 26 }]),
            bank: [{ id: ITEM_IDS.blankrune, count: 1_100 }],
        }),
    })), ...plainDuelTanks('ranged-duel')];
}

interface SpecialistSpecDefinition {
    readonly account: ReadySpecialistAccount;
    readonly id: string;
    readonly script: string;
    readonly args?: readonly string[];
    readonly env: Readonly<Record<string, string>>;
    readonly supplier?: SpecialistSupplierDef;
    readonly suppliers?: (env?: Readonly<Record<string, string>>) => readonly SpecialistSupplierDef[];
    readonly defaultSeed?: number;
    /** 400 ms ticks by the clock. A lockstep engine does not wait for the helpers while the player starts its process. */
    readonly realtime?: true;
    /** The practice server counts the players of the live server. That count sets the time in which a rock comes back (player_count.rs2). */
    readonly crowd?: true;
    readonly planTicks: number;
    readonly planSource: string;
    readonly targetCap: number;
    /** The plan of another kit that the environment names. */
    readonly planOf?: (env: Readonly<Record<string, string>>) => { planTicks: number; planSource: string } | undefined;
    readonly scimVariant?: {
        readonly mode: CombatPvpMode;
        readonly planTicks: number;
        readonly planSource: string;
    };
}

// Helper 0 brings the odd loads. Helper 1 casts Teleother and brings the even loads.
// SMITH_STOCK=steel,mithril,adamantite rehearses the plan for other bar counts.
const smithingSuppliers = (env: Readonly<Record<string, string>> = {}): readonly SpecialistSupplierDef[] => [0, 1].map((i): SpecialistSupplierDef => ({
    script: 'scripts/aio-logistics.ts',
    args: ['specialist-supplier', '{ACTOR}', '--kit=smithing', `--runner=${i}/2`, ...(env.SMITH_STOCK ? [`--stock=${env.SMITH_STOCK}`] : []), '2000'],
    save: () => loadMod<typeof import('./specialist-fast-skills-cases')>('./specialist-fast-skills-cases').smithingHelperSave(i, env.SMITH_STOCK),
}));

const herbloreSuppliers = (): readonly SpecialistSupplierDef[] => [{
    script: 'scripts/aio-logistics.ts',
    args: ['specialist-supplier', '{ACTOR}', '--kit=herblore', '3000'],
    save: () => ({
        position: { x: 3223, z: 3222, level: 0 },
        inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('herblore').legs[0]!.kit),
    }),
}];

// The worker logs all of them in itself: the supplier, two fighters for the market, four helpers for the bandits and four for the thugs.
const knockoutSuppliers = (): readonly SpecialistSupplierDef[] => {
    const saves = () => loadMod<typeof import('./specialist-gathering-cases')>('./specialist-gathering-cases').knockoutHelperSaves();
    return saves().map((_, i) => ({ script: 'scripts/thieving-knockout-specialist.ts', args: [], openedBy: 'worker', save: () => saves()[i]! }));
};

const SPECIALIST_DEFINITIONS: readonly SpecialistSpecDefinition[] = withSecondNames<SpecialistSpecDefinition>([
    {
        account: 'StickyFinger',
        id: 'stickyfinger-thieving',
        script: 'scripts/thieving-specialist.ts',
        env: { CAP: '3200', LIVE: '1' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=thieving-live', '3200'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().THIEVING_SPECIALIST_LIVE_KIT),
            }),
        },
        planTicks: 2142,
        planSource: '400ms rehearsal median across 2084..2217t (<=2221t vs #1 2267t, Castle Wars + Super energy(4) + 26 Chocolate cake)',
        targetCap: 2221,
    },
    {
        account: 'TipMyShaft',
        id: 'tipmyshaft-fletching',
        script: 'scripts/fletching-specialist.ts',
        env: { CAP: '200' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=fletching-live', '400'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().FLETCHING_SPECIALIST_LIVE_KIT),
            }),
        },
        planTicks: 54,
        planSource: 'hosted-bench extra:specialist-fletching 54t (<=54t vs #1 56t)',
        targetCap: 54,
    },
    {
        account: 'Saltysausage',
        id: 'saltysausage-cooking',
        script: 'scripts/cooking-specialist.ts',
        env: { CAP: '100' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=cooking-live', '200'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().COOKING_SPECIALIST_LIVE_KIT),
            }),
        },
        planTicks: 20,
        planSource: '400ms rehearsal 20t (20t login.rs2:70 fermenting_wine floor)',
        targetCap: 20,
    },
    {
        account: 'HaggisFlame',
        id: 'haggisflame-firemaking',
        script: 'scripts/firemaking-jogre.ts',
        env: { CAP: '900' },
        realtime: true,
        suppliers: () => loadMod<typeof import('../firemaking-jogre')>('../firemaking-jogre').buildJogreHelperSaves().map((save, n): SpecialistSupplierDef => ({
            script: 'scripts/firemaking-jogre.ts',
            args: ['{ACTOR}', '--supplier', `--load=${n}`],
            save: () => save,
        })),
        planTicks: 578,
        planSource: 'hosted-bench skiller:firemaking:jogre mean 578.1t, median 573t, 93 of 96 seeds at most 617t without late clicks (Jogre bone fires between the log fires, 4 trades)',
        targetCap: 618,
    },
    {
        account: 'HaggisFire',
        id: 'haggisfire-firemaking',
        script: 'scripts/firemaking-jogre.ts',
        env: { CAP: '900' },
        realtime: true,
        suppliers: () => loadMod<typeof import('../firemaking-jogre')>('../firemaking-jogre').buildJogreHelperSaves().map((save, n): SpecialistSupplierDef => ({
            script: 'scripts/firemaking-jogre.ts',
            args: ['{ACTOR}', '--supplier', `--load=${n}`],
            save: () => save,
        })),
        planTicks: 578,
        planSource: 'hosted-bench skiller:firemaking:jogre mean 578.1t, median 573t, 93 of 96 seeds at most 617t without late clicks (Jogre bone fires between the log fires, 4 trades)',
        targetCap: 618,
    },
    {
        account: 'Morningwood',
        id: 'morningwood-woodcutting',
        script: 'scripts/woodcutting-specialist.ts',
        env: { CAP: '3500' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=woodcutting-live', '400'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().WOODCUTTING_SPECIALIST_LIVE_KIT),
            }),
        },
        crowd: true,
        planTicks: 2740,
        planSource: 'hosted rehearsals of this route 2752/2727/2749t, skiller:woodcutting:specialist mean 2698t at seeds 7 to 18 with 1,163 players online (<=2791t vs #1 2848t)',
        targetCap: 2791,
    },
    {
        account: 'Shaftshooter',
        id: 'shaftshooter-ranged',
        script: 'scripts/ranged-specialist.ts',
        env: { CAP: '2500', VARIANT: 'pvp-glory' },
        suppliers: () => combatPvpSuppliers('ranged-pvp-glory', true),
        defaultSeed: 7,
        planTicks: 1575,
        planSource: '400ms rehearsal SIM_SEED=7 SIM_SEED_ANCHOR=^$ 1575t (<=1663t vs #1 1697t, 15-slot Glory/Yew shortbow/MSB Keep PvP)',
        targetCap: 1663,
    },
    {
        account: 'PouchStuffed',
        id: 'pouchstuffed-runecraft',
        script: 'scripts/runecraft-specialist.ts',
        env: { CAP: '2300' },
        suppliers: () => {
            const ITEM_IDS = getItemIds();
            const { BODY_RUNNER_COUNT } = loadMod<typeof import('../runecraft-specialist')>('../runecraft-specialist');
            return [
                {
                    script: 'scripts/aio-logistics.ts',
                    args: ['specialist-supplier', '{ACTOR}', '--kit=runecraft', '--role=starter', '3000'],
                    save: () => ({
                        position: { x: 3223, z: 3222, level: 0 },
                        inventory: expandKitToSave([
                            { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
                            { id: ITEM_IDS.air_talisman, count: 1 },
                            { id: ITEM_IDS.body_talisman, count: 1 },
                            { id: ITEM_IDS.blankrune, count: 25 },
                        ]),
                    }),
                },
                ...Array.from({ length: BODY_RUNNER_COUNT }, (): SpecialistSupplierDef => ({
                    script: 'scripts/aio-logistics.ts',
                    args: ['specialist-supplier', '{ACTOR}', '--kit=runecraft', '--role=runner', '--bank-x=3094', '--bank-z=3491', '3000'],
                    save: () => ({
                        position: { x: 3050, z: 3442, level: 0 },
                        inventory: expandKitToSave([
                            { id: ITEM_IDS.body_talisman, count: 1 },
                            { id: ITEM_IDS.blankrune, count: 26 },
                        ]),
                        bank: [{ id: ITEM_IDS.blankrune, count: 500 }],
                    }),
                })),
            ];
        },
        planTicks: 2155,
        planSource: 'hosted-bench extra:specialist-runecraft 2147-2161t (above targetCap 1845t vs #1 1883t; offline)',
        targetCap: 1845,
    },
    {
        account: 'CutMyJewels',
        id: 'cutmyjewels-crafting',
        script: 'scripts/crafting-specialist.ts',
        env: { CAP: '2500', CRAFTING_MODE: 'edge' },
        suppliers: craftingEdgeSuppliers,
        planOf: craftingEdgePlan,
        planTicks: 119,
        planSource: 'the HaggisCraft row: the same route and kit (<=122t vs #1 126t)',
        targetCap: 122,
    },
    {
        account: 'HaggisCraft',
        id: 'haggiscraft-crafting',
        script: 'scripts/crafting-specialist.ts',
        env: { CAP: '2500', CRAFTING_MODE: 'edge' },
        suppliers: craftingEdgeSuppliers,
        planOf: craftingEdgePlan,
        planTicks: 119,
        planSource: 'hosted rehearse-specialist-cli HaggisCraft with 82 diamonds and 222 dragonstones, board 118/120/119/117/119/118/120/118/118t at seeds 7 to 15, mean 119t (<=122t vs #1 126t)',
        targetCap: 122,
    },
    {
        account: 'GrindMyHerb',
        id: 'grindmyherb-herblore',
        script: 'scripts/herblore-specialist.ts',
        env: { CAP: '600' },
        suppliers: herbloreSuppliers,
        planTicks: 367,
        planSource: 'hosted rehearse-specialist-cli HaggisHerb board 364/363/363t, logout 366/365/365t (<=372t vs #1 380t)',
        targetCap: 372,
    },
    {
        account: 'CastMyLoad',
        id: 'castmyload-magic',
        script: 'scripts/magic-specialist.ts',
        env: { CAP: '2500' },
        suppliers: () => {
            const { LUMBRIDGE_SAFE_SPOT, MAGIC_BATCHES } = loadMod<typeof import('../magic-specialist')>('../magic-specialist');
            return MAGIC_BATCHES.map((batch, i): SpecialistSupplierDef => ({
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', '--kit=magic', `--batch=${i}`, '3000'],
                save: () => ({
                    position: i === 0
                        ? { x: 3223, z: 3222, level: 0 }
                        : { x: LUMBRIDGE_SAFE_SPOT.x, z: LUMBRIDGE_SAFE_SPOT.z, level: 0 },
                    inventory: expandKitToSave(batch.give),
                }),
            }));
        },
        planTicks: 1170,
        planSource: '400ms rehearsals 1135-1208t (median 1150-1170t); hosted-bench skiller:magic:specialist 1137-1184t (<=1236t vs #1 1262t)',
        targetCap: 1236,
    },
    {
        account: 'BigBoner',
        id: 'bigboner-prayer',
        script: 'scripts/prayer-specialist.ts',
        env: { CAP: '1500' },
        suppliers: () => {
            const ITEM_IDS = getItemIds();
            const { PRAYER_RUNNER_COUNT } = loadMod<typeof import('../prayer-specialist')>('../prayer-specialist');
            return Array.from({ length: PRAYER_RUNNER_COUNT }, (): SpecialistSupplierDef => ({
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', '--kit=prayer', '2000'],
                save: () => ({
                    position: { x: 3223, z: 3222, level: 0 },
                    inventory: expandKitToSave([{ id: ITEM_IDS.dragon_bones, count: 28 }]),
                    bank: [{ id: ITEM_IDS.dragon_bones, count: 250 }],
                }),
            }));
        },
        planTicks: 1213,
        planSource: 'hosted-bench skiller:prayer:specialist 1212-1214t (above targetCap 1143t vs #1 1167t; offline)',
        targetCap: 1143,
    },
    {
        account: 'SteelRod',
        id: 'steelrod-smithing',
        script: 'scripts/smithing-specialist.ts',
        env: { CAP: '1350' },
        suppliers: smithingSuppliers,
        planTicks: 1015,
        planSource: 'hosted rehearse-specialist-cli HaggisSmith board 1005/1005/1019t, logout 1010/1010/1024t (<=1056t vs #1 1078t)',
        targetCap: 1056,
    },
    {
        account: 'Mineshafted',
        id: 'mineshafted-mining',
        script: 'scripts/mining-specialist.ts',
        env: { CAP: '4200', LIVE: '1' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=mining-live', '400'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().MINING_SPECIALIST_LIVE_KIT),
            }),
        },
        planTicks: 3800,
        planSource: 'hosted-bench skiller:mining:specialist 3789-3807t (above targetCap 3557t vs #1 3630t; offline)',
        targetCap: 3557,
    },
    {
        account: 'Lochnessrod',
        id: 'lochnessrod-fishing',
        script: 'scripts/fishing-specialist.ts',
        env: { CAP: '3600' },
        supplier: {
            script: 'scripts/aio-logistics.ts',
            args: ['gathering-supplier', '{ACTOR}', '--kit=fishing', '400'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().FISHING_SPECIALIST_KIT),
            }),
        },
        planTicks: 2778,
        planSource: '400ms rehearsals Lochnessrod 2712-2844t (FM 1-30 + Sea Slug burst 179,375 XP + 3t Barbarian Village Fly 54-99 <=2924t vs #1 2984t)',
        targetCap: 2924,
    },
    {
        account: 'Polevaulter',
        id: 'polevaulter-agility',
        script: 'scripts/agility-specialist.ts',
        env: { CAP: '6500', AGI_ROUTE: 'camp', AGI_POTION: '1', AGI_PRAY: '1', AGI_PIPE_ALIGN: '1' },
        suppliers: () => loadMod<typeof import('./specialist-agility-cases')>('./specialist-agility-cases').CREW_SAVES.map((save): SpecialistSupplierDef => ({
            script: 'scripts/agility-camp-route.ts', args: [], openedBy: 'worker', save: () => save,
        })),
        planTicks: 5034,
        planSource: 'hosted-bench extra:agility-specialist-crew and hosted rehearse-specialist-cli Polevaulter: mean 5034t, 4919-5243t in 13 runs on seeds 7 to 16 (<=5321t vs #1 5430t)',
        targetCap: 5321,
    },
    {
        account: 'HaggisAgile',
        id: 'haggisagile-agility',
        script: 'scripts/agility-specialist.ts',
        env: { CAP: '6500', AGI_ROUTE: 'camp', AGI_POTION: '1', AGI_PRAY: '1', AGI_PIPE_ALIGN: '1' },
        suppliers: () => loadMod<typeof import('./specialist-agility-cases')>('./specialist-agility-cases').CREW_SAVES.map((save): SpecialistSupplierDef => ({
            script: 'scripts/agility-camp-route.ts', args: [], openedBy: 'worker', save: () => save,
        })),
        planTicks: 5034,
        planSource: 'hosted-bench extra:agility-specialist-crew and hosted rehearse-specialist-cli Polevaulter: mean 5034t, 4919-5243t in 13 runs on seeds 7 to 16 (<=5321t vs #1 5430t)',
        targetCap: 5321,
    },
    {
        account: 'HiltsDeep',
        id: 'hiltsdeep-attack',
        script: 'scripts/attack-specialist.ts',
        env: { CAP: '5000', VARIANT: 'pvp' },
        suppliers: () => combatPvpSuppliers('attack-pvp'),
        defaultSeed: 7,
        planTicks: 2039,
        planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 2013t..2065t (<=2554t vs #1 2607t, Waterfall + 1-tick Rune 2h relog Keep PvP)',
        targetCap: 2554,
        scimVariant: {
            mode: 'attack-pvp-scim',
            planTicks: 2138,
            planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 2084t..2193t (<=2554t vs #1 2607t, Waterfall + 1-tick Rune scimitar 1333 relog Keep PvP)',
        },
    },
    {
        account: 'RockSolid',
        id: 'rocksolid-defence',
        script: 'scripts/defence-specialist.ts',
        env: { CAP: '7500' },
        suppliers: () => combatPvpSuppliers('defence'),
        defaultSeed: 7,
        planTicks: 2385,
        planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 2332t..2438t (<=3937t vs #1 4018t, Waterfall + 1-tick Rune 2h relog Keep PvP)',
        targetCap: 3937,
        scimVariant: {
            mode: 'defence-scim',
            planTicks: 2623,
            planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 2622t..2624t (<=3937t vs #1 4018t, Waterfall + 1-tick Rune scimitar 1333 relog Keep PvP)',
        },
    },
    {
        account: 'BigSwinger',
        id: 'bigswinger-strength',
        script: 'scripts/strength-specialist.ts',
        env: { CAP: '6000' },
        suppliers: () => combatPvpSuppliers('strength'),
        defaultSeed: 7,
        planTicks: 1994,
        planSource: '400ms rehearsal SIM_SEED=7 SIM_SEED_ANCHOR=^$ 1994t (<=3222t vs #1 3288t, Waterfall + 1-tick Rune 2h relog Keep PvP)',
        targetCap: 3222,
        scimVariant: {
            mode: 'strength-scim',
            planTicks: 2063,
            planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 2015t..2112t (<=3222t vs #1 3288t, Waterfall + 1-tick Rune scimitar 1333 relog Keep PvP)',
        },
    },
    {
        account: 'FullBlooded',
        id: 'fullblooded-hitpoints',
        script: 'scripts/hp-specialist.ts',
        env: { CAP: '6000', HP_MODE: 'pvp' },
        suppliers: () => combatPvpSuppliers('hp-pvp'),
        defaultSeed: 7,
        planTicks: 3856,
        planSource: '400ms rehearsal SIM_SEED=7 SIM_SEED_ANCHOR=^$ 3856t (<=5263t vs #1 5371t, Waterfall + 1-tick Rune 2h relog Keep PvP)',
        targetCap: 5263,
        scimVariant: {
            mode: 'hp-pvp-scim',
            planTicks: 4168,
            planSource: '400ms rehearsals SIM_SEED=7 SIM_SEED_ANCHOR=^$ 4035t..4302t (<=5263t vs #1 5371t, Waterfall + 1-tick Rune scimitar 1333 relog Keep PvP)',
        },
    },
    {
        account: 'HaggisMelee',
        id: 'haggismelee-hitpoints',
        script: 'scripts/hp-specialist.ts',
        env: DUEL_MELEE_ENV,
        suppliers: () => duelSuppliers('duel-hitpoints'),
        defaultSeed: 7,
        planTicks: 12530,
        planSource: 'hosted-bench extra:specialist-duel-hitpoints 12418/12478/12625t, Strength 3888/3838/3772t on the way (<=15532t vs #1 15849t)',
        targetCap: 15532,
    },
    {
        account: 'HaggisStr',
        id: 'haggisstr-hitpoints',
        script: 'scripts/hp-specialist.ts',
        env: DUEL_MELEE_WHIP_ENV,
        suppliers: () => duelSuppliers('duel-hitpoints-whip'),
        defaultSeed: 7,
        planTicks: 10240,
        planSource: 'hosted rehearsals: board 10031/10113/10304t, logout 10133/10197/10405t, Strength 3444/3463/3530t on the way (<=12296t vs #1 12547t)',
        targetCap: 12296,
    },
    {
        account: 'HaggisDef',
        id: 'haggisdef-defence',
        script: 'scripts/defence-specialist.ts',
        env: DUEL_DEFENCE_ENV,
        suppliers: () => duelSuppliers('duel-defence'),
        defaultSeed: 7,
        planTicks: 4490,
        planSource: '400ms rehearsals with the whip and two tanks with 79 Hitpoints: board 4346/4347/4406t, logout 4486/4496/4543t (<=6855t vs #1 6995t)',
        targetCap: 6855,
    },
    {
        account: 'HaggisSlayer',
        id: 'haggisslayer-slayer',
        script: 'scripts/slayer-specialist.ts',
        env: SLAYER_RUN_ENV,
        suppliers: slayerSuppliers,
        defaultSeed: 9,
        planTicks: SLAYER_PLAN_TICKS,
        planSource: 'mean of 6 hosted rehearsals, seeds 7 to 12 of runs 52952185376 and 52952185314: 58217, 63141, 63612, 56965, 66503, 66841t (<=78645t vs #1 80250t)',
        targetCap: 78_645,
    },
    {
        account: 'HaggisRange',
        id: 'haggisrange-ranged',
        script: 'scripts/ranged-specialist.ts',
        env: DUEL_RANGED_ENV,
        suppliers: () => duelSuppliers('ranged-duel'),
        defaultSeed: 7,
        planTicks: 4195,
        planSource: 'hosted-bench extra:specialist-duel-ranged 4241/4219/4211t (<=4391t vs #1 4481t)',
        targetCap: 4391,
    },
    {
        account: 'HaggisMagic',
        id: 'haggismagic-magic',
        script: 'scripts/magic-specialist.ts',
        env: MAGIC_BANK_ENV,
        suppliers: () => [{
            script: 'scripts/aio-logistics.ts',
            args: ['specialist-supplier', '{ACTOR}', '--kit=magic-bank', '3000'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('magic-bank').legs[0]!.kit),
            }),
        }],
        planTicks: 1110,
        planSource: 'hosted-bench skiller:magic:specialist 1122/1112/1090t with seven suppliers (<=1297t vs #1 1324t)',
        targetCap: 1297,
    },
    {
        account: 'HaggisAttack',
        id: 'haggisattack-attack',
        script: 'scripts/attack-specialist.ts',
        env: ATTACK_QUESTS_ENV,
        suppliers: () => [{
            script: 'scripts/aio-logistics.ts',
            args: ['specialist-supplier', '{ACTOR}', '--kit=attack-quests', '3000'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('attack-quests').legs[0]!.kit),
            }),
        }],
        planTicks: 2440,
        planSource: 'hosted rehearse-specialist-cli HaggisAttack 2437/2457/2359t (<=2607t vs #1 2661t)',
        targetCap: 2607,
    },
    {
        account: 'HaggisMage',
        id: 'haggismage-magic',
        script: 'scripts/mage-specialist.ts',
        env: MAGIC_ARENA_ENV,
        suppliers: () => [{
            script: 'scripts/aio-logistics.ts',
            args: ['specialist-supplier', '{ACTOR}', '--kit=magic-arena', '3000'],
            save: () => ({
                position: { x: 3223, z: 3222, level: 0 },
                inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('magic-arena').legs[0]!.kit),
            }),
        }],
        planTicks: 810,
        planSource: 'hosted-bench skiller:magic:specialist-arena mean 810t, 771-911t in 48 runs on seeds 7 to 30, 47 of 48 <=862t (vs #1 880t)',
        targetCap: 862,
    },
    {
        account: 'HaggisMining',
        id: 'haggismining-mining',
        script: 'scripts/mining-specialist.ts',
        env: MINING_BEAT_ENV,
        suppliers: () => [
            {
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', '--kit=mining-beat', '3000'],
                save: () => ({
                    position: { x: 3223, z: 3222, level: 0 },
                    inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('mining-beat').legs[0]!.kit),
                }),
            },
            {
                script: 'scripts/companion-caster.ts',
                args: ['--check'],
                env: { HOLD_MS: '60000' },
                save: () => loadMod<typeof import('./specialist-gathering-cases')>('./specialist-gathering-cases').QUIET_CASTER,
            },
        ],
        crowd: true,
        planTicks: 3515,
        planSource: 'hosted rehearse-specialist-cli HaggisMining 3522/3514/3514t; extra:specialist-mining-beat-late 3547-3581t at six seeds with the late clicks of the live server (vs #1 3630t)',
        targetCap: 3557,
    },
    {
        account: 'HaggisMiner',
        id: 'haggisminer-mining',
        script: 'scripts/mining-specialist.ts',
        env: MINING_BEAT_ENV,
        suppliers: () => [
            {
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', '--kit=mining-beat', '3000'],
                save: () => ({
                    position: { x: 3223, z: 3222, level: 0 },
                    inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('mining-beat').legs[0]!.kit),
                }),
            },
            {
                script: 'scripts/companion-caster.ts',
                args: ['--check'],
                env: { HOLD_MS: '60000' },
                save: () => loadMod<typeof import('./specialist-gathering-cases')>('./specialist-gathering-cases').QUIET_CASTER,
            },
        ],
        crowd: true,
        planTicks: 3515,
        planSource: 'hosted rehearse-specialist-cli HaggisMining 3522/3514/3514t; extra:specialist-mining-beat-late 3547-3581t at six seeds with the late clicks of the live server (vs #1 3630t)',
        targetCap: 3557,
    },
    {
        account: 'HaggisWood',
        id: 'haggiswood-woodcutting',
        script: 'scripts/woodcutting-specialist.ts',
        env: OAK_BEAT_ENV,
        suppliers: () => [
            {
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', '--kit=woodcutting-oaks', '3000'],
                save: () => ({
                    position: { x: 3223, z: 3222, level: 0 },
                    inventory: expandKitToSave(getLogisticsKits().resolveSupplierKitPlan('woodcutting-oaks').legs[0]!.kit),
                }),
            },
            {
                script: 'scripts/companion-thrower.ts',
                args: ['--check'],
                env: { HOLD_MS: '60000' },
                save: () => loadMod<typeof import('./specialist-gathering-cases')>('./specialist-gathering-cases').OAK_THROWER,
            },
        ],
        crowd: true,
        planTicks: 2616,
        planSource: 'hosted rehearse-specialist-cli HaggisWood with both accounts read on one tick, board 2661/2610/2618/2627/2562/2572/2630/2628/2634t at seeds 7 to 15, mean 2616t (<=2791t vs #1 2848t)',
        targetCap: 2791,
    },
    {
        account: 'HaggisHerb',
        id: 'haggisherb-herblore',
        script: 'scripts/herblore-specialist.ts',
        env: { CAP: '600' },
        suppliers: herbloreSuppliers,
        planTicks: 367,
        planSource: 'hosted rehearse-specialist-cli HaggisHerb board 364/363/363t, logout 366/365/365t (<=372t vs #1 380t)',
        targetCap: 372,
    },
    {
        account: 'HaggisSmith',
        id: 'haggissmith-smithing',
        script: 'scripts/smithing-specialist.ts',
        env: { CAP: '1350' },
        suppliers: smithingSuppliers,
        planTicks: 1015,
        planSource: 'hosted rehearse-specialist-cli HaggisSmith board 1005/1005/1019t, logout 1010/1010/1024t (<=1056t vs #1 1078t)',
        targetCap: 1056,
    },
    {
        account: 'HaggisThief',
        id: 'haggisthief-thieving',
        script: 'scripts/thieving-knockout-specialist.ts',
        env: { CAP: '1900' },
        suppliers: knockoutSuppliers,
        planTicks: 1416,
        planSource: 'mean of all 24 hosted runs of extra:thieving-knockout-route on this code, board ticks with relogs: seeds 7-18 1371-1451t (52939153130), seeds 7-18 with late clicks 1352-1522t (52939156097); #1 1490t',
        targetCap: 1460,
    },
    {
        account: 'HaggisMaxed',
        id: 'haggismaxed-overall',
        script: 'scripts/maxed-specialist.ts',
        env: MAXED_RUN_ENV,
        suppliers: maxedSuppliers,
        planTicks: MAXED_PLAN_TICKS,
        planSource: 'mean of 12 whole hosted practice runs of this route (#4283); limit 90892t, #1 92749t',
        targetCap: 90_892,
    },
], (row, second) => {
    const account = READY_SPECIALIST_ACCOUNTS.find(n => n.toLowerCase() === second);
    if (!account) throw Error(`${second} is missing in READY_SPECIALIST_ACCOUNTS`);
    return { ...row, account, id: row.id.replace(row.account.toLowerCase(), second) };
});

const BY_ACCOUNT = new Map<string, SpecialistSpecDefinition>(
    SPECIALIST_DEFINITIONS.map(def => [def.account.toLowerCase(), def]),
);

export function resolveSpecialistTargetCap(account: string): number {
    const def = BY_ACCOUNT.get(account.trim().toLowerCase());
    if (!def) {
        throw Error(`rehearse-specialist-cli: unknown specialist "${account}" (expected ${READY_SPECIALIST_ACCOUNTS.join(', ')})`);
    }
    return def.targetCap;
}

export function resolveSpecialistSegment(
    account: string,
    opts?: { planTicks?: number; env?: Record<string, string>; weapon?: number },
): SpecialistSegmentSpec {
    const key = account.trim().toLowerCase();
    const def = BY_ACCOUNT.get(key);
    const board = SPECIALIST_BOARDS[key]?.name;
    if (!def || !board) {
        throw Error(`rehearse-specialist-cli: unknown specialist "${account}" (expected ${READY_SPECIALIST_ACCOUNTS.join(', ')})`);
    }
    const envWeaponRaw = opts?.env?.WEAPON_ID;
    const rawWeapon = opts?.weapon ?? (envWeaponRaw ? Number(envWeaponRaw) : undefined);
    if (rawWeapon !== undefined && rawWeapon !== 1319 && rawWeapon !== 1333) {
        throw Error(`rehearse-specialist-cli: invalid weapon ${rawWeapon} (expected 1319|1333)`);
    }
    if (rawWeapon === 1333 && !def.scimVariant) {
        throw Error(`rehearse-specialist-cli: --weapon=1333 is only supported for melee combat specialists (got ${def.account})`);
    }
    const scim = rawWeapon === 1333 ? def.scimVariant! : undefined;
    const other = scim ?? def.planOf?.(opts?.env ?? {});
    const planTicks = opts?.planTicks ?? other?.planTicks ?? def.planTicks;
    if (!Number.isSafeInteger(planTicks) || planTicks <= 0) {
        throw Error(`rehearse-specialist-cli: invalid planTicks ${planTicks}`);
    }
    const buildSupplier = (s: SpecialistSupplierDef): SupplierSpec => ({
        save: s.save(),
        script: s.script,
        args: [...s.args],
        ...(s.openedBy ? { openedBy: s.openedBy } : { env: s.env ? { ...SUPPLIER_GUARD_ENV, ...s.env } : { ...SUPPLIER_GUARD_ENV } }),
    });
    const supplierDefs = scim
        ? combatPvpSuppliers(scim.mode)
        : def.suppliers
          ? def.suppliers(opts?.env)
          : undefined;
    const seg: SpecialistSegmentSpec = {
        id: def.id,
        specialist: def.account,
        start: { fresh: true },
        script: def.script,
        ...(def.args?.length ? { args: [...def.args] } : {}),
        env: { ...def.env, ...(scim ? { WEAPON_ID: '1333' } : {}), ...(opts?.env ?? {}) },
        ...(supplierDefs
            ? { suppliers: supplierDefs.map(buildSupplier) }
            : { supplier: buildSupplier(def.supplier!) }),
        plan: {
            ticks: planTicks,
            source: other?.planSource ?? def.planSource,
        },
        expect: {
            skills: { [board]: 99 },
        },
        timeoutMs: Math.max(600_000, planTicks * 400 + 180_000),
    };
    checkSpecialistSegment(seg, seg.specialist);
    return seg;
}

export interface ParsedCliArgs {
    readonly account: string;
    readonly dryRun: boolean;
    /** The server writes what each player sent and why each monster takes or leaves a player: <out>.actions. */
    readonly trace?: true;
    readonly out?: string;
    readonly planTicks?: number;
    readonly seeds?: readonly number[];
    readonly env?: Readonly<Record<string, string>>;
    readonly weapon?: number;
}

function parseSeedList(raw: string): number[] {
    const nums = raw.split(',').map(x => x.trim()).map(x => (x === '' ? NaN : Number(x)));
    if (!nums.length || nums.some(n => !Number.isSafeInteger(n) || n <= 0)) {
        throw Error(`usage: --seeds requires positive integers (got "${raw}")`);
    }
    return nums;
}

function parseEnvEntry(raw: string, out: Record<string, string>): void {
    const m = /^([A-Z][A-Z0-9_]*)=([\w.,:+@\/-]*)$/.exec(raw);
    if (!m) throw Error(`usage: --env needs KEY=VALUE (got "${raw}")`);
    out[m[1]!] = m[2]!;
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
    let account = '';
    let dryRun = false;
    let trace = false;
    let out: string | undefined;
    let planTicks: number | undefined;
    let seeds: number[] | undefined;
    let weapon: number | undefined;
    const env: Record<string, string> = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (arg === '--dry-run' || arg === '--print') {
            dryRun = true;
        } else if (arg === '--trace') {
            trace = true;
        } else if (arg === '--out') {
            out = argv[++i];
            if (!out) throw Error('usage: rehearse-specialist-cli.ts <specialistAccount> [--out <dir>] [--plan-ticks <n>] [--seeds <7,8,9>] [--weapon <1319|1333>] [--env KEY=VALUE] [--trace] [--dry-run]');
        } else if (arg.startsWith('--out=')) {
            out = arg.slice(6);
            if (!out) throw Error('usage: --out=<dir> requires a path');
        } else if (arg === '--plan-ticks') {
            planTicks = Number(argv[++i]);
            if (!Number.isSafeInteger(planTicks) || planTicks <= 0) throw Error('usage: --plan-ticks requires a positive integer');
        } else if (arg.startsWith('--plan-ticks=')) {
            planTicks = Number(arg.slice(13));
            if (!Number.isSafeInteger(planTicks) || planTicks <= 0) throw Error('usage: --plan-ticks=<n> requires a positive integer');
        } else if (arg === '--seed') {
            seeds = parseSeedList(argv[++i] ?? '');
        } else if (arg.startsWith('--seed=')) {
            seeds = parseSeedList(arg.slice(7));
        } else if (arg === '--seeds') {
            seeds = parseSeedList(argv[++i] ?? '');
        } else if (arg.startsWith('--seeds=')) {
            seeds = parseSeedList(arg.slice(8));
        } else if (arg === '--weapon') {
            weapon = Number(argv[++i]);
            if (weapon !== 1319 && weapon !== 1333) throw Error('usage: --weapon requires 1319 or 1333');
        } else if (arg.startsWith('--weapon=')) {
            weapon = Number(arg.slice(9));
            if (weapon !== 1319 && weapon !== 1333) throw Error('usage: --weapon= requires 1319 or 1333');
        } else if (arg === '--env') {
            parseEnvEntry(argv[++i] ?? '', env);
        } else if (arg.startsWith('--env=')) {
            parseEnvEntry(arg.slice(6), env);
        } else if (arg.startsWith('--')) {
            throw Error(`rehearse-specialist-cli: unknown flag ${arg}`);
        } else if (!account) {
            account = arg;
        } else {
            throw Error(`rehearse-specialist-cli: unexpected positional argument ${arg}`);
        }
    }
    if (!account) {
        throw Error(`usage: rehearse-specialist-cli.ts <${READY_SPECIALIST_ACCOUNTS.join('|')}> [--out <dir>] [--plan-ticks <n>] [--seeds <7,8,9>] [--weapon <1319|1333>] [--env KEY=VALUE] [--trace] [--dry-run]`);
    }
    return {
        account,
        dryRun,
        ...(trace ? { trace: true as const } : {}),
        out,
        planTicks,
        ...(seeds ? { seeds } : {}),
        ...(weapon !== undefined ? { weapon } : {}),
        ...(Object.keys(env).length ? { env } : {}),
    };
}

export interface RehearsalSummary {
    readonly account: string;
    readonly board: string;
    readonly targetCap: number;
    readonly ok: boolean;
    readonly wholeClock: boolean;
    readonly planTicks: number;
    readonly ticks: RehearsalReport['ticks'] | null;
    readonly checks: Record<string, boolean> | null;
    readonly endPlaytime: number | null;
    readonly boardTicks: Record<string, number> | null;
    readonly externalSupplies: readonly { item: string; count: number; itemId?: number }[] | null;
    readonly context: string | null;
    readonly scope: string | null;
    readonly outDir: string;
}

function readJsonIfExists<T>(path: string): T | null {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function tailLines(path: string, maxLines = 80): string {
    if (!existsSync(path)) return '';
    return readFileSync(path, 'utf8').split(/\r?\n/).filter(l => !/DEPOSIT_RECEIPT|LEDGER /.test(l)).slice(-maxLines).join('\n').trim();
}

export function collectRehearsalSummary(outDir: string, seg: SpecialistSegmentSpec): RehearsalSummary {
    const board = Object.keys(seg.expect.skills ?? {})[0] ?? '';
    const report = readJsonIfExists<RehearsalReport>(join(outDir, `${seg.id}.json`));
    const receipt = readJsonIfExists<{
        context?: string;
        endPlaytime?: number;
        boardTicks?: Record<string, number>;
        externalSupplies?: { item: string; count: number; itemId?: number }[];
    }>(join(outDir, `${seg.id}.receipt.json`));
    let endPlaytime = receipt?.endPlaytime ?? null;
    let boardTicks = receipt?.boardTicks ?? null;
    if (!receipt && report?.account && board) {
        try {
            const clock = scoredClock(readFileSync(playerSavePath(report.account)), board);
            endPlaytime = clock.endPlaytime;
            boardTicks = { [board]: clock.boardTick };
        } catch {
            // Rehearsal may fail before writing a final player save on the runner.
        }
    }
    return {
        account: seg.specialist,
        board,
        targetCap: resolveSpecialistTargetCap(seg.specialist),
        ok: report?.ok === true,
        wholeClock: report?.checks?.wholeClock === true,
        planTicks: seg.plan!.ticks,
        ticks: report?.ticks ?? null,
        checks: report?.checks ?? null,
        endPlaytime,
        boardTicks,
        externalSupplies: receipt?.externalSupplies ?? null,
        context: receipt?.context ?? null,
        scope: report?.scope ?? null,
        outDir,
    };
}

export type RehearseSpawnFn = (cmd: string[], cwd: string, extraEnv?: Record<string, string>) => Promise<number>;

const defaultSpawn: RehearseSpawnFn = async (cmd, cwd, extraEnv) => {
    const proc = Bun.spawn(cmd, {
        cwd,
        env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
        stdout: 'inherit',
        stderr: 'inherit',
        windowsHide: true,
    });
    return proc.exited;
};

async function runSingleSeedRehearsal(
    root: string,
    seg: SpecialistSegmentSpec,
    segFile: string,
    normOut: string,
    spawn: RehearseSpawnFn,
    log: (line: string) => void,
    seed?: number,
    trace = false,
): Promise<{ exitCode: number; summary: RehearsalSummary }> {
    const outAbs = resolve(root, normOut);
    if (existsSync(outAbs)) {
        throw Error(`rehearse-specialist-cli: output directory already exists: ${normOut}`);
    }
    const def = BY_ACCOUNT.get(seg.specialist.toLowerCase());
    const extraEnv: Record<string, string> = {
        ...(trace ? { SIM_ACTION_FILE: `${outAbs}.actions` } : {}),
        ...(def?.crowd ? { SIM_LIVE_CROWD: '1' } : {}),
        ...(def?.realtime ? { REHEARSE_REALTIME: '1' } : {}),
        ...(seed !== undefined ? { SIM_SEED: String(seed), SIM_SEED_ANCHOR: '^$' } : {}),
    };
    const exitCode = await spawn(
        ['bun', 'packages/practice/src/rehearse.ts', '--specialist', segFile, '--start', '--out', normOut],
        root,
        Object.keys(extraEnv).length ? extraEnv : undefined,
    );
    const summary = collectRehearsalSummary(outAbs, seg);
    const boardKey = Object.keys(seg.expect.skills ?? {})[0] ?? '';
    const boardTick = summary.boardTicks?.[boardKey];
    const targetOk = boardTick === undefined ? summary.ok : boardTick <= summary.targetCap;
    const seedOk = exitCode === 0 && summary.ok && summary.wholeClock && targetOk;
    log(`HOSTED_REHEARSAL_SUMMARY ${JSON.stringify({ ...(seed !== undefined ? { seed } : {}), ...summary, targetOk })}`);

    const workerLog = join(outAbs, `${seg.id}.log`);
    // The clock of each leg of a long route.
    if (existsSync(workerLog)) for (const line of readFileSync(workerLog, 'utf8').split(/\r?\n/)) if (/^(?:[A-Z]+_LEG|HELD_RETURN) /.test(line)) log(line);
    // A receipt needs each held tick at or under 400 ms, so the slowest ones show what held them.
    const acks = join(outAbs, `${seg.id}.ack.log`), held = (line: string) => Number(/\bheld=([\d.]+)ms/.exec(line)?.[1] ?? 0);
    if (existsSync(acks)) for (const line of readFileSync(acks, 'utf8').split(/\r?\n/).filter(l => held(l) > 250).sort((a, b) => held(b) - held(a)).slice(0, 8)) log(`SLOW_${line.slice(0, 400)}`);
    if (!seedOk) {
        const exts = ['log', 'err'];
        if (seg.suppliers && seg.suppliers.length > 1) {
            for (let i = 1; i <= Math.min(seg.suppliers.length, 3); i++) {
                exts.push(`supplier-${i}.log`, `supplier-${i}.err`);
            }
        } else {
            exts.push('supplier.log', 'supplier.err');
        }
        for (const ext of exts) {
            const tail = tailLines(join(outAbs, `${seg.id}.${ext}`), 60);
            if (tail) log(`--- ${seg.id}.${ext} (tail) ---\n${tail}`);
        }
    }
    return { exitCode: seedOk ? 0 : (exitCode || 1), summary };
}

export async function runHostedRehearsal(
    argv: readonly string[],
    opts: { root?: string; spawn?: RehearseSpawnFn; log?: (line: string) => void } = {},
): Promise<{ exitCode: number; seg: SpecialistSegmentSpec; summary?: RehearsalSummary; summaries?: readonly RehearsalSummary[] }> {
    const root = opts.root ?? ROOT;
    const log = opts.log ?? console.log;
    const parsed = parseCliArgs(argv);
    const seg = resolveSpecialistSegment(parsed.account, {
        planTicks: parsed.planTicks,
        env: parsed.env,
        weapon: parsed.weapon,
    });
    if (parsed.dryRun) {
        log(JSON.stringify(seg, null, 2));
        return { exitCode: 0, seg };
    }
    const outRel = parsed.out ?? `${DEFAULT_OUT_BASE}/${seg.specialist.toLowerCase()}`;
    const outAbs = resolve(root, outRel);
    const normOut = relative(root, outAbs).replaceAll('\\', '/');
    if (!normOut.startsWith('.practice/') || normOut.includes('..')) {
        throw Error(`rehearse-specialist-cli: --out must be inside .practice/ (got ${outRel})`);
    }
    const stageDir = resolve(root, DEFAULT_OUT_BASE);
    mkdirSync(stageDir, { recursive: true });
    const segFile = join(stageDir, `${seg.specialist.toLowerCase()}.segment.json`);
    rmSync(segFile, { force: true });
    writeFileSync(segFile, JSON.stringify(seg, null, 2) + '\n');

    const spawn = opts.spawn ?? defaultSpawn;
    if (!parsed.seeds?.length) {
        const defaultSeed = BY_ACCOUNT.get(seg.specialist.toLowerCase())?.defaultSeed;
        const res = await runSingleSeedRehearsal(root, seg, segFile, normOut, spawn, log, defaultSeed, parsed.trace);
        return { exitCode: res.exitCode, seg, summary: res.summary };
    }

    const summaries: RehearsalSummary[] = [];
    let allExit = 0;
    for (const seed of parsed.seeds) {
        const res = await runSingleSeedRehearsal(root, seg, segFile, `${normOut}-s${seed}`, spawn, log, seed, parsed.trace);
        summaries.push(res.summary);
        if (res.exitCode !== 0 && allExit === 0) allExit = res.exitCode;
    }
    log(`HOSTED_REHEARSAL_BATCH ${JSON.stringify({ account: seg.specialist, seeds: parsed.seeds, allOk: allExit === 0, boardTicks: summaries.map(s => s.boardTicks) })}`);
    return { exitCode: allExit, seg, summary: summaries[summaries.length - 1], summaries };
}

if (import.meta.main) {
    const res = await runHostedRehearsal(process.argv.slice(2));
    process.exit(res.exitCode);
}

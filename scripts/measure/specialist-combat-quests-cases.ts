// Bench cases and multi-actor fresh-clock coordinator for Hitpoints, Strength, and Defence combat-quest specialists.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { finish, openBot } from '../../packages/core/src/bot';
import type { SaveConfig } from '../../packages/practice/src/presets';
import type { Session } from '../../packages/core/src/inprocess';
import { sha } from '../../packages/core/src/launch-evidence';
import { killTree } from '../../packages/core/src/proc';
import { missionSignature } from '../../packages/core/src/session-mission';
import { specialistTokenPath } from '../../packages/core/src/specialist-launch';
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import { waitTicks } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import type { RehearsalReport } from '../../packages/practice/src/rehearse';
import { readPracticeSave, saveMetaOf } from '../../packages/core/src/player-save';
import { playerSavePath, SKILLS } from '../../packages/practice/src/save-library';
import { scoredClock } from '../../packages/practice/src/specialist-rehearsal';
import { ATTACK_PVP_SPECIALIST_KIT } from '../attack-specialist';
import {
    DEFENCE_SPECIALIST_KIT,
    ARDY_LEVER,
    HP_SPECIALIST_KIT,
    DUEL_POTION_KIT,
    DUEL_TANK_SPOT,
    POTION_TANK,
    resolveSwingPotions,
    DEFENCE_DUEL_TANK_HITPOINTS,
    SWING_TANKS,
    KEEP_POTION_KIT,
    KEEP_SPECIALIST_POST,
    MELEE_PVP_SCIM_KIT,
    MELEE_PVP_SCIM_WHIP_KIT,
    MELEE_PVP_WHIP_KIT,
    SCIMITAR_MELEE_WEAPON_ID,
    SPECIALIST_TARGETS,
    STRENGTH_SPECIALIST_KIT,
    configureSpecialistGuardEnv,
    exactNameRe,
    formatSwingReport,
    pullArdougneLeverToWildy,
    runCompanionRole,
    runWildyPvpSwings,
    PROTECT_MELEE_INDEX,
    skillInfo,
    setPrayerState,
    specialistWaterfallSteps,
    createPfmSustainer,
    visitGlarialTomb,
    walkWaypoints,
    swingKitsNeeded,
    type KitSpecItem,
    type SwingMode,
    type SwingPlace,
    potionKitOf,
} from '../combat-quest-specialists';
import { HITPOINTS_PVP_SPECIALIST_KIT } from '../hp-specialist';
import { RANGED_DUEL_KIT } from '../../packages/workers/src/logistics';
import { SLAYER_KIT_GIVE, SLAYER_MELEE_KIT } from '../../packages/workers/src/logistics/specialist-supply';
import { RANGED_PVP_GLORY_KIT, RANGED_PVP_SPECIALIST_KIT } from '../ranged-specialist';
import { tombShield } from '../../packages/workers/src/quest/tomb-shield';
import { takeSpareAmulet, TOMB_CHEST_STAND, TOMB_COFFIN_STAND, TOMB_LADDER_STAND } from '../generated/waterfall';
import type { BenchCase } from './bench-case-types';

const ROOT = resolve(import.meta.dir, '..', '..');
import { DUEL_DEFENCE_ENV, DUEL_MELEE_ENV, DUEL_MELEE_WHIP_ENV, DUEL_RANGED_ENV, SLAYER_MELEE_ENV } from '../../packages/planner/src/specialists';

const SELF = 'scripts/measure/specialist-combat-quests-cases.ts';

const ok = (s: string) => /^RESULT ok\b/m.test(s);
const loggedOutOnce = (s: string) => (s.match(/^LOGOUT .*$/gm) ?? []).length === 1;
const observedTicks = (s: string): number => {
    const res = /^RESULT .*?\bticks=(\d+)/m.exec(s);
    if (res) return Number(res[1]);
    const ledger = /^LEDGER ticks=(\d+)/m.exec(s);
    return ledger ? Number(ledger[1]) : Number.POSITIVE_INFINITY;
};

export function kitToSaveInventory(kit: readonly KitSpecItem[]): { id: number; count: number }[] {
    const out: { id: number; count: number }[] = [];
    for (const item of kit) {
        if (item.stackable) out.push({ id: item.id, count: item.count });
        else for (let i = 0; i < item.count; i++) out.push({ id: item.id, count: 1 });
    }
    return out;
}

export const TANK_SKILLS = {
    Attack: 99,
    Strength: 99,
    Defence: 1,
    Hitpoints: 99,
    Prayer: 99,
    Magic: 45,
    Ranged: 99,
} as const;

// Ranged PvP starts at CB 3 (Prayer 1) or CB 8 (Prayer 43) in Wildy 51, so CB 53 keeps |tank - attacker| <= 50 <= 51 at 1.05x XP multiplier.
export const RANGED_TANK_SKILLS = {
    Attack: 44,
    Strength: 44,
    Defence: 1,
    Hitpoints: 99,
    Prayer: 1,
    Magic: 45,
    Ranged: 1,
} as const;

// CB 80 bridge tank (1.10x PvP XP multiplier, reachable from CB 29 / Ranged ~44 in Wildy 51) before CB 101 (1.125x) unlocks at CB 50.
export const RANGED_MID_TANK_SKILLS = {
    Attack: 85,
    Strength: 85,
    Defence: 1,
    Hitpoints: 99,
    Prayer: 1,
    Magic: 45,
    Ranged: 1,
} as const;

const TANK_BANK = [
    { id: 563, count: 100 },
    { id: 2552, count: 50 },
    { id: 391, count: 1500 },
];

/** A tank bank with six potion kits: enough for Strength, Defence and Hitpoints on one account. */
const TANK_POTION_BANK = [...TANK_BANK, ...KEEP_POTION_KIT.map(k => ({ id: k.id, count: k.count * 6 }))];

// The specialist of the swing probes stands where the Waterfall route ends: 83 Attack and Strength, Prayer 43.
const SWING_PROBE_SKILLS = { Attack: 83, Strength: 83, Defence: 1, Hitpoints: 10, Prayer: 43 } as const;
// Combat 87: within the level gap of the Keep (51) for the specialist and for each tank.
const KILLER_SKILLS = { Attack: 80, Strength: 80, Defence: 60, Hitpoints: 80, Prayer: 1 } as const;
const SWING_PROBE_TICKS = 600;
// The other sessions need about 135 ticks to start, so the killer comes about 265 ticks after the first swing.
const KILLER_DELAY_TICKS = 400;
const KILLER_STAY_TICKS = 100;

export function supplierPresetConfig(kit: readonly KitSpecItem[]): SaveConfig {
    return {
        position: { x: 3222, z: 3222, level: 0 },
        skills: { Hitpoints: 99 },
        inventory: kitToSaveInventory(kit),
        equipment: [],
        bank: [],
    };
}

export function tankSupplierPresetConfig(
    kit: readonly KitSpecItem[],
    skills: SaveConfig['skills'] = { ...TANK_SKILLS },
): SaveConfig {
    return {
        position: { x: 3222, z: 3222, level: 0 },
        skills: { ...skills },
        inventory: kitToSaveInventory(kit),
        equipment: [{ id: 1381, count: 1, slot: 3 }, { id: 2552, count: 1, slot: 12 }],
        bank: [...TANK_POTION_BANK],
    };
}

export function tankPostPresetConfig(offsetX = 0, skills: SaveConfig['skills'] = { ...TANK_SKILLS }): SaveConfig {
    return {
        position: offsetX === 2 ? { x: 3154, z: 3923, level: 0 } : { x: 3154, z: 3924, level: 0 },
        skills: { ...skills },
        inventory: Array.from({ length: 28 }, () => ({ id: 391, count: 1 })),
        equipment: [{ id: 1381, count: 1, slot: 3 }, { id: 2552, count: 1, slot: 12 }],
        bank: [...TANK_BANK],
    };
}

export type CombatBenchMode =
    | 'hp'
    | 'hp-pvp'
    | 'hp-pvp-scim'
    | 'attack-pvp'
    | 'attack-pvp-scim'
    | 'strength'
    | 'strength-scim'
    | 'strength-setup'
    | 'three-boards'
    | 'duel-boards'
    | 'duel-hitpoints'
    | 'duel-hitpoints-whip'
    | 'duel-defence'
    | 'slayer-melee'
    | 'swing-probe'
    | 'swing-killer'
    | 'defence'
    | 'defence-scim'
    | 'ranged-pvp'
    | 'ranged-pvp-glory'
    | 'ranged-duel';

interface CombatModeSpec {
    readonly script: string;
    readonly board: 'attack' | 'hitpoints' | 'strength' | 'defence' | 'ranged';
    readonly kit: readonly KitSpecItem[];
    readonly env: Readonly<Record<string, string>>;
    /** Normal swings at the Keep, with a tank that brings KEEP_POTION_KIT. */
    readonly swingMode?: SwingMode;
    readonly place?: SwingPlace;
}

export const COMBAT_BENCH_MODES: Readonly<Record<CombatBenchMode, CombatModeSpec>> = {
    hp: { script: 'scripts/hp-specialist.ts', board: 'hitpoints', kit: HP_SPECIALIST_KIT, env: {} },
    'hp-pvp': { script: 'scripts/hp-specialist.ts', board: 'hitpoints', kit: HITPOINTS_PVP_SPECIALIST_KIT, env: { HP_MODE: 'pvp' } },
    'hp-pvp-scim': { script: 'scripts/hp-specialist.ts', board: 'hitpoints', kit: MELEE_PVP_SCIM_KIT, env: { HP_MODE: 'pvp', WEAPON_ID: '1333' }, swingMode: 'normal' },
    'attack-pvp': { script: 'scripts/attack-specialist.ts', board: 'attack', kit: ATTACK_PVP_SPECIALIST_KIT, env: { VARIANT: 'pvp' } },
    'attack-pvp-scim': { script: 'scripts/attack-specialist.ts', board: 'attack', kit: MELEE_PVP_SCIM_KIT, env: { VARIANT: 'pvp', WEAPON_ID: '1333' }, swingMode: 'normal' },
    strength: { script: 'scripts/strength-specialist.ts', board: 'strength', kit: STRENGTH_SPECIALIST_KIT, env: {} },
    'strength-scim': { script: 'scripts/strength-specialist.ts', board: 'strength', kit: MELEE_PVP_SCIM_KIT, env: { WEAPON_ID: '1333' }, swingMode: 'normal' },
    'strength-setup': { script: 'scripts/strength-specialist.ts', board: 'strength', kit: MELEE_PVP_SCIM_KIT, env: { WEAPON_ID: '1333', SETUP_ONLY: '1' }, swingMode: 'normal' },
    'three-boards': { script: 'scripts/strength-specialist.ts', board: 'strength', kit: MELEE_PVP_SCIM_KIT, env: { WEAPON_ID: '1333', NEXT_BOARDS: 'defence,hitpoints', CAP: '18000' }, swingMode: 'normal' },
    'duel-boards': { script: 'scripts/strength-specialist.ts', board: 'strength', kit: MELEE_PVP_SCIM_KIT, env: { WEAPON_ID: '1333', NEXT_BOARDS: 'defence,hitpoints', CAP: '18000', SWING_PLACE: 'duel' }, swingMode: 'normal', place: 'duel' },
    'duel-hitpoints': { script: 'scripts/hp-specialist.ts', board: 'hitpoints', kit: MELEE_PVP_SCIM_KIT, env: DUEL_MELEE_ENV, swingMode: 'normal', place: 'duel' },
    'duel-hitpoints-whip': { script: 'scripts/hp-specialist.ts', board: 'hitpoints', kit: MELEE_PVP_SCIM_WHIP_KIT, env: DUEL_MELEE_WHIP_ENV, swingMode: 'normal', place: 'duel' },
    'duel-defence': { script: 'scripts/defence-specialist.ts', board: 'defence', kit: MELEE_PVP_WHIP_KIT, env: DUEL_DEFENCE_ENV, swingMode: 'normal', place: 'duel' },
    'slayer-melee': { script: 'scripts/defence-specialist.ts', board: 'defence', kit: SLAYER_MELEE_KIT, env: SLAYER_MELEE_ENV, swingMode: 'normal', place: 'duel' },
    'swing-probe': { script: SELF, board: 'strength', kit: [], env: {}, swingMode: 'normal' },
    'swing-killer': { script: SELF, board: 'strength', kit: [], env: {}, swingMode: 'normal' },
    defence: { script: 'scripts/defence-specialist.ts', board: 'defence', kit: DEFENCE_SPECIALIST_KIT, env: {} },
    'defence-scim': { script: 'scripts/defence-specialist.ts', board: 'defence', kit: MELEE_PVP_SCIM_KIT, env: { WEAPON_ID: '1333' }, swingMode: 'normal' },
    'ranged-pvp': { script: 'scripts/ranged-specialist.ts', board: 'ranged', kit: RANGED_PVP_SPECIALIST_KIT, env: { VARIANT: 'pvp' } },
    'ranged-pvp-glory': { script: 'scripts/ranged-specialist.ts', board: 'ranged', kit: RANGED_PVP_GLORY_KIT, env: { VARIANT: 'pvp-glory' } },
    'ranged-duel': { script: 'scripts/ranged-specialist.ts', board: 'ranged', kit: RANGED_DUEL_KIT, env: DUEL_RANGED_ENV, swingMode: 'normal', place: 'duel' },
};

const keepPvpCase = (key: string, mode: CombatBenchMode, statRe: RegExp, targetTicks: number): BenchCase => ({
    key,
    script: 'scripts/measure/specialist-combat-quests-cases.ts',
    preset: 'fresh_lumbridge',
    presetConfig: {},
    scriptArgs: [mode, '{bot:s}', '{bot:t}', '{bot:u}'],
    companions: [
        { suffix: 's', preset: 'fresh_lumbridge', presetConfig: tankSupplierPresetConfig(COMBAT_BENCH_MODES[mode].kit) },
        { suffix: 't', preset: 'fresh_lumbridge', presetConfig: tankPostPresetConfig(0) },
        { suffix: 'u', preset: 'fresh_lumbridge', presetConfig: tankPostPresetConfig(2) },
    ],
    timeoutMs: 900_000,
    pass: s => ok(s) && statRe.test(s) && observedTicks(s) <= targetTicks && loggedOutOnce(s),
});

const withMindRunes = (config: SaveConfig): SaveConfig => ({
    ...config,
    inventory: [...(config.inventory ?? []).slice(0, 27), { id: 558, count: 200 }],
});

/** The whole route of the three boards, or its setup alone, on a fresh account with normal swings. */
const normalSwingCase = (key: string, mode: CombatBenchMode, pass: (s: string) => boolean, timeoutMs: number, tankSkills: SaveConfig['skills'] = { ...TANK_SKILLS }): BenchCase => ({
    key,
    script: SELF,
    preset: 'fresh_lumbridge',
    presetConfig: {},
    scriptArgs: [mode, '{bot:s}', '{bot:t}', '{bot:u}'],
    companions: [
        { suffix: 's', preset: 'fresh_lumbridge', presetConfig: tankSupplierPresetConfig(COMBAT_BENCH_MODES[mode].kit, tankSkills) },
        { suffix: 't', preset: 'fresh_lumbridge', presetConfig: tankPostPresetConfig(0, tankSkills) },
        { suffix: 'u', preset: 'fresh_lumbridge', presetConfig: tankPostPresetConfig(2, tankSkills) },
    ],
    timeoutMs,
    pass: s => ok(s) && pass(s),
});

/** The levels of the two owned accounts with Defence 1 and the most Hitpoints. */
const OWNED_DUEL_TANKS = [
    { Attack: 99, Strength: 76, Defence: 1, Hitpoints: 91, Prayer: 53, Magic: 45, Ranged: 1 },
    { Attack: 89, Strength: 90, Defence: 1, Hitpoints: 83, Prayer: 1, Magic: 45, Ranged: 1 },
] as const;
/** The weakest pair that a Defence launch takes. */
export const DEFENCE_DUEL_TANKS = [
    { ...OWNED_DUEL_TANKS[0], Hitpoints: DEFENCE_DUEL_TANK_HITPOINTS },
    { ...OWNED_DUEL_TANKS[1], Hitpoints: DEFENCE_DUEL_TANK_HITPOINTS },
] as const;
const MAXED_TANK = { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99 } as const;
// The accounts own sharks and no manta rays.
const DUEL_TANK_BANK = [{ id: 563, count: 100 }, { id: 2552, count: 50 }, { id: 385, count: 1500 }, ...DUEL_POTION_KIT.map(k => ({ id: k.id, count: k.count * 6 }))];

/** The saves of two duel tanks. The first one is the supplier too. */
export function duelTankSaves(kit: readonly KitSpecItem[], tanks: readonly [SaveConfig['skills'], SaveConfig['skills']] = OWNED_DUEL_TANKS): [SaveConfig, SaveConfig] {
    return [
        { ...tankSupplierPresetConfig(kit, tanks[0]), bank: DUEL_TANK_BANK },
        {
            position: { ...DUEL_TANK_SPOT },
            skills: tanks[1],
            inventory: Array.from({ length: 28 }, () => ({ id: 385, count: 1 })),
            equipment: [],
            bank: DUEL_TANK_BANK,
        },
    ];
}

/** Ranged rank 1 is 4,481 ticks. A launch asks for a margin of 2%. */
const RANGED_LIMIT = 4_391;
/** The boards of `mode` in duels against two tanks. */
const duelCase = (key: string, tanks: readonly [SaveConfig['skills'], SaveConfig['skills']], mode: CombatBenchMode = 'duel-boards', pass: (s: string) => boolean = beatsThreeBoards): BenchCase => ({
    key,
    script: SELF,
    preset: 'fresh_lumbridge',
    presetConfig: {},
    scriptArgs: [mode, '{bot:s}', '{bot:t}'],
    companions: [
        { suffix: 's', preset: 'fresh_lumbridge', presetConfig: duelTankSaves(COMBAT_BENCH_MODES[mode].kit, tanks)[0] },
        { suffix: 't', preset: 'fresh_lumbridge', presetConfig: duelTankSaves(COMBAT_BENCH_MODES[mode].kit, tanks)[1] },
    ],
    timeoutMs: 900_000,
    pass: s => ok(s) && pass(s),
});

/** The whole Slayer run of a new account (scripts/slayer-specialist.ts), to the end of the leg `until`. */
const slayerCase = (key: string, until: 'key' | 'slayer', cuts = false): BenchCase => {
    const base = duelCase(key, OWNED_DUEL_TANKS, 'slayer-melee', s => /RESULT ok Slayer 99 legs=/.test(s) || (until === 'key' && /RESULT ok Slayer legs to key/.test(s)));
    return {
        ...base,
        scriptArgs: [...base.scriptArgs!, `--courier={bot:c}`, `--until=${until}`, ...(cuts ? ['--cuts=1'] : [])],
        // The launch tool takes a run with exactly one RESULT line.
        pass: s => base.pass!(s) && s.match(/^RESULT /gm)?.length === 1 && (!cuts || /^SLAYER_CUTS done=5\/5$/m.test(s)),
        companions: [...base.companions!, { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: {
            position: { x: 3379, z: 3269, level: 0 }, skills: { ...MAXED_TANK },
            inventory: SLAYER_KIT_GIVE.map(k => ({ id: k.certId ?? k.id, count: k.count })), equipment: [], bank: [],
        } }],
    };
};

// The live accounts stand logged out at the Varrock West bank with an empty pack.
const LIVE_STAND = { x: 3185, z: 3440, level: 0 } as const;
/** What the launch asks of each tank, and no more: the food, and the potions on the second tank. */
const LAUNCH_TANK_SAVES: readonly SaveConfig[] = OWNED_DUEL_TANKS.map((skills, i) => ({
    position: { ...LIVE_STAND },
    skills: { ...skills },
    inventory: [],
    equipment: [],
    bank: [
        { id: 385, count: SWING_TANKS.duel.food },
        ...(i === POTION_TANK ? DUEL_POTION_KIT.map(k => ({ id: k.id, count: k.count * swingKitsNeeded(['strength', 'defence', 'hitpoints'], 'duel') })) : []),
    ],
}));
const LAUNCH_ENV = { WEAPON_ID: '1333', SWING_MODE: 'normal', SWING_PLACE: 'duel', NEXT_BOARDS: 'defence,hitpoints', CAP: '14000' } as const;
type LaunchVariant = 'route' | 'cut-tank' | 'cut-specialist' | 'stop';

/** The jobs of tools/specialist-launch.ts: a holder with the kit, and two tanks with the levels and the stock of owned accounts. */
/** The setup of `route` with the ring of dueling out of the chalice room: 1,283, 1,282 and 1,281 ticks on seeds 7, 8 and 9. */
const DUEL_SETUP_LIMIT = 1_310;
const launchCase = (key: string, variant: LaunchVariant): BenchCase => ({
    key,
    script: SELF,
    preset: 'fresh_lumbridge',
    presetConfig: {},
    scriptArgs: [`launch:${variant}`, '{bot:h}', '{bot:s}', '{bot:t}'],
    companions: [
        { suffix: 'h', preset: 'fresh_lumbridge', presetConfig: { position: { ...LIVE_STAND }, skills: { ...MAXED_TANK }, inventory: [], equipment: [], bank: MELEE_PVP_SCIM_KIT.map(k => ({ id: k.id, count: k.count })) } },
        { suffix: 's', preset: 'fresh_lumbridge', presetConfig: LAUNCH_TANK_SAVES[0]! },
        { suffix: 't', preset: 'fresh_lumbridge', presetConfig: LAUNCH_TANK_SAVES[1]! },
    ],
    timeoutMs: 900_000,
    pass: s => ok(s) && (variant === 'stop' ? /\bstopWait=\d+/.test(s)
        : beatsThreeBoards(s) && (variant !== 'route' || Number(/\bsetup=(\d+)/.exec(s)?.[1] ?? Infinity) <= DUEL_SETUP_LIMIT)),
});

/**
 * Repeated visits of Glarial's tomb: how often a guardian (npc 1681) attacks and hits. The combat level stays below 26, as
 * in the route, so the zombies and skeletons attack too and hold the guardians off (single-way combat).
 */
const TOMB_VISIT_TICKS = 2_400;
const TOMB_VISIT_CASE: BenchCase = {
    key: 'extra:tomb-visits',
    script: SELF,
    preset: 'fresh_lumbridge',
    presetConfig: {
        position: { x: 2557, z: 3444, level: 0 },
        skills: { Hitpoints: 30, Prayer: 43, Agility: 99 },
        varps: { 65: 3 },
        equipment: [{ id: 1725, count: 1, slot: 2 }],
        inventory: [{ id: 294, count: 1 }, ...Array.from({ length: 9 }, () => ({ id: 2434, count: 1 })), ...Array.from({ length: 12 }, () => ({ id: 385, count: 1 }))],
    },
    scriptArgs: ['tomb-visits'],
    timeoutMs: 600_000,
    pass: s => ok(s) && loggedOutOnce(s),
};
/** The visit of the strict route: two amulets from the chest, and the coffin from the far side, from the near side, or with waits for a skeleton. */
const STRICT_TOMB_CASES: BenchCase[] = (['far', 'near', 'shield'] as const).map(side => ({ ...TOMB_VISIT_CASE, key: `extra:tomb-visits-strict-${side}`, scriptArgs: ['tomb-visits', side] }));

/** Swings only: the specialist starts at the Keep post, and its first potions come from a tank there. */
const swingProbeCase = (key: string, tankDefence: number, mode: 'swing-probe' | 'swing-killer', minRate: number): BenchCase => {
    const skills = { ...TANK_SKILLS, Defence: tankDefence };
    const carrier: SaveConfig = {
        ...tankPostPresetConfig(0, skills),
        bank: [...TANK_POTION_BANK],
        position: { x: 3155, z: 3923, level: 0 },
        inventory: [...kitToSaveInventory(KEEP_POTION_KIT), { id: 558, count: 200 }, ...Array.from({ length: 5 }, () => ({ id: 391, count: 1 }))],
    };
    return {
        key,
        script: SELF,
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { ...KEEP_SPECIALIST_POST },
            skills: { ...SWING_PROBE_SKILLS },
            inventory: Array.from({ length: 3 }, () => ({ id: 385, count: 1 })),
            equipment: [{ id: SCIMITAR_MELEE_WEAPON_ID, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }],
            bank: [],
        },
        scriptArgs: [mode, '{bot:s}', '{bot:t}', '{bot:u}', ...(mode === 'swing-killer' ? ['{bot:k}'] : [])],
        companions: [
            { suffix: 's', preset: 'fresh_lumbridge', presetConfig: carrier },
            { suffix: 't', preset: 'fresh_lumbridge', presetConfig: withMindRunes(tankPostPresetConfig(0, skills)) },
            { suffix: 'u', preset: 'fresh_lumbridge', presetConfig: withMindRunes(tankPostPresetConfig(2, skills)) },
            ...(mode === 'swing-killer'
                ? [{
                    suffix: 'k',
                    preset: 'fresh_lumbridge' as const,
                    presetConfig: {
                        position: { ...ARDY_LEVER },
                        skills: { ...KILLER_SKILLS },
                        inventory: Array.from({ length: 20 }, () => ({ id: 385, count: 1 })),
                        equipment: [{ id: SCIMITAR_MELEE_WEAPON_ID, count: 1, slot: 3 }],
                        bank: [],
                    },
                }]
                : []),
        ],
        timeoutMs: 600_000,
        pass: s => ok(s) && Number(/\brate=(\d+)/.exec(s.match(/^RESULT .*$/m)?.[0] ?? '')?.[1] ?? 0) >= minRate,
    };
};

const boardAt = (s: string, board: string): number => Number(new RegExp(`^RESULT .*\\b${board}=99@(\\d+)`, 'm').exec(s)?.[1] ?? Number.POSITIVE_INFINITY);
/** 2% under the first place of each live board (4,966 / 7,974 / 17,064 ticks). */
export const THREE_BOARD_LIMITS = { strength: 4759, defence: 6855, hitpoints: 15532 } as const;

/** 2% under the first place of the Defence board (6,995 ticks), for an account that trains Defence first. */
const DEFENCE_FIRST_LIMIT = 6855;

const beatsThreeBoards = (s: string): boolean => Object.entries(THREE_BOARD_LIMITS).every(([b, max]) => boardAt(s, b) <= max);

export const SPECIALIST_COMBAT_QUESTS_CASES: BenchCase[] = [
    normalSwingCase('extra:specialist-setup', 'strength-setup', s => /\bsetupOnly ticks=\d+/.test(s) && observedTicks(s) <= 1700, 600_000),
    normalSwingCase('extra:specialist-three-boards', 'three-boards', beatsThreeBoards, 900_000),
    normalSwingCase('extra:specialist-three-boards-def40', 'three-boards', beatsThreeBoards, 900_000, { ...TANK_SKILLS, Defence: 40 }),
    duelCase('extra:specialist-duel-boards', OWNED_DUEL_TANKS),
    duelCase('extra:specialist-duel-boards-def99', [MAXED_TANK, MAXED_TANK]),
    duelCase('extra:specialist-duel-hitpoints', OWNED_DUEL_TANKS, 'duel-hitpoints', s => boardAt(s, 'strength') <= 4759 && boardAt(s, 'hitpoints') <= 15_532),
    duelCase('extra:specialist-duel-defence', OWNED_DUEL_TANKS, 'duel-defence', s => boardAt(s, 'defence') <= DEFENCE_FIRST_LIMIT),
    duelCase('extra:specialist-duel-defence-def99', [MAXED_TANK, MAXED_TANK], 'duel-defence', s => boardAt(s, 'defence') <= DEFENCE_FIRST_LIMIT),
    duelCase('extra:specialist-duel-ranged', OWNED_DUEL_TANKS, 'ranged-duel', s => Number(/\branged=99@(\d+)/.exec(s)?.[1] ?? Infinity) <= RANGED_LIMIT),
    duelCase('extra:specialist-slayer-melee', OWNED_DUEL_TANKS, 'slayer-melee', s => /\bdefence=60@\d+/.test(s)),
    slayerCase('extra:specialist-slayer-opening', 'key'),
    slayerCase('fighter:specialist-slayer', 'slayer'),
    slayerCase('extra:specialist-slayer-cuts', 'slayer', true),
    launchCase('extra:specialist-launch-duel', 'route'),
    launchCase('extra:specialist-launch-duel-cut-tank', 'cut-tank'),
    launchCase('extra:specialist-launch-duel-cut-specialist', 'cut-specialist'),
    launchCase('extra:specialist-launch-duel-stop', 'stop'),
    TOMB_VISIT_CASE,
    ...STRICT_TOMB_CASES,
    // The plan needs 316 XP a tick at Defence 1 and 286 at Defence 40 when the Strength stage starts.
    swingProbeCase('extra:specialist-swings-def1', 1, 'swing-probe', 280),
    swingProbeCase('extra:specialist-swings-def40', 40, 'swing-probe', 250),
    swingProbeCase('extra:specialist-swings-killer', 1, 'swing-killer', 0),
    {
        key: 'fighter:specialist-hp',
        script: 'scripts/measure/specialist-combat-quests-cases.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {},
        scriptArgs: ['hp', '{bot:s}'],
        companions: [{ suffix: 's', preset: 'fresh_lumbridge', presetConfig: supplierPresetConfig(HP_SPECIALIST_KIT) }],
        timeoutMs: 900_000,
        pass: s => ok(s) && /hitpoints=99\b/.test(s) && observedTicks(s) <= SPECIALIST_TARGETS.hitpoints.targetTicks && loggedOutOnce(s),
    },
    keepPvpCase('fighter:specialist-strength', 'strength', /strength=99\b/, SPECIALIST_TARGETS.strength.targetTicks),
    keepPvpCase('fighter:specialist-defence', 'defence', /defence=99\b/, SPECIALIST_TARGETS.defence.targetTicks),
    keepPvpCase('extra:specialist-attack-pvp', 'attack-pvp', /attack=99\b/, 2554),
    keepPvpCase('extra:specialist-hp-pvp', 'hp-pvp', /hitpoints=99\b/, 5263),
];

async function pumpPrefixed(
    stream: ReadableStream<Uint8Array>,
    prefix: string,
    target: NodeJS.WriteStream,
    onLine?: (line: string) => void,
): Promise<void> {
    const decoder = new TextDecoder();
    let rest = '';
    for await (const chunk of stream) {
        rest += decoder.decode(chunk, { stream: true });
        const lines = rest.split('\n');
        rest = lines.pop() ?? '';
        for (const raw of lines) {
            const line = raw.replace(/\r$/, '');
            target.write(`${prefix}${line}\n`);
            onLine?.(line);
        }
    }
    if (rest.length > 0) {
        const line = rest.replace(/\r$/, '');
        target.write(`${prefix}${line}\n`);
        onLine?.(line);
    }
}

async function runCompanionMain(args: string[]): Promise<void> {
    const [account, specialist, roleRaw, modeRaw, offsetRaw, stopFile] = args;
    if (!account || !specialist || !roleRaw || !modeRaw || !(modeRaw in COMBAT_BENCH_MODES)) {
        throw Error(`usage: --companion <account> <specialist> <supplier|supplier-tank|tank> <mode> <offsetX> <stopFile>`);
    }
    const spec = COMBAT_BENCH_MODES[modeRaw as CombatBenchMode];
    // A tank loses each duel, and that death costs nothing.
    const s = await openBot(account, spec.place === 'duel' ? { continueAfterDeath: true } : {});
    if (roleRaw === 'killer') {
        try {
            await finish([s], true, await runKillerRole(s, specialist, stopFile));
        } catch (e) {
            await finish([s], false, String(e));
        }
        return;
    }
    const role = roleRaw as 'supplier' | 'supplier-tank' | 'tank';
    const owned = (process.env.OWNED_AT_KEEP ?? '').split(',').filter(Boolean);
    const carriesPotions = spec.swingMode === 'normal' && resolveSwingPotions(spec.env.SWING_POTIONS ?? '') && Number(offsetRaw ?? 0) === 1;
    try {
        const res = await runCompanionRole(s, {
            role,
            swingMode: spec.swingMode,
            place: spec.place,
            ...(carriesPotions ? { keepKit: potionKitOf(spec.place ?? 'keep') } : {}),
            ...(owned.length > 0 ? { ownedNames: owned } : {}),
            specialistName: specialist,
            board: spec.board,
            kit: role === 'tank' ? undefined : spec.kit,
            postTileOffsetX: Number(offsetRaw ?? 0),
            stopFile,
            // The practice world runs fast while the specialist plans its walks before the login.
            cap: 60000,
        });
        await finish([s], res.ok, res.detail);
    } catch (e) {
        await finish([s], false, String(e));
    }
}

/** A stranger for the bench: comes through the lever, attacks the specialist for KILLER_STAY_TICKS, then stops. */
async function runKillerRole(s: Session, specialist: string, stopFile: string | undefined): Promise<string> {
    const stop = () => !!stopFile && existsSync(resolve(ROOT, stopFile));
    console.log('COMPANION_READY ' + JSON.stringify({ role: 'killer', name: s.name }));
    for (let i = 0; i < KILLER_DELAY_TICKS && !stop(); i++) await waitTicks(s, 1);
    await pullArdougneLeverToWildy(s, stop);
    const re = exactNameRe(specialist);
    let seen = 0;
    let refused = 0;
    for (let i = 0; i < KILLER_STAY_TICKS && !stop(); i++) {
        const target = (s.sdk.getState()?.nearbyPlayers ?? []).find(p => re.test(p.name ?? ''));
        if (target) {
            seen++;
            if (i % 4 === 0) void s.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' });
        }
        if (gameMessageNow(s, /already under attack|already fighting your opponent/i)) refused++;
        await waitTicks(s, 1);
    }
    return `KILLER seen=${seen} refused=${refused} attackXp=${skillInfo(s, 'Attack').experience}`;
}

const gameMessageNow = (s: Session, re: RegExp): boolean =>
    ((s.sdk.getState()?.gameMessages ?? []) as { text?: string; tick?: number }[]).some(m => re.test(m.text ?? '') && s.tick() - (m.tick ?? -99) <= 0);

async function runTombVisits(bot: string, side?: string): Promise<void> {
    configureSpecialistGuardEnv();
    const s = await openBot(bot);
    const stop = () => s.tick() > TOMB_VISIT_TICKS + 200;
    const pos = () => s.sdk.getState()?.player;
    const { stepAct } = specialistWaterfallSteps(s, stop);
    const pfm = createPfmSustainer(s);
    let visits = 0, hits = 0, damage = 0, lowest = 30, lastHp = 30, ticks = 0, attacks = 0, lastSpot = -1, deadly = 0, spent = 0, most = 0;
    const off = s.onTick(() => {
        const p = pos(), hp = skillInfo(s, 'Hitpoints').level;
        if (p && p.worldZ > 9000) {
            ticks++;
            // roving_mossgiant_impact plays on the player at each attack of a guardian.
            if (p.spotanimId === 339 && lastSpot !== 339) attacks++;
            lastSpot = p.spotanimId;
            const guards = s.sdk.getNearbyNpcs().filter(n => n.id === 1681).map(n => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}/${n.animId ?? -1}`);
            console.log(`TOMB ${visits} ${s.tick()} ${p.worldX},${p.worldZ} hp=${hp} spot=${p.spotanimId} blow=${(s.sdk.getState()?.combatEvents ?? []).filter(e => e.type === 'damage_taken' && e.targetType === 'player').at(-1)?.tick ?? -1} run=${p.runEnergy} pray=${s.sdk.getState()?.prayers?.prayerPoints} ${guards.join(' ')}`);
        }
        if (lastHp - hp >= 10) deadly++;
        if (hp < lastHp) { hits++; damage += lastHp - hp; lowest = Math.min(lowest, hp); }
        lastHp = hp;
    });
    try {
        while (s.tick() < TOMB_VISIT_TICKS) {
            await setPrayerState(s, PROTECT_MELEE_INDEX, true, stop);
            const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0, before = points();
            const shield = side === 'shield' ? await tombShield(s, stop) : null;
            await visitGlarialTomb(s, stop, {
                ...(shield ? { before: (to: 'chest' | 'coffin' | 'ladder') => shield.walk({ chest: TOMB_CHEST_STAND, coffin: TOMB_COFFIN_STAND, ladder: TOMB_LADDER_STAND }[to]) } : {}),
                ...(side ? { coffinStand: { ...(side !== 'far' ? TOMB_COFFIN_STAND : { x: 2542, z: 9810 }), tol: 0 }, atChest: (search: () => Promise<unknown>) => takeSpareAmulet(s, search, stop) } : {}),
                stepAct, pfm: () => pfm(true),
                walkFast: (pts, max, label) => walkWaypoints(s, pts, max, stop, label, { ignoreMeleeHunters: true, ignoreLiveHunters: true, skipGuardWalk: true, onTickExtra: () => pfm(true) }),
                climb: (label, x, z, dir, done) => stepAct(label, async () => {
                    const l = (s.sdk.getState()?.nearbyLocs ?? []).find(k => Math.max(Math.abs(k.x - x), Math.abs(k.z - z)) <= 3 && k.optionsWithIndex.some(o => dir.test(o.text)));
                    if (l) await s.sdk.sendInteractLoc(l.x, l.z, l.id, l.optionsWithIndex.find(o => dir.test(o.text))!.opIndex);
                }, done, 10, 4),
            });
            if (shield) console.log(`TOMB_WAITED ${visits} ${shield.waited()}`);
            visits++;
            // A dose of prayer potion in the visit hides its price.
            if (points() <= before) { spent += before - points(); most = Math.max(most, before - points()); }
            const worn = s.sdk.getEquipment().find(i => i.id === 295);
            if (worn) { await s.bot.unequipItem(worn); await waitTicks(s, 1); }
            for (const id of [295, 296, 229]) for (const item of s.sdk.getInventory().filter(i => i.id === id)) await s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' });
            await waitTicks(s, 2);
        }
        off();
        await finish([s], true, `visits=${visits} tombTicks=${ticks} attacks=${attacks} hits=${hits} deadly=${deadly} damage=${damage} lowest=${lowest} points=${spent} most=${most}`);
    } catch (e) {
        off();
        await finish([s], false, `visits=${visits} ${String(e)}`);
    }
}

/** Swings of a specialist that starts at the Keep. The rate counts from the hand-over of the potions. */
async function runSwingProbe(bot: string): Promise<void> {
    configureSpecialistGuardEnv();
    const tanks = (process.env.PRACTICE_TANKS ?? '').split(',').filter(Boolean);
    const s = await openBot(bot);
    try {
        const opts = { board: 'strength' as const, weaponId: SCIMITAR_MELEE_WEAPON_ID as typeof SCIMITAR_MELEE_WEAPON_ID, targetLevel: 99, tankNames: tanks, supplierName: process.env.PRACTICE_SUPPLIER ?? '', shouldStop: () => s.tick() > 100_000 };
        const first = await runWildyPvpSwings(s, { ...opts, until: r => r.handovers > 0 || r.ticks >= 120 });
        if (first.handovers === 0) throw Error(`no potions from the tank in ${first.ticks} ticks: ${formatSwingReport(first)}`);
        const early = await runWildyPvpSwings(s, { ...opts, until: r => r.ticks >= 200 });
        const rest = await runWildyPvpSwings(s, { ...opts, until: r => r.ticks >= SWING_PROBE_TICKS - 200 });
        await finish([s], true, `rate=${Math.round(early.xp / early.ticks)} restRate=${Math.round(rest.xp / rest.ticks)} str=${skillInfo(s, 'Strength').baseLevel} hp=${skillInfo(s, 'Hitpoints').baseLevel} first=[${formatSwingReport(first)}] early=[${formatSwingReport(early)}] rest=[${formatSwingReport(rest)}]`);
    } catch (e) {
        await finish([s], false, String(e));
    }
}

async function runCoordinatorMain(args: string[]): Promise<void> {
    const option = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
    const [bot, modeRaw, supplier, ...rest] = args.filter(a => !a.startsWith('--'));
    if (!bot || !modeRaw || !supplier || !(modeRaw in COMBAT_BENCH_MODES)) {
        throw Error(`usage: specialist-combat-quests-cases.ts <bot> <${Object.keys(COMBAT_BENCH_MODES).join('|')}> <supplier> [tank...]`);
    }
    const mode = modeRaw as CombatBenchMode;
    const modeSpec = COMBAT_BENCH_MODES[mode];
    const specialistScript = modeSpec.script;
    const isProbe = mode === 'swing-probe' || mode === 'swing-killer';
    const killer = mode === 'swing-killer' ? rest.at(-1) : undefined;
    const tanks = killer ? rest.slice(0, -1) : rest;

    // Remove the bench starter save so the specialist logs into Tutorial Island at playtime=0.
    if (!isProbe) rmSync(playerSavePath(bot), { force: true });

    const stopRel = `.practice/aio-bench/stop-${bot}.flag`;
    const stopAbs = resolve(ROOT, stopRel);
    mkdirSync(dirname(stopAbs), { recursive: true });
    rmSync(stopAbs, { force: true });

    const guardDisabledEnv = {
        FLEE_GUARD: '0',
        DEATH_RECOVERY: '0',
        VALUE_GUARD: '0',
        LOOT_WATCH: '0',
        PRAYER_GUARD: '0',
        EAT_GUARD: '0',
        RANDOM_EVENTS: '0',
    };

    const companionEnv = {
        ...process.env,
        ...guardDisabledEnv,
        STALL_TICKS: '0',
        DEMO_OK: '',
        COORDINATOR_RUN_ID: '',
        ...(modeSpec.swingMode === 'normal' ? { OWNED_AT_KEEP: [bot, supplier, ...tanks].join(',') } : {}),
    };

    type CompanionRole = 'supplier' | 'supplier-tank' | 'tank' | 'killer';
    const specs: { account: string; role: CompanionRole; offsetX: number }[] =
        mode === 'hp'
            ? [{ account: supplier, role: 'supplier', offsetX: 0 }]
            : [
                { account: supplier, role: isProbe ? 'tank' : 'supplier-tank', offsetX: 1 },
                ...tanks.map((t, i) => ({ account: t, role: 'tank' as const, offsetX: i === 0 ? 0 : i + 1 })),
                ...(killer ? [{ account: killer, role: 'killer' as const, offsetX: 0 }] : []),
            ];

    const procs: ReturnType<typeof Bun.spawn>[] = [];
    const pumps: Promise<void>[] = [];

    const spawnCompanion = (c: { account: string; role: CompanionRole; offsetX: number }): Promise<void> => {
        const proc = Bun.spawn(
            [
                'bun',
                resolve(ROOT, 'scripts/measure/specialist-combat-quests-cases.ts'),
                '--companion',
                c.account,
                bot,
                c.role,
                mode,
                String(c.offsetX),
                stopRel,
            ],
            { cwd: ROOT, env: companionEnv, stdout: 'pipe', stderr: 'pipe', windowsHide: true },
        );
        procs.push(proc);

        let resolveReady!: () => void;
        let rejectReady!: (err: Error) => void;
        const readyPromise = new Promise<void>((res, rej) => {
            resolveReady = res;
            rejectReady = rej;
        });
        let ready = false;
        pumps.push(
            pumpPrefixed(proc.stdout as ReadableStream<Uint8Array>, 'COMPANION ', process.stdout, line => {
                if (!ready && line.includes('COMPANION_READY ')) {
                    ready = true;
                    resolveReady();
                }
            }),
            pumpPrefixed(proc.stderr as ReadableStream<Uint8Array>, 'COMPANION_ERR ', process.stderr),
        );
        void proc.exited.then(code => {
            if (!ready) rejectReady(Error(`companion ${c.account} exited (${code}) before COMPANION_READY`));
        });
        return readyPromise;
    };

    // Before the specialist logs in, lockstep can spend the courier's entire wait during route warmup.
    const courier = option('courier');
    let courierStarted = false;
    const startCourier = (line: string) => {
        if (!courier || courierStarted || !/^START |MILESTONE start |^SLAYER_LEG melee RESULT ok/.test(line)) return;
        courierStarted = true;
        const proc = Bun.spawn(['bun', resolve(ROOT, 'scripts/aio-logistics.ts'), 'specialist-supplier', courier, bot, '--kit=slayer', '12000'], {
            cwd: ROOT, env: companionEnv, stdout: 'pipe', stderr: 'pipe', windowsHide: true,
        });
        procs.push(proc);
        pumps.push(pumpPrefixed(proc.stdout as ReadableStream<Uint8Array>, 'COURIER ', process.stdout),
            pumpPrefixed(proc.stderr as ReadableStream<Uint8Array>, 'COURIER_ERR ', process.stderr));
    };

    let specProc: ReturnType<typeof Bun.spawn> | undefined;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            Promise.all(specs.map(spawnCompanion)),
            new Promise<never>((_, rej) => {
                readyTimer = setTimeout(() => rej(Error('companions did not log COMPANION_READY within 60 s')), 60_000);
            }),
        ]);
        clearTimeout(readyTimer);

        const tankEnv = [supplier, ...tanks].join(',');
        const legs = option('until');
        specProc = Bun.spawn(['bun', resolve(ROOT, courier ? 'scripts/slayer-specialist.ts' : specialistScript), ...(isProbe ? ['--probe'] : []), bot], {
            cwd: ROOT,
            env: {
                ...process.env,
                // The legs of the Slayer run set their own environment, and the later ones need their guards.
                ...(courier ? { RANDOM_EVENTS: '0' } : { ...guardDisabledEnv, ...modeSpec.env }),
                ...(courier ? { COURIER: courier, ...(legs ? { SLAYER_UNTIL: legs } : {}) } : {}),
                PRACTICE_SUPPLIER: supplier,
                PRACTICE_TANKS: tankEnv,
                DEMO_OK: '',
                COORDINATOR_RUN_ID: '',
            },
            stdout: 'pipe',
            stderr: 'pipe',
            windowsHide: true,
        });

        const seed = Number(process.env.SIM_SEED ?? process.env.BENCH_SEED ?? 7), pending = option('cuts') ? [...SLAYER_CUTS[(seed + 2) % SLAYER_CUTS.length]!] : [];
        let cuts = 0;
        const outDone = pumpPrefixed(specProc.stdout as ReadableStream<Uint8Array>, '', process.stdout, line => {
            startCourier(line);
            const next = pending[0];
            if (!next || !next.line.test(line)) return;
            pending.shift();
            void Bun.sleep(next.delay ?? 0).then(() => cutConnections(specProc!.pid)).then(n => {
                if (n) cuts++;
                console.log(`SLAYER_CUT after=${next.line.source} sockets=${n}`);
            });
        });
        const errDone = pumpPrefixed(specProc.stderr as ReadableStream<Uint8Array>, '', process.stderr);
        const [specCode] = await Promise.all([specProc.exited, outDone, errDone]);
        if (option('cuts')) console.log(`SLAYER_CUTS done=${cuts}/5`);
        process.exitCode = specCode;
    } finally {
        clearTimeout(readyTimer);
        if (specProc && specProc.exitCode === null) await killTree(specProc.pid).catch(() => {});
        writeFileSync(stopAbs, 'stop\n');
        let stopTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            Promise.allSettled(procs.map(p => p.exited)),
            new Promise<void>(r => { stopTimer = setTimeout(r, 10_000); }),
        ]).finally(() => clearTimeout(stopTimer));
        for (const p of procs) {
            if (p.exitCode === null) await killTree(p.pid).catch(() => {});
        }
        await Promise.allSettled(pumps);
        if (existsSync(stopAbs)) rmSync(stopAbs, { force: true });
    }
}

/** Closes the TCP connections of a process and leaves the process alive (Linux runner). Returns how many it closed. */
async function cutConnections(pid: number): Promise<number> {
    const list = await Bun.$`ss -Htnp state established`.nothrow().text();
    const ports = [...new Set(list.split('\n').filter(l => l.includes(`pid=${pid},`)).map(l => /\S+:(\d+)\s+\S+:\d+/.exec(l)?.[1]).filter((p): p is string => !!p))];
    for (const port of ports) await Bun.$`sudo -n ss -K state established sport = :${port}`.nothrow().quiet();
    return ports.length;
}

/** The duel at which a variant cuts a session or asks for the stop. */
const LAUNCH_EVENT_DUEL = 4;

/** The steps of the Waterfall route in which the specialist loses its connection: two for each seed. */
export const ROUTE_CUTS: readonly string[] = [
    'kit', 'castle wars to almera', 'almera', 'hudon', 'read book', 'talk golrie', 'castle wars to tomb', 'tomb coffin', 'pick up tomb drops',
    'barrel', 'walk hadley to golrie cellar', 'golrie crate', 'drop banned items', 'ledge door', 'giant room', 'pillar 2562,9912 556', 'statue', 'chalice',
];
export const routeCutsOf = (seed: number): [string, string] => {
    const half = ROUTE_CUTS.length / 2, i = seed % half;
    return [ROUTE_CUTS[i]!, ROUTE_CUTS[i + half]!];
};

/**
 * The lines of the Slayer run after which its connection is lost, each with a delay in ms: five for each seed, as many as
 * the launch gate gives back. Seeds 7, 8 and 9 together stop each leg.
 */
export const SLAYER_CUTS: readonly (readonly { line: RegExp; delay?: number }[])[] = [
    [{ line: /DUEL_START n=2 / }, { line: /SLAYER_KIT traded/ }, { line: /MILESTONE axe / }, { line: /MILESTONE jail key / }, { line: /SLAYER_TASK_START /, delay: 5_000 }],
    [{ line: /MILESTONE almera / }, { line: /SLAYER_PRAYER / }, { line: /MILESTONE level30 / }, { line: /MILESTONE 5 / }, { line: /MILESTONE slayer task=/ }],
    [{ line: /MILESTONE duel_arena / }, { line: /SLAYER_LEG lost-city /, delay: 300 }, { line: /MILESTONE dusty key / }, { line: /SLAYER_TASK_START /, delay: 8_000 }, { line: /MILESTONE slayer task=/, delay: 2_000 }],
];

/**
 * Writes the files that the login gate of a launch reads (packages/core/src/specialist-launch.ts), in the folder of the
 * case, and starts the controller process that the gate looks for. Returns the environment of the specialist. The gate is
 * the one of a live launch. Its evidence is not: the case wrote it, and the board comes from PRACTICE_GATE_BOARD.
 */
function openPracticeGate(root: string, bot: string, runId: string, env: Readonly<Record<string, string>>): { env: Record<string, string>; controller: ReturnType<typeof Bun.spawn> } {
    const file = (path: string, data: unknown) => {
        const bytes = JSON.stringify(data);
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), bytes);
        return { path, sha256: sha(bytes) };
    };
    const at = Date.now(), account = bot.toLowerCase(), source = sha(runId);
    const job = { account: bot, script: 'scripts/strength-specialist.ts', enabled: true, env: { ...env, FLEET_RUN_ID: runId } };
    const mission = sha(missionSignature(job));
    const controller = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1e6)', runId], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    file('swarm.json', { maxBots: 1, jobs: [job] });
    file(`.practice/live/fleet-runs/${runId}/owner.json`, { runId, pid: controller.pid, mission, source });
    const bindings = [file(`.practice/specialist-launch/${account}.json`, { requirements: [] }), file('.practice/specialist-launch/hiscores.json', { takenAt: at })];
    file(specialistTokenPath(bot), { version: 2, account, runId, source, mission, at, expiresAt: at + 600_000, runUntil: at + 3_600_000, bindings });
    return { controller, env: { FLEET_RUN_ID: runId, WORKER_RELEASE: source, SWARM_MISSION_HASH: mission, PRACTICE_GATE_ROOT: root, PRACTICE_GATE_BOARD: 'Strength', ROUTE_STEP_LOG: '1' } };
}

/**
 * Plays the jobs that tools/specialist-launch.ts plans, each with its script, arguments and environment. Not covered:
 * the rehearsal receipt, the hiscores and the start by the swarm. The board times come from the save. `cut-specialist`
 * takes the specialist through the login gate and cuts its connection five times: twice in the route, in the first duel,
 * in the middle and in the last duel.
 */
async function runLaunchMain(bot: string, variant: LaunchVariant, holder: string, tanks: readonly string[]): Promise<void> {
    const { planLaunchCompanions } = await import('../specialist-companions');
    rmSync(playerSavePath(bot), { force: true });
    const now = Date.now();
    const root = resolve(ROOT, `.practice/aio-bench/launch-${bot}`);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(join(root, '.practice/live/status'), { recursive: true });
    for (const [i, name] of tanks.entries()) {
        const save = LAUNCH_TANK_SAVES[i]!;
        writeFileSync(join(root, '.practice/live/status', `${name}.json`), JSON.stringify({
            name, server: LIVE_SERVER, at: now, bankAt: now, bank: save.bank, inventory: [],
            skills: Object.entries(save.skills ?? {}).map(([skill, level]) => ({ name: skill, level })),
        }));
    }
    const jobs = planLaunchCompanions({
        root, account: bot, board: 'Strength', holder, tanks: tanks.join(','), env: LAUNCH_ENV, runId: `bench-${bot.toLowerCase()}`, freeGB: freemem() / 2 ** 30, now,
        requirements: MELEE_PVP_SCIM_KIT.map(k => ({ item: k.name, count: k.count, itemId: k.id })),
    });
    console.log(`LAUNCH_JOBS ${JSON.stringify(jobs.map(j => ({ account: j.account, script: j.script, args: j.args, env: j.env })))}`);

    const { STALL_TICKS: _stall, ...inherited } = process.env;
    const procs = new Map<string, ReturnType<typeof Bun.spawn>>();
    const pumps: Promise<void>[] = [];
    const start = (account: string, script: string, args: readonly string[], env: Readonly<Record<string, string>>, prefix: string, onLine?: (line: string) => void, gate: Readonly<Record<string, string>> = {}) => {
        const proc = Bun.spawn(['bun', resolve(ROOT, script), account, ...args], {
            cwd: ROOT, env: { ...inherited, ...env, FLEET_RUN_ID: '', DEMO_OK: '', COORDINATOR_RUN_ID: '', ...gate }, stdout: 'pipe', stderr: 'pipe', windowsHide: true,
        });
        procs.set(account, proc);
        pumps.push(pumpPrefixed(proc.stdout as ReadableStream<Uint8Array>, prefix, process.stdout, onLine), pumpPrefixed(proc.stderr as ReadableStream<Uint8Array>, `${prefix}ERR `, process.stderr));
        return proc;
    };
    const stopFile = resolve(ROOT, `.practice/stop-${bot}`);
    let event = '';
    const seed = Number(process.env.SIM_SEED ?? process.env.BENCH_SEED ?? 7);
    const routeCuts: string[] = variant === 'cut-specialist' ? [...routeCutsOf(seed)] : [];
    const cuts: string[] = [];
    let duels = 0, returns = 0, hpXp = 0, hpGain = 0;
    const cutSpecialist = (where: string) => {
        cuts.push(where);
        event = `cuts=${cuts.length}`;
        console.log(`LAUNCH_EVENT cut-specialist ${where}`);
        void cutConnections(procs.get(bot)!.pid).then(n => console.log(`LAUNCH_CUT sockets=${n}`));
    };
    // The last duel is the one whose Hitpoints XP, at 1.1 times the gain of the duel before it, reaches level 99.
    const specialistCuts = (line: string, duel: RegExpExecArray | null) => {
        const step = /^ROUTE_STEP tick=\S+ (.+)$/.exec(line)?.[1];
        if (step && routeCuts.includes(step)) { routeCuts.splice(routeCuts.indexOf(step), 1); cutSpecialist(`route:${step}`); }
        if (!duel || duel[1] === '0') return;
        duels++;
        const xp = Number(/ hpXp=(\d+)/.exec(line)?.[1] ?? 0);
        hpGain = xp - hpXp;
        hpXp = xp;
        const last = xp + 1.1 * hpGain >= xpForLevel(99);
        if (duels === 1 || duels === 25 || (last && !cuts.some(c => c.startsWith('last')))) cutSpecialist(`${duels === 1 ? 'first' : last ? 'last' : 'middle'}:duel${duels}`);
    };
    let stopWait = -1;
    let tankReturns = 0;
    let loggedOut = false;
    let started = false;
    const onLine = (line: string) => {
        // The bench reads the START line of the case's own account.
        if (!started && /^START /.test(line)) { started = true; console.log(line); }
        const duel = /DUEL_START n=(\d+) tank=(\S+)/.exec(line);
        const waited = /DUEL_STOP_WAIT ticks=(\d+)/.exec(line);
        if (waited) stopWait = Number(waited[1]);
        if (/^LOGOUT logged-out/.test(line)) loggedOut = true;
        if (/^SPECIALIST_RETURN /.test(line)) returns++;
        if (variant === 'cut-specialist') { specialistCuts(line, duel); return; }
        if (!duel || event || Number(duel[1]) < LAUNCH_EVENT_DUEL || variant === 'route') return;
        const potionTank = tanks[POTION_TANK]!;
        // The worst tank to lose is the one with the potions, in the middle of its duel.
        if (variant === 'cut-tank' && duel[2] !== potionTank.toLowerCase()) return;
        event = `${variant}@duel${duel[1]}`;
        console.log(`LAUNCH_EVENT ${event}`);
        if (variant === 'cut-tank') void cutConnections(procs.get(potionTank)!.pid).then(n => console.log(`LAUNCH_CUT sockets=${n}`));
        else writeFileSync(stopFile, 'bench stop in a duel\n');
    };
    const specEnv = { ...LAUNCH_ENV, SUPPLIER: holder, TANKS: tanks.join(',') };
    const gate = variant === 'cut-specialist' ? openPracticeGate(root, bot, `bench-${bot.toLowerCase()}`, specEnv) : null;
    const specialist = () => start(bot, 'scripts/strength-specialist.ts', [], specEnv, 'SPEC ', onLine, gate?.env);
    try {
        rmSync(stopFile, { force: true });
        for (const j of jobs) start(j.account, j.script, j.args, j.env, `${j.account.slice(-1).toUpperCase()} `, line => { if (j.account === tanks[POTION_TANK] && /^TANK_RELOG /.test(line)) tankReturns++; });
        const code = await specialist().exited;
        await Bun.sleep(1_000);
        const save = readPracticeSave(playerSavePath(bot));
        const meta = saveMetaOf(save);
        const board = (skill: string) => `${skill.toLowerCase()}=${save.skills[SKILLS.indexOf(skill)]?.level ?? 0}@${meta?.levelPlaytime?.[SKILLS.indexOf(skill)] ?? 0}`;
        // The tanks leave by themselves when the specialist is gone (DUEL_ABSENT_LIMIT).
        if (variant === 'route') await Promise.race([Promise.all(tanks.map(t => procs.get(t)!.exited)), Bun.sleep(60_000)]);
        const left = tanks.filter(t => procs.get(t)!.exitCode === 0).length;
        const good = variant === 'stop' ? loggedOut && stopWait >= 0 : code === 0 && (variant !== 'cut-specialist' || (cuts.length === 5 && returns === 5)) && (variant !== 'cut-tank' || tankReturns === 1);
        // The bench wants one confirmed logout of the case's own account.
        if (loggedOut) console.log('LOGOUT logged-out');
        console.log(`RESULT ${good ? 'ok' : 'fail'} ${['Strength', 'Defence', 'Hitpoints'].map(board).join(' ')} ticks=${meta?.levelPlaytime?.[SKILLS.indexOf('Hitpoints')] ?? 0} event=${event || 'none'}${stopWait >= 0 ? ` stopWait=${stopWait}` : ''} tankReturns=${tankReturns} code=${code} loggedOut=${loggedOut} tanksLeft=${left}`);
        process.exitCode = good ? 0 : 1;
    } finally {
        if (gate) await killTree(gate.controller.pid).catch(() => {});
        for (const p of procs.values()) if (p.exitCode === null) await killTree(p.pid).catch(() => {});
        await Promise.allSettled(pumps);
        rmSync(stopFile, { force: true });
        rmSync(root, { recursive: true, force: true });
    }
}

const REHEARSE_GUARD_ENV: Record<string, string> = {
    FLEE_GUARD: '0',
    DEATH_RECOVERY: '0',
    VALUE_GUARD: '0',
    LOOT_WATCH: '0',
    PRAYER_GUARD: '0',
    EAT_GUARD: '0',
    RANDOM_EVENTS: '0',
    STALL_TICKS: '0',
};

function makeCombatPvpRehearsalSegment(opts: {
    specialist: string;
    id: string;
    script: string;
    env: Record<string, string>;
    mode: CombatBenchMode;
    skill: 'Attack' | 'Defence' | 'Strength' | 'Hitpoints' | 'Ranged';
    planTicks: number;
    planSource: string;
    rangedTank?: boolean;
}) {
    const kit = COMBAT_BENCH_MODES[opts.mode].kit;
    const supSkills = opts.rangedTank ? RANGED_TANK_SKILLS : undefined;
    const midSkills = opts.rangedTank ? RANGED_MID_TANK_SKILLS : undefined;
    return {
        specialist: opts.specialist,
        id: opts.id,
        start: { fresh: true as const },
        script: opts.script,
        env: opts.env,
        suppliers: [
            {
                script: 'scripts/measure/specialist-combat-quests-cases.ts',
                args: ['--companion', '{ACTOR}', 'supplier-tank', opts.mode, '1'],
                env: { ...REHEARSE_GUARD_ENV },
                save: tankSupplierPresetConfig(kit, supSkills),
            },
            {
                script: 'scripts/measure/specialist-combat-quests-cases.ts',
                args: ['--companion', '{ACTOR}', 'tank', opts.mode, '0'],
                env: { ...REHEARSE_GUARD_ENV },
                save: tankPostPresetConfig(0, midSkills),
            },
            {
                script: 'scripts/measure/specialist-combat-quests-cases.ts',
                args: ['--companion', '{ACTOR}', 'tank', opts.mode, '2'],
                env: { ...REHEARSE_GUARD_ENV },
                save: tankPostPresetConfig(2),
            },
        ],
        plan: { ticks: opts.planTicks, source: opts.planSource },
        expect: { skills: { [opts.skill]: 99 } },
        timeoutMs: 900_000,
    };
}

export function buildCombatSpecialistRehearsalSegment(
    accountRaw: string,
    opts?: { planTicks?: number; env?: Record<string, string> },
) {
    const key = accountRaw.trim().toLowerCase();
    const override = opts?.planTicks;
    const extraEnv = opts?.env ?? {};
    if (key === 'hiltsdeep') {
        return makeCombatPvpRehearsalSegment({
            specialist: 'HiltsDeep',
            id: 'hiltsdeep-attack',
            script: 'scripts/attack-specialist.ts',
            env: { CAP: '5000', VARIANT: 'pvp', ...extraEnv },
            mode: 'attack-pvp',
            skill: 'Attack',
            planTicks: override ?? 1972,
            planSource: 'Waterfall + 1-tick Rune 2h relog Keep PvP (<=2554t vs #1 2607t)',
        });
    }
    if (key === 'fullblooded') {
        return makeCombatPvpRehearsalSegment({
            specialist: 'FullBlooded',
            id: 'fullblooded-hitpoints',
            script: 'scripts/hp-specialist.ts',
            env: { CAP: '6000', HP_MODE: 'pvp', ...extraEnv },
            mode: 'hp-pvp',
            skill: 'Hitpoints',
            planTicks: override ?? 3420,
            planSource: 'Waterfall + 1-tick Rune 2h relog Keep PvP (<=5263t vs #1 5371t)',
        });
    }
    if (key === 'bigswinger') {
        return makeCombatPvpRehearsalSegment({
            specialist: 'BigSwinger',
            id: 'bigswinger-strength',
            script: 'scripts/strength-specialist.ts',
            env: { CAP: '6000', ...extraEnv },
            mode: 'strength',
            skill: 'Strength',
            planTicks: override ?? 1910,
            planSource: 'Waterfall + 1-tick Rune 2h relog Keep PvP (<=3222t vs #1 3288t)',
        });
    }
    if (key === 'rocksolid') {
        return makeCombatPvpRehearsalSegment({
            specialist: 'RockSolid',
            id: 'rocksolid-defence',
            script: 'scripts/defence-specialist.ts',
            env: { CAP: '7500', ...extraEnv },
            mode: 'defence',
            skill: 'Defence',
            planTicks: override ?? 2294,
            planSource: 'Waterfall + 1-tick Rune 2h relog Keep PvP (<=3937t vs #1 4018t)',
        });
    }
    if (key === 'shaftshooter') {
        return makeCombatPvpRehearsalSegment({
            specialist: 'Shaftshooter',
            id: 'shaftshooter-ranged',
            script: 'scripts/ranged-specialist.ts',
            env: { CAP: '2500', VARIANT: 'pvp-glory', ...extraEnv },
            mode: 'ranged-pvp-glory',
            skill: 'Ranged',
            planTicks: override ?? 1450,
            planSource: '15-slot Glory/Yew shortbow/MSB Keep PvP (<=1663t vs #1 1697t)',
            rangedTank: true,
        });
    }
    throw Error(`unknown combat specialist account "${accountRaw}" (expected HiltsDeep, FullBlooded, BigSwinger, RockSolid, Shaftshooter)`);
}

async function runRehearseMain(args: string[]): Promise<void> {
    const accounts: string[] = [];
    let planTicks: number | undefined;
    let runs = 1;
    const env: Record<string, string> = {};
    const parseRuns = (raw: string | undefined) => {
        const n = Number(raw);
        if (!Number.isSafeInteger(n) || n < 1) throw Error(`usage: --runs requires a positive integer (got "${raw ?? ''}")`);
        return n;
    };
    const parseEnvSpec = (raw: string) => {
        const m = /^([A-Z][A-Z0-9_]*)=([\w.,:+@\/-]*)$/.exec(raw);
        if (!m) throw Error(`usage: --env needs KEY=VALUE (got "${raw}")`);
        env[m[1]!] = m[2]!;
    };
    for (let i = 0; i < args.length; i++) {
        const a = args[i]!;
        if (a === '--all') {
            accounts.push('FullBlooded', 'BigSwinger', 'RockSolid');
        } else if (a.startsWith('--plan-ticks=')) {
            planTicks = Number(a.slice('--plan-ticks='.length));
        } else if (a === '--plan-ticks') {
            planTicks = Number(args[++i]);
        } else if (a.startsWith('--runs=')) {
            runs = parseRuns(a.slice('--runs='.length));
        } else if (a === '--runs') {
            runs = parseRuns(args[++i]);
        } else if (a.startsWith('--env=')) {
            parseEnvSpec(a.slice('--env='.length));
        } else if (a === '--env') {
            parseEnvSpec(args[++i] ?? '');
        } else if (!a.startsWith('-')) {
            accounts.push(a);
        }
    }
    if (accounts.length === 0) throw Error('usage: specialist-combat-quests-cases.ts --rehearse <FullBlooded|BigSwinger|RockSolid|--all> [--plan-ticks=<n>] [--runs=<n>] [--env KEY=VALUE]');

    const engineDir = join(ROOT, 'vendor', 'rs-sdk', 'server', 'engine');
    if (!existsSync(join(engineDir, 'data', 'pack', 'server', 'script.dat'))) {
        const built = Bun.spawnSync(['bun', 'run', 'build'], { cwd: engineDir, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
        if (built.exitCode !== 0) throw Error(`engine asset build failed (${built.exitCode})`);
    }

    const baseOut = join(ROOT, '.practice', 'hosted-rehearse');
    mkdirSync(baseOut, { recursive: true });
    let allOk = true;
    for (const acc of accounts) {
        const seg = buildCombatSpecialistRehearsalSegment(acc, { planTicks, env });
        const segFile = join(baseOut, `${seg.specialist.toLowerCase()}.segment.json`);
        writeFileSync(segFile, JSON.stringify(seg, null, 2) + '\n');
        for (let runIdx = 1; runIdx <= runs; runIdx++) {
            const suffix = runs > 1 ? `-r${runIdx}` : '';
            const outRel = `.practice/hosted-rehearse/${seg.specialist.toLowerCase()}${suffix}`;
            const outAbs = resolve(ROOT, outRel);
            rmSync(outAbs, { recursive: true, force: true });
            const proc = Bun.spawn(['bun', 'packages/practice/src/rehearse.ts', '--specialist', segFile, '--start', '--out', outRel], {
                cwd: ROOT,
                stdout: 'inherit',
                stderr: 'inherit',
                windowsHide: true,
            });
            const code = await proc.exited;
            const reportPath = join(outAbs, `${seg.id}.json`);
            const receiptPath = join(outAbs, `${seg.id}.receipt.json`);
            const report = existsSync(reportPath) ? (JSON.parse(readFileSync(reportPath, 'utf8')) as RehearsalReport) : null;
            const receipt = existsSync(receiptPath) ? (JSON.parse(readFileSync(receiptPath, 'utf8')) as { endPlaytime?: number; boardTicks?: Record<string, number> }) : null;
            let boardTicks = receipt?.boardTicks ?? null;
            let endPlaytime = receipt?.endPlaytime ?? null;
            const board = Object.keys(seg.expect.skills)[0]!;
            if (!receipt && report?.account) {
                try {
                    const c = scoredClock(readFileSync(playerSavePath(report.account)), board);
                    boardTicks = { [board]: c.boardTick };
                    endPlaytime = c.endPlaytime;
                } catch { /* no save */ }
            }
            console.log('COMBAT_REHEARSAL_SUMMARY ' + JSON.stringify({
                account: seg.specialist,
                run: runIdx,
                runs,
                board,
                code,
                ok: report?.ok === true,
                wholeClock: report?.checks?.wholeClock === true,
                planTicks: seg.plan.ticks,
                ticks: report?.ticks ?? null,
                checks: report?.checks ?? null,
                boardTicks,
                endPlaytime,
                scope: report?.scope ?? null,
                outDir: relative(ROOT, outAbs).replaceAll('\\', '/'),
            }));
            if (code !== 0 || report?.ok !== true || report?.checks?.wholeClock !== true) {
                allOk = false;
                const logPath = join(outAbs, `${seg.id}.log`);
                if (existsSync(logPath)) {
                    console.log(`--- ${seg.id}${suffix}.log tail ---\n` + readFileSync(logPath, 'utf8').split(/\r?\n/).slice(-50).join('\n'));
                }
            }
        }
    }
    if (!allOk) process.exitCode = 1;
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const entry = args[0] === '--companion'
        ? runCompanionMain(args.slice(1))
        : args[0] === '--probe'
            ? runSwingProbe(args[1]!)
        : args[1] === 'tomb-visits'
            ? runTombVisits(args[0]!, args[2])
        : args[1] === '--companion'
            ? runCompanionMain([args[0]!, ...args.slice(2)])
            : args[0] === '--rehearse'
                ? runRehearseMain(args.slice(1))
                : args[1]?.startsWith('launch:')
                    ? runLaunchMain(args[0]!, args[1].slice('launch:'.length) as LaunchVariant, args[2]!, args.slice(3))
                    : runCoordinatorMain(args);
    entry.catch(err => {
        console.log(`RESULT fail ${String(err instanceof Error ? err.message : err)}`);
        process.exit(1);
    });
}

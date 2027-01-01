// Bench cases for the fresh-clock gathering specialists, with the helper in process and with an external supplier.
import type { BenchCase } from './bench-case-types';
import { PRESETS, type SaveConfig } from '../../packages/practice/src/presets';
import { STRICT_SWEEP_CASE_ENV } from './quest-sweep-cases';
import { COOKING_SPECIALIST_SUPPLIES } from '../cooking-specialist';
import { buildFiremakingSupplierConfigs } from '../firemaking-specialist';
import { buildJogreHelperSaves } from '../firemaking-jogre';
import { FLETCHING_SPECIALIST_SUPPLIES } from '../fletching-specialist';
import { tightSupplies, TIGHT_KINDS } from './fletching-ticks';
import { FISHING_SPECIALIST_SUPPLIES } from '../fishing-specialist';
import { BEAR_POST, FISHING_CASTER_MAGIC, FISHING_CASTER_RUNES, FISHING_CREW_SUPPLIES } from '../../packages/workers/src/logistics/fishing-crew';
import { MINING_BEAT_SUPPLIES, MINING_SPECIALIST_SUPPLIES, MINING_SPECIALIST_LIVE_SUPPLIES } from '../mining-specialist';
import { THIEVING_SPECIALIST_SUPPLIES, THIEVING_SPECIALIST_LIVE_SUPPLIES } from '../thieving-specialist';
import { KNOCKOUT_THIEF_KIT } from '../thieving-knockout-specialist';
import { WOODCUTTING_SPECIALIST_SUPPLIES } from '../woodcutting-specialist';
import { OAK_BEAT_SUPPLIES } from '../woodcutting-oak-beat';
import { OAK_THROWER_POST } from '../../packages/workers/src/gather/oak-plan';
import { OAK_THROWER_KIT } from '../../packages/workers/src/logistics/specialist-supply';
import { CASTER_KIT } from '../../packages/workers/src/gather/iron-beat-run';

const STACKABLE_SUPPLY_IDS = new Set([53, 39, 40, 41, 42, 43, 44, 313, 314, 556, 558, 864, 995, 1996]);

export function expandSupplyInventory(counts: Readonly<Record<number, number>>): { id: number; count: number }[] {
    const items: { id: number; count: number }[] = [];
    for (const [idText, qty] of Object.entries(counts)) {
        const id = Number(idText);
        if (STACKABLE_SUPPLY_IDS.has(id)) {
            items.push({ id, count: qty });
        } else {
            for (let i = 0; i < qty; i++) items.push({ id, count: 1 });
        }
    }
    return items;
}

const FRESH_TUTORIAL_START: SaveConfig = {
    position: { x: 3094, z: 3106, level: 0 },
    varps: { 281: 0 },
};

const helperBesideLumbridge = (supplies: Readonly<Record<number, number>>): SaveConfig => ({
    position: { x: 3223, z: 3222, level: 0 },
    inventory: expandSupplyInventory(supplies),
});

const specialistPass = (stdout: string): boolean =>
    /^LOGOUT (?:logged-out\s*)+$/m.test(stdout)
    && /^RESULT ok .*?\blevel=99\b/m.test(stdout)
    && !/^RESULT fail\b/m.test(stdout);

/** The Jogre bone route of Firemaking, and its timer on 12 logs without helpers. */
export const FIREMAKING_JOGRE_CASES: BenchCase[] = [
    {
        key: 'skiller:firemaking:jogre',
        script: 'scripts/firemaking-jogre.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: [[...'bcdefghi'].map(x => `{bot:${x}}`).join(',')],
        companions: buildJogreHelperSaves().map((presetConfig, i) => ({ suffix: 'bcdefghi'[i]!, preset: 'fresh_lumbridge', presetConfig })),
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'extra:fm-jogre-cadence',
        script: 'scripts/measure/fm-jogre-cadence.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 3228, z: 3254, level: 0 },
            skills: { Firemaking: 75 },
            inventory: expandSupplyInventory({ 590: 1, 1513: 12, 3125: 14 }),
        },
        scriptArgs: [],
        pass: stdout => /^RESULT ok done logs=12 jogre=7\b/m.test(stdout),
        timeoutMs: 180_000,
        output: /\bticks=(\d+)/,
    },
];

/** One new Iron Man account to Crafting 99: Sheep Shearer, then the emeralds that a helper sells into the gem shop of Al Kharid. "-short" starts at the trader with Crafting 25, and "-wool" on the road to Fred with the 20 balls of wool. "-shut" starts in the side room of his house, with its door shut between the two. */
export const IRON_GEM_CASES: BenchCase[] = (['', '-late', '-short', '-wool', '-shut'] as const).map((kind): BenchCase => ({
    key: `extra:iron-crafting-gems${kind}`,
    script: 'scripts/iron-crafting-gems.ts',
    preset: 'fresh_lumbridge',
    presetConfig: kind === '-short' ? {
        position: { x: 3287, z: 3211, level: 0 },
        skills: { Crafting: 25 },
        inventory: [{ id: 1755, count: 1 }, { id: 995, count: 60 }],
    } : kind === '-wool' || kind === '-shut' ? {
        position: kind === '-wool' ? { x: 3209, z: 3259, level: 0 } : { x: 3186, z: 3273, level: 0 },
        skills: { Crafting: 11 },
        inventory: [{ id: 1755, count: 1 }, { id: 995, count: 17 }, { id: 1759, count: 20 }],
    } : FRESH_TUTORIAL_START,
    scriptArgs: ['HELPER={bot:g}', 'TRACE=3000'],
    companions: [{
        suffix: 'g', preset: 'fresh_lumbridge',
        presetConfig: { position: { x: 3288, z: 3211, level: 0 }, inventory: [{ id: 1622, count: 650 }, { id: 1624, count: 3 }, { id: 995, count: 5000 }] },
    }],
    engineEnv: { SIM_LIVE_CROWD: '1', ...(kind === '-late' ? { SIM_LATE_CLICKS: '1' } : {}) },
    offlineWait: true,
    pass: specialistPass,
    timeoutMs: 900_000,
    output: /\bticks=(\d+)/,
}));

// One Iron Man account alone at the oaks south of Falador.
export const IRON_WOOD_CASES: BenchCase[] = [
    ...(['', '-late', '-retry', '-alone'] as const).map((kind): BenchCase => ({
        // "-retry" ends the first lure after 20 ticks and "-alone" both, as when another player kills the rat.
        // Oaks south of Falador, played by one Iron Man with a rat that sets the rolls (rat-oaks.ts): the lure and 150 rolls from Woodcutting 50.
        key: `extra:rat-oaks-short${kind}`,
        script: 'scripts/measure/rat-oaks.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 3030, z: 3288, level: 0 },
            skills: { Woodcutting: 50 },
            inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 25 }],
        },
        scriptArgs: ['ROLLS=150', 'CAP=1100', 'BEAT_TRACE=1000', ...(kind === '-retry' ? ['LURE_LIMITS=20,200'] : kind === '-alone' ? ['LURE_LIMITS=20,20'] : [])],
        engineEnv: { SIM_LIVE_CROWD: '1', ...(kind === '-late' ? { SIM_LATE_CLICKS: '1' } : {}) },
        pass: stdout => /^RESULT ok /m.test(stdout),
        timeoutMs: 600_000,
        output: /\bbeatTicks=(\d+)/,
    })),
    ...(['', '-late', '-axe', '-resume'] as const).map((kind): BenchCase => ({
        // The whole Woodcutting run of a new Iron Man account alone. "-axe" stops with the steel axe in the pack. "-resume" starts at the
        // oaks with Woodcutting 97, as after a lost connection.
        key: `extra:iron-woodcutting-solo${kind}`,
        script: 'scripts/iron-woodcutting-solo.ts',
        preset: 'fresh_lumbridge',
        presetConfig: kind === '-resume' ? {
            position: { x: 3003, z: 3312, level: 0 }, skills: { Woodcutting: 97, Fletching: 17 },
            inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 24 }],
        } : FRESH_TUTORIAL_START,
        scriptArgs: ['TRACE=6000', ...(kind === '-axe' ? ['UNTIL=axe', 'CAP=1500'] : [])],
        engineEnv: { SIM_LIVE_CROWD: '1', ...(kind === '-late' ? { SIM_LATE_CLICKS: '1' } : {}) },
        solo: true,
        pass: kind === '-axe' ? stdout => /^RESULT ok /m.test(stdout) : specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    })),
    ...(['', '-late', '-resume'] as const).map((kind): BenchCase => ({
        // The same account for Fletching 99: the oak logs become longbows at the trees. scripts/measure/oak-bow-model.ts plays the
        // plan with no engine, in seconds. "-resume" is a second start at the oaks with no arrows left.
        key: `extra:iron-fletching-solo${kind}`,
        script: 'scripts/iron-woodcutting-solo.ts',
        preset: 'fresh_lumbridge',
        presetConfig: kind === '-resume' ? {
            position: { x: 3003, z: 3312, level: 0 }, skills: { Woodcutting: 82, Fletching: 75 },
            inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 841, count: 1 }],
        } : FRESH_TUTORIAL_START,
        scriptArgs: ['BOARD=fletching', 'CAP=12000', ...(kind === '-resume' ? ['TRACE=400'] : [])],
        engineEnv: { SIM_LIVE_CROWD: '1', ...(kind !== '' ? { SIM_LATE_CLICKS: '1' } : {}) },
        solo: true,
        pass: stdout => /^RESULT ok .* fletching=99 /m.test(stdout),
        timeoutMs: 900_000,
        output: /\bticks=(\d+)/,
    })),
];

// One Iron Man account alone on the logs of the top floor of Lumbridge castle (castle-fire.ts).
export const IRON_FIRE_CASES: BenchCase[] = [
    ...(['-short', '', '-late'] as const).map((kind): BenchCase => ({
        // "-short" plays twelve rounds from Firemaking 50. The others play the whole run of a new account.
        key: kind === '-short' ? 'extra:castle-fire-short' : `extra:iron-firemaking-solo${kind}`,
        script: 'scripts/iron-firemaking-solo.ts',
        preset: 'fresh_lumbridge',
        presetConfig: kind === '-short' ? { position: { x: 3206, z: 3224, level: 2 }, skills: { Firemaking: 50 }, inventory: [{ id: 590, count: 1 }] } : FRESH_TUTORIAL_START,
        scriptArgs: kind === '-short' ? ['ROUNDS=12', 'CAP=600'] : ['CAP=8000'],
        engineEnv: { SIM_LIVE_CROWD: '1', ...(kind === '-late' ? { SIM_LATE_CLICKS: '1' } : {}) },
        offlineWait: true,
        solo: true,
        pass: kind === '-short' ? stdout => /^RESULT ok /m.test(stdout) : specialistPass,
        timeoutMs: 3_600_000,
        output: /\bscored=(\d+)/,
    })),
];

export const FLETCHING_TIMING_CASES: BenchCase[] = [
    ...TIGHT_KINDS.map((kind): BenchCase => ({
        key: `extra:fletching-tight-${kind}`,
        script: 'scripts/measure/fletching-ticks.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', String(kind)],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(tightSupplies(kind)) }],
        pass: out => kind === 'probe' ? /^RESULT ok probe$/m.test(out) && /^PROBE T2 pickup:/m.test(out) : specialistPass(out),
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    })),
];

export const SPECIALIST_GATHERING_CASES: BenchCase[] = [
    {
        key: 'skiller:fletching:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['fletching', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(FLETCHING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'skiller:fishing:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['fishing', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(FISHING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'skiller:mining:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['mining', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(MINING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'skiller:thieving:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['thieving', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(THIEVING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\btotalTicks=(\d+)/,
    },
    {
        key: 'skiller:cooking:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['cooking', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(COOKING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'skiller:firemaking:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['firemaking', 'specialist', '{bot:b}', '{bot:c}'],
        companions: buildFiremakingSupplierConfigs().map((cfg, idx) => ({
            suffix: idx === 0 ? 'b' : 'c',
            preset: 'fresh_lumbridge',
            presetConfig: { position: cfg.position, inventory: cfg.inventory, bank: cfg.bank },
        })),
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'skiller:woodcutting:specialist',
        script: 'scripts/aio-skiller.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['woodcutting', 'specialist', '{bot:b}'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(WOODCUTTING_SPECIALIST_SUPPLIES) }],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
];

/** The helper of the oaks as `companion-thrower.ts --prepare` leaves it. */
export const OAK_THROWER: SaveConfig = {
    position: { ...OAK_THROWER_POST, level: 0 }, skills: { Prayer: 40 },
    inventory: [{ id: 864, count: 1_400 }, { id: 1059, count: 1 }, { id: 1059, count: 1 }],
};

// The same routes (plus live-stockable variants) with the kit held by a separate supplier process (scripts/aio-logistics.ts gathering-supplier).
const externalCase = (skill: string, supplies: Readonly<Record<number, number>>, output: RegExp, live = false): BenchCase => ({
    key: `extra:specialist-${skill}${live ? '-live' : ''}`,
    script: 'scripts/measure/specialist-bench.ts',
    preset: 'fresh_lumbridge',
    presetConfig: FRESH_TUTORIAL_START,
    companions: [{ suffix: 's', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(supplies) }],
    scriptArgs: ['{bot:s}', `scripts/${skill}-specialist.ts`, '--supplier-role=gathering-supplier', ...(live ? ['LIVE=1'] : [])],
    pass: specialistPass,
    timeoutMs: 600_000,
    output,
});

/** The helper of the iron mine as `companion-caster.ts --prepare` leaves it: no monster hunts it (iron-beat-run.ts settleCaster). */
export const QUIET_CASTER: SaveConfig = {
    position: { x: 3130, z: 3771, level: 0 },
    inventory: expandSupplyInventory(CASTER_KIT),
    quiet: [{ x: 3112, z: 3767 }, { x: 3123, z: 3771 }],
};

export const SPECIALIST_GATHERING_EXTERNAL_CASES: BenchCase[] = [
    externalCase('fletching', FLETCHING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/),
    externalCase('fishing', FISHING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/),
    {
        // Fishing 1 to 99 with a supplier, a caster of Teleother and a guard (scripts/fishing-specialist.ts runWithCrew).
        key: 'extra:specialist-fishing-crew',
        script: 'scripts/fishing-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'CASTER={bot:c}', 'GUARD={bot:g}'],
        companions: [
            { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(FISHING_CREW_SUPPLIES) },
            { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: {
                position: { x: 3222, z: 3223, level: 0 }, skills: { Magic: FISHING_CASTER_MAGIC }, inventory: expandSupplyInventory(FISHING_CASTER_RUNES),
            } },
            { suffix: 'g', preset: 'fresh_lumbridge', presetConfig: {
                position: { ...BEAR_POST, level: 0 }, skills: { Attack: 90, Strength: 90, Defence: 60, Hitpoints: 90 },
                equipment: [{ id: 1333, count: 1, slot: 3 }], inventory: [],
            } },
        ],
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    externalCase('mining', MINING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/),
    externalCase('mining', MINING_SPECIALIST_LIVE_SUPPLIES, /\bticks=(\d+)/, true),
    externalCase('thieving', THIEVING_SPECIALIST_SUPPLIES, /\btotalTicks=(\d+)/),
    externalCase('thieving', THIEVING_SPECIALIST_LIVE_SUPPLIES, /\btotalTicks=(\d+)/, true),
    {
        key: 'extra:thieving-specialist-resume',
        script: 'scripts/thieving-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 2621, z: 3293, level: 0 },
            skills: { Thieving: 12 },
            inventory: Array.from({ length: 27 }, () => ({ id: 1897, count: 1 })),
        },
        scriptArgs: ['RESUME=1', 'LIVE=1', 'CAP=1850'],
        pass: stdout => {
            if (!specialistPass(stdout)) return false;
            const m = /\btotalTicks=(\d+)/.exec(stdout);
            return !!m && Number(m[1]) <= 1850;
        },
        timeoutMs: 600_000,
        output: /\btotalTicks=(\d+)/,
    },
    externalCase('cooking', COOKING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/),
    externalCase('cooking', COOKING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/, true),
    externalCase('woodcutting', WOODCUTTING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/),
    externalCase('woodcutting', WOODCUTTING_SPECIALIST_SUPPLIES, /\bticks=(\d+)/, true),
    // The whole route of a new account: OAK_BEAT=1 of woodcutting-specialist.ts. "late" plays it with the late clicks of the live line.
    ...['', '-late'].map((late): BenchCase => ({
        key: `extra:specialist-woodcutting-oaks${late}`,
        script: 'scripts/woodcutting-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'OAK_BEAT=1', 'CAP=3200', 'THROWER={bot:c}', 'BEAT_TRACE=3200'],
        companions: [
            { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(OAK_BEAT_SUPPLIES) },
            { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: OAK_THROWER },
        ],
        engineEnv: { SIM_LIVE_CROWD: '1', ...(late ? { SIM_LATE_CLICKS: 'live' } : {}) },
        pass: specialistPass,
        timeoutMs: 900_000,
        output: /\bticks=(\d+)/,
    })),
    {
        key: 'extra:oak-thrower-prepare',
        script: 'scripts/measure/specialist-bench.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        companions: [{ suffix: 's', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(Object.fromEntries(OAK_THROWER_KIT.map(i => [i.id, i.count]))) }],
        scriptArgs: ['{bot:s}', 'scripts/companion-thrower.ts', '--prepare', 'SUPPLIER_KIT=oak-thrower'],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok helper ready/m.test(stdout),
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        // Oaks in the low Wilderness with a helper that throws knives (oak-beat.ts): 120 rolls from Woodcutting 62 prove the timer.
        key: 'extra:wood-knife-beat-short',
        script: 'scripts/measure/wood-knife-beat.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 3010, z: 3537, level: 0 },
            skills: { Prayer: 40, Woodcutting: 62 },
            inventory: expandSupplyInventory({ 1359: 1, 946: 1, 1511: 1, 841: 1, 1059: 2, 544: 1, 542: 1, 1712: 1, 2434: 7 }),
        },
        scriptArgs: ['{bot:b}', 'ROLLS=120', 'CAP=400', 'BEAT_TRACE=400'],
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: OAK_THROWER }],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok /m.test(stdout),
        timeoutMs: 600_000,
        output: /\bbeatTicks=(\d+)/,
    },
    ...(['hits', 'knife'] as const).map((mode): BenchCase => ({
        // Iron at the hobgoblin mine from Mining 64 with the player count of the live server. "hits": a fresh helper in full bronze splashes one spell for each second rock.
        key: `extra:mining-iron-beat-${mode}`,
        script: 'scripts/measure/iron-player-beat.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 3087, z: 3496, level: 0 },
            skills: { Mining: 64 },
            inventory: expandSupplyInventory({ 1275: 1, 946: 1, 1511: 1, 841: 1 }),
        },
        scriptArgs: ['{bot:b}', 'BEAT_TRACE=700', ...(mode === 'knife' ? ['HITS=0'] : [])],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: QUIET_CASTER,
        }],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok /m.test(stdout),
        timeoutMs: 600_000,
        output: /\brate=([\d.]+)/,
    })),
    ...(['', '-start'] as const).map((kind): BenchCase => ({
        // The whole Mining run of a new Iron Man account alone. "-start" stops at the first iron rock.
        key: `extra:iron-mining-solo${kind}`,
        solo: true,
        script: 'scripts/iron-mining-solo.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['TRACE=6000', ...(kind === '-start' ? ['UNTIL=iron', 'CAP=1500'] : [])],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok /m.test(stdout),
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    })),
    ...([
        // The same run after a lost login: on the boat to Karamja, at Brimhaven with the kit, and in the iron mine.
        ['deck', { x: 2956, z: 3143, level: 1 }, { 1265: 1, 1351: 1, 1511: 1, 995: 41 }, 1],
        ['brimhaven', { x: 2772, z: 3226, level: 0 }, { 1265: 1, 1511: 1, 946: 1, 995: 41 }, 1],
        ['mine', { x: 2603, z: 3235, level: 0 }, { 1265: 1, 1511: 1, 946: 1, 440: 9 }, 90],
    ] as const).map(([place, position, items, mining]): BenchCase => ({
        key: `extra:iron-mining-again-${place}`,
        solo: true,
        script: 'scripts/iron-mining-solo.ts',
        preset: 'fresh_lumbridge',
        presetConfig: { position, skills: { Mining: mining }, inventory: expandSupplyInventory(items) },
        scriptArgs: place === 'mine' ? ['CAP=3000'] : ['UNTIL=iron', 'CAP=1500'],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok /m.test(stdout),
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    })),
    {
        // The whole Mining run of a new account with the helper of the hobgoblin mine in the same process.
        key: 'extra:specialist-mining-beat',
        script: 'scripts/mining-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'IRON_BEAT=1', 'LIVE=1', 'CASTER={bot:c}', 'BEAT_TRACE=4000'],
        companions: [
            { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(MINING_BEAT_SUPPLIES) },
            { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: QUIET_CASTER },
        ],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        // The same run with the late clicks of the live line.
        key: 'extra:specialist-mining-beat-late',
        script: 'scripts/mining-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'IRON_BEAT=1', 'LIVE=1', 'CASTER={bot:c}', 'BEAT_TRACE=4000'],
        companions: [
            { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge(MINING_BEAT_SUPPLIES) },
            { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: QUIET_CASTER },
        ],
        engineEnv: { SIM_LIVE_CROWD: '1', SIM_LATE_CLICKS: 'live' },
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        // The coins of the Magic order from the tutorial: Thieving 55, then the knights.
        key: 'extra:iron-magic-coins',
        script: 'scripts/chain.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['scripts/aio-skiller.ts thieving bootstrap55 TARGET=55 CAP=2500 SELL_KIT=1', 'scripts/aio-skiller.ts thieving knights TARGET_COINS=35000 TICKS=4000'],
        solo: true,
        offlineWait: true,
        pass: stdout => /ok=2 failed=0/.test(stdout),
        timeoutMs: 900_000,
        output: /\bticks=(\d+)/,
    },
    {
        // Magic 1 to 99 from the coins of the knights: the ships, the staff, the rune shelves and the zoo.
        key: 'extra:specialist-iron-magic',
        script: 'scripts/iron-magic-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 2654, z: 3283, level: 0 }, skills: { Thieving: 99, Hitpoints: 10 },
            inventory: [{ id: 556, count: 25 }, { id: 558, count: 15 }], bank: [{ id: 995, count: 35_000 }],
        },
        scriptArgs: [],
        solo: true,
        offlineWait: true,
        pass: specialistPass,
        timeoutMs: 1_200_000,
        output: /\bticks=(\d+)/,
    },
    {
        // The same after two other players bought all runes at Betty and both staves of earth at Zaff.
        key: 'extra:specialist-iron-magic-rival',
        script: 'scripts/measure/iron-magic-rival.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 2654, z: 3283, level: 0 }, skills: { Thieving: 99, Hitpoints: 10 },
            inventory: [{ id: 556, count: 25 }, { id: 558, count: 15 }], bank: [{ id: 995, count: 35_000 }],
        },
        scriptArgs: ['{bot:b}', '{bot:z}'],
        companions: [
            { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3013, z: 3258, level: 0 }, inventory: [{ id: 995, count: 1_000_000 }] } },
            { suffix: 'z', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3203, z: 3432, level: 0 }, inventory: [{ id: 995, count: 1_000_000 }] } },
        ],
        solo: true,
        offlineWait: true,
        pass: stdout => specialistPass(stdout) && /IRON_MAGIC_RIVAL runes=[1-9]\d{2,}\/[1-9]\d{2,}/.test(stdout) && /IRON_MAGIC_RIVAL staves=2/.test(stdout),
        timeoutMs: 1_200_000,
        output: /\bticks=(\d+)/,
    },
    {
        // Fishing 99 of a new Iron Man account from the tutorial, without any helper.
        key: 'extra:specialist-iron-fishing',
        script: 'scripts/iron-fishing-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: [],
        solo: true,
        pass: specialistPass,
        timeoutMs: 900_000,
        output: /\bticks=(\d+)/,
    },
    {
        // Agility 99 of a new Iron Man account from the tutorial alone: Brimhaven Arena 1 -> 52, Ardougne cakes + lever, Wilderness 52 -> 99.
        key: 'extra:iron-agility-solo',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['AGI_ROUTE=solo', 'AGI_PIPE_ALIGN=1', 'CAP=7400'],
        solo: true,
        pass: specialistPass,
        timeoutMs: 1_200_000,
        output: /\bticks=(\d+)/,
    },
    {
        // The same solo Iron Man Agility route resuming after a relog mid-course on the Wilderness Agility course.
        key: 'extra:iron-agility-solo-resume',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: {
            position: { x: 3004, z: 3950, level: 0 },
            skills: { Agility: 96, Hitpoints: 10 },
            varps: { 281: 1000, 173: 1 },
            equipment: [{ id: 1277, count: 1, slot: 3 }],
            inventory: Array.from({ length: 12 }, () => ({ id: 1891, count: 1 })),
        },
        scriptArgs: ['AGI_ROUTE=solo', 'AGI_PIPE_ALIGN=1', 'CAP=2000'],
        solo: true,
        pass: specialistPass,
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
    {
        // The same route when other players hold the nearest swamp tar and the knife.
        key: 'extra:specialist-iron-fishing-rival',
        script: 'scripts/measure/iron-fishing-rival.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:t}', '{bot:k}'],
        companions: [
            { suffix: 't', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3164, z: 3188, level: 0 } } },
            { suffix: 'k', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2904, z: 3150, level: 0 } } },
        ],
        pass: stdout => specialistPass(stdout) && /IRON_FISH_RIVAL tar=[1-9]/.test(stdout) && /IRON_FISH_RIVAL knife=1/.test(stdout),
        timeoutMs: 900_000,
        output: /\bticks=(\d+)/,
    },
    {
        key: 'extra:iron-caster-prepare',
        script: 'scripts/measure/specialist-bench.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        companions: [{ suffix: 's', preset: 'fresh_lumbridge', presetConfig: helperBesideLumbridge({ ...CASTER_KIT, 1712: 1 }) }],
        scriptArgs: ['{bot:s}', 'scripts/companion-caster.ts', '--prepare', 'SUPPLIER_KIT=iron-caster'],
        engineEnv: { SIM_LIVE_CROWD: '1' },
        pass: stdout => /^RESULT ok helper ready/m.test(stdout),
        timeoutMs: 600_000,
        output: /\bticks=(\d+)/,
    },
];

// The Iron Man thief who works alone. The bench stages start after the second pocket of The Feud (varp 435: stage 9, options 2)
// with the blackjack in hand and the hitpoints of a new account.
const IRON_THIEF_WINE = Array.from({ length: 13 }, () => ({ id: 1993, count: 1 }));
const IRON_THIEF_FEUD = { 435: 9 + (2 << 11), 173: 1 };
const ironThiefCase = (key: string, presetConfig: SaveConfig, scriptArgs: string[], output: RegExp): BenchCase => ({
    key, script: 'scripts/iron-thief.ts', preset: 'fresh_lumbridge', presetConfig, scriptArgs: [...scriptArgs, 'CLOCK={bot:b}', 'THIEF_TRACE=1'],
    companions: [{ suffix: 'b', preset: 'fresh_lumbridge' }],
    pass: stdout => /^RESULT ok /m.test(stdout), timeoutMs: 1_200_000, output,
});
/** Defence and Strength on the rock crabs (scripts/iron-crabs.ts), with the skills and goods that the quests before them leave. */
const crabCase = (key: string, presetConfig: SaveConfig, scriptArgs: string[]): BenchCase => ({
    key, script: 'scripts/iron-crabs.ts', preset: 'fresh_lumbridge', presetConfig, scriptArgs, output: /\bxpPerTick=([\d.]+)/,
    pass: stdout => /^RESULT ok /m.test(stdout), timeoutMs: 1_800_000,
});
const CRAB_CAKE = (count: number) => Array.from({ length: count }, () => ({ id: 1891, count: 1 }));
export const IRON_CRAB_CASES: BenchCase[] = [
    crabCase('extra:iron-crabs-defence', { position: { x: 2698, z: 3713, level: 0 }, skills: { Attack: 83, Strength: 83, Defence: 85, Prayer: 60, Hitpoints: 10 },
        equipment: [{ id: 35, count: 1, slot: 3 }], inventory: CRAB_CAKE(8) }, ['SKILL=defence', 'TICKS=1000']),
    crabCase('extra:iron-crabs-new', { position: { x: 2698, z: 3713, level: 0 }, skills: { Attack: 83, Strength: 83, Prayer: 47, Hitpoints: 10 },
        inventory: [{ id: 1277, count: 1 }, { id: 1329, count: 1 }, ...CRAB_CAKE(12)] }, ['SKILL=defence', 'TICKS=3000']),
    crabCase('extra:iron-crabs-strength', { position: { x: 2698, z: 3713, level: 0 }, skills: { Attack: 83, Strength: 83, Prayer: 47, Hitpoints: 10 },
        inventory: [{ id: 1277, count: 1 }, { id: 1329, count: 1 }] }, ['SKILL=strength', 'DEFENCE=25', 'CAP=7000']),
    crabCase('extra:iron-crabs-strength-bare', { position: { x: 2698, z: 3713, level: 0 }, skills: { Attack: 83, Strength: 83, Prayer: 47, Hitpoints: 10 },
        inventory: [{ id: 1277, count: 1 }, { id: 1329, count: 1 }] }, ['SKILL=strength', 'DEFENCE=15', 'CAP=7000']),
    crabCase('extra:iron-crabs-walk', { position: { x: 2757, z: 3477, level: 0 }, skills: { Attack: 83, Strength: 83, Defence: 85, Prayer: 60, Hitpoints: 10 },
        inventory: [{ id: 35, count: 1 }, ...CRAB_CAKE(8)] }, ['SKILL=defence', 'TICKS=100']),
];
export const IRON_THIEF_CASES: BenchCase[] = [
    ironThiefCase('extra:iron-thief-scimitar', {}, ['BUY=scimitar'], /\btotalTicks=(\d+)/),
    ironThiefCase('extra:iron-thief-thugs', { position: { x: 3351, z: 2960, level: 0 }, skills: { Thieving: 65, Hitpoints: 10 }, varps: IRON_THIEF_FEUD,
        equipment: [{ id: 4599, count: 1, slot: 3 }], inventory: IRON_THIEF_WINE }, ['FROM=thugs', 'TICKS=400'], /\bperTick=([\d.]+)/),
    ironThiefCase('extra:iron-thief-bandits', { position: { x: 3357, z: 2997, level: 0 }, skills: { Thieving: 45, Hitpoints: 10 }, varps: IRON_THIEF_FEUD,
        equipment: [{ id: 4599, count: 1, slot: 3 }], inventory: IRON_THIEF_WINE }, ['FROM=bandits', 'GOAL=65', 'TICKS=500'], /\bperTick=([\d.]+)/),
    ironThiefCase('extra:iron-thief-quest', { position: { x: 3293, z: 3174, level: 0 }, skills: { Thieving: 45, Hitpoints: 10 }, varps: { 173: 1 },
        inventory: [{ id: 995, count: 560 }, ...Array.from({ length: 3 }, () => ({ id: 1971, count: 1 }))] }, ['FROM=quest', 'GOAL=46'], /\bscored=(\d+)/),
    ironThiefCase('extra:iron-thief-route', FRESH_TUTORIAL_START, [], /\bscored=(\d+)/),
    // The row of the live order SneakOnly. Its thief has no clock account, so play it with --wall-clock: the world runs on while he is offline.
    {
        key: 'extra:iron-thief-row', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', presetConfig: FRESH_TUTORIAL_START, timeoutMs: 2_400_000, output: /\bscored=(\d+)/,
        scriptArgs: ['scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row thieve-knights IRONMAN_PLAN_ACCOUNT=SneakOnly IRONMAN_ELIGIBLE=1'],
        pass: stdout => /\bRESULT ok level=99 /.test(stdout) && /^\s*\|?\s*PLAN_ROW_DONE /m.test(stdout),
    },
];
// A thief of level 65 between the second pocket and the blackjack of The Feud (varp 435: stage 9, options 2), and helpers of
// level 99 in the same state with the blackjack in hand and auto-retaliate off (varp 172).
const FEUD_POCKETS = { 435: 9 + (2 << 11) };
const blackjackHelper = (x: number, z: number, feud: Record<number, number>, blackjack: number): SaveConfig => ({
    position: { x, z, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 }, varps: { ...feud, 172: 1, 173: 1 },
    equipment: [{ id: blackjack, count: 1, slot: 3 }], inventory: Array.from({ length: 15 }, () => ({ id: 385, count: 1 })),
});
const KNOCKOUT_HELPERS: [number, number][] = [[3350, 2961], [3351, 2960], [3350, 2955], [3350, 2954], [3351, 2955]];
const BANDIT_HELPERS: [number, number][] = [[3358, 2997], [3359, 2997], [3358, 3000], [3359, 3001]];
const knockoutCase = (key: string, feud = FEUD_POCKETS, blackjack = 4599): BenchCase => ({
    key,
    script: 'scripts/measure/knockout-picks.ts',
    preset: 'fresh_lumbridge',
    presetConfig: { position: { x: 3349, z: 2956, level: 0 }, skills: { Thieving: 65, Hitpoints: 30 }, varps: { ...FEUD_POCKETS, 173: 1 } },
    scriptArgs: [...KNOCKOUT_HELPERS.map((_, i) => `{bot:${'bcdef'[i]}}`), 'TICKS=550', 'KNOCKOUT_TRACE=1'],
    companions: KNOCKOUT_HELPERS.map(([x, z], i) => ({ suffix: 'bcdef'[i]!, preset: 'fresh_lumbridge', presetConfig: blackjackHelper(x, z, feud, blackjack) })),
    pass: stdout => /^RESULT ok /m.test(stdout),
    timeoutMs: 600_000,
    output: /\bperTick=([\d.]+)/,
});
const marketFighter = (i: number): SaveConfig => ({
    position: { x: 2660 + 4 * i, z: 3307, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, varps: { 173: 1 },
    equipment: [{ id: 1333, count: 1, slot: 3 }], inventory: Array.from({ length: 5 }, () => ({ id: 385, count: 1 })),
});
/** The supplier, the four fighters of the market and the four helpers of Pollnivneach, each where he logs in. */
export const knockoutHelperSaves = (): SaveConfig[] => [
    helperBesideLumbridge(KNOCKOUT_THIEF_KIT),
    ...[0, 1, 2, 3].map(marketFighter),
    // All four stand in the street by the house of the Menaphites.
    ...Array.from({ length: 4 }, (_, i) => blackjackHelper(3351 + (i & 1), 2961 + ((i >> 1) & 1), FEUD_POCKETS, 4599)),
];
/** The whole route: four fighters in the market (k to n), the thief, the supplier in Lumbridge (b) and four helpers for the bandits and the thugs (c to f). */
const routeCase = (key: string, presetConfig: SaveConfig, extra: string[] = []): BenchCase => ({
    key, script: 'scripts/thieving-knockout-specialist.ts', preset: 'fresh_lumbridge', presetConfig,
    scriptArgs: ['{bot:b}', 'GUARDS={bot:k},{bot:l},{bot:m},{bot:n}', 'CREW={bot:c},{bot:d},{bot:e},{bot:f}', 'KNOCKOUT_TRACE=1', ...extra],
    companions: [
        ...knockoutHelperSaves().map((presetConfig, i) => ({ suffix: 'bklmncdef'[i]!, preset: 'fresh_lumbridge' as const, presetConfig })),
    ],
    pass: specialistPass, timeoutMs: 1_200_000, output: /\bscored=(\d+)/,
});
export const KNOCKOUT_CASES: BenchCase[] = [
    knockoutCase('extra:thieving-knockout-picks'),
    // A thief of level 45 with the hitpoints of a new account, from two sleeping bandits to level 65.
    {
        ...knockoutCase('extra:thieving-knockout-bandits'), scriptArgs: ['{bot:b}', '{bot:c}', '{bot:d}', '{bot:e}', 'DEN=bandits', 'GOAL=65', 'TICKS=300', 'KNOCKOUT_TRACE=1'],
        presetConfig: { position: { x: 3358, z: 3000, level: 0 }, skills: { Thieving: 45, Hitpoints: 10 }, varps: { 173: 1 }, inventory: expandSupplyInventory({ 385: 3 }) },
        companions: BANDIT_HELPERS.map(([x, z], i) => ({ suffix: 'bcde'[i]!, preset: 'fresh_lumbridge', presetConfig: blackjackHelper(x, z, FEUD_POCKETS, 4599) })),
        output: /\bticks=(\d+)/,
    },
    // The stalls of East Ardougne from level 5 to 21 beside four fighters (scripts/thieving-market-lib.ts).
    {
        key: 'extra:thieving-market', script: 'scripts/measure/market-steals.ts', preset: 'fresh_lumbridge',
        presetConfig: { position: { x: 2662, z: 3306, level: 0 }, skills: { Thieving: 5, Hitpoints: 10 }, varps: { 173: 1 }, inventory: expandSupplyInventory(KNOCKOUT_THIEF_KIT) },
        scriptArgs: ['{bot:b}', '{bot:c}', '{bot:d}', '{bot:e}', 'GOAL=21', 'TRACE=1'],
        companions: ['b', 'c', 'd', 'e'].map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: marketFighter(i) })),
        pass: stdout => /^RESULT ok /m.test(stdout), timeoutMs: 600_000, output: /\bticks=(\d+)/,
    },
    routeCase('extra:thieving-knockout-route', FRESH_TUTORIAL_START),
    routeCase('extra:thieving-knockout-from-quest', { position: { x: 3315, z: 3235, level: 0 }, skills: { Thieving: 55, Hitpoints: 10 }, varps: { 173: 1 },
        inventory: expandSupplyInventory(KNOCKOUT_THIEF_KIT) }, ['FROM=quest']),
];

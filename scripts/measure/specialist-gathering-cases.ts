// Bench cases for the fresh-clock gathering specialists, with the helper in process and with an external supplier.
import type { BenchCase } from './bench-case-types';
import type { SaveConfig } from '../../packages/practice/src/presets';
import { COOKING_SPECIALIST_SUPPLIES } from '../cooking-specialist';
import { buildFiremakingSupplierConfigs } from '../firemaking-specialist';
import { FLETCHING_SPECIALIST_SUPPLIES } from '../fletching-specialist';
import { FISHING_SPECIALIST_SUPPLIES } from '../fishing-specialist';
import { MINING_BEAT_SUPPLIES, MINING_SPECIALIST_SUPPLIES, MINING_SPECIALIST_LIVE_SUPPLIES } from '../mining-specialist';
import { THIEVING_SPECIALIST_SUPPLIES, THIEVING_SPECIALIST_LIVE_SUPPLIES } from '../thieving-specialist';
import { WOODCUTTING_SPECIALIST_SUPPLIES } from '../woodcutting-specialist';
import { CASTER_KIT } from '../../packages/workers/src/gather/iron-beat-run';

const STACKABLE_SUPPLY_IDS = new Set([53, 39, 40, 41, 42, 43, 44, 313, 314, 556, 558, 995, 1996]);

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
        engineEnv: { SIM_LIVE_CROWD: '1', SIM_LATE_CLICKS: '1' },
        pass: specialistPass,
        timeoutMs: 600_000,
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
        // The same route when other players hold the nearest swamp tar and the knife.
        key: 'extra:specialist-iron-fishing-rival',
        script: 'scripts/measure/iron-fishing-rival.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:tar}', '{bot:knife}'],
        companions: [
            { suffix: 'tar', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3164, z: 3188, level: 0 } } },
            { suffix: 'knife', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2904, z: 3150, level: 0 } } },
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

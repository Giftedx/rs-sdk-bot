// Bench cases for the fresh-clock gathering specialists, with the helper in process and with an external supplier.
import type { BenchCase } from './bench-case-types';
import { PRESETS, type SaveConfig } from '../../packages/practice/src/presets';
import { STRICT_SWEEP_CASE_ENV } from './quest-sweep-cases';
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
/** Treus Dayth for an account with the starter sword and 12 cakes, without prayer. Agility and Crafting stay at 1: the scripts of
 *  the quest name levels 15 and 35 in the journal only (hauntedmine_journal.rs2), and this case shows if a step refuses the account. */
const TREUS_SWORD_CASE: BenchCase = {
    key: 'extra:iron-treus-sword', script: 'scripts/generated/quest-hauntedmine.ts', preset: 'quest_hauntedmine', timeoutMs: 900_000,
    scriptArgs: [], output: /\bticks=(\d+)/,
    presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 2782, z: 4456, level: 0 }, coins: 0, bank: [],
        skills: { Attack: 83, Strength: 86, Defence: 1, Hitpoints: 50, Prayer: 1, Magic: 1, Agility: 1, Crafting: 1 },
        varps: { ...PRESETS.quest_hauntedmine!.varps, 382: 8, 383: (1 << 10) | (1 << 22) }, equipment: [{ id: 1277, count: 1, slot: 3 }],
        inventory: [{ id: 1755, count: 1 }, { id: 4078, count: 1 }, { id: 4075, count: 1 }, ...Array.from({ length: 12 }, () => ({ id: 1891, count: 1 }))] },
    pass: s => /^RESULT ok /m.test(s) && /^MILESTONE 11 /m.test(s) && !/died=true/.test(s),
};
export const IRON_CRAB_CASES: BenchCase[] = [
    TREUS_SWORD_CASE,
    crabCase('extra:iron-crabs-defence', { position: { x: 2673, z: 3712, level: 0 }, skills: { Attack: 83, Strength: 83, Defence: 85, Prayer: 60, Hitpoints: 10 },
        equipment: [{ id: 35, count: 1, slot: 3 }], inventory: CRAB_CAKE(8) }, ['SKILL=defence', 'TICKS=1000']),
    crabCase('extra:iron-crabs-new', { position: { x: 2673, z: 3712, level: 0 }, skills: { Attack: 83, Strength: 83, Prayer: 47, Hitpoints: 10 },
        inventory: [{ id: 1277, count: 1 }, { id: 1329, count: 1 }, ...CRAB_CAKE(12)] }, ['SKILL=defence', 'TICKS=3000']),
    crabCase('extra:iron-crabs-strength', { position: { x: 2673, z: 3712, level: 0 }, skills: { Attack: 83, Strength: 83, Hitpoints: 10 },
        inventory: [{ id: 1277, count: 1 }, { id: 1329, count: 1 }, ...CRAB_CAKE(20)] }, ['SKILL=strength', 'TICKS=1500']),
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

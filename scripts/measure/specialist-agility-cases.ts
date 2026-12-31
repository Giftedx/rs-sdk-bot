// Practice bench cases for the Agility specialist levers (scripts/agility-specialist.ts).
import type { BenchCase } from './bench-case-types';
import type { SaveConfig } from '../../packages/practice/src/presets';
import {
    ITEMS,
    TOURIST_TRADE_1,
    MONKEYBARS_TRADE_1,
    MONKEYBARS_TRADE_1_NOPOT,
    GNOME_TRADE_1,
    GNOME_TRADE_1_NOPRAY,
    STACKABLE_IDS,
    type SupplyEntry,
} from '../agility-specialist';
import { CAMP_TRADE_1, CAMP_TRADE_2, CAMP_TRADE_3, SPARE_BARS, SUPPLIER_A_BANK, SUPPLIER_B_BANK } from '../agility-camp-route';

const ok = (s: string) => /^RESULT ok\b/m.test(s) && /\bagility=1->99\b/.test(s) && s.includes('LOGOUT logged-out');

function expandInventory(entries: readonly SupplyEntry[]): { id: number; count: number }[] {
    const out: { id: number; count: number }[] = [];
    for (const e of entries) {
        if (STACKABLE_IDS.has(e.id)) out.push({ id: e.id, count: e.count });
        else for (let k = 0; k < e.count; k++) out.push({ id: e.id, count: 1 });
    }
    return out;
}

export const FRESH_TUTORIAL_START: SaveConfig = {
    position: { x: 3094, z: 3106, level: 0 },
    varps: { 281: 0 },
};

const TOURIST_COMPANION = {
    suffix: 'b',
    preset: 'fresh_lumbridge',
    presetConfig: {
        position: { x: 3222, z: 3219, level: 0 },
        skills: { Hitpoints: 99, Prayer: 43, Magic: 99, Agility: 52 },
        inventory: [
            ...expandInventory(TOURIST_TRADE_1),
            { id: ITEMS.glory4, count: 1 },
            { id: ITEMS.superEnergy4, count: 1 },
        ],
        bank: [
            { id: ITEMS.bronzeBar, count: 22 },
            { id: ITEMS.hammer, count: 1 },
            { id: ITEMS.desertShirt, count: 1 },
            { id: ITEMS.desertRobe, count: 1 },
            { id: ITEMS.desertBoots, count: 1 },
            { id: ITEMS.shantayPass, count: 2 },
            { id: ITEMS.waterskin4, count: 2 },
            { id: ITEMS.feather, count: 200 },
            { id: ITEMS.prayerPot4, count: 3 },
            { id: ITEMS.shark, count: 2 },
            { id: ITEMS.chocolateCake, count: 6 },
            { id: ITEMS.agilityPot4, count: 8 },
            { id: ITEMS.superEnergy4, count: 12 },
        ],
    },
};

const CAMP_PLAYER: SaveConfig = {
    position: { x: 3267, z: 3036, level: 0 },
    skills: { Prayer: 43 },
    varps: { 281: 1000, 197: 1 },
    equipment: [{ id: ITEMS.desertShirt, count: 1, slot: 4 }, { id: ITEMS.desertRobe, count: 1, slot: 7 }, { id: ITEMS.desertBoots, count: 1, slot: 10 }],
    inventory: expandInventory([{ id: ITEMS.waterskin4, name: 'Waterskin(4)', count: 4 }, { id: ITEMS.shark, name: 'Shark', count: 6 }]),
};
const METAL_KEY = 1839;
/**
 * A mage at quest stage 4 (the captain is dead) or 5 (in the camp). Before the quest is complete, a guard in the camp
 * arrests a player with a weapon or armour (quest_desertrescue.rs2:147), so the helpers bring fire runes and no staff.
 */
const campHelper = (suffix: string, x: number, z: number, stage: number, spare: readonly SupplyEntry[] = []) => ({
    suffix,
    preset: 'fresh_lumbridge',
    presetConfig: {
        position: { x, z, level: 0 },
        skills: { Hitpoints: 99, Defence: 99, Magic: 99 },
        varps: { 281: 1000, 197: stage },
        inventory: [
            { id: METAL_KEY, count: 1 }, { id: 554, count: 3500 }, { id: ITEMS.airRune, count: 3000 }, { id: 558, count: 1000 }, { id: 565, count: 500 },
            ...Array.from({ length: 8 }, () => ({ id: ITEMS.waterskin4, count: 1 })),
            ...expandInventory(spare), ...Array.from({ length: spare.length ? 6 : 11 }, () => ({ id: ITEMS.shark, count: 1 })),
        ],
    },
});

/** The helpers of the camp route in the order of AGI_CREW: supplier A, supplier B, the captain helper and the guard helper. */
export const CREW_SAVES: readonly [SaveConfig, SaveConfig, SaveConfig, SaveConfig] = [
    // The bank of supplier A holds the first and the third trade and the glory for its own way.
    { position: { ...SUPPLIER_A_BANK, level: 0 }, inventory: [], bank: [...CAMP_TRADE_1, ...CAMP_TRADE_3].reduce<{ id: number; count: number }[]>((rows, e) => {
        const row = rows.find(r => r.id === e.id);
        if (row) row.count += e.count; else rows.push({ id: e.id, count: e.count + (e.id === ITEMS.glory4 ? 1 : 0) });
        return rows;
    }, []) },
    { position: { ...SUPPLIER_B_BANK, level: 0 }, inventory: [], bank: CAMP_TRADE_2.map(e => ({ id: e.id, count: e.count })) },
    campHelper('c', 3268, 3034, 4, SPARE_BARS).presetConfig,
    campHelper('g', 3295, 3024, 5).presetConfig,
];

const NEW_HELPER = campHelper('p', 3268, 3040, 1).presetConfig;

const LAPS_START: SaveConfig = {
    position: { x: 2998, z: 3933, level: 0 },
    skills: { Agility: 77, Hitpoints: 21, Prayer: 46, Magic: 44 },
    inventory: [
        ...Array.from({ length: 6 }, () => ({ id: ITEMS.agilityPot4, count: 1 })),
        ...Array.from({ length: 3 }, () => ({ id: ITEMS.chocolateCake, count: 1 })),
        { id: ITEMS.prayerPot4, count: 1 },
    ],
};

export const SPECIALIST_AGILITY_CASES: BenchCase[] = [
    {
        key: 'skiller:agility:specialist',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=tourist', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [TOURIST_COMPANION],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:specialist-agility',
        script: 'scripts/measure/specialist-bench.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        companions: [{
            suffix: 's',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3222, level: 0 },
                inventory: expandInventory(MONKEYBARS_TRADE_1),
            },
        }],
        scriptArgs: ['{bot:s}', 'scripts/agility-specialist.ts', 'SUPPLIER_EXTERNAL=1', 'SUPPLIER_KIT=agility', 'AGI_ROUTE=monkeybars', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=0'],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        // The whole route with the helpers of scripts/agility-camp-route.ts. All helpers stand at their places.
        key: 'extra:agility-specialist-crew',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['AGI_ROUTE=camp', 'AGI_CREW={bot:a},{bot:b},{bot:c},{bot:g}', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [
            { suffix: 'a', preset: 'fresh_lumbridge', presetConfig: CREW_SAVES[0] }, { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: CREW_SAVES[1] },
            { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: CREW_SAVES[2] }, { suffix: 'g', preset: 'fresh_lumbridge', presetConfig: CREW_SAVES[3] },
        ],
        pass: ok,
        timeoutMs: 1_500_000,
    },
    {
        key: 'extra:agility-specialist-monkeybars',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=monkeybars', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3219, level: 0 },
                inventory: expandInventory(MONKEYBARS_TRADE_1),
            },
        }],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:agility-specialist-gnome',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=gnome', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3219, level: 0 },
                inventory: expandInventory(GNOME_TRADE_1),
            },
        }],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:agility-specialist-nopray',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=gnome', 'AGI_POTION=1', 'AGI_PRAY=0', 'AGI_PIPE_ALIGN=1'],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3219, level: 0 },
                inventory: expandInventory(GNOME_TRADE_1_NOPRAY),
            },
        }],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:agility-specialist-nopot',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=monkeybars', 'AGI_POTION=0', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3219, level: 0 },
                inventory: expandInventory(MONKEYBARS_TRADE_1_NOPOT),
            },
        }],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:agility-specialist-noalign',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=monkeybars', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=0'],
        companions: [{
            suffix: 'b',
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3222, z: 3219, level: 0 },
                inventory: expandInventory(MONKEYBARS_TRADE_1),
            },
        }],
        pass: ok,
        timeoutMs: 900_000,
    },
    {
        key: 'extra:agility-specialist-tourist',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: FRESH_TUTORIAL_START,
        scriptArgs: ['{bot:b}', 'AGI_ROUTE=tourist', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        companions: [TOURIST_COMPANION],
        pass: ok,
        timeoutMs: 900_000,
    },
];

/** Parts of the route, each from the state of its moment. */
export const AGILITY_PART_CASES: BenchCase[] = [
    {
        // The laps after The Tourist Trap alone: Agility 77 with the levels and the kit of that moment.
        key: 'extra:agility-specialist-laps',
        script: 'scripts/agility-specialist.ts',
        preset: 'fresh_lumbridge',
        presetConfig: LAPS_START,
        scriptArgs: ['AGI_ROUTE=laps', 'AGI_POTION=1', 'AGI_PRAY=1', 'AGI_PIPE_ALIGN=1'],
        pass: (out: string) => /^RESULT ok route=laps agility=99\b/m.test(out),
        timeoutMs: 900_000,
    },
    {
        // A player of combat 35 comes to the course in the laps: the account logs out, waits and goes on.
        key: 'extra:agility-specialist-hunter',
        script: 'scripts/measure/agility-hunter-case.ts',
        preset: 'fresh_lumbridge',
        presetConfig: LAPS_START,
        scriptArgs: ['{bot:h}'],
        companions: [{ suffix: 'h', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2999, z: 3933, level: 0 }, skills: { Hitpoints: 70, Defence: 70 }, varps: { 281: 1000 } } }],
        pass: (out: string) => /^RESULT ok route=laps agility=99\b.* relogs=[1-9]/m.test(out),
        timeoutMs: 900_000,
    },
    {
        // The metal key with a helper at the captain, then the slave's clothes while a second helper kills the mercenaries near him.
        key: 'extra:agility-specialist-camp',
        script: 'scripts/measure/agility-camp-case.ts',
        preset: 'fresh_lumbridge',
        presetConfig: CAMP_PLAYER,
        scriptArgs: ['{bot:c}', '{bot:g}'],
        companions: [campHelper('c', 3268, 3034, 4), campHelper('g', 3295, 3024, 5)],
        pass: (out: string) => /^RESULT ok keyTicks=/m.test(out),
        timeoutMs: 600_000,
    },
    {
        // An account at quest stage 1 outside the camp becomes the helper inside: it kills the captain, takes the key and goes to its post.
        key: 'extra:agility-specialist-helper-stage',
        script: 'scripts/agility-camp-stage.ts',
        preset: 'fresh_lumbridge',
        presetConfig: { ...NEW_HELPER, inventory: NEW_HELPER.inventory.filter(i => i.id !== METAL_KEY) },
        scriptArgs: ['--inside'],
        pass: (out: string) => /^RESULT ok camp helper ready at=3295,3024\b/m.test(out),
        timeoutMs: 400_000,
    },
];

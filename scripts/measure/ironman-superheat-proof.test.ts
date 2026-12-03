import { expect, test } from 'bun:test';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { superheatLoopWitness, type SuperheatLoopMode } from './ironman-superheat-proof';

function makeSave(opts: {
    x?: number;
    z?: number;
    runecraftRaw?: number;
    magicRaw?: number;
    smithingRaw?: number;
    hp?: number;
    prayer?: number;
    pack?: { id: number; count: number }[];
    bank?: { id: number; count: number }[];
    worn?: { slot: number; id: number; count: number }[];
    vars?: Record<number, number>;
} = {}): PracticeSave {
    const runecraftRaw = opts.runecraftRaw ?? 556_490;
    const magicRaw = opts.magicRaw ?? 59_028_310;
    const smithingRaw = opts.smithingRaw ?? 65_172_530;
    const hp = opts.hp ?? 99;
    const prayer = opts.prayer ?? 99;
    return {
        version: 10,
        position: { x: opts.x ?? 2852, z: opts.z ?? 2955, level: 0 },
        skills: Array.from({ length: 21 }, (_, index) => {
            if (index === 20) return { index, rawExperience: runecraftRaw, xp: Math.trunc(runecraftRaw / 10), level: 44 };
            if (index === 6) return { index, rawExperience: magicRaw, xp: Math.trunc(magicRaw / 10), level: 91 };
            if (index === 13) return { index, rawExperience: smithingRaw, xp: Math.trunc(smithingRaw / 10), level: 92 };
            if (index === 3) return { index, rawExperience: 130_344_310, xp: 13_034_431, level: hp };
            if (index === 5) return { index, rawExperience: 130_344_310, xp: 13_034_431, level: prayer };
            if (index === 1) return { index, rawExperience: 130_344_310, xp: 13_034_431, level: 99 };
            return { index, rawExperience: 0, xp: 0, level: 1 };
        }),
        vars: { 63: 6, 101: 3, 116: 15, 281: 1000, ...(opts.vars ?? {}) },
        inventories: {
            93: (opts.pack ?? []).map((item, slot) => ({ slot, ...item })),
            94: opts.worn ?? [{ slot: 3, id: 1387, count: 1 }],
            95: (opts.bank ?? [
                { id: 1436, count: 13 },
                { id: 1462, count: 1 },
                { id: 440, count: 10 },
                { id: 563, count: 1 },
                { id: 556, count: 3 },
                { id: 995, count: 42 },
            ]).map((item, slot) => ({ slot, ...item })),
        },
    };
}

function validTrip() {
    const before = makeSave();
    const crafted = makeSave({
        x: 2852,
        z: 2955,
        runecraftRaw: 556_490 + 22_500,
        prayer: 94,
        pack: [],
        bank: [
            { id: 1436, count: 3 },
            { id: 1462, count: 1 },
            { id: 561, count: 10 },
            { id: 440, count: 10 },
            { id: 563, count: 1 },
            { id: 556, count: 3 },
            { id: 995, count: 42 },
        ],
        vars: { 20: 32, 134: 10, 166: 2, 168: 2, 169: 2, 173: 1, 275: 0xffffffff, 300: 1000 },
    });
    const after = makeSave({
        x: 3187,
        z: 3426,
        runecraftRaw: 556_490 + 22_500,
        magicRaw: 59_028_310 + 141_250,
        smithingRaw: 65_172_530 + 31_250,
        prayer: 94,
        pack: Array.from({ length: 10 }, () => ({ id: 2351, count: 1 })),
        bank: [
            { id: 1436, count: 3 },
            { id: 1462, count: 1 },
            { id: 995, count: 42 },
        ],
        vars: { 20: 96, 134: 20, 166: 2, 168: 2, 169: 2, 173: 1, 275: 0xffffffff, 300: 1000 },
    });
    return { before, crafted, after };
}

test('accepts valid stationary and weave saves with exact XP, rune/ore/bar conservation, and Shilo prayer drain', () => {
    const { before, crafted, after } = validTrip();
    for (const mode of ['stationary', 'weave'] as const satisfies readonly SuperheatLoopMode[]) {
        expect(superheatLoopWitness(before, crafted, after, mode)).toEqual({
            mode,
            essenceUsed: 10,
            natureCrafted: 10,
            ironOre: 10,
            ironBars: 10,
            runecraftXp: 2_250,
            magicXp: 14_125,
            smithingXp: 3_125,
        });
    }
});

test('refuses wrong Runecraft, Magic, or Smithing XP, wrong bar count, and leftover ore or nature runes', () => {
    const { before, crafted, after } = validTrip();

    const badRcXp = structuredClone(crafted);
    badRcXp.skills[20]!.rawExperience -= 10;
    expect(() => superheatLoopWitness(before, badRcXp, after, 'weave')).toThrow('crafted Runecraft XP');

    const badMagicXp = structuredClone(after);
    badMagicXp.skills[6]!.rawExperience -= 10;
    expect(() => superheatLoopWitness(before, crafted, badMagicXp, 'weave')).toThrow('final Magic XP');

    const badSmithXp = structuredClone(after);
    badSmithXp.skills[13]!.rawExperience -= 10;
    expect(() => superheatLoopWitness(before, crafted, badSmithXp, 'stationary')).toThrow('final Smithing XP');

    const shortBars = structuredClone(after);
    shortBars.inventories[93]!.pop();
    expect(() => superheatLoopWitness(before, crafted, shortBars, 'weave')).toThrow('final pack iron bars');

    const leftoverOre = structuredClone(after);
    leftoverOre.inventories[93]!.push({ slot: 10, id: 440, count: 1 });
    expect(() => superheatLoopWitness(before, crafted, leftoverOre, 'weave')).toThrow('final pack iron ore remaining');

    const leftoverNature = structuredClone(after);
    leftoverNature.inventories[95]!.push({ slot: 3, id: 561, count: 1 });
    expect(() => superheatLoopWitness(before, crafted, leftoverNature, 'stationary')).toThrow('final nature runes consumed');
});

test('refuses altered worn staff, bank reserve mismatch, wrong final anvil position, HP loss, and changed varps', () => {
    const { before, crafted, after } = validTrip();

    const alteredWear = structuredClone(after);
    alteredWear.inventories[94] = [];
    expect(() => superheatLoopWitness(before, crafted, alteredWear, 'weave')).toThrow('final worn kit');

    const shortEssence = structuredClone(after);
    shortEssence.inventories[95]![0]!.count = 2;
    expect(() => superheatLoopWitness(before, crafted, shortEssence, 'weave')).toThrow('final banked essence reserve');

    const missingCoins = structuredClone(after);
    missingCoins.inventories[95] = [
        { slot: 0, id: 1436, count: 3 },
        { slot: 1, id: 1462, count: 1 },
    ];
    expect(() => superheatLoopWitness(before, crafted, missingCoins, 'weave')).toThrow('final other bank assets');

    const awayFromAnvil = structuredClone(after);
    awayFromAnvil.position = { x: 3175, z: 3365, level: 0 };
    expect(() => superheatLoopWitness(before, crafted, awayFromAnvil, 'weave')).toThrow('final Varrock West anvil position');

    const damaged = structuredClone(after);
    damaged.skills[3]!.level = 98;
    expect(() => superheatLoopWitness(before, crafted, damaged, 'stationary')).toThrow('final survival hitpoints 99');

    const changedVarp = structuredClone(after);
    changedVarp.vars[172] = 1;
    expect(() => superheatLoopWitness(before, crafted, changedVarp, 'weave')).toThrow('final unrelated varps');
});

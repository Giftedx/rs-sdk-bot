import { expect, test } from 'bun:test';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { goldLoopWitness, type GoldLoopMode } from './ironman-gold-proof';

function makeSave(opts: {
    x?: number;
    z?: number;
    miningRaw?: number;
    smithingRaw?: number;
    hp?: number;
    pack?: { id: number; count: number }[];
    bank?: { id: number; count: number }[];
    worn?: { slot: number; id: number; count: number }[];
    vars?: Record<number, number>;
} = {}): PracticeSave {
    const miningRaw = opts.miningRaw ?? 53_463_320;
    const smithingRaw = opts.smithingRaw ?? 65_172_530;
    const hp = opts.hp ?? 99;
    return {
        version: 10,
        position: { x: opts.x ?? 3295, z: opts.z ?? 3288, level: 0 },
        skills: Array.from({ length: 21 }, (_, index) => {
            if (index === 14) return { index, rawExperience: miningRaw, xp: Math.trunc(miningRaw / 10), level: 90 };
            if (index === 13) return { index, rawExperience: smithingRaw, xp: Math.trunc(smithingRaw / 10), level: 92 };
            if (index === 3) return { index, rawExperience: 130_344_310, xp: 13_034_431, level: hp };
            if (index === 0) return { index, rawExperience: 372_240, xp: 37_224, level: 40 };
            return { index, rawExperience: 0, xp: 0, level: 1 };
        }),
        vars: { ...(opts.vars ?? {}) },
        inventories: {
            93: (opts.pack ?? []).map((item, slot) => ({ slot, ...item })),
            94: opts.worn ?? [{ slot: 3, id: 1275, count: 1 }, { slot: 9, id: 776, count: 1 }],
            95: (opts.bank ?? []).map((item, slot) => ({ slot, ...item })),
        },
    };
}

function validTrip(gems: { id: number; count: number }[] = []) {
    const before = makeSave();
    const minedPack = [
        ...Array.from({ length: 20 }, () => ({ id: 444, count: 1 })),
        ...gems.flatMap(g => Array.from({ length: g.count }, () => ({ id: g.id, count: 1 }))),
    ];
    const mined = makeSave({
        miningRaw: 53_463_320 + 325_000,
        pack: minedPack,
        vars: { 20: 32, 134: 10, 166: 2, 168: 2, 169: 2, 275: 4294967295, 277: 4294967295, 281: 1000, 300: 1000, 367: 4294967295 },
    });
    const after = makeSave({
        x: 3269,
        z: 3167,
        miningRaw: 53_463_320 + 325_000,
        smithingRaw: 65_172_530 + 281_000,
        pack: [],
        bank: [{ id: 2357, count: 20 }, ...gems],
        vars: {
            4: 0xffffffff, 9: 0xffffffff, 13: 0xffffffff, 16: 0xffffffff, 20: 96, 28: 0xffffffff, 64: 0xffffffff,
            134: 20, 166: 2, 168: 2, 169: 2, 173: 1, 181: 0xffffffff, 209: 0xffffffff, 275: 0xffffffff, 277: 0xffffffff,
            281: 1000, 300: 1000, 367: 0xffffffff,
        },
    });
    before.vars[281] = 1000;
    return { before, mined, after };
}

test('accepts valid banked and carried saves with incidental gems', () => {
    const { before, mined, after } = validTrip([{ id: 1623, count: 1 }, { id: 1619, count: 2 }]);
    for (const mode of ['banked', 'carried'] as const satisfies readonly GoldLoopMode[]) {
        expect(goldLoopWitness(before, mined, after, mode)).toEqual({
            mode,
            ore: 20,
            bars: 20,
            miningXp: 32_500,
            smithingXp: 28_100,
            gems: { 1623: 1, 1621: 0, 1619: 2, 1617: 0 },
        });
    }
});

test('refuses wrong mining or smithing XP, wrong bar count, and leftover ore', () => {
    const { before, mined, after } = validTrip();

    const badMineXp = structuredClone(mined);
    badMineXp.skills[14]!.rawExperience -= 10;
    expect(() => goldLoopWitness(before, badMineXp, after, 'carried')).toThrow('mining XP');

    const badSmeltXp = structuredClone(after);
    badSmeltXp.skills[13]!.rawExperience -= 10;
    expect(() => goldLoopWitness(before, mined, badSmeltXp, 'carried')).toThrow('smelt Smithing XP');

    const shortBars = structuredClone(after);
    shortBars.inventories[95]![0]!.count = 19;
    expect(() => goldLoopWitness(before, mined, shortBars, 'banked')).toThrow('final banked gold bars');

    const leftoverOre = structuredClone(after);
    leftoverOre.inventories[95]!.push({ slot: 1, id: 444, count: 1 });
    expect(() => goldLoopWitness(before, mined, leftoverOre, 'carried')).toThrow('final gold ore remaining');
});

test('refuses missing banked gems, gems left in pack, altered worn gear, wrong bank position, and changed varps', () => {
    const { before, mined, after } = validTrip([{ id: 1623, count: 1 }]);

    const missingGem = structuredClone(after);
    missingGem.inventories[95] = [{ slot: 0, id: 2357, count: 20 }];
    expect(() => goldLoopWitness(before, mined, missingGem, 'carried')).toThrow('final banked incidental gem 1623');

    const unbankedGem = structuredClone(after);
    unbankedGem.inventories[95] = [{ slot: 0, id: 2357, count: 20 }];
    unbankedGem.inventories[93] = [{ slot: 0, id: 1623, count: 1 }];
    expect(() => goldLoopWitness(before, mined, unbankedGem, 'banked')).toThrow('final pack empty');

    const alteredWear = structuredClone(after);
    alteredWear.inventories[94] = [{ slot: 3, id: 1275, count: 1 }];
    expect(() => goldLoopWitness(before, mined, alteredWear, 'carried')).toThrow('final worn kit');

    const awayFromBank = structuredClone(after);
    awayFromBank.position = { x: 3274, z: 3186, level: 0 };
    expect(() => goldLoopWitness(before, mined, awayFromBank, 'carried')).toThrow('final Al Kharid bank position');

    const changedVarp = structuredClone(after);
    changedVarp.vars[172] = 1;
    expect(() => goldLoopWitness(before, mined, changedVarp, 'carried')).toThrow('final unrelated varps');

    const dead = structuredClone(after);
    dead.skills[3]!.level = 0;
    expect(() => goldLoopWitness(before, mined, dead, 'carried')).toThrow('final survival hitpoints');
});

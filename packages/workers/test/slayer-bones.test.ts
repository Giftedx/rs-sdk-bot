import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { xpForLevel } from '../../core/src/xp-curve';
import { SLAYER_BONE_XP, slayerBoneReach, slayerBones, slayerBonesPay } from '../src/combat/slayer-bones';

test('a bone pays only after the rewards of Legends\' Quest, and only up to Prayer 99', () => {
    expect([SLAYER_BONE_XP[526], SLAYER_BONE_XP[532], SLAYER_BONE_XP[534], SLAYER_BONE_XP[536]]).toEqual([112.5, 375, 750, 1800]);
    const short = xpForLevel(99) - 1000;
    expect(slayerBonesPay(short, [], true)).toBe(true);
    expect(slayerBonesPay(short, [], false)).toBe(false);
    expect(slayerBonesPay(short, [{ id: 536, count: 1 }], true)).toBe(false);
    expect(slayerBonesPay(xpForLevel(99), [], true)).toBe(false);
});

test('a better bone pays a longer walk, and an unknown item pays none', () => {
    expect([526, 2859, 532, 534, 536, 995].map(slayerBoneReach)).toEqual([2, 2, 6, 6, 6, -1]);
});

test('a bone is buried right after a swing or with nothing to fight', () => {
    const sent: unknown[] = [];
    let events: unknown[] = [];
    let tick = 100;
    const s = {
        client: null, tick: () => tick, direct: async (a: unknown) => { sent.push(a); },
        sdk: {
            getState: () => ({ combatEvents: events, player: {} }),
            getSkill: () => ({ experience: 500_000, level: 90, baseLevel: 90 }),
            getInventory: () => [{ id: 532, slot: 7, count: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] }],
        },
    } as unknown as Session;
    const bones = slayerBones(s);
    expect(bones.bury(false)).toBe(false);
    events = [{ type: 'damage_dealt', sourceType: 'player', tick: 96 }];
    expect(bones.bury(false)).toBe(false);
    events = [{ type: 'damage_dealt', sourceType: 'player', tick: 100 }];
    expect(bones.bury(false)).toBe(true);
    expect(bones.bury(false)).toBe(false);
    events = [];
    tick = 102;
    expect(bones.bury(true)).toBe(true);
    expect(sent).toEqual([0, 1].map(() => ({ type: 'useInventoryItem', slot: 7, optionIndex: 1, reason: 'SDK' })));
    expect(bones.buried()).toBe(2);
});

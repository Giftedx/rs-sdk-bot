import { expect, test } from 'bun:test';
import { canUseMeleeProtectFlick, meleeFlickDue, meleeProtectPrayerOps } from '../../packages/core/src/prayer-guard';
import { arenaContactTick, arenaFoe, arenaReleaseTicks, grailBellTile, grailTitanProgress } from '../../packages/workers/src/quest/helpers';
import { ARENA_RETRIGGER_TICKS, arenaCanClearOffenceNow, arenaPostKillDialog } from '../generated/quest-arena';
import { bfsNextPlatform } from './tbwt-agility-potion';

// Route chain 52348248792 seed 21: the bot hit General Khazard, who faced it after his talk, and then clicked him for 60
// ticks while Bouncer held the fight.
test('the arena fight leaves General Khazard alone until he holds the fight', () => {
    const khazard = { index: 5, name: 'General Khazard' }, bouncer = { index: 9, name: 'Bouncer' };
    const facing = (...npcs: typeof khazard[]) => (ignore?: number) => npcs.find(n => n.index !== ignore) ?? null;
    expect(arenaFoe(facing(khazard))).toBeNull();
    expect(arenaFoe(facing(khazard, bouncer))).toBe(bouncer);
    expect(arenaFoe(facing(khazard, bouncer), khazard.index)).toBe(bouncer);
    expect(arenaFoe(facing(khazard, bouncer), bouncer.index)).toBe(khazard);
    expect(arenaFoe(facing(bouncer), bouncer.index)).toBe(bouncer);
    expect(arenaFoe(facing())).toBeNull();
});

test('arena release locks begin only at the observed cage exit, not on a resumed fight or stray target', () => {
    const ogre = { tileX: 2605, tileZ: 3165, targetIndex: -1 };
    expect(arenaReleaseTicks('ogre', ogre)).toBe(8);
    expect(arenaReleaseTicks('ogre', { ...ogre, targetIndex: 32769 })).toBe(0);
    expect(arenaReleaseTicks('ogre', { ...ogre, tileX: 2601 })).toBe(0);
    expect(arenaReleaseTicks('scorpion', { tileX: 2605, tileZ: 3159 })).toBe(1);
    expect(arenaReleaseTicks('bouncer', { tileX: 2605, tileZ: 3162 })).toBe(2);
    expect(arenaReleaseTicks('bouncer', ogre)).toBe(0);
    expect(arenaReleaseTicks('ogre', {})).toBe(0);
});

test('Holy Grail keeps a progressing Titan fight through tick 300 and bounds stalls and healing loops', () => {
    const active = grailTitanProgress();
    expect(active(0, null)).toBe(true);
    expect(active(100, 92)).toBe(true);
    expect(active(218, 32)).toBe(true);
    expect(active(300, 2)).toBe(true);
    expect(active(305, 0)).toBe(true);
    expect(active(306, undefined)).toBe(true);
    const healed = grailTitanProgress();
    expect(healed(10, 101)).toBe(true);
    expect(healed(142, 104)).toBe(true);
    expect(healed(159, 101)).toBe(true);
    expect(healed(160, 101)).toBe(false);
    expect(grailTitanProgress()(150, null)).toBe(false);
    expect(grailTitanProgress()(600, 1)).toBe(false);
});

test('Holy Grail steps east of the bell when the closest maiden is five tiles away', () => {
    const from = { x: 2762, z: 4694 };
    const maidens = [{ x: 2767, z: 4690 }, { x: 2761, z: 4688 }, { x: 2764, z: 4686 }, { x: 2766, z: 4683 }];
    expect(grailBellTile(from, maidens, p => p.z >= 4694)).toEqual({ x: 2763, z: 4694, level: 0 });
    expect(grailBellTile(from, maidens, () => false)).toBeUndefined();
    expect(grailBellTile(from, [{ x: 2767, tileX: 2766, z: 4690 }], () => false)).toEqual({ ...from, level: 0 });
});

test('an observed zero on Bouncer counts as contact, unrelated hits and stale splats do not', () => {
    const hit = { tick: 66, type: 'damage_dealt', damage: 0, targetType: 'npc', targetIndex: 6 };
    expect(arenaContactTick([hit], 6, 5, 66)).toBe(66);
    expect(arenaContactTick([{ ...hit, tick: 2279 }], 6, 500, 561, 2281)).toBe(559);
    expect(arenaContactTick([{ ...hit, tick: 2200 }, { ...hit, tick: 2282 }], 6, 500, 561, 2281)).toBe(500);
    expect(arenaContactTick([{ ...hit, tick: 4 }, { ...hit, tick: 70 }, { ...hit, targetIndex: 5 },
        { ...hit, targetType: 'player' }, { ...hit, type: 'damage_taken' }], 6, 5, 66)).toBe(5);
});

test('a pressure pad knockback at 2801,9579 keeps the short exit when north is blocked', () => {
    const blocked = new Set(['4,3-4,4', '3,3-4,3']);
    expect(bfsNextPlatform(4, 3, 4, 4, blocked)).toEqual({ nx: 3, nz: 3 });
    expect(bfsNextPlatform(3, 3, 4, 4, blocked)).toEqual({ nx: 3, nz: 4 });
    expect(bfsNextPlatform(4, 3, 4, 4)).toEqual({ nx: 4, nz: 4 });
});

test('meleeProtectPrayerOps keeps Protect from Melee active, <=4 toggles/tick, and clears prayer_drain', () => {
    expect(meleeProtectPrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [14], flicked: false });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [14, 14, 10, 11], flicked: true });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [10, 11, 14, 14], flicked: true });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 43, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 43, needFlick: false }))
        .toEqual({ toggles: [], flicked: false });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 4, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    expect(meleeProtectPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 4, needFlick: true }))
        .toEqual({ toggles: [14, 14], flicked: true });
    expect(meleeProtectPrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 0, needFlick: true }))
        .toEqual({ toggles: [], flicked: false });
});

test('meleeFlickDue prefers off-swing ticks at 3t and enforces a hard 4t ceiling', () => {
    expect(meleeFlickDue(2, 10, 13)).toBe(false);
    expect(meleeFlickDue(3, 10, 14)).toBe(false);
    expect(meleeFlickDue(3, 10, 13)).toBe(true);
    expect(meleeFlickDue(4, 10, 14)).toBe(true);
    expect(meleeFlickDue(3, undefined, 13)).toBe(true);
});

test('canUseMeleeProtectFlick requires Prayer >= 43, non-empty offence, and > 4 prayer points', () => {
    expect(canUseMeleeProtectFlick(42, [10, 11], 42)).toBe(false);
    expect(canUseMeleeProtectFlick(31, [10], 31)).toBe(false);
    expect(canUseMeleeProtectFlick(43, [10, 11], 4)).toBe(false);
    expect(canUseMeleeProtectFlick(43, [], 43)).toBe(false);
    expect(canUseMeleeProtectFlick(43, [10, 11], 5)).toBe(true);
});

test('arenaPostKillDialog ignores Hitpoints level-up dialogs and ARENA_RETRIGGER_TICKS exceeds release cutscenes', () => {
    expect(arenaPostKillDialog(false, false)).toBe(false);
    expect(arenaPostKillDialog(true, true)).toBe(false);
    expect(arenaPostKillDialog(true, false)).toBe(true);
    expect(ARENA_RETRIGGER_TICKS).toBeGreaterThanOrEqual(10);
    expect(ARENA_RETRIGGER_TICKS).toBeLessThanOrEqual(15);
    expect(arenaCanClearOffenceNow(false, false)).toBe(true);
    expect(arenaCanClearOffenceNow(true, false)).toBe(false);
    expect(arenaCanClearOffenceNow(false, true)).toBe(false);
    expect(arenaCanClearOffenceNow(true, true)).toBe(false);
});

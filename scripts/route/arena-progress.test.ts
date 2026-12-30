import { expect, test } from 'bun:test';
import { arenaContactTick, arenaFoe, arenaReleaseTicks, grailBellTile, grailTitanProgress } from '../../packages/workers/src/quest/helpers';
import { ARENA_RETRIGGER_TICKS, arenaAltarFirst, arenaPostKillDialog, arenaSteady } from '../generated/quest-arena';
import { bfsNextPlatform, idlePlatform } from './tbwt-agility-potion';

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

test('too few prayer points send the arena entry to the altar, and never from the floor or a cell', () => {
    expect([7, 24, 25, 47].map(points => arenaAltarFirst(points, 47, false))).toEqual([true, true, false, false]);
    expect(arenaAltarFirst(7, 47, true)).toBe(false);
    expect(arenaAltarFirst(20, 20, false)).toBe(false);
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

test('arenaPostKillDialog ignores Hitpoints level-up dialogs and ARENA_RETRIGGER_TICKS exceeds release cutscenes', () => {
    expect(arenaPostKillDialog(false, false)).toBe(false);
    expect(arenaPostKillDialog(true, true)).toBe(false);
    expect(arenaPostKillDialog(true, false)).toBe(true);
    expect(ARENA_RETRIGGER_TICKS).toBeGreaterThanOrEqual(10);
    expect(ARENA_RETRIGGER_TICKS).toBeLessThanOrEqual(15);
});

test('an idle player leaves a platform whose ways out are all traps or handholds, and stays beside the centre', () => {
    // 0,2 has a handhold to 0,1, floor spikes to 0,3 and no bridge to 1,2.
    expect(idlePlatform(0, 2)).toEqual({ nx: 0, nz: 1 });
    expect(idlePlatform(0, 2, new Set(['0,1-0,2']))).toEqual({ nx: 0, nz: 3 });
    for (let x = 0; x < 5; x++) for (let z = 0; z < 5; z++) expect(!!idlePlatform(x, z)).toBe(Math.abs(x - 2) + Math.abs(z - 2) >= 2);
});

test('the prayer stays on in the ogre fight while the points also pay for the other two', () => {
    expect([32, 33, 47].map(points => arenaSteady('ogre', points))).toEqual([false, true, true]);
    expect([arenaSteady('scorpion', 47), arenaSteady('bouncer', 47)]).toEqual([false, false]);
});

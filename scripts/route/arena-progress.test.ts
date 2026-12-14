import { expect, test } from 'bun:test';
import { arenaContactTick, grailBellTile } from '../../packages/workers/src/quest/helpers';
import { bfsNextPlatform } from './tbwt-agility-potion';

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
    expect(arenaContactTick([{ ...hit, tick: 4 }, { ...hit, tick: 70 }, { ...hit, targetIndex: 5 },
        { ...hit, targetType: 'player' }, { ...hit, type: 'damage_taken' }], 6, 5, 66)).toBe(5);
});

test('a pressure pad knockback at 2801,9579 keeps the short exit when north is blocked', () => {
    const blocked = new Set(['4,3-4,4', '3,3-4,3']);
    expect(bfsNextPlatform(4, 3, 4, 4, blocked)).toEqual({ nx: 3, nz: 3 });
    expect(bfsNextPlatform(3, 3, 4, 4, blocked)).toEqual({ nx: 3, nz: 4 });
    expect(bfsNextPlatform(4, 3, 4, 4)).toEqual({ nx: 4, nz: 4 });
});

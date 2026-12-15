import { expect, test } from 'bun:test';
import { juniorDefeated, motherTarget } from '../../packages/workers/src/quest/horror';

test('only a fresh lethal hit on the final junior starts missile cover before the camera lock', () => {
    const junior = { id: 1347, hp: 0, lastCombatTick: 9439 };
    const st = { tick: 9440 };
    expect(juniorDefeated(junior, st)).toBe(true);
    expect(juniorDefeated({ ...junior, id: 1346 }, st)).toBe(false);
    expect(juniorDefeated({ ...junior, hp: 1 }, st)).toBe(false);
    expect(juniorDefeated({ ...junior, lastCombatTick: 9420 }, st)).toBe(false);
    expect(juniorDefeated(undefined, st)).toBe(false);
});

test('the emergence animation does not trigger movement or melee protection', () => {
    for (const id of [1348, 1349, 1350]) {
        expect(motherTarget({ id, x: 2507, z: 4643 }, { player: { worldX: 2505, worldZ: 4643 } })).toBeNull();
    }
});

test('kite from the true centre and retain double-shot protection even at all four contact edges', () => {
    for (const id of [1351, 1352, 1353, 1354, 1355, 1356]) {
        const npc = { id, x: 2522, z: 4645, tileX: 2521, tileZ: 4644 };
        for (const [dx, dz] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
            for (const d of [2, 3, 6, 7, 11]) {
                const player = { worldX: 2522 + d * dx, worldZ: 4645 + d * dz };
                const target = { mx: 2522, mz: 4645, edgeDist: d - 1, kite: d <= 6, protection: 13 } as const;
                expect(motherTarget(npc, { player })).toEqual(target);
                expect(motherTarget({ ...npc, x: 2523, z: 4646 }, { player })).toEqual(target);
                expect(motherTarget({ id, x: 2522, z: 4645 }, { player })).toEqual(target);
            }
        }
    }
});

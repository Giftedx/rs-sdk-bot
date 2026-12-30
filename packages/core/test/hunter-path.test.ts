import { expect, test } from 'bun:test';
import { planRun, runField, safeTiles } from '../src/walk/hunter-path';

const open = () => true, inside = (x: number, z: number) => x >= 0 && x <= 12 && z >= 0 && z <= 6;
const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const field = runField({ x: 12, z: 3 }, open, inside), start = { x: 0, z: 3 };

test('a run with no hunter takes two tiles a tick', () => {
    expect(field.tiles.length).toBe(13 * 7);
    expect(planRun(field, start, safeTiles(field, [], start, 10, open))!.length).toBe(7);
    expect(planRun(field, { x: 12, z: 3 }, [])).toEqual([{ x: 12, z: 3 }]);
    expect(planRun(field, { x: 40, z: 3 }, safeTiles(field, [], start, 10, open))).toBeNull();
});

test('a run ends no tick beside a hunter that stands on the straight way, and pays few ticks for it', () => {
    const spider = { x: 4, z: 3 }, path = planRun(field, start, safeTiles(field, [spider], spider, 0, open))!;
    expect(path.length).toBeLessThanOrEqual(8);
    expect(path.slice(1).filter(t => gap(t, spider) <= 1)).toEqual([]);
    // Another NPC attacked the player: this hunter can use no tile of the next seven ticks, and the straight way is free.
    expect(planRun(field, start, safeTiles(field, [{ ...spider, from: 8 }], spider, 0, open))!.length).toBe(7);
});

test('a hunter that fills the only way is passed by a run over its tile, and the same state gives the same path', () => {
    const lane = (x: number, z: number) => z === 3 && x >= 0 && x <= 12, narrow = runField({ x: 12, z: 3 }, open, lane), spider = { x: 6, z: 3 };
    const plan = () => planRun(narrow, start, safeTiles(narrow, [spider], spider, 0, open));
    // The run can jump over two tiles at most, so one end tile beside the spider is left.
    expect(plan()!.filter(t => gap(t, spider) <= 1).length).toBe(1);
    expect(plan()).toEqual(plan());
});

import { expect, test } from 'bun:test';
import type { CanStep } from '../src/quest/kite';
import { quietClick, quietDanger, quietPath, quietUnsafe, type QuietFoe } from '../src/quest/quiet-walk';

const open: CanStep = () => true;
const corridor: CanStep = (_x, z, _dx, dz) => z + dz === 0;
const way = (me: { x: number; z: number }, goal: { x: number; z: number }, foes: QuietFoe[], canStep: CanStep, tol = 0) => {
    const danger = quietDanger(foes, canStep);
    return { danger, path: quietPath({ me, goal, tol, danger, canStep }) };
};
const click = (me: { x: number; z: number }, goal: { x: number; z: number }, foes: QuietFoe[], canStep: CanStep, mayHold = true) => {
    const { danger, path } = way(me, goal, foes, canStep);
    return quietClick({ me, path: path!, foes, danger, mayHold });
};

test('the way goes round the square that a monster hunts', () => {
    const { danger, path } = way({ x: 0, z: 0 }, { x: 20, z: 0 }, [{ x: 10, z: 0, range: 2 }], open);
    expect(path!.at(-1)).toEqual({ x: 20, z: 0 });
    expect(path!.some(t => quietUnsafe(t, danger))).toBe(false);
    // 20 steps lead straight past the monster; the way round its ring costs a few more.
    expect(path!.length).toBeLessThanOrEqual(24);
});

test('with no monster the way is the shortest, and a closed goal has none', () => {
    expect(way({ x: 0, z: 0 }, { x: 9, z: 0 }, [], open, 2).path).toHaveLength(7);
    const box: CanStep = (x, z, dx, dz) => Math.abs(x + dx) <= 5 && Math.abs(z + dz) <= 5;
    expect(way({ x: 0, z: 0 }, { x: 9, z: 0 }, [], box, 2).path).toBeNull();
});

test('a monster behind a wall is no danger', () => {
    const wall: CanStep = (_x, z, _dx, dz) => (z <= 0) === (z + dz <= 0);
    const foes = [{ x: 10, z: 1, range: 2 }];
    expect(quietDanger(foes, wall)({ x: 10, z: 0 })).toBe(0);
    expect(quietDanger(foes, open)({ x: 10, z: 0 })).toBeGreaterThan(0);
});

test('a monster in a passage holds the walk, and the walk goes on when it must', () => {
    const foes = [{ x: 9, z: 0, range: 2 }], me = { x: 3, z: 0 }, goal = { x: 20, z: 0 };
    expect(click(me, goal, foes, corridor)).toBeNull();
    expect(click(me, goal, foes, corridor, false)).toEqual({ x: 5, z: 0 });
    expect(click({ x: 1, z: 0 }, goal, foes, corridor)).toEqual({ x: 3, z: 0 });
    expect(click(me, goal, [], corridor)).toEqual({ x: 13, z: 0 });
});

test('an account inside a hunted square walks out of it', () => {
    expect(click({ x: 3, z: 0 }, { x: -9, z: 0 }, [{ x: 4, z: 0, range: 2 }], corridor)).toEqual({ x: 1, z: 0 });
});

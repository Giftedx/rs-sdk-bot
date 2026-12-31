import { expect, test } from 'bun:test';
import type { CanStep } from '../src/quest/kite';
import { quietClick, quietPath, quietUnsafe } from '../src/quest/quiet-walk';

const open: CanStep = () => true;
const corridor: CanStep = (_x, z, _dx, dz) => z + dz === 0;

test('the way goes round the square that a monster hunts', () => {
    const foes = [{ x: 10, z: 0, range: 2 }];
    const path = quietPath({ me: { x: 0, z: 0 }, goal: { x: 20, z: 0 }, tol: 0, foes, canStep: open })!;
    expect(path.at(-1)).toEqual({ x: 20, z: 0 });
    expect(path.some(t => quietUnsafe(t, foes))).toBe(false);
    expect(path.length).toBe(20);
});

test('with no monster the way is the shortest, and a closed goal has none', () => {
    expect(quietPath({ me: { x: 0, z: 0 }, goal: { x: 9, z: 0 }, tol: 2, foes: [], canStep: open })).toHaveLength(7);
    const box: CanStep = (x, z, dx, dz) => Math.abs(x + dx) <= 5 && Math.abs(z + dz) <= 5;
    expect(quietPath({ me: { x: 0, z: 0 }, goal: { x: 9, z: 0 }, tol: 2, foes: [], canStep: box })).toBeNull();
});

test('a monster in a passage holds the walk, and the walk goes on when it must', () => {
    const foes = [{ x: 9, z: 0, range: 2 }], me = { x: 3, z: 0 };
    const path = quietPath({ me, goal: { x: 20, z: 0 }, tol: 0, foes, canStep: corridor })!;
    expect(quietClick(me, path, foes, true)).toBeNull();
    expect(quietClick(me, path, foes, false)).toEqual({ x: 5, z: 0 });
    expect(quietClick(me, path, [], true)).toEqual({ x: 13, z: 0 });
});

test('an account inside a hunted square walks out of it', () => {
    const foes = [{ x: 4, z: 0, range: 2 }], me = { x: 3, z: 0 };
    const path = quietPath({ me, goal: { x: -9, z: 0 }, tol: 0, foes, canStep: corridor })!;
    expect(quietClick(me, path, foes, true)).toEqual({ x: 1, z: 0 });
});

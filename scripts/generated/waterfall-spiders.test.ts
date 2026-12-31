import { expect, test } from 'bun:test';
import { quietStep } from './waterfall-spiders';

// A hall of 12 by 7 tiles with a wall round it. `#` is shut.
const hall = (rows: string[]) => (x: number, z: number): number | null => (rows[z]?.[x] === undefined ? null : rows[z]![x] === '#' ? 0x280100 : 0);
const OPEN = ['############', ...Array.from({ length: 5 }, () => '#..........#'), '############'];
const walk = (rows: string[], from: { x: number; z: number }, goal: { x: number; z: number }, spiders: { x: number; z: number }[]) => {
    const way = [from];
    for (let i = 0; i < 40 && (way.at(-1)!.x !== goal.x || way.at(-1)!.z !== goal.z); i++) way.push(quietStep(hall(rows), { x: 0, z: 0 }, way.at(-1)!, goal, spiders)!);
    return way;
};
const gap = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

test('an empty hall is a straight run of two tiles a tick', () => {
    expect(walk(OPEN, { x: 1, z: 3 }, { x: 9, z: 3 }, [])).toHaveLength(5);
});

test('no tick ends beside a spider when there is room round it', () => {
    const spider = { x: 5, z: 1 }, way = walk(OPEN, { x: 1, z: 1 }, { x: 10, z: 1 }, [spider]);
    expect(way.at(-1)).toEqual({ x: 10, z: 1 });
    expect(Math.min(...way.map(t => gap(t, spider)))).toBeGreaterThanOrEqual(2);
});

test('a goal behind a wall gives no step, and a wall is never crossed', () => {
    const wall = OPEN.map(r => `${r.slice(0, 6)}#${r.slice(7)}`);
    expect(quietStep(hall(wall), { x: 0, z: 0 }, { x: 1, z: 3 }, { x: 9, z: 3 }, [])).toBeUndefined();
});

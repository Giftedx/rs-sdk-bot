import { expect, test } from 'bun:test';
import { quietStep } from './waterfall-spiders';

type Spot = { x: number; z: number };
// A hall of 12 by 7 tiles with a wall round it, at the place of the real one. `#` is shut.
const BASE = { x: 2570, z: 9872 };
const hall = (rows: string[]) => (x: number, z: number): number | null => (rows[z]?.[x] === undefined ? null : rows[z]![x] === '#' ? 0x280100 : 0);
const OPEN = ['############', ...Array.from({ length: 5 }, () => '#..........#'), '############'];
const world = (at: Spot): Spot => ({ x: at.x + BASE.x, z: at.z + BASE.z });
const walk = (rows: string[], from: Spot, goal: Spot, spiders: Spot[], opts: { price?: number; shield?: number } = {}) => {
    const way = [from];
    for (let i = 0; i < 40 && gap(way.at(-1)!, goal); i++) {
        const to = quietStep(hall(rows), BASE, world(way.at(-1)!), world(goal), spiders.map(s => ({ ...world(s), dx: 0, dz: 0 })), { ...opts, shield: Math.max(0, (opts.shield ?? 0) - i) })!;
        way.push({ x: to.x - BASE.x, z: to.z - BASE.z });
    }
    return way;
};
const gap = (a: Spot, b: Spot) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

test('an empty hall is a straight run of two tiles a tick', () => {
    expect(walk(OPEN, { x: 1, z: 3 }, { x: 9, z: 3 }, [])).toHaveLength(5);
});

test('no tick ends beside a spider when there is room round it', () => {
    const spider = { x: 5, z: 1 }, way = walk(OPEN, { x: 1, z: 1 }, { x: 10, z: 1 }, [spider]);
    expect(way.at(-1)).toEqual({ x: 10, z: 1 });
    expect(Math.min(...way.map(t => gap(t, spider)))).toBeGreaterThanOrEqual(2);
});

test('the account runs past a spider while a hit keeps it off, and waits without one', () => {
    const lane = ['############', '#..........#', '############'], from = { x: 1, z: 1 }, goal = { x: 9, z: 1 }, spider = { x: 5, z: 1 };
    expect(walk(lane, from, goal, [spider], { price: 200, shield: 9 })).toHaveLength(5);
    expect(gap(walk(lane, from, goal, [spider], { price: 200 })[2]!, spider)).toBeGreaterThanOrEqual(2);
    expect(walk(lane, from, goal, [spider], { price: 0 })).toHaveLength(5);
});

test('a goal behind a wall gives no step, and a wall is never crossed', () => {
    const wall = OPEN.map(r => `${r.slice(0, 6)}#${r.slice(7)}`);
    expect(quietStep(hall(wall), BASE, world({ x: 1, z: 3 }), world({ x: 9, z: 3 }), [])).toBeUndefined();
});

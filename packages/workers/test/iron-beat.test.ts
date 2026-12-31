import { expect, test } from 'bun:test';
import { IronBeatPlan } from '../src/gather/iron-beat';

// The hobgoblin mine, maps/m48_58.jm2.
const ROCKS = [[3099, 3765], [3099, 3766], [3099, 3767], [3099, 3768], [3100, 3765], [3100, 3766], [3101, 3765], [3101, 3768]]
    .map(([x, z]) => ({ x: x!, z: z! }));

function play(plan: IronBeatPlan, ores: number, hits: boolean) {
    let at = { x: 3100, z: 3767 }, last = 0, hitRolls = 0;
    const back = ROCKS.map(() => -Infinity);
    for (let k = 0; k < ores; k++) {
        const next = plan.next(last, at, back, 4, hits)!;
        expect(next.roll - last).toBeGreaterThanOrEqual(next.hit ? 2 : 3);
        expect(next.roll).toBeGreaterThan(back[next.rock]!);
        back[next.rock] = next.roll + plan.respawn;
        if (next.hit) hitRolls++;
        ({ roll: last, stand: at } = next);
    }
    return { ticks: last / ores, hitRolls };
}

test('a hit gives the second rock of a tile after 2 ticks', () => {
    const next = new IronBeatPlan(ROCKS, 13).next(100, { x: 3100, z: 3767 }, ROCKS.map((_, i) => (i === 2 ? 113 : -Infinity)), 1)!;
    expect(next).toEqual({ stand: { x: 3100, z: 3767 }, rock: 5, roll: 102, hit: true });
});

test('without hits an ore takes 3 ticks, and with hits less than 2.8', () => {
    const plan = new IronBeatPlan(ROCKS, 13);
    expect(play(plan, 100, false).ticks).toBeCloseTo(3, 1);
    const beat = play(plan, 100, true);
    expect(beat.ticks).toBeLessThan(2.8);
    expect(beat.hitRolls).toBeGreaterThan(20);
});

test('a step around a rock corner counts as two steps', () => {
    expect(new IronBeatPlan(ROCKS, 13).stepsFrom({ x: 3100, z: 3767 }).get('3101,3766')).toBe(2);
});

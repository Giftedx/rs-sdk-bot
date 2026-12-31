import { expect, test } from 'bun:test';
import { CAST_TICKS, castFits, guardNow, IronBeatPlan, LOCK_TICKS } from '../src/gather/iron-beat';

// The hobgoblin mine, maps/m48_58.jm2.
const ROCKS = [[3099, 3765], [3099, 3766], [3099, 3767], [3099, 3768], [3100, 3765], [3100, 3766], [3101, 3765], [3101, 3768]]
    .map(([x, z]) => ({ x: x!, z: z! }));

function play(plan: IronBeatPlan, ores: number, lead?: 1 | 2) {
    let at = { x: 3100, z: 3767 }, last = 0, hitRolls = 0, cast = 0, longest = 0;
    const back = ROCKS.map(() => -Infinity);
    const sent = (tick: number) => {
        expect(tick - cast).toBeGreaterThanOrEqual(CAST_TICKS);
        longest = Math.max(longest, tick - cast);
        cast = tick;
    };
    for (let k = 0; k < ores; k++) {
        const next = plan.next(last, at, back, 3, lead && { last: cast, lead })!;
        expect(next.roll - last).toBeGreaterThanOrEqual(next.hit ? 2 : 3);
        expect(next.roll).toBeGreaterThan(back[next.rock]!);
        back[next.rock] = next.roll + plan.respawn;
        if (next.hit) { hitRolls++; sent(next.aim!); }
        else if (lead) for (let t = last + 3 - lead; t < next.roll + 2 - lead; t++) if (guardNow(t, cast, next.aim)) sent(t);
        ({ roll: last, stand: at } = next);
    }
    return { ticks: last / ores, hitRolls, longest };
}

test('a hit gives the second rock of a tile after 2 ticks', () => {
    const next = new IronBeatPlan(ROCKS, 13).next(100, { x: 3100, z: 3767 }, ROCKS.map((_, i) => (i === 2 ? 113 : -Infinity)), 1, { last: 95, lead: 1 })!;
    expect(next).toEqual({ stand: { x: 3100, z: 3767 }, rock: 5, roll: 102, hit: true, aim: 101 });
});

test('without hits an ore takes 3 ticks', () => {
    expect(play(new IronBeatPlan(ROCKS, 13), 30).ticks).toBeCloseTo(3, 0);
});

test.each([1, 2] as const)('with hits at lead %d an ore takes less than 2.85 ticks, and no monster gets a chance', lead => {
    const beat = play(new IronBeatPlan(ROCKS, 13), 60, lead);
    expect(beat.ticks).toBeLessThan(2.85);
    expect(beat.hitRolls).toBeGreaterThan(5);
    expect(beat.longest).toBeLessThanOrEqual(LOCK_TICKS);
});

test('a guard cast leaves the next useful cast free', () => {
    expect([4, 5, 7, 8, 9, 10, 13].map(castFits)).toEqual([false, true, true, false, false, true, true]);
    // The useful cast is 11 ticks after the last one: the guard goes out after 5 ticks, and 6 remain.
    expect([105, 106].map(t => guardNow(t, 100, 111))).toEqual([true, true]);
    expect([105, 106].map(t => guardNow(t, 100, 107))).toEqual([false, false]);
    expect([105, 106].map(t => guardNow(t, 100))).toEqual([false, true]);
});

test('a step around a rock corner counts as two steps', () => {
    expect(new IronBeatPlan(ROCKS, 13).stepsFrom({ x: 3100, z: 3767 }).get('3101,3766')).toBe(2);
});

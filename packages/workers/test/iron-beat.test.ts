import { expect, test } from 'bun:test';
import { CAST_TICKS, IronBeatPlan, LOCK_TICKS } from '../src/gather/iron-beat';
import { CAST_FROM, IronBeatCaster } from '../src/gather/iron-beat-run';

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
        const next = plan.next(last, at, back, lead && { last: cast, lead })!;
        expect(next.roll - last).toBeGreaterThanOrEqual(next.hit ? 2 : 3);
        expect(next.roll).toBeGreaterThan(back[next.rock]!);
        back[next.rock] = next.roll + plan.respawn;
        if (next.hit) hitRolls++;
        if (lead && next.cast !== undefined && next.cast < next.roll + 2 - lead) sent(next.cast);
        ({ roll: last, stand: at } = next);
    }
    return { ticks: last / ores, hitRolls, longest };
}

test('a hit gives the second rock of a tile after 2 ticks', () => {
    const next = new IronBeatPlan(ROCKS, 13).next(100, { x: 3100, z: 3767 }, ROCKS.map((_, i) => (i === 2 ? 113 : -Infinity)), { last: 95, lead: 1 }, 1)!;
    expect(next).toEqual({ stand: { x: 3100, z: 3767 }, rock: 5, roll: 102, hit: true, cast: 101 });
});

test('without hits an ore takes 3 ticks', () => {
    expect(play(new IronBeatPlan(ROCKS, 13), 30).ticks).toBeCloseTo(3, 0);
});

test.each([1, 2] as const)('with hits at lead %d an ore takes less than 2.9 ticks, and no monster gets a chance', lead => {
    const beat = play(new IronBeatPlan(ROCKS, 13), 60, lead);
    expect(beat.ticks).toBeLessThan(2.9);
    expect(beat.hitRolls).toBeGreaterThan(5);
    expect(beat.longest).toBeLessThanOrEqual(LOCK_TICKS);
});

test('a step around a rock corner counts as two steps', () => {
    expect(new IronBeatPlan(ROCKS, 13).stepsFrom({ x: 3100, z: 3767 }).get('3101,3766')).toBe(2);
});

test('a search one tick early answers for the state that the next tick shows', () => {
    const plan = new IronBeatPlan(ROCKS, 13), at = { x: 3100, z: 3767 }, clock = { last: 98, lead: 1 } as const;
    // Rock 0 comes back on tick 101. The next tick shows it, so its time is gone from the list.
    const early = plan.next(101, at, ROCKS.map((_, i) => (i === 0 ? 101 : i === 2 ? 114 : -Infinity)), clock);
    expect(plan.ready).toBe(0);
    expect(plan.next(101, at, ROCKS.map((_, i) => (i === 2 ? 114 : -Infinity)), clock)).toEqual(early!);
    expect(plan.ready).toBe(1);
    expect(plan.next(101, at, ROCKS.map((_, i) => (i === 3 ? 114 : -Infinity)), clock)).toEqual(new IronBeatPlan(ROCKS, 13).next(101, at, ROCKS.map((_, i) => (i === 3 ? 114 : -Infinity)), clock)!);
    expect(plan.ready).toBe(1);
});

/** A helper that stands at its tile, 5 tiles from the miner. */
function fakeHelper() {
    const sent: number[] = [];
    let tick = 100;
    const s = {
        tick: () => tick,
        direct: async (a: { type: string }) => { if (a.type === 'spellOnPlayer') sent.push(tick); return {}; },
        sdk: {
            getState: () => ({ player: { worldX: CAST_FROM.x, worldZ: CAST_FROM.z }, nearbyPlayers: [{ name: 'miner', index: 3, x: 3100, z: 3767 }] }),
            getSkillXp: () => sent.length,
            getSkill: () => ({ level: 10, baseLevel: 10 }),
            getInventory: () => [],
        },
    };
    return { caster: new IronBeatCaster(s as never, 'miner'), sent, next: () => { tick++; } };
}

test('a signal that comes after the step of the helper counts for the same tick', async () => {
    const { caster, sent, next } = fakeHelper();
    const told: [number, number][] = [];
    caster.tell = (tick, ago) => { told.push([tick, ago]); };
    // The helper alone sends its own casts, one each 5 ticks. Then the miner starts, and its signals come late in the tick.
    for (let i = 0; i < 8; i++) { await caster.step(); next(); }
    const from = sent.length;
    for (let m = 40; m < 60; m++) {
        const step = caster.step();
        if (m > 40) await new Promise(ok => setTimeout(ok, 1));
        else await step;
        caster.signal(m, m === 50 || m === 57);
        await step;
        next();
    }
    expect(sent.slice(from).filter(t => t >= 114)).toEqual([118, 125]);
    expect(told.filter(([m, ago]) => m > 45 && ago === 0).map(([m]) => m)).toEqual([50, 57]);
});

test('a lost signal does not make the next ones late', async () => {
    const { caster, sent, next } = fakeHelper();
    for (let m = 0; m < 40; m++) {
        // Signal 12 comes with signal 13.
        if (m === 13) caster.signal(12, false);
        if (m !== 12) caster.signal(m, m % 6 === 0);
        await caster.step();
        next();
    }
    expect(sent.filter(t => t >= 114).map(t => t - 100)).toEqual([18, 24, 30, 36]);
});

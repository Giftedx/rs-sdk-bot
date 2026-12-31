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

test('one late cast still holds the monsters off', () => {
    // npc_combat.rs2 lets a monster attack 8 ticks after the last cast.
    for (const lead of [1, 2] as const) expect(play(new IronBeatPlan(ROCKS, 13), 120, lead).longest + 1).toBeLessThan(8);
});

test('the search gives the same roll as the search with objects did', () => {
    // The choices of the search with objects: stand x, stand z, rock, roll, hit, cast.
    const plan = new IronBeatPlan(ROCKS, 13), never = -Infinity, seen: unknown[] = [];
    for (const [at, back, clock] of [
        [[3098, 3765], [113, never, never, never, 105, 104, 110, never], { last: 96, lead: 2 }],
        [[3102, 3765], [never, 109, never, 103, 106, never, 113, 108], { last: 98, lead: 1, now: false }],
        [[3100, 3764], [never, never, never, never, 113, never, never, never], undefined],
    ] as const) {
        const n = plan.next(100, { x: at[0], z: at[1] }, back, clock)!;
        seen.push([n.stand.x, n.stand.z, n.rock, n.roll, n.hit, n.cast]);
    }
    expect(seen).toEqual([[3098, 3766, 1, 103, false, 101], [3100, 3767, 2, 103, false, 104], [3098, 3765, 0, 103, false, undefined]]);
});

test('a step around a rock corner counts as two steps', () => {
    expect(new IronBeatPlan(ROCKS, 13).stepsFrom({ x: 3100, z: 3767 }).get('3101,3766')).toBe(2);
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

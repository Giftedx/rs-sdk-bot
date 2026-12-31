import { beforeAll, describe, expect, test } from 'bun:test';
import { initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { longbowsFor, storePays, treeSteps } from '../src/gather/bow-money';
import { FARM_TREES, firstGuess, follow, idOf, keepsRat, nearTree, NO_RAT, oneStep, OPEN_LEAVES, planLure, planRatBeat, planWalk, ratHeld, ratStep, ratTick, RAT_SPAWN, SHOT_STAND, steelChance, steelWorth, tileOf, type Gate, type Guess, type RatBeat, type RatInput, type Tile } from '../src/gather/rat-oaks';

beforeAll(() => { initPathfinding(); });
const steps = (path: readonly Tile[]) => path.slice(1).map((p, i) => Math.max(Math.abs(p[0] - path[i]![0]), Math.abs(p[1] - path[i]![1])));

describe('the lure of the rat', () => {
    const follow = (path: readonly Tile[], rat: Tile, gate: Gate): Tile => tileOf(path.slice(0, -1).reduce((r, p) => ratStep(r, idOf(...p), gate), idOf(...rat)));

    test('a walk brings the rat through the open gate, and with the gate shut to the oaks', () => {
        const out = planLure(SHOT_STAND, RAT_SPAWN, 'open')!;
        expect(Math.max(...steps(out))).toBe(1);
        expect(out.at(-1)).toEqual(OPEN_LEAVES[0]!);
        expect(out.every(p => keepsRat(...p))).toBe(true);
        const rat = follow(out, RAT_SPAWN, 'open');
        expect(rat[1]).toBeGreaterThanOrEqual(3314);
        const west = planLure(OPEN_LEAVES[0]!, rat, 'shut')!;
        expect(west.every(p => keepsRat(...p))).toBe(true);
        const end = follow(west, rat, 'shut');
        expect(Math.max(Math.abs(end[0] - 3003), Math.abs(end[1] - 3312))).toBeLessThanOrEqual(2);
        expect(out.length + west.length).toBeLessThan(80);
    });
    test('another monster in the gate stops the rat, and the player plans another way', () => {
        const rat = idOf(3031, 3313), me = idOf(3033, 3314);
        expect(tileOf(ratStep(rat, me, 'open'))).toEqual([3032, 3314]);
        expect(tileOf(ratStep(rat, me, 'open', new Set([idOf(3032, 3313)])))).toEqual([3031, 3314]);
        expect(ratStep(rat, me, 'open', new Set([idOf(3032, 3313), idOf(3031, 3314)]))).toBe(rat);
        expect(planLure([3033, 3314], [3031, 3313], 'open', false, new Set([idOf(3032, 3313)]))).toBeDefined();
    });
    test('the open leaf stops a step to the west', () => {
        expect(tileOf(ratStep(idOf(3031, 3314), idOf(3026, 3314), 'open'))).toEqual([3031, 3314]);
        expect(tileOf(ratStep(idOf(3031, 3314), idOf(3026, 3314), 'shut'))).toEqual([3030, 3314]);
    });
});

describe('the beat of the rolls', () => {
    const worth = FARM_TREES.map(t => (t.oak ? steelWorth(true, 60) : 0));
    const rate = (start: RatBeat, runs: boolean, ticks = 160): number => {
        let s = start, rolls = 0;
        for (let i = 0; i < ticks; i++) { const n = ratTick(s, planRatBeat(s, worth, runs)); s = n; if (n.roll) rolls++; }
        return ticks / rolls;
    };
    const stand = { me: idOf(3003, 3312), delay: -1, chop: -1 };
    test('one rat gives 2 rolls in 5 ticks with run energy, 3 in 8 without, and the knife alone 1 in 3', () => {
        expect(rate({ ...stand, rat: idOf(3004, 3312), due: 0 }, true)).toBeLessThan(2.56);
        expect(rate({ ...stand, rat: idOf(3004, 3312), due: 0 }, false)).toBeLessThan(2.75);
        expect(rate({ ...stand, rat: idOf(3003, 3312), due: NO_RAT }, true)).toBeCloseTo(3, 0);
    });
    test('a tile round the corner of a tree needs a run', () => {
        expect(oneStep(idOf(3004, 3312), idOf(3005, 3312))).toBe(true);
        expect(oneStep(idOf(3004, 3312), idOf(3005, 3311))).toBe(false);
    });
    test('a hit sets the timer only for a player with no open interaction and no path', () => {
        const b: RatBeat = { me: idOf(3003, 3312), rat: idOf(3004, 3312), due: 0, delay: -1, chop: -1 };
        expect(ratTick(b, {})).toMatchObject({ hit: true, delay: 0, roll: false });
        expect(ratTick({ ...b, chop: 1 }, {})).toMatchObject({ hit: true, delay: 2 });
        expect(ratTick(b, { move: idOf(3003, 3311) })).toMatchObject({ hit: true, delay: -1 });
        expect(ratTick({ ...b, delay: 0 }, { click: 1 })).toMatchObject({ roll: true });
    });
});

describe('clicks that arrive one tick late', () => {
    /** Play the server's rules with late ticks, and let the player see only its tile, the hit, the swing and the log. */
    const play = (share: number, ticks: number) => {
        let seed = 7, held: RatInput | undefined, fresh = false, rolls = 0, wrong = 0, guesses: readonly Guess[] = firstGuess();
        let real: RatBeat = { me: idOf(3003, 3312), rat: idOf(3004, 3312), due: 0, delay: -1, chop: -1 };
        const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
        const up = FARM_TREES.map(() => true), chance = FARM_TREES.map(t => steelChance(t.oak, 60)), worth = FARM_TREES.map(t => (t.oak ? steelWorth(true, 60) : 0));
        for (let t = 0; t < ticks; t++) {
            const sent = planRatBeat({ ...real, delay: guesses[0]!.delay, chop: guesses[0]!.chop }, worth, true), from = real.me;
            let input: RatInput = sent;
            if (held) {
                const last = sent.click !== undefined || sent.move !== undefined || sent.clear ? sent : held;
                input = { ...last, knife: held.knife || sent.knife };
                held = undefined;
            } else if (Object.keys(sent).length && random() < share) { held = sent; input = {}; }
            const next: ReturnType<typeof ratTick> = ratTick(real, input), first: boolean = next.chop >= 0 && (input.click !== undefined || fresh), swing: boolean = first && !(real.delay < 0 && !input.knife);
            fresh = first && !swing;
            if (next.roll) rolls++;
            const log = next.roll && random() < chance[next.chop]!;
            guesses = follow(guesses, from, sent, { me: next.me, hit: next.hit, swing, log, up }, chance);
            real = next;
            if (guesses[0]!.delay !== real.delay || guesses[0]!.chop !== real.chop) wrong++;
        }
        return { rate: ticks / rolls, wrong };
    };
    test('the player knows the timer exactly while each click is on time', () => { expect(play(0, 200)).toEqual({ rate: 2.5, wrong: 0 }); });
    test('with more late clicks than the live server has, the player finds the timer again and keeps the beat', () => {
        const late = play(0.02, 450);
        expect(late.rate).toBeLessThan(2.8);
        expect(late.wrong).toBeGreaterThan(0);
        expect(late.wrong).toBeLessThan(45);
    });
});

test('a rat that another animal holds is no hit to wait for', () => {
    const was: RatBeat = { me: idOf(3002, 3312), rat: idOf(3004, 3312), due: 0, delay: -1, chop: -1 };
    expect(ratHeld(was, { me: was.me, rat: was.rat, hit: false })).toBe(true);
    expect(ratHeld(was, { me: was.me, rat: idOf(3003, 3312), hit: false })).toBe(false);
    expect(ratHeld({ ...was, rat: idOf(3003, 3312), due: 2 }, { me: was.me, rat: idOf(3003, 3312), hit: false })).toBe(false);
});

describe('the way to the next tree', () => {
    const down = FARM_TREES.map(() => 0), worth = down.map((_, i) => (i === 10 ? 500 : 0));
    test('the cut comes 2 ticks before the first chop, not at the start of a walk of 3 steps', () => {
        let s: RatBeat = { me: idOf(3002, 3312), rat: idOf(3003, 3312), due: 9, delay: -1, chop: -1 };
        const inputs: RatInput[] = [];
        for (let t = 0; t < 8 && !inputs.some(i => i.click !== undefined); t++) {
            const input = nearTree(s.me, worth, true) ? planRatBeat(s, worth, true) : planWalk(s, worth, true)!;
            inputs.push(input);
            s = ratTick(s, input);
        }
        expect(inputs.map(i => i.knife ?? false)).toEqual([false, true, false, false]);
        expect(inputs[3]!.click).toBe(10);
        expect(ratTick({ ...s, delay: 0 }, inputs[3]!).roll).toBe(true);
    });
    test('an oak that is back soon is worth the wait, and a tree out of reach of the rat is not', () => {
        const oak = FARM_TREES.map((_, i) => (i === 1 ? 700 : 0)), me = idOf(3003, 3312), eta = oak.map(() => 3);
        expect(nearTree(me, oak, true, eta)).toBe(true);
        expect(nearTree(me, oak, true, oak.map(() => 9))).toBe(false);
        expect(planWalk({ me, rat: me, due: 9, delay: -1, chop: -1 }, down, true)).toBeUndefined();
    });
});

describe('the money for the axe', () => {
    test('the store pays 3% less for each unit on the shelf and never less than 10%', () => {
        expect(storePays(60, 6)).toBe(115);
        expect(storePays(23, 5)).toBe(37);
        expect(storePays(60, 1, 30)).toBe(6);
        expect(longbowsFor(115, 0)).toBe(6);
        expect(longbowsFor(0, 0)).toBe(0);
    });
    test('the steps to a tree end beside it', () => {
        const open = (x: number) => x !== 5;
        expect(treeSteps({ x: 0, z: 0 }, [{ x: 3, z: 0 }], open)).toEqual([{ x: 3, z: 0, steps: 2 }]);
        expect(treeSteps({ x: 0, z: 0 }, [{ x: 9, z: 0 }], open, 8)).toEqual([]);
    });
});

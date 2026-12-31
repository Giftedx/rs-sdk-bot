import { beforeAll, describe, expect, test } from 'bun:test';
import { initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { FARM_TREES, idOf, LURE_GOAL, steelWorth, theFarm } from '../src/gather/rat-oaks';
import { inMulti, pairTick, planPairBeat, planPairLure, type PairBeat } from '../src/gather/rat-pair';

beforeAll(() => initPathfinding());
describe('two rats at the oaks south of Falador', () => {
    test('the plan gives a roll in about 2 ticks beside an oak that stands', () => {
        const worth = FARM_TREES.map(t => (t.oak ? steelWorth(true, 70) : 0)), { beside } = theFarm();
        const stand = beside.findIndex((k, i) => k.includes(1) && inMulti(i));
        let s: PairBeat = { me: stand, rats: [stand, stand], due: [0, 0], delay: -1, chop: -1 }, rolls = 0, slow = 0;
        s = { ...s, rats: [idOf(...LURE_GOAL), theFarm().near[idOf(...LURE_GOAL)]![0]!] };
        for (let t = 0; t < 100; t++) {
            const from = performance.now(), n = pairTick(s, planPairBeat(s, worth, true));
            if (t) slow = Math.max(slow, performance.now() - from);
            if (n.roll) rolls++;
            s = n;
        }
        console.log(`PAIR rolls=${rolls} in 100 ticks, slowest plan ${slow.toFixed(0)} ms`);
        expect(rolls).toBeGreaterThanOrEqual(46);
    });
    test('the lure brings both rats out of the pen and into the zone', () => {
        const starts = [
            ['open', [3021, 3293], [3019, 3296], [3015, 3295]], ['open', [3021, 3293], [3016, 3293], [3017, 3294]], ['shut', [3031, 3314], [3031, 3317], [3034, 3315]],
        ] as const;
        for (const [gate, me, a, b] of starts) {
            const pair = [idOf(a[0], a[1]), idOf(b[0], b[1])] as const, from = performance.now(), path = planPairLure(me, pair, gate, 0) ?? planPairLure(me, pair, gate, 1);
            console.log(`LURE ${gate} ticks=${path?.length} ms=${(performance.now() - from).toFixed(0)} ${path?.map(t => t.join(',')).join(' ')}`);
            expect(path).toBeDefined();
        }
    });
    test('the zone ends east of 3007', () => {
        expect([inMulti(idOf(3007, 3304)), inMulti(idOf(3008, 3304)), inMulti(idOf(3007, 3303))]).toEqual([true, false, false]);
    });
});

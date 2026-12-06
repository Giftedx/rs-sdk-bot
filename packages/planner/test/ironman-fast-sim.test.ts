import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
    fastSimulateForTest, guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities,
    loadIronmanSeeds, optimizeIronmanSchedule, shelfCostSpan, shelfUnitPrice,
    simulateIronmanSchedule, simulateResumed,
} from '../src/ironman-model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test('shelfCostSpan matches iterative shelfUnitPrice across pre-cap, boundary, and saturated tail ranges', () => {
    for (const unitCost of [1, 4, 15, 250]) {
        for (const k0 of [0, 1, 250, 498, 499, 500, 501, 1200]) {
            for (const units of [0, 1, 2, 5, 200, 500, 750, 1500]) {
                let expected = 0;
                for (let k = k0; k < k0 + units; k++) expected += shelfUnitPrice(unitCost, k);
                expect(shelfCostSpan(unitCost, k0, units)).toBe(expected);
            }
        }
    }
});

test('fastSimulateForTest matches simulateResumed and simulateIronmanSchedule bit-for-bit across 500 random perturbations', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const byId = new Map(activities.map(a => [a.id, a]));
    const guide = guideStaticOrder(activities);

    for (const mode of ['floor', 'realistic'] as const) {
        let base = [...guide];
        let rng = mode === 'floor' ? 12345 : 67890;
        const rand = (k: number) => {
            rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
            return (rng >>> 8) % k;
        };
        let feasibleCount = 0;
        let infeasibleCount = 0;
        for (let iter = 0; iter < 250; iter++) {
            const cand = [...base];
            for (let m = 0, moves = 1 + rand(2); m < moves; m++) {
                const len = 1 + rand(3);
                const i = rand(cand.length - len + 1);
                const block = cand.splice(i, len);
                cand.splice(rand(cand.length + 1), 0, ...block);
            }
            const ref = simulateResumed(cand, base, activities, snapshot, mode);
            const fastFresh = fastSimulateForTest(cand, activities, snapshot, mode);
            const fastCheckpointed = fastSimulateForTest(cand, activities, snapshot, mode, base);

            expect(fastFresh.ok).toBe(ref.ok);
            expect(fastCheckpointed.ok).toBe(ref.ok);
            if (ref.ok && fastFresh.ok && fastCheckpointed.ok) {
                feasibleCount++;
                expect(fastFresh.unfinishedBoards).toBe(ref.result.unfinishedBoards);
                expect(fastFresh.rankSum).toBe(ref.result.rankSum);
                expect(fastFresh.boardTickSum).toBe(ref.result.boardTickSum);
                expect(fastFresh.overallFinish).toBe(ref.result.overallFinish);
                expect(fastFresh.qpFinish).toBe(ref.result.qpFinish);
                expect(fastFresh.endTick).toBe(ref.result.endTick);

                expect(fastCheckpointed.unfinishedBoards).toBe(ref.result.unfinishedBoards);
                expect(fastCheckpointed.rankSum).toBe(ref.result.rankSum);
                expect(fastCheckpointed.boardTickSum).toBe(ref.result.boardTickSum);
                expect(fastCheckpointed.overallFinish).toBe(ref.result.overallFinish);
                expect(fastCheckpointed.qpFinish).toBe(ref.result.qpFinish);
                expect(fastCheckpointed.endTick).toBe(ref.result.endTick);

                if (iter < 10) {
                    const full = simulateIronmanSchedule(cand, activities, snapshot, mode);
                    expect(fastFresh.rankSum).toBe(full.rankSum);
                    expect(fastFresh.boardTickSum).toBe(full.boardTickSum);
                    expect(fastFresh.endTick).toBe(full.endTick);
                }
                if (rand(4) === 0) base = cand;
            } else {
                infeasibleCount++;
            }
        }
        expect(feasibleCount).toBeGreaterThan(20);
        expect(infeasibleCount).toBeGreaterThan(20);
    }
    // Check base guide full evaluation preserves byId integrity
    const baseFull = simulateIronmanSchedule(guide, activities, snapshot, 'realistic');
    const baseFast = fastSimulateForTest(guide, activities, snapshot, 'realistic');
    expect(baseFast.ok).toBe(true);
    if (baseFast.ok) {
        expect(baseFast.rankSum).toBe(baseFull.rankSum);
        expect(baseFast.boardTickSum).toBe(baseFull.boardTickSum);
        expect(baseFast.endTick).toBe(baseFull.endTick);
    }
    void byId;
});

test('optimizeIronmanSchedule is deterministic and matches fastSimulateForTest on optimized floor, realistic, and seeded runs', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const seed = loadIronmanSeeds('realistic')[0]!;

    const f1 = optimizeIronmanSchedule(activities, snapshot, 'floor');
    const f2 = optimizeIronmanSchedule(activities, snapshot, 'floor');
    expect(f1.order.map(s => s.id)).toEqual(f2.order.map(s => s.id));
    expect(f1.boardTickSum).toBe(f2.boardTickSum);

    const r1 = optimizeIronmanSchedule(activities, snapshot, 'realistic');
    const s1 = optimizeIronmanSchedule(activities, snapshot, 'realistic', [seed]);
    for (const [mode, res] of [['floor', f1], ['realistic', r1], ['realistic', s1]] as const) {
        const check = fastSimulateForTest(res.order.map(s => s.id), activities, snapshot, mode);
        expect(check.ok).toBe(true);
        if (check.ok) {
            expect(check.unfinishedBoards).toBe(res.unfinishedBoards);
            expect(check.rankSum).toBe(res.rankSum);
            expect(check.boardTickSum).toBe(res.boardTickSum);
            expect(check.overallFinish).toBe(res.overallFinish);
            expect(check.qpFinish).toBe(res.qpFinish);
            expect(check.endTick).toBe(res.endTick);
        }
    }
}, 30_000);

import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
    guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities, simulateIronmanSchedule, simulateResumed, type IronmanScheduleResult,
} from '../src/ironman-model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

// The search simulates each candidate from the states of the order it was made from and stops at the join
// (ironman-model.ts SimCheckpoints). Candidates made as the search makes them must give the result of a run from the
// first step: the same reason when a gate fails, every field but the placed steps when the order is feasible.
const fields = ({ order: _order, ...rest }: IronmanScheduleResult) => rest;

test('a resumed and joined run equals a run from the first step, for block moves and kicks of the guide order', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    let base = guideStaticOrder(activities);
    let rng = 12345;
    const rand = (k: number) => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return (rng >>> 8) % k;
    };
    let feasible = 0, joinedBase = 0;
    // Gates such as watchtower after ranged-dragons make most random moves infeasible: 400 candidates gave 35 feasible.
    for (let c = 0; c < 600; c++) {
        const cand = [...base];
        for (let m = 0, moves = 1 + rand(3); m < moves; m++) {
            const len = 1 + rand(3);
            const block = cand.splice(rand(cand.length - len + 1), len);
            cand.splice(rand(cand.length + 1), 0, ...block);
        }
        let full: { ok: true; result: IronmanScheduleResult } | { ok: false; reason: string };
        try { full = { ok: true, result: simulateIronmanSchedule(cand, activities, snapshot, 'realistic') }; }
        catch (e) { full = { ok: false, reason: (e as Error).message }; }
        const resumed = simulateResumed(cand, base, activities, snapshot, 'realistic');
        expect(resumed.ok).toBe(full.ok);
        if (resumed.ok && full.ok) {
            expect(fields(resumed.result)).toEqual(fields(full.result));
            feasible++;
            // Walk on to a feasible neighbour now and then, so later candidates start from other orders.
            if (rand(4) === 0) { base = cand; joinedBase++; }
        } else if (!resumed.ok && !full.ok) {
            expect(resumed.reason).toBe(full.reason);
        }
    }
    expect(feasible).toBeGreaterThan(40);
    expect(joinedBase).toBeGreaterThan(5);
});

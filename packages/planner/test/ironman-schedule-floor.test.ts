import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { fastSimulateForTest, loadFullHiscoreBoards, loadIronmanActivities, optimizeIronmanSchedule } from '../src/ironman-model';

// Give the two complete floor searches their own budget and shard weight.
test('floor search is deterministic and agrees with fast simulation on all finish times and scores', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(join(import.meta.dir, 'fixtures', 'hiscores-frozen.json'));
    const first = optimizeIronmanSchedule(activities, snapshot, 'floor');
    const second = optimizeIronmanSchedule(activities, snapshot, 'floor');
    const ids = first.order.map(s => s.id);
    expect(ids).toEqual(second.order.map(s => s.id));
    expect(first.boardTickSum).toBe(second.boardTickSum);

    const check = fastSimulateForTest(ids, activities, snapshot, 'floor');
    expect(check.ok).toBe(true);
    if (check.ok) {
        expect(check.unfinishedBoards).toBe(first.unfinishedBoards);
        expect(check.rankSum).toBe(first.rankSum);
        expect(check.boardTickSum).toBe(first.boardTickSum);
        expect(check.overallFinish).toBe(first.overallFinish);
        expect(check.qpFinish).toBe(first.qpFinish);
        expect(check.endTick).toBe(first.endTick);
    }
}, 30_000);

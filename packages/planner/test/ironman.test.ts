import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { xpForLevel } from '../src/curve';
import { MAX_QP, SKILLS, XP99 } from '../src/haggis/model';
import {
    guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities, optimizeIronmanSchedule,
    projectedBoardRank, rankOptimizationLevers, simulateIronmanSchedule, type HiscoreEntry,
    type IronmanActivity,
} from '../src/ironman-model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test('ironman-boards.json sums to exact 145 QP and reaches 19x99 in both static and optimized schedules', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);

    const questQp = activities.reduce((sum, a) => sum + (a.qp ?? 0), 0);
    expect(questQp).toBe(MAX_QP);

    for (const mode of ['floor', 'realistic'] as const) {
        const guide = simulateIronmanSchedule(guideStaticOrder(activities), activities, snapshot, mode);
        const opt = optimizeIronmanSchedule(activities, snapshot, mode);

        expect(guide.qp).toBe(MAX_QP);
        expect(opt.qp).toBe(MAX_QP);
        expect(guide.overallFinish).not.toBeNull();
        expect(opt.overallFinish).not.toBeNull();
        expect(guide.qpFinish).not.toBeNull();
        expect(opt.qpFinish).not.toBeNull();

        for (const sk of SKILLS) {
            expect(guide.skillsXp[sk]).toBeGreaterThanOrEqual(XP99);
            expect(opt.skillsXp[sk]).toBeGreaterThanOrEqual(XP99);
        }

        expect(opt.boardTickSum).toBeLessThan(guide.boardTickSum);
        expect(opt.skillTickSum).toBeLessThan(guide.skillTickSum);
        expect(opt.rankSum).toBeLessThanOrEqual(guide.rankSum);
        expect(opt.top21Count).toBeGreaterThanOrEqual(guide.top21Count);
    }
});

test('simulateIronmanSchedule enforces prerequisite, minLevel, and minQp invariants', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const badOrder = [...guideStaticOrder(activities)];
    const legendIdx = badOrder.indexOf('legends-quest');
    badOrder.splice(legendIdx, 1);
    badOrder.unshift('legends-quest');

    expect(() => simulateIronmanSchedule(badOrder, activities, snapshot, 'realistic')).toThrow(/requires/i);
});

test('dead-tick absorption eliminates or reduces guest foreground ticks', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const opt = optimizeIronmanSchedule(activities, snapshot, 'realistic');
    const fletch = opt.order.find(s => s.id === 'fletch-arrows');
    expect(fletch).toBeDefined();
    expect(fletch!.absorbedTicks).toBeGreaterThan(0);

    // Partial absorption overflow check: 150-tick guest inside 100-tick host leaves 50 foreground ticks.
    const mini: IronmanActivity[] = [
        {
            id: 'host',
            label: 'Host',
            guideOrder: 1,
            kind: 'skill',
            ticks: { floor: 500, realistic: 500 },
            deadTicks: { floor: 100, realistic: 100 },
            evidence: 'ESTIMATE',
            source: 'test',
        },
        {
            id: 'guest',
            label: 'Guest',
            guideOrder: 2,
            kind: 'skill',
            qp: MAX_QP,
            requires: ['host'],
            inside: 'host',
            ticks: { floor: 150, realistic: 150 },
            xp: Object.fromEntries(SKILLS.map(s => [s, XP99])),
            lump: true,
            evidence: 'ESTIMATE',
            source: 'test',
        },
    ];
    const sim = simulateIronmanSchedule(['host', 'guest'], mini, snapshot, 'realistic');
    expect(sim.order[1]!.absorbedTicks).toBe(100);
    expect(sim.order[1]!.workTicks).toBe(50);
    expect(sim.endTick).toBe(550);
});

test('projectedBoardRank places times strictly against top-21 rows and max-level ties', () => {
    const rows: HiscoreEntry[] = Array.from({ length: 21 }, (_, i) => ({
        rank: i + 1,
        name: `p${i + 1}`,
        level: i < 19 ? 99 : 98,
        ticks: 1000 + i * 500,
    }));

    expect(projectedBoardRank(rows, 999)).toMatchObject({ rank: 1, top21: true, gapTo1: -1 });
    expect(projectedBoardRank(rows, 1000)).toMatchObject({ rank: 2, top21: true, gapTo1: 0 });
    expect(projectedBoardRank(rows, 9900)).toMatchObject({ rank: 19, top21: true });
    expect(projectedBoardRank(rows, 12000)).toMatchObject({ rank: 20, top21: true });
    expect(projectedBoardRank(rows, null)).toMatchObject({ rank: null, top21: false });
});

test('rankOptimizationLevers weights early activities with high downstream board count above late grinds', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const opt = optimizeIronmanSchedule(activities, snapshot, 'realistic');
    const levers = rankOptimizationLevers(opt, 20);
    expect(levers.length).toBeGreaterThan(5);
    for (let i = 1; i < levers.length; i++) {
        expect(levers[i - 1]!.boardTicksSaved10Pct).toBeGreaterThanOrEqual(levers[i]!.boardTicksSaved10Pct);
    }
    const maxDownstream = levers[0]!.downstreamBoards;
    expect(maxDownstream).toBeGreaterThan(10);
    expect(xpForLevel(99)).toBe(XP99);
});

import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { xpForLevel } from '../src/curve';
import { MAX_QP, SKILLS, XP99 } from '../src/haggis/model';
import { parseCliMode } from '../src/ironman-cli';
import {
    guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities, optimizeIronmanSchedule,
    projectedBoardRank, rankOptimizationLevers, simulateIronmanSchedule, validateIronmanActivities,
    type HiscoreEntry, type IronmanActivity,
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
        expect(guide.unfinishedBoards).toBe(0);
        expect(opt.unfinishedBoards).toBe(0);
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

test('simulateIronmanSchedule enforces prerequisite, minQp, and minLevel invariants', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = guideStaticOrder(activities);

    // 1. Prerequisite invariant
    const badReq = ['legends-quest', ...base.filter(id => id !== 'legends-quest')];
    expect(() => simulateIronmanSchedule(badReq, activities, snapshot, 'realistic')).toThrow(/requires/i);

    // 2. minQp invariant: dragon-slayer needs 32 QP even after pray-43-unlock
    const noEarlyQp = [...base];
    const prayIdx = noEarlyQp.indexOf('pray-43-unlock');
    const dsIdx = noEarlyQp.indexOf('dragon-slayer');
    noEarlyQp.splice(dsIdx, 1);
    noEarlyQp.splice(prayIdx + 1, 0, 'dragon-slayer');
    expect(() => simulateIronmanSchedule(noEarlyQp, activities, snapshot, 'realistic')).toThrow(/32 QP/i);

    // 3. minLevel invariant: sea-slug needs firemaking 30 before fm-30-unlock or fm-willows
    const earlySlug = ['sea-slug', ...base.filter(id => id !== 'sea-slug')];
    expect(() => simulateIronmanSchedule(earlySlug, activities, snapshot, 'realistic')).toThrow(/firemaking 30/i);
});

test('adjacent inside absorption reduces guest ticks, stamps inside host window, and refuses separated retroactive absorption', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const opt = optimizeIronmanSchedule(activities, snapshot, 'realistic');
    const fletch = opt.order.find(s => s.id === 'fletch-arrows');
    expect(fletch).toBeDefined();
    expect(fletch!.absorbedTicks).toBeGreaterThan(0);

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
            id: 'spacer',
            label: 'Spacer',
            guideOrder: 2,
            kind: 'prep',
            ticks: { floor: 200, realistic: 200 },
            evidence: 'ESTIMATE',
            source: 'test',
        },
        {
            id: 'guest',
            label: 'Guest',
            guideOrder: 3,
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

    const adjacent = simulateIronmanSchedule(['host', 'guest', 'spacer'], mini, snapshot, 'realistic');
    expect(adjacent.order[1]!.absorbedTicks).toBe(100);
    expect(adjacent.order[1]!.workTicks).toBe(50);
    expect(adjacent.endTick).toBe(750);

    // Separated guest after spacer cannot retroactively consume deadTicks from host.
    const separated = simulateIronmanSchedule(['host', 'spacer', 'guest'], mini, snapshot, 'realistic');
    expect(separated.order[2]!.absorbedTicks).toBe(0);
    expect(separated.order[2]!.workTicks).toBe(150);
    expect(separated.endTick).toBe(850);
});

test('validateIronmanActivities and parseCliMode fail fast on invalid rates or flags', () => {
    expect(() => parseCliMode(['--mode=bogus'])).toThrow(/Invalid --mode=bogus/);
    expect(parseCliMode(['--mode=floor'])).toBe('floor');
    expect(parseCliMode([])).toBe('realistic');

    expect(() => validateIronmanActivities([
        {
            id: 'bad-rate',
            label: 'Bad rate',
            guideOrder: 1,
            kind: 'skill',
            qp: MAX_QP,
            train: { skill: 'mining', toLevel: 99, xpPerTick: { floor: 0, realistic: 10 } },
            evidence: 'ESTIMATE',
            source: 'test',
        },
    ])).toThrow(/xpPerTick\.floor/);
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
    expect(levers[0]!.downstreamBoards).toBeGreaterThan(10);
    expect(xpForLevel(99)).toBe(XP99);
});

test('calibrated ironman-boards.json skill rates match cold bench measurements and server XP bounds', () => {
    const byId = new Map(loadIronmanActivities().map(a => [a.id, a]));
    // Trout 1,750 XP / Salmon 2,250 XP at 25x over 3.00t/fish -> max 750 XP/t pure Salmon, 667 XP/t 50/50 floor.
    expect(byId.get('cook-catherby')?.train?.xpPerTick).toMatchObject({ floor: 667, realistic: 550, evidence: 'MEASURED' });
    expect(byId.get('rc-fire-body')?.train?.xpPerTick).toMatchObject({ floor: 32.5, realistic: 30.7, evidence: 'MEASURED' });
    expect(byId.get('wc-3t-draynor')?.train?.xpPerTick).toMatchObject({ floor: 332, realistic: 296, evidence: 'MEASURED' });
    expect(byId.get('fish-3t-shilo')?.train?.xpPerTick).toMatchObject({ floor: 374.5, realistic: 310, evidence: 'MEASURED' });
    expect(byId.get('thieve-knights')?.train?.xpPerTick).toMatchObject({ floor: 722, realistic: 550, evidence: 'MEASURED' });
});

import { expect, test } from 'bun:test';
import { join } from 'node:path';
import {
    calibratedWork, fastSimulateForTest, guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities, simulateIronmanSchedule,
    validateIronmanActivities, type IronmanActivity, type WorkCalibration,
} from '../src/ironman-model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');
const cal = (floor: number, realistic: number): WorkCalibration => ({
    factor: { floor, realistic }, run: '1', seeds: [7, 8, 9], ticks: [10, 11, 12], travel: { floor: 0, realistic: 0 }, planWork: { floor: 10, realistic: 10 },
});

test('calibratedWork multiplies the work by the mode factor, keeps 0 work and at least 1 tick', () => {
    expect(calibratedWork({ calibration: cal(0.5, 1.25) }, 'realistic', 1000)).toBe(1250);
    expect(calibratedWork({ calibration: cal(0.5, 1.25) }, 'floor', 1001)).toBe(501);
    expect(calibratedWork({ calibration: cal(0.0001, 0.0001) }, 'floor', 10)).toBe(1);
    expect(calibratedWork({ calibration: cal(0.5, 0.5) }, 'floor', 0)).toBe(0);
    expect(calibratedWork({}, 'realistic', 777)).toBe(777);
});

test('validateIronmanActivities refuses a calibration with no factor, a bad run or seeds and ticks of different lengths', () => {
    const acts = loadIronmanActivities();
    const withCal = (c: unknown) => acts.map(a => (a.id === 'cooks-assistant' ? { ...a, calibration: c } : a)) as IronmanActivity[];
    expect(() => validateIronmanActivities(withCal(cal(0.5, 0.5)))).not.toThrow();
    expect(() => validateIronmanActivities(withCal({ ...cal(0.5, 0.5), factor: { floor: 0, realistic: 1 } }))).toThrow(/invalid calibration/);
    expect(() => validateIronmanActivities(withCal({ ...cal(0.5, 0.5), run: 'abc' }))).toThrow(/invalid calibration/);
    expect(() => validateIronmanActivities(withCal({ ...cal(0.5, 0.5), ticks: [1, 2] }))).toThrow(/invalid calibration/);
});

test('both simulators apply a calibration to the step work, and coins per tick follow the uncalibrated work', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const bare = loadIronmanActivities().map(({ calibration: _, ...a }) => a as IronmanActivity);
    const order = guideStaticOrder(bare);
    // A lump `ticks` row, and a `train` row that earns coins per tick (thieve-knights).
    const scaled = bare.map(a => (a.id === 'cooks-assistant' ? { ...a, calibration: cal(0.5, 0.5) } : a.id === 'thieve-knights' ? { ...a, calibration: cal(2, 2) } : a));
    for (const mode of ['floor', 'realistic'] as const) {
        const before = simulateIronmanSchedule(order, bare, snapshot, mode);
        const after = simulateIronmanSchedule(order, scaled, snapshot, mode);
        const step = (r: typeof before, id: string) => r.order.find(s => s.id === id)!;
        expect(step(after, 'cooks-assistant').workTicks).toBe(Math.max(1, Math.round(step(before, 'cooks-assistant').workTicks * 0.5)));
        expect(step(after, 'thieve-knights').workTicks).toBe(step(before, 'thieve-knights').workTicks * 2);
        expect(step(after, 'thieve-knights').coinsAfter).toBe(step(before, 'thieve-knights').coinsAfter);
        expect(after.skillsXp).toEqual(before.skillsXp);
        expect(after.boardTickSum).not.toBe(before.boardTickSum);
        const fast = fastSimulateForTest(order, scaled, snapshot, mode);
        expect(fast.ok && fast.boardTickSum).toBe(after.boardTickSum);
        expect(fast.ok && fast.endTick).toBe(after.endTick);
    }
});

test('a tool scales the work only after one of its rows, in both simulators, before the calibration', () => {
    const tool = { rows: ['restless-ghost'], factor: { floor: 0.5, realistic: 0.8 }, source: 'test' };
    const better = { rows: ['fm-30-unlock'], factor: { floor: 0.25, realistic: 0.4 }, source: 'test' };
    expect(calibratedWork({ tools: [tool] }, 'realistic', 1000)).toBe(1000);
    expect(calibratedWork({ tools: [tool] }, 'realistic', 1000, id => id === 'restless-ghost')).toBe(800);
    expect(calibratedWork({ tools: [tool], calibration: cal(0.5, 1.25) }, 'realistic', 1000, id => id === 'restless-ghost')).toBe(1000);
    // With two tools, the best one held counts.
    expect(calibratedWork({ tools: [better, tool] }, 'realistic', 1000, id => id === 'restless-ghost')).toBe(800);
    expect(calibratedWork({ tools: [tool, better] }, 'realistic', 1000, () => true)).toBe(400);
    const acts = loadIronmanActivities();
    const withTool = (t: unknown) => acts.map(a => (a.id === 'cooks-assistant' ? { ...a, tools: t } : a)) as IronmanActivity[];
    expect(() => validateIronmanActivities(withTool([tool, better]))).not.toThrow();
    expect(() => validateIronmanActivities(withTool([]))).toThrow(/invalid tools/);
    expect(() => validateIronmanActivities(withTool([{ ...tool, rows: ['no-such-row'] }]))).toThrow(/unknown tool row/);
    expect(() => validateIronmanActivities(withTool([{ ...tool, factor: { floor: 0, realistic: 1 } }]))).toThrow(/invalid tool/);

    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const bare = loadIronmanActivities().map(({ calibration: _, ...a }) => a as IronmanActivity);
    const tooled = withTool([tool]).map(({ calibration: _, ...a }) => a as IronmanActivity);
    const guide = guideStaticOrder(bare).filter(id => id !== 'cooks-assistant' && id !== 'restless-ghost');
    // Neither row has a gate: the tool row first, then last.
    for (const [order, held] of [[['restless-ghost', 'cooks-assistant', ...guide], true], [['cooks-assistant', 'restless-ghost', ...guide], false]] as const) {
        for (const mode of ['floor', 'realistic'] as const) {
            const before = simulateIronmanSchedule([...order], bare, snapshot, mode);
            const after = simulateIronmanSchedule([...order], tooled, snapshot, mode);
            const work = (r: typeof before) => r.order.find(s => s.id === 'cooks-assistant')!.workTicks;
            expect(work(after)).toBe(held ? Math.round(work(before) * tool.factor[mode]) : work(before));
            const fast = fastSimulateForTest([...order], tooled, snapshot, mode);
            expect(fast.ok && fast.boardTickSum).toBe(after.boardTickSum);
            expect(fast.ok && fast.endTick).toBe(after.endTick);
        }
    }
    // Two tools, both held before cooks-assistant: the better factor counts in both simulators.
    const two = withTool([tool, better]).map(({ calibration: _, ...a }) => a as IronmanActivity);
    const order = ['restless-ghost', 'fm-30-unlock', 'cooks-assistant', ...guide.filter(id => id !== 'fm-30-unlock')];
    for (const mode of ['floor', 'realistic'] as const) {
        const before = simulateIronmanSchedule([...order], bare, snapshot, mode);
        const after = simulateIronmanSchedule([...order], two, snapshot, mode);
        const work = (r: typeof before) => r.order.find(s => s.id === 'cooks-assistant')!.workTicks;
        expect(work(after)).toBe(Math.round(work(before) * better.factor[mode]));
        const fast = fastSimulateForTest([...order], two, snapshot, mode);
        expect(fast.ok && fast.boardTickSum).toBe(after.boardTickSum);
        expect(fast.ok && fast.endTick).toBe(after.endTick);
    }
});

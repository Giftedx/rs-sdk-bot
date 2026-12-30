import { expect, test } from 'bun:test';
import type { IronmanActivity, PlacedIronmanStep } from '../packages/planner/src/ironman-schedule';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { LIVE_MAX_QP } from '../packages/planner/src/ironman-hiscores';
import { calibrateRow, chainCalibrations, closingRows, parseChainRows, practiceTicks, scoredPoint } from './ironman-calibrate';

const line = (seed: number, row: string, ticks: number, cached = false) =>
    `route-chain s${seed}\tRun\t2026-01-01T00:00:00Z ROUTE_CHAIN_ROW ${JSON.stringify({ seed, segment: '00-start', cached, row, ticks, carried: true, logins: 1 })}\r`;

test('parseChainRows reads the ROUTE_CHAIN_ROW lines of each seed in log order', () => {
    const rows = parseChainRows([line(7, 'start', 2), line(7, 'a', 100), 'noise', line(8, 'a', 110)].join('\n'));
    expect([...rows.keys()]).toEqual([7, 8]);
    expect(rows.get(7)!.map(r => [r.row, r.ticks, r.logins])).toEqual([['start', 2, 1], ['a', 100, 1]]);
});

test('practiceTicks takes the mean of the seeds that ran a row', () => {
    const rows = parseChainRows([line(7, 'a', 100), line(8, 'a', 111), line(9, 'a', 9_000, true), line(7, 'b', 5)].join('\n'));
    expect(practiceTicks(rows)).toEqual({ a: 106, b: 5 });
});

test('closingRows takes the first row at which a board is complete, and the middle one of the seeds', () => {
    const full = xpForLevel(99);
    const state = (row: string, herblore: number, qp = 0) => `STAGE_STATE ${JSON.stringify({ stage: `plan-07-${row}`, account: 'x', qp, skills: { Herblore: herblore, Slayer: 5 } })}`;
    const seed = (...at99: number[]) => ['legends', 'druids', 'last'].map((row, i) => `noise\n${state(row, at99.includes(i) ? full : full - 1, i === 2 ? LIVE_MAX_QP : 0)}\r\n`).join('');
    // Herblore closes at druids in one seed and at legends in two. A seed that stopped early has no word on the last boards.
    expect(closingRows(new Map([[9, seed(0, 1, 2)], [10, seed(1, 2)], [11, seed(0, 1, 2)], [12, state('legends', 0)]]))).toEqual({ herblore: 'legends', questpoints: 'last' });
    expect(closingRows(new Map([[9, 'STAGE_STATELESS {']]))).toEqual({});
});

test('scoredPoint takes the tick of the 147 points from the quest clock, not the end of the row', () => {
    const point = (row: string, playtime: number, questClock: object | null) => `SESSION_CHECKPOINT ${JSON.stringify({ stage: `plan-07-${row}`, tick: 1, playtime, questClock })}\r\n`;
    const change = (before: number, qp: number, playtime: number) => ({ before, qp, playtime, playtimeMs: playtime * 400 });
    const seed = (at: number) => point('a', 50, change(140, 145, 40)) + point('fenk', 900, { ...change(149, 152, 890), earlier: [change(140, 145, 40), change(145, 147, at), change(147, 149, 700)] })
        + point('last', 950, { ...change(149, 152, 890), earlier: [change(145, 147, at)] });
    expect(scoredPoint(new Map([[7, seed(500)], [8, seed(520)]]), [7, 8])).toEqual({ row: 'fenk', after: [400, 380] });
    // A log with only the last change of the row does not tell the tick.
    expect(scoredPoint(new Map([[7, seed(500)], [8, point('fenk', 900, change(147, 149, 890))]]), [7, 8])).toBeNull();
    expect(scoredPoint(new Map([[7, point('a', 50, null)]]), [7])).toBeNull();
});

test('calibrateRow: realistic is the mean seed work over the plan work, floor the least, after the plan travel', () => {
    const r = calibrateRow([300, 340, 320], { floor: 90, realistic: 100 }, { floor: 200, realistic: 400 }, '42', [7, 8, 9]);
    if (!('calibration' in r)) throw new Error(r.skip);
    expect(r.calibration.factor).toEqual({ floor: 1.05, realistic: 0.55 });
    expect(r.calibration).toMatchObject({ run: '42', seeds: [7, 8, 9], ticks: [300, 340, 320] });
    expect(calibrateRow([1, 1, 1], { floor: 0, realistic: 0 }, { floor: 0, realistic: 0 }, '42', [7, 8, 9])).toEqual({ skip: 'plan work 0/0' });
    expect('skip' in calibrateRow([50, 60, 70], { floor: 55, realistic: 55 }, { floor: 10, realistic: 10 }, '42', [7, 8, 9])).toBe(true);
});

test('chainCalibrations simulates the chain order with no calibration and charges coin farm ticks as plan travel', () => {
    const act = (id: string, calibration?: IronmanActivity['calibration']) => ({ id, calibration } as IronmanActivity);
    const old = { factor: { floor: 9, realistic: 9 }, run: '1', seeds: [7], ticks: [1], travel: { floor: 0, realistic: 0 }, planWork: { floor: 1, realistic: 1 } };
    const acts = [act('a', old), act('b'), act('c')];
    const rows = parseChainRows([line(8, 'b', 220), line(8, 'a', 110), line(7, 'b', 200), line(7, 'a', 100)].join('\n'));
    const seen: string[][] = [];
    const simulate = (order: string[], list: IronmanActivity[]) => {
        seen.push(order);
        expect(list.every(a => a.calibration === undefined)).toBe(true);
        return order.map(id => ({ id, workTicks: 100, travelTicks: id === 'a' ? 10 : 0, coinFarmTicks: id === 'a' ? 10 : 0 } as PlacedIronmanStep));
    };
    const out = chainCalibrations(acts, rows, ['c', 'a', 'b'], '99', simulate);
    expect(seen).toEqual([['b', 'a', 'c'], ['b', 'a', 'c']]);
    expect(out.map(r => [r.id, r.after?.factor])).toEqual([['b', { floor: 2, realistic: 2.1 }], ['a', { floor: 0.8, realistic: 0.85 }]]);
    expect(out[1]!.before).toBe(old);
    expect(() => chainCalibrations(acts, parseChainRows([line(7, 'a', 1), line(8, 'b', 1)].join('\n')), [], '99', simulate)).toThrow(/Seed 8 ran rows/);
});

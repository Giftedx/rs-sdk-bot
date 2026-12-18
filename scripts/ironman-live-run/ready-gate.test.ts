import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { failedRunEnd } from '../../packages/practice/src/supervise';
import { loadIronmanNextOrder } from '../../packages/planner/src/ironman-schedule';
import { READY_ROWS_FILE, loadReadyRows, parseReadyRows, readyCut, readyStopLines, stageRowId } from './ready-gate';

const ok = { reviews: ['#2630'], practice: 'hosted run 47615381221 seeds 7,8,9', method: 'bronze axe is the best axe owned at the row' };
const plan = ['plan-00-start', 'plan-01-cooks-assistant', 'plan-02-waterfall', 'plan-03-fight-arena'].map(id => ({ id }));

describe('ready gate', () => {
    test('the committed file parses and names only rows of the fresh order', () => {
        const rows = [...loadReadyRows(READY_ROWS_FILE).keys()];
        const known = new Set(['start', ...(loadIronmanNextOrder() ?? [])]);
        expect(rows.filter(r => !known.has(r))).toEqual([]);
        expect(Object.keys(JSON.parse(readFileSync(READY_ROWS_FILE, 'utf8')).rows)).toEqual(rows);
    });

    test('stage ids map to plan rows', () => {
        expect(stageRowId('plan-01-cooks-assistant')).toBe('cooks-assistant');
        expect(stageRowId('plan-12b-waterfall')).toBe('waterfall');
        expect(stageRowId('manual-67-herb-edge')).toBe('herb-edge');
    });

    test('the run stops before the first stage whose row is not ready', () => {
        const ready = parseReadyRows(JSON.stringify({ rows: { start: ok, 'cooks-assistant': ok, 'fight-arena': ok } }));
        const cut = readyCut(plan, ready);
        expect(cut.run.map(s => s.id)).toEqual(['plan-00-start', 'plan-01-cooks-assistant']);
        // A ready row after the stop does not run: every earlier stage must be ready too.
        expect(cut.stop).toEqual({ stage: 'plan-02-waterfall', row: 'waterfall', index: 2 });
    });

    test('an empty file stops before the first stage, and a full one runs everything', () => {
        expect(readyCut(plan, new Map())).toEqual({ run: [], stop: { stage: 'plan-00-start', row: 'start', index: 0 } });
        const all = new Map(plan.map(s => [stageRowId(s.id), ok]));
        expect(readyCut(plan, all)).toEqual({ run: plan, stop: null });
    });

    test('a malformed file fails closed', () => {
        expect(() => parseReadyRows('{')).toThrow(/not JSON/);
        expect(() => parseReadyRows('{"rows":[]}')).toThrow(/object "rows"/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { waterfall: { practice: 'x' } } }))).toThrow(/reviews/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { waterfall: { reviews: ['2630'], practice: 'x' } } }))).toThrow(/reviews/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { waterfall: { reviews: ['#2630'], practice: ' ' } } }))).toThrow(/practice/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { waterfall: { reviews: ['#2630'], practice: 'x' } } }))).toThrow(/"method"/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { waterfall: { reviews: ['#2630'], practice: 'x', method: ' ' } } }))).toThrow(/"method"/);
        expect(() => parseReadyRows(JSON.stringify({ rows: { Waterfall: ok } }))).toThrow(/plan row id/);
    });

    test('the stop ends the swarm job as done: RESULT ok, no failure end', () => {
        const lines = readyStopLines({ stage: 'plan-02-waterfall', row: 'waterfall', index: 2 }, 2);
        expect(lines[0]).toBe('READY_STOP {"stage":"plan-02-waterfall","row":"waterfall","played":2}');
        const result = lines.at(-1)!;
        // supervise.ts ends a run as done on exit 0 with a last `RESULT ok` line, and never restarts it.
        expect(result).toMatch(/^RESULT ok\b/);
        expect(failedRunEnd(result, { died: false, hpFloor: false })).toBeNull();
    });
});

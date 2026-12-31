import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { failedRunEnd } from '../../packages/practice/src/supervise';
import { isProtectedIronmanName } from '../../packages/core/src/ironman-accounts';
import { IRONMAN_ORDER_OF, loadIronmanNextOrder } from '../../packages/planner/src/ironman-schedule';
import { readyOrderKey, readyRowCheck, readyStopOf } from '../../packages/core/src/ironman-ready-rows';
import { cutOrder, orderRefusal, PLAN_ACCOUNT_ENV, planCuts, planStages, usePlanAccount } from './plan-stages';
import { READY_ROWS_FILE, loadReadyRows, parseReadyRows, readyCut, readyStopLines, stageRowId } from './ready-gate';

const ok = { reviews: ['#2630'], practice: 'hosted run 47615381221 seeds 7,8,9', method: 'bronze axe is the best axe owned at the row' };
const plan = ['plan-00-start', 'plan-01-cooks-assistant', 'plan-02-waterfall', 'plan-03-fight-arena'].map(id => ({ id }));

describe('ready gate', () => {
    test('the committed file parses and names only rows of the fresh order', () => {
        const rows = [...loadReadyRows(READY_ROWS_FILE).keys()].filter(k => !k.startsWith('order:'));
        const known = new Set(['start', ...(loadIronmanNextOrder() ?? [])]);
        expect(rows.filter(r => !known.has(r))).toEqual([]);
        expect(Object.keys(JSON.parse(readFileSync(READY_ROWS_FILE, 'utf8')).rows)).toEqual(rows);
    });

    // The packet gate of the client goes by this list, so an account that is not on it could end its Iron Man status.
    test('each account of an order in ready-rows.json is on the list of protected names', () => {
        const orders = Object.keys((JSON.parse(readFileSync(READY_ROWS_FILE, 'utf8')) as { orders: object }).orders);
        const accountsOf = (order: string) => Object.keys(IRONMAN_ORDER_OF).filter(name => IRONMAN_ORDER_OF[name] === order);
        // An order without an account in the table carries the name of its account.
        const names = orders.flatMap(order => accountsOf(order).length ? accountsOf(order) : [order]);
        expect(orders.length).toBeGreaterThan(10);
        expect(names.filter(name => !isProtectedIronmanName(name))).toEqual([]);
    });

    test('MoreHaggis production 79-stage 22-board order has contiguous 79/79 ready-rows.json coverage', () => {
        const prevAcc = process.env[PLAN_ACCOUNT_ENV];
        const prevPub = process.env.IRONMAN_PUBLIC_PLAN;
        try {
            delete process.env.IRONMAN_PUBLIC_PLAN;
            usePlanAccount('MoreHaggis');
            const stages = planStages();
            const ready = loadReadyRows(READY_ROWS_FILE);
            const cut = readyCut(stages, ready);
            expect(stages).toHaveLength(79);
            expect(ready.has('qp-fenkenstrain')).toBe(true);
            expect(ready.has('slayer-99')).toBe(true);
            expect(cut.stop).toBeNull();
            expect(cut.run).toHaveLength(79);
        } finally {
            if (prevAcc === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else usePlanAccount(prevAcc);
            if (prevPub === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = prevPub;
        }
    });

    test('a strict run of an account with no order of its own refuses to start, and each registered account keeps its order', () => {
        const prevAcc = process.env[PLAN_ACCOUNT_ENV];
        try {
            for (const strict of [{ readyOnly: true }, { readyOnly: false }]) {
                for (const name of ['MoreHaggis', 'IronKilt', 'HaggisIron', 'DeadHaggis', 'NotHaggis', 'FastHaggis', 'HaggisAgain', 'HaggisBTW', 'HaggisNew', 'WeeHaggis', 'Haggisnt']) {
                    expect(orderRefusal(name, strict.readyOnly)).toBeNull();
                }
            }
            // The shared order without cuts passes every row check, so the missing entry must stop the run by itself.
            const why = orderRefusal('FreshName', true)!;
            for (const part of ['FreshName', 'IRONMAN_ORDER_OF', 'ironman-seeds.json']) expect(why).toContain(part);
            expect(orderRefusal('haggisnt', true)).toContain('haggisnt');
            // A protected name is strict without the flag too. An old account outside the list still plays the shared order.
            expect(orderRefusal('haggisnt', false)).toContain('haggisnt');
            expect(orderRefusal('IronHaggis', false)).toBeNull();
            usePlanAccount('FreshName');
            expect(() => cutOrder()).toThrow('FreshName');
            usePlanAccount('Haggisnt');
            expect(cutOrder()!.key).toStartWith('order:Haggisnt:');
        } finally {
            if (prevAcc === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else usePlanAccount(prevAcc);
        }
    });

    test('an order with cuts needs a whole practice route with the same cuts, and an order without cuts does not', () => {
        const prevAcc = process.env[PLAN_ACCOUNT_ENV], prevPub = process.env.IRONMAN_PUBLIC_PLAN;
        const rowsOnly = { rows: (JSON.parse(readFileSync(READY_ROWS_FILE, 'utf8')) as { rows: unknown }).rows };
        const proof = (cuts: string[]) => parseReadyRows(JSON.stringify({ ...rowsOnly, orders: { HardRockCafe: { practice: 'hosted run 1, 3/3 --qualify', cuts } } }));
        try {
            delete process.env.IRONMAN_PUBLIC_PLAN;
            usePlanAccount('HaggisNew');
            expect(cutOrder()).toBeUndefined();
            usePlanAccount('HardRockCafe');
            const stages = planStages(), own = cutOrder()!, cuts = planCuts();
            // Changed by a cut, and by the place of the row. A row that every order plays alike is not in the list.
            expect(own.rows.has('smith-superheat-shop-99')).toBe(true);
            expect(own.rows.has('body-talisman')).toBe(true);
            expect(own.rows.has('cooks-assistant')).toBe(true);
            expect(own.rows.has('merlins-crystal')).toBe(false);
            // Without the proof, or with the proof of other cuts, the run stops before the first changed row.
            for (const ready of [parseReadyRows(JSON.stringify(rowsOnly)), proof(cuts.slice(1))]) {
                const { run, stop } = readyCut(stages, ready, own);
                expect(run.length).toBeGreaterThan(0);
                expect(run.some(s => own.rows.has(stageRowId(s.id)))).toBe(false);
                expect(own.rows.has(stageRowId(stop!.stage))).toBe(true);
                expect(stop!.row).toBe(readyOrderKey('HardRockCafe', cuts));
                // The swarm starts the job again when the list holds the key of the stop line.
                expect(readyStopOf(readyStopLines(stop!, run.length).at(-1))).toEqual({ stage: stop!.stage, row: stop!.row });
            }
            expect(readyCut(stages, proof([...cuts].reverse()), own).stop).toBeNull();
            // A run that plays the stored order by another name plays its cuts and takes its proof.
            usePlanAccount('WeeHaggis');
            expect(planCuts()).toEqual(cuts);
            expect(cutOrder()).toEqual(own);
            expect(readyCut(planStages(), loadReadyRows(), cutOrder()).stop).toBeNull();
        } finally {
            if (prevAcc === undefined) delete process.env[PLAN_ACCOUNT_ENV];
            else usePlanAccount(prevAcc);
            if (prevPub === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = prevPub;
        }
        const bad = (value: unknown) => () => parseReadyRows(JSON.stringify({ rows: {}, orders: { HardRockCafe: value } }));
        expect(bad({ cuts: ['camp-99'] })).toThrow(/order HardRockCafe: "practice"/);
        expect(bad({ practice: 'x', cuts: [] })).toThrow(/order HardRockCafe: "cuts"/);
        expect(bad(null)).toThrow(/order HardRockCafe/);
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

// Live MoreHaggis (.practice/swarm-logs/MoreHaggis.log line 2559): the run stopped before plan-17-tourist-trap, and a
// later ready-rows.json added the row. The swarm reads the stop from the RESULT line and checks the row in this list.
describe('the swarm reads a ready stop with the runner\'s reader', () => {
    test('the stop line gives the stage and the row', () => {
        const lines = readyStopLines({ stage: 'plan-17-tourist-trap', row: 'tourist-trap', index: 8 }, 8);
        expect(lines[1]).toBe('RESULT ok ready-stop before plan-17-tourist-trap: row tourist-trap is not in scripts/ironman-live-run/ready-rows.json; 8 ready stage(s) played, logged out');
        expect(readyStopOf(lines[1])).toEqual({ stage: 'plan-17-tourist-trap', row: 'tourist-trap' });
        expect(readyStopOf('RESULT ok release changed before plan-02-cooks-assistant')).toBeUndefined();
    });

    test('the row check sees a row that a new file adds, and fails closed on a bad file', async () => {
        const { mkdtempSync, rmSync, utimesSync, writeFileSync } = await import('node:fs');
        const { tmpdir } = await import('node:os');
        const { join } = await import('node:path');
        const dir = mkdtempSync(join(tmpdir(), 'ready-rows-')), file = join(dir, 'ready-rows.json'), errors: string[] = [];
        try {
            const write = (rows: Record<string, unknown>, time: number) => {
                writeFileSync(file, JSON.stringify({ about: 'test', rows }));
                utimesSync(file, time, time);
            };
            write({ 'cooks-assistant': ok }, 1_000);
            const ready = readyRowCheck(file, why => errors.push(why));
            expect(ready('tourist-trap')).toBe(false);
            write({ 'cooks-assistant': ok, 'tourist-trap': ok }, 2_000);
            expect(ready('tourist-trap')).toBe(true);
            writeFileSync(file, '{ not json'); utimesSync(file, 3_000, 3_000);
            expect(ready('tourist-trap')).toBe(false);
            expect(ready('cooks-assistant')).toBe(false);
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('not JSON');
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

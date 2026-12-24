import { expect, test } from 'bun:test';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { practiceRoot, repoRoot } from '../../packages/core/src/practice-paths';

test('a logged-out AHEAD spotter exits on the controller stop before polling or opening a session', () => {
    const account = 'spot' + crypto.randomUUID().slice(0, 8);
    const file = join(practiceRoot(), 'stop-' + account);
    mkdirSync(practiceRoot(), { recursive: true });
    writeFileSync(file, 'fleet controller lease unavailable', { flag: 'wx' });
    try {
        const child = Bun.spawnSync([process.execPath, 'scripts/route/runite-spotter.ts', account, 'AHEAD=0', 'FOR=TestRunner'], {
            cwd: repoRoot, timeout: 4000, windowsHide: true,
        });
        expect(child.exitCode).toBe(0);
        expect(child.stdout.toString()).toContain('RESULT ok runite-spotter ahead=0 changes=0 end=stop');
    } finally {
        unlinkSync(file);
    }
});

test('a spotter run refuses the Iron Man runs, the main account and an unknown site', async () => {
    const { spotterArgs } = await import('./runite-spotter');
    expect(spotterArgs(['IrnBru', 'SITE=shilo-gems', 'FOR=IronKilt'])).toEqual({ account: 'IrnBru', site: 'shilo-gems', served: 'IronKilt', hours: 12 });
    expect(spotterArgs(['IronHaggis', 'FOR=HaggisIron', 'HOURS=12'])).toEqual({ account: 'IronHaggis', site: 'heroes-runite', served: 'HaggisIron', hours: 12 });
    expect(spotterArgs(['HaggisIron', 'SITE=shilo-gems'])).toEqual({ error: 'spotter refused: HaggisIron is an Iron Man run' });
    expect(spotterArgs(['Haggis'])).toEqual({ error: 'spotter refused: Haggis is the main account' });
    expect(spotterArgs(['IrnBru', 'SITE=lumbridge'])).toEqual({ error: 'unknown SITE=lumbridge' });
});

test('AHEAD needs the served account, and SITE limits it to one site', async () => {
    const { spotterArgs } = await import('./runite-spotter');
    expect(spotterArgs(['IrnBru', 'AHEAD=3', 'FOR=HaggisIron'])).toEqual({ account: 'IrnBru', ahead: 3, served: 'HaggisIron', hours: 12 });
    expect(spotterArgs(['IrnBru', 'AHEAD=3'])).toEqual({ error: 'AHEAD needs FOR=<account>: the order is that account\'s' });
    expect(spotterArgs(['IrnBru', 'AHEAD=3', 'FOR=HaggisIron', 'SITE=shilo-gems'])).toEqual({ account: 'IrnBru', ahead: 3, served: 'HaggisIron', site: 'shilo-gems', hours: 12 });
    expect(spotterArgs(['IrnBru', 'AHEAD=3', 'FOR=HaggisIron', 'SITE=moon'])).toEqual({ error: 'unknown SITE=moon' });
    expect(spotterArgs(['IrnBru', 'AHEAD=x', 'FOR=HaggisIron'])).toEqual({ error: 'AHEAD=x is not a row count' });
});

test('every spot site has a row in the planned order that runs its worker', async () => {
    const { planStages, PLAN_ROWS } = await import('../ironman-live-run/plan-stages');
    const { stageRow } = await import('../ironman-live-run/stage-receipt');
    const { siteOfStep, SITE_WATCH } = await import('../../packages/workers/src/gather/runite-spot');
    const stepsOf = (row: string) => { const spec = PLAN_ROWS[row]; return spec && 'steps' in spec ? spec.steps.map(step => step.text) : []; };
    const sites = new Set(planStages().flatMap(st => stepsOf(stageRow(st.id)).map(siteOfStep)).filter(Boolean));
    expect([...sites].map(String).sort()).toEqual(Object.keys(SITE_WATCH).sort());
});

test('AHEAD reads the served account own planned order', async () => {
    const { plannedOrder } = await import('./runite-spotter');
    const { PLAN_ACCOUNT_ENV, planStages, usePlanAccount } = await import('../ironman-live-run/plan-stages');
    const { stageRow } = await import('../ironman-live-run/stage-receipt');
    const { heldOrder } = await import('../ironman-live-run/contested-defer');
    const before = process.env[PLAN_ACCOUNT_ENV];
    const rows = (o: { row: string }[]) => o.map(r => r.row);
    try {
        // Live: the spotter read the default order (family-crest 16 rows before qp-morytania-chain), while HaggisIron
        // ran its own order (family-crest 1 row after it), so the spotter never went ahead.
        const haggis = rows(await plannedOrder('HaggisIron'));
        const kilt = rows(await plannedOrder('IronKilt'));
        expect(haggis).not.toEqual(kilt);
        // The same order as the live runner of the account (live-runner.ts usePlanAccount, then planStages), with its held rows.
        usePlanAccount('HaggisIron');
        expect(haggis).toEqual(rows(heldOrder(planStages().map(st => ({ row: stageRow(st.id) })))));
    } finally {
        if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV]; else process.env[PLAN_ACCOUNT_ENV] = before;
    }
});

test('AHEAD sees the rune axe row at the place where the runner plays it, right before Family Crest', async () => {
    const { plannedOrder } = await import('./runite-spotter');
    const { nextSpotStop, siteStop } = await import('../../packages/workers/src/gather/runite-spot');
    const { PLAN_ACCOUNT_ENV } = await import('../ironman-live-run/plan-stages');
    const before = process.env[PLAN_ACCOUNT_ENV];
    try {
        // Live HaggisNew plays qp-frem-ikov-misc with its rune axe still open: the written order has that row behind it.
        const order = await plannedOrder('HaggisNew'), rows = order.map(r => r.row), axe = rows.indexOf('rune-axe');
        expect(rows[axe + 1]).toBe('family-crest');
        expect(axe).toBeGreaterThan(rows.indexOf('qp-frem-ikov-misc'));
        expect(siteStop(order, 'qp-frem-ikov-misc', 2, 'heroes-runite')).toBeNull();
        expect(siteStop(order, rows[axe - 2]!, 2, 'heroes-runite')).toEqual({ site: 'heroes-runite', row: 'rune-axe', rowsAway: 2 });
        // The row can wait again while other players hold the rocks, so a passed row still has its spotter.
        expect(siteStop(order, 'family-crest', 2, 'heroes-runite')).toEqual({ site: 'heroes-runite', row: 'rune-axe', rowsAway: -1 });
        expect(siteStop(order, null, 2, 'heroes-runite')).toBeNull();
        // One site only: the gem rocks of Family Crest are no stop.
        expect(nextSpotStop(order, 'family-crest', 0, 'heroes-runite')).toBeNull();
    } finally {
        if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV]; else process.env[PLAN_ACCOUNT_ENV] = before;
    }
});

test('the logged-out AHEAD wait prints a line before the supervisor stall limit', async () => {
    const { AHEAD_WAIT_LINE_MS, aheadWaitLine } = await import('./runite-spotter');
    const { STALL_MS } = await import('../../packages/practice/src/supervise');
    expect(AHEAD_WAIT_LINE_MS).toBeLessThan(STALL_MS);
    const last = { at: 'qp-troll-chain', ms: 0 };
    expect(aheadWaitLine(last, 'qp-troll-chain', AHEAD_WAIT_LINE_MS - 1)).toBe(false);
    expect(aheadWaitLine(last, 'qp-troll-chain', AHEAD_WAIT_LINE_MS)).toBe(true);
    expect(aheadWaitLine(last, 'qp-morytania-chain', 1)).toBe(true);
});

test('the gate reads a loc that the state does not list from the config table, and still refuses a gather', async () => {
    const { spotterLocOp } = await import('./runite-spotter');
    const { stateLocOp, watchOnlyRefusal } = await import('../../packages/core/src/watch-only-gate');
    const defs: Record<number, { op: (string | null)[] | null }> = {
        2296: { op: ['Walk-across', null, null, null, null] }, 2106: { op: ['Mine', 'Prospect', null, null, null] }, 7: { op: null },
    };
    const locOp = spotterLocOp(stateLocOp(() => ({ nearbyLocs: [] })), id => defs[id] ?? null);
    const why = (locId: number, optionIndex = 1) => watchOnlyRefusal({ type: 'interactLoc', x: 2599, z: 3477, locId, optionIndex }, { npcOp: () => null, locOp });
    expect(why(2296)).toBeNull();
    expect(why(2106)).toMatch(/Mine/);
    expect(why(2296, 2)).toMatch(/no text/);
    expect(why(7)).toMatch(/no text/);
    expect(why(99999)).toMatch(/no text/);
});

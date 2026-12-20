import { expect, test } from 'bun:test';
import { runRestartProbe } from './route-restart-probe';

test.concurrent('a live plan whose route service is killed mid-request gets its plan from the new service after the restart', async () => {
    // A dies at 1.8 s: the 2 s live wait ends while the plan waits for a service after the lost one.
    const r = await runRestartProbe(1_800, 500, 15_000);
    expect(r.out).toEqual({ status: 'ok', plan: { cost: 41, legs: [] } });
    expect(r.killedMs).toBeGreaterThanOrEqual(1_700);
    expect(r.killedMs).toBeLessThan(2_000);
    expect(r.ms).toBeGreaterThan(2_000);
    expect(r.ms).toBeLessThan(6_000);
    expect(r.logs).toEqual(['ROUTE_SERVICE_SKIP', 'WALK_PLAN_RESTART_WAIT']);
});

test.concurrent('a live plan that meets no service (the old one refused, the new one starting) gets its plan from the new service', async () => {
    const r = await runRestartProbe(null, 2_400, 15_000);
    expect(r.out).toEqual({ status: 'ok', plan: { cost: 41, legs: [] } });
    expect(r.ms).toBeGreaterThan(2_300);
    expect(r.ms).toBeLessThan(6_000);
    expect(r.logs).toEqual(['WALK_PLAN_RESTART_WAIT']);
});

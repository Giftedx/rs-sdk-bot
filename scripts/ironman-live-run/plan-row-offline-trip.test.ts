import { expect, test } from 'bun:test';
import { coldTripScope, type ColdTrip } from '../../packages/core/src/route-plan';
import { productionBankWalkFailure } from '../../packages/workers/src/bank-artisan/crafting-production';
import { withOfflineTrip } from './plan-row-live';

// Live IronKilt plan-45: a 35-tile walk to Varrock West bank timed out at the 2 s live wait, and the production step
// failed with only "production bank unavailable". The offline trip retry never ran.
test('a production bank walk timeout plans the walk offline and runs the step again', async () => {
    const failure = productionBankWalkFailure({ ok: false, detail: 'route-service timeout (2002 ms)' });
    expect(failure).toBe('production bank unavailable: route-service timeout (2002 ms)');
    const trip: ColdTrip = { key: '3175,3475,0,3185,3440,0', prepare: async () => 'ok' };
    let runs = 0, logouts = 0;
    const result = await withOfflineTrip(async () => {
        runs++;
        if (runs > 1) return 'RESULT ok made=1';
        coldTripScope.getStore()!.trip = trip;
        return `RESULT fail {"ok":false,"recipe":"cut-bow:unstrung_magic_shortbow","failure":"Error: ${failure}"}`;
    }, async () => { logouts++; return true; }, () => {});
    expect(result).toBe('RESULT ok made=1');
    expect(runs).toBe(2);
    expect(logouts).toBe(1);
});

test('a walk failure with no detail keeps the plain text', () => {
    expect(productionBankWalkFailure(undefined)).toBe('production bank unavailable: no bank nearby');
    expect(productionBankWalkFailure({ ok: false })).toBe('production bank unavailable');
});

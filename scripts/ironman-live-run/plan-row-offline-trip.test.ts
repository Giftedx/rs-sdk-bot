import { expect, test } from 'bun:test';
import { coldTripScope, type ColdTrip } from '../../packages/core/src/route-plan';
import { productionBankWalkFailure } from '../../packages/workers/src/bank-artisan/crafting-production';
import { inPlaceBehindPrep, inPlaceResumeStepIndex, inPlaceStepOrder, parseStatusView, withOfflineTrip } from './plan-row-live';
import { planRowInfo, planStageForRow, type RowSpec } from './plan-stages';
import { STEP_RELEASE_HOLD, stepReleaseHold } from './session-plan';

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

test('inPlaceResumeStepIndex skips pre-quest prep steps when resuming Dragon Slayer inside Elvarg lair', () => {
    const steps = [
        { text: 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1', quest: 'Dragon Slayer' },
        { text: 'scripts/route/stall-cakes.ts 15', quest: 'Dragon Slayer' },
        { text: 'scripts/aio-quester.ts sweep dragon', quest: 'Dragon Slayer' },
    ];
    const hasShield = (id: number) => (id === 1540 ? 1 : 0);
    const noShield = () => 0;
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(2);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 3191, z: 3362, level: 0 }, held: hasShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 2853, z: 9636, level: 0 }, held: noShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 80, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, undefined, 90, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(-1);
});

test('offline wait release reload bypasses code-only pin via null drift', () => {
    expect(stepReleaseHold('old-sha', 'new-sha', [])).toBeNull();
    expect(stepReleaseHold('old-sha', 'new-sha', null)).toBe(STEP_RELEASE_HOLD);
});

test('a started Morytania quest goes on in place before the supply step of the row', () => {
    const rowSteps = (row: string) => (planRowInfo(planStageForRow(row)!.id)!.spec as Extract<RowSpec, { steps: unknown }>).steps;
    const steps = rowSteps('qp-morytania-chain');
    const mortton = steps.findIndex(s => s.text.endsWith('sweep mortton'));
    const base = parseStatusView({ name: 'Iron', bank: [] }, 'Iron')!;
    const view = { ...base, completeQuests: new Set(['priest in peril', 'nature spirit']), startedQuests: new Set(['shades of mortton']) };
    expect(inPlaceBehindPrep(steps, view)).toBe('mortton');
    expect(inPlaceBehindPrep(steps, { ...view, startedQuests: new Set() })).toBeUndefined();
    expect(inPlaceBehindPrep(rowSteps('qp-troll-chain'), view)).toBeUndefined();
    const order = inPlaceStepOrder(steps, mortton);
    // The law visit (0) and the supply step (1) come after the quest in hand.
    expect(order.slice(0, mortton + 1)).toEqual([...steps.keys()].slice(2, mortton + 1).concat(0, 1));
    expect([...order].sort((a, b) => a - b)).toEqual([...steps.keys()]);
    expect(inPlaceStepOrder(steps, -1)).toEqual([...steps.keys()]);
});

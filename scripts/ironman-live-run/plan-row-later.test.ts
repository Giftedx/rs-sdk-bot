import { expect, test } from 'bun:test';
import { type AccountView, laterPlanSweeps, laterSupplyCoins } from './plan-row-live';
import { planStageForRow, planStages } from './plan-stages';

const view = (complete: string[], coins = 0): AccountView => ({ skills: {}, completeQuests: new Set(complete), coins });

test('the later sweeps are the open quest sweeps of the stages after the current one, in plan order', () => {
    const horror = planStageForRow('qp-frem-ikov-misc')!.id;
    const later = laterPlanSweeps(horror, null);
    expect(later).toContain('crest');
    expect(later).toContain('upass');
    expect(later).not.toContain('horror');
    expect(later).not.toContain('squire');
    expect(later.indexOf('crest')).toBeLessThan(later.indexOf('upass'));
    expect(new Set(later).size).toBe(later.length);
    // A completed quest's sweep is skipped (stepDecision).
    expect(laterPlanSweeps(horror, view(['family crest']))).not.toContain('crest');
    expect(laterPlanSweeps(planStages().at(-1)!.id, null)).toEqual([]);
    expect(laterPlanSweeps('plan-99-none', null)).toEqual([]);
    // Only stages after the given index count.
    const stages = planStages();
    const crestAt = stages.findIndex((s) => s.id === planStageForRow('family-crest')!.id);
    expect(laterPlanSweeps(horror, null, stages.slice(0, crestAt))).not.toContain('crest');
});

test('the later supply spends only the coins beyond the stage cost and its supply floor', () => {
    expect(laterSupplyCoins(view([], 10_000), 2_000, 3_500)).toBe(6_500);
    expect(laterSupplyCoins(view([], 10_000), 4_000, 3_500)).toBe(6_000);
    expect(laterSupplyCoins(view([], 3_000), 4_000, 0)).toBe(0);
    expect(laterSupplyCoins(null, 0, 0)).toBe(0);
});

import { expect, test } from 'bun:test';
import { planStages } from '../ironman-live-run/plan-stages';
import { PLAN_ROW_COMPANIONS, planRouteSegments } from './ironman-plan-route';

test('a plan row that needs a partner account gets one in the route; no other row does', () => {
    const needs = new Set(planStages().filter(s => s.needsAlt).map(s => s.args![1]!));
    for (const row of needs) expect(PLAN_ROW_COMPANIONS[row]).toBeDefined();
    for (const seg of planRouteSegments()) {
        if (needs.has(seg.id)) expect(seg.companions).toEqual(PLAN_ROW_COMPANIONS[seg.id]);
        else expect(seg.companions).toBeUndefined();
    }
    expect(PLAN_ROW_COMPANIONS['qp-free-early']).toEqual([{ suffix: 'p', preset: 'quest_arrav_helper' }]);
});

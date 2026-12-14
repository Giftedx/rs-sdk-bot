import { expect, test } from 'bun:test';
import { planStages, STAGE_GUARDS } from '../ironman-live-run/plan-stages';
import { sessionGroups } from '../ironman-live-run/session-plan';
import { PLAN_ROW_COMPANIONS, planRouteSegments } from './ironman-plan-route';

test('session rehearsal preserves the order, isolates partners and requires every receipt', () => {
    const groups = sessionGroups(planStages());
    const segments = planRouteSegments(true);
    expect(groups[0]!.map(s => s.id)).toEqual(['plan-00-start','plan-01-cooks-assistant']);
    expect(groups.flat().map(s => s.id)).toEqual(planStages().map(s => s.id));
    expect(segments.map(s => s.id)).toEqual(groups.map(g => g[0]!.args![1]!));
    for (const [i, group] of groups.entries()) {
        const seg = segments[i]!;
        if (group.some(s => s.needsAlt)) {
            expect(group.length).toBe(1);
            const preset = seg.id === 'qp-free-early' ? 'quest_arrav_staged' : 'quest_hero_assist';
            expect(seg.companions).toEqual([{suffix:'p',preset}]);
            expect(seg.args.slice(-2)).toEqual(['--staged-helper',preset]);
            expect(planRouteSegments(false, true).find(s => s.id === seg.id)?.companions).toEqual(seg.companions);
        }
        if (group.length < 2) continue;
        expect(seg.args.slice(-2)).toEqual(['--session-end', group.at(-1)!.args![1]!]);
        const receipts = group.map(s => 'STAGE_RECEIPT ' + JSON.stringify({ stage: s.id, pass: true, evaluation: { pass: true } }));
        const log = (lines: string[]) => ['IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS), ...lines, 'LOGOUT logged-out'].join('\n');
        expect(seg.pass(log(receipts))).toBe(true);
        expect(seg.pass(log(receipts.slice(1)))).toBe(false);
        expect(seg.pass(log([...receipts].reverse()))).toBe(false);
        expect(seg.pass(log(receipts).replace('"pass":true', '"pass":false'))).toBe(false);
        expect(seg.pass(log(receipts).replace('logged-out', 'timeout'))).toBe(false);
    }
});

test('a plan row that needs a partner account gets one in the route; no other row does', () => {
    const needs = new Set(planStages().filter(s => s.needsAlt).map(s => s.args![1]!));
    for (const row of needs) expect(PLAN_ROW_COMPANIONS[row]).toBeDefined();
    for (const seg of planRouteSegments()) {
        if (needs.has(seg.id)) expect(seg.companions).toEqual(PLAN_ROW_COMPANIONS[seg.id]);
        else expect(seg.companions).toBeUndefined();
    }
    expect(PLAN_ROW_COMPANIONS['qp-free-early']).toEqual([{ suffix: 'p', preset: 'quest_arrav_helper' }]);
});

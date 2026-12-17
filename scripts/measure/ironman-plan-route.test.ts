import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planStages, STAGE_GUARDS } from '../ironman-live-run/plan-stages';
import {
    carriesSessionInto, keepsSessionAfter, OPENING_PILOT_END, runsInProcess, sessionGroups, sessionQuestAfter, stageUsesQuest,
} from '../ironman-live-run/session-plan';
import type { StageDef } from '../ironman-live-run/stage-receipt';
import { PLAN_ROW_COMPANIONS, planRouteSegments } from './ironman-plan-route';

test('session rehearsal preserves the order, isolates partners and requires every receipt', () => {
    const groups = sessionGroups(planStages());
    const segments = planRouteSegments({ staged: true });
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
            expect(planRouteSegments({ perRow: true, staged: true }).find(s => s.id === seg.id)?.companions).toEqual(seg.companions);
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

// The logins of live-runner.ts main() over `plan` (one invocation: --from plan[0] --to plan.at(-1)) for one release, no
// gap row, no stop file and a restorable eat guard: its stage-start edge (canCarry) and stage-end edge (keepOpenAfter).
function liveRunnerLogins(plan: readonly StageDef[]): string[][] {
    const logins: string[][] = [];
    let carried = false, prevStage: StageDef | null = null, sessionUsedQuest = false;
    for (const [idx, stage] of plan.entries()) {
        const useInProcess = runsInProcess(stage, 'release', 'release');
        const canCarry = carriesSessionInto(prevStage, stage, {
            carried, inProcess: useInProcess, releaseMatches: true, sessionUsedQuest, eatGuardRestorable: true,
        });
        if (carried && !canCarry) { carried = false; sessionUsedQuest = false; }
        const keepOpenAfter = keepsSessionAfter(stage, plan[idx + 1], {
            inProcess: useInProcess, releaseMatches: true, sessionUsedQuest, nextHasGap: false, nextHasStopFile: false,
        });
        if (!carried) logins.push([]);
        logins.at(-1)!.push(stage.args![1]!);
        sessionUsedQuest = sessionQuestAfter(sessionUsedQuest, keepOpenAfter, stageUsesQuest(stage));
        carried = keepOpenAfter;
        prevStage = stage;
    }
    return logins;
}

const rowsOf = (from?: string, to?: string) => planRouteSegments({ from, to }).map(s => s.rows);
const span = (from: string | undefined, to: string | undefined) => {
    const stages = planStages(), a = from ? stages.findIndex(s => s.args![1] === from) : 0;
    return stages.slice(a, to ? stages.findIndex(s => s.args![1] === to) + 1 : undefined);
};

test('the practice chain logs in and out at the same row edges as the live runner', () => {
    const stages = planStages();
    const pilot = stages.findIndex(s => s.id === OPENING_PILOT_END) + 1;
    // The opening pilot is its own runner invocation (--to plan-01-cooks-assistant); the second runs on from there.
    expect(rowsOf()).toEqual([...liveRunnerLogins(stages.slice(0, pilot)), ...liveRunnerLogins(stages.slice(pilot))]);
    // At least one segment carries a login across rows, as the live runner does.
    expect(rowsOf().some(rows => rows.length > 1)).toBe(true);
    // Each multi-row segment hands run-module.ts the span it plays in one session.
    for (const seg of planRouteSegments()) {
        if (seg.rows.length > 1) expect(seg.args.slice(-2)).toEqual(['--session-end', seg.rows.at(-1)!]);
        else expect(seg.args).not.toContain('--session-end');
    }
});

test('a --to row inside a live login ends the chain session there, and --from starts a login, as live-runner.ts does', () => {
    const all = rowsOf(), at = all.findIndex(rows => rows.length >= 4), long = all[at]!;
    const to = long[2]!, from = long[1]!;
    const head = all.slice(0, at);
    expect(rowsOf(undefined, to)).toEqual([...head, long.slice(0, 3)]);
    expect(rowsOf(undefined, to).at(-1)).toEqual(liveRunnerLogins(span(long[0], to)).at(-1)!);
    // Rows before --from keep the logins of their own invocation; --from opens a new one.
    const fromRows = rowsOf(from, to);
    expect(fromRows.slice(head.length)).toEqual([[long[0]!], ...liveRunnerLogins(span(from, to))]);
    expect(() => planRouteSegments({ to: 'not-a-row' })).toThrow('--to not-a-row');
});

test('the live runner and the practice session loop take their edges from session-plan.ts, not from a copy', () => {
    const src = (f: string) => readFileSync(join(import.meta.dir, '..', 'ironman-live-run', f), 'utf8');
    for (const file of ['live-runner.ts', 'run-module.ts']) {
        const text = src(file);
        expect(text).toContain('carriesSessionInto(');
        expect(text).toContain('keepsSessionAfter(');
        expect(text).toContain('sessionQuestAfter(');
        expect(text).not.toMatch(/\bcanShareLiveSession\(/);
    }
});

import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planStages, stageProfile, STAGE_GUARDS } from '../ironman-live-run/plan-stages';
import {
    carriesSessionInto, keepsSessionAfter, OPENING_PILOT_END, runsInProcess, sessionGroups, sessionQuestAfter, stageUsesQuest,
} from '../ironman-live-run/session-plan';
import type { StageDef } from '../ironman-live-run/stage-receipt';
import { PARTNER_SUFFIXES, PLAN_ROW_COMPANIONS, planReceiptPassed, planRouteSegments } from './ironman-plan-route';

const proof = (s: StageDef) => [
    'PLAN_ROW_DONE ' + JSON.stringify({ stage: s.id, ran: 1, workers: 1, profile: stageProfile(s, {
        ARRAV_HELPER_READY: '1', HERO_HELPER_ASSIST: '1', IRONMAN_ELIGIBLE: '1',
    }) }),
    'STAGE_RECEIPT ' + JSON.stringify({ stage: s.id, pass: true, evaluation: { pass: true } }),
].join('\n');

test('each carried stage proves worker settings and isolates partner overrides', () => {
    const group = ['qp-free-early', 'heroes-quest', 'thieve-knights'].map(row => planStages().find(s => s.args?.[1] === row)!);
    const ids = group.map(s => s.id);
    const pass = (middle: string) => planReceiptPassed([
        'IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS),
        proof(group[0]!), middle, proof(group[2]!), 'LOGOUT logged-out',
    ].join('\n'), ids[0]!, ids, { staged: true, eligible: true });
    const hero = proof(group[1]!);
    expect(pass(hero)).toBe(true);
    expect(pass(hero.split('\n')[1]!)).toBe(false);
    expect(pass(hero.replace('"workers":1', '"workers":0'))).toBe(false);
    for (const key of ['HERO_HELPER_ASSIST', 'IRONMAN_ELIGIBLE', 'ROUTE_SERVICE', ...Object.keys(STAGE_GUARDS)]) {
        expect(pass(hero.replace(`"${key}":"1"`, `"${key}":"0"`))).toBe(false);
    }
    expect(pass(hero.replace('"profile":{', '"profile":{"ARRAV_HELPER_READY":"1",'))).toBe(false);
    expect(hero).toContain('"STALL_TICKS":"7000"');
    expect(pass(hero.replace('"STALL_TICKS":"7000"', '"STALL_TICKS":"1200"'))).toBe(false);
    expect(pass(hero.replace('"STALL_TICKS":"7000",', ''))).toBe(false);
});

test('session rehearsal preserves the order, names a partner for each partner row and requires every receipt', () => {
    const groups = sessionGroups(planStages());
    const segments = planRouteSegments({ staged: true });
    expect(groups[0]!.map(s => s.id)).toEqual(['plan-00-start','plan-01-cooks-assistant']);
    expect(groups.flat().map(s => s.id)).toEqual(planStages().map(s => s.id));
    expect(segments.map(s => s.id)).toEqual(groups.map(g => g[0]!.args![1]!));
    for (const [i, group] of groups.entries()) {
        const seg = segments[i]!;
        const partners = group.filter(s => s.needsAlt).map(s => s.args![1]!);
        const presets = partners.map(row => row === 'qp-free-early' ? 'quest_arrav_staged' : 'quest_hero_assist_staged');
        if (group.length < 2) {
            // A partner row alone keeps the <account>p partner of its own segment.
            if (partners.length) expect(seg.companions).toEqual([{ suffix: 'p', preset: presets[0]! }]);
            continue;
        }
        expect(seg.args.slice(4, 6)).toEqual(['--session-end', group.at(-1)!.args![1]!]);
        // A session that carries the main through partner rows names a partner for each: <account>p, then <account>q.
        expect(seg.companions ?? []).toEqual(presets.map((preset, j) => ({ suffix: PARTNER_SUFFIXES[j]!, preset })));
        if (partners.length) {
            expect(seg.args).toContain(partners.map((row, j) => `${row}=${PARTNER_SUFFIXES[j]}`).join(','));
            expect(seg.args.slice(-2)).toEqual(['--staged-helper', presets.join(',')]);
        }
        const receipts = group.map(proof);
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
        const partners = seg.rows.filter(row => needs.has(row));
        expect((seg.companions ?? []).map(k => k.preset)).toEqual(partners.map(row => PLAN_ROW_COMPANIONS[row]![0]!.preset));
    }
    for (const seg of planRouteSegments({ perRow: true })) {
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
        if (seg.rows.length > 1) expect(seg.args.slice(seg.args.indexOf('--session-end'), seg.args.indexOf('--session-end') + 2)).toEqual(['--session-end', seg.rows.at(-1)!]);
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

test('staged session rehearsal enforces IRONMAN_ELIGIBLE=1 when IRONMAN_PLAN_ACCOUNT is set', () => {
    const prevAcct = process.env.IRONMAN_PLAN_ACCOUNT;
    const prevPub = process.env.IRONMAN_PUBLIC_PLAN;
    try {
        delete process.env.IRONMAN_PUBLIC_PLAN;
        process.env.IRONMAN_PLAN_ACCOUNT = 'MoreHaggis';
        const groups = sessionGroups(planStages());
        const segments = planRouteSegments({ staged: true });
        const seg0 = segments[0]!;
        const receipts = groups[0]!.map(proof);
        const log = ['IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS), ...receipts, 'LOGOUT logged-out'].join('\n');
        expect(seg0.pass(log)).toBe(true);
        expect(seg0.pass(log.replace('"IRONMAN_ELIGIBLE":"1"', '"IRONMAN_ELIGIBLE":"0"'))).toBe(false);
    } finally {
        if (prevAcct === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT;
        else process.env.IRONMAN_PLAN_ACCOUNT = prevAcct;
        if (prevPub === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
        else process.env.IRONMAN_PUBLIC_PLAN = prevPub;
    }
});

test('a segment that ended after an escape or a death is finished, but never passed', () => {
    const seg = planRouteSegments({ staged: true })[0]!;
    const stages = planStages().filter(s => seg.rows.includes(s.args![1]!));
    const log = (line: string, logout = 'LOGOUT logged-out') => [
        'IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS), line, ...stages.map(proof), logout].join('\n');
    const verdict = (text: string) => [seg.pass(text), seg.finished!(text)];
    expect(verdict(log('NOTE nothing'))).toEqual([true, true]);
    for (const line of ['HP_FLOOR escape hp=10/10 floor=10', 'EVENT flee_guard flee t=2391', 'DEATH at=2567,9876,0 wild=0'])
        expect(verdict(log(line))).toEqual([false, true]);
    expect(verdict(log('WARN logout did not complete'))).toEqual([false, false]);
    expect(verdict(log('DEATH at=1,1,0').replace('"pass":true', '"pass":false'))).toEqual([false, false]);
});

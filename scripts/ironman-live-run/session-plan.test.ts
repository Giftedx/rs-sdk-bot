import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLAN_ROW_SCRIPT, planRowInfo, planStageForRow, planStages } from './plan-stages';
import { canShareLiveSession, keepsPinnedRelease, partnerWaitLogsOut, PINNED_STAGES_MAX, isMixedReleaseError, loadedRelease, releaseMovedSinceStart, restoreGuardForStage, runsInProcess, sessionGroups, setLoadedRelease, STEP_RELEASE_HOLD, stepReleaseHold } from './session-plan';
import { isWorkerReleaseHold } from '../../packages/core/src/worker-release';
import type { StageDef } from './stage-receipt';

const planRow = { id: 'plan-16-dig-site', kind: 'module', script: PLAN_ROW_SCRIPT } as StageDef;

test('a plan-row stage runs in the runner process until a pull moves the release', () => {
    expect(runsInProcess(planRow, 'aaa', null)).toBe(true);
    expect(runsInProcess(planRow, 'aaa', 'aaa')).toBe(true);
    // Live IronKilt plan-16: the old sweep-plan.ts module and the new sweep-travel.ts file met in one process.
    expect(runsInProcess(planRow, 'bbb', 'aaa')).toBe(false);
});

test('a stage that is not a plan row never runs in the runner process', () => {
    expect(runsInProcess({ ...planRow, script: 'scripts/route/other.ts' } as StageDef, 'aaa', 'aaa')).toBe(false);
    expect(runsInProcess({ ...planRow, kind: 'standalone' } as StageDef, 'aaa', 'aaa')).toBe(false);
});

test('a runner stops at the stage edge once the release moves after its start', () => {
    expect(releaseMovedSinceStart('aaa', 'aaa')).toBe(false);
    expect(releaseMovedSinceStart('aaa', null)).toBe(false);
    // settleCarried resets initialRelease to the new release: the process start release still differs.
    expect(releaseMovedSinceStart('bbb', 'aaa')).toBe(true);
});

test('a step holds when the release moved since its stage loaded, and the supervisor reads it as a release pause', () => {
    const a = 'a'.repeat(64), b = 'b'.repeat(64);
    expect(stepReleaseHold(a, a)).toBeNull();
    expect(stepReleaseHold(a, b)).toBe(STEP_RELEASE_HOLD);
    // run-module.ts reports a thrown step as "RESULT fail script threw: Error: <message>" (live HaggisIron plan-12).
    expect(isWorkerReleaseHold(`RESULT fail script threw: Error: ${stepReleaseHold(a, b)}`)).toBe(true);
});

test('a step pinned to its stage release goes on after a pull, and holds only when a data file changed', () => {
    const a = 'a'.repeat(64), b = 'b'.repeat(64);
    // A pinned process imports the pinned code: a pull with no data change holds no step.
    expect(stepReleaseHold(a, b, [])).toBeNull();
    // A data file of the release (read from disk, not pinned) changed: the step holds as an unpinned one does.
    expect(stepReleaseHold(a, b, ['knowledge/items.json'])).toBe(STEP_RELEASE_HOLD);
    // No pin of the stage's release: any move holds.
    expect(stepReleaseHold(a, b, null)).toBe(STEP_RELEASE_HOLD);
    expect(stepReleaseHold(a, a, ['knowledge/items.json'])).toBeNull();
});

test('a quest session keeps its login into a stage with no quest only when its eat guard can be restored', () => {
    const slug = planStageForRow('sea-slug')!;
    const combat = planStageForRow('ranged-30-unlock')!;
    expect(canShareLiveSession(slug, combat, { releaseMatches: true, sessionUsedQuest: true })).toBe(false);
    expect(canShareLiveSession(slug, combat, { releaseMatches: true, sessionUsedQuest: true, eatGuardRestorable: false })).toBe(false);
    // plan-row-live.ts restores the guard at the stage start (sustain.ts restoreSessionEater).
    expect(canShareLiveSession(slug, combat, { releaseMatches: true, sessionUsedQuest: true, eatGuardRestorable: true })).toBe(true);
});

test('the optimized plan logs out only at edges that break on another rule than the quest guard', () => {
    const groups = sessionGroups(planStages());
    expect(groups.flat().map(s => s.id)).toEqual(planStages().map(s => s.id));
    // 20 group edges when every quest-to-non-quest edge logged out; 7 when the guard is restored; 3 when a partner stage
    // carries the main session too.
    expect(groups.length - 1).toBe(3);
    for (const [i, g] of groups.slice(0, -1).entries()) {
        const next = groups[i + 1]![0]!;
        if (g.at(-1)!.id === 'plan-01-cooks-assistant') continue;
        expect(canShareLiveSession(g.at(-1)!, next, { releaseMatches: true, sessionUsedQuest: false, eatGuardRestorable: true })).toBe(false);
    }
});

test('a carried session gets its eat guard back at a stage with no quest, and keeps the quest hold at a quest stage', () => {
    const restored: object[] = [];
    const restore = (sdk: object) => { restored.push(sdk); return true; };
    const sdk = {};
    expect(restoreGuardForStage(planStageForRow('ranged-30-unlock')!, sdk, restore)).toBe(true);
    expect(restoreGuardForStage(planStageForRow('sea-slug')!, sdk, restore)).toBe(false);
    expect(restoreGuardForStage(planStageForRow('ranged-30-unlock')!, undefined, restore)).toBe(false);
    expect(restored).toEqual([sdk]);
});

test('each step of a stage with no quest gets the eat guard back after a step that ate on its own', () => {
    expect(restoreGuardForStage(planStageForRow('slayer-99')!, {}, () => true)).toBe(true);
    const row = readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8');
    const runOnce = row.slice(row.indexOf('const runOnce = async (text: string): Promise<string> => {'));
    const restore = runOnce.indexOf('restoreGuardForStage(stage, activeEnded ? undefined : activeSession?.sdk, restoreSessionEater);');
    expect(restore).toBeGreaterThan(0);
    expect(runOnce.indexOf('await runStepInProcess({')).toBeGreaterThan(restore);
});

test('a carried session goes on with the pinned release until a file of the next row changed, or four stages', () => {
    const quest = planStageForRow('dig-site')!, skill = planStageForRow('slayer-99')!;
    const keep = (stage: StageDef, changed: string[], o: { carried?: boolean; stagesKept?: number; hold?: string } = {}) =>
        keepsPinnedRelease(stage, { carried: o.carried ?? true, stagesKept: o.stagesKept ?? 0, hold: o.hold ?? null, changed: of => changed.filter(of) });
    const slayer = 'packages/workers/src/combat/slayer-training.ts', sweep = 'packages/workers/src/quest/sweep.ts';
    // The repair of another row waits for a logout that costs nothing. The repair of the next row does not wait.
    expect(keep(quest, [slayer])).toBe(true);
    expect(keep(quest, [sweep])).toBe(false);
    expect(keep(skill, [sweep, 'scripts/generated/quest-dig.ts'])).toBe(true);
    expect(keep(skill, [slayer])).toBe(false);
    expect(keep(skill, ['packages/core/src/gather/execute.ts'])).toBe(false);
    // The row table and the row runner belong to each row.
    for (const file of ['scripts/ironman-live-run/plan-stages.ts', PLAN_ROW_SCRIPT]) {
        expect(keep(quest, [file])).toBe(false);
        expect(keep(skill, [file])).toBe(false);
    }
    expect(keep(quest, ['packages/dashboard/server.ts', 'packages/core/src/bot/relog.ts'])).toBe(true);
    // With no carried session a reload costs no relog.
    expect(keep(quest, [], { carried: false })).toBe(false);
    // A file that stays on disk changed: the pin no longer holds the whole release.
    expect(keep(quest, [], { hold: STEP_RELEASE_HOLD })).toBe(false);
    expect(keep(quest, [], { stagesKept: PINNED_STAGES_MAX - 1 })).toBe(true);
    expect(keep(quest, [], { stagesKept: PINNED_STAGES_MAX })).toBe(false);
    // A row that the table does not name owns every file.
    expect(keep({ ...planRow, id: 'plan-99-no-such-row' }, ['packages/dashboard/server.ts'])).toBe(false);
});

test('each step script of a row belongs to that row', () => {
    for (const stage of planStages()) {
        const info = planRowInfo(stage.id);
        if (!info || !('steps' in info.spec)) continue;
        for (const step of info.spec.steps) {
            const script = step.text.trim().split(/\s+/)[0]!;
            expect(keepsPinnedRelease(stage, { carried: true, stagesKept: 0, hold: null, changed: of => [script].filter(of) })).toBe(false);
        }
    }
});

test('the runner plays a kept stage on the release that it loaded', () => {
    const src = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    const edge = src.slice(src.indexOf('const moved = releaseMovedSinceStart(release, startRelease);'));
    const stop = edge.indexOf('if (!keep) {'), settle = edge.indexOf('await settleCarried(true, `release changed before ${stage.id}`);');
    expect(edge.indexOf('const keep = pin?.release === startRelease && keepsPinnedRelease(stage, {')).toBeGreaterThan(0);
    expect(stop).toBeGreaterThan(0);
    expect(settle).toBeGreaterThan(stop);
    expect(settle).toBeLessThan(edge.indexOf('RELEASE_KEPT'));
    // Else the stage runs in a child process on the new release (runsInProcess), after a logout.
    expect(edge).toContain('release = moved ? startRelease : await cachedReleaseForAsync([], ROOT);');
});

test('the runner hashes its loaded release before the route prewarm', () => {
    // Live IronKilt plan-60: a deploy landed during the prewarm, the hash after it matched the new files, and the stage
    // loaded the new sweep.ts beside the old sweep-plan.ts ("Export named 'netBankPass' not found").
    const src = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    const main = src.slice(src.indexOf('async function main(): Promise<void> {'));
    const hash = main.indexOf('cachedReleaseForAsync([], ROOT)');
    expect(hash).toBeGreaterThan(0);
    for (const later of ['await warmStaticBotTables()', 'await prepareIronmanRoutes(', 'process.argv.slice(2)']) {
        expect(main.indexOf(later)).toBeGreaterThan(hash);
    }
    expect(main).toContain('const startRelease = await loadedRelease;');
});

test('the runner records its loaded release, and a stage step compares against it', () => {
    expect(loadedRelease()).toBeNull();
    setLoadedRelease('old');
    expect(loadedRelease()).toBe('old');
    // A pull between the runner's edge check and the stage start: the step still sees the move.
    expect(stepReleaseHold(loadedRelease()!, 'new')).toBe(STEP_RELEASE_HOLD);
    const runner = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    expect(runner).toContain('const startRelease = await loadedRelease;\n    setLoadedRelease(startRelease);');
    const row = readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8');
    expect(row).toContain('const stageRelease = loadedRelease() ?? activePin()?.release ?? await cachedReleaseForAsync([], ROOT);');
    // The runner pins the loaded release before the static tables and the route prewarm import anything more.
    const main = runner.slice(runner.indexOf('async function main(): Promise<void> {'));
    expect(main.indexOf('await pinLoadedRelease(startRelease)')).toBeGreaterThan(main.indexOf('setLoadedRelease(startRelease)'));
    expect(main.indexOf('await warmStaticBotTables()')).toBeGreaterThan(main.indexOf('await pinLoadedRelease(startRelease)'));
    // A pinned row with no data drift does not wait for the checkout release: practice seed 7 after a pull stood
    // 1151 to 1412 ticks at (3222,3222) under --fast-sim while that check took about 1.4 s.
    const hold = row.slice(row.indexOf('const holdIfReleaseMoved = async () => {'));
    const goOn = hold.indexOf('if (drift && !drift.length) {');
    expect(goOn).toBeGreaterThan(0);
    expect(hold.indexOf('void cachedReleaseForAsync([], ROOT)')).toBeGreaterThan(goOn);
    expect(hold.indexOf('const release = await cachedReleaseForAsync([], ROOT);')).toBeGreaterThan(hold.indexOf('void cachedReleaseForAsync([], ROOT)'));
});

test('a missing export holds for the release before the step fails', () => {
    // Live IronKilt plan-60 at 11:18 UTC.
    expect(isMixedReleaseError("RESULT fail script threw: SyntaxError: Export named 'netBankPass' not found in module 'F:\\x\\sweep-plan.ts'.")).toBe(true);
    expect(isMixedReleaseError('RESULT fail quest-sweep eadgar shop walk to Heckel Funch at 2493,3488 failed: route-service timeout (6122 ms)')).toBe(false);
    const row = readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8');
    const recheck = row.indexOf('if (!stepResultOk(step, result) && isMixedReleaseError(result)) await holdIfReleaseMoved();');
    expect(recheck).toBeGreaterThan(0);
    expect(row.indexOf('if (!stepResultOk(step, result)) throw new Error(`PLAN_ROW_STEP_FAILED')).toBeGreaterThan(recheck);
});

test('a stage with a partner carries the main session in and out', () => {
    // Live HaggisIron: plan-32-qp-free-early (Arrav partner) and plan-38-heroes-quest (Hero's Quest partner) each logged
    // the main in fresh and out after, 4 relogs for 2 rows.
    const solo = { id: 'plan-31-flax-bowstrings', kind: 'module', script: PLAN_ROW_SCRIPT } as StageDef;
    const pair = { id: 'plan-32-qp-free-early', kind: 'module', script: PLAN_ROW_SCRIPT, needsAlt: true, altRole: 'arrav' } as StageDef;
    const quests = { id: 'plan-33-qp-early-xp', kind: 'module', script: PLAN_ROW_SCRIPT } as StageDef;
    const opts = { releaseMatches: true, sessionUsedQuest: true, eatGuardRestorable: true };
    expect(canShareLiveSession(solo, pair, opts)).toBe(true);
    expect(canShareLiveSession(pair, quests, opts)).toBe(true);
    expect(canShareLiveSession(pair, quests, { ...opts, releaseMatches: false })).toBe(false);
});

test('the main logs out before a partner stage only while its pre-stage runs', () => {
    expect(partnerWaitLogsOut(true, false)).toBe(true);
    expect(partnerWaitLogsOut(true, true)).toBe(false);
    expect(partnerWaitLogsOut(false, false)).toBe(false);
    const runner = readFileSync(join(import.meta.dir, 'live-runner.ts'), 'utf8');
    expect(runner).toContain('if (partnerWaitLogsOut(!!carriedSession, prestagesDone.has(stage.id))) await settleCarried(true, `partner pre-stage before ${stage.id}`);');
    expect(runner).toContain('void run.finally(() => prestagesDone.add(pre.stageId))');
});

import { expect, test } from 'bun:test';
import { PLAN_ROW_SCRIPT } from './plan-stages';
import { releaseMovedSinceStart, runsInProcess, STEP_RELEASE_HOLD, stepReleaseHold } from './session-plan';
import { isWorkerReleaseHold } from '../../packages/core/src/worker-release/peers';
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

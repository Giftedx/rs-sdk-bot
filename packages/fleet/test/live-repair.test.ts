import { describe, expect, test } from 'bun:test';
import {
    LIVE_REPAIR_MAX_ATTEMPTS, classifyLiveEnd, isLiveIronmanScript, liveProgressLine, liveRepairBackoffMs, liveRepairLogout, liveRepairLogoutOf, liveRepairStep,
    type LiveRepair,
} from '../src/live-repair';

const GAVE_UP = 'gave-up after 1 runs';

// The end lines of the live IronKilt and HaggisIron runs (.practice/swarm-logs/<account>.log), as the swarm reads them.
describe('a live Ironman end that clears by itself is retried', () => {
    test.each([
        ['release-refusal', 'RESULT fail login: Error: no worker progress: release source changed; live starts paused', undefined],
        ['release-refusal', undefined, '[live-runner] no worker progress: active legacy/different release; wait offline for coordinated rollout'],
        ['release-reload', 'RESULT ok release changed before plan-24-wc-3t-draynor', '[live-runner] Stopped before plan-24-wc-3t-draynor: release moved from c29b0d063f7a to df10e11d4ade; a new runner process (--resume) loads it'],
        ['low-ram', 'RESULT ok low free RAM before plan-47-rune-mysteries', '[live-runner] Aborted before plan-47-rune-mysteries: free RAM 4.09 GiB < 4.50 GiB'],
        ['offline-wait', 'RESULT ok wait-offline logout (plan-50-family-crest)', undefined],
        ['route-service', undefined, '[live-runner] Ironman route service unavailable before login'],
        ['route-service', undefined, '[live-runner] Ironman route service could not plan the first walk before login'],
        ['lease-held', 'RESULT fail login: Error: fleet account claim held by another run', undefined],
        ['login-refused', 'RESULT fail login: Error: connect ECONNREFUSED 127.0.0.1:43594', undefined],
        ['login-refused', undefined, '[live-runner] login failed: already logged in'],
    ] as const)('%s', (kind, result, runnerLine) => {
        expect(classifyLiveEnd({ reason: GAVE_UP, result, runnerLine })).toMatchObject({ kind, retry: true });
    });
});

describe('a live Ironman end that needs a person holds, with its reason', () => {
    test.each([
        ['died', 'died after 1 runs', 'RESULT fail login: Error: connect ECONNREFUSED', undefined],
        ['owner-hold', GAVE_UP, undefined, '[live-runner] Aborted before plan-16-dig-site: stop file present at F:\\x\\.practice\\stop-IronKilt'],
        ['owner-hold', GAVE_UP, 'RESULT ok held before plan-05-fight-arena', undefined],
        ['repeat-failure', 'blocked after 1 runs', 'RESULT fail REPEAT_FAILURE plan-45-ranged-dragons: the same failure 2 times in a row with no progress: x', undefined],
        ['stage-failure', GAVE_UP, 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-16-dig-site: scripts/aio-quester.ts sweep dig: RESULT fail quest-sweep dig bought 0 of 1 Vial', undefined],
        ['unknown', GAVE_UP, 'RESULT fail script threw: SyntaxError: Export named \'sellerShelf\' not found', undefined],
        ['unknown', GAVE_UP, undefined, undefined],
    ] as const)('%s', (kind, reason, result, runnerLine) => {
        const r = classifyLiveEnd({ reason, result, runnerLine });
        expect(r).toMatchObject({ kind, retry: false });
        expect(r.why.length).toBeGreaterThan(0);
    });

    test('a partner that needs a session recovery holds, even after an offline wait or a held claim', () => {
        const runnerLine = '[live-runner] Stopped before plan-32-qp-free-early: partner Billionaire needs a session recovery: '
            + 'its account claim is held by swarm (billionaire by pid 30696 since 2026-12-16T22:32:10.932Z; logout held)';
        for (const result of [undefined, 'RESULT ok wait-offline logout (plan-31-flax-bowstrings)', 'RESULT fail login: Error: fleet account claim held by swarm']) {
            expect(classifyLiveEnd({ reason: GAVE_UP, result, runnerLine })).toMatchObject({ kind: 'partner-recovery', retry: false });
        }
    });

    test('an owner stop wins over a login refusal in the same run', () => {
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail login: Error: connect ECONNREFUSED',
            runnerLine: '[live-runner] stop file present at F:\\x\\.practice\\stop-ironman-chain',
        }).kind).toBe('owner-hold');
    });
});

describe('the repair step', () => {
    const retry: LiveRepair = { kind: 'login-refused', retry: true, why: 'RESULT fail login: x' };
    const base = { repair: retry, attempts: 0, endedAt: 1_000_000, now: 1_000_000, stopFile: false, logout: 'confirmed' as const };

    test('the backoff doubles from 1 minute to at most 15 minutes', () => {
        expect([1, 2, 3, 4, 5, 6].map(liveRepairBackoffMs)).toEqual([60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);
    });

    test('a retry waits its backoff, then starts', () => {
        expect(liveRepairStep(base)).toEqual({ act: 'wait', ms: 60_000 });
        expect(liveRepairStep({ ...base, now: base.endedAt + 60_000 })).toEqual({ act: 'retry', attempt: 1 });
        expect(liveRepairStep({ ...base, attempts: 2, now: base.endedAt + 239_999 })).toEqual({ act: 'wait', ms: 1 });
        expect(liveRepairStep({ ...base, attempts: 2, now: base.endedAt + 240_000 })).toEqual({ act: 'retry', attempt: 3 });
    });

    test('the streak is bounded', () => {
        const step = liveRepairStep({ ...base, attempts: LIVE_REPAIR_MAX_ATTEMPTS, now: base.endedAt + 3_600_000 });
        expect(step.act).toBe('hold');
        expect(step).toMatchObject({ why: expect.stringContaining(`${LIVE_REPAIR_MAX_ATTEMPTS} repair runs in a row`) });
    });

    test('a stop file, a held or missing logout proof, and a cause that is not retryable hold', () => {
        const late = { ...base, now: base.endedAt + 3_600_000 };
        expect(liveRepairStep({ ...late, stopFile: true })).toEqual({ act: 'hold', why: 'stop file present' });
        expect(liveRepairStep({ ...late, logout: 'held' }).act).toBe('hold');
        expect(liveRepairStep({ ...late, logout: 'none' }).act).toBe('hold');
        expect(liveRepairStep({ ...late, repair: { kind: 'died', retry: false, why: 'x' } })).toEqual({ act: 'hold', why: 'died: x' });
    });

    // Live HaggisIron: `[lite] HaggisIron: session ended (disconnected)` left the proof held `ended disconnected` while the
    // server kept the player in the world. The next login takes the player over, so the retry waits for no backoff.
    test('a dropped session retries at once; a stop file and a cause that is not retryable still hold', () => {
        expect(liveRepairStep({ ...base, logout: 'dropped' })).toEqual({ act: 'retry', attempt: 1 });
        expect(liveRepairStep({ ...base, logout: 'dropped', stopFile: true }).act).toBe('hold');
        expect(liveRepairStep({ ...base, logout: 'dropped', repair: { kind: 'died', retry: false, why: 'x' } }).act).toBe('hold');
        expect(liveRepairLogout({ state: 'held', reason: 'ended disconnected' })).toBe('dropped');
        expect(liveRepairLogout({ state: 'held', reason: 'connect failed without an observed end' })).toBe('held');
        expect(liveRepairLogout({ state: 'held', reason: 'session active or outcome unknown' })).toBe('held');
        expect(liveRepairLogout({ state: 'confirmed' })).toBe('confirmed');
    });

    // The lifecycle keys HaggisIron's proof by rs-sdk.maxbittker.com (its bot.env SERVER). A read on the fixed live name
    // rs-sdk-demo.fly.dev gave `none`, and the swarm held: "no confirmed logout proof for the last session".
    test('the logout proof is read on the server of the account', () => {
        const proofs: Record<string, { state: 'confirmed' | 'held' | 'none' | 'invalid'; reason?: string }> = {
            'HaggisIron@rs-sdk.maxbittker.com': { state: 'held', reason: 'ended disconnected' },
            'IronKilt@rs-sdk-demo.fly.dev': { state: 'confirmed' },
        };
        const read = (account: string, server: string) => proofs[`${account}@${server}`] ?? { state: 'none' as const };
        const servers: Record<string, string> = { HaggisIron: 'rs-sdk.maxbittker.com' };
        const deps = { serverOf: (a: string) => servers[a] ?? null, fallback: 'rs-sdk-demo.fly.dev', read };
        expect(liveRepairLogoutOf('HaggisIron', deps)).toBe('dropped');
        expect(liveRepairLogoutOf('IronKilt', deps)).toBe('confirmed');
        expect(liveRepairLogoutOf('HaggisIron', { ...deps, read: () => { throw Error('unreadable'); } })).toBe('invalid');
    });

    // Live IronKilt: a takeover login after a dropped session failed before any game socket, and the repair held on
    // "logout held". Dead pre-connect attempts above a settled session take that session's logout state.
    test('a held proof above a settled session takes the logout state of that session', () => {
        const held = { state: 'held' as const, reason: 'connect failed without an observed end' };
        const ends: Record<string, { end: 'logged-out' | 'disconnected' } | null> = {
            'IronKilt@rs-sdk-demo.fly.dev': { end: 'disconnected' },
            'HaggisIron@rs-sdk.maxbittker.com': { end: 'logged-out' },
        };
        const asked: string[] = [];
        const below = (account: string, server: string) => { asked.push(`${account}@${server}`); return ends[`${account}@${server}`] ?? null; };
        const deps = { serverOf: (a: string) => a === 'HaggisIron' ? 'rs-sdk.maxbittker.com' : null, fallback: 'rs-sdk-demo.fly.dev', read: () => held, below };
        expect(liveRepairLogoutOf('IronKilt', deps)).toBe('dropped');
        expect(liveRepairLogoutOf('HaggisIron', deps)).toBe('confirmed');
        // An attempt that sent its login block (no settled session below) stays held, and so does a read with no rule.
        expect(liveRepairLogoutOf('Other', deps)).toBe('held');
        expect(liveRepairLogoutOf('IronKilt', { ...deps, below: undefined })).toBe('held');
        // A proof that is not held never asks for the session below.
        asked.length = 0;
        expect(liveRepairLogoutOf('IronKilt', { ...deps, read: () => ({ state: 'confirmed' as const }) })).toBe('confirmed');
        expect(asked).toEqual([]);
    });
});

test('only the live runner script is a live Ironman job, and a passed stage or finished step is progress', () => {
    expect(isLiveIronmanScript('scripts/ironman-live-run/live-runner.ts')).toBe(true);
    expect(isLiveIronmanScript('.\\scripts\\ironman-live-run\\live-runner.ts')).toBe(true);
    expect(isLiveIronmanScript('scripts/aio-skiller.ts')).toBe(false);
    expect(isLiveIronmanScript(undefined)).toBe(false);
    expect(liveProgressLine('[live-runner] <<< Stage plan-23-fm-30-unlock PASSED.')).toBe(true);
    expect(liveProgressLine('PLAN_ROW_STEP {"stage":"plan-23","step":"x","result":"RESULT ok fm-unlock {}"}')).toBe(true);
    expect(liveProgressLine('PLAN_ROW_STEP {"stage":"plan-44","step":"x","result":"RESULT fail quest-sweep viking"}')).toBe(false);
});

describe('the controller path: end record, repair step, start', async () => {
    const { startable } = await import('../src/swarm-stop');
    const { liveRepairRecord, liveRepairSteps } = await import('../src/live-repair');
    const revision = JSON.stringify(['scripts/ironman-live-run/live-runner.ts', '--resume']);
    const never = () => Infinity;
    const at = 5_000_000;

    test('a refused login ends the job, waits its backoff, then the account starts again', () => {
        const repair = liveRepairRecord({
            endReason: GAVE_UP, script: 'scripts/ironman-live-run/live-runner.ts', attempts: 0,
            result: 'RESULT fail login: Error: connect ECONNREFUSED 127.0.0.1:43594',
        });
        expect(repair).toMatchObject({ kind: 'login-refused', retry: true, attempts: 0 });
        const ended = new Map([['HaggisIron', { at, reason: GAVE_UP, revision, repair: repair! }]]);
        // A job that ended for good stays ended in startable, with no release move and no repeat.
        expect(startable(['HaggisIron'], false, ended, never, undefined, revision).start).toEqual([]);
        const steps = (now: number, logout: 'confirmed' | 'held' = 'confirmed') => liveRepairSteps({
            accounts: ['HaggisIron'], end: a => ended.get(a), now, stopFile: () => false, logout: () => logout,
        });
        expect(steps(at + 30_000)).toEqual([{ account: 'HaggisIron', step: { act: 'wait', ms: 30_000 } }]);
        expect(steps(at + 60_000, 'held')[0]!.step.act).toBe('hold');
        expect(steps(at + 60_000)).toEqual([{ account: 'HaggisIron', step: { act: 'retry', attempt: 1 } }]);
        // The controller deletes the end record on a retry: the account starts.
        ended.delete('HaggisIron');
        expect(startable(['HaggisIron'], false, ended, never, undefined, revision).start).toEqual(['HaggisIron']);
    });

    test('a forced release refusal with no RESULT line is retried; a gameplay failure is held', () => {
        expect(liveRepairRecord({
            endReason: GAVE_UP, script: 'scripts/ironman-live-run/live-runner.ts', attempts: 2,
            runnerLine: '[live-runner] no worker progress: active legacy/different release; wait offline for coordinated rollout',
        })).toMatchObject({ kind: 'release-refusal', retry: true, attempts: 2 });
        const held = liveRepairRecord({
            endReason: GAVE_UP, script: 'scripts/ironman-live-run/live-runner.ts', attempts: 0,
            result: 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-20-merlins-crystal: x',
        })!;
        const steps = liveRepairSteps({ accounts: ['IronKilt'], end: () => ({ at, repair: held }), now: at + 3_600_000, stopFile: () => false, logout: () => 'confirmed' });
        expect(steps[0]!.step).toMatchObject({ act: 'hold', why: expect.stringContaining('stage-failure') });
    });

    test('only an end for good of the live runner gets a repair', () => {
        const live = 'scripts/ironman-live-run/live-runner.ts';
        expect(liveRepairRecord({ endReason: 'release-paused after 1 runs', script: live, attempts: 0 })).toBeUndefined();
        expect(liveRepairRecord({ endReason: 'stopped after 1 runs', script: live, attempts: 0 })).toBeUndefined();
        expect(liveRepairRecord({ endReason: 'done after 1 runs', script: live, attempts: 0 })).toBeUndefined();
        expect(liveRepairRecord({ endReason: GAVE_UP, script: 'scripts/aio-skiller.ts', attempts: 0 })).toBeUndefined();
        expect(liveRepairRecord({ endReason: 'blocked after 1 runs', script: live, attempts: 0 })?.kind).toBe('unknown');
    });
});

describe("the runner's verdict on a failed stage", () => {
    test('a stage the runner calls safe to retry is retried', () => {
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail script exit 1',
            runnerLine: '[live-runner] Stage plan-59-regicide failed (exited with code 75: ECONNRESET); transient launch failure, safe to retry.',
        })).toMatchObject({ kind: 'transient-stage', retry: true });
    });

    // The live IronKilt ends of plan-59-regicide (.practice/swarm-logs/IronKilt.log).
    test('a stage the runner sends to practice holds, even after an offline-wait logout', () => {
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT ok wait-offline logout (plan-59-regicide)',
            runnerLine: '[live-runner] Stage plan-59-regicide failed (exited with code 1); trace and repair on practice before a retry.',
        })).toMatchObject({ kind: 'stage-failure', retry: false });
    });

    test('a repeated failure and an owner stop hold even when the runner calls the stage safe to retry', () => {
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail REPEAT_FAILURE plan-59-regicide: the same failure 2 times in a row with no progress: x',
            runnerLine: '[live-runner] Stage plan-59-regicide failed (x); transient launch failure, safe to retry.',
        }).kind).toBe('repeat-failure');
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail stop file present',
            runnerLine: '[live-runner] Stage plan-59-regicide failed (x); transient launch failure, safe to retry.',
        }).kind).toBe('owner-hold');
        // The owner stop holds from either line: here it is the runner line, read after the RESULT line.
        expect(classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail Stage plan-59-regicide failed (x); transient launch failure, safe to retry.',
            runnerLine: '[live-runner] stop file present at F:\\x\\.practice\\ironman-live-run\\stop-IronKilt.held',
        }).kind).toBe('owner-hold');
    });
});

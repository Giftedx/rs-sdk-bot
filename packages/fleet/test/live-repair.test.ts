import { describe, expect, test } from 'bun:test';
import {
    LIVE_REPAIR_MAX_ATTEMPTS, classifyLiveEnd, isLiveIronmanScript, liveProgressLine, liveRepairBackoffMs, liveRepairLogout, liveRepairLogoutOf, liveRepairStep, liveStopFile,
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
        ['owner-hold', GAVE_UP, 'RESULT ok held before plan-05-fight-arena', undefined],
        ['owner-hold', GAVE_UP, undefined, '[live-runner] stop file present at F:\\x\\.practice\\stop-ironman-chain'],
        ['repeat-failure', 'blocked after 1 runs', 'RESULT fail REPEAT_FAILURE plan-45-ranged-dragons: the same failure 2 times in a row with no progress: x', undefined],
        ['stage-failure', GAVE_UP, 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-16-dig-site: scripts/aio-quester.ts sweep dig: RESULT fail quest-sweep dig bought 0 of 1 Vial', undefined],
        ['unknown', GAVE_UP, 'RESULT fail script threw: SyntaxError: Export named \'sellerShelf\' not found', undefined],
        ['unknown', GAVE_UP, undefined, undefined],
    ] as const)('%s', (kind, reason, result, runnerLine) => {
        const r = classifyLiveEnd({ reason, result, runnerLine });
        expect(r).toMatchObject({ kind, retry: false });
        expect(r.why.length).toBeGreaterThan(0);
    });

    test('a stop that did not end holds, whatever else the lines name', () => {
        const result = 'RESULT fail stop overdue: forced logout=logged-out';
        const runnerLine = '[live-runner] Stage plan-45-arrows-own failed (exit 1); transient launch failure, safe to retry';
        expect(classifyLiveEnd({ reason: GAVE_UP, result, runnerLine })).toMatchObject({ kind: 'stage-failure', retry: false, why: result, stage: 'plan-45-arrows-own' });
    });

    test('a partner that needs a session recovery holds, even after an offline wait or a held claim', () => {
        const runnerLine = '[live-runner] Stopped before plan-32-qp-free-early: partner Billionaire needs a session recovery: '
            + 'its account claim is held by swarm (billionaire by pid 30696 since 2026-12-16T22:32:10.932Z; logout held)';
        for (const result of [undefined, 'RESULT ok wait-offline logout (plan-31-flax-bowstrings)', 'RESULT fail login: Error: fleet account claim held by swarm']) {
            expect(classifyLiveEnd({ reason: GAVE_UP, result, runnerLine })).toMatchObject({ kind: 'partner-recovery', retry: false });
        }
    });

    // Live MoreHaggis: partner mmtha0205's stop file stopped the run before plan-19, and the end held after the file
    // was removed. An account stop file seen before a stage retries once no stop file of the main or a partner is left.
    test('an account stop file before a stage retries; the repair step holds while it or a partner stop file is present', () => {
        for (const runnerLine of [
            '[live-runner] stop file present at F:\\x\\.practice\\stop-mmtha0205',
            '[live-runner] Aborted before plan-16-dig-site: stop file present at F:\\x\\.practice\\stop-IronKilt',
        ]) {
            const r = classifyLiveEnd({ reason: GAVE_UP, runnerLine });
            expect(r).toMatchObject({ kind: 'owner-hold', retry: true });
            const step = { repair: r, attempts: 0, endedAt: 0, now: 10 * 60_000, logout: 'confirmed' as const };
            expect(liveRepairStep({ ...step, stopFile: true })).toEqual({ act: 'hold', why: 'stop file present' });
            expect(liveRepairStep({ ...step, stopFile: false })).toEqual({ act: 'retry', attempt: 1 });
        }
        const partners = new Map([['mmtha0205', ['MoreHaggis']], ['mightyrod', ['MoreHaggis', 'HaggisIron']]]);
        const stops = new Set<string>(['mmtha0205']);
        const stopped = (n: string) => stops.has(n.toLowerCase());
        expect(liveStopFile('MoreHaggis', partners, stopped)).toBe(true);
        expect(liveStopFile('HaggisIron', partners, stopped)).toBe(false);
        stops.clear();
        expect(liveStopFile('MoreHaggis', partners, stopped)).toBe(false);
        stops.add('morehaggis');
        expect(liveStopFile('MoreHaggis', partners, stopped)).toBe(true);
    });

    test('a stop file seen inside a failed stage still holds for a repair mark', () => {
        const r = classifyLiveEnd({
            reason: GAVE_UP, result: 'RESULT fail stop file',
            runnerLine: '[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-69-herb-druids: scripts/route/herb-druids.ts 99: RESULT fail stop file',
        });
        expect(r).toMatchObject({ kind: 'owner-hold', retry: false });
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

    test('a fresh 0-login account retries after a pre-stage owner-hold once stop files clear; other logout=none cases still hold', () => {
        const ownerHold = { ...base, logout: 'none' as const, repair: { kind: 'owner-hold' as const, retry: true, why: 'stop file present at .practice/stop-SidePiece' } };
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: true, now: base.endedAt + 30_000 })).toEqual({ act: 'wait', ms: 30_000 });
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: true, now: base.endedAt + 60_000 })).toEqual({ act: 'retry', attempt: 1 });
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: true, stopFile: true, now: base.endedAt + 60_000 })).toEqual({ act: 'hold', why: 'stop file present' });
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: false, now: base.endedAt + 60_000 })).toEqual({ act: 'hold', why: 'no confirmed logout proof for the last session' });
        expect(liveRepairStep({ ...ownerHold, now: base.endedAt + 60_000 })).toEqual({ act: 'hold', why: 'no confirmed logout proof for the last session' });
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: true, repair: { kind: 'login-refused', retry: true, why: 'refused' }, now: base.endedAt + 60_000 })).toEqual({ act: 'hold', why: 'no confirmed logout proof for the last session' });
        expect(liveRepairStep({ ...ownerHold, neverLoggedIn: true, repair: { kind: 'release-refusal', retry: true, why: 'moved' }, now: base.endedAt + 60_000 })).toEqual({ act: 'hold', why: 'no confirmed logout proof for the last session' });
    });

    // Live HaggisIron: `[lite] HaggisIron: session ended (disconnected)` left the proof held `ended disconnected` while the
    // server kept the player in the world. The next login takes the player over, so the retry waits for no backoff.
    test('a dropped session retries at once; a stop file and a cause that is not retryable still hold', () => {
        expect(liveRepairStep({ ...base, logout: 'dropped' })).toEqual({ act: 'retry', attempt: 1 });
        // With no internet each repair run ends in seconds. The runs after the first wait, or one outage uses them all.
        expect(liveRepairStep({ ...base, logout: 'dropped', attempts: 1, now: base.endedAt + 59_999 })).toEqual({ act: 'wait', ms: 1 });
        expect(liveRepairStep({ ...base, logout: 'dropped', attempts: 1, now: base.endedAt + 60_000 })).toEqual({ act: 'retry', attempt: 2 });
        expect(liveRepairStep({ ...base, logout: 'dropped', attempts: 3, now: base.endedAt + 239_999 })).toEqual({ act: 'wait', ms: 1 });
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

// Live HaggisIron plan-61-legends-quest (.practice/swarm-logs/HaggisIron.log and .practice/swarm-deaths.json): the stage
// failed, and each later deploy resumed the job by its release change with no repair (2 relogs).
describe('a failed live Ironman stage holds across release changes until a new repair mark', async () => {
    const { startable } = await import('../src/swarm-stop');
    const { missionSignature } = await import('../../core/src/session-mission');
    const LEGENDS = 'plan-61-legends-quest';
    const ARGS = ['--account', 'HaggisIron', '--alt', 'Mightyrod', '--arrav-alt', 'Billionaire', '--plan', 'optimized', '--resume'];
    const sig = (args: string[]) => missionSignature({ script: 'scripts/ironman-live-run/live-runner.ts', account: 'HaggisIron', args });
    const STAGE_FAIL = `RESULT fail Error: PLAN_ROW_STEP_FAILED ${LEGENDS}: scripts/aio-quester.ts legends solo LEG_SOLO=1 LEG_TRAIN=Prayer,Prayer,Prayer,Prayer: RESULT fail rune 563  xp=magic=2912`;
    const end = (args: string[], repair: { kind: string; retry: boolean; why: string; stage?: string }, reason = GAVE_UP) =>
        new Map([['HaggisIron', { at: 1, reason, revision: sig(args), release: 'bb829907d1f2', repair: { ...repair, attempts: 0 } }]]);
    type End = { at: number; reason: string; revision?: string; release?: string; repair?: { kind: string; why: string; stage?: string } };
    const start = (ended: Map<string, End>, args: string[], release = '8945b951d800') =>
        startable(['HaggisIron'], false, ended, () => Infinity, undefined, sig(args), undefined, undefined, release);

    test('the stage-failure end keeps its stage', () => {
        const repair = classifyLiveEnd({ reason: GAVE_UP, result: STAGE_FAIL });
        expect(repair).toMatchObject({ kind: 'stage-failure', retry: false, stage: LEGENDS });
    });

    // Live FastHaggis: a stop file ended the run for a repair, and the job waited offline for the next deploy.
    test('a run that a stop file ended starts on a new repair mark', () => {
        const mark = [...ARGS, '--retry-repeat', 'plan-59-qp-morytania-chain:5'], next = [...ARGS, '--retry-repeat', 'plan-59-qp-morytania-chain:6'];
        const ended = end(mark, { kind: 'owner-hold', retry: false, why: 'stop file' }, 'stopped after 1 runs');
        expect(start(ended, mark, 'bb829907d1f2').start).toEqual([]);
        expect(start(ended, ARGS, 'bb829907d1f2').start).toEqual([]);
        expect(start(ended, next, 'bb829907d1f2').start).toEqual(['HaggisIron']);
        expect(startable(['HaggisIron'], false, ended, () => Infinity, undefined, sig(next), () => true, undefined, 'bb829907d1f2').start).toEqual([]);
    });

    test('a deploy alone does not resume it, and the swarm says why', () => {
        const ended = end(ARGS, classifyLiveEnd({ reason: GAVE_UP, result: STAGE_FAIL }));
        const r = start(ended, ARGS);
        expect(r.start).toEqual([]);
        expect(r.blocked.HaggisIron).toBe(`held: stage-failure at ${LEGENDS}: a release change is not a repair; the job resumes when its args hold --retry-repeat ${LEGENDS} after the fix passes on practice`);
    });

    test('the live repeat-failure record with no stage field holds too', () => {
        // The record as .practice/swarm-deaths.json held it, before ends kept the stage.
        const ended = end(ARGS, { kind: 'repeat-failure', retry: false, why: `RESULT fail REPEAT_FAILURE ${LEGENDS}: the same failure 2 times in a row with no progress` }, 'blocked after 1 runs');
        expect(start(ended, ARGS).blocked.HaggisIron).toContain(`held: repeat-failure at ${LEGENDS}`);
    });

    test('a new mark resumes it once, and the run that failed with it spends it', () => {
        const marked = [...ARGS, '--retry-repeat', LEGENDS];
        const repair = classifyLiveEnd({ reason: GAVE_UP, result: STAGE_FAIL });
        expect(start(end(ARGS, repair), marked, 'bb829907d1f2').start).toEqual(['HaggisIron']);
        // The marked run failed again: the stale mark and a later deploy do not resume it.
        const spent = start(end(marked, repair), marked);
        expect(spent.start).toEqual([]);
        expect(spent.blocked.HaggisIron).toContain(`--retry-repeat ${LEGENDS} is spent`);
        expect(spent.blocked.HaggisIron).toContain(`a new repair needs --retry-repeat ${LEGENDS}:2`);
        expect(start(end(marked, repair), [...ARGS, '--retry-repeat', `${LEGENDS}:2`]).start).toEqual(['HaggisIron']);
        // A mark for another stage is not a repair of this one.
        expect(start(end(ARGS, repair), [...ARGS, '--retry-repeat', 'plan-59-regicide']).start).toEqual([]);
    });

    describe('a death in the open row of an ended run', () => {
        const DIED = 'died after 1 runs', failed = (stage: string, tail: string) => `[live-runner] Stage ${stage} failed (exited with code 1); ${tail}.`;
        const CLEARS = 'transient launch failure, safe to retry', REPAIR = 'trace and repair on practice before a retry';
        test.each([
            ['a server restart', 'RESULT fail session ended: logged-out'],
            ['a moved release', 'RESULT fail worker finished: died'],
            ['the account cap', 'RESULT fail script threw: Error: LIVE_ACCOUNT_CAP: 11 fleet accounts are online'],
        ])('starts again after %s that the runner calls transient', (_, result) => {
            expect(classifyLiveEnd({ reason: DIED, result, runnerLine: failed('plan-05-fight-arena', CLEARS) })).toMatchObject({ kind: 'transient-stage', retry: true });
        });
        test.each([
            ['a second death', 'RESULT fail worker finished: died', failed('plan-05-fight-arena', REPAIR)],
            ['another failed stage', 'RESULT fail no route', failed('plan-06-tree-gnome-village', REPAIR)],
            ['the words in the result alone', `RESULT fail ${failed('plan-05-fight-arena', CLEARS)}`, undefined],
            ['the words inside another runner line', undefined, `[live-runner] Stopped before plan-06: ${failed('plan-05-fight-arena', CLEARS)}`],
            ['no runner line', 'RESULT fail session ended: logged-out', undefined],
        ])('holds after %s', (_, result, runnerLine) => {
            expect(classifyLiveEnd({ reason: DIED, result, runnerLine })).toMatchObject({ kind: 'died', retry: false });
        });
    });

    test('a run that ended after a death starts once on a new repair mark, and never by itself', () => {
        const DIED = 'died after 1 runs', died = classifyLiveEnd({ reason: DIED, result: STAGE_FAIL });
        expect(died).toMatchObject({ kind: 'died', retry: false });
        const marked = [...ARGS, '--retry-repeat', LEGENDS];
        const none = start(end(ARGS, died, DIED), ARGS);
        expect(none.start).toEqual([]);
        expect(none.blocked.HaggisIron).toContain('held: died');
        expect(start(end(ARGS, died, DIED), marked).start).toEqual(['HaggisIron']);
        // A second death spends the mark, on this release and on the next one.
        for (const release of ['bb829907d1f2', '8945b951d800']) expect(start(end(marked, died, DIED), marked, release).start).toEqual([]);
        expect(start(end(marked, died, DIED), [...ARGS, '--retry-repeat', `${LEGENDS}:2`]).start).toEqual(['HaggisIron']);
        // A stop file and an owner hold win over the mark.
        const held = (stopped: boolean, noOp?: string) => startable(['HaggisIron'], false, end(ARGS, died, DIED), () => Infinity, undefined, sig(marked),
            () => stopped, undefined, '8945b951d800', undefined, () => noOp).start;
        expect(held(true)).toEqual([]);
        expect(held(false, 'owner hold')).toEqual([]);
        expect(start(end(ARGS, { kind: 'owner-hold', retry: false, why: 'owner hold: OD-2' }, 'gave-up after 1 runs'), marked, 'bb829907d1f2').start).toEqual([]);
        expect(liveRepairStep({ end: { at: 1, reason: DIED }, repair: { ...died, attempts: 0 }, now: 1e9, stopFile: false, logout: 'confirmed' } as never).act).toBe('hold');
    });

    test('the release-reload and release-paused restarts stay as they are', () => {
        // Line 20619: the runner stopped before the stage for a new release; the swarm restarts it on that release.
        const reload = classifyLiveEnd({ reason: GAVE_UP, runnerLine: `[live-runner] Stopped before ${LEGENDS}: release moved from be30279932cc to c0ed72aa7cc1; a new runner process (--resume) loads it` });
        expect(reload.kind).toBe('release-reload');
        expect(start(end(ARGS, reload), ARGS).start).toEqual(['HaggisIron']);
        const paused = new Map([['HaggisIron', { at: 1, reason: 'release-paused', revision: sig(ARGS), release: 'bb829907d1f2' }]]);
        expect(start(paused, ARGS).start).toEqual(['HaggisIron']);
    });

    test('a non-retryable Stopped before <stage> pre-stage stop classifies as stage-failure and resumes on a repair mark', () => {
        const STAGE = 'plan-19-qp-free-early';
        const LINE = `[live-runner] Stopped before ${STAGE}: partner preparation does not match the rehearsed start`;
        const classified = classifyLiveEnd({ reason: GAVE_UP, runnerLine: LINE });
        expect(classified).toMatchObject({ kind: 'stage-failure', retry: false, stage: STAGE });
        expect(start(end(ARGS, classified), ARGS).blocked.HaggisIron).toContain(`held: stage-failure at ${STAGE}`);
        expect(start(end(ARGS, classified), [...ARGS, '--retry-repeat', STAGE]).start).toEqual(['HaggisIron']);
        // Persisted kind: 'unknown' record from before this fix behaves identically.
        const legacy = { kind: 'unknown', retry: false, why: LINE };
        expect(start(end(ARGS, legacy), ARGS).blocked.HaggisIron).toContain(`held: unknown at ${STAGE}`);
        expect(start(end(ARGS, legacy), [...ARGS, '--retry-repeat', STAGE]).start).toEqual(['HaggisIron']);
    });
});

// Live MoreHaggis: `RESULT ok ready-stop before plan-17-tourist-trap ... logged out`, then `SUPERVISE end done after 1
// runs` (.practice/swarm-logs/MoreHaggis.log line 2559). #2713 added the row, and the job did not start again.
describe('a ready stop starts again only when the ready list holds its row', async () => {
    const { startable } = await import('../src/swarm-stop');
    const { missionSignature } = await import('../../core/src/session-mission');
    const ARGS = ['--account', 'MoreHaggis', '--alt', 'Mightyrod', '--plan', 'optimized', '--resume', '--ready-only'];
    const SIG = missionSignature({ script: 'scripts/ironman-live-run/live-runner.ts', account: 'MoreHaggis', args: ARGS });
    const STOP = { stage: 'plan-17-tourist-trap', row: 'tourist-trap' };
    const ended = (reason = 'done after 1 runs', readyStop: typeof STOP | null = STOP) =>
        new Map([['MoreHaggis', { at: 1, reason, revision: SIG, release: '51d252caf9f6', ...(readyStop ? { readyStop } : {}) }]]);
    const start = (end: ReturnType<typeof ended>, ready: (row: string) => boolean, release = '51d252caf9f6') =>
        startable(['MoreHaggis'], false, end, () => Infinity, undefined, SIG, undefined, undefined, release, undefined, undefined, ready);

    test('the row is not ready: the account waits offline, and a deploy does not change that', () => {
        for (const release of ['51d252caf9f6', '0fa1eb30a6aa']) {
            const r = start(ended(), () => false, release);
            expect(r.start).toEqual([]);
            expect(r.blocked.MoreHaggis).toBe('waiting offline: ready stop before plan-17-tourist-trap: row tourist-trap is not in the ready list');
        }
    });

    test('the ready list holds the row: the job starts with the same args', () => {
        const asked: string[] = [];
        expect(start(ended(), row => (asked.push(row), row === 'tourist-trap')).start).toEqual(['MoreHaggis']);
        expect(asked).toContain('tourist-trap');
    });

    test('a done end with no ready stop, and a stop file, stay as they are', () => {
        expect(start(ended('done after 1 runs', null), () => true).blocked.MoreHaggis).toBe('ended: done after 1 runs');
        const stopped = startable(['MoreHaggis'], false, ended(), () => Infinity, undefined, SIG, () => true, undefined, '51d252caf9f6', undefined, undefined, () => true);
        expect(stopped.blocked.MoreHaggis).toBe('paused: stop file');
    });
});

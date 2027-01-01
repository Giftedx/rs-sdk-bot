import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    IRONMAN_RUN_ACCOUNT_ENV, ironmanLoginRefusal, isIronmanLiveRunner, isProtectedIronmanName, PROTECTED_IRONMAN_ACCOUNTS, processEntry,
} from '../src/ironman-accounts';
import { PROTECTED_IRONMAN_ACCOUNTS as GROUND_GATE_ACCOUNTS } from '../src/ironman-ground-gate';
import { connectInProcess } from '../src/inprocess';
import { releaseFiles } from '../src/worker-release';

const ROOT = join(import.meta.dir, '..', '..', '..');
const IRONMAN_LIVE_RUNNER = 'scripts/ironman-live-run/live-runner.ts';
const RUNNER_WIN = 'F:\\dev-on-f\\rs-sdk-bot\\scripts\\ironman-live-run\\live-runner.ts';

describe('Iron Man login gate', () => {
    test('the ground gate and the login gate read one set of names', () => {
        expect(GROUND_GATE_ACCOUNTS).toBe(PROTECTED_IRONMAN_ACCOUNTS);
        for (const name of ['MoreHaggis', ' haggisiron ', 'IRONKILT', 'DeadHaggis', 'NotHaggis', 'FastHaggis', 'HaggisAgain', 'HaggisBTW', 'HaggisNew', 'WeeHaggis', 'Haggisnt', 'HaggisLuck', 'HaggisUnluck', 'HaggisIronSm', 'HaggisIronPr', 'HaggisIronSl', 'HaggisFeSlay', 'HaggisIronRc', 'HaggisIronCk', 'HaggisIronFi', 'HaggisIronAt', 'HaggisSneak', 'HaggisIronDf', 'HaggisIronSt', 'HaggisFeWood', 'HaggisFeMine', 'HaggisIronMa', 'HaggisIronRa', 'HaggisIronHe', 'HaggisIronFm', 'HaggisIronAg', 'HaggisIronFl', 'HaggisFletch', 'HaggisIronCr', 'HaggisFeGem']) expect(isProtectedIronmanName(name)).toBe(true);
        expect(isProtectedIronmanName('Mightyrod')).toBe(false);
    });

    test('refuses MoreHaggis from a Fleet Brain job, a fleet trade, a recovery and an unknown entry', () => {
        for (const entry of [
            '/repo/scripts/aio-logistics.ts', // the 07:46 walk-to job
            '/repo/scripts/fleet-trade.ts',
            '/repo/packages/core/src/session-recovery.ts',
            '/repo/packages/fleet/src/host-pool.ts',
            '',
        ]) {
            expect(ironmanLoginRefusal('MoreHaggis', { entry, env: {} })).toContain("logs in only through the Iron Man live-runner");
        }
    });

    test('lets the live-runner and its stage processes log in their own account', () => {
        expect(ironmanLoginRefusal('MoreHaggis', { entry: RUNNER_WIN, env: {} })).toBeNull();
        expect(ironmanLoginRefusal('HaggisIron', { entry: `./${IRONMAN_LIVE_RUNNER}`, env: {} })).toBeNull();
        const stage = { entry: '/repo/scripts/ironman-live-run/run-module.ts' };
        expect(ironmanLoginRefusal('MoreHaggis', { ...stage, env: { [IRONMAN_RUN_ACCOUNT_ENV]: 'MoreHaggis' } })).toBeNull();
        // A stage process of another run's runner does not log this account in.
        expect(ironmanLoginRefusal('MoreHaggis', { ...stage, env: { [IRONMAN_RUN_ACCOUNT_ENV]: 'HaggisIron' } })).not.toBeNull();
        // The partner of a run and every other account pass.
        expect(ironmanLoginRefusal('DeadHaggis', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('NotHaggis', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('FastHaggis', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('HaggisAgain', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('HaggisBTW', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('HaggisNew', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toContain("logs in only through the Iron Man live-runner");
        expect(ironmanLoginRefusal('Mightyrod', { entry: '/repo/scripts/aio-logistics.ts', env: {} })).toBeNull();
    });

    test('the entry of a test process is the test file, so the gate refuses it', () => {
        expect(processEntry().replace(/\\/g, '/')).toEndWith('packages/core/test/ironman-accounts.test.ts');
    });

    test('connectInProcess refuses a live MoreHaggis login before any connection', async () => {
        const saved = process.env[IRONMAN_RUN_ACCOUNT_ENV];
        delete process.env[IRONMAN_RUN_ACCOUNT_ENV];
        try {
            // A .invalid host never resolves: if the gate let the login through, the connection could not reach a server.
            await expect(connectInProcess({ name: 'MoreHaggis', password: 'unused', server: 'ironman-gate.invalid' }))
                .rejects.toThrow('IRONMAN_LOGIN_GATE: Iron Man account MoreHaggis logs in only through');
        } finally {
            if (saved !== undefined) process.env[IRONMAN_RUN_ACCOUNT_ENV] = saved;
        }
    });

    test('the live-runner names its account for its stage processes before any stage runs', () => {
        const runner = readFileSync(join(ROOT, IRONMAN_LIVE_RUNNER), 'utf8');
        const set = runner.indexOf('process.env[IRONMAN_RUN_ACCOUNT_ENV] = account;');
        expect(set).toBeGreaterThan(0);
        expect(set).toBeLessThan(runner.indexOf('const stages = stageTable(stagePlan);'));
        // Each stage process gets the runner's environment (liveStageEnv spreads it).
        expect(runner).toMatch(/export function liveStageEnv\([\s\S]*?return \{\s*\.\.\.baseEnv,/);
    });
});

test('the gate names the runner by a pattern, so no worker release takes the runner in', () => {
    expect(isIronmanLiveRunner(RUNNER_WIN)).toBe(true);
    expect(isIronmanLiveRunner('/repo/scripts/ironman-live-run/live-runner.test.ts')).toBe(false);
    // connect.ts imports ironman-accounts.ts, and the release of each worker follows every path literal in its imports.
    expect(releaseFiles(['packages/core/src/inprocess/connect.ts'], ROOT)).not.toContain(IRONMAN_LIVE_RUNNER);
});

test('the repair mark of a failed stage names that stage and starts it once', async () => {
    const { failedStageOf, failedStageVerdict, nextRetryRepeatMark, retryRepeatMark } = await import('../src/ironman-accounts');
    const stage = 'plan-61-legends-quest';
    expect(retryRepeatMark(['--resume', '--retry-repeat', stage], stage)).toBe(stage);
    expect(retryRepeatMark(['--retry-repeat', `${stage}:3`], stage)).toBe(`${stage}:3`);
    expect(retryRepeatMark(['--retry-repeat', 'plan-61-legends'], stage)).toBeUndefined();
    expect(retryRepeatMark(['--retry-repeat'], stage)).toBeUndefined();
    expect([nextRetryRepeatMark(stage), nextRetryRepeatMark(stage, stage), nextRetryRepeatMark(stage, `${stage}:3`)])
        .toEqual([stage, `${stage}:2`, `${stage}:4`]);
    expect(failedStageOf(`[live-runner] Stage ${stage} failed (exit 1); trace and repair on practice before a retry.`)).toBe(stage);
    expect(failedStageOf('RESULT ok release changed before plan-02-cooks-assistant')).toBeUndefined();
    // Not a failed stage: no verdict, so the other restart rules decide.
    expect(failedStageVerdict({ kind: 'release-reload', why: 'x' }, [], [])).toBeUndefined();
    // An end that names no stage (an anomaly abort) resumes on any mark that the ended run did not hold.
    const anomaly = { kind: 'stage-failure', why: 'LIVE_ANOMALY_ABORT: hp dropped :: tick=1' };
    expect(failedStageVerdict(anomaly, [], [])).toMatchObject({ act: 'hold' });
    expect(failedStageVerdict(anomaly, ['--retry-repeat', stage], [])).toEqual({ act: 'resume', mark: stage });
    expect(failedStageVerdict(anomaly, ['--retry-repeat', stage], ['--retry-repeat', stage])).toMatchObject({ act: 'hold' });
    // Pre-stage stops (including persisted kind: 'unknown' records) extract the stage and honor --retry-repeat once.
    const prestageStage = 'plan-19-qp-free-early';
    const prestageLine = `[live-runner] Stopped before ${prestageStage}: partner preparation does not match the rehearsed start`;
    expect(failedStageOf(prestageLine)).toBe(prestageStage);
    const legacyUnknown = { kind: 'unknown', why: prestageLine };
    expect(failedStageVerdict(legacyUnknown, [], [])).toMatchObject({ act: 'hold' });
    expect(failedStageVerdict(legacyUnknown, ['--retry-repeat', prestageStage], [])).toEqual({ act: 'resume', mark: prestageStage });
    expect(failedStageVerdict(legacyUnknown, ['--retry-repeat', prestageStage], ['--retry-repeat', prestageStage])).toMatchObject({ act: 'hold' });
    expect(failedStageVerdict({ kind: 'unknown', why: 'no RESULT line (gave-up after 1 runs)' }, ['--retry-repeat', prestageStage], [])).toBeUndefined();
});

// The live-runner jobs of swarm.json when MoreHaggis named mmtha0205 its Arrav partner.
test('the partners of the enabled live-runner jobs, with the runs that name them', async () => {
    const { ironmanPartners } = await import('../src/ironman-accounts');
    const runner = 'scripts/ironman-live-run/live-runner.ts';
    const partners = ironmanPartners({ jobs: [
        { account: 'IrnBru', script: runner, enabled: false, args: ['--alt', 'OldAlt'] },
        { account: 'IronKilt', script: runner, enabled: true, args: ['--account', 'IronKilt', '--alt', 'Mightyrod', '--arrav-alt', 'Kiltlifter', '--plan', 'optimized', '--resume', '--retry-repeat', 'plan-59-regicide'] },
        { account: 'MoreHaggis', script: runner, enabled: true, args: ['--account', 'MoreHaggis', '--alt', 'Mightyrod', '--arrav-alt', 'mmtha0205', '--plan', 'optimized', '--resume', '--ready-only'] },
        { account: 'HaggisIron', script: runner, enabled: true, args: ['--account', 'HaggisIron', '--alt', 'Mightyrod', '--arrav-alt', 'Billionaire', '--plan', 'optimized', '--resume'] },
        { account: 'Trader', script: 'scripts/aio-logistics.ts', enabled: true, args: ['--alt', 'NotAPartner'] },
        { account: 'Odd', script: runner, enabled: true, args: ['--alt', 'HaggisIron', '--arrav-alt'] },
    ] });
    expect(Object.fromEntries(partners)).toEqual({
        mightyrod: ['IronKilt', 'MoreHaggis', 'HaggisIron'],
        kiltlifter: ['IronKilt'],
        mmtha0205: ['MoreHaggis'],
        billionaire: ['HaggisIron'],
    });
    expect(ironmanPartners(undefined).size).toBe(0);
    expect(ironmanPartners({ jobs: 'x' }).size).toBe(0);
});

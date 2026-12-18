import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    IRONMAN_LIVE_RUNNER, IRONMAN_RUN_ACCOUNT_ENV, ironmanLoginRefusal, isProtectedIronmanName, PROTECTED_IRONMAN_ACCOUNTS, processEntry,
} from '../src/ironman-accounts';
import { PROTECTED_IRONMAN_ACCOUNTS as GROUND_GATE_ACCOUNTS } from '../src/ironman-ground-gate';
import { connectInProcess } from '../src/inprocess';

const ROOT = join(import.meta.dir, '..', '..', '..');
const RUNNER_WIN = 'F:\\dev-on-f\\rs-sdk-bot\\scripts\\ironman-live-run\\live-runner.ts';

describe('Iron Man login gate', () => {
    test('the ground gate and the login gate read one set of names', () => {
        expect(GROUND_GATE_ACCOUNTS).toBe(PROTECTED_IRONMAN_ACCOUNTS);
        for (const name of ['MoreHaggis', ' haggisiron ', 'IRONKILT']) expect(isProtectedIronmanName(name)).toBe(true);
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
            expect(ironmanLoginRefusal('MoreHaggis', { entry, env: {} })).toContain(`logs in only through ${IRONMAN_LIVE_RUNNER}`);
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

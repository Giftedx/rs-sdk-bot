// Part 1 of 2 of the fleet claim cases (fleet-trade-claim.cases.ts); fleet-trade-claim-2.test.ts runs part 2.
import { expect, test } from 'bun:test';
import { claimWorkerEnv, runClaimCases } from './fleet-trade-claim.cases';

test('only a claim worker with a Git for Windows launcher prefers its installed binary', () => {
    const env = { Path: 'C:\\Tools;C:\\Git\\cmd', HOME: 'C:\\Users\\tester' };
    const launcher = 'C:\\Git\\cmd\\git.exe';
    const installed = (path: string) => path === 'C:\\Git\\mingw64\\bin\\git.exe';
    expect(claimWorkerEnv(env, launcher, installed)).toEqual({ ...env, Path: 'C:\\Git\\mingw64\\bin;' + env.Path });
    expect(env.Path).toBe('C:\\Tools;C:\\Git\\cmd');
    expect(claimWorkerEnv({ PATH: 'old' }, launcher, installed)).toEqual({ PATH: 'C:\\Git\\mingw64\\bin;old' });
    const hosted = 'C:\\Program Files\\Git';
    expect(claimWorkerEnv(env, hosted + '\\bin\\git.exe', path => path === hosted + '\\mingw64\\bin\\git.exe').Path)
        .toBe(hosted + '\\mingw64\\bin;' + env.Path);
    expect(claimWorkerEnv(env, hosted + '\\mingw64\\bin\\git.exe', () => true)).toEqual(env);
    expect(claimWorkerEnv(env, launcher, () => false)).toEqual(env);
    expect(claimWorkerEnv(env, 'C:\\Shims\\git.exe', () => true)).toEqual(env);
    expect(claimWorkerEnv(env, null, installed)).toEqual(env);
});

runClaimCases(0, 2);

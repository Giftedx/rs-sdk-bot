import { expect, test } from 'bun:test';
import { isWorkerReleaseHold } from '../../packages/core/src/worker-release';
import { pinLoadedRelease, runnerFailureResult } from './live-runner';

const R = 'a'.repeat(64), MOVED = 'b'.repeat(64);

test('the runner pins the release it loaded, names ready-rows.json start-only, and gives its children the pin', async () => {
    const calls: string[] = [], env: Record<string, string | undefined> = { BUN_OPTIONS: '--smol' };
    let startOnly: readonly string[] = [];
    const manifest = await pinLoadedRelease(R, {
        create: (release, _base, opts) => { calls.push(`create ${release.slice(0, 1)}`); startOnly = opts?.startOnly ?? []; return 'pins/r.json'; },
        current: async () => { calls.push('current'); return R; },
        install: m => calls.push(`install ${m}`),
        env,
    });
    expect(manifest).toBe('pins/r.json');
    expect(calls).toEqual(['create a', 'current', 'install pins/r.json']);
    expect(startOnly).toEqual(['scripts/ironman-live-run/ready-rows.json']);
    expect(env.RELEASE_PIN).toBe('pins/r.json');
    expect(env.BUN_OPTIONS).toMatch(/^--smol --preload \S+\/packages\/core\/src\/release-pin-load\.ts$/);
});

test('a release that moved while the snapshot was read ends the run before a login, as a release pause', async () => {
    const env: Record<string, string | undefined> = {};
    let installed = false;
    const err = await pinLoadedRelease(R, {
        create: () => 'pins/r.json', current: async () => MOVED, install: () => { installed = true; }, env,
    }).then(() => null, e => e);
    expect(installed).toBe(false);
    expect(env.RELEASE_PIN).toBeUndefined();
    expect(isWorkerReleaseHold(runnerFailureResult(err) ?? '')).toBe(true);
});

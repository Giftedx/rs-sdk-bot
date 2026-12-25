import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PINNED_JSON, pinnedEnv } from '../../packages/core/src/release-pin';
import { PIN_VERSION, blobPath, sha256 } from '../../packages/core/src/release-pin-load';
import { isWorkerReleaseHold, releaseFiles } from '../../packages/core/src/worker-release';
import { pinLoadedRelease, runnerFailureResult } from './live-runner';
import { PLAN_ROW_SCRIPT } from './plan-stages';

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

test('a pinned process plans with the row prices and the order of its own release', async () => {
    const root = resolve(import.meta.dir, '..', '..'), dir = mkdtempSync(join(tmpdir(), 'pinned-plan-'));
    try {
        const boards = JSON.parse(readFileSync(join(root, PINNED_JSON[0]!), 'utf8')) as { activities: { label: string }[] };
        boards.activities[0]!.label = 'pinned label';
        const code: Record<string, string> = {};
        for (const [rel, text] of [[PINNED_JSON[0]!, JSON.stringify(boards)], [PINNED_JSON[1]!, JSON.stringify({ accounts: { PinnedRun: ['pinned-row'] } })]] as const) {
            const blob = blobPath(dir, code[rel] = sha256(text));
            mkdirSync(resolve(blob, '..'), { recursive: true });
            writeFileSync(blob, text);
        }
        const manifest = join(dir, 'pin.json');
        writeFileSync(manifest, JSON.stringify({ version: PIN_VERSION, release: R, root, roots: ['scripts', 'packages'], code, data: {}, startOnly: [] }));
        const schedule = join(root, 'packages', 'planner', 'src', 'ironman-schedule.ts').replaceAll('\\', '/');
        const p = Bun.spawn(['bun', '-e', `const m = await import(${JSON.stringify(schedule)}); console.log(JSON.stringify([m.loadIronmanActivities()[0].label, m.loadIronmanAccountOrder('PinnedRun')]));`],
            { cwd: root, env: pinnedEnv(process.env, manifest), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
        await p.exited;
        expect((out + err).trim()).toBe('["pinned label",["pinned-row"]]');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the practice tick table of the tools is no file of the live release', () => {
    // A text that names a whole folder puts each file of that folder in the release, and a pull that changes a data file
    // of the release stops a live row at its next step.
    const files = releaseFiles([PLAN_ROW_SCRIPT, 'scripts/ironman-live-run/live-runner.ts'], resolve(import.meta.dir, '..', '..'));
    expect(files).toContain('scripts/ironman-live-run/run-module.ts');
    expect(files).not.toContain('scripts/ironman-live-run/practice-ticks.json');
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

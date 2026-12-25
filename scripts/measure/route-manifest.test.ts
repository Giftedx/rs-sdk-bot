import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { SAVE_FINGERPRINT_VERSION } from '../../packages/core/src/player-save';
import {
  benchHarnessFiles, isHashableEnvKey, resolveCaseEntries, vendorWorkingTreeDigest,
} from './bench-exec';
import { DEP_CACHE_VERSION, digestFiles } from './dep-cache';
import { guessSliceJobs, segmentWeightMs } from './route-chain';
import { buildRouteManifest, canHydrateSegment, manifestMatches } from './route-manifest';

describe('route-manifest content-addressed verification', () => {
  const mkFiles = (root: string, map: Record<string, string>) => {
    for (const [rel, text] of Object.entries(map)) {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), text);
    }
  };

  test('hits when unrelated files change and misses on any dep, harness, SDK, signature, seed, env, or version mutation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-manifest-'));
    try {
      mkFiles(dir, {
        'bunfig.toml': 'preload = []\n',
        'harness.ts': 'export const h = 1;',
        'rs-sdk.pin': 'abc123\n',
        'seg0.ts': 'export const s0 = 1;',
        'seg1.ts': 'export const s1 = 1;',
        'dep-deep.ts': 'export const d = 1;',
        'data.pack': '1=coins\n',
        'unrelated.md': 'docs v1',
      });
      const digestOf = (rel: string) => digestFiles(dir, [rel])[rel]!;
      const harnessFiles = ['bunfig.toml', 'harness.ts', 'rs-sdk.pin'];
      const manifest = buildRouteManifest({
        route: 'ironman-plan-stages',
        seed: 7,
        args: '',
        sets: [],
        harness: digestFiles(dir, harnessFiles),
        vendorTreeDigest: 'vtree-1',
        env: [['SIM_DET', '1']],
        segments: [
          {
            i: 0, id: 'start', key: 'extra:route:ironman-plan-stages:00-start', signature: 'sig0',
            caseHash: 'ch0', startFingerprint: 'new-account', endFingerprint: 'fp0', ticks: 3, ok: true,
            depSource: 'loaded', deps: digestFiles(dir, ['seg0.ts', 'bunfig.toml']),
          },
          {
            i: 1, id: 'cook', key: 'extra:route:ironman-plan-stages:01-cook', signature: 'sig1',
            caseHash: 'ch1', startFingerprint: 'fp0', endFingerprint: 'fp1', ticks: 360, ok: true,
            depSource: 'loaded', deps: digestFiles(dir, ['seg1.ts', 'dep-deep.ts', 'data.pack', 'bunfig.toml']),
          },
        ],
      });

      const baseTarget = () => ({
        route: 'ironman-plan-stages',
        seed: 7,
        args: '',
        sets: [] as string[],
        env: [['SIM_DET', '1']] as [string, string][],
        segmentSignatures: [
          { key: 'extra:route:ironman-plan-stages:00-start', signature: 'sig0' },
          { key: 'extra:route:ironman-plan-stages:01-cook', signature: 'sig1' },
        ],
        harnessFiles,
        vendorTreeDigest: 'vtree-1',
        digestOf,
      });

      // Unrelated doc/file edit -> MUST HIT.
      expect(manifestMatches(manifest, baseTarget())).toEqual({ ok: true });
      writeFileSync(join(dir, 'unrelated.md'), 'docs v2 changed');
      expect(manifestMatches(manifest, baseTarget())).toEqual({ ok: true });

      // Adversarial MUST-MISS mutations:
      expect(manifestMatches({ ...manifest, depCacheVersion: DEP_CACHE_VERSION - 1 }, baseTarget()).ok).toBe(false);
      expect(manifestMatches({ ...manifest, saveFingerprintVersion: SAVE_FINGERPRINT_VERSION - 1 }, baseTarget()).ok).toBe(false);
      expect(manifestMatches(manifest, { ...baseTarget(), seed: 8 }).ok).toBe(false);
      expect(manifestMatches(manifest, { ...baseTarget(), env: [['SIM_DET', '0']] }).ok).toBe(false);
      expect(manifestMatches(manifest, { ...baseTarget(), vendorTreeDigest: 'vtree-2' }).ok).toBe(false);
      expect(manifestMatches(manifest, { ...baseTarget(), harnessFiles: [...harnessFiles, 'extra.ts'] }).ok).toBe(false);
      expect(manifestMatches(manifest, {
        ...baseTarget(),
        segmentSignatures: [
          { key: 'extra:route:ironman-plan-stages:00-start', signature: 'sig0' },
          { key: 'extra:route:ironman-plan-stages:01-cook', signature: 'sig1-changed' },
        ],
      }).ok).toBe(false);

      // Mutate deep transitive dep -> MUST MISS.
      writeFileSync(join(dir, 'dep-deep.ts'), 'export const d = 2; // changed');
      expect(manifestMatches(manifest, baseTarget()).ok).toBe(false);
      writeFileSync(join(dir, 'dep-deep.ts'), 'export const d = 1;');
      expect(manifestMatches(manifest, baseTarget())).toEqual({ ok: true });

      // Mutate non-JSON data pack -> MUST MISS.
      writeFileSync(join(dir, 'data.pack'), '1=coins_mod\n');
      expect(manifestMatches(manifest, baseTarget()).ok).toBe(false);
      writeFileSync(join(dir, 'data.pack'), '1=coins\n');

      // Another SDK pin -> MUST MISS.
      writeFileSync(join(dir, 'rs-sdk.pin'), 'def456\n');
      expect(manifestMatches(manifest, baseTarget()).ok).toBe(false);
      writeFileSync(join(dir, 'rs-sdk.pin'), 'abc123\n');

      // Per-segment hydration guard:
      expect(canHydrateSegment(manifest, 'extra:route:ironman-plan-stages:01-cook', 'ch1', 'fp0', digestOf)).not.toBeNull();
      expect(canHydrateSegment({ ...manifest, depCacheVersion: 1 }, 'extra:route:ironman-plan-stages:01-cook', 'ch1', 'fp0', digestOf)).toBeNull();
      expect(canHydrateSegment(manifest, 'extra:route:ironman-plan-stages:01-cook', 'ch1-other', 'fp0', digestOf)).toBeNull();
      expect(canHydrateSegment(manifest, 'extra:route:ironman-plan-stages:01-cook', 'ch1', 'fp-other', digestOf)).toBeNull();
      writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./evil.ts"]\n');
      expect(canHydrateSegment(manifest, 'extra:route:ironman-plan-stages:01-cook', 'ch1', 'fp0', digestOf)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('bench-exec soundness hardening', () => {
  test('isHashableEnvKey captures behavioral ambient env vars and ignores ephemeral runner/path vars', () => {
    for (const k of [
      'SIM_NPC_NEAR', 'SIM_DET', 'SIM_ACK_MS', 'SIM_EAGER_READ', 'ROUTE_LEG_CACHE',
      'CAP', 'TICKS', 'NODE_XP_RATE', 'QUEST_SWEEP_STRICT_SOURCES', 'RANDOM_EVENTS',
      'IRONMAN_PUBLIC_PLAN', 'IRONMAN_PLAN_ACCOUNT',
    ]) {
      expect(isHashableEnvKey(k)).toBe(true);
    }
    for (const k of ['SIM_ACK_FILE', 'SIM_PROFILE_DIR', 'ROUTE_ARGS', 'ROUTE_MODE', 'ROUTE_WORKER_IDLE_MS', 'ROUTE_CHAIN_GUESS_JOBS', 'ROUTE_CHAIN_OUT', 'ROUTE_CHAIN_CACHE', 'ROUTE_CHAIN_SPECULATE', 'ROUTE_CHAIN_HYDRATE_FROM', 'GITHUB_RUN_ID', 'PATH']) {
      expect(isHashableEnvKey(k)).toBe(false);
    }
    expect(isHashableEnvKey('CUSTOM_SET_KEY', ['CUSTOM_SET_KEY'])).toBe(true);
  });

  test('segmentWeightMs and guessSliceJobs handle cached baseline weights and runner job concurrency bounds', () => {
    expect(segmentWeightMs({ wallMs: 42_000, ticks: 5000 })).toBe(42_000);
    expect(segmentWeightMs({ wallMs: 1, ticks: 10_000 })).toBe(80_000);
    expect(segmentWeightMs({ wallMs: 0, ticks: 50 })).toBe(2_000);
    expect(segmentWeightMs({ wallMs: 0, ticks: 0 }, 60_000)).toBe(60_000);
    expect(segmentWeightMs(null, 55_000)).toBe(55_000);

    expect(guessSliceJobs({})).toBe(1);
    expect(guessSliceJobs({ ROUTE_CHAIN_GUESS_JOBS: '2' })).toBe(2);
    expect(guessSliceJobs({ ROUTE_CHAIN_GUESS_JOBS: '9' })).toBe(4);
    expect(guessSliceJobs({ ROUTE_CHAIN_GUESS_JOBS: 'abc' })).toBe(1);
    expect(guessSliceJobs({ ROUTE_CHAIN_GUESS_JOBS: '0' })).toBe(1);
  });

  test('benchHarnessFiles includes transitive harness modules and bunfig.toml while excluding cache plumbing and presets', () => {
    const files = benchHarnessFiles();
    for (const req of [
      'packages/practice/src/save-endpoint.ts',
      'packages/practice/src/prove-outcome.ts',
      'packages/practice/src/save-library.ts',
      'packages/core/src/player-save.ts',
      'scripts/measure/bench-stop.ts',
      'bunfig.toml',
    ]) {
      expect(files).toContain(req);
    }
    for (const excl of [
      'scripts/measure/dep-cache.ts',
      'scripts/measure/record-modules.ts',
      'scripts/measure/route-manifest.ts',
      'scripts/measure/aio-bench-cases.ts',
      'packages/practice/src/presets.ts',
      'packages/practice/src/presets-mm.ts',
    ]) {
      expect(files).not.toContain(excl);
    }
  });

  test('resolveCaseEntries expands retry-safe-stop and run-module live stage rows', () => {
    const retrySkiller = resolveCaseEntries({
      script: 'scripts/route/retry-safe-stop.ts',
      scriptArgs: ['scripts/aio-skiller.ts thieving knights -- TARGET_LEVEL=99 TICKS=12000'],
    });
    expect(retrySkiller).toEqual(expect.arrayContaining([
      'scripts/route/retry-safe-stop.ts',
      'scripts/aio-skiller.ts',
    ]));

    const retrySweep = resolveCaseEntries({
      script: 'scripts/route/retry-safe-stop.ts',
      scriptArgs: ['scripts/aio-quester.ts sweep doric'],
    });
    expect(retrySweep).toEqual(expect.arrayContaining([
      'scripts/route/retry-safe-stop.ts',
      'scripts/aio-quester.ts',
      'scripts/generated/quest-doric.ts',
    ]));

    const stageEntries = resolveCaseEntries({
      script: 'scripts/ironman-live-run/run-module.ts',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'restless-ghost'],
    });
    expect(stageEntries).toEqual(expect.arrayContaining([
      'scripts/ironman-live-run/run-module.ts',
      'scripts/ironman-live-run/plan-row-live.ts',
      'scripts/generated/quest-priest.ts',
    ]));

    // Direct aio-quester <quest> rows resolve to the quest script without requiring aio-quester.ts (prevents static fallback).
    for (const [row, questScript] of [
      ['monkey-madness', 'scripts/generated/quest-mm.ts'],
      ['heroes-quest', 'scripts/generated/quest-hero.ts'],
      ['dwarf-cannon', 'scripts/generated/dwarfcannon.ts'],
      ['rune-mysteries', 'scripts/generated/quest-runemysteries.ts'],
    ] as const) {
      const directEntries = resolveCaseEntries({
        script: 'scripts/ironman-live-run/run-module.ts',
        scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', row],
      });
      expect(directEntries).toContain(questScript);
      expect(directEntries).not.toContain('scripts/aio-quester.ts');
    }

    // Sweep rows still execute through aio-quester.ts and therefore retain both entries.
    const sweepRowEntries = resolveCaseEntries({
      script: 'scripts/ironman-live-run/run-module.ts',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'sheep-shearer'],
    });
    expect(sweepRowEntries).toEqual(expect.arrayContaining([
      'scripts/aio-quester.ts',
      'scripts/generated/quest-sheep.ts',
    ]));
  });

  test('record-modules preload captures spawned Worker scripts and preloads without recording builtins', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rec-worker-'));
    try {
      writeFileSync(join(dir, 'my-worker.ts'), 'self.onmessage = () => postMessage(1);');
      writeFileSync(join(dir, 'preload-w.ts'), 'export const p = 1;');
      writeFileSync(join(dir, 'main.ts'), `
        const w = new Worker(new URL('./my-worker.ts', import.meta.url).href, { preload: [new URL('./preload-w.ts', import.meta.url).href] } as any);
        await new Promise<void>(r => { w.onmessage = () => { w.terminate(); r(); }; w.postMessage('go'); });
      `);
      const out = join(dir, 'seg.modules.json');
      const preload = join(import.meta.dir, 'record-modules.ts');
      const p = Bun.spawnSync(['bun', '--preload', preload, 'main.ts'], {
        cwd: dir,
        windowsHide: true,
        env: { ...process.env, BENCH_MODULES_OUT: out, BENCH_MODULES_ROOT: dir },
      });
      expect(p.exitCode).toBe(0);
      const { mergeModuleParts } = require('./dep-cache') as typeof import('./dep-cache');
      const merged = mergeModuleParts(out) ?? [];
      expect(merged).toEqual(expect.arrayContaining(['main.ts', 'my-worker.ts', 'preload-w.ts']));
      expect(merged.some(f => f.startsWith('node:') || f.startsWith('bun:'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('vendorWorkingTreeDigest detects dirty tracked engine edits and untracked content files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vendor-digest-'));
    const git = (args: string[]) => {
      const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    };
    try {
      git(['init', '-q']);
      git(['config', 'user.email', 'test@example.com']);
      git(['config', 'user.name', 'Test']);
      mkdirSync(join(dir, 'server/engine/src'), { recursive: true });
      mkdirSync(join(dir, 'server/content/pack'), { recursive: true });
      writeFileSync(join(dir, 'server/engine/src/World.ts'), 'export const tick = 1;\n');
      writeFileSync(join(dir, 'server/content/pack/obj.pack'), '995=coins\n');
      git(['add', '.']);
      git(['commit', '-q', '-m', 'init']);

      const clean = vendorWorkingTreeDigest(dir);
      expect(clean).toMatch(/^[0-9a-f]{64}$/);

      // Dirty engine edit -> MUST MISS.
      writeFileSync(join(dir, 'server/engine/src/World.ts'), 'export const tick = 2;\n');
      const dirtyEngine = vendorWorkingTreeDigest(dir);
      expect(dirtyEngine).not.toBe(clean);
      // A full developer clone and a shallow runner can choose different short blob IDs.
      git(['config', 'core.abbrev', '12']);
      expect(vendorWorkingTreeDigest(dir)).toBe(dirtyEngine);
      git(['config', 'core.abbrev', '7']);
      expect(vendorWorkingTreeDigest(dir)).toBe(dirtyEngine);

      // Revert engine edit -> matches clean.
      writeFileSync(join(dir, 'server/engine/src/World.ts'), 'export const tick = 1;\n');
      expect(vendorWorkingTreeDigest(dir)).toBe(clean);

      // Untracked content script -> MUST MISS.
      writeFileSync(join(dir, 'server/content/pack/new.pack'), '1=extra\n');
      expect(vendorWorkingTreeDigest(dir)).not.toBe(clean);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findVariant, newestVariant, storeVariant } from '../scripts/measure/dep-cache';
import { benchCases, BENCH_JOB_FILES } from '../scripts/measure/aio-bench-cases';
import { computeCaseHashWith, isHashableEnvKey } from '../scripts/measure/bench-exec';
import { PRESETS } from '../packages/practice/src/presets';
import { ROUTES, segmentKey } from '../scripts/measure/route-cases';
import { cacheKey, speculationPlan } from '../scripts/measure/route-chain';
import { buildRouteManifest, ROUTE_MANIFEST_FILE, segmentSignature } from '../scripts/measure/route-manifest';
import {
  analyzeRouteCache, buildGuessMatrix, chooseGuessSlices, chooseParallelCheckpointSlices, cleanGuessHints,
  downloadMasterHydrationArtifact, forwardRouteArgs, hasCachedVariants, MIN_GUESS_WALL_MS, needsMasterHydration,
  parseRouteArgs, parseSeeds, planSlicesForMode,
} from './route-chain-plan';

test('chooseGuessSlices skips guess runners on 0/1 misses or --no-speculate/--no-cache and scales dynamically to runner cap', () => {
  expect(chooseGuessSlices({ missedCount: 0, seedCount: 3, noSpeculate: false, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 1, seedCount: 3, noSpeculate: false, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 20, seedCount: 1, noSpeculate: true, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 20, seedCount: 1, noSpeculate: false, noCache: true })).toBe(0);

  // Single seed fans out up to 20 parallel runners for 20-28 missed segments; exact missed count for small misses.
  expect(chooseGuessSlices({ missedCount: 2, seedCount: 1, noSpeculate: false, noCache: false })).toBe(2);
  expect(chooseGuessSlices({ missedCount: 12, seedCount: 1, noSpeculate: false, noCache: false })).toBe(12);
  expect(chooseGuessSlices({ missedCount: 28, seedCount: 1, noSpeculate: false, noCache: false })).toBe(20);

  // Three seeds stay inside one 20-runner concurrent wave (6 x 3 = 18 runners, leaving headroom for PR checks).
  expect(chooseGuessSlices({ missedCount: 20, seedCount: 3, noSpeculate: false, noCache: false })).toBe(6);
  expect(chooseGuessSlices({ missedCount: 3, seedCount: 3, noSpeculate: false, noCache: false })).toBe(3);
  expect(buildGuessMatrix([7, 8, 9], 6)).toHaveLength(18);
  expect(buildGuessMatrix([7, 8, 9], 0)).toEqual([]);
});

test('parseSeeds and parseRouteArgs enforce strict allowlists', () => {
  expect(parseSeeds('7,8,9,7')).toEqual([7, 8, 9]);
  expect(parseSeeds('')).toEqual([7]);
  expect(() => parseSeeds('7,abc')).toThrow();

  expect(parseRouteArgs('--from cook --to hetty --set FOO=1 --verify --trace --no-speculate')).toEqual({
    from: 'cook',
    to: 'hetty',
    sets: ['FOO=1'],
    verify: true,
    trace: true,
    noCache: false,
    noSpeculate: true,
    forceSpeculate: false,
  });
  expect(() => parseRouteArgs('--bad-flag')).toThrow(/argument not allowed/);
  expect(() => parseRouteArgs('--from BAD_ID')).toThrow(/invalid --from/);
  expect(() => parseRouteArgs('--set bad=1')).toThrow(/invalid --set/);
});

test('hasCachedVariants distinguishes empty and populated segment cache directories', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-'));
  try {
    expect(hasCachedVariants(join(dir, 'missing'))).toBe(false);
    mkdirSync(join(dir, 'empty'));
    expect(hasCachedVariants(join(dir, 'empty'))).toBe(false);
    writeFileSync(join(dir, 'empty', 'entry'), 'x');
    expect(hasCachedVariants(join(dir, 'empty'))).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ci.yml wires route-chain-plan -> conditional dynamic route-chain-guess -> lean route-chain join', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  expect(yml).toContain('\n  route-chain-plan:\n');
  expect(yml).toContain("needs.route-chain-plan.outputs.has_slices == 'true'");
  expect(yml).toContain('include: ${{ fromJSON(needs.route-chain-plan.outputs.matrix) }}');
  expect(yml).toContain('needs: [route-chain-plan, route-chain-guess]');
  expect(yml).toContain("if: steps.cache-check.outputs.need_engine == 'true'");
  expect(yml).toContain('ROUTE_CHAIN_HYDRATE_FROM: ${{ steps.hydrate.outputs.hydrate_dir }}');
  expect(yml).toContain('route_mode:');
  const probe = yml.split('\n  route-probe:')[1]!.split('\n  route-chain-plan:')[0]!;
  expect(probe).toContain('IRONMAN_PLAN_ACCOUNT: ${{ inputs.plan_account }}');
  expect(probe).toContain('parseHostedProbe(process.env.ROUTE_ARGS)');
  expect(probe.indexOf('parseHostedProbe(')).toBeLessThan(probe.indexOf('actions/runs/$run/artifacts'));
  expect(probe).toContain('run-id: ${{ steps.source.outputs.run }}');
  expect(probe).toContain('inputs="probe-inputs-ironman-plan-stages-s$SEED-$sha"');
  expect(probe).toContain('actions/runs/$run/artifacts?name=$inputs');
  expect(probe).toContain('select(.expired == false)');
  expect(probe).toContain("steps.source.outputs.compact || format('route-chain-ironman-plan-stages-s{0}-{1}', matrix.seed, steps.source.outputs.sha)");
  const chain = yml.split('\n  route-chain:')[1]!.split('\n  measure:')[0]!;
  expect(chain).toContain('.practice/route-chain/${{ inputs.route_chain }}/**');
  const inputs = chain.split('Retain Ironman probe inputs')[1]!;
  expect(inputs).toContain('probe-inputs-ironman-plan-stages-s${{ matrix.seed }}-${{ github.sha }}');
  for (const path of ['report.json', '*.log', '**/*.sav*'])
    expect(inputs).toContain('.practice/route-chain/ironman-plan-stages/seed-*/' + path);
  expect(inputs).not.toContain('/*.gz');
  expect(probe).toContain('route-chain.ts ironman-plan-stages --probe "$STAGE"');
  expect(probe).toContain('path: .practice/route-chain/probes/');
  expect(yml.match(/!contains\(inputs.route_args, '--probe'\)/g)).toHaveLength(2);
  expect(yml).toContain("needs.route-chain-plan.result == 'skipped' && startsWith(inputs.route_args, '--no-cache ')");
  expect(yml).toContain('parallel-checkpoints');
  expect(yml).toContain("inputs.route_mode != 'parallel-checkpoints'");
});

test('analyzeRouteCache detects empty cache, valid 100%-hit cache, stale multi-miss speculation, and --verify/--no-cache/--from fail-closed', async () => {
  const route = ROUTES['ironman-plan-stages']!;
  const seg0 = route.segments[0]!, seg1 = route.segments[1]!;
  const twoSegs = [seg0, seg1];
  const toArg = `--to ${seg1.id}`;
  const caseHashOf = (key: string) => `hash:${key}`;
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-walk-'));
  const cacheDir = join(dir, 'loaded');
  mkdirSync(cacheDir, { recursive: true });
  try {
    // 1. --no-cache always requires engine and skips guess slices.
    const nc = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(`--no-cache ${toArg}`), cacheDir, caseHashOf });
    expect(nc).toMatchObject({ expected: 2, valid: 0, speculated: 0, allCached: false, needEngine: true });

    // 2. Empty cache has 1 speculatable root miss -> chooseGuessSlices returns 0 (no idle guess runners).
    const empty = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(toArg), cacheDir, caseHashOf });
    expect(empty).toMatchObject({ expected: 2, valid: 0, speculated: 1, allCached: false, needEngine: true });
    expect(chooseGuessSlices({ missedCount: empty.speculated, seedCount: 1, noSpeculate: false, noCache: false })).toBe(0);

    // 3. Populate valid cached variants for the first 2 segments -> 100% hit (allCached=true, needEngine=false).
    for (let i = 0; i < twoSegs.length; i++) {
      const key = cacheKey(caseHashOf(segmentKey(route, i)), 'new-account', []);
      storeVariant(join(cacheDir, key), {}, 'loaded', vdir => {
        writeFileSync(join(vdir, 'end.sav'), '');
        writeFileSync(join(vdir, 'row.json'), JSON.stringify({ i, id: twoSegs[i]!.id, ok: true, wallMs: 5000 }));
      });
    }

    const warm = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(toArg), cacheDir, caseHashOf });
    expect(warm).toMatchObject({ expected: 2, valid: 2, speculated: 0, allCached: true, needEngine: false });

    // 4. --verify forces needEngine=true even when 100% cached.
    const ver = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(`--verify ${toArg}`), cacheDir, caseHashOf });
    expect(ver).toMatchObject({ expected: 2, valid: 2, speculated: 0, allCached: false, needEngine: true });

    // 4b. --from reruns its segments even when they are cached, so it needs the engine too.
    const fromWarm = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(`--from ${seg1.id} ${toArg}`), cacheDir, caseHashOf });
    expect(fromWarm).toMatchObject({ allCached: false, needEngine: true });

    // 5. Stale deps on both segments -> speculated = 2 -> chooseGuessSlices fans out to 2 runners.
    const staleDir = join(dir, 'stale');
    mkdirSync(staleDir, { recursive: true });
    for (let i = 0; i < twoSegs.length; i++) {
      const key = cacheKey(caseHashOf(segmentKey(route, i)), 'new-account', []);
      storeVariant(join(staleDir, key), { 'nonexistent-stale-dep.ts': 'deadbeef' }, 'loaded', vdir => {
        writeFileSync(join(vdir, 'end.sav'), '');
        writeFileSync(join(vdir, 'row.json'), JSON.stringify({ i, id: twoSegs[i]!.id, ok: true, wallMs: 5000 }));
      });
    }
    const stalePlan = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(toArg), cacheDir: staleDir, caseHashOf });
    expect(stalePlan).toMatchObject({ expected: 2, valid: 0, speculated: 2, allCached: false, needEngine: true });
    expect(chooseGuessSlices({ missedCount: stalePlan.speculated, seedCount: 1, noSpeculate: false, noCache: false })).toBe(2);

    // 6. --from with stale predecessor stays fail-closed (needEngine=true).
    const fromStale = await analyzeRouteCache({
      routeName: 'ironman-plan-stages',
      seed: 7,
      args: parseRouteArgs(`--from ${seg1.id} ${toArg}`),
      cacheDir: staleDir,
      caseHashOf,
    });
    expect(fromStale.needEngine).toBe(true);
    expect(fromStale.allCached).toBe(false);

    // 7. Adversarial: rotating caseHash (simulating an engine patch edit) seeds stale guess hints from prior passing
    // saves so all missed segments fan out across parallel runners, while findVariant ALWAYS rejects hint variants.
    const rotDir = join(dir, 'rotated');
    mkdirSync(rotDir, { recursive: true });
    for (let i = 0; i < twoSegs.length; i++) {
      const segKey = segmentKey(route, i);
      const oldEntry = cacheKey(`old-engine-hash:${segKey}`, 'new-account', []);
      storeVariant(join(rotDir, oldEntry), {}, 'loaded', vdir => {
        writeFileSync(join(vdir, 'end.sav'), '');
        writeFileSync(join(vdir, 'row.json'), JSON.stringify({
          i, id: twoSegs[i]!.id, key: segKey, ok: true, startFingerprint: 'new-account', wallMs: 12_000,
        }));
      });
    }
    const newHash = (key: string) => `new-engine-hash:${key}`;
    const withoutSeed = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(toArg), cacheDir: rotDir, caseHashOf: newHash, seedGuesses: false });
    expect(withoutSeed).toMatchObject({ valid: 0, speculated: 1, seededGuesses: 0, allCached: false, needEngine: true });

    const withSeed = await analyzeRouteCache({ routeName: 'ironman-plan-stages', seed: 7, args: parseRouteArgs(toArg), cacheDir: rotDir, caseHashOf: newHash, seedGuesses: true });
    expect(withSeed).toMatchObject({ valid: 0, speculated: 2, seededGuesses: 2, allCached: false, needEngine: true });
    expect(chooseGuessSlices({ missedCount: withSeed.speculated, seedCount: 1, noSpeculate: false, noCache: false })).toBe(2);
    // Soundness check: findVariant MUST reject every seeded hint entry (never a false cache hit!).
    for (let i = 0; i < twoSegs.length; i++) {
      const segKey = segmentKey(route, i);
      const newEntry = join(rotDir, cacheKey(newHash(segKey), 'new-account', []));
      expect(findVariant(resolve(import.meta.dir, '..'), newEntry, ['row.json', 'end.sav'])).toBeUndefined();
    }
    expect(cleanGuessHints(rotDir)).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('downloadMasterHydrationArtifact and analyzeRouteCache hydrate partial/stale branch caches from master artifact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-hydrate-'));
  const cacheDir = join(dir, 'loaded');
  const outDir = join(dir, 'out');
  const repoRoot = join(dir, 'repo');
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(repoRoot, { recursive: true });
  try {
    const route = ROUTES['ironman-plan-stages']!;
    const seg0 = route.segments[0]!, seg1 = route.segments[1]!;
    const k0 = segmentKey(route, 0), k1 = segmentKey(route, 1);
    const caseHashOf = (k: string) => `hash:${k}`;
    writeFileSync(join(repoRoot, 'dep0.ts'), 'export const v = 1;');
    writeFileSync(join(repoRoot, 'dep1.ts'), 'export const v = 1;');

    // Simulate a restored partial GitHub Actions cache: seg0 is valid, seg1 is missing (or stale).
    storeVariant(join(cacheDir, cacheKey(caseHashOf(k0), 'new-account', [])), { 'dep0.ts': 'not-checked' }, 'loaded', vdir => {
      writeFileSync(join(vdir, 'end.sav'), '');
      writeFileSync(join(vdir, 'row.json'), JSON.stringify({ i: 0, id: seg0.id, key: k0, ok: true, startFingerprint: 'new-account', wallMs: 1000 }));
    });
    expect(hasCachedVariants(cacheDir)).toBe(true);

    // downloadMasterHydrationArtifact must NOT bail out just because hasCachedVariants(cacheDir) is true.
    let downloadedRunId: string | undefined;
    const dlDir = downloadMasterHydrationArtifact({
      route: route.name,
      seed: 7,
      outDir,
      repo: 'Giftedx/rs-sdk-bot',
      cacheDir,
      gh: args => {
        if (args[0] === 'api' && args[1]?.includes('/actions/workflows/ci.yml/runs')) {
          return { status: 0, stdout: JSON.stringify({ workflow_runs: [{ id: 9001, display_title: `CI route=${route.name} seed=7` }] }) };
        }
        if (args[0] === 'api' && args[1] === 'repos/Giftedx/rs-sdk-bot/actions/runs/9001/artifacts?per_page=100') {
          return { status: 0, stdout: JSON.stringify({ artifacts: [{ name: `route-chain-${route.name}-s7-${'a'.repeat(40)}`, expired: false }] }) };
        }
        if (args[0] === 'run' && args[1] === 'download') {
          downloadedRunId = args[2];
          const destIdx = args.indexOf('--dir');
          const dest = destIdx >= 0 ? args[destIdx + 1]! : outDir;
          const seedDir = join(dest, 'seed-7');
          mkdirSync(seedDir, { recursive: true });
          const { digestFiles } = require('../scripts/measure/dep-cache') as typeof import('../scripts/measure/dep-cache');
          const manifest = buildRouteManifest({
            route: route.name,
            seed: 7,
            harness: {},
            sdkAndPatches: {},
            vendorTreeDigest: 'v1',
            segments: [
              {
                i: 0, id: seg0.id, key: k0, signature: segmentSignature(seg0),
                caseHash: caseHashOf(k0), startFingerprint: 'new-account', endFingerprint: 'new-account',
                ticks: 10, ok: true, depSource: 'loaded', deps: digestFiles(repoRoot, ['dep0.ts']),
              },
              {
                i: 1, id: seg1.id, key: k1, signature: segmentSignature(seg1),
                caseHash: caseHashOf(k1), startFingerprint: 'new-account', endFingerprint: 'new-account',
                ticks: 20, ok: true, depSource: 'loaded', deps: digestFiles(repoRoot, ['dep1.ts']),
              },
            ],
          });
          writeFileSync(join(seedDir, ROUTE_MANIFEST_FILE), JSON.stringify(manifest));
          writeFileSync(join(seedDir, `00-${seg0.id}.sav`), '');
          writeFileSync(join(seedDir, `01-${seg1.id}.sav`), '');
          return { status: 0, stdout: '' };
        }
        return { status: 1, stdout: '' };
      },
    });
    expect(downloadedRunId).toBe('9001');
    expect(dlDir).toBe(join(outDir, 'seed-7'));

    // Replace cacheDir with a real valid seg0 + stale seg1, and verify analyzeRouteCache hydrates seg1 from dlDir.
    rmSync(cacheDir, { recursive: true, force: true });
    const { digestFiles } = await import('../scripts/measure/dep-cache');
    storeVariant(join(cacheDir, cacheKey(caseHashOf(k0), 'new-account', [])), digestFiles(repoRoot, ['dep0.ts']), 'loaded', vdir => {
      writeFileSync(join(vdir, 'end.sav'), '');
      writeFileSync(join(vdir, 'row.json'), JSON.stringify({ i: 0, id: seg0.id, key: k0, ok: true, startFingerprint: 'new-account', wallMs: 1000 }));
    });
    storeVariant(join(cacheDir, cacheKey(caseHashOf(k1), 'new-account', [])), { 'dep1.ts': 'stale-digest' }, 'loaded', vdir => {
      writeFileSync(join(vdir, 'end.sav'), '');
      writeFileSync(join(vdir, 'row.json'), JSON.stringify({ i: 1, id: seg1.id, key: k1, ok: true, startFingerprint: 'new-account', wallMs: 2000 }));
    });

    const partialPlan = await analyzeRouteCache({
      routeName: route.name,
      seed: 7,
      args: parseRouteArgs(`--to ${seg1.id}`),
      cacheDir,
      repoRoot,
      caseHashOf,
    });
    expect(partialPlan).toMatchObject({ expected: 2, valid: 1, prefixesValid: true, allCached: false });
    expect(needsMasterHydration(partialPlan, parseRouteArgs(`--to ${seg1.id}`))).toBe(true);

    const hydratedPlan = await analyzeRouteCache({
      routeName: route.name,
      seed: 7,
      args: parseRouteArgs(`--to ${seg1.id}`),
      cacheDir,
      hydrateDir: dlDir!,
      repoRoot,
      caseHashOf,
    });
    expect(hydratedPlan).toMatchObject({ expected: 2, valid: 2, prefixesValid: true, allCached: true, needEngine: false });
    expect(needsMasterHydration(hydratedPlan, parseRouteArgs(`--to ${seg1.id}`))).toBe(false);
    expect(needsMasterHydration({ prefixesValid: false, valid: 0, expected: 2 }, parseRouteArgs(`--from ${seg1.id}`))).toBe(true);
    expect(needsMasterHydration({ prefixesValid: true, valid: 0, expected: 2 }, parseRouteArgs(`--from ${seg1.id}`))).toBe(false);
    expect(needsMasterHydration({ prefixesValid: true, valid: 0, expected: 2 }, parseRouteArgs('--no-cache'))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planSlicesForMode uses guessableCount/guessableWallMs in chained mode, skipping upstream code misses unless forced or parallel-checkpoints', async () => {
  expect(chooseGuessSlices({
    missedCount: 6,
    seedCount: 1,
    noSpeculate: false,
    noCache: false,
    missedWallMs: MIN_GUESS_WALL_MS - 1,
    minGuessWallMs: MIN_GUESS_WALL_MS,
  })).toBe(0);
  expect(chooseGuessSlices({
    missedCount: 6,
    seedCount: 1,
    noSpeculate: false,
    noCache: false,
    missedWallMs: MIN_GUESS_WALL_MS,
    minGuessWallMs: MIN_GUESS_WALL_MS,
  })).toBe(6);
  expect(chooseParallelCheckpointSlices({ missedCount: 1, seedCount: 1, noCache: false })).toBe(1);
  expect(chooseParallelCheckpointSlices({ missedCount: 25, seedCount: 1, noCache: false })).toBe(20);
  expect(chooseParallelCheckpointSlices({ missedCount: 25, seedCount: 3, noCache: false })).toBe(6);

  const route = ROUTES['ironman-plan-stages']!;
  const seg0 = route.segments[0]!, seg1 = route.segments[1]!, seg2 = route.segments[2]!;
  const toArg = `--to ${seg2.id}`;
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-guess-filter-'));
  const cacheDir = join(dir, 'loaded');
  mkdirSync(cacheDir, { recursive: true });
  try {
    // Seed a 3-segment cached chain with 180s per segment (540s total > 240s threshold).
    for (const [idx, seg] of [seg0, seg1, seg2].entries()) {
      const segKey = segmentKey(route, idx);
      const k = cacheKey(segKey, 'new-account', []);
      storeVariant(join(cacheDir, k), {}, 'loaded', d => {
        writeFileSync(join(d, 'row.json'), JSON.stringify({
          i: idx, id: seg.id, ok: true, key: segKey, caseHash: segKey, startFingerprint: 'new-account', wallMs: 180_000,
        }));
        writeFileSync(join(d, 'end.sav'), '');
      });
    }

    // Upstream code miss at seg0 has guessableCount === 1 (post-miss segments start from stale saves), so chained mode skips guess runners (0).
    const codeMissPlan = await analyzeRouteCache({
      routeName: 'ironman-plan-stages',
      seed: 7,
      args: parseRouteArgs(toArg),
      cacheDir,
      repoRoot: dir,
      seedGuesses: true,
      caseHashOf: key => `new-${key}`,
    });
    expect(codeMissPlan.speculated).toBe(3);
    expect(codeMissPlan.hasUpstreamCodeMiss).toBe(true);
    expect(codeMissPlan.guessableCount).toBe(1);
    expect(codeMissPlan.guessableWallMs).toBe(180_000);
    expect(codeMissPlan.missedWallMs).toBe(540_000);
    expect(planSlicesForMode({
      plan: codeMissPlan,
      seedCount: 1,
      args: parseRouteArgs(toArg),
      parallelCheckpoints: false,
    })).toBe(0);
    // If >= 2 pre-miss guessable segments remain (>= 4 min wall), chained mode fans out across those guessable segments only.
    expect(planSlicesForMode({
      plan: { ...codeMissPlan, guessableCount: 2, guessableWallMs: 360_000 },
      seedCount: 1,
      args: parseRouteArgs(toArg),
      parallelCheckpoints: false,
    })).toBe(2);
    // Small guessable misses (< 4 min) skip guess runners even when total missedWallMs >= 4 min.
    expect(planSlicesForMode({
      plan: { ...codeMissPlan, guessableCount: 2, guessableWallMs: MIN_GUESS_WALL_MS - 1 },
      seedCount: 1,
      args: parseRouteArgs(toArg),
      parallelCheckpoints: false,
    })).toBe(0);

    // Parallel-checkpoints mode still fans out across all 3 missed checkpoints directly.
    expect(planSlicesForMode({
      plan: codeMissPlan,
      seedCount: 1,
      args: parseRouteArgs(toArg),
      parallelCheckpoints: true,
    })).toBe(3);

    // With --set (env change, prevDepsMatch=true), all 3 segments stay guessable in chained mode when >= 4 min.
    const envDir = mkdtempSync(join(tmpdir(), 'rc-plan-env-guess-'));
    const envCache = join(envDir, 'loaded');
    mkdirSync(envCache, { recursive: true });
    try {
      for (const [idx, seg] of [seg0, seg1, seg2].entries()) {
        const segKey = segmentKey(route, idx);
        const k = cacheKey(segKey, 'new-account', []);
        storeVariant(join(envCache, k), {}, 'loaded', d => {
          writeFileSync(join(d, 'row.json'), JSON.stringify({
            i: idx, id: seg.id, ok: true, key: segKey, caseHash: segKey, startFingerprint: 'new-account', wallMs: 180_000,
          }));
          writeFileSync(join(d, 'end.sav'), '');
        });
      }
      const envSetArgs = parseRouteArgs(`--set FOO=1 ${toArg}`);
      const envMissPlan = await analyzeRouteCache({
        routeName: 'ironman-plan-stages',
        seed: 7,
        args: envSetArgs,
        cacheDir: envCache,
        repoRoot: envDir,
        seedGuesses: true,
        caseHashOf: key => `env-${key}`,
      });
      expect(envMissPlan.hasUpstreamCodeMiss).toBe(false);
      expect(envMissPlan.guessableCount).toBe(3);
      expect(envMissPlan.guessableWallMs).toBe(540_000);
      expect(planSlicesForMode({
        plan: envMissPlan,
        seedCount: 1,
        args: envSetArgs,
        parallelCheckpoints: false,
      })).toBe(3);
    } finally {
      rmSync(envDir, { recursive: true, force: true });
    }

    // --force-speculate restores full speculative fan-out across all missed segments even with upstream code-change misses.
    const forcedArgs = parseRouteArgs(`--force-speculate --hydrate-run 48004685467 ${toArg}`);
    expect(forcedArgs.forceSpeculate).toBe(true);
    expect(forcedArgs.hydrateRun).toBe('48004685467');
    expect(forwardRouteArgs(`--from 01-cook --set FOO=1 --force-speculate --hydrate-run 48004685467 --trace`)).toEqual([
      '--from', '01-cook', '--set', 'FOO=1', '--trace',
    ]);
    expect(() => parseRouteArgs('--hydrate-run not-digits')).toThrow(/invalid --hydrate-run/);
    expect(planSlicesForMode({
      plan: codeMissPlan,
      seedCount: 1,
      args: forcedArgs,
      parallelCheckpoints: false,
    })).toBe(3);
    expect(planSlicesForMode({
      plan: codeMissPlan,
      seedCount: 1,
      args: parseRouteArgs(`--force-speculate --no-speculate ${toArg}`),
      parallelCheckpoints: false,
    })).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parallel-checkpoints refuses a plan with no runner slices unless every requested segment is cached', () => {
  const plan = { speculated: 0, guessableCount: 0, missedWallMs: 0, guessableWallMs: 0, valid: 0, expected: 3, prefixesValid: false };
  const plan0 = (args: string, p = plan) => () => planSlicesForMode({ plan: p, seedCount: 1, args: parseRouteArgs(args), parallelCheckpoints: true });
  expect(plan0('--no-cache')).toThrow(/--no-cache/);
  expect(plan0('')).toThrow(/0 of 3 segments/);
  expect(plan0('', { ...plan, valid: 3, prefixesValid: true })()).toBe(0);
  expect(plan0('', { ...plan, speculated: 2, valid: 1 })()).toBe(2);
  expect(planSlicesForMode({ plan, seedCount: 1, args: parseRouteArgs('--no-cache'), parallelCheckpoints: false })).toBe(0);
});

test('route-chain.ts refuses --parallel-checkpoints with --no-cache instead of passing with nothing run', () => {
  const res = Bun.spawnSync(['bun', resolve(import.meta.dir, '../scripts/measure/route-chain.ts'), 'ironman-plan-stages', '--parallel-checkpoints', '--no-cache'], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
  expect(res.exitCode).not.toBe(0);
  expect(res.stderr.toString()).toContain('--no-cache');
});

test('downloadMasterHydrationArtifact supports explicit runId and cross-branch fallback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-hydrate-'));
  try {
    // 1) Explicit runId bypasses workflow run listing and downloads directly from that run.
    const out1 = join(dir, 'explicit');
    const calls1: string[][] = [];
    const res1 = downloadMasterHydrationArtifact({
      route: 'ironman-plan-stages',
      seed: 9,
      outDir: out1,
      runId: '48004685467',
      repo: 'Giftedx/rs-sdk-bot',
      gh: args => {
        calls1.push(args);
        if (args[0] === 'api' && args[1]?.includes('/runs/48004685467/artifacts')) {
          return {
            status: 0,
            stdout: JSON.stringify({
              artifacts: [{ name: `route-chain-ironman-plan-stages-s9-${'a'.repeat(40)}`, expired: false }],
            }),
          };
        }
        if (args[0] === 'run' && args[1] === 'download') {
          mkdirSync(join(out1, 'seed-9'), { recursive: true });
          return { status: 0, stdout: '' };
        }
        return { status: 1, stdout: '' };
      },
    });
    expect(res1).toBe(join(out1, 'seed-9'));
    expect(calls1.some(c => c[1]?.includes('/workflows/ci.yml/runs'))).toBe(false);

    // 2) Cross-branch fallback when master has no passing dispatch runs for the route.
    const out2 = join(dir, 'fallback');
    const res2 = downloadMasterHydrationArtifact({
      route: 'ironman-plan-stages',
      seed: 8,
      outDir: out2,
      branch: 'master',
      repo: 'Giftedx/rs-sdk-bot',
      gh: args => {
        if (args[0] === 'api' && args[1]?.includes('branch=master')) {
          return { status: 0, stdout: JSON.stringify({ workflow_runs: [] }) };
        }
        if (args[0] === 'api' && args[1]?.includes('/workflows/ci.yml/runs?event=workflow_dispatch&status=success')) {
          return {
            status: 0,
            stdout: JSON.stringify({
              workflow_runs: [{ id: 48004685467, display_title: 'CI route=ironman-plan-stages seeds=7,8,9 args=--no-speculate ref=' }],
            }),
          };
        }
        if (args[0] === 'api' && args[1]?.includes('/runs/48004685467/artifacts')) {
          return {
            status: 0,
            stdout: JSON.stringify({
              artifacts: [{ name: `route-chain-ironman-plan-stages-s8-${'b'.repeat(40)}`, expired: false }],
            }),
          };
        }
        if (args[0] === 'run' && args[1] === 'download') {
          mkdirSync(join(out2, 'seed-8'), { recursive: true });
          return { status: 0, stdout: '' };
        }
        return { status: 1, stdout: '' };
      },
    });
    expect(res2).toBe(join(out2, 'seed-8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('analyzeRouteCache seedGuesses writes exact caseHash matching route-chain-guess even with ROUTE_MODE, ROUTE_WORKER_IDLE_MS, and --set', async () => {
  expect(isHashableEnvKey('ROUTE_MODE')).toBe(false);
  expect(isHashableEnvKey('ROUTE_WORKER_IDLE_MS')).toBe(false);
  const route = ROUTES['ironman-plan-stages']!;
  const seg0 = route.segments[0]!, seg1 = route.segments[1]!;
  const case0 = benchCases().find(c => c.key === segmentKey(route, 0))!;
  const case1 = benchCases().find(c => c.key === segmentKey(route, 1))!;
  const dir = mkdtempSync(join(tmpdir(), 'rc-plan-hash-parity-'));
  const prev = {
    BENCH_SEED: process.env.BENCH_SEED,
    BENCH_LOCKSTEP: process.env.BENCH_LOCKSTEP,
    BENCH_ALL: process.env.BENCH_ALL,
    ROUTE_MODE: process.env.ROUTE_MODE,
    ROUTE_WORKER_IDLE_MS: process.env.ROUTE_WORKER_IDLE_MS,
    FOO_BAR: process.env.FOO_BAR,
  };
  try {
    const hydrateDir = join(dir, 'hydrate');
    mkdirSync(hydrateDir, { recursive: true });
    writeFileSync(join(hydrateDir, `00-${seg0.id}.sav`), '');
    writeFileSync(join(hydrateDir, `01-${seg1.id}.sav`), '');
    writeFileSync(join(hydrateDir, 'report.json'), JSON.stringify({
      rows: [
        { i: 0, id: seg0.id, key: segmentKey(route, 0), ok: true, startFingerprint: 'new-account', wallMs: 1, ticks: 10_000, caseHash: 'stale0' },
        { i: 1, id: seg1.id, key: segmentKey(route, 1), ok: true, startFingerprint: 'new-account', wallMs: 6_000, caseHash: 'stale1' },
      ],
    }));

    for (const extraArgs of [`--to ${seg1.id}`, `--set FOO_BAR=1 --to ${seg1.id}`]) {
      const parsed = parseRouteArgs(extraArgs);
      const cacheDir = join(dir, parsed.sets.length ? 'with-set' : 'plain', 'loaded');
      mkdirSync(cacheDir, { recursive: true });
      const plan = await analyzeRouteCache({
        routeName: route.name,
        seed: 7,
        args: parsed,
        cacheDir,
        hydrateDir,
        seedGuesses: true,
      });
      expect(plan.seededGuesses).toBe(2);
      expect(plan.speculated).toBe(2);
      // Cached row (wallMs=1, ticks=10000) receives tick-scaled weight (80_000) + row 1's 6_000 = 86_000.
      expect(plan.missedWallMs).toBe(86_000);

      // Simulate route-chain-guess environment (ROUTE=..., ROUTE_MODE=chained, BENCH_SKIP_PLANNERS=1, etc.)
      const guessEnv: Record<string, string | undefined> = {
        ...process.env,
        BENCH_SEED: '7',
        BENCH_LOCKSTEP: '1',
        BENCH_ALL: '1',
        ROUTE: route.name,
        ROUTE_ARGS: extraArgs,
        ROUTE_MODE: 'chained',
        ROUTE_WORKER_IDLE_MS: '600000',
        ROUTE_CHAIN_HYDRATE_FROM: hydrateDir,
        BENCH_SKIP_PLANNERS: '1',
      };
      for (const kv of parsed.sets) {
        const eq = kv.indexOf('=');
        guessEnv[kv.slice(0, eq)] = kv.slice(eq + 1);
      }
      // Temporarily reflect the same process env + SET_KEYS behavior used by computeCaseHash in route-chain.ts.
      const prevEnvSnapshot = new Map<string, string | undefined>();
      for (const [k, v] of Object.entries(guessEnv)) {
        prevEnvSnapshot.set(k, process.env[k]);
        if (v !== undefined) process.env[k] = v;
      }
      try {
        const ctx = { seed: 7, runs: 1, timeout: 600_000, setKeys: [] as string[], presets: PRESETS, sharedJobFiles: BENCH_JOB_FILES, env: guessEnv };
        const hash0 = computeCaseHashWith(case0, ctx, { closure: false });
        const hash1 = computeCaseHashWith(case1, ctx, { closure: false });
        const step0Stale = newestVariant(join(cacheDir, cacheKey(hash0, 'new-account', parsed.sets)), ['row.json', 'end.sav']);
        const step1Stale = newestVariant(join(cacheDir, cacheKey(hash1, 'new-account', parsed.sets)), ['row.json', 'end.sav']);
        expect(step0Stale).toBeDefined();
        expect(step1Stale).toBeDefined();
        expect(speculationPlan([
          { valid: undefined, stale: step0Stale },
          { valid: undefined, stale: step1Stale },
        ])).toEqual([0, 1]);
      } finally {
        for (const [k, v] of prevEnvSnapshot) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    }
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

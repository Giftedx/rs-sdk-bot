import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findVariant, storeVariant } from '../scripts/measure/dep-cache';
import { ROUTES, segmentKey } from '../scripts/measure/route-cases';
import { cacheKey } from '../scripts/measure/route-chain';
import { analyzeRouteCache, buildGuessMatrix, chooseGuessSlices, cleanGuessHints, hasCachedVariants, parseRouteArgs, parseSeeds } from './route-chain-plan';

test('chooseGuessSlices skips guess runners on 0/1 misses or --no-speculate/--no-cache and scales dynamically to runner cap', () => {
  expect(chooseGuessSlices({ missedCount: 0, seedCount: 3, noSpeculate: false, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 1, seedCount: 3, noSpeculate: false, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 20, seedCount: 1, noSpeculate: true, noCache: false })).toBe(0);
  expect(chooseGuessSlices({ missedCount: 20, seedCount: 1, noSpeculate: false, noCache: true })).toBe(0);

  // Single seed fans out up to 16 parallel runners for 20-28 missed segments; exact missed count for small misses.
  expect(chooseGuessSlices({ missedCount: 2, seedCount: 1, noSpeculate: false, noCache: false })).toBe(2);
  expect(chooseGuessSlices({ missedCount: 12, seedCount: 1, noSpeculate: false, noCache: false })).toBe(12);
  expect(chooseGuessSlices({ missedCount: 28, seedCount: 1, noSpeculate: false, noCache: false })).toBe(16);

  // Three seeds stay inside one 18-runner concurrent wave (6 x 3 = 18).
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

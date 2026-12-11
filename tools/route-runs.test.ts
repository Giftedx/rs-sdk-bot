import { expect, test } from 'bun:test';
import type { PracticeSave } from '../packages/core/src/player-save';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  diffSaves, downloadArtifactAtomic, fetchRunAsync, fetchRunsParallel, formatDiff, outcomeChanged,
  parseArtifactName, readCachedRun, readSeedDir, runFetchKey,
} from './route-runs';

test('a seed directory gives one segment for each name, and the bench output of a segment is no segment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-runs-seed-'));
  try {
    for (const f of ['00-start.sav', '00-start.log', '00-start.bench.log', '01-ghost.log', '01-ghost.bench.log']) writeFileSync(join(dir, f), '');
    expect(readSeedDir(dir, 'r', 7, 'a'.repeat(40)).segments.map(s => [s.name, !!s.save, !!s.log])).toEqual([['00-start', true, true], ['01-ghost', false, true]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('route-chain artifact names give route, seed and commit', () => {
  expect(parseArtifactName(`route-chain-ironman-plan-stages-s9-${'a'.repeat(40)}`)).toEqual({ route: 'ironman-plan-stages', seed: 9, sha: 'a'.repeat(40) });
  expect(parseArtifactName('bench-report-123')).toBeNull();
});

const save = (over: Partial<PracticeSave> = {}): PracticeSave => ({
  version: 10,
  position: { x: 3092, z: 3243, level: 0 },
  skills: Array.from({ length: 21 }, (_, index) => ({ index, rawExperience: index === 3 ? 11540 : 0, xp: 0, level: index === 3 ? 10 : 1 })),
  vars: { 29: 2, 134: 300 },
  inventories: { 93: [{ slot: 0, id: 1957, count: 1 }], 95: [{ slot: 0, id: 995, count: 25 }] },
  ...over,
});

test('the same outcome in other slots, at another clock or with different cosmetic music/UI varps, is no change', () => {
  const d = diffSaves(save(), save({
    vars: { 29: 2, 134: 410, 20: 1671376407, 25: 1342179886, 166: 3 },
    inventories: { 93: [{ slot: 5, id: 1957, count: 1 }], 95: [{ slot: 0, id: 995, count: 25 }] },
  }));
  expect(outcomeChanged(d)).toBe(false);
  expect(formatDiff(d)).toEqual([]);
});

test('skill XP, item counts and quest vars are outcome changes; position alone is not', () => {
  const skills = save().skills.map(s => (s.index === 6 ? { ...s, rawExperience: 1375 } : s));
  const d = diffSaves(save(), save({ skills, vars: { 29: 1, 134: 300 }, inventories: { 93: [], 95: [{ slot: 0, id: 995, count: 21 }] } }));
  expect(d.skills).toEqual([{ skill: 'Magic', base: 0, head: 1375 }]);
  expect(d.items).toEqual([{ container: 'bank', id: 995, base: 25, head: 21 }, { container: 'pack', id: 1957, base: 1, head: 0 }]);
  expect(d.vars).toEqual([{ id: 29, base: 2, head: 1 }]);
  expect(outcomeChanged(d)).toBe(true);
  const moved = diffSaves(save(), save({ position: { x: 2968, z: 3206, level: 0 } }));
  expect([outcomeChanged(moved), moved.position]).toEqual([false, { base: '3092,3243,0', head: '2968,3206,0' }]);
});

test('current-level-only skill diffs and recoveryItems diffs are reported as outcome changes', () => {
  const drained = save().skills.map(s => (s.index === 5 ? { ...s, rawExperience: 281250, level: 42 } : s));
  const basePrayer = save().skills.map(s => (s.index === 5 ? { ...s, rawExperience: 281250, level: 41 } : s));
  const d = diffSaves(save({ skills: basePrayer }), save({ skills: drained, recoveryItems: [{ id: 995, count: 50 }] }));
  expect(outcomeChanged(d)).toBe(true);
  expect(d.skills).toEqual([{ skill: 'Prayer', base: 281250, head: 281250, baseLevel: 41, headLevel: 42 }]);
  expect(d.items).toEqual([{ container: 'recovery', id: 995, base: 0, head: 50 }]);
  const lines = formatDiff(d);
  expect(lines.some(l => l === 'skill Prayer level 41 -> 42')).toBe(true);
  expect(lines.some(l => l.startsWith('item recovery 995') && l.endsWith(': 0 -> 50'))).toBe(true);
});

test('downloadArtifactAtomic leaves no poisoned destination directory on failure and publishes atomically on success', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-runs-atomic-'));
  try {
    const dest = join(dir, 'route-chain-strict-s7-' + 'a'.repeat(40));
    expect(() => downloadArtifactAtomic(dest, staging => {
      writeFileSync(join(staging, 'partial.tmp'), 'half');
      throw new Error('network reset');
    })).toThrow('network reset');
    expect(existsSync(dest)).toBe(false);

    downloadArtifactAtomic(dest, staging => {
      writeFileSync(join(staging, 'report.json'), '{"ok":true}');
    });
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(join(dest, 'report.json'), 'utf8')).toBe('{"ok":true}');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fetchRunAsync downloads seeds in parallel, indexes immutable artifacts.json, and serves warm reads with 0 gh calls', async () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'route-runs-async-'));
  try {
    const sha = 'b'.repeat(40);
    const arts = [7, 8, 9].map(s => ({ name: `route-chain-strict-s${s}-${sha}`, expired: false }));
    let inFlight = 0, maxInFlight = 0, ghCalls = 0;
    const runGh = async (args: string[]): Promise<string> => {
      ghCalls++;
      if (args[0] === 'api') return JSON.stringify(args[1]!.includes('/artifacts') ? { artifacts: arts } : { status: 'completed' });
      if (args[0] === 'run' && args[1] === 'download') {
        const name = args[args.indexOf('--name') + 1]!;
        const dir = args[args.indexOf('--dir') + 1]!;
        const seed = parseArtifactName(name)!.seed;
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Bun.sleep(25);
        inFlight--;
        const seedDir = join(dir, `seed-${seed}`);
        mkdirSync(seedDir, { recursive: true });
        writeFileSync(join(seedDir, 'report.json'), JSON.stringify({ ok: true, ticks: 100 + seed, rows: [{ i: 0, id: 'start' }] }));
        writeFileSync(join(seedDir, '00-start.log'), 'RESULT ok\n');
        return '';
      }
      throw new Error(`unexpected gh args: ${args.join(' ')}`);
    };

    const first = await fetchRunAsync('99001', { route: 'strict', runsDir, slug: 'o/r', runGh, concurrency: 3 });
    expect(first.map(s => s.seed)).toEqual([7, 8, 9]);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(ghCalls).toBe(5); // 1 api list + 3 parallel downloads + 1 run status

    // Warm read uses artifacts.json on disk with 0 gh calls.
    const callsBefore = ghCalls;
    const cached = readCachedRun('99001', { route: 'strict', runsDir });
    expect(cached?.map(s => s.ticks)).toEqual([107, 108, 109]);
    const second = await fetchRunAsync('99001', { route: 'strict', runsDir, slug: 'o/r', runGh });
    expect(second.map(s => s.ticks)).toEqual([107, 108, 109]);
    expect(ghCalls).toBe(callsBefore);

    // Deleting a seed's report.json invalidates readCachedRun cleanly (fail-closed).
    rmSync(join(runsDir, '99001', arts[1]!.name, 'seed-8', 'report.json'));
    expect(readCachedRun('99001', { route: 'strict', runsDir })).toBeNull();

    // fetchRunsParallel deduplicates identical (run, route) requests.
    const parallelMap = await fetchRunsParallel(
      [{ run: '99002', route: 'strict' }, { run: '99002', route: 'strict' }],
      { runsDir, slug: 'o/r', runGh },
    );
    expect(parallelMap.get(runFetchKey('99002', 'strict'))?.length).toBe(3);
  } finally { rmSync(runsDir, { recursive: true, force: true }); }
});

test('fetchRunAsync keeps no artifacts.json for an unfinished run, so later fetches see seeds that upload afterwards', async () => {
  const runsDir = mkdtempSync(join(tmpdir(), 'route-runs-unfinished-'));
  try {
    const sha = 'd'.repeat(40);
    let seeds = [7], status = 'in_progress';
    const runGh = async (args: string[]): Promise<string> => {
      if (args[0] === 'api') {
        return JSON.stringify(args[1]!.includes('/artifacts')
          ? { artifacts: seeds.map(s => ({ name: `route-chain-strict-s${s}-${sha}`, expired: false })) }
          : { status });
      }
      const name = args[args.indexOf('--name') + 1]!;
      const seedDir = join(args[args.indexOf('--dir') + 1]!, `seed-${parseArtifactName(name)!.seed}`);
      mkdirSync(seedDir, { recursive: true });
      writeFileSync(join(seedDir, 'report.json'), JSON.stringify({ ok: true, ticks: 1, rows: [] }));
      return '';
    };
    expect((await fetchRunAsync('99003', { route: 'strict', runsDir, slug: 'o/r', runGh })).map(s => s.seed)).toEqual([7]);
    expect(readCachedRun('99003', { route: 'strict', runsDir })).toBeNull();
    seeds = [7, 8, 9];
    status = 'completed';
    expect((await fetchRunAsync('99003', { route: 'strict', runsDir, slug: 'o/r', runGh })).map(s => s.seed)).toEqual([7, 8, 9]);
    expect(readCachedRun('99003', { route: 'strict', runsDir })?.map(s => s.seed)).toEqual([7, 8, 9]);
  } finally { rmSync(runsDir, { recursive: true, force: true }); }
});

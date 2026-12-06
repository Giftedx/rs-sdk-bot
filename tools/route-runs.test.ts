import { expect, test } from 'bun:test';
import type { PracticeSave } from '../packages/core/src/player-save';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffSaves, downloadArtifactAtomic, formatDiff, outcomeChanged, parseArtifactName, readSeedDir } from './route-runs';

test('a seed directory gives one segment for each name, and the bench output of a segment is no segment', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-runs-seed-'));
  try {
    for (const f of ['00-start.sav', '00-start.log', '00-start.bench.log', '01-ghost.log', '01-ghost.bench.log']) writeFileSync(join(dir, f), '');
    expect(readSeedDir(dir, 'r', 7, 'a'.repeat(40)).segments.map(s => [s.name, !!s.save, !!s.log])).toEqual([['00-start', true, true], ['01-ghost', false, true]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('route-chain artifact names give route, seed and commit', () => {
  expect(parseArtifactName(`route-chain-ironman-three-quest-opening-s9-${'a'.repeat(40)}`)).toEqual({ route: 'ironman-three-quest-opening', seed: 9, sha: 'a'.repeat(40) });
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

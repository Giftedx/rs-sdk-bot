import { expect, test } from 'bun:test';
import type { PracticeSave } from '../packages/core/src/player-save';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffSaves, formatDiff, outcomeChanged, parseArtifactName, readSeedDir } from './route-runs';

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

test('the same outcome in other slots, at another clock, is no change', () => {
  const d = diffSaves(save(), save({ vars: { 29: 2, 134: 410 }, inventories: { 93: [{ slot: 5, id: 1957, count: 1 }], 95: [{ slot: 0, id: 995, count: 25 }] } }));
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

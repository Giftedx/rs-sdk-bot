import { expect, test } from 'bun:test';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { checkRimmingtonEntry, checkRimmingtonExit, splitGems, UNCUT_GEMS } from './ironman-rimmington-proof';
import { ROUTES } from './route-cases';

test('a bonus uncut gem is split from the counted pack', () => {
  expect(splitGems({ 1265: 1, 434: 6, 436: 4, 440: 4, 1623: 1 })).toEqual({ pack: { 1265: 1, 434: 6, 436: 4, 440: 4 }, gems: { 1623: 1 } });
  expect(splitGems({ 1265: 1, 434: 7 })).toEqual({ pack: { 1265: 1, 434: 7 }, gems: {} });
});

test('only the four uncut gems of the mining gem table count as bonus', () => {
  expect([...UNCUT_GEMS].sort()).toEqual([1617, 1619, 1621, 1623]);
  expect(UNCUT_GEMS.has(1607)).toBe(false);
});

function rimmingtonSave(overrides: {
  pos?: { x: number; z: number; level: number };
  pack?: { slot: number; id: number; count: number }[];
  worn?: { slot: number; id: number; count: number }[];
  bank?: { slot: number; id: number; count: number }[];
  miningRawXp?: number;
} = {}): PracticeSave {
  return {
    version: 10,
    position: overrides.pos ?? { x: 2967, z: 3205, level: 0 },
    skills: Array.from({ length: 21 }, (_, index) => ({
      index,
      level: index === 3 ? 10 : 1,
      xp: index === 14 ? (overrides.miningRawXp ?? 0) / 10 : index === 3 ? 1154 : 0,
      rawExperience: index === 14 ? (overrides.miningRawXp ?? 0) : index === 3 ? 11540 : 0,
    })),
    vars: { 29: 2, 63: 1, 67: 3, 101: 4, 107: 5, 179: 22 },
    inventories: {
      93: overrides.pack ?? [],
      94: overrides.worn ?? [],
      95: overrides.bank ?? [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }],
    },
  };
}

test('Rimmington guide mode conserves worn bronze pickaxe and all inherited pack items plus mined ores and bonus gems', () => {
  const inheritedPack = [
    { slot: 0, id: 1735, count: 1 },
    { slot: 1, id: 1759, count: 1 }, { slot: 2, id: 1759, count: 1 },
    { slot: 3, id: 1759, count: 1 }, { slot: 4, id: 1759, count: 1 },
    { slot: 5, id: 995, count: 56 },
    { slot: 6, id: 2309, count: 1 },
    { slot: 7, id: 315, count: 1 },
    { slot: 8, id: 1438, count: 1 },
  ];
  const worn = [{ slot: 2, id: 552, count: 1 }, { slot: 3, id: 1265, count: 1 }];
  const before = rimmingtonSave({ pack: inheritedPack, worn });
  expect(() => checkRimmingtonEntry(before, 'carried', true)).not.toThrow();
  // Non-guide carried mode keeps ironman-strict exact { 1265: 1 } pack check.
  expect(() => checkRimmingtonEntry(before, 'carried', false)).toThrow('inherited pack');

  const minedOres = [
    ...Array.from({ length: 6 }, (_, i) => ({ slot: 9 + i, id: 434, count: 1 })),
    ...Array.from({ length: 4 }, (_, i) => ({ slot: 15 + i, id: 436, count: 1 })),
    ...Array.from({ length: 4 }, (_, i) => ({ slot: 19 + i, id: 440, count: 1 })),
    { slot: 23, id: 1623, count: 1 },
  ];
  const after = rimmingtonSave({ pos: { x: 2977, z: 3239, level: 0 }, pack: [...inheritedPack, ...minedOres], worn, miningRawXp: 60_000 });
  const checked = checkRimmingtonExit(before, after, 'carried', true);
  expect(checked.gems).toEqual({ 1623: 1 });
  expect(checked.pack[1438]).toBe(1);
  expect(checked.pack[1759]).toBe(4);
  expect(checked.pack[995]).toBe(56);

  // Rejects missing worn pickaxe at entry, lost inherited item, or unapproved extra item.
  const noPick = rimmingtonSave({ pack: inheritedPack, worn: [{ slot: 2, id: 552, count: 1 }] });
  expect(() => checkRimmingtonEntry(noPick, 'carried', true)).toThrow('bronze pickaxe');
  const lostTalisman = structuredClone(after);
  lostTalisman.inventories[93] = lostTalisman.inventories[93]!.filter(i => i.id !== 1438);
  expect(() => checkRimmingtonExit(before, lostTalisman, 'carried', true)).toThrow('inherited pack');
  const leaked = structuredClone(after);
  leaked.inventories[93]!.push({ slot: 24, id: 995, count: 1 });
  expect(() => checkRimmingtonExit(before, leaked, 'carried', true)).toThrow('inherited pack');
  const droppedPick = structuredClone(after);
  droppedPick.inventories[94] = [{ slot: 2, id: 552, count: 1 }];
  expect(() => checkRimmingtonExit(before, droppedPick, 'carried', true)).toThrow('equipment');
});

test('ironman-guide uses 7-segment Duke fold + worn pickaxe + zero-bank Hetty while all 5 other routes stay untouched', () => {
  const guide = ROUTES['ironman-guide']!;
  expect(guide.segments.map(s => s.id)).toEqual(['start', 'aereck', 'cook', 'sheep', 'ghost', 'hetty', 'rimmington']);
  expect(guide.segments[2]!.args).toContain('COOK_ROUTE_WEAR_PICKAXE=1');
  expect(guide.segments[3]!.args).toEqual(['{save}', '--kit-banked', '--duke-talisman']);
  expect(guide.segments[5]!.args).toContain('HETTY_ROUTE_SKIP_BANK=1');
  expect(guide.segments[6]!.args).toEqual(['{save}', 'carried', '--guide']);

  const strict = ROUTES['ironman-strict']!;
  expect(strict.segments.map(s => s.id)).toEqual(['start', 'cook', 'hetty', 'rimmington', 'doric']);
  expect(strict.segments[2]!.args).not.toContain('HETTY_ROUTE_SKIP_BANK=1');
  expect(strict.segments[3]!.args).toEqual(['{save}', 'carried']);

  const opening = ROUTES['ironman-three-quest-opening']!;
  expect(opening.segments.map(s => s.id)).toEqual(['start', 'aereck', 'cook', 'sheep', 'ghost']);
  expect(opening.segments[2]!.args).not.toContain('COOK_ROUTE_WEAR_PICKAXE=1');
  expect(opening.segments[3]!.args).toEqual(['{save}', '--kit-banked']);

  expect(ROUTES['ironman-duke-start']!.segments.map(s => s.id)).toEqual(['start', 'duke']);
  expect(ROUTES['ironman-sweep1-prefix']!.segments.map(s => s.id)).toEqual(['start', 'cook', 'sheep']);
  expect(ROUTES['ironman-ghost-fresh']!.segments.map(s => s.id)).toEqual(['start', 'ghost']);
});


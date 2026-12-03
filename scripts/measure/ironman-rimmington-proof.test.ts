import { expect, test } from 'bun:test';
import { splitGems, UNCUT_GEMS } from './ironman-rimmington-proof';

test('a bonus uncut gem is split from the counted pack', () => {
  expect(splitGems({ 1265: 1, 434: 6, 436: 4, 440: 4, 1623: 1 })).toEqual({ pack: { 1265: 1, 434: 6, 436: 4, 440: 4 }, gems: { 1623: 1 } });
  expect(splitGems({ 1265: 1, 434: 7 })).toEqual({ pack: { 1265: 1, 434: 7 }, gems: {} });
});

test('only the four uncut gems of the mining gem table count as bonus', () => {
  expect([...UNCUT_GEMS].sort()).toEqual([1617, 1619, 1621, 1623]);
  expect(UNCUT_GEMS.has(1607)).toBe(false);
});

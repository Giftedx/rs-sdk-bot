import { expect, test } from 'bun:test';
import { parsePoint, permutations, tileText } from './plan-cost';

test('points are x,z or x,z,level', () => {
  expect(parsePoint('3092,3243')).toEqual({ x: 3092, z: 3243, level: 0 });
  expect(parsePoint('3209,3213,1')).toEqual({ x: 3209, z: 3213, level: 1 });
  expect(() => parsePoint('3092')).toThrow();
  expect(() => parsePoint('a,b')).toThrow();
  expect(tileText({ x: 3209, z: 3213, level: 1 })).toBe('3209,3213,1');
});

test('every order of the stops is tried once', () => {
  const p = permutations([1, 2, 3]);
  expect(p).toHaveLength(6);
  expect(new Set(p.map(x => x.join())).size).toBe(6);
  expect(permutations([])).toEqual([[]]);
});

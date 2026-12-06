import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseSubmoduleUrl, SPARSE_MEDIA_EXCLUDES, sparsePatterns } from './checkout-sdk';

test('parseSubmoduleUrl extracts vendor/rs-sdk URL from .gitmodules', () => {
  const raw = readFileSync(join(resolve(import.meta.dir, '..'), '.gitmodules'), 'utf8');
  expect(parseSubmoduleUrl(raw)).toBe('https://github.com/MaxBittker/rs-sdk.git');
  expect(parseSubmoduleUrl(raw, 'vendor/other')).toBeNull();
});

test('sparsePatterns keeps everything except pure binary client media folders and never excludes maps/scripts/pack/sdk', () => {
  const rules = sparsePatterns();
  expect(rules[0]).toBe('/*');
  expect(rules).toContain('!/server/content/models/');
  expect(rules).toContain('!/server/content/songs/');
  for (const keep of ['maps', 'scripts', 'pack', 'engine', 'webclient', 'sdk']) {
    expect(SPARSE_MEDIA_EXCLUDES.some(d => d.includes(keep))).toBe(false);
  }
});

import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { needsSdkRuntime, parseSubmoduleUrl, SPARSE_MEDIA_EXCLUDES, sparsePatterns } from './checkout-sdk';

test('only headless shards can omit the SDK CLI packages and new runtime dependencies restore the install', () => {
  const dependencies = { '@inquirer/prompts': '9', '@modelcontextprotocol/sdk': '1', open: '11' };
  const manifest = { dependencies, peerDependencies: { typescript: '5' } };
  expect(needsSdkRuntime(manifest, false)).toBe(true);
  expect(needsSdkRuntime(manifest, true)).toBe(false);
  expect(needsSdkRuntime({}, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies: { ...dependencies, newRuntime: '1' } }, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies, optionalDependencies: { native: '1' } }, true)).toBe(true);
  expect(needsSdkRuntime({ dependencies, peerDependencies: { newPeer: '1' } }, true)).toBe(true);
});

test('parseSubmoduleUrl extracts vendor/rs-sdk URL from .gitmodules', () => {
  const raw = readFileSync(join(resolve(import.meta.dir, '..'), '.gitmodules'), 'utf8');
  expect(parseSubmoduleUrl(raw)).toBe('https://github.com/Giftedx/rs-sdk.git');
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

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { collectPackClosure, computePackCacheKey, parsePatchSections } from './pack-cache-key';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'pack-cache-key-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const put = (rel: string, content: string) => {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
};

function seedSyntheticRepo(patchText: string) {
  put('.gitmodules', '[submodule "vendor/rs-sdk"]\n\tpath = vendor/rs-sdk\n');
  put('patches/rs-sdk-working.patch', patchText);
  put('vendor/rs-sdk/server/engine/package.json', JSON.stringify({
    imports: { '#/*': './src/*', '#tools/*': './tools/*' },
  }));
  put('vendor/rs-sdk/server/engine/tools/pack/Build.ts', "import { packAll } from './PackAll.js';\npackAll();\n");
  put('vendor/rs-sdk/server/engine/tools/pack/PackAll.ts', [
    "import { FileStream } from '#/io/FileStream.js';",
    "import { packConfigs } from '#tools/pack/config/PackShared.js';",
    "const compilerDeps = ['src/engine/entity/PlayerStat.ts', 'src/engine/script/ScriptOpcode.ts'];",
    'export function packAll() { return [FileStream, packConfigs, compilerDeps]; }',
  ].join('\n'));
  put('vendor/rs-sdk/server/engine/tools/pack/config/PackShared.ts', "import { Packet } from '#/io/Packet.js';\nexport const packConfigs = Packet;\n");
  put('vendor/rs-sdk/server/engine/src/io/FileStream.ts', "import { Helper } from './Helper.js';\nexport const FileStream = Helper;\n");
  put('vendor/rs-sdk/server/engine/src/io/Helper.ts', 'export const Helper = 1;\n');
  put('vendor/rs-sdk/server/engine/src/io/Packet.ts', 'export const Packet = 2;\n');
  put('vendor/rs-sdk/server/engine/src/engine/entity/PlayerStat.ts', 'export const PlayerStat = 3;\n');
  put('vendor/rs-sdk/server/engine/src/engine/script/ScriptOpcode.ts', 'export const ScriptOpcode = 4;\n');
  put('vendor/rs-sdk/server/engine/src/engine/World.ts', 'export const World = 5;\n');
  put('vendor/rs-sdk/server/webclient/src/bot/StateCollector.ts', 'export const StateCollector = 6;\n');
}

const section = (file: string, body: string) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-old\n+${body}\n`;

test('scoped pack key stays identical on runtime-only engine/webclient patch edits and invalidates on pack/content/transitive edits', () => {
  const basePatch = [
    section('server/engine/tools/pack/config/PackShared.ts', 'pack-v1'),
    section('server/engine/src/engine/World.ts', 'world-v1'),
    section('server/webclient/src/bot/StateCollector.ts', 'client-v1'),
  ].join('\n');
  seedSyntheticRepo(basePatch);

  const closure = collectPackClosure(join(dir, 'vendor', 'rs-sdk'));
  expect(closure).not.toBeNull();
  expect(closure!.has('server/engine/src/io/Helper.ts')).toBe(true);
  expect(closure!.has('server/engine/src/engine/entity/PlayerStat.ts')).toBe(true);
  expect(closure!.has('server/engine/src/engine/World.ts')).toBe(false);

  const base = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: '160000 commit abc\tvendor/rs-sdk' });
  expect(base.mode).toBe('scoped');
  expect(base.matchedPatchFiles).toEqual(['server/engine/tools/pack/config/PackShared.ts']);

  // Runtime-only edits to World.ts, Npc.ts, or webclient MUST produce the exact same pack key (HIT).
  put('patches/rs-sdk-working.patch', [
    section('server/engine/tools/pack/config/PackShared.ts', 'pack-v1'),
    section('server/engine/src/engine/World.ts', 'world-v2-fast-npc'),
    section('server/engine/src/engine/entity/Npc.ts', 'npc-v2'),
    section('server/webclient/src/bot/StateCollector.ts', 'client-v2-lazy'),
  ].join('\n'));
  const runtimeEdit = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: '160000 commit abc\tvendor/rs-sdk' });
  expect(runtimeEdit.key).toBe(base.key);

  // Every pack-affecting mutation MUST invalidate the key (MISS).
  const packMutations = [
    section('server/engine/tools/pack/config/PackShared.ts', 'pack-v2'),
    section('server/content/scripts/general/foo.rs2', 'content-edit'),
    section('server/engine/src/io/Helper.ts', 'transitive-io-edit'),
    section('server/engine/src/engine/entity/PlayerStat.ts', 'compiler-dep-edit'),
    section('server/engine/package.json', 'pkg-edit'),
  ];
  for (const mut of packMutations) {
    put('patches/rs-sdk-working.patch', [
      section('server/engine/tools/pack/config/PackShared.ts', 'pack-v1'),
      mut,
    ].join('\n'));
    const next = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: '160000 commit abc\tvendor/rs-sdk' });
    expect(next.key).not.toBe(base.key);
  }

  // Gitlink change MUST invalidate the key.
  put('patches/rs-sdk-working.patch', basePatch);
  const newGitlink = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: '160000 commit def\tvendor/rs-sdk' });
  expect(newGitlink.key).not.toBe(base.key);
});

test('fails closed to hashing the entire patch when Build.ts is missing or patch headers are unparseable', () => {
  put('.gitmodules', '');
  put('patches/rs-sdk-working.patch', section('server/engine/src/engine/World.ts', 'a'));
  const a = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: 'abc' });
  expect(a.mode).toBe('full-patch');
  put('patches/rs-sdk-working.patch', section('server/engine/src/engine/World.ts', 'b'));
  const b = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: 'abc' });
  expect(b.mode).toBe('full-patch');
  expect(b.key).not.toBe(a.key);

  seedSyntheticRepo('not a unified diff header\n+some line\n');
  const unparsed = computePackCacheKey({ repoRoot: dir, os: 'Linux', gitlink: 'abc' });
  expect(unparsed.mode).toBe('full-patch');
  expect(parsePatchSections(section('a.ts', 'x'))[0]!.paths).toEqual(['a.ts']);
});

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recorderOptions } from './bench-exec';
import {
  DEP_CACHE_VERSION, depsMatch, digestFiles, findVariant, mergeModuleParts, newestVariant, pruneCache,
  ROUTE_QUERY_MODULE, ROUTE_SERVICE_CLIENT, segmentDeps, storeVariant,
} from './dep-cache';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'dep-cache-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const put = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
// A later write in the same millisecond keeps mtime; a size change still moves the stat signature, and so does this.
const bump = (rel: string) => { const t = new Date(Date.now() + 5000); utimesSync(join(root, rel), t, t); };

describe('segmentDeps', () => {
  const statics = () => ['a.ts', 'b.ts', 'quest-other.ts'];
  const service = () => ['svc.ts', 'packages/core/src/route-worker.ts'];
  test('a recorded set also takes the data files of the static closure, which the recorder cannot see', () => {
    const withData = () => ['a.ts', 'entry.ts', 'quest-other.ts', 'scripts/generated/talk-plans.json', 'tool.wasm', 'bunfig.toml'];
    expect(segmentDeps(['entry.ts'], ['entry.ts'], withData, service)).toEqual({
      files: ['bunfig.toml', 'entry.ts', 'scripts/generated/talk-plans.json', 'tool.wasm'],
      source: 'loaded',
    });
  });
  test('uses the loaded list when every entry script was recorded', () => {
    expect(segmentDeps(['a.ts', 'entry.ts'], ['entry.ts'], statics, service)).toEqual({ files: ['a.ts', 'entry.ts'], source: 'loaded' });
  });
  test('falls back to the static closure when an entry script is missing (an unrecorded child process)', () => {
    expect(segmentDeps(['a.ts'], ['entry.ts', 'a.ts'], statics, service).source).toBe('static');
  });
  test('falls back with no record or no entries', () => {
    expect(segmentDeps(null, ['entry.ts'], statics, service).source).toBe('static');
    expect(segmentDeps(['a.ts'], [], statics, service).source).toBe('static');
  });
  test('adds the route service and route-worker closures when either client or route-query ran', () => {
    expect(segmentDeps(['entry.ts', ROUTE_SERVICE_CLIENT], ['entry.ts'], statics, service).files).toContain('packages/core/src/route-worker.ts');
    expect(segmentDeps(['entry.ts', ROUTE_QUERY_MODULE], ['entry.ts'], statics, service).files).toContain('packages/core/src/route-worker.ts');
    expect(segmentDeps(['entry.ts'], ['entry.ts'], statics, service).files).not.toContain('packages/core/src/route-worker.ts');
  });
  test('adds Worker thread scripts and non-JSON content data files for loaded spawners and readers', () => {
    const res = segmentDeps(
      ['entry.ts', 'packages/core/src/loop-watchdog.ts', 'packages/core/src/obj-pack.ts', 'packages/workers/src/pvp/fight.ts'],
      ['entry.ts'],
      statics,
      service,
    );
    expect(res.source).toBe('loaded');
    expect(res.files).toEqual(expect.arrayContaining([
      'packages/core/src/loop-watchdog-worker.ts',
      'packages/core/src/atomic-file.ts',
      'vendor/rs-sdk/server/content/pack/obj.pack',
      'vendor/rs-sdk/server/content/maps/multiway.csv',
    ]));
    expect(DEP_CACHE_VERSION).toBeGreaterThanOrEqual(2);
  });
});

describe('variants', () => {
  const store = (entry: string, files: string[], payload: string) =>
    storeVariant(entry, digestFiles(root, files), 'loaded', dir => writeFileSync(join(dir, 'row.json'), payload));

  test('hits while every loaded file is unchanged', () => {
    put('a.ts', 'one'); put('b.ts', 'two');
    const entry = join(root, 'cache', 'k');
    store(entry, ['a.ts', 'b.ts'], '"r1"');
    const hit = findVariant(root, entry, ['row.json']);
    expect(hit && readFileSync(join(hit, 'row.json'), 'utf8')).toBe('"r1"');
  });

  test('misses when a loaded file changes, also at the same size', () => {
    put('a.ts', 'one'); put('b.ts', 'two');
    const entry = join(root, 'cache', 'k');
    store(entry, ['a.ts', 'b.ts'], '"r1"');
    put('b.ts', 'TWO'); bump('b.ts');
    expect(findVariant(root, entry, ['row.json'])).toBeUndefined();
  });

  test('newestVariant gives the newest stored variant as a guess, also after its files changed', () => {
    const entry = join(root, 'cache', 'k');
    expect(newestVariant(entry, ['row.json'])).toBeUndefined();
    put('a.ts', 'one');
    const old = store(entry, ['a.ts'], '"r1"');
    put('a.ts', 'two'); bump('a.ts');
    const now = store(entry, ['a.ts'], '"r2"');
    utimesSync(join(old, 'deps.json'), new Date(1_000_000), new Date(1_000_000));
    put('a.ts', 'three'); bump('a.ts');
    expect(findVariant(root, entry, ['row.json'])).toBeUndefined();
    expect(newestVariant(entry, ['row.json'])).toBe(now);
    // A variant without the files the caller needs is no guess.
    expect(newestVariant(entry, ['row.json', 'end.sav'])).toBeUndefined();
  });

  test('a file the run did not load can change without a miss', () => {
    put('a.ts', 'one'); put('other-quest.ts', 'x');
    const entry = join(root, 'cache', 'k');
    store(entry, ['a.ts'], '"r1"');
    put('other-quest.ts', 'changed'); bump('other-quest.ts');
    expect(findVariant(root, entry, ['row.json'])).toBeDefined();
  });

  test('misses when a loaded file is deleted, and when a recorded missing file appears', () => {
    put('a.ts', 'one');
    const entry = join(root, 'cache', 'k');
    store(entry, ['a.ts', 'later.ts'], '"r1"');
    expect(findVariant(root, entry, ['row.json'])).toBeDefined();
    put('later.ts', 'now here');
    expect(findVariant(root, entry, ['row.json'])).toBeUndefined();
    rmSync(join(root, 'later.ts'));
    expect(findVariant(root, entry, ['row.json'])).toBeDefined();
    rmSync(join(root, 'a.ts'));
    expect(findVariant(root, entry, ['row.json'])).toBeUndefined();
  });

  test('keeps one variant per code version and finds the one that matches', () => {
    put('a.ts', 'v1');
    const entry = join(root, 'cache', 'k');
    store(entry, ['a.ts'], '"v1"');
    put('a.ts', 'v2-longer'); bump('a.ts');
    store(entry, ['a.ts'], '"v2"');
    expect(readFileSync(join(findVariant(root, entry, ['row.json'])!, 'row.json'), 'utf8')).toBe('"v2"');
    put('a.ts', 'v1'); bump('a.ts');
    expect(readFileSync(join(findVariant(root, entry, ['row.json'])!, 'row.json'), 'utf8')).toBe('"v1"');
  });

  test('a store with no deps.json (torn write) is never found', () => {
    const entry = join(root, 'cache', 'k');
    mkdirSync(join(entry, 'torn'), { recursive: true });
    writeFileSync(join(entry, 'torn', 'row.json'), '"x"');
    expect(findVariant(root, entry, ['row.json'])).toBeUndefined();
  });

  test('depsMatch compares content digests', () => {
    put('a.ts', 'one');
    const deps = digestFiles(root, ['a.ts']);
    expect(depsMatch(root, deps)).toBe(true);
    expect(depsMatch(root, { 'a.ts': 'f'.repeat(64) })).toBe(false);
  });
});

describe('mergeModuleParts', () => {
  test('joins every valid process part with the list already there and removes the parts', () => {
    const out = join(root, 'seg.modules.json');
    writeFileSync(out, JSON.stringify(['z.ts']));
    mkdirSync(`${out}.parts`);
    writeFileSync(join(`${out}.parts`, '1.json'), JSON.stringify(['b.ts', 'a.ts']));
    writeFileSync(join(`${out}.parts`, '2.json'), JSON.stringify(['c.ts', 'a.ts']));
    expect(mergeModuleParts(out)).toEqual(['a.ts', 'b.ts', 'c.ts', 'z.ts']);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(['a.ts', 'b.ts', 'c.ts', 'z.ts']);
    expect(existsSync(`${out}.parts`)).toBe(false);
  });
  test('fails closed on torn parts, unfinished temp files, or error markers', () => {
    for (const [file, content] of [['3.json', '{torn'], ['4.err', 'ENOSPC'], ['5.json.tmp', '["x.ts"]']] as const) {
      const out = join(root, `fail-${file}.modules.json`);
      writeFileSync(out, JSON.stringify(['z.ts']));
      mkdirSync(`${out}.parts`);
      writeFileSync(join(`${out}.parts`, '1.json'), JSON.stringify(['a.ts']));
      writeFileSync(join(`${out}.parts`, file), content);
      expect(mergeModuleParts(out)).toBeNull();
      expect(existsSync(out)).toBe(false);
      expect(existsSync(`${out}.parts`)).toBe(false);
    }
  });
  test('returns null when no process wrote a part', () => {
    expect(mergeModuleParts(join(root, 'none.json'))).toBeNull();
  });
});

describe('record-modules.ts through BUN_OPTIONS', () => {
  // The Windows short name of a folder (C:\Users\RUNNER~1\...), or the path itself where the drive keeps no short names.
  // (Bun escapes quotes in a cmd argument, so a path with a space keeps its long name.)
  const shortName = (p: string) => process.platform !== 'win32' || p.includes(' ') ? p
    : Bun.spawnSync(['cmd', '/d', '/c', `for %I in (${p}) do @echo %~sI`], { windowsHide: true }).stdout.toString().trim() || p;
  const record = (dir: string) => {
    put('dep.ts', 'export const x = 1;');
    put('qdep.ts', 'export const y = 1;');
    // A quest script: it ends the process inside its own top-level await, so it never finishes loading.
    put('quest.ts', "import './qdep.ts';\nawait Bun.sleep(5);\nprocess.exit(0);");
    put('child.ts', "import './dep.ts';\nawait import(new URL('./quest.ts', import.meta.url).href + '?fresh');");
    put('parent.ts', "await Bun.spawn(['bun', 'child.ts'], { cwd: import.meta.dir, stdout: 'ignore' }).exited;");
    const out = join(dir, 'seg.modules.json');
    const p = Bun.spawnSync(['bun', 'parent.ts'], {
      cwd: dir, windowsHide: true,
      env: { ...process.env, BENCH_MODULES_OUT: out, BENCH_MODULES_ROOT: dir, BUN_OPTIONS: recorderOptions(undefined) },
    });
    expect(p.exitCode).toBe(0);
    return mergeModuleParts(out) ?? [];
  };
  test('records the entry script and imports of the worker and of a child process it starts', () => {
    expect(record(root)).toEqual(expect.arrayContaining(['child.ts', 'dep.ts', 'parent.ts', 'qdep.ts', 'quest.ts']));
  }, 30_000);
  test('records the same paths when the root is a Windows short name', () => {
    expect(record(shortName(root))).toEqual(expect.arrayContaining(['child.ts', 'dep.ts', 'parent.ts', 'qdep.ts', 'quest.ts']));
  }, 30_000);
  test('records imports from modules loaded with a query string (hosted steps)', () => {
    put('hosted-dep.ts', 'export const h = 1;');
    put('hosted-step.ts', "import './hosted-dep.ts';\nprocess.exit(0);");
    put('host.ts', [
      "import { readFileSync } from 'node:fs';",
      "Bun.plugin({ name: 'test-host', setup(b) { b.onLoad({ filter: /\\?hostfn=1$/ }, a => ({ contents: readFileSync(a.path.split('?')[0]!, 'utf8'), loader: 'ts' })); } });",
      "await import(new URL('./hosted-step.ts?hostfn=1', import.meta.url).href);",
    ].join('\n'));
    const out = join(root, 'hosted.modules.json');
    const p = Bun.spawnSync(['bun', 'host.ts'], {
      cwd: root, windowsHide: true,
      env: { ...process.env, BENCH_MODULES_OUT: out, BENCH_MODULES_ROOT: root, BUN_OPTIONS: recorderOptions(undefined) },
    });
    expect(p.exitCode).toBe(0);
    expect(mergeModuleParts(out) ?? []).toEqual(expect.arrayContaining(['host.ts', 'hosted-step.ts', 'hosted-dep.ts']));
  }, 30_000);
});

describe('pruneCache', () => {
  test('removes variants unused for the age limit and empty entries', () => {
    put('a.ts', 'one');
    const cache = join(root, 'cache');
    const keep = storeVariant(join(cache, 'k1'), digestFiles(root, ['a.ts']), 'loaded', () => {});
    const old = storeVariant(join(cache, 'k2'), digestFiles(root, ['a.ts']), 'loaded', () => {});
    const past = new Date(Date.now() - 30 * 24 * 3600_000);
    utimesSync(join(old, 'deps.json'), past, past);
    expect(pruneCache(cache, 14 * 24 * 3600_000)).toBe(1);
    expect(existsSync(keep)).toBe(true);
    expect(existsSync(join(cache, 'k2'))).toBe(false);
  });
});

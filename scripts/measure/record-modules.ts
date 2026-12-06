// Bun preload for a bench worker and every Bun process it starts (bench-exec.ts puts it in BUN_OPTIONS when
// BENCH_MODULES_OUT is set). At exit, each process writes the repository files it loaded, relative to the repository
// root, as a sorted JSON list to <BENCH_MODULES_OUT>.parts/<pid>.json; bench-exec.ts joins the parts into
// BENCH_MODULES_OUT (dep-cache.ts mergeModuleParts). require.cache holds every module Bun loaded, including ES modules
// from a dynamic import(), so the list is the code the run took, not every branch it could take.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const out = process.env.BENCH_MODULES_OUT;
const root = resolve(import.meta.dir, '..', '..');
if (out) {
  process.on('exit', () => {
    try {
      const files = Object.keys(require.cache)
        .map(f => relative(root, f).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !/^[a-zA-Z]:/.test(f) && !f.includes('node_modules/'))
        .sort();
      const dir = `${out}.parts`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify(files));
    } catch { /* a missing part leaves the run's entry scripts unrecorded; dep-cache.ts then uses the static closure */ }
  });
}

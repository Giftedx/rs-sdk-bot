// Bun preload for a bench worker and every Bun process it starts (bench-exec.ts puts it in BUN_OPTIONS when
// BENCH_MODULES_OUT is set). At exit, each process writes the repository files it loaded, relative to the repository
// root, as a sorted JSON list to <BENCH_MODULES_OUT>.parts/<pid>.json; bench-exec.ts joins the parts into
// BENCH_MODULES_OUT (dep-cache.ts mergeModuleParts). require.cache holds every module Bun loaded, including ES modules
// from a dynamic import(), so the list is the code the run took, not every branch it could take.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// The long real path: a Windows short name (C:\Users\RUNNER~1, the hosted runner's temp folder) and the long name
// of the same folder must give the same relative path.
const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
const out = process.env.BENCH_MODULES_OUT;
// BENCH_MODULES_ROOT: the folder the paths are relative to (a test points it at a temporary folder).
const root = real(process.env.BENCH_MODULES_ROOT ?? resolve(import.meta.dir, '..', '..'));
if (out) {
  process.on('exit', () => {
    try {
      // require.cache leaves out the process's own entry script (Bun.main): its imports are there, it is not.
      const files = [...new Set([Bun.main, ...Object.keys(require.cache)])]
        .map(f => relative(root, real(f)).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !/^[a-zA-Z]:/.test(f) && !f.includes('node_modules/'))
        .sort();
      const dir = `${out}.parts`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify(files));
    } catch { /* a missing part leaves the run's entry scripts unrecorded; dep-cache.ts then uses the static closure */ }
  });
}

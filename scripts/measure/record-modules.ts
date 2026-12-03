// Bun preload for a bench worker (bench-exec.ts adds it when BENCH_MODULES_OUT is set): at exit, writes the files this
// process loaded, relative to its working directory, as a sorted JSON list. require.cache holds every module Bun loaded,
// including ES modules from a dynamic import(), so the list is the code the run took, not every branch it could take.
// A child process the worker starts is not recorded.
import { writeFileSync } from 'node:fs';
import { relative } from 'node:path';

const out = process.env.BENCH_MODULES_OUT;
if (out) {
  process.on('exit', () => {
    try {
      const cwd = process.cwd();
      const files = Object.keys(require.cache)
        .map(f => relative(cwd, f).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !f.includes('node_modules/'))
        .sort();
      writeFileSync(out, JSON.stringify(files));
    } catch { /* a failed record leaves no file; route-impact then uses the static closure */ }
  });
}

// Bun preload for a bench worker and every Bun process it starts (bench-exec.ts puts it in BUN_OPTIONS when
// BENCH_MODULES_OUT is set). At exit, each process writes the repository files it loaded, relative to the repository
// root, as a sorted JSON list to <BENCH_MODULES_OUT>.parts/<pid>.json; bench-exec.ts joins the parts into
// BENCH_MODULES_OUT (dep-cache.ts mergeModuleParts). The list is the code the run took, not every branch it could take.
// require.cache holds each module that finished loading, including ES modules from a dynamic import(). A module that
// calls process.exit while its own top-level await runs (a quest script, often the entry script) never finishes
// loading and is not there, so an onResolve hook also records every import and the exit handler resolves each one.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The long real path: a Windows short name (C:\Users\RUNNER~1, the hosted runner's temp folder) and the long name
// of the same folder must give the same relative path.
const real = (p: string) => { try { return realpathSync.native(p); } catch { return p; } };
const out = process.env.BENCH_MODULES_OUT;
// BENCH_MODULES_ROOT: the folder the paths are relative to (a test points it at a temporary folder).
const root = real(process.env.BENCH_MODULES_ROOT ?? resolve(import.meta.dir, '..', '..'));

// Each import as `<importer folder>\0<specifier>`, resolved once at exit (a resolve per import while modules load
// would slow every run).
const imports = new Set<string>();
const resolveImport = (key: string): string | null => {
  const [from, spec] = key.split('\0') as [string, string];
  try {
    const bare = spec.replace(/[?#].*$/, '');
    return bare.startsWith('file:') ? fileURLToPath(bare) : Bun.resolveSync(bare, from);
  } catch { return null; }
};

if (out) {
  Bun.plugin({
    name: 'record-modules',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        // Bun also calls the hook for the entry script (importer bun:main) and with folder importers: skip those.
        if (/\.[cm]?[jt]sx?$/.test(args.importer)) imports.add(`${dirname(args.importer)}\0${args.path}`);
        return undefined;
      });
    },
  });
  process.on('exit', () => {
    try {
      // require.cache leaves out the process's own entry script (Bun.main): its imports are there, it is not.
      const loaded = new Set([Bun.main, ...Object.keys(require.cache)]);
      for (const key of imports) { const f = resolveImport(key); if (f) loaded.add(f); }
      const files = [...new Set([...loaded]
        .map(f => relative(root, real(f)).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !/^[a-zA-Z]:/.test(f) && !f.includes('node_modules/')))]
        .sort();
      const dir = `${out}.parts`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify(files));
    } catch { /* a missing part leaves the run's entry scripts unrecorded; dep-cache.ts then uses the static closure */ }
  });
}

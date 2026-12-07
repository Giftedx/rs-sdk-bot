// Bun preload for a bench worker and every Bun process it starts (bench-exec.ts puts it in BUN_OPTIONS when
// BENCH_MODULES_OUT is set). At exit, each process writes the repository files it loaded, relative to the repository
// root, as a sorted JSON list to <BENCH_MODULES_OUT>.parts/<pid>-<ns>.json; bench-exec.ts joins the parts into
// BENCH_MODULES_OUT (dep-cache.ts mergeModuleParts). The list is the code the run took, not every branch it could take.
// require.cache holds each module that finished loading, including ES modules from a dynamic import(). A module that
// calls process.exit while its own top-level await runs (a quest script, often the entry script) never finishes
// loading and is not there, so an onResolve hook also records every import and the exit handler resolves each one.
// Worker threads do not inherit BUN_OPTIONS, so globalThis.Worker is wrapped to record spawned worker scripts and
// their preloads at construction time.
import { mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
const workerFiles = new Set<string>();

const resolveSpec = (spec: string | URL, from?: string): string | null => {
  try {
    const raw = spec instanceof URL ? spec.href : String(spec);
    const bare = raw.replace(/[?#].*$/, '');
    if (/^(?:node|bun):/.test(bare)) return null;
    if (bare.startsWith('file:')) return fileURLToPath(bare);
    const found = from ? Bun.resolveSync(bare, from) : resolve(bare);
    return isAbsolute(found) ? found : null;
  } catch { return null; }
};

const resolveImport = (key: string): string | null => {
  const [from, spec] = key.split('\0') as [string, string];
  return resolveSpec(spec, from);
};

if (out) {
  const OrigWorker = globalThis.Worker;
  if (typeof OrigWorker === 'function') {
    class RecordingWorker extends OrigWorker {
      constructor(scriptURL: string | URL, options?: WorkerOptions & { preload?: string | string[] }) {
        const main = resolveSpec(scriptURL);
        if (main) workerFiles.add(main);
        const preloads = options?.preload;
        if (typeof preloads === 'string') {
          const p = resolveSpec(preloads);
          if (p) workerFiles.add(p);
        } else if (Array.isArray(preloads)) {
          for (const item of preloads) {
            const p = resolveSpec(item);
            if (p) workerFiles.add(p);
          }
        }
        super(scriptURL, options);
      }
    }
    globalThis.Worker = RecordingWorker as typeof Worker;
  }

  Bun.plugin({
    name: 'record-modules',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        // Strip query/hash (e.g. ?hostfn=1 from plan-row-live) so hosted step imports match too.
        const importer = args.importer.replace(/[?#].*$/, '');
        // Bun also calls the hook for the entry script (importer bun:main) and with folder importers: skip those.
        if (/\.[cm]?[jt]sx?$/.test(importer)) imports.add(`${dirname(importer)}\0${args.path}`);
        return undefined;
      });
    },
  });
  process.on('exit', () => {
    const dir = `${out}.parts`;
    try {
      // require.cache leaves out the process's own entry script (Bun.main): its imports are there, it is not.
      const loaded = new Set([Bun.main, ...Object.keys(require.cache), ...workerFiles]);
      for (const key of imports) { const f = resolveImport(key); if (f) loaded.add(f); }
      const files = [...new Set([...loaded]
        .filter(f => isAbsolute(f))
        .map(f => relative(root, real(f)).replace(/\\/g, '/'))
        .filter(f => !f.startsWith('..') && !/^[a-zA-Z]:/.test(f) && !f.includes('node_modules/')))]
        .sort();
      mkdirSync(dir, { recursive: true });
      const stem = `${process.pid}-${process.hrtime.bigint()}`;
      const tmp = join(dir, `${stem}.json.tmp`);
      writeFileSync(tmp, JSON.stringify(files));
      renameSync(tmp, join(dir, `${stem}.json`));
    } catch (err) {
      // Mark the parts directory failed so mergeModuleParts fails closed to the static closure.
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${process.pid}.err`), String(err));
      } catch { /* directory unwritable; missing entry scripts still force static fallback */ }
    }
  });
}

// Type-checks the project with native TypeScript 7 (the package `typescript-native`). While the compiler runs, a
// declaration file stands in for the 27 MB vendor/rs-sdk/sdk/collision-data.json. tools/typecheck-narrow.ts uses the same
// run for a list of files.
// Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--buildinfo <file>]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const slash = p => p.replace(/\\/g, '/');

export const COLLISION_DATA_DTS = 'declare const data: { zones: [number, number, number][]; tiles: [number, number, number, number][]; doors: [number, number, number, number, number, number][] };\nexport default data;\n';
export const collisionStub = root => join(root, 'vendor', 'rs-sdk', 'sdk', 'collision-data.d.json.ts');

// Runs `run` while the declaration file stands next to the collision data of the SDK below `root`. The file goes when
// `run` ends, also with an error. A file with the same text is from a run that was stopped: it is used, and it goes too.
export function withCollisionStub(root, run) {
    const stub = collisionStub(root);
    const foreign = existsSync(stub) && readFileSync(stub, 'utf8') !== COLLISION_DATA_DTS;
    if (foreign || !existsSync(join(dirname(stub), 'collision-data.json'))) return run();
    try {
        writeFileSync(stub, COLLISION_DATA_DTS);
        return run();
    } finally { rmSync(stub, { force: true }); }
}

// A path that --listFiles prints. A diagnostic can start with an absolute path too.
const LISTED = /^(?:[A-Za-z]:)?\/.*\.(?:[cm]?[jt]sx?|json)$/, DIAGNOSTIC = /\berror TS\d+:/;

// Checks `project` (the content of a tsconfig.json with absolute paths) from the folder `root`. With `listFiles`, `files`
// names each file that the compiler read.
export async function runNative({ root, project, modulesDir, pretty = false, listFiles = false }) {
    const fail = text => ({ exitCode: 2, diagnosticsText: `fast-tsc: ${text}\n`, files: [] });
    const pkg = join(modulesDir, 'typescript-native');
    if (!existsSync(pkg)) return fail(`typescript-native not found in ${modulesDir}. Run bun install.`);
    let compiler;
    try { compiler = [(await import(pathToFileURL(join(pkg, 'lib', 'getExePath.js')).href)).default()]; }
    catch { compiler = ['node', join(pkg, 'bin', 'tsc')]; } // The launcher of the package, for a layout with no path helper.
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-'));
    try {
        const config = join(dir, 'tsconfig.json');
        writeFileSync(config, JSON.stringify({ ...project, compilerOptions: { ...project.compilerOptions, noEmit: true, allowArbitraryExtensions: true } }));
        const args = [...compiler.slice(1), '-p', config, '--pretty', String(pretty), ...(listFiles ? ['--listFiles'] : [])];
        const run = withCollisionStub(root, () => spawnSync(compiler[0], args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 }));
        if (run.error) return fail(String(run.error));
        const lines = `${run.stdout}${run.stderr}`.split(/\r?\n/), listed = line => listFiles && LISTED.test(line) && !DIAGNOSTIC.test(line);
        const text = lines.filter(line => !listed(line)).join('\n').trim();
        if (run.status !== 0 && !text) return fail(`the compiler ended with ${run.signal ?? `exit code ${run.status}`} and no message`);
        return { exitCode: run.status === 0 ? 0 : 2, diagnosticsText: text && `${text}\n`, files: lines.filter(listed) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Checks the project of `tsconfigPath` with the file list of that project. A build info file makes the next check shorter.
export function runTypecheck({ tsconfigPath, modulesDir, pretty, buildInfoFile = process.env.FAST_TSC_BUILDINFO }) {
    const config = resolve(tsconfigPath), modules = resolve(modulesDir ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules'));
    const types = join(modules, '@types'), buildInfo = buildInfoFile && resolve(buildInfoFile);
    if (buildInfo) mkdirSync(dirname(buildInfo), { recursive: true });
    return runNative({
        root: dirname(config), modulesDir: modules, pretty,
        project: {
            extends: slash(config),
            compilerOptions: {
                ...(existsSync(types) ? { typeRoots: [slash(types)] } : {}),
                ...(buildInfo ? { incremental: true, tsBuildInfoFile: slash(buildInfo) } : {}),
            },
        },
    });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--buildinfo <file>]');
        process.exit(0);
    }
    const argVal = flag => { const at = argv.indexOf(flag); return at >= 0 ? argv[at + 1] : undefined; };
    const tsconfigPath = argVal('-p') ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'tsconfig.json');
    if (!existsSync(tsconfigPath)) {
        console.error(`fast-tsc: missing tsconfig ${tsconfigPath}`);
        process.exit(2);
    }
    const res = await runTypecheck({ tsconfigPath, modulesDir: argVal('--modules'), pretty: argVal('--pretty') === 'true', buildInfoFile: argVal('--buildinfo') });
    if (res.diagnosticsText) process.stdout.write(res.diagnosticsText);
    process.exitCode = res.exitCode;
}

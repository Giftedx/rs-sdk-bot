// Type-checks the project or a narrow file list while virtualizing the 27 MB collision-data.json import.
// Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--targets <json>] [--loaded-out <json>] [--buildinfo <file>] [--native]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const slash = p => p.replace(/\\/g, '/');

export const COLLISION_DATA_SUFFIX = '/vendor/rs-sdk/sdk/collision-data.json';
export const COLLISION_DATA_STUB = '{"zones":[[0,0,0]],"tiles":[[0,0,0,0]],"doors":[[0,0,0,0,0,0]]}';
export const COLLISION_DATA_DTS = 'declare const data: { zones: [number, number, number][]; tiles: [number, number, number, number][]; doors: [number, number, number, number, number, number][] };\nexport default data;\n';
const STUB_VERSION = 'collision-data-stub-v1';

function loadTs(modulesDir) {
    if (modulesDir) {
        const candidate = resolve(modulesDir, 'typescript', 'lib', 'typescript.js');
        if (existsSync(candidate)) return require(candidate);
    }
    return require('typescript');
}

function isCollisionJson(fileName) {
    return slash(fileName).toLowerCase().endsWith(COLLISION_DATA_SUFFIX);
}

/** Runs TypeScript diagnostics while virtualizing vendor/rs-sdk/sdk/collision-data.json. */
export function runTypecheck(opts) {
    const ts = loadTs(opts.modulesDir);
    const canonical = f => (ts.sys.useCaseSensitiveFileNames ? slash(resolve(f)) : slash(resolve(f)).toLowerCase());
    const tsconfigPath = resolve(opts.tsconfigPath);
    const readRes = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
    if (readRes.error) {
        const text = ts.formatDiagnostics([readRes.error], {
            getCurrentDirectory: () => dirname(tsconfigPath),
            getCanonicalFileName: f => f,
            getNewLine: () => '\n',
        });
        return { exitCode: 2, diagnosticsText: text, diagnosticCount: 1, loadedFiles: [], totalFiles: 0 };
    }
    const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, dirname(tsconfigPath));
    if (parsed.errors.length) {
        const text = ts.formatDiagnostics(parsed.errors, {
            getCurrentDirectory: () => dirname(tsconfigPath),
            getCanonicalFileName: f => f,
            getNewLine: () => '\n',
        });
        return { exitCode: 2, diagnosticsText: text, diagnosticCount: parsed.errors.length, loadedFiles: [], totalFiles: 0 };
    }

    const buildInfoOpt = opts.buildInfoFile ?? process.env.FAST_TSC_BUILDINFO;
    const options = { ...parsed.options, noEmit: true };
    if (buildInfoOpt && !options.tsBuildInfoFile) {
        options.incremental = true;
        options.tsBuildInfoFile = resolve(buildInfoOpt);
    }
    const useIncremental = Boolean(options.incremental || options.tsBuildInfoFile);
    if (options.tsBuildInfoFile) {
        mkdirSync(dirname(options.tsBuildInfoFile), { recursive: true });
    }
    const host = useIncremental
        ? ts.createIncrementalCompilerHost(options)
        : ts.createCompilerHost(options);

    const origGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, lang, onError, shouldCreate) => {
        if (isCollisionJson(fileName)) {
            const sf = ts.createSourceFile(fileName, COLLISION_DATA_STUB, lang, false, ts.ScriptKind.JSON);
            sf.version = STUB_VERSION;
            return sf;
        }
        return origGetSourceFile(fileName, lang, onError, shouldCreate);
    };

    if (host.getSourceFileByPath) {
        const origByPath = host.getSourceFileByPath.bind(host);
        host.getSourceFileByPath = (fileName, path, lang, onError, shouldCreate) => {
            if (isCollisionJson(fileName)) {
                const sf = ts.createSourceFile(fileName, COLLISION_DATA_STUB, lang, false, ts.ScriptKind.JSON);
                sf.version = STUB_VERSION;
                return sf;
            }
            return origByPath(fileName, path, lang, onError, shouldCreate);
        };
    }

    const origReadFile = host.readFile.bind(host);
    host.readFile = fileName => (isCollisionJson(fileName) ? COLLISION_DATA_STUB : origReadFile(fileName));

    let program;
    let builder;
    if (useIncremental) {
        builder = ts.createIncrementalProgram({
            rootNames: parsed.fileNames,
            options,
            host,
            configFileParsingDiagnostics: parsed.errors,
        });
        program = builder.getProgram();
    } else {
        program = ts.createProgram({
            rootNames: parsed.fileNames,
            options,
            host,
            configFileParsingDiagnostics: parsed.errors,
        });
    }

    const loadedFiles = program.getSourceFiles().map(sf => slash(sf.fileName));
    const targetList = opts.targetFiles?.length ? opts.targetFiles : undefined;
    let diagnostics;

    if (!targetList) {
        // Passing `builder` when incremental reuses cached per-file diagnostics from tsBuildInfoFile.
        diagnostics = [...ts.getPreEmitDiagnostics(builder ?? program)];
    } else {
        const targetSet = new Set(targetList.map(canonical));
        diagnostics = [
            ...program.getConfigFileParsingDiagnostics(),
            ...program.getOptionsDiagnostics(),
            ...program.getGlobalDiagnostics(),
        ];
        for (const sf of program.getSourceFiles()) {
            if (!targetSet.has(canonical(sf.fileName))) continue;
            if (builder) {
                diagnostics.push(
                    ...builder.getSyntacticDiagnostics(sf),
                    ...builder.getSemanticDiagnostics(sf),
                );
            } else {
                diagnostics.push(
                    ...program.getSyntacticDiagnostics(sf),
                    ...program.getSemanticDiagnostics(sf),
                );
            }
        }
    }

    if (builder && diagnostics.length === 0) {
        builder.emit();
    }

    const formatHost = {
        getCurrentDirectory: () => dirname(tsconfigPath),
        getCanonicalFileName: f => (ts.sys.useCaseSensitiveFileNames ? f : f.toLowerCase()),
        getNewLine: () => '\n',
    };
    const diagnosticsText = diagnostics.length
        ? (opts.pretty ? ts.formatDiagnosticsWithColorAndContext(diagnostics, formatHost) : ts.formatDiagnostics(diagnostics, formatHost))
        : '';

    return {
        exitCode: diagnostics.length === 0 ? 0 : 2,
        diagnosticsText,
        diagnosticCount: diagnostics.length,
        loadedFiles,
        totalFiles: loadedFiles.length,
    };
}

/** Runs native TypeScript 7 (`typescript-native`) while stubbing vendor/rs-sdk/sdk/collision-data.json via allowArbitraryExtensions. */
export async function runNativeTypecheck(opts) {
    const ts = loadTs(opts.modulesDir);
    const tsconfigPath = resolve(opts.tsconfigPath);
    const tsconfigDir = dirname(tsconfigPath);
    const readRes = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
    if (readRes.error) {
        const text = ts.formatDiagnostics([readRes.error], {
            getCurrentDirectory: () => tsconfigDir,
            getCanonicalFileName: f => f,
            getNewLine: () => '\n',
        });
        return { exitCode: 2, diagnosticsText: text, diagnosticCount: 1, loadedFiles: [], totalFiles: 0 };
    }
    const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, tsconfigDir);
    if (parsed.errors.length) {
        const text = ts.formatDiagnostics(parsed.errors, {
            getCurrentDirectory: () => tsconfigDir,
            getCanonicalFileName: f => f,
            getNewLine: () => '\n',
        });
        return { exitCode: 2, diagnosticsText: text, diagnosticCount: parsed.errors.length, loadedFiles: [], totalFiles: 0 };
    }

    const baseModules = resolve(opts.modulesDir ?? join(__dirname, '..', 'node_modules'));
    const pkg = join(baseModules, 'typescript-native');
    if (!existsSync(pkg)) {
        return {
            exitCode: 2,
            diagnosticsText: `fast-tsc: typescript-native not found in ${baseModules}\n`,
            diagnosticCount: 1,
            loadedFiles: [],
            totalFiles: 0,
        };
    }
    let compiler = ['node', join(pkg, 'bin', 'tsc')];
    try {
        const { default: getExePath } = await import(pathToFileURL(join(pkg, 'lib', 'getExePath.js')).href);
        compiler = [getExePath()];
    } catch { /* Fall back to the package launcher for other layouts. */ }

    const buildInfoOpt = opts.buildInfoFile ?? process.env.FAST_TSC_BUILDINFO;
    const resolvedBuildInfo = buildInfoOpt ? resolve(buildInfoOpt) : parsed.options.tsBuildInfoFile;
    if (resolvedBuildInfo) mkdirSync(dirname(resolvedBuildInfo), { recursive: true });

    const tempDir = mkdtempSync(join(tmpdir(), 'fast-tsc-native-'));
    const collisionJson = join(tsconfigDir, 'vendor', 'rs-sdk', 'sdk', 'collision-data.json');
    const collisionDts = join(tsconfigDir, 'vendor', 'rs-sdk', 'sdk', 'collision-data.d.json.ts');
    let createdStub = false;
    try {
        if (existsSync(collisionJson) && !existsSync(collisionDts)) {
            writeFileSync(collisionDts, COLLISION_DATA_DTS);
            createdStub = true;
        }
        const typesDir = join(baseModules, '@types');
        const tempCfg = {
            extends: tsconfigPath,
            compilerOptions: {
                noEmit: true,
                allowArbitraryExtensions: true,
                ...(existsSync(typesDir) ? { typeRoots: [typesDir] } : {}),
                ...(resolvedBuildInfo ? { incremental: true, tsBuildInfoFile: resolvedBuildInfo } : {}),
            },
            include: [],
            files: parsed.fileNames,
        };
        const tempConfigPath = join(tempDir, 'tsconfig.json');
        writeFileSync(tempConfigPath, JSON.stringify(tempCfg));

        const proc = spawnSync(
            compiler[0],
            [...compiler.slice(1), '-p', tempConfigPath, '--pretty', opts.pretty ? 'true' : 'false'],
            { cwd: tsconfigDir, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
        );
        const loadedFiles = parsed.fileNames.map(slash);
        if (proc.error) {
            return {
                exitCode: 2,
                diagnosticsText: `${proc.error}\n`,
                diagnosticCount: 1,
                loadedFiles,
                totalFiles: loadedFiles.length,
            };
        }
        const diagnosticsText = `${proc.stdout ?? ''}${proc.stderr ?? ''}`;
        const exitCode = proc.status === 0 ? 0 : 2;
        const diagnosticCount = exitCode === 0 ? 0 : Math.max(1, (diagnosticsText.match(/\berror TS\d+:/g) ?? []).length);
        return {
            exitCode,
            diagnosticsText,
            diagnosticCount,
            loadedFiles,
            totalFiles: loadedFiles.length,
        };
    } finally {
        if (createdStub) rmSync(collisionDts, { force: true });
        rmSync(tempDir, { recursive: true, force: true });
    }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === __filename;
if (isMain) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--targets <json>] [--loaded-out <json>] [--buildinfo <file>] [--native]');
        process.exit(0);
    }
    const argVal = flag => {
        const idx = argv.indexOf(flag);
        return idx >= 0 ? argv[idx + 1] : undefined;
    };
    const tsconfigPath = argVal('-p') ?? join(resolve(__dirname, '..'), 'tsconfig.json');
    const prettyVal = argVal('--pretty');
    const pretty = prettyVal !== undefined ? prettyVal !== 'false' : false;
    const modulesDir = argVal('--modules');
    const targetsPath = argVal('--targets');
    const loadedOutPath = argVal('--loaded-out');
    const buildInfoFile = argVal('--buildinfo');
    const useNative = (argv.includes('--native') || process.env.FAST_TSC_NATIVE === '1') && !targetsPath && !loadedOutPath;
    if (!existsSync(tsconfigPath)) {
        console.error(`fast-tsc: missing tsconfig ${tsconfigPath}`);
        process.exit(2);
    }
    let targetFiles;
    if (targetsPath) {
        const raw = JSON.parse(readFileSync(targetsPath, 'utf8'));
        if (!Array.isArray(raw)) {
            console.error(`fast-tsc: invalid targets JSON ${targetsPath}`);
            process.exit(2);
        }
        targetFiles = raw.map(String);
    }
    const res = useNative
        ? await runNativeTypecheck({ tsconfigPath, modulesDir, pretty, buildInfoFile })
        : runTypecheck({ tsconfigPath, targetFiles, modulesDir, pretty, buildInfoFile });
    if (loadedOutPath) {
        writeFileSync(loadedOutPath, JSON.stringify(res.loadedFiles));
    }
    if (res.diagnosticsText) process.stdout.write(res.diagnosticsText);
    process.exit(res.exitCode);
}

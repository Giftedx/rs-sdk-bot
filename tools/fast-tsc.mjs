// Type-checks the project or a narrow file list while virtualizing the 27 MB collision-data.json import.
// Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--targets <json>] [--loaded-out <json>]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const slash = p => p.replace(/\\/g, '/');

export const COLLISION_DATA_SUFFIX = '/vendor/rs-sdk/sdk/collision-data.json';
export const COLLISION_DATA_STUB = '{"zones":[[0,0,0]],"tiles":[[0,0,0,0]],"doors":[[0,0,0,0,0,0]]}';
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

const isMain = process.argv[1] && resolve(process.argv[1]) === __filename;
if (isMain) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: node tools/fast-tsc.mjs [-p <tsconfig.json>] [--pretty true|false] [--modules <dir>] [--targets <json>] [--loaded-out <json>] [--buildinfo <file>]');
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
    const res = runTypecheck({ tsconfigPath, targetFiles, modulesDir, pretty, buildInfoFile });
    if (loadedOutPath) {
        writeFileSync(loadedOutPath, JSON.stringify(res.loadedFiles));
    }
    if (res.diagnosticsText) process.stdout.write(res.diagnosticsText);
    process.exit(res.exitCode);
}

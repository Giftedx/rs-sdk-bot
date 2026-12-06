// Persistent warm TypeScript LanguageService daemon for sub-second `tools/typecheck-narrow.ts` runs.
// Keeps `typescript` + `@types/bun` + project ASTs resident in RAM across edits, virtualizes the 27 MB
// `collision-data.json` import, keys script versions strictly by SHA-1 content hash (never mtime alone),
// reloads automatically when tsconfig/lockfiles/root-files change, and exits after idle timeout.
//
// Usage: node tools/tsc-daemon.mjs --root <dir> --tsconfig <path> --modules <dir> --state <daemon.json> [--idle-ms 600000]
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLLISION_DATA_STUB, COLLISION_DATA_SUFFIX } from './fast-tsc.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const slash = p => p.replace(/\\/g, '/');
const STUB_VERSION = 'collision-data-stub-v1';
const META_FILES = ['tsconfig.json', 'package.json', 'bun.lock', 'tools/fast-tsc.mjs', 'tools/fast-tsc.d.mts'];
export const DAEMON_PROTOCOL_VERSION = 1;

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

function sha1Text(buf) {
    return createHash('sha1').update(buf).digest('hex');
}

function computeMetaDigest(root, tsconfigPath) {
    const h = createHash('sha256');
    const paths = [...new Set([resolve(tsconfigPath), ...META_FILES.map(f => resolve(root, f))])].sort();
    for (const p of paths) {
        h.update(slash(p));
        h.update('\0');
        if (existsSync(p)) {
            try { h.update(readFileSync(p)); } catch { h.update(':unreadable'); }
        } else {
            h.update(':missing');
        }
        h.update('\0');
    }
    return h.digest('hex');
}

/** Creates a reusable in-memory LanguageService session backed by content-hashed script versions. */
export function createWarmTypecheckSession(opts) {
    const root = resolve(opts.root);
    const tsconfigPath = resolve(opts.tsconfigPath ?? join(root, 'tsconfig.json'));
    const modulesDir = resolve(opts.modulesDir ?? join(root, 'node_modules'));
    const ts = loadTs(modulesDir);
    const canonical = f => (ts.sys.useCaseSensitiveFileNames ? slash(resolve(f)) : slash(resolve(f)).toLowerCase());

    let metaDigest = '';
    let parsed = null;
    let service = null;
    const rootSet = new Set();
    let currentRootNames = [];
    // Map canonical path -> { abs, hash, mtimeMs, size, text, snapshot }
    const files = new Map();
    // Canonical project files (non-node_modules) loaded during the previous check
    let lastLoadedProjectFiles = new Set();

    function readContent(fileName, forceHash = false) {
        if (isCollisionJson(fileName)) {
            return { hash: STUB_VERSION, text: COLLISION_DATA_STUB, exists: true };
        }
        const abs = resolve(fileName);
        const key = canonical(abs);
        let st;
        try {
            st = statSync(abs);
            if (!st.isFile()) { files.delete(key); return { hash: '', text: undefined, exists: false }; }
        } catch {
            files.delete(key);
            return { hash: '', text: undefined, exists: false };
        }
        const prev = files.get(key);
        if (!forceHash && prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
            return { hash: prev.hash, text: prev.text, exists: true };
        }
        let buf;
        try {
            buf = readFileSync(abs);
        } catch {
            files.delete(key);
            return { hash: '', text: undefined, exists: false };
        }
        const hash = sha1Text(buf);
        if (prev && prev.hash === hash) {
            prev.mtimeMs = st.mtimeMs;
            prev.size = st.size;
            return { hash: prev.hash, text: prev.text, exists: true };
        }
        const text = buf.toString('utf8');
        const entry = { abs, hash, mtimeMs: st.mtimeMs, size: st.size, text, snapshot: ts.ScriptSnapshot.fromString(text) };
        files.set(key, entry);
        return { hash, text, exists: true };
    }

    function buildService() {
        if (service) {
            try { service.dispose(); } catch { /* ignore */ }
            service = null;
        }
        const readRes = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
        if (readRes.error) {
            parsed = { error: readRes.error };
            return;
        }
        const cfg = ts.parseJsonConfigFileContent(readRes.config, ts.sys, dirname(tsconfigPath), undefined, tsconfigPath);
        if (cfg.errors.length) {
            parsed = { errors: cfg.errors };
            return;
        }
        const options = {
            ...cfg.options,
            noEmit: true,
            typeRoots: cfg.options.typeRoots ?? [slash(join(modulesDir, '@types'))],
        };
        parsed = { options, fileNames: cfg.fileNames.map(f => slash(resolve(f))) };

        const host = {
            getScriptFileNames: () => currentRootNames,
            getScriptVersion: fileName => {
                if (isCollisionJson(fileName)) return STUB_VERSION;
                const entry = files.get(canonical(fileName));
                if (entry) return entry.hash;
                return readContent(fileName, true).hash || 'missing';
            },
            getScriptSnapshot: fileName => {
                if (isCollisionJson(fileName)) return ts.ScriptSnapshot.fromString(COLLISION_DATA_STUB);
                const key = canonical(fileName);
                const prev = files.get(key);
                if (prev) return prev.snapshot;
                const info = readContent(fileName, true);
                if (!info.exists) return undefined;
                return files.get(key)?.snapshot;
            },
            getCurrentDirectory: () => dirname(tsconfigPath),
            getCompilationSettings: () => options,
            getDefaultLibFileName: opts2 => ts.getDefaultLibFilePath(opts2),
            fileExists: fileName => (isCollisionJson(fileName) ? true : ts.sys.fileExists(fileName)),
            readFile: fileName => (isCollisionJson(fileName) ? COLLISION_DATA_STUB : ts.sys.readFile(fileName)),
            readDirectory: ts.sys.readDirectory,
            directoryExists: ts.sys.directoryExists,
            getDirectories: ts.sys.getDirectories,
            useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
        };
        service = ts.createLanguageService(host, ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames, dirname(tsconfigPath)));
    }

    function check(req = {}) {
        const pretty = Boolean(req.pretty);
        const targetList = Array.isArray(req.targetFiles) && req.targetFiles.length
            ? req.targetFiles.map(f => slash(resolve(root, f)))
            : null;
        const formatHost = {
            getCurrentDirectory: () => dirname(tsconfigPath),
            getCanonicalFileName: f => (ts.sys.useCaseSensitiveFileNames ? f : f.toLowerCase()),
            getNewLine: () => '\n',
        };

        const nextMeta = computeMetaDigest(root, tsconfigPath);
        let reloaded = false;
        if (!service || nextMeta !== metaDigest) {
            metaDigest = nextMeta;
            files.clear();
            rootSet.clear();
            lastLoadedProjectFiles = new Set();
            buildService();
            reloaded = true;
        }

        if (parsed?.error || parsed?.errors?.length) {
            const errs = parsed.error ? [parsed.error] : parsed.errors;
            const text = pretty
                ? ts.formatDiagnosticsWithColorAndContext(errs, formatHost)
                : ts.formatDiagnostics(errs, formatHost);
            return { exitCode: 2, diagnosticCount: errs.length, diagnosticsText: text, loadedFiles: [], totalFiles: 0, reloaded };
        }

        // Grow rootSet dynamically with queried targets (or full project when targetFiles is omitted); prune missing files.
        const desiredRoots = targetList ?? parsed.fileNames;
        let rootChanged = false;
        for (const f of desiredRoots) {
            if (existsSync(f) && !rootSet.has(f)) {
                rootSet.add(f);
                rootChanged = true;
            }
        }
        for (const f of [...rootSet]) {
            if (!existsSync(f)) {
                rootSet.delete(f);
                files.delete(canonical(f));
                rootChanged = true;
            }
        }
        if (rootChanged || !currentRootNames.length) {
            currentRootNames = [...rootSet].sort();
        }

        // Force content-hash refresh on every target file and previously loaded project dependency (~15-60 files for a
        // narrow check) so same-mtime, same-byte-length edits and deletions are never missed.
        const forceRefresh = new Set();
        if (targetList) for (const f of targetList) forceRefresh.add(canonical(f));
        for (const f of lastLoadedProjectFiles) forceRefresh.add(f);
        for (const [key, entry] of [...files.entries()]) {
            if (!forceRefresh.has(key) && entry.abs.includes('/node_modules/')) continue;
            readContent(entry.abs, forceRefresh.has(key));
        }
        if (targetList) {
            for (const f of targetList) readContent(f, true);
        }

        const program = service.getProgram();
        const loadedFiles = program ? program.getSourceFiles().map(sf => slash(sf.fileName)) : [];
        lastLoadedProjectFiles = new Set(
            loadedFiles
                .filter(f => !f.includes('/node_modules/') && !isCollisionJson(f))
                .map(canonical),
        );

        let diagnostics;
        if (!targetList) {
            diagnostics = program ? [...ts.getPreEmitDiagnostics(program)] : [];
        } else {
            const targetSet = new Set(targetList.map(canonical));
            const diags = [...service.getCompilerOptionsDiagnostics()];
            if (program) {
                for (const sf of program.getSourceFiles()) {
                    if (!targetSet.has(canonical(sf.fileName))) continue;
                    diags.push(
                        ...service.getSyntacticDiagnostics(sf.fileName),
                        ...service.getSemanticDiagnostics(sf.fileName),
                    );
                }
            }
            diagnostics = ts.sortAndDeduplicateDiagnostics(diags);
        }

        const diagnosticsText = diagnostics.length
            ? (pretty ? ts.formatDiagnosticsWithColorAndContext(diagnostics, formatHost) : ts.formatDiagnostics(diagnostics, formatHost))
            : '';

        return {
            exitCode: diagnostics.length === 0 ? 0 : 2,
            diagnosticCount: diagnostics.length,
            diagnosticsText,
            loadedFiles,
            totalFiles: loadedFiles.length,
            reloaded,
        };
    }

    function dispose() {
        if (service) {
            try { service.dispose(); } catch { /* ignore */ }
            service = null;
        }
        files.clear();
    }

    return { check, dispose };
}

function writeAtomicJson(filePath, obj) {
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
    renameSync(tmp, filePath);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === __filename;
if (isMain) {
    const argv = process.argv.slice(2);
    const argVal = flag => {
        const idx = argv.indexOf(flag);
        return idx >= 0 ? argv[idx + 1] : undefined;
    };
    const root = resolve(argVal('--root') ?? resolve(dirname(__filename), '..'));
    const tsconfigPath = resolve(argVal('--tsconfig') ?? join(root, 'tsconfig.json'));
    const modulesDir = resolve(argVal('--modules') ?? join(root, 'node_modules'));
    const stateFile = resolve(argVal('--state') ?? join(root, '.practice', 'typecheck-narrow', 'daemon.json'));
    const idleMs = Math.max(5_000, Number(argVal('--idle-ms') ?? 600_000) || 600_000);
    const token = randomBytes(16).toString('hex');

    const session = createWarmTypecheckSession({ root, tsconfigPath, modulesDir });
    let idleTimer = null;
    const cleanup = () => {
        try {
            if (existsSync(stateFile)) {
                const cur = JSON.parse(readFileSync(stateFile, 'utf8'));
                if (cur?.pid === process.pid) rmSync(stateFile, { force: true });
            }
        } catch { /* ignore */ }
        session.dispose();
    };
    const shutdown = () => {
        if (idleTimer) clearTimeout(idleTimer);
        server.close(() => { cleanup(); process.exit(0); });
        setTimeout(() => { cleanup(); process.exit(0); }, 2_000).unref();
    };
    const bumpIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(shutdown, idleMs);
        idleTimer.unref?.();
    };

    const server = createServer((req, res) => {
        bumpIdle();
        if (req.headers['x-tsc-token'] !== token) {
            res.writeHead(403, { 'content-type': 'application/json' });
            res.end('{"error":"forbidden"}');
            return;
        }
        if (req.method === 'GET' && req.url === '/health') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, pid: process.pid, version: DAEMON_PROTOCOL_VERSION }));
            return;
        }
        if (req.method === 'POST' && req.url === '/shutdown') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end('{"ok":true}');
            setImmediate(shutdown);
            return;
        }
        if (req.method === 'POST' && req.url === '/check') {
            const chunks = [];
            req.on('data', c => chunks.push(c));
            req.on('end', () => {
                try {
                    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                    const result = session.check(body);
                    res.writeHead(200, { 'content-type': 'application/json' });
                    res.end(JSON.stringify(result));
                } catch (err) {
                    res.writeHead(500, { 'content-type': 'application/json' });
                    res.end(JSON.stringify({ error: String(err?.stack ?? err) }));
                }
            });
            return;
        }
        res.writeHead(404);
        res.end();
    });

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        writeAtomicJson(stateFile, {
            version: DAEMON_PROTOCOL_VERSION,
            pid: process.pid,
            port,
            token,
            root: slash(root),
            tsconfigPath: slash(tsconfigPath),
            modulesDir: slash(modulesDir),
        });
        bumpIdle();
    });
}

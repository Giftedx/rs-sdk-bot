// Runs the test files of the given folders in several `bun test` processes at once and prints each shard's output.
// Usage: bun tools/test-shards.ts [--shards n] [--changed <git ref> [--list]] [--part i/n] <folder>...   (12 shards when not given)
// The number of shards is n at most, capped by CPU capacity and memory above the floor (tools/heavy-admission.ts).
// --changed runs only the test files that a change since <git ref> can reach (affectedTests below).
// --list runs nothing: it prints the tests nearest to each changed file (nearestTests below), for a first local check.
// Its folders are packages, scripts and tools when not given.
// --part i/n runs part i of n of the files (partFiles below): CI runs the parts on n runners at once.
// TEST_SHARDS_JUNIT=<path prefix> also writes a JUnit file for each shard, to measure the time of each file.
// Windows uses a fresh process per file except for one audited batch of pure tests with fresh globals.
// Sync-spawn tests stay separate so idle time in another file cannot exhaust a child's timeout.
// A file that fails in a shard runs once more alone: a test that fails only beside other processes then passes,
// and a real failure fails twice and is reported. A file that throws outside a test runs alone too (shardFailure).
import { Glob } from 'bun';
import { dirname, join, resolve, win32 } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type TS from 'typescript';
import { killTree } from '../packages/core/src/proc';
import { TEST_SHARD_GB, cpuCapacity, floorGB, freeGB, unitsThatFit } from './heavy-admission';
import { auditedBatch, completeBatch, groupWindowsBatch, WINDOWS_BATCH } from './windows-test-batch';

const root = resolve(import.meta.dir, '..');
let runs = 0;

// Longest file first, each into the shard with the least time so far: the slow files spread out and the shards end
// near the same time. Every file carries a 0.25 s floor (startup/import cost) and ties break by file count so
// fast 0-second files distribute evenly instead of piling into one runner.
const MIN_FILE_COST_S = 0.25;
const fileCost = (seconds: Readonly<Record<string, number>>, file: string) => Math.max(MIN_FILE_COST_S, seconds[file] ?? 1);
export function shard(items: readonly string[], count: number, seconds: Readonly<Record<string, number>> = {}): string[][] {
    const out = Array.from({ length: Math.max(1, Math.min(count, items.length || 1)) }, () => ({ files: [] as string[], total: 0 }));
    const cost = (f: string) => fileCost(seconds, f);
    for (const file of [...items].sort((a, b) => cost(b) - cost(a) || a.localeCompare(b))) {
        const least = out.reduce((best, s) => (s.total < best.total || (s.total === best.total && s.files.length < best.files.length) ? s : best));
        least.files.push(file);
        least.total += cost(file);
    }
    return out.map(s => s.files);
}

// Each Windows file starts a process. Launching all the slowest files together can trigger
// several over-budget reruns. Rotate a share of each shard's lighter work ahead of its first file.
export function staggerWindowsStarts(work: string[][], seconds: Readonly<Record<string, number>>): string[][] {
    return work.map((files, i) => {
        if (!i || files.length < 2) return files;
        const rest = files.slice(1).reduce((sum, f) => sum + fileCost(seconds, f), 0);
        let before = rest * i / work.length, split = files.length;
        while (split > 1 && before > 0) before -= fileCost(seconds, files[--split]!);
        return [...files.slice(split), ...files.slice(0, split)];
    });
}

// `--part i/n`: the files of part i of n, by the same time-balanced split as the shards, so n runners that each run one
// part run every file once. The split reads only the file list and the times file, so each runner gets the same parts.
export type Part = { index: number; count: number };
export function parsePart(text: string | undefined): Part {
    const m = /^(\d+)\/(\d+)$/.exec(text ?? ''), index = Number(m?.[1]), count = Number(m?.[2]);
    if (!m || count < 1 || index < 1 || index > count) throw new Error(`--part needs i/n with 1 <= i <= n, not ${text}`);
    return { index, count };
}
// These two Git worker pools need the whole Windows runner alone (no trailing checks on the critical path).
const CLAIM_POOLS = [
    ['packages/core/test/fleet-trade-claim.test.ts'],
    ['packages/core/test/fleet-trade-claim-2.test.ts'],
];
// Compiler and nested-Git checks that hit startup timeouts beside heavy shards get their own dedicated
// concurrent Windows runner so they neither delay the claim pools nor contend with general shards.
const WINDOWS_DEDICATED_CHECKS = [
    'packages/core/test/fleet-swarm-claim-refusal.test.ts',
    'tools/fast-tsc.test.ts',
    'tools/typecheck-narrow.test.ts',
];
export function windowsPoolPart(files: readonly string[]): boolean {
    return CLAIM_POOLS.some(pool => files[0] === pool[0] && files.every(f => pool.includes(f)));
}
/** True when `files` is the dedicated Windows compiler/nested-Git checks part (capped at 2 concurrent shards to avoid startup-timeout retries). */
export function windowsDedicatedChecksPart(files: readonly string[]): boolean {
    return files.length > 1 && files.every(f => WINDOWS_DEDICATED_CHECKS.includes(f));
}
/** Runs a Windows Git claim-pool head alone on all runner slots, then runs any tail checks concurrently. */
export async function runWindowsPoolPart<T>(
    files: readonly string[],
    run: (shardFiles: string[]) => Promise<T>,
    shards: number,
    seconds: Readonly<Record<string, number>> = {},
): Promise<T[]> {
    if (!files.length) return [];
    const head = await run([files[0]!]);
    if (files.length === 1) return [head];
    const tail = shard(files.slice(1), Math.max(1, Math.min(shards, files.length - 1)), seconds);
    return [head, ...(await Promise.all(tail.map(run)))];
}
export function testParts(files: readonly string[], count: number, seconds: Readonly<Record<string, number>>, platform: string): string[][] {
    const solo = platform === 'win32' && count > CLAIM_POOLS.length ? CLAIM_POOLS.filter(pool => files.includes(pool[0]!)) : [];
    if (!solo.length || files.length <= count) return shard(files, count, seconds);
    // Small selections must leave at least one file for each remaining part.
    const serial = solo.map(pool => [pool[0]!]);
    const dedicated = WINDOWS_DEDICATED_CHECKS.filter(f => files.includes(f));
    const reserved: string[][] = [...serial];
    if (dedicated.length && count > reserved.length + 1 && files.length - serial.length - dedicated.length >= count - reserved.length - 1) {
        reserved.push(dedicated);
    }
    const assigned = new Set(reserved.flat());
    return [...reserved, ...groupWindowsBatch(shard(files.filter(f => !assigned.has(f)), count - reserved.length, seconds))];
}

export function partFiles(files: readonly string[], part: Part, seconds: Readonly<Record<string, number>> = {}, platform: string = process.platform): string[] {
    return testParts(files, part.count, seconds, platform)[part.index - 1] ?? [];
}

// test-shards.times.json: { linux: {file: seconds}, windows: {file: seconds} } from tools/test-times.ts (a Windows run
// starts a process per file, so its times differ), or one flat {file: seconds} map for every platform.
export function timesFor(json: unknown, platform: string): Record<string, number> {
    if (!json || typeof json !== 'object') return {};
    const all = json as Record<string, unknown>;
    const os = platform === 'win32' ? 'windows' : 'linux';
    const byOs = all[os];
    if (byOs && typeof byOs === 'object') return byOs as Record<string, number>;
    if ('linux' in all || 'windows' in all) return {};
    return Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v === 'number')) as Record<string, number>;
}

export function shardCount(wanted: number, free: number, floor: number, cpu: number): number {
    const capacity = Number.isSafeInteger(cpu) && cpu > 0 ? cpu : 1;
    return Math.min(unitsThatFit(wanted, TEST_SHARD_GB, free, floor), capacity);
}

// A change to one of these can reach any test, so every test runs.
const WIDE = /^(package\.json|bun\.lock|bunfig\.toml|rs-sdk\.pin|tsconfig[^/]*\.json|\.gitmodules|\.github\/|patches\/|vendor\/|tools\/(?:test-shards|test-budget|test-times|ci-gate|heavy-admission|fast-tsc))/;
// A test (or helper it imports) with one of these reads a set of files it does not name, so it runs for every change.
const SCANS = /readdir(?:Sync)?\(|new Glob\(|ls-files|aioCatalog|benchCoverage/;
const REPO_ANCHOR = /import\.meta\.(?:dir|url)|__dirname|repoRoot|rootDir|contentRoot|process\.cwd\(\)/;
const REPO_REL_DIR_RE = /^(?:\.\/)?(?:scripts|packages|tools|knowledge|docs|research|fleet|patches|\.github)(?:\/|$)/;

/** Reads preload entries declared in `bunfig.toml` so changing any preloaded module triggers all tests (BUG-T3). */
export function bunfigPreloads(base = root): string[] {
    const file = resolve(base, 'bunfig.toml');
    if (!existsSync(file)) return [];
    try {
        const text = readFileSync(file, 'utf8');
        const out = new Set<string>();
        for (const m of text.matchAll(/^\s*preload\s*=\s*\[([^\]]*)\]/gm)) {
            for (const s of m[1]!.matchAll(/['"]([^'"]+)['"]/g)) {
                out.add(s[1]!.replace(/^\.\//, '').replaceAll('\\', '/'));
            }
        }
        return [...out].sort();
    } catch {
        return [];
    }
}

let lazyTs: typeof TS | null | undefined;
function loadTs(): typeof TS | null {
    if (lazyTs !== undefined) return lazyTs;
    try { return (lazyTs = require('typescript') as typeof TS); }
    catch { return (lazyTs = null); }
}

function referencesRepoRoot(node: TS.Node, sf: TS.SourceFile, repoVars: ReadonlySet<string>): boolean {
    const ts = loadTs()!;
    const text = node.getText(sf);
    if (text.includes('.practice')) return false;
    if (REPO_ANCHOR.test(text)) return true;
    let found = false;
    const walk = (n: TS.Node) => {
        if (found) return;
        if (ts.isStringLiteralLike(n) && REPO_REL_DIR_RE.test(n.text)) { found = true; return; }
        if (repoVars.size && tsIsRepoVar(n, repoVars)) { found = true; return; }
        n.forEachChild(walk);
    };
    walk(node);
    return found;
}

function tsIsRepoVar(node: TS.Node, repoVars: ReadonlySet<string>): boolean {
    const ts = loadTs()!;
    if (!ts.isIdentifier(node) || !repoVars.has(node.text)) return false;
    const p = node.parent;
    return !(ts.isPropertyAccessExpression(p) && p.name === node);
}

/** True when a file scans repo files outside its named imports/paths; excludes temp-dir and string-literal fixtures. */
export function scansRepoFiles(file: string, text: string): boolean {
    if (!SCANS.test(text)) return false;
    const ts = loadTs();
    if (!ts) return true;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    let usesTemp = false, hasCatalog = false;
    const repoVars = new Set<string>(), scanNodes: TS.Node[] = [], helperFns = new Set<string>(), callArgNodes = new Map<string, TS.Node[]>();
    const varDecls: { name: string; init: TS.Expression }[] = [];
    const visit = (node: TS.Node) => {
        if (ts.isIdentifier(node)) {
            if (node.text === 'mkdtempSync' || node.text === 'tmpdir') usesTemp = true;
            if (node.text === 'aioCatalog' || node.text === 'benchCoverage') hasCatalog = true;
        }
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const initKind = node.initializer.kind;
            if (initKind !== ts.SyntaxKind.StringLiteral && initKind !== ts.SyntaxKind.NumericLiteral && initKind !== ts.SyntaxKind.TrueKeyword && initKind !== ts.SyntaxKind.FalseKeyword) {
                const init = text.slice(node.initializer.pos, node.initializer.end);
                if (!/\b(?:tmpdir|mkdtempSync)\b|\.practice/.test(init)) {
                    varDecls.push({ name: node.name.text, init: node.initializer });
                    if (REPO_ANCHOR.test(init)) repoVars.add(node.name.text);
                }
            }
        }
        if (ts.isCallExpression(node)) {
            const callee = node.expression.getText(sf);
            if (callee === 'readdirSync' || callee.endsWith('.readdirSync') || callee === 'readdir' || callee.endsWith('.readdir')) {
                scanNodes.push(node.arguments[0] ?? node);
            } else if (node.arguments.some(a => ts.isStringLiteralLike(a) && a.text === 'ls-files')) scanNodes.push(node);
            else if (ts.isIdentifier(node.expression)) {
                const list = callArgNodes.get(node.expression.text) ?? [];
                for (const a of node.arguments) list.push(a);
                callArgNodes.set(node.expression.text, list);
            }
        }
        if (ts.isNewExpression(node) && node.expression.getText(sf) === 'Glob') {
            scanNodes.push(node.parent ?? node);
        }
        if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && /\breaddir(?:Sync)?\b|\bnew\s+Glob\b/.test(text.slice(node.pos, node.end))) {
            const name = ts.isFunctionDeclaration(node) ? node.name?.text : ts.isIdentifier(node.name) ? node.name.text : undefined;
            if (name) helperFns.add(name);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    // Propagate repo-derived variables transitively (e.g. `const scriptsDir = join(root, 'scripts')`).
    for (let changed = true; changed;) {
        changed = false;
        for (const decl of varDecls) {
            if (!repoVars.has(decl.name) && referencesRepoRoot(decl.init, sf, repoVars)) {
                repoVars.add(decl.name);
                changed = true;
            }
        }
    }
    if (hasCatalog) return true;
    if (!scanNodes.length) return false;
    if (!usesTemp) return true;
    for (const node of scanNodes) if (referencesRepoRoot(node, sf, repoVars)) return true;
    for (const fn of helperFns) for (const arg of callArgNodes.get(fn) ?? []) if (referencesRepoRoot(arg, sf, repoVars)) return true;
    return false;
}

const RE_REL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"](\.{1,2}(?:\/[^'"]*)?)['"]/g;
const RE_NEW_URL = /new\s+URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
const RE_QUOTED_PATH = /['"`]((?:\.\/)?(?:scripts|packages|tools|knowledge|docs|research|fleet|patches|\.github)\/[\w\-./]+\.(?:tsx?|[cm]?js|json|md|html|css|wasm|pack|rs2|ya?ml|pin))['"`]/g;
const RE_ROOT_QUOTED = /['"`](AGENTS\.md|GLOSSARY\.md|rs-sdk\.pin|package\.json|tsconfig\.json|bunfig\.toml)['"`]/g;
const RE_JOIN_CALL = /\b(?:join|resolve)\s*\(([^)\n]{1,220})\)/g;
const RE_TRACKED_EXT = /\.(?:tsx?|[cm]?js|json|md|html|css|wasm|pack|rs2|ya?ml|pin)$/;
const REPO_TOP_DIRS = new Set(['scripts', 'packages', 'tools', 'knowledge', 'docs', 'research', 'fleet', 'patches', '.github']);

const RE_CODE_EXT_STRIP = /\.(?:[cm]?js|tsx?)$/;
const RE_JOIN_PART_QUOTE = /['"]([^'"]+)['"]/g;
const normSlash = (s: string) => (s.includes('\\') ? s.replaceAll('\\', '/') : s);
const CANDIDATE_SUFFIXES = ['.ts', '.tsx', '.mjs', '.cjs', '.js', '.json'] as const;
const INDEX_SUFFIXES = ['/index.ts', '/index.tsx', '/index.mjs', '/index.js'] as const;

function referencesFromText(
    file: string,
    text: string,
    base: string,
    exists: (absPath: string) => boolean,
    knownTargets?: ReadonlySet<string>,
): string[] {
    const out = new Set<string>();
    const fileDir = dirname(file);
    const hasKnown = knownTargets !== undefined && knownTargets.size > 0;
    const probe = (candidate: string): boolean => {
        if (hasKnown && knownTargets.has(candidate)) { out.add(candidate); return true; }
        if (exists(resolve(base, candidate))) { out.add(candidate); return true; }
        return false;
    };
    const add = (rawPath: string) => {
        let path = normSlash(rawPath);
        if (path.startsWith('./')) path = path.slice(2);
        if (!path || path.startsWith('../') || path === '..') return;
        const hasExt = RE_TRACKED_EXT.test(path);
        if (hasExt && probe(path)) return;
        const stem = hasExt ? path.replace(RE_CODE_EXT_STRIP, '') : path;
        for (let i = 0; i < CANDIDATE_SUFFIXES.length; i++) {
            const candidate = stem + CANDIDATE_SUFFIXES[i]!;
            if (candidate !== path && probe(candidate)) return;
        }
        for (let i = 0; i < INDEX_SUFFIXES.length; i++) {
            if (probe(path + INDEX_SUFFIXES[i]!)) return;
        }
    };
    if (text.includes('from') || text.includes('import') || text.includes('require')) {
        RE_REL_IMPORT.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RE_REL_IMPORT.exec(text)) !== null) add(join(fileDir, m[1]!));
    }
    if (text.includes('URL(')) {
        RE_NEW_URL.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RE_NEW_URL.exec(text)) !== null) add(join(fileDir, m[1]!));
    }
    if (text.includes('/') && text.includes('.')) {
        RE_QUOTED_PATH.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RE_QUOTED_PATH.exec(text)) !== null) add(m[1]!);
    }
    if (text.includes('.md') || text.includes('.pin') || text.includes('.json') || text.includes('.toml')) {
        RE_ROOT_QUOTED.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RE_ROOT_QUOTED.exec(text)) !== null) add(m[1]!);
    }
    if (text.includes('join(') || text.includes('resolve(')) {
        RE_JOIN_CALL.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RE_JOIN_CALL.exec(text)) !== null) {
            const args = m[1]!;
            if (!args.includes("'") && !args.includes('"')) continue;
            const parts: string[] = [];
            RE_JOIN_PART_QUOTE.lastIndex = 0;
            let s: RegExpExecArray | null;
            while ((s = RE_JOIN_PART_QUOTE.exec(args)) !== null) parts.push(s[1]!);
            if (!parts.length) continue;
            // Match repo-rooted multi-arg paths like join(root, 'research', 'hiscores-live.json')
            for (let start = 0; start < parts.length; start++) {
                if (REPO_TOP_DIRS.has(parts[start]!)) {
                    add(join(...parts.slice(start)));
                    break;
                }
            }
            // Match relative multi-arg paths from import.meta.dir / __dirname (e.g. join(import.meta.dir, '..', 'file.json'))
            if (parts[0]!.startsWith('.') || args.includes('import.meta.dir') || args.includes('__dirname')) {
                add(join(fileDir, ...parts));
            }
        }
    }
    return [...out];
}

// The repo files one file can reach in one step: a relative import, or a quoted repo path (a worker that a test
// starts as a subprocess, a JSON file it reads).
export function references(file: string, base = root): string[] {
    const text = readFileSync(resolve(base, file), 'utf8');
    return referencesFromText(file, text, base, existsSync);
}

// The test files to run first for each changed file: the test itself, else the tests that import or name it, else the
// tests one file further away. The files that `affectedTests` adds because they scan whole folders stay out.
export function nearestTests(tests: readonly string[], changed: readonly string[], base = root): Map<string, string[]> {
    const out = new Map<string, string[]>(), direct = new Map(tests.map(t => [t, references(t, base)]));
    const further = new Map<string, readonly string[]>();
    const refs = (file: string) => {
        if (!further.has(file)) further.set(file, /\.(?:tsx?|[cm]?js)$/.test(file) ? references(file, base) : []);
        return further.get(file)!;
    };
    for (const file of changed) {
        if (direct.has(file)) { out.set(file, [file]); continue; }
        const near = tests.filter(t => direct.get(t)!.includes(file));
        out.set(file, near.length ? near : tests.filter(t => direct.get(t)!.some(f => refs(f).includes(file))));
    }
    return out;
}

// The test files that a change to `changed` can reach: the test changed, it reaches a changed file through
// `references`, or it (or an imported helper) scans files it does not name. `null` means every test, because a wide
// file or bunfig preload (or a transitive dependency of a preload) changed.
export function affectedTests(tests: readonly string[], changed: readonly string[], base = root): string[] | null {
    const normChanged = changed.map(f => f.replaceAll('\\', '/').replace(/^\.\//, ''));
    const preloads = new Set(bunfigPreloads(base));
    if (normChanged.some(f => WIDE.test(f) || preloads.has(f))) return null;
    const hit = new Set(normChanged), steps = new Map<string, string[]>(), reaches = new Map<string, boolean>();
    const textCache = new Map<string, string | null>();
    const existsCache = new Map<string, boolean>();
    const scansCache = new Map<string, boolean>();
    const readCached = (f: string): string | null => {
        if (textCache.has(f)) return textCache.get(f)!;
        let text: string | null = null;
        try { text = readFileSync(resolve(base, f), 'utf8'); } catch { text = null; }
        textCache.set(f, text);
        return text;
    };
    const existsCached = (absPath: string): boolean => {
        const cached = existsCache.get(absPath);
        if (cached !== undefined) return cached;
        const yes = existsSync(absPath);
        existsCache.set(absPath, yes);
        return yes;
    };
    const scansCached = (f: string): boolean => {
        const cached = scansCache.get(f);
        if (cached !== undefined) return cached;
        const text = readCached(f);
        const yes = text !== null && /\.(?:tsx?|[cm]?js)$/.test(f) ? scansRepoFiles(f, text) : false;
        scansCache.set(f, yes);
        return yes;
    };
    const step = (f: string) => {
        let r = steps.get(f);
        if (!r) {
            const text = readCached(f);
            r = text === null ? [] : referencesFromText(f, text, base, existsCached, hit);
            steps.set(f, r);
        }
        return r;
    };
    // A false result found below a cut cycle can still be true through the cut ancestor, so it is not cached.
    // A traversal ends at its first true result, so a file that one traversal finished as false stays false in it;
    // when the whole traversal gives false, every file it finished is false for good.
    let cuts = 0;
    const done = new Set<string>();
    const reach = (f: string, path: Set<string>, checkScans = true): boolean => {
        if (hit.has(f)) return true;
        if (checkScans) {
            const known = reaches.get(f);
            if (known !== undefined) return known;
        }
        if (path.has(f) || (checkScans && done.has(f))) { cuts++; return false; }
        path.add(f);
        const before = cuts;
        // Propagate repo-scanning helpers transitively across the dependency closure (BUG-T5).
        const yes = (checkScans && scansCached(f)) || step(f).some(next => reach(next, path, checkScans));
        path.delete(f);
        if (checkScans && !yes) done.add(f);
        if (checkScans && (yes || cuts === before)) reaches.set(f, yes);
        return yes;
    };
    // RT7: Any transitive dependency of a bunfig.toml preload reaches every test process -> run all tests (null).
    for (const preload of preloads) {
        if (reach(preload, new Set(), false)) return null;
    }
    const active = new Set<string>();
    return tests.filter(t => {
        if (readCached(t) === null) throw new Error(`missing test file ${t}`);
        done.clear();
        const yes = reach(t, active, true);
        if (!yes) for (const f of done) reaches.set(f, false);
        return yes;
    });
}

// The files `bun test` names in its output, each followed by its failed tests.
// The test file that a bun output line opens, or null. A line that a test's own expect diff quotes from a nested
// `bun test` child starts with `+ ` or `- ` and is not a header of this run.
export function testFileHeader(line: string): string | null {
    const named = /^(?:::group::)?([^\s+\-|][^\s]*\.test\.tsx?):$/.exec(line.trim());
    return named ? named[1]!.replaceAll('\\', '/') : null;
}

export function failedFiles(output: string): string[] {
    const failed = new Set<string>();
    let file: string | null = null;
    for (const line of output.split(/\r?\n/)) {
        const named = testFileHeader(line);
        if (named) file = named;
        else if (line.startsWith('(fail)') && file) failed.add(file);
    }
    return [...failed];
}

// A test with no limit of its own gets 20 s, not the default 5 s: beside other shards a test that takes 3 s alone
// can take 6 s, and that is load, not a hang.
export async function runShard(files: string[]): Promise<{ code: number; output: string; unknownFailure: boolean; unknownFailedFiles: string[] }> {
    if (process.platform === 'win32' && files.length > 1) {
        let code = 0, output = '', unknownFailure = false;
        const unknownFailedFiles: string[] = [];
        const batch = process.env.WINDOWS_HEADLESS_TESTS === 'true' && !!process.env.TEST_SHARDS_JUNIT
            && WINDOWS_BATCH.every(file => files.includes(file)) && auditedBatch(root);
        for (const file of files) {
            const grouped = batch && WINDOWS_BATCH.includes(file);
            if (grouped && file !== WINDOWS_BATCH[0]) continue;
            const result = grouped ? await runProcess(WINDOWS_BATCH, true) : await runProcess([file]);
            if (result.code !== 0) code = 1;
            unknownFailure ||= result.unknownFailure;
            unknownFailedFiles.push(...result.unknownFailedFiles);
            output += result.output;
        }
        return { code, output, unknownFailure, unknownFailedFiles };
    }
    return runProcess(files);
}

// Git for Windows' cmd/ and bin/ launchers spawn an extra wrapper process on every git call.
// Prefer the same installation's direct mingw64 binary for child test processes on Windows x64.
export function windowsDirectGitEnv(
    env: NodeJS.ProcessEnv,
    launcher: string | null,
    installed: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
    const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH');
    if (!key || !launcher || !/[\\/]Git[\\/](?:cmd|bin)[\\/]git\.exe$/i.test(launcher)) return env;
    const bin = win32.join(win32.dirname(launcher), '..', 'mingw64', 'bin');
    if (!installed(win32.join(bin, 'git.exe'))) return env;
    const current = env[key] ?? '';
    if (current.toLowerCase().startsWith(bin.toLowerCase() + ';')) return env;
    return { ...env, [key]: bin + ';' + current };
}

let cachedDirectGit: { pathKey: string; pathVal: string; bin: string | null } | undefined;
function shardProcessEnv(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    if (process.platform !== 'win32' || process.arch !== 'x64') return env;
    const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH');
    if (!pathKey) return env;
    const pathVal = env[pathKey] ?? '';
    if (!cachedDirectGit || cachedDirectGit.pathKey !== pathKey || cachedDirectGit.pathVal !== pathVal) {
        const resolved = windowsDirectGitEnv(env, Bun.which('git'));
        const nextVal = resolved[pathKey] ?? '';
        cachedDirectGit = { pathKey, pathVal, bin: nextVal !== pathVal ? nextVal.slice(0, nextVal.indexOf(';')) : null };
    }
    return cachedDirectGit.bin ? { ...env, [pathKey]: cachedDirectGit.bin + ';' + pathVal } : env;
}

// A test process over its limit hangs: the longest file has a cap of 140 s (tools/test-budget.json). Its process tree
// ends, its files run again alone, and the output names them. Without a limit the job ends at its own limit and names none.
export const hangLimitMs = (files: number) => 240_000 + 12_000 * Math.max(0, files - 1);
const PIPE_GRACE_MS = 5_000;

/** Runs `cmd` with its output as text. It ends at `limitMs` (`hung`), and it does not wait for a program that a test left behind with the output pipe open (`held`). */
export async function runLimited(cmd: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; limitMs: number; graceMs?: number }): Promise<{ code: number; output: string; hung: boolean; held: boolean }> {
    const child = Bun.spawn(cmd, { cwd: opts.cwd, env: opts.env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const parts: [string, string] = ['', ''];
    const readers = [child.stdout, child.stderr].map(stream => stream.getReader());
    const read = Promise.all(readers.map(async (reader, i) => {
        const text = new TextDecoder();
        for (let r = await reader.read(); !r.done; r = await reader.read()) parts[i] += text.decode(r.value, { stream: true });
        parts[i] += text.decode();
    }));
    // `answer`, or `late` when it does not come within `ms`.
    const within = async <T>(answer: Promise<T>, ms: number, late: T): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try { return await Promise.race([answer, new Promise<T>(done => { timer = setTimeout(done, ms, late); })]); } finally { clearTimeout(timer); }
    };
    const graceMs = opts.graceMs ?? PIPE_GRACE_MS;
    let code = await within<number | null>(child.exited, opts.limitMs, null);
    const hung = code === null;
    if (hung) {
        await killTree(child.pid);
        code = await within<number | null>(child.exited, graceMs, null) || 1;
    }
    const held = await within(read.then(() => false), graceMs, true);
    if (held) for (const reader of readers) void reader.cancel().catch(() => {});
    return { code: code ?? 1, output: parts[0] + parts[1], hung, held };
}

async function runProcess(files: string[], isolated = false) {
    const junit = process.env.TEST_SHARDS_JUNIT;
    if (junit) mkdirSync(dirname(resolve(root, junit)), { recursive: true });
    const name = junit ? `${junit}-${process.pid}-${++runs}` : '';
    const t0 = performance.now();
    const runtime = process.env.WINDOWS_HEADLESS_TESTS === 'true' ? ['--no-install'] : [];
    const ran = await runLimited(['bun', ...runtime, 'test', ...(isolated ? ['--isolate'] : []), '--timeout', '20000', ...(junit ? ['--reporter=junit', `--reporter-outfile=${name}.xml`] : []), ...files.map(f => `./${f}`)], { cwd: root, env: shardProcessEnv(), limitMs: hangLimitMs(files.length) });
    // JUnit times leave out process start and imports: the process's wall time goes beside it (tools/test-times.ts).
    const elapsed = performance.now() - t0;
    if (junit) writeFileSync(resolve(root, `${name}.json`), JSON.stringify({ files, wallMs: isolated ? Math.ceil(elapsed) : Math.round(elapsed), ...(isolated && { isolated }) }));
    const note = ran.hung ? `\ntest-shards: HUNG ${files.join(' ')}: no end after ${hangLimitMs(files.length) / 1000} s, so its process was stopped\n`
        : ran.held ? `\ntest-shards: ${files.join(' ')} left a program that holds the output pipe\n` : '';
    const code = ran.code, output = ran.output + note;
    if (ran.hung) return { code, output, unknownFailure: true, unknownFailedFiles: files };
    if (isolated) {
        const xml = resolve(root, `${name}.xml`);
        if (code || !existsSync(xml) || !completeBatch(readFileSync(xml, 'utf8'))) {
            // The ordinary retry queue runs every member in a separate process.
            return { code: 1, output: output + '\nIncomplete isolated batch, retrying each file alone\n', unknownFailure: true, unknownFailedFiles: files };
        }
    }
    return { code, output, ...shardFailure(files, code, output) };
}

// The failures of a shard that its `(fail)` lines do not name. bun prints `# Unhandled error between tests` for a file
// that throws outside a test (a broken import, a top-level throw) and counts it in its ` N error` summary, with no
// `(fail)` line. Each such block belongs to the file header above it, and that file runs again alone. An error under
// no header, or more errors in the summary than blocks, cannot be placed, so every file of the shard runs again alone.
// A shard that exits non-zero with no failure named at all is an unknown failure; with one file, that file is named.
export function shardFailure(files: readonly string[], code: number, output: string): { unknownFailure: boolean; unknownFailedFiles: string[] } {
    if (code === 0) return { unknownFailure: false, unknownFailedFiles: [] };
    const errored = new Set<string>();
    let file: string | null = null, blocks = 0, unplaced = false, counted = 0;
    for (const line of output.split(/\r?\n/)) {
        const text = line.trim();
        const named = testFileHeader(line);
        if (named) file = named;
        else if (text === '# Unhandled error between tests') { blocks++; if (file) errored.add(file); else unplaced = true; }
        else { const summary = /^(\d+) errors?$/.exec(text); if (summary) counted = Number(summary[1]); }
    }
    if (unplaced || counted > blocks) return { unknownFailure: true, unknownFailedFiles: [...files] };
    if (errored.size) return { unknownFailure: true, unknownFailedFiles: files.length === 1 ? [files[0]!] : [...errored] };
    const unknownFailure = !failedFiles(output).length;
    return { unknownFailure, unknownFailedFiles: unknownFailure && files.length === 1 ? [files[0]!] : [] };
}

export function parsePorcelainPaths(raw: string): string[] {
    const out: string[] = [];
    const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') && s.length >= 2 ? s.slice(1, -1) : s);
    for (const line of raw.split(/\r?\n/)) {
        if (line.length < 4) continue;
        const pathPart = line.slice(3);
        const arrow = pathPart.indexOf(' -> ');
        if (arrow >= 0) {
            // Keep both the old (removed) path and new path so tests importing the old path are still selected (BUG-T1).
            const oldPath = unquote(pathPart.slice(0, arrow)).replaceAll('\\', '/');
            const newPath = unquote(pathPart.slice(arrow + 4)).replaceAll('\\', '/');
            if (oldPath) out.push(oldPath);
            if (newPath && newPath !== oldPath) out.push(newPath);
        } else {
            const p = unquote(pathPart).replaceAll('\\', '/');
            if (p) out.push(p);
        }
    }
    return out;
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: bun tools/test-shards.ts [--shards n] [--changed <git ref> [--list]] [--part i/n] <folder>...');
        process.exit(0);
    }
    const listAt = argv.indexOf('--list'), list = listAt >= 0;
    if (list) argv.splice(listAt, 1);
    const at = argv.indexOf('--shards');
    const count = at >= 0 ? Number(argv.splice(at, 2)[1]) : 12;
    const refAt = argv.indexOf('--changed');
    const changedRef = refAt >= 0 ? argv.splice(refAt, 2)[1] : undefined;
    if (refAt >= 0 && !changedRef) throw new Error('--changed needs a git ref');
    if (list && !changedRef) throw new Error('--list needs --changed <git ref>');
    if (list && !argv.length) argv.push('./packages', './scripts', './tools');
    const partAt = argv.indexOf('--part');
    const part = partAt >= 0 ? parsePart(argv.splice(partAt, 2)[1]) : undefined;
    if (!Number.isSafeInteger(count) || count < 1 || !argv.length) throw new Error('usage: bun tools/test-shards.ts [--shards n] [--changed <ref>] [--part i/n] <folder>...');
    const files: string[] = [];
    for (const folder of argv) {
        for await (const f of new Glob('**/*.test.{ts,tsx}').scan({ cwd: resolve(root, folder) })) {
            const path = `${folder.replace(/^\.\//, '').replace(/\/$/, '')}/${f.replaceAll('\\', '/')}`;
            if (!path.includes('node_modules/')) files.push(path);
        }
    }
    files.sort();
    const total = files.length;
    const from = argv.indexOf('--changed');
    if (from >= 0) throw new Error('--changed must come before the folders');
    if (changedRef) {
        const gitRaw = (...args: string[]) => Bun.spawnSync(['git', '-C', root, ...args], { stdout: 'pipe', stderr: 'pipe', windowsHide: true }).stdout.toString();
        const mergeBase = gitRaw('merge-base', changedRef, 'HEAD').trim();
        if (!mergeBase) throw new Error(`--changed: no merge base with ${changedRef}`);
        const changed = [...new Set([
            ...gitRaw('diff', '--name-only', '--no-renames', mergeBase, 'HEAD').trim().split(/\r?\n/),
            // A worktree holds the SDK patch as edits inside vendor/rs-sdk: only a moved commit of it is a change.
            ...parsePorcelainPaths(gitRaw('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=dirty')),
        ])].filter(Boolean).map(f => f.replaceAll('\\', '/'));
        if (list) {
            const near = nearestTests(files, changed), alone = [...near].filter(([, tests]) => !tests.length).map(([file]) => file);
            for (const file of [...new Set([...near.values()].flat())].sort()) console.log(`./${file}`);
            if (alone.length) console.log(`test-shards: no test imports or names ${alone.join(', ')}`);
            process.exit(0);
        }
        const selected = affectedTests(files, changed);
        console.log(selected ? `test-shards: ${changed.length} changed files reach ${selected.length} of ${total} test files` : `test-shards: a wide file changed, so all ${total} test files run`);
        if (selected) files.splice(0, files.length, ...selected);
    }
    const start = Date.now();
    const timesFile = resolve(import.meta.dir, 'test-shards.times.json');
    const seconds = timesFor(existsSync(timesFile) ? JSON.parse(readFileSync(timesFile, 'utf8')) : {}, process.platform);
    if (part) {
        const mine = partFiles(files, part, seconds);
        console.log(`test-shards: part ${part.index} of ${part.count}: ${mine.length} of ${files.length} test files`);
        files.splice(0, files.length, ...mine);
    }
    // Both CPU and memory constrain the same requested upper bound; one process remains possible below the floor.
    const free = freeGB(), floor = floorGB(root), cpu = cpuCapacity(), memory = unitsThatFit(count, TEST_SHARD_GB, free, floor);
    const shards = shardCount(count, free, floor, cpu);
    const serial = process.platform === 'win32' && part && windowsPoolPart(files);
    const dedicated = process.platform === 'win32' && part && !serial && windowsDedicatedChecksPart(files);
    if (serial) {
        process.env.FLEET_CLAIM_SLOTS = String(shards);
    }
    if (shards < count) console.log(`test-shards: ${shards} shards in place of ${count}: CPU capacity ${cpu}, memory allows ${memory} (${free.toFixed(1)} GiB free, ${floor} GiB floor; tools/heavy-admission.ts)`);
    // Pool heads own every admitted slot alone; the dedicated compiler/Git checks part runs its first check alone, then
    // the others in up to 2 shards to avoid startup retries.
    const work = serial || dedicated ? [] : shard(files, shards, seconds);
    const order = part && process.platform === 'win32' ? groupWindowsBatch(staggerWindowsStarts(work, seconds)) : work;
    const results = !files.length
        ? []
        : serial
            ? await runWindowsPoolPart(files, runShard, shards, seconds)
            : dedicated
                ? await runWindowsPoolPart(files, runShard, Math.min(shards, 2), seconds)
                : await Promise.all(order.map(runShard));
    for (const r of results) process.stdout.write(r.output);
    const again = [...new Set(results.filter(r => r.code !== 0).flatMap(r => [...failedFiles(r.output), ...r.unknownFailedFiles]))];
    const unknown = results.some(r => r.unknownFailure && !r.unknownFailedFiles.length);
    let failed = unknown ? ['a shard exited with an error and named no failed test'] : [];
    for (const file of again) {
        const r = await runShard([file]);
        process.stdout.write(`\n--- alone: ${file}\n${r.output}`);
        if (r.code !== 0) failed.push(file);
    }
    console.log(`\ntest-shards: ${files.length} files in ${serial || dedicated ? results.length : order.length} shards, ${again.length} run again alone, ${failed.length} failed, ${Math.round((Date.now() - start) / 1000)} s`);
    if (failed.length) { console.log(`failed: ${failed.join(', ')}`); process.exit(1); }
}

// Runs the test files of the given folders in several `bun test` processes at once and prints each shard's output.
// Usage: bun tools/test-shards.ts [--shards n] [--changed <git ref>] [--part i/n] <folder>...   (12 shards when not given)
// The number of shards is n at most, capped by CPU capacity and memory above the floor (tools/heavy-admission.ts).
// --changed runs only the test files that a change since <git ref> can reach (affectedTests below).
// --part i/n runs part i of n of the files (partFiles below): CI runs the parts on n runners at once.
// TEST_SHARDS_JUNIT=<path prefix> also writes a JUnit file for each shard, to measure the time of each file.
// Windows runs each file in a fresh process inside its shard. Bun 1.3.14's cached sync-spawn clock can otherwise
// spend a child's timeout on idle time in another file. The shard count still bounds concurrent processes.
// A file that fails in a shard runs once more alone: a test that fails only beside other processes then passes,
// and a real failure fails twice and is reported. A file that throws outside a test runs alone too (shardFailure).
import { Glob } from 'bun';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type TS from 'typescript';
import { TEST_SHARD_GB, cpuCapacity, floorGB, freeGB, unitsThatFit } from './heavy-admission';

const root = resolve(import.meta.dir, '..');
let runs = 0;

// Longest file first, each into the shard with the least time so far: the slow files spread out and the shards end
// near the same time. Every file carries a 0.25 s floor (startup/import cost) and ties break by file count so
// fast 0-second files distribute evenly instead of piling into one runner.
const MIN_FILE_COST_S = 0.25;
export function shard(items: readonly string[], count: number, seconds: Readonly<Record<string, number>> = {}): string[][] {
    const out = Array.from({ length: Math.max(1, Math.min(count, items.length || 1)) }, () => ({ files: [] as string[], total: 0 }));
    const cost = (f: string) => Math.max(MIN_FILE_COST_S, seconds[f] ?? 1);
    for (const file of [...items].sort((a, b) => cost(b) - cost(a) || a.localeCompare(b))) {
        const least = out.reduce((best, s) => (s.total < best.total || (s.total === best.total && s.files.length < best.files.length) ? s : best));
        least.files.push(file);
        least.total += cost(file);
    }
    return out.map(s => s.files);
}

// `--part i/n`: the files of part i of n, by the same time-balanced split as the shards, so n runners that each run one
// part run every file once. The split reads only the file list and the times file, so each runner gets the same parts.
export type Part = { index: number; count: number };
export function parsePart(text: string | undefined): Part {
    const m = /^(\d+)\/(\d+)$/.exec(text ?? ''), index = Number(m?.[1]), count = Number(m?.[2]);
    if (!m || count < 1 || index < 1 || index > count) throw new Error(`--part needs i/n with 1 <= i <= n, not ${text}`);
    return { index, count };
}
export function partFiles(files: readonly string[], part: Part, seconds: Readonly<Record<string, number>> = {}): string[] {
    return shard(files, part.count, seconds)[part.index - 1] ?? [];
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
const WIDE = /^(package\.json|bun\.lock|bunfig\.toml|tsconfig[^/]*\.json|\.gitmodules|\.github\/|patches\/|vendor\/|tools\/test-shards|tools\/ci-gate)/;
// A test with one of these reads a set of files it does not name, so it runs for every change.
const SCANS = /readdirSync\(|new Glob\(|ls-files|aioCatalog|benchCoverage/;
const REPO_ANCHOR = /import\.meta\.(?:dir|url)|repoRoot|rootDir|contentRoot|process\.cwd\(\)/;
let lazyTs: typeof TS | null | undefined;
function loadTs(): typeof TS | null {
    if (lazyTs !== undefined) return lazyTs;
    try { return (lazyTs = require('typescript') as typeof TS); }
    catch { return (lazyTs = null); }
}

function referencesRepoRoot(node: TS.Node, sf: TS.SourceFile, repoVars: ReadonlySet<string>): boolean {
    const text = node.getText(sf);
    if (text.includes('.practice')) return false;
    if (REPO_ANCHOR.test(text)) return true;
    if (!repoVars.size) return false;
    let found = false;
    const walk = (n: TS.Node) => {
        if (found) return;
        if (tsIsRepoVar(n, repoVars)) { found = true; return; }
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

/** True when a test scans repo files outside its named imports/paths; excludes temp-dir and string-literal fixtures. */
export function scansRepoFiles(file: string, text: string): boolean {
    if (!SCANS.test(text)) return false;
    const ts = loadTs();
    if (!ts) return true;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    let usesTemp = false, hasCatalog = false;
    const repoVars = new Set<string>(), scanNodes: TS.Node[] = [], helperFns = new Set<string>(), callArgNodes = new Map<string, TS.Node[]>();
    const visit = (node: TS.Node) => {
        if (ts.isIdentifier(node)) {
            if (node.text === 'mkdtempSync' || node.text === 'tmpdir') usesTemp = true;
            if (node.text === 'aioCatalog' || node.text === 'benchCoverage') hasCatalog = true;
        }
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const init = node.initializer.getText(sf);
            if (REPO_ANCHOR.test(init) && !/\b(?:tmpdir|mkdtempSync)\b|\.practice/.test(init)) repoVars.add(node.name.text);
        }
        if (ts.isCallExpression(node)) {
            const callee = node.expression.getText(sf);
            if (callee === 'readdirSync' || callee.endsWith('.readdirSync')) scanNodes.push(node.arguments[0] ?? node);
            else if (node.arguments.some(a => ts.isStringLiteralLike(a) && a.text === 'ls-files')) scanNodes.push(node);
            else if (ts.isIdentifier(node.expression)) {
                const list = callArgNodes.get(node.expression.text) ?? [];
                for (const a of node.arguments) list.push(a);
                callArgNodes.set(node.expression.text, list);
            }
        }
        if (ts.isNewExpression(node) && node.expression.getText(sf) === 'Glob') {
            scanNodes.push(node.parent ?? node);
        }
        if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && /\breaddirSync\b|\bnew\s+Glob\b/.test(node.getText(sf))) {
            const name = ts.isFunctionDeclaration(node) ? node.name?.text : ts.isIdentifier(node.name) ? node.name.text : undefined;
            if (name) helperFns.add(name);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    if (hasCatalog) return true;
    if (!scanNodes.length) return false;
    if (!usesTemp) return true;
    for (const node of scanNodes) if (referencesRepoRoot(node, sf, repoVars)) return true;
    for (const fn of helperFns) for (const arg of callArgNodes.get(fn) ?? []) if (referencesRepoRoot(arg, sf, repoVars)) return true;
    return false;
}

const RE_REL_IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const RE_NEW_URL = /new\s+URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
const RE_QUOTED_PATH = /['"`]((?:\.\/)?(?:scripts|packages|tools|knowledge|docs|research|fleet|patches)\/[\w\-./]+\.(?:tsx?|js|json|md|html|css))['"`]/g;
const RE_TRACKED_EXT = /\.(tsx?|js|json|md|html|css)$/;

function referencesFromText(file: string, text: string, base: string, exists: (absPath: string) => boolean): string[] {
    const out = new Set<string>();
    const fileDir = dirname(file);
    const add = (path: string) => {
        const candidates = [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts')];
        for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i]!;
            if (RE_TRACKED_EXT.test(candidate) && exists(resolve(base, candidate))) {
                out.add(candidate.replaceAll('\\', '/'));
                return;
            }
        }
    };
    if (text.includes('from') || text.includes('import')) {
        for (const m of text.matchAll(RE_REL_IMPORT)) add(join(fileDir, m[1]!).replaceAll('\\', '/'));
    }
    if (text.includes('URL(')) {
        for (const m of text.matchAll(RE_NEW_URL)) add(join(fileDir, m[1]!).replaceAll('\\', '/'));
    }
    if (text.includes('/')) {
        for (const m of text.matchAll(RE_QUOTED_PATH)) add(m[1]!.replace(/^\.\//, ''));
    }
    return [...out];
}

// The repo files one file can reach in one step: a relative import, or a quoted repo path (a worker that a test
// starts as a subprocess, a JSON file it reads).
export function references(file: string, base = root): string[] {
    const text = readFileSync(resolve(base, file), 'utf8');
    return referencesFromText(file, text, base, existsSync);
}

// The test files that a change to `changed` can reach: the test changed, it reaches a changed file through
// `references`, or it scans files it does not name. `null` means every test, because a wide file changed.
export function affectedTests(tests: readonly string[], changed: readonly string[], base = root): string[] | null {
    if (changed.some(f => WIDE.test(f))) return null;
    const hit = new Set(changed), steps = new Map<string, string[]>(), reaches = new Map<string, boolean>();
    const textCache = new Map<string, string | null>();
    const existsCache = new Map<string, boolean>();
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
    const step = (f: string) => {
        let r = steps.get(f);
        if (!r) {
            const text = readCached(f);
            r = text === null ? [] : referencesFromText(f, text, base, existsCached);
            steps.set(f, r);
        }
        return r;
    };
    // A false result found below a cut cycle can still be true through the cut ancestor, so it is not cached.
    // A traversal ends at its first true result, so a file that one traversal finished as false stays false in it;
    // when the whole traversal gives false, every file it finished is false for good.
    let cuts = 0;
    const done = new Set<string>();
    const reach = (f: string, path: Set<string>): boolean => {
        if (hit.has(f)) return true;
        const known = reaches.get(f);
        if (known !== undefined) return known;
        if (path.has(f) || done.has(f)) { cuts++; return false; }
        path.add(f);
        const before = cuts;
        const yes = step(f).some(next => reach(next, path));
        path.delete(f);
        if (!yes) done.add(f);
        if (yes || cuts === before) reaches.set(f, yes);
        return yes;
    };
    const active = new Set<string>();
    return tests.filter(t => {
        done.clear();
        const yes = reach(t, active);
        if (!yes) for (const f of done) reaches.set(f, false);
        if (yes) return true;
        const text = readCached(t);
        if (text === null) throw new Error(`missing test file ${t}`);
        return scansRepoFiles(t, text);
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
        for (const file of files) {
            const result = await runShard([file]);
            if (result.code !== 0) code = 1;
            unknownFailure ||= result.unknownFailure;
            unknownFailedFiles.push(...result.unknownFailedFiles);
            output += result.output;
        }
        return { code, output, unknownFailure, unknownFailedFiles };
    }
    const junit = process.env.TEST_SHARDS_JUNIT;
    if (junit) mkdirSync(dirname(resolve(root, junit)), { recursive: true });
    const name = junit ? `${junit}-${process.pid}-${++runs}` : '';
    const t0 = performance.now();
    const child = Bun.spawn(['bun', 'test', '--timeout', '20000', ...(junit ? ['--reporter=junit', `--reporter-outfile=${name}.xml`] : []), ...files.map(f => `./${f}`)], { cwd: root, env: { ...process.env }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    // JUnit times leave out process start and imports: the process's wall time goes beside it (tools/test-times.ts).
    if (junit) writeFileSync(resolve(root, `${name}.json`), JSON.stringify({ files, wallMs: Math.round(performance.now() - t0) }));
    const output = out + err;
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
    for (const line of raw.split(/\r?\n/)) {
        if (line.length < 4) continue;
        let pathPart = line.slice(3);
        const arrow = pathPart.indexOf(' -> ');
        if (arrow >= 0) pathPart = pathPart.slice(arrow + 4);
        if (pathPart.startsWith('"') && pathPart.endsWith('"') && pathPart.length >= 2) {
            pathPart = pathPart.slice(1, -1);
        }
        if (pathPart) out.push(pathPart.replaceAll('\\', '/'));
    }
    return out;
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: bun tools/test-shards.ts [--shards n] [--changed <git ref>] [--part i/n] <folder>...');
        process.exit(0);
    }
    const at = argv.indexOf('--shards');
    const count = at >= 0 ? Number(argv.splice(at, 2)[1]) : 12;
    const refAt = argv.indexOf('--changed');
    const changedRef = refAt >= 0 ? argv.splice(refAt, 2)[1] : undefined;
    if (refAt >= 0 && !changedRef) throw new Error('--changed needs a git ref');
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
            ...gitRaw('diff', '--name-only', mergeBase, 'HEAD').trim().split(/\r?\n/),
            ...parsePorcelainPaths(gitRaw('status', '--porcelain', '--untracked-files=all')),
        ])].filter(Boolean).map(f => f.replaceAll('\\', '/'));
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
    if (shards < count) console.log(`test-shards: ${shards} shards in place of ${count}: CPU capacity ${cpu}, memory allows ${memory} (${free.toFixed(1)} GiB free, ${floor} GiB floor; tools/heavy-admission.ts)`);
    const results = files.length ? await Promise.all(shard(files, shards, seconds).map(runShard)) : [];
    for (const r of results) process.stdout.write(r.output);
    const again = [...new Set(results.filter(r => r.code !== 0).flatMap(r => [...failedFiles(r.output), ...r.unknownFailedFiles]))];
    const unknown = results.some(r => r.unknownFailure && !r.unknownFailedFiles.length);
    let failed = unknown ? ['a shard exited with an error and named no failed test'] : [];
    for (const file of again) {
        const r = await runShard([file]);
        process.stdout.write(`\n--- alone: ${file}\n${r.output}`);
        if (r.code !== 0) failed.push(file);
    }
    console.log(`\ntest-shards: ${files.length} files in ${shards} shards, ${again.length} run again alone, ${failed.length} failed, ${Math.round((Date.now() - start) / 1000)} s`);
    if (failed.length) { console.log(`failed: ${failed.join(', ')}`); process.exit(1); }
}

// Release closure discovery: relative runtime imports, data path literals, and top-level bunfig preloads.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import type TS from 'typescript';
import { writeAtomicFile } from '../atomic-file';
import { RELEASE_DIGEST_VERSION, runtimeImports } from '../release-digest';
import {
    codeFile, hashOnly, kind, posix, releaseDataRoots, releaseFile,
    releaseRootFiles, repoPath, root, runtimeTrees, skipped, ts, tsVersion, workerSourceRoots, type ReleaseMemo,
} from './paths';

// Directory-listing cache per ReleaseMemo: one readdirSync per visited folder replaces thousands of per-candidate
// statSync syscalls from resolveImport and literalPaths while matching statSync on symlinks and Windows case folding.
type DirMap = { exact: Map<string, 'file' | 'dir' | 'link'>; lower?: Map<string, 'file' | 'dir' | 'link'> } | null;
const WIN32 = process.platform === 'win32';
function dirListing(base: string, dir: string, memo: ReleaseMemo): DirMap {
    const key = 'dl:' + dir;
    if (memo.has(key)) return memo.get(key) as DirMap;
    if (dir !== '.' && dir !== '') {
        const parent = dirname(dir);
        if (parent !== dir && dirListing(base, parent, memo) === null) {
            memo.set(key, null);
            return null;
        }
    }
    try {
        const entries = readdirSync(dir === '.' || dir === '' ? base : join(base, dir), { withFileTypes: true });
        const exact = new Map<string, 'file' | 'dir' | 'link'>();
        const lower = WIN32 ? new Map<string, 'file' | 'dir' | 'link'>() : undefined;
        for (const e of entries) {
            const t: 'file' | 'dir' | 'link' = e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'link';
            exact.set(e.name, t);
            if (lower) lower.set(e.name.toLowerCase(), t);
        }
        const out: DirMap = { exact, lower };
        memo.set(key, out);
        return out;
    } catch {
        memo.set(key, null);
        return null;
    }
}

// One stat for each path in one call: literalPaths checks the folder of each literal again for each literal of
// a file, and a cold launch release made about half of its run time in these repeated stats.
function kindOf(base: string, p: string, memo: ReleaseMemo): 'file' | 'dir' | undefined {
    const key = 'k:' + p;
    if (memo.has(key)) return memo.get(key) as 'file' | 'dir' | undefined;
    if (!p || p === '.') {
        const k = kind(base, p); memo.set(key, k); return k;
    }
    const slash = p.lastIndexOf('/');
    const dir = slash < 0 ? '.' : p.slice(0, slash);
    const name = slash < 0 ? p : p.slice(slash + 1);
    const listing = dirListing(base, dir, memo);
    if (listing === null) { memo.set(key, undefined); return undefined; }
    const hit = listing.exact.get(name) ?? (listing.lower ? listing.lower.get(name.toLowerCase()) : undefined);
    const k = hit === undefined ? undefined : hit === 'link' ? kind(base, p) : hit;
    memo.set(key, k);
    return k;
}
function treeFiles(base: string, dir: string, memo: ReleaseMemo): string[] {
    const key = 't:' + dir; if (memo.has(key)) return memo.get(key) as string[];
    const out: string[] = [], dirs: string[] = [];
    const walk = (d: string) => {
        dirs.push(d); for (const e of readdirSync(join(base, d), { withFileTypes: true })) {
            if (skipped.has(e.name)) continue; const p = d + '/' + e.name;
            if (e.isSymbolicLink()) throw Error('no worker progress: linked release source unsupported: ' + p);
            if (e.isDirectory()) walk(p); else if (releaseFile.test(e.name) && !e.name.endsWith('.test.ts')) out.push(p);
        }
    };
    walk(dir); memo.set('dirs:' + dir, dirs); memo.set(key, out); return out;
}
// A vendor folder that this repository does not track (vendor/rs-world is a separate clone, ignored by git). When it
// is absent, its files are outside the release: no commit can change them, and this checkout cannot load them.
const untrackedVendor = (target: string) => {
    const m = /^vendor\/[^/]+/.exec(target);
    return m && !workerSourceRoots.some(r => r === m[0] || r.startsWith(m[0] + '/')) ? m[0] : undefined;
};
// Bun's relative resolution for the forms this repository uses, with the package.json a folder import reads.
function resolveImport(base: string, file: string, spec: string, memo: ReleaseMemo): string[] {
    // A query or a hash (Vite's './data.json?url') names the same file.
    const target = repoPath(base, resolve(base, dirname(file), spec.replace(/[?#].*$/, '')));
    if (!target) throw Error('no worker progress: release import outside the repository: ' + file + ' -> ' + spec);
    const vendorClone = untrackedVendor(target);
    if (vendorClone && kindOf(base, vendorClone, memo) === undefined) {
        // A clone added later changes the closure: watch the vendor folder.
        memo.set('dirs:absent:' + vendorClone, ['vendor']);
        return [];
    }
    const candidates = (t: string) => {
        const stem = t.replace(/\.(?:js|mjs|cjs|jsx)$/, '');
        return [t, ...(stem !== t ? [stem + '.ts', stem + '.tsx'] : []), ...['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.cjs', '.json'].map(x => t + x)];
    };
    const found = candidates(target).find(c => kindOf(base, c, memo) === 'file');
    if (found) return [found];
    if (kindOf(base, target, memo) === 'dir') {
        const manifest = target + '/package.json'; let main = 'index';
        if (kindOf(base, manifest, memo) === 'file') { const m = JSON.parse(readFileSync(join(base, manifest), 'utf8'))?.main; if (typeof m === 'string' && m) main = m; }
        const entry = repoPath(base, resolve(base, target, main)), inside = entry && candidates(entry).concat(entry + '/index.ts', entry + '/index.js').find(c => kindOf(base, c, memo) === 'file');
        if (inside) return kindOf(base, manifest, memo) === 'file' ? [inside, manifest] : [inside];
    }
    throw Error('no worker progress: release import unresolved: ' + file + ' -> ' + spec);
}
// Consecutive literal arguments of one call are one path: join(root,'knowledge','npcs.json') names the file, and
// join(root,'knowledge',name) names the folder. Uses TypeScript's token scanner (4-6x faster than building a full
// AST via createSourceFile while keeping exact parity on regexes, templates, contextual-keyword calls and new()).
const SK = ts.SyntaxKind;
const FIRST_CONTEXTUAL_KW = (SK as unknown as Record<string, number>).FirstContextualKeyword ?? SK.AbstractKeyword;
const LAST_CONTEXTUAL_KW = (SK as unknown as Record<string, number>).LastContextualKeyword ?? SK.OfKeyword;
const NO_REGEX_AFTER = new Set<TS.SyntaxKind>([
    SK.Identifier, SK.PrivateIdentifier, SK.NumericLiteral, SK.BigIntLiteral,
    SK.StringLiteral, SK.NoSubstitutionTemplateLiteral, SK.TemplateTail, SK.RegularExpressionLiteral,
    SK.CloseParenToken, SK.CloseBracketToken, SK.PlusPlusToken, SK.MinusMinusToken,
    SK.ThisKeyword, SK.SuperKeyword, SK.TrueKeyword, SK.FalseKeyword, SK.NullKeyword,
]);
const CALL_BEFORE_PAREN = new Set<TS.SyntaxKind>([
    SK.Identifier, SK.PrivateIdentifier, SK.CloseParenToken, SK.CloseBracketToken,
    SK.SuperKeyword, SK.ThisKeyword, SK.GreaterThanToken, SK.QuestionDotToken, SK.ExclamationToken,
]);
const NON_CALL_BEFORE_IDENT = new Set<TS.SyntaxKind>([
    SK.FunctionKeyword, SK.GetKeyword, SK.SetKeyword, SK.ClassKeyword, SK.InterfaceKeyword, SK.NewKeyword,
]);
const STMT_PAREN_BEFORE = new Set<TS.SyntaxKind>([SK.IfKeyword, SK.WhileKeyword, SK.ForKeyword, SK.WithKeyword]);
let stdScanner: TS.Scanner | undefined;
let jsxScanner: TS.Scanner | undefined;

function stringLiterals(file: string, text: string): string[] {
    const scanner = /\.tsx$/.test(file)
        ? (jsxScanner ??= ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX))
        : (stdScanner ??= ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard));
    scanner.setText(text);
    const out: string[] = [];
    type Frame = { kind: 'call' | 'paren' | 'stmtParen' | 'brace' | 'templateBrace' | 'bracket'; argTokens: number; argLit: string | null; run: string[] };
    const stack: Frame[] = [];
    const flushRun = (f: Frame) => {
        if (f.run.length > 1) out.push(f.run.join('/'));
        else if (f.run.length === 1) out.push(f.run[0]!);
        f.run.length = 0;
    };
    const finishArg = (f: Frame) => {
        if (f.argTokens === 1 && f.argLit !== null) f.run.push(f.argLit);
        else { flushRun(f); if (f.argLit !== null) out.push(f.argLit); }
        f.argTokens = 0;
        f.argLit = null;
    };
    try {
        let prevTok: TS.SyntaxKind = SK.Unknown;
        let prevPrevTok: TS.SyntaxKind = SK.Unknown;
        let tok = scanner.scan();
        while (tok !== SK.EndOfFileToken) {
            const noRegexAfterPrev = NO_REGEX_AFTER.has(prevTok) || (prevTok === SK.ExclamationToken && NO_REGEX_AFTER.has(prevPrevTok));
            if ((tok === SK.SlashToken || tok === SK.SlashEqualsToken) && !noRegexAfterPrev) tok = scanner.reScanSlashToken();
            const top = stack.length ? stack[stack.length - 1] : undefined;
            if (tok === SK.StringLiteral || tok === SK.NoSubstitutionTemplateLiteral) {
                const val = scanner.getTokenValue();
                if (top && top.kind === 'call' && top.argTokens === 0) { top.argTokens = 1; top.argLit = val; }
                else {
                    if (top && top.kind === 'call') { if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; } top.argTokens++; }
                    out.push(val);
                }
            } else if (tok === SK.TemplateHead) {
                if (top && top.kind === 'call') { if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; } top.argTokens++; }
                out.push(scanner.getTokenValue());
                stack.push({ kind: 'templateBrace', argTokens: 0, argLit: null, run: [] });
            } else if (tok === SK.OpenParenToken) {
                if (top && top.kind === 'call') { if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; } top.argTokens++; }
                const isStmtParen = STMT_PAREN_BEFORE.has(prevTok);
                const isCall = !isStmtParen
                    && (CALL_BEFORE_PAREN.has(prevTok) || (prevTok >= FIRST_CONTEXTUAL_KW && prevTok <= LAST_CONTEXTUAL_KW))
                    && !(prevTok === SK.Identifier && NON_CALL_BEFORE_IDENT.has(prevPrevTok));
                stack.push({ kind: isStmtParen ? 'stmtParen' : isCall ? 'call' : 'paren', argTokens: 0, argLit: null, run: [] });
            } else if (tok === SK.CloseParenToken) {
                if (top && (top.kind === 'call' || top.kind === 'paren' || top.kind === 'stmtParen')) {
                    if (top.kind === 'call') { finishArg(top); flushRun(top); }
                    stack.pop();
                    if (top.kind === 'stmtParen') tok = SK.SemicolonToken;
                }
            } else if (tok === SK.CommaToken) {
                if (top && top.kind === 'call') finishArg(top);
            } else if (tok === SK.OpenBraceToken) {
                if (top && top.kind === 'call') { if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; } top.argTokens++; }
                stack.push({ kind: 'brace', argTokens: 0, argLit: null, run: [] });
            } else if (tok === SK.CloseBraceToken) {
                if (top && top.kind === 'templateBrace') {
                    stack.pop();
                    tok = scanner.reScanTemplateToken(false);
                    out.push(scanner.getTokenValue());
                    if (tok === SK.TemplateMiddle) stack.push({ kind: 'templateBrace', argTokens: 0, argLit: null, run: [] });
                } else if (top && top.kind === 'brace') stack.pop();
            } else if (tok === SK.OpenBracketToken) {
                if (top && top.kind === 'call') { if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; } top.argTokens++; }
                stack.push({ kind: 'bracket', argTokens: 0, argLit: null, run: [] });
            } else if (tok === SK.CloseBracketToken) {
                if (top && top.kind === 'bracket') stack.pop();
            } else if (top && top.kind === 'call') {
                if (top.argLit !== null) { out.push(top.argLit); top.argLit = null; }
                top.argTokens++;
            }
            prevPrevTok = prevTok;
            prevTok = tok;
            tok = scanner.scan();
        }
        while (stack.length) {
            const f = stack.pop()!;
            if (f.kind === 'call') { finishArg(f); flushRun(f); }
        }
    } finally {
        scanner.setText('');
    }
    return out;
}
// A literal names a release path when, read from the file's folder or from the repository root, it is an existing
// file under releaseDataRoots or vendor (a wasm a vendored module loads), or a folder under releaseDataRoots.
// Folders count from knowledge, scripts/<dir> and packages/<pkg>/<dir>.
const pathLike = (literal: string) => literal.length <= 300 && /^[\w@.\/\\-]+$/.test(literal) && !/^[./\\]*$/.test(literal);
function literalPaths(base: string, file: string, literal: string, memo: ReleaseMemo): { path: string; dir: boolean }[] {
    if (!pathLike(literal)) return [];
    const s = posix(literal); let fromRoot = s;
    for (let next = fromRoot.replace(/^(?:\.\.?\/|\/)/, ''); next !== fromRoot; next = fromRoot.replace(/^(?:\.\.?\/|\/)/, '')) fromRoot = next;
    const out: { path: string; dir: boolean }[] = [];
    for (const p of new Set([repoPath(base, resolve(base, dirname(file), s)), repoPath(base, resolve(base, fromRoot))])) {
        if (!p) continue; const parts = p.split('/'), top = parts[0]!;
        if (!releaseDataRoots.includes(top) && top !== 'vendor') continue;
        // A literal that does not exist can become release input when created. Watch its nearest existing
        // parent too, including an empty folder that contributes no current source file.
        let parent = dirname(p);
        while (kindOf(base, parent, memo) !== 'dir' && parent !== '.') parent = dirname(parent);
        memo.set('dirs:literal:' + p, [parent]);
        const k = kindOf(base, p, memo);
        if (k === 'file' && releaseFile.test(p) && !p.endsWith('.test.ts')) out.push({ path: p, dir: false });
        else if (k === 'dir' && releaseDataRoots.includes(top) && (top === 'knowledge' || top === 'scripts' && parts.length >= 2 || top === 'packages' && parts.length >= 3)) out.push({ path: p, dir: true });
    }
    return out;
}
// The parse of a file depends only on its bytes and its extension: the runtime imports that it names and the string
// literals that can name a path. The parse is kept on disk under the hash of the bytes, as the digests are
// (revision.ts), so a pull parses only the changed files. Each call still resolves the imports and checks the
// literal paths on disk.
type ParsedLinks = { i: string[]; l: string[] };
/** Files that the closure parsed in this process. */
export const linkParses = { count: 0 };
const linkStore = (base: string) => join(base, '.practice', 'cache', 'release', 'links.json');
const linkStoreVersion = () => 'release-links-1:' + RELEASE_DIGEST_VERSION + ':typescript-' + tsVersion();
function keptLinks(base: string, memo: ReleaseMemo): Record<string, ParsedLinks> {
    let kept = memo.get('links') as Record<string, ParsedLinks> | undefined;
    if (!kept) {
        kept = {};
        try { const disk = JSON.parse(readFileSync(linkStore(base), 'utf8')); if (disk?.version === linkStoreVersion() && disk.links && typeof disk.links === 'object') kept = disk.links as Record<string, ParsedLinks>; } catch { /* no store yet */ }
        memo.set('links', kept);
    }
    return kept;
}
function parsedLinks(base: string, file: string, bytes: Buffer, memo: ReleaseMemo): ParsedLinks {
    const kept = keptLinks(base, memo), raw = createHash('sha256').update(bytes).digest('hex') + extname(file);
    memo.set('raw:' + file, raw);
    const hit = kept[raw];
    if (hit && Array.isArray(hit.i) && Array.isArray(hit.l)) return hit;
    const text = bytes.toString('utf8');
    linkParses.count++;
    // An import that the runtime erases (import type, export type, a type position) loads no file: the file it
    // names is in the release only when some other file can load it (release-digest.ts runtimeImports).
    const loaded = runtimeImports(file, text);
    const hasLocalRuntimeImport = !loaded || loaded.some(spec => spec.startsWith('.') || spec.startsWith('@rsbot/'));
    const i = hasLocalRuntimeImport
        ? ts.preProcessFile(text, true, true).importedFiles.map(f => f.fileName)
            .filter(spec => (!loaded || loaded.includes(spec)) && (spec.startsWith('.') || spec.startsWith('@rsbot/')))
        : [];
    const l = [...new Set(stringLiterals(file, text).filter(pathLike))];
    memo.set('links:added', true);
    return kept[raw] = { i, l };
}
function saveLinks(base: string, memo: ReleaseMemo): void {
    if (!memo.get('links:added')) return;
    memo.delete('links:added');
    try { writeAtomicFile(linkStore(base), JSON.stringify({ version: linkStoreVersion(), links: memo.get('links') }), { ensureDir: true }); } catch { /* the store is optional */ }
}
function fileLinks(base: string, file: string, memo: ReleaseMemo): { files: string[]; dirs: string[] } {
    const key = 'l:' + file; if (memo.has(key)) return memo.get(key) as { files: string[]; dirs: string[] };
    const parsed = parsedLinks(base, file, readFileSync(join(base, file)), memo), files: string[] = [], dirs: string[] = [];
    for (const spec of parsed.i) {
        if (spec.startsWith('.')) files.push(...resolveImport(base, file, spec, memo));
        else throw Error('no worker progress: release workspace import unsupported: ' + file + ' -> ' + spec);
    }
    if (!hashOnly.has(file)) for (const literal of parsed.l) for (const p of literalPaths(base, file, literal, memo)) {
        (p.dir ? dirs : files).push(p.path);
    }
    const links = { files, dirs }; memo.set(key, links); return links;
}
const inRuntimeTree = (p: string) => runtimeTrees.some(t => p === t || p.startsWith(t + '/'));
function bunfigPreloads(base: string, memo: ReleaseMemo): string[] {
    if (kindOf(base, 'bunfig.toml', memo) !== 'file') return [];
    memo.set('dirs:bunfig.toml', ['bunfig.toml']);
    const lines = readFileSync(join(base, 'bunfig.toml'), 'utf8').replaceAll('\r\n', '\n').split('\n'), out: string[] = [];
    let inPreload = false;
    for (const raw of lines) {
        const line = raw.replace(/#.*$/, '').trim();
        if (!line) continue;
        if (!inPreload && line.startsWith('[')) break;
        const rhs = inPreload ? line : /^preload\s*=\s*(.*)$/.exec(line)?.[1];
        if (rhs === undefined) continue;
        for (const m of rhs.matchAll(/["']([^"']+)["']/g)) {
            const spec = m[1]!, p = repoPath(base, resolve(base, spec));
            if (p && kindOf(base, p, memo) === 'file') out.push(p);
            else if (spec.startsWith('.')) throw Error('no worker progress: release preload unresolved: ' + spec);
        }
        if (!inPreload && rhs.includes('[') && !rhs.includes(']')) inPreload = true;
        else if (inPreload && rhs.includes(']')) inPreload = false;
    }
    return out;
}
const OFFLINE_KNOWLEDGE_FILES = new Set([
    'knowledge/item-sources.json',
    'knowledge/ubermouse/world.json',
    'knowledge/dbtables.json',
    'knowledge/actions.json',
    'knowledge/ladders.json',
]);

// A file in `stops` is in the release, but the files that it names are not added through it.
export function releaseFiles(entries: readonly string[], base = root, memo: ReleaseMemo = new Map(), stops: ReadonlySet<string> = new Set()): string[] {
    const files = new Set<string>(releaseRootFiles), queue: string[] = [];
    const add = (p: string) => { if (!files.has(p)) { files.add(p); queue.push(p); } };
    for (const t of runtimeTrees) for (const p of treeFiles(base, t, memo)) files.add(p);
    for (const p of bunfigPreloads(base, memo)) add(p);
    for (const entry of entries) {
        const p = repoPath(base, resolve(base, entry));
        if (!p || kindOf(base, p, memo) !== 'file') throw Error('no worker progress: release entry missing: ' + entry);
        add(p);
    }
    while (queue.length) {
        const file = queue.pop()!;
        if (!codeFile.test(file) || inRuntimeTree(file) || stops.has(file)) continue;
        const links = fileLinks(base, file, memo);
        links.files.forEach(add);
        for (const dir of links.dirs) {
            const skipOffline = dir === 'knowledge' || dir.startsWith('knowledge/');
            for (const p of treeFiles(base, dir, memo)) {
                if (!(skipOffline && OFFLINE_KNOWLEDGE_FILES.has(p))) add(p);
            }
        }
    }
    saveLinks(base, memo);
    return [...files].sort();
}

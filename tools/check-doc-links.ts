// Checks Markdown links in repo docs: broken repo file links, broken heading anchors, tracked links to `.practice/`,
// backticked repo paths that do not exist, and GLOSSARY.md entries without a resolving `_Source_:` line.
// Usage: bun tools/check-doc-links.ts [--list]   exit 1 when any issue exists.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { covered } from './check-no-diary';

export type DocLinkKind = 'broken-link' | 'broken-anchor' | 'practice-link' | 'missing-path' | 'stale-path-baseline' | 'glossary-source';
export interface DocLinkIssue {
    file: string;
    line: number;
    kind: DocLinkKind;
    target: string;
    detail: string;
}

const EXTERNAL_RE = /^[a-z][a-z0-9+.-]*:/i;

// A link path with its %-escapes decoded; the raw path when it is not valid escaping.
function decodePath(path: string): string {
    try { return decodeURIComponent(path); } catch { return path; }
}

/** Computes GitHub-style heading anchors (plus explicit HTML id/name anchors) for a Markdown document. */
export function headingAnchors(markdown: string): Set<string> {
    const anchors = new Set<string>();
    const counts = new Map<string, number>();
    let fence = false;
    for (const raw of markdown.split(/\r?\n/)) {
        if (/^\s*```/.test(raw)) { fence = !fence; continue; }
        if (fence) continue;
        for (const m of raw.matchAll(/<a\s+[^>]*(?:id|name)=["']([^"']+)["']/gi)) {
            anchors.add(m[1]!.toLowerCase());
        }
        const h = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(raw);
        if (!h) continue;
        const plain = h[1]!
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/`([^`]*)`/g, '$1')
            .replace(/[*_~]/g, '');
        const base = plain
            .trim()
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s-]/gu, '')
            .replace(/ /g, '-');
        if (!base) continue;
        const n = counts.get(base) ?? 0;
        counts.set(base, n + 1);
        anchors.add(n === 0 ? base : `${base}-${n}`);
    }
    return anchors;
}

/** Extracts inline Markdown links `[text](target)` outside fenced code blocks and inline code spans. */
export function extractLinks(markdown: string): { line: number; target: string }[] {
    const out: { line: number; target: string }[] = [];
    let fence = false;
    const lines = markdown.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        if (/^\s*```/.test(raw)) { fence = !fence; continue; }
        if (fence) continue;
        // Strip inline code spans so literal examples like `[x](y)` are ignored.
        const stripped = raw.replace(/`[^`]*`/g, ' ');
        for (const m of stripped.matchAll(/!?\[[^\]]*\]\(([^)\r\n]+)\)/g)) {
            let target = m[1]!.trim();
            // Strip optional link title: `path "title"` or `path 'title'`
            const titleMatch = /^(\S+)\s+["'].*["']$/.exec(target);
            if (titleMatch) target = titleMatch[1]!;
            if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
            if (target) out.push({ line: i + 1, target });
        }
    }
    return out;
}

// Backticked repo paths: a token in an inline code span that starts with one of this repo's top folders must exist.
// Allowed without a file: runtime state (.practice/ never matches PATH_ROOT), fleet-data branch folders, glob and
// placeholder tokens, and paths that resolve under the pinned engine tree (for example `tools/pack` in the engine).
const PATH_ROOT = /^(?:packages|scripts|tools|docs|research|knowledge|patches|fleet|\.github|\.claude|vendor\/rs-sdk)\//;
/** Folders that exist only on the `fleet-data` branch, not on `master`. */
export const BRANCH_ONLY_PREFIXES = ['fleet/vault/', 'fleet/snapshots/'];
/** Upstream trees that hold engine-relative paths named in docs. */
const ENGINE_ROOTS = ['vendor/rs-sdk', 'vendor/rs-sdk/server/engine', 'vendor/rs-sdk/server/content', 'vendor/rs-sdk/server'];
/** Research files that still name missing paths: the count may only fall. */
export const PATH_BASELINE_FILE = 'tools/doc-path-baseline.json';

/** Extracts repo-path tokens from inline code spans outside fenced blocks. Strips `:line` and `#anchor` suffixes. */
export function extractPathTokens(markdown: string): { line: number; token: string }[] {
    const out: { line: number; token: string }[] = [];
    let fence = false;
    const lines = markdown.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        if (/^\s*```/.test(raw)) { fence = !fence; continue; }
        if (fence) continue;
        for (const span of raw.matchAll(/`([^`]+)`/g)) {
            for (let t of span[1]!.split(/[\s,()=]+/)) {
                t = t.replace(/^['"[]+|['".;:\]]+$/g, '').replace(/^\.\//, '');
                if (!PATH_ROOT.test(t)) continue;
                if (/[*{}<>$|?]/.test(t)) continue;
                t = t.replace(/#.*$/, '').replace(/::.*$/, '').replace(/:\d+(?:[-:]\d+)*$/, '');
                if (t) out.push({ line: i + 1, token: t });
            }
        }
    }
    return out;
}

/** The local vendor patch that worktree setup applies on top of the pinned upstream. */
const VENDOR_PATCH = 'patches/rs-sdk-working.patch';
const patchedFiles = new Map<string, Set<string>>();
/** vendor/rs-sdk files that the vendor patch adds or changes. A checkout without the patch applied (CI) lacks them. */
function vendorPatchFiles(absRoot: string): Set<string> {
    let files = patchedFiles.get(absRoot);
    if (!files) {
        const p = resolve(absRoot, VENDOR_PATCH);
        const text = existsSync(p) ? readFileSync(p, 'utf8') : '';
        files = new Set([...text.matchAll(/^\+\+\+ b\/(.+)$/gm)].map(m => `vendor/rs-sdk/${m[1]!.trim()}`));
        patchedFiles.set(absRoot, files);
    }
    return files;
}

/** True when a backticked path token names a file or folder this repo can resolve (or an allowed non-master path). */
export function pathTokenExists(absRoot: string, token: string): boolean {
    if (BRANCH_ONLY_PREFIXES.some(p => token.startsWith(p))) return true;
    if (existsSync(resolve(absRoot, token))) return true;
    if (ENGINE_ROOTS.some(r => existsSync(resolve(absRoot, r, token)))) return true;
    const patched = vendorPatchFiles(absRoot);
    return patched.has(token) || ENGINE_ROOTS.some(r => patched.has(`${r}/${token}`));
}

/** Missing backticked paths per file. A file in the baseline passes while its missing count is at or below its entry. */
export function checkDocPaths(root: string, files: string[], baseline: Record<string, number> = {}): DocLinkIssue[] {
    const issues: DocLinkIssue[] = [];
    const absRoot = resolve(root);
    for (const absFile of files) {
        const relFile = relative(absRoot, absFile).replaceAll('\\', '/');
        const missing = extractPathTokens(readFileSync(absFile, 'utf8')).filter(t => !pathTokenExists(absRoot, t.token));
        const allowed = baseline[relFile] ?? 0;
        if (missing.length > allowed) {
            const hint = 'fix the path, or put the repository name first for a path in another repository';
            const detail = allowed ? `${missing.length} missing paths exceed ${allowed} in ${PATH_BASELINE_FILE}; ${hint}` : `missing path; ${hint}`;
            for (const m of missing) issues.push({ file: relFile, line: m.line, kind: 'missing-path', target: m.token, detail });
        } else if (missing.length < allowed) {
            issues.push({ file: relFile, line: 0, kind: 'stale-path-baseline', target: PATH_BASELINE_FILE, detail: `${missing.length} missing paths; lower the entry from ${allowed}` });
        }
    }
    for (const relFile of Object.keys(baseline)) {
        if (!existsSync(resolve(absRoot, relFile))) {
            issues.push({ file: relFile, line: 0, kind: 'stale-path-baseline', target: PATH_BASELINE_FILE, detail: 'entry names a missing file; remove it' });
        }
    }
    return issues;
}

/** Glossary entries (`**Term**:`) each need a `_Source_:` line with at least one repo path or link that resolves. */
export function checkGlossary(root: string, relFile = 'GLOSSARY.md'): DocLinkIssue[] {
    const absRoot = resolve(root);
    const absFile = resolve(absRoot, relFile);
    if (!existsSync(absFile)) return [];
    const lines = readFileSync(absFile, 'utf8').split(/\r?\n/);
    const issues: DocLinkIssue[] = [];
    let term: { name: string; line: number; source: boolean } | null = null;
    const close = () => {
        if (term && !term.source) issues.push({ file: relFile, line: term.line, kind: 'glossary-source', target: term.name, detail: 'entry has no _Source_ line' });
    };
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        const entry = /^\*\*(.+?)\*\*:\s*$/.exec(raw);
        if (entry || /^#{1,6}\s/.test(raw)) {
            close();
            term = entry ? { name: entry[1]!, line: i + 1, source: false } : null;
            continue;
        }
        if (!term || !raw.startsWith('_Source_:')) continue;
        term.source = true;
        const paths = extractPathTokens(raw).filter(t => pathTokenExists(absRoot, t.token));
        const links = extractLinks(raw).filter(l => !EXTERNAL_RE.test(l.target) && existsSync(resolve(dirname(absFile), decodePath(l.target.replace(/#.*$/, '')) || relFile)));
        if (!paths.length && !links.length) {
            issues.push({ file: relFile, line: i + 1, kind: 'glossary-source', target: term.name, detail: 'no _Source_ path or link resolves' });
        }
    }
    close();
    return issues;
}

function loadPathBaseline(absRoot: string): Record<string, number> {
    const p = resolve(absRoot, PATH_BASELINE_FILE);
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as Record<string, number> : {};
}

export function checkDocLinks(root: string): DocLinkIssue[] {
    const issues: DocLinkIssue[] = [];
    const anchorCache = new Map<string, Set<string>>();
    const getAnchors = (absPath: string): Set<string> => {
        let cached = anchorCache.get(absPath);
        if (!cached) {
            cached = headingAnchors(readFileSync(absPath, 'utf8'));
            anchorCache.set(absPath, cached);
        }
        return cached;
    };

    const absRoot = resolve(root);
    const files = covered(absRoot, '.md');
    issues.push(...checkDocPaths(absRoot, files, loadPathBaseline(absRoot)));
    issues.push(...checkGlossary(absRoot));
    for (const absFile of files) {
        const relFile = relative(absRoot, absFile).replaceAll('\\', '/');
        const dir = dirname(absFile);
        const text = readFileSync(absFile, 'utf8');
        for (const { line, target } of extractLinks(text)) {
            if (EXTERNAL_RE.test(target)) continue;
            const hashAt = target.indexOf('#');
            const rawPath = (hashAt >= 0 ? target.slice(0, hashAt) : target).trim();
            const rawAnchor = (hashAt >= 0 ? target.slice(hashAt + 1) : '').trim();

            if (!rawPath) {
                if (rawAnchor && !getAnchors(absFile).has(rawAnchor.toLowerCase())) {
                    issues.push({ file: relFile, line, kind: 'broken-anchor', target, detail: `missing anchor #${rawAnchor} in ${relFile}` });
                }
                continue;
            }

            let decodedPath = rawPath;
            try { decodedPath = decodeURIComponent(rawPath); } catch { /* keep raw */ }

            const absTarget = decodedPath.startsWith('/')
                ? resolve(absRoot, decodedPath.slice(1))
                : resolve(dir, decodedPath);
            const relTarget = relative(absRoot, absTarget).replaceAll('\\', '/');

            if (relTarget === '.practice' || relTarget.startsWith('.practice/')) {
                issues.push({ file: relFile, line, kind: 'practice-link', target, detail: `links to gitignored path ${relTarget}` });
                continue;
            }

            if (!existsSync(absTarget)) {
                issues.push({ file: relFile, line, kind: 'broken-link', target, detail: `missing file ${relTarget}` });
                continue;
            }

            if (rawAnchor && absTarget.endsWith('.md') && statSync(absTarget).isFile()) {
                if (!getAnchors(absTarget).has(rawAnchor.toLowerCase())) {
                    issues.push({ file: relFile, line, kind: 'broken-anchor', target, detail: `missing anchor #${rawAnchor} in ${relTarget}` });
                }
            }
        }
    }
    return issues;
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-doc-links.ts [--list]');
        process.exit(0);
    }
    const root = resolve(import.meta.dir, '..');
    const issues = checkDocLinks(root);
    for (const issue of issues) {
        console.log(`${issue.file}:${issue.line} [${issue.kind}] ${issue.target} (${issue.detail})`);
    }
    console.log(`check-doc-links: ${issues.length} issue(s)`);
    process.exit(issues.length ? 1 : 0);
}

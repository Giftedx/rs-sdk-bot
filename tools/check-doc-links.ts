// Checks Markdown links in repo docs: broken repo file links, broken heading anchors, and tracked links to `.practice/`.
// Usage: bun tools/check-doc-links.ts [--list]   exit 1 when any issue exists.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { covered } from './check-no-diary';

export type DocLinkKind = 'broken-link' | 'broken-anchor' | 'practice-link';
export interface DocLinkIssue {
    file: string;
    line: number;
    kind: DocLinkKind;
    target: string;
    detail: string;
}

const EXTERNAL_RE = /^[a-z][a-z0-9+.-]*:/i;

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
    for (const absFile of covered(absRoot, '.md')) {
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

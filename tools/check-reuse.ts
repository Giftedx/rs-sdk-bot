// CI check: each module that a pull request adds under packages/*/src, scripts/route, scripts/ironman-live-run or
// tools/ joins the capability registry (tools/capability-registry.ts), or the PR body says why it is new:
//   reuse: <existing path> extended                      the new file and that path import one another
//   new: <new path> differs from <existing path>: <reason>
// A failure prints the 5 nearest existing modules (by name, exports and header comment) and the matching entries.
// The added files come from the diff against the merge base, so a PR that adds no module passes.
// It also holds a ratchet: the bench cases and the tools that no other file names (tools/capabilities.ts unnamedItems)
// are listed in tools/unnamed-baseline.json, and a case or tool that is not on the list fails. A listed item that
// gains a name is a note; bun tools/check-reuse.ts --write-unnamed-baseline rewrites the list.
// Usage: bun tools/check-reuse.ts [--base <ref>] [--body-file <path>] [--write-unnamed-baseline]
//   In a pull_request run the base is the first parent of the merge commit, and the body is read live from the
//   GitHub API (PR_NUMBER, GITHUB_REPOSITORY, GH_TOKEN), so a body edit and a rerun of the job pass.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { CAPABILITIES } from './capability-registry';
import { corpusFiles, fileDoc, headerComment, rank, referencesIn, registryPaths, REPO, repoReader, search, searchDocs, sourceFiles, terms, unnamedItems, type Reader, type Unnamed } from './capabilities';

export const REUSE_SCOPES: readonly RegExp[] = [/^packages\/[^/]+\/src\//, /^scripts\/route\//, /^scripts\/ironman-live-run\//, /^tools\//];

export function inReuseScope(path: string): boolean {
    return /\.ts$/.test(path) && !/\.test\.ts$|\.d\.ts$/.test(path) && REUSE_SCOPES.some(re => re.test(path));
}

export interface BodyClaims { reuse: string[]; news: string[] }

// The `reuse:` and `new:` lines of a PR body. A line may sit in a list item, a quote or backticks.
export function parseBody(body: string): BodyClaims {
    const claims: BodyClaims = { reuse: [], news: [] };
    for (const raw of body.split(/\r?\n/)) {
        const m = /^\s*(?:[-*>]\s*)*`?(reuse|new):\s*(.+?)`?\s*$/i.exec(raw);
        if (!m) continue;
        if (m[1]!.toLowerCase() === 'reuse') {
            const r = /^`?([^\s`]+)`?\s+extended\b/i.exec(m[2]!);
            if (r) claims.reuse.push(r[1]!);
        } else claims.news.push(m[2]!);
    }
    return claims;
}

const PATH_TOKEN_RE = /[A-Za-z0-9_\-./()]+\.(?:ts|js|md|json)\b/g;

export interface Verdict { file: string; ok: boolean; by: string }

// Whether each added module in scope is named by the registry or covered by a body line.
export function judge(added: readonly string[], registry: ReadonlySet<string>, claims: BodyClaims, read: Reader): Verdict[] {
    const addedSet = new Set(added);
    const existing = (p: string) => !addedSet.has(p) && read(p) !== null;
    return added.filter(inReuseScope).map((file): Verdict => {
        if (registry.has(file)) return { file, ok: true, by: 'registry' };
        for (const p of claims.reuse) {
            if (!existing(p)) continue;
            const mine = read(file);
            if ((mine !== null && referencesIn(file, mine, read).has(p)) || referencesIn(p, read(p)!, read).has(file)) return { file, ok: true, by: `reuse: ${p}` };
        }
        for (const line of claims.news) {
            const paths: string[] = line.match(PATH_TOKEN_RE) ?? [];
            const namesFile = paths.includes(file) || paths.some(p => !p.includes('/') && p === posix.basename(file));
            const nearest = paths.find(p => p !== file && existing(p));
            const reason = line.split(':').slice(1).join(':').replace(PATH_TOKEN_RE, ' ').trim();
            if (namesFile && nearest && terms(reason).length >= 3) return { file, ok: true, by: `new: differs from ${nearest}` };
        }
        return { file, ok: false, by: '' };
    });
}

export interface Near { path: string; score: number; header: string }

// The existing modules closest to a new file by its name, exports and header comment.
export function nearestModules(file: string, read: Reader, files: readonly string[], exclude: ReadonlySet<string>, k = 5): Near[] {
    const query = terms(fileDoc(file, read(file) ?? '').text);
    const docs = files.filter(f => f !== file && !exclude.has(f)).map(f => fileDoc(f, read(f) ?? ''));
    return rank(docs, query).slice(0, k).map(h => ({ path: h.doc.key, score: Math.round(h.score * 10) / 10, header: headerComment(read(h.doc.key) ?? '').slice(0, 140) }));
}

function git(args: string[], timeout = 60_000): { ok: boolean; out: string } {
    const r = Bun.spawnSync(['git', '-C', REPO, ...args], { stdout: 'pipe', stderr: 'pipe', timeout, windowsHide: true } as Parameters<typeof Bun.spawnSync>[1]);
    return { ok: r.exitCode === 0, out: (r.stdout ?? '').toString().trim() };
}

function gh(args: string[], timeout = 20_000): string | null {
    try {
        const r = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', timeout, windowsHide: true } as Parameters<typeof Bun.spawnSync>[1]);
        return r.exitCode === 0 ? (r.stdout ?? '').toString() : null;
    } catch { return null; }
}

// The base of the diff: --base, the first parent of a pull_request merge commit (fetched when the checkout is
// shallow), or the merge base with origin/master.
export function resolveBase(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): string {
    const i = argv.indexOf('--base');
    if (i >= 0 && argv[i + 1]) return argv[i + 1]!;
    if (env.GITHUB_EVENT_NAME === 'pull_request') {
        const parents = [...git(['cat-file', '-p', 'HEAD']).out.matchAll(/^parent ([0-9a-f]{40})$/gm)].map(m => m[1]!);
        const base = parents.length === 2 ? parents[0]! : env.PR_BASE_SHA;
        if (base) {
            if (!git(['cat-file', '-e', `${base}^{commit}`]).ok) git(['fetch', '--no-tags', '--depth=1', 'origin', base]);
            return base;
        }
    }
    const mb = git(['merge-base', 'origin/master', 'HEAD']);
    if (!mb.ok) throw new Error('check-reuse: no merge base with origin/master; pass --base <ref>');
    return mb.out;
}

export function addedFiles(base: string): string[] {
    const r = git(['diff', '--name-only', '--diff-filter=A', '--find-renames', base, 'HEAD']);
    if (!r.ok) throw new Error(`check-reuse: git diff ${base} HEAD failed`);
    return r.out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

// The PR body: --body-file, the live body from the GitHub API, the event body (PR_BODY), or the body of the
// current branch's PR (gh pr view). Null when none is found.
export function prBody(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): string | null {
    const i = argv.indexOf('--body-file');
    if (i >= 0 && argv[i + 1]) return readFileSync(argv[i + 1]!, 'utf8');
    if (env.PR_NUMBER && env.GITHUB_REPOSITORY) {
        const live = gh(['api', `repos/${env.GITHUB_REPOSITORY}/pulls/${env.PR_NUMBER}`, '--jq', '.body // ""']);
        if (live !== null) return live;
    }
    if (env.PR_BODY !== undefined) return env.PR_BODY;
    if (!env.CI) return gh(['pr', 'view', '--json', 'body', '--jq', '.body // ""']);
    return null;
}

export const UNNAMED_BASELINE_FILE = 'tools/unnamed-baseline.json';

// The bench case keys (the AIO bench and the fishing cases) and the unnamed cases and tools of the repo.
export async function scanUnnamed(root = REPO): Promise<Unnamed> {
    const { benchCases } = await import('../scripts/measure/aio-bench-cases');
    const { FISHING_BENCH_CASES } = await import('../scripts/measure/fishing-bench-cases');
    const keys = [...benchCases(), ...FISHING_BENCH_CASES].map(c => c.key);
    return unnamedItems(keys, corpusFiles(root), repoReader(root));
}

// New unnamed items fail; listed items that gained a name are notes.
export function unnamedRatchet(found: Unnamed, baseline: Unnamed): { errors: string[]; notes: string[] } {
    const errors: string[] = [], notes: string[] = [];
    for (const kind of ['cases', 'tools'] as const) {
        const known = new Set(baseline[kind]), now = new Set(found[kind]);
        for (const x of found[kind]) if (!known.has(x)) errors.push(kind === 'cases'
            ? `bench case ${x} is named by no file: name it where it runs (a CI job, a bench pattern, a doc row) or delete it`
            : `tool ${x} is named by no other file: call it from the code, a workflow or a doc, or delete it`);
        for (const x of baseline[kind]) if (!now.has(x)) notes.push(`${x} is named now: bun tools/check-reuse.ts --write-unnamed-baseline drops it from ${UNNAMED_BASELINE_FILE}`);
    }
    return { errors, notes };
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log('Usage: bun tools/check-reuse.ts [--base <ref>] [--body-file <path>] [--write-unnamed-baseline]');
        process.exit(0);
    }
    const found = await scanUnnamed();
    if (argv.includes('--write-unnamed-baseline')) {
        writeFileSync(join(REPO, UNNAMED_BASELINE_FILE), `${JSON.stringify(found, null, 1)}\n`);
        console.log(`check-reuse: wrote ${UNNAMED_BASELINE_FILE} (${found.cases.length} cases, ${found.tools.length} tools)`);
        process.exit(0);
    }
    const ratchet = unnamedRatchet(found, JSON.parse(readFileSync(join(REPO, UNNAMED_BASELINE_FILE), 'utf8')) as Unnamed);
    for (const n of ratchet.notes) console.log(`check-reuse: note ${n}`);
    for (const e of ratchet.errors) console.error(`check-reuse: FAIL ${e}`);
    console.log(`check-reuse: ${found.cases.length} bench cases and ${found.tools.length} tools named by no file (${UNNAMED_BASELINE_FILE})`);
    const base = resolveBase(argv);
    const added = addedFiles(base);
    const scoped = added.filter(inReuseScope);
    if (!scoped.length) {
        console.log(`check-reuse: ${ratchet.errors.length ? 'FAIL' : 'ok'} (${added.length} added files, no new module in scope; base ${base.slice(0, 10)})`);
        process.exit(ratchet.errors.length ? 1 : 0);
    }
    const read = repoReader();
    const verdicts = judge(added, registryPaths(), parseBody(prBody(argv) ?? ''), read);
    const failed = verdicts.filter(v => !v.ok);
    for (const v of verdicts.filter(v => v.ok)) console.log(`check-reuse: ok ${v.file} (${v.by})`);
    if (!failed.length) {
        console.log(`check-reuse: ${ratchet.errors.length ? 'FAIL' : 'ok'} (${scoped.length} new modules, each joins the registry or the PR body names why)`);
        process.exit(ratchet.errors.length ? 1 : 0);
    }
    const files = sourceFiles();
    const docs = searchDocs(REPO, read, files);
    const addedSet = new Set(added);
    for (const v of failed) {
        console.error(`check-reuse: FAIL ${v.file} is a new module that no entry of tools/capability-registry.ts names.`);
        console.error('  Extend the nearest module, name the file in the entry it serves, or add a PR body line:');
        console.error('    reuse: <existing path> extended                       (the new file and that path import one another)');
        console.error(`    new: ${v.file} differs from <nearest path>: <reason>`);
        console.error('  Nearest existing modules:');
        for (const n of nearestModules(v.file, read, files, addedSet)) console.error(`    ${n.path} (${n.score}) ${n.header}`);
        const entries = search(terms(fileDoc(v.file, read(v.file) ?? '').text).join(' '), docs).entries.slice(0, 3);
        for (const h of entries) {
            const e = CAPABILITIES.find(c => c.id === h.doc.key)!;
            console.error(`  Entry ${e.id} ${e.title}: bun tools/brief.ts ${e.id}`);
        }
    }
    console.error(`check-reuse: ${failed.length} of ${scoped.length} new modules need a registry entry or a reuse:/new: line (base ${base.slice(0, 10)})`);
    process.exit(1);
}

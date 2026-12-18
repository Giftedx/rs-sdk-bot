// The computed view of the capability registry (tools/capability-registry.ts): which places of each entry the code
// serves, the files that use its modules, the copies of a parallel job, a ranked search over the entries, the owner
// words, the task map and the header comment of every source file, and the generated tables of the plan.
// Usage:
//   bun tools/capabilities.ts            one line for each entry: places served and not served, copies
//   bun tools/capabilities.ts --write    rewrite the generated tables of docs/plans/joined-plan.md
//   bun tools/capabilities.ts --check    exit 1 when the generated tables are not current
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { CAPABILITIES, SYNONYM_GROUPS, type Capability, type ScopePlace } from './capability-registry';

export const REPO = resolve(import.meta.dir, '..');
// The registry and this file hold the patterns as text, so the copy count skips them.
export const REGISTRY_FILES = ['tools/capability-registry.ts', 'tools/capabilities.ts'] as const;
export type Reader = (rel: string) => string | null;

// A reader of repository files by their posix path, with a cache. A missing file reads as null.
export function repoReader(root = REPO): Reader {
    const cache = new Map<string, string | null>();
    return (rel) => {
        if (!cache.has(rel)) {
            const abs = join(root, rel);
            cache.set(rel, existsSync(abs) ? readFileSync(abs, 'utf8') : null);
        }
        return cache.get(rel)!;
    };
}

// Source files that code search and the copy count read: .ts and .js under packages/, scripts/ and tools/, without
// tests, type declarations and node_modules.
export const SOURCE_ROOTS = ['packages', 'scripts', 'tools'] as const;
export function sourceFiles(root = REPO, roots: readonly string[] = SOURCE_ROOTS): string[] {
    const out: string[] = [];
    const walk = (rel: string) => {
        const abs = join(root, rel);
        if (!existsSync(abs)) return;
        for (const e of readdirSync(abs, { withFileTypes: true })) {
            if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
            const child = `${rel}/${e.name}`;
            if (e.isDirectory()) walk(child);
            else if (/\.(ts|js)$/.test(e.name) && !/\.test\.ts$|\.d\.ts$/.test(e.name)) out.push(child);
        }
    };
    for (const r of roots) walk(r);
    return out.sort();
}

// Code with block comments and line comments removed. A line comment starts at a line start or after white space, so
// the // of a URL stays.
export function codeOnly(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bmock\.module\s*\(\s*)['"`](\.{1,2}\/[^'"`]+)['"`]/g;
const PATH_RE = /\b(?:packages|scripts|tools)\/[A-Za-z0-9_\-./]+\.(?:ts|js)\b/g;

const IMPORT_STMT_RE = /\bimport\s+(?:type\s+)?([\w$*{}\s,]+?)\s+from\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const REEXPORT_RE = /\bexport\s+(?:type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*['"](\.{1,2}\/[^'"]+)['"]/g;

// The file that an import specifier of `from` names: the path itself, <path>.ts or <path>/index.ts.
function resolveSpec(from: string, spec: string, read?: Reader): string[] {
    const target = posix.normalize(posix.join(posix.dirname(from), spec));
    if (/\.(ts|js)$/.test(target)) return [target];
    const options = [`${target}.ts`, `${target}/index.ts`];
    const found = read ? options.find(o => read(o) !== null) : undefined;
    return found ? [found] : options;
}

// The names of an import clause (`{ a, b as c }` gives a and b), or null for a default or namespace import.
function importedNames(clause: string): Set<string> | null {
    const braces = /\{([^}]*)\}/.exec(clause);
    if (!braces || /^\s*[\w$]+\s*,|\*/.test(clause.replace(/\{[^}]*\}/, ''))) return null;
    return new Set(braces[1]!.split(',').map(s => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim()).filter(Boolean));
}

const exportCache = new WeakMap<Reader, Map<string, string[]>>();
function exportsOf(file: string, read: Reader): string[] {
    let cache = exportCache.get(read);
    if (!cache) exportCache.set(read, cache = new Map());
    let names = cache.get(file);
    if (!names) cache.set(file, names = exportNames(read(file) ?? ''));
    return names;
}

// The modules behind a barrel file that hold one of `names` (all of them when `names` is null), through
// `export ... from` lines, up to three barrels deep.
function throughBarrels(file: string, names: Set<string> | null, read: Reader, out: Set<string>, depth = 0): void {
    if (depth > 3) return;
    const text = read(file);
    if (text === null) return;
    for (const m of codeOnly(text).matchAll(REEXPORT_RE)) {
        const [target] = resolveSpec(file, m[2]!, read);
        if (!target || out.has(target)) continue;
        let next: Set<string> | null = null;
        if (m[1]!.startsWith('*')) {
            if (names && !exportsOf(target, read).some(n => names.has(n))) continue;
            next = names;
        } else {
            const pairs = m[1]!.slice(1, -1).split(',').map(s => s.trim().replace(/^type\s+/, '').split(/\s+as\s+/).map(x => x.trim())).filter(p => p[0]);
            const hit = names ? pairs.filter(p => names.has(p[1] ?? p[0]!)) : pairs;
            if (!hit.length) continue;
            next = new Set(hit.map(p => p[0]!));
        }
        out.add(target);
        throughBarrels(target, next, read, out, depth + 1);
    }
}

// The repository files that the code of `rel` imports or names by path. With a reader, an import from a barrel also
// counts the modules behind it that export an imported name.
const refCache = new WeakMap<Reader, Map<string, Set<string>>>();
export function referencesIn(rel: string, text: string, read?: Reader): Set<string> {
    const cache = read ? refCache.get(read) ?? new Map<string, Set<string>>() : null;
    if (read && cache && !refCache.has(read)) refCache.set(read, cache);
    const hit = cache?.get(rel);
    if (hit) return hit;
    const out = new Set<string>();
    cache?.set(rel, out);
    const code = codeOnly(text);
    for (const m of code.matchAll(IMPORT_RE)) for (const t of resolveSpec(rel, m[1]!, read)) out.add(t);
    if (read) {
        for (const m of code.matchAll(IMPORT_STMT_RE)) {
            const [target] = resolveSpec(rel, m[2]!, read);
            if (target) throughBarrels(target, importedNames(m[1]!), read, out);
        }
    }
    for (const m of code.matchAll(PATH_RE)) out.add(m[0]);
    return out;
}

export interface PlaceStatus { place: ScopePlace; served: boolean; missing: string[] }

// A place is served when every one of its files holds `match`, or else uses a module of `via` (default: the entry's).
export function placeStatus(entry: Capability, place: ScopePlace, read: Reader = repoReader()): PlaceStatus {
    const missing = place.files.filter(f => read(f) === null);
    if (missing.length) return { place, served: false, missing };
    const via = new Set(place.via ?? entry.modules);
    const served = place.files.every(f => {
        const text = read(f)!;
        if (place.match) return new RegExp(place.match).test(text);
        for (const r of referencesIn(f, text, read)) if (via.has(r)) return true;
        return false;
    });
    return { place, served, missing };
}

export interface EntryStatus { entry: Capability; served: PlaceStatus[]; unserved: PlaceStatus[] }
export function entryStatus(entry: Capability, read: Reader = repoReader()): EntryStatus {
    const all = entry.places.map(p => placeStatus(entry, p, read));
    return { entry, served: all.filter(s => s.served), unserved: all.filter(s => !s.served) };
}

// The source files, other than its modules, that use a module of the entry.
export function consumers(entry: Capability, files: readonly string[], read: Reader = repoReader()): string[] {
    const mods = new Set(entry.modules);
    return files.filter(f => {
        if (mods.has(f)) return false;
        const text = read(f);
        if (text === null) return false;
        for (const r of referencesIn(f, text, read)) if (mods.has(r)) return true;
        return false;
    });
}

// The copies of a parallel job: each member that exists (and holds its symbol), and each other source file that
// holds the detect pattern.
export function parallelCopies(entry: Capability, files: readonly string[], read: Reader = repoReader()): string[] {
    const c = entry.copies;
    if (!c) return [];
    const where: string[] = [];
    for (const m of c.members) {
        const text = read(m.path);
        if (text === null || (m.symbol && !new RegExp(m.symbol).test(text))) continue;
        where.push(m.path);
    }
    if (c.detect) {
        const re = new RegExp(c.detect);
        const skip = new Set([...c.members.map(m => m.path), ...REGISTRY_FILES]);
        for (const f of files) if (!skip.has(f) && re.test(read(f) ?? '')) where.push(f);
    }
    return where;
}

// Every repository path that an entry names: modules, place files and copy members.
export function registryPaths(entries: readonly Capability[] = CAPABILITIES): Set<string> {
    const out = new Set<string>();
    for (const e of entries) {
        for (const m of e.modules) out.add(m);
        for (const p of e.places) for (const f of p.files) out.add(f);
        for (const m of e.copies?.members ?? []) out.add(m.path);
    }
    return out;
}

// --- Search -------------------------------------------------------------------------------------------------------

const STOP = new Set(('a an and are as at be by do does for from go has have in into is it its of on or our so that the their them then '
    + 'there these this to too up we what when where which while with all any each every across thing things it\'s should could would '
    + 'can will more most other same how use used using not no new one two').split(' '));

// A light stemmer: plurals, -ing, -ed, a doubled last consonant and a final e, so "spotters", "contested" and
// "resources" meet "spotter", "contest" and "resource".
export function stem(word: string): string {
    let w = word.toLowerCase();
    if (w.length <= 3) return w;
    if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
    else if (w.endsWith('sses')) w = w.slice(0, -2);
    else if (/(ch|sh|x|z)es$/.test(w)) w = w.slice(0, -2);
    else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
    if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
    else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
    if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
    if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
    return w;
}

// The stemmed words of a text: split at non-letters and at camelCase joins, lower case, no stop words.
export function terms(text: string): string[] {
    return text.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/)
        .map(w => w.toLowerCase()).filter(w => w.length > 1 && !STOP.has(w)).map(stem);
}

const GROUPS: readonly Set<string>[] = SYNONYM_GROUPS.map(g => new Set(g.flatMap(terms)));
// A query term with the stems of its synonym groups.
export function expand(term: string): Set<string> {
    const out = new Set([term]);
    for (const g of GROUPS) if (g.has(term)) for (const s of g) out.add(s);
    return out;
}

export type DocKind = 'entry' | 'owner-words' | 'task-map' | 'file';
export interface SearchDoc { kind: DocKind; key: string; text: string; tokens?: Set<string> }
export interface Hit { doc: SearchDoc; matched: number; score: number }

// OR ranking: a doc that holds a query term (or a synonym, at half weight) scores the term's rarity. Docs sort by the
// number of query terms they hold, then by score. A doc with no query term is left out.
export function rank(docs: SearchDoc[], query: readonly string[]): Hit[] {
    const qs = [...new Set(query)];
    if (!qs.length) return [];
    for (const d of docs) d.tokens ??= new Set(terms(d.text));
    const groups = qs.map(expand);
    const df = groups.map(g => docs.filter(d => [...g].some(s => d.tokens!.has(s))).length);
    const hits: Hit[] = [];
    for (const d of docs) {
        let matched = 0, score = 0;
        qs.forEach((q, i) => {
            const idf = Math.log(1 + docs.length / (1 + df[i]!));
            if (d.tokens!.has(q)) { matched++; score += idf; }
            else if ([...groups[i]!].some(s => d.tokens!.has(s))) { matched++; score += idf / 2; }
        });
        if (matched) hits.push({ doc: d, matched, score });
    }
    return hits.sort((a, b) => b.matched - a.matched || b.score - a.score || (a.doc.key < b.doc.key ? -1 : 1));
}

// The header comment of a source file: the comment lines at its top, before the first line of code.
export function headerComment(text: string): string {
    const out: string[] = [];
    let block = false;
    for (const raw of text.split(/\r?\n/)) {
        const l = raw.trim();
        if (block) { out.push(l.replace(/\*\/.*$/, '').replace(/^\*\s?/, '')); if (l.includes('*/')) block = false; continue; }
        if (!l || l.startsWith('#!')) { if (out.length) break; continue; }
        if (l.startsWith('//')) { out.push(l.replace(/^\/\/\s?/, '')); continue; }
        if (l.startsWith('/*')) { out.push(l.replace(/^\/\*+\s?/, '').replace(/\*\/.*$/, '')); block = !l.includes('*/'); continue; }
        break;
    }
    return out.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

export function exportNames(text: string): string[] {
    return [...text.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class|interface|type|enum)\s+(\w+)/g)].map(m => m[1]!);
}

export function fileDoc(rel: string, text: string): SearchDoc {
    return { kind: 'file', key: rel, text: `${rel.replace(/[/.\-_]/g, ' ')} ${headerComment(text)} ${exportNames(text).join(' ')}` };
}

export function entryText(e: Capability): string {
    const quotes = e.owner === 'code audit' ? 'code audit' : e.owner.map(q => q.words).join(' ');
    return [e.id, e.title, quotes, e.words.join(' '), e.scope, e.places.map(p => p.place).join(' '), e.modules.join(' '), e.copies?.job ?? ''].join(' ');
}

// The rows of a Markdown table under a heading: the cells of each row, without the header and separator rows.
export function tableRows(markdown: string, heading: string): string[][] {
    const lines = markdown.split(/\r?\n/);
    const start = lines.findIndex(l => /^#+\s/.test(l) && l.replace(/^#+\s*/, '').trim() === heading);
    if (start < 0) return [];
    const rows: string[][] = [];
    for (let i = start + 1; i < lines.length && !/^#+\s/.test(lines[i]!); i++) {
        const l = lines[i]!.trim();
        if (!l.startsWith('|')) { if (rows.length) break; continue; }
        if (/^\|[\s:|-]+\|$/.test(l)) continue;
        rows.push(l.slice(1, -1).split('|').map(c => c.trim()));
    }
    return rows.slice(1);
}

export const OWNER_WORDS_FILE = 'GLOSSARY.md';
export const OWNER_WORDS_HEADING = 'Owner words';
export const TASK_MAP_FILE = 'docs/script-contract.md';
export const TASK_MAP_HEADING = 'Choose and reuse';

// Every search doc: the registry entries, the owner words rows, the task map rows and each source file.
export function searchDocs(root = REPO, read: Reader = repoReader(root), files: readonly string[] = sourceFiles(root)): SearchDoc[] {
    const docs: SearchDoc[] = CAPABILITIES.map(e => ({ kind: 'entry' as const, key: e.id, text: entryText(e) }));
    const table = (file: string, heading: string, kind: DocKind) =>
        tableRows(read(file) ?? '', heading).forEach((cells, i) => docs.push({ kind, key: `${file}#${i + 1}`, text: `| ${cells.join(' | ')} |` }));
    table(OWNER_WORDS_FILE, OWNER_WORDS_HEADING, 'owner-words');
    table(TASK_MAP_FILE, TASK_MAP_HEADING, 'task-map');
    for (const f of files) docs.push(fileDoc(f, read(f) ?? ''));
    return docs;
}

export interface SearchResult { entries: Hit[]; ownerWords: Hit[]; taskMap: Hit[]; files: Hit[] }
export function search(query: string, docs: SearchDoc[] = searchDocs(), limits = { ownerWords: 5, taskMap: 5, files: 8 }): SearchResult {
    const hits = rank(docs, terms(query));
    const of = (k: DocKind) => hits.filter(h => h.doc.kind === k);
    // An entry that holds fewer query terms than the best entry is noise for a several-word query.
    const entries = of('entry');
    const best = entries[0]?.matched ?? 0;
    return {
        entries: entries.filter(h => h.matched === best || h.matched >= 2),
        ownerWords: of('owner-words').slice(0, limits.ownerWords),
        taskMap: of('task-map').slice(0, limits.taskMap),
        files: of('file').slice(0, limits.files),
    };
}

export function entryById(id: string): Capability | undefined {
    return CAPABILITIES.find(e => e.id.toLowerCase() === id.toLowerCase());
}

// --- Generated tables of the plan ---------------------------------------------------------------------------------

export const PLAN_FILE = 'docs/plans/joined-plan.md';
const BEGIN = (name: string) => `<!-- capabilities:${name} generated by bun tools/capabilities.ts --write from tools/capability-registry.ts -->`;
const END = (name: string) => `<!-- /capabilities:${name} -->`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
// A path with parentheses breaks a code span for the link check, so it becomes a relative link with %-escapes.
const pathRef = (p: string) => /[()]/.test(p)
    ? `[${posix.basename(p)}](${posix.relative(posix.dirname(PLAN_FILE), p).replace(/\(/g, '%28').replace(/\)/g, '%29')})`
    : `\`${p}\``;
const code = (paths: readonly string[]) => paths.map(pathRef).join(', ');
const placeCell = (list: PlaceStatus[]) => list.length ? list.map(s => `${s.place.place} (${code(s.place.files)})`).join('; ') : 'none';

export function renderOwnerIdeas(read: Reader = repoReader()): string {
    const rows = CAPABILITIES.filter(e => e.owner !== 'code audit').map(e => {
        const st = entryStatus(e, read);
        const words = (e.owner as readonly { words: string }[]).map(q => `"${q.words}"`).join(' / ');
        return `| ${e.id} | ${cell(words)} | ${cell(e.scope)} | ${code(e.modules)} | ${cell(placeCell(st.served))} | ${cell(placeCell(st.unserved))} | ${cell(e.next)} |`;
    });
    return [BEGIN('owner-ideas'), '| ID | Owner words | Whole scope | Modules | Serves it now | Not used yet | Next consumer |', '|---|---|---|---|---|---|---|', ...rows, END('owner-ideas')].join('\n');
}

export function renderParallelCopies(read: Reader = repoReader(), files: readonly string[] = sourceFiles()): string {
    const rows = CAPABILITIES.filter(e => e.copies).map(e => {
        const where = parallelCopies(e, files, read);
        return `| ${e.id} | ${cell(e.title)}: ${cell(e.copies!.job)} | ${where.length} | ${code(where)} | ${cell(e.next)} |`;
    });
    return [BEGIN('parallel-copies'), '| ID | Job | Copies | Where | Next |', '|---|---|---|---|---|', ...rows, END('parallel-copies')].join('\n');
}

// The plan text with each generated block replaced by its current render. A block that is missing is an error.
export function regeneratePlan(plan: string, blocks: Record<string, string>): string {
    let out = plan;
    for (const [name, body] of Object.entries(blocks)) {
        const start = out.indexOf(`<!-- capabilities:${name} `), end = out.indexOf(END(name));
        if (start < 0 || end < 0) throw new Error(`${PLAN_FILE}: no generated block ${name}`);
        out = out.slice(0, start) + body + out.slice(end + END(name).length);
    }
    return out.replace(/\r\n/g, '\n');
}

export function planBlocks(read: Reader = repoReader(), files?: readonly string[]): Record<string, string> {
    return { 'owner-ideas': renderOwnerIdeas(read), 'parallel-copies': renderParallelCopies(read, files ?? sourceFiles()) };
}

// --- One line for each entry with unserved places, for bun tools/now.ts ---------------------------------------------

export function ideaLines(read: Reader = repoReader(), max = 5): string[] {
    const open = CAPABILITIES.filter(e => e.places.length).map(e => entryStatus(e, read)).filter(s => s.unserved.length);
    const line = (s: EntryStatus) => {
        const names = s.unserved.slice(0, 2).map(u => u.place.place).join('; ');
        const more = s.unserved.length > 2 ? `; +${s.unserved.length - 2}` : '';
        return `ideas ${s.entry.id} ${s.entry.title}: ${s.unserved.length} of ${s.entry.places.length} places not served (${names}${more}); bun tools/brief.ts ${s.entry.id}`;
    };
    if (open.length <= max) return open.map(line);
    return [...open.slice(0, max - 1).map(line), `ideas ${open.length - max + 1} more entries with places not served: bun tools/capabilities.ts`];
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        console.log('Usage: bun tools/capabilities.ts [--write | --check]');
        process.exit(0);
    }
    const read = repoReader(), files = sourceFiles();
    if (args.includes('--write') || args.includes('--check')) {
        const plan = read(PLAN_FILE) ?? '';
        const next = regeneratePlan(plan, planBlocks(read, files));
        if (next === plan.replace(/\r\n/g, '\n')) { console.log(`capabilities: ${PLAN_FILE} is current`); process.exit(0); }
        if (args.includes('--check')) { console.error(`capabilities: ${PLAN_FILE} is not current; run bun tools/capabilities.ts --write`); process.exit(1); }
        writeFileSync(join(REPO, PLAN_FILE), next);
        console.log(`capabilities: wrote ${PLAN_FILE}`);
        process.exit(0);
    }
    for (const e of CAPABILITIES) {
        const st = entryStatus(e, read);
        const copies = e.copies ? ` copies ${parallelCopies(e, files, read).length}` : '';
        const places = e.places.length ? ` places ${st.served.length} served, ${st.unserved.length} not served` : '';
        console.log(`${e.id} ${e.title}:${places}${copies}; used by ${consumers(e, files, read).length} files`);
    }
}

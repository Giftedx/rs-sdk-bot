// The computed view of the capability registry (tools/capability-registry.ts): which places of each entry the code
// serves, the files that use its modules, the copies of a parallel job, a ranked search over the entries, the owner
// words, the task map and the header comment of every source file, and the generated tables of research/.
// Usage:
//   bun tools/capabilities.ts            one line for each entry: places served and not served, copies
//   bun tools/capabilities.ts --write    rewrite the generated tables of research/capability-tables.md and research/owner-requests.md
//   bun tools/capabilities.ts --check    exit 1 when the generated tables are not current
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { CAPABILITIES, SYNONYM_GROUPS, type Capability, type ScopePlace } from './capability-registry';

export const REPO = resolve(import.meta.dir, '..');
// The registry and this file hold the patterns as text, so the copy count skips them.
export const REGISTRY_FILES = ['tools/capability-registry.ts', 'tools/capability-types.ts', 'tools/capability-audit.ts', 'tools/capability-owner-ideas.ts', 'tools/capabilities.ts'] as const;
export type Reader = (rel: string) => string | null;

// A reader of repository files by their posix path, with a cache. A missing file reads as null, a folder as ''.
export function repoReader(root = REPO): Reader {
    const cache = new Map<string, string | null>();
    return (rel) => {
        if (!cache.has(rel)) {
            const abs = join(root, rel);
            cache.set(rel, !existsSync(abs) ? null : statSync(abs).isDirectory() ? '' : readFileSync(abs, 'utf8'));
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
    let out = text.includes('/*') ? text.replace(/\/\*[\s\S]*?\*\//g, '') : text;
    if (out.includes('//')) out = out.replace(/(^|\s)\/\/.*$/gm, '$1');
    return out;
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
    if (!place.files.length) return { place, served: false, missing };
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
const parallelDetectCache = new Map<string, RegExp>();
const getDetectRe = (pattern: string) => {
    let re = parallelDetectCache.get(pattern);
    if (!re) { re = new RegExp(pattern); parallelDetectCache.set(pattern, re); }
    return re;
};
export function parallelCopies(entry: Capability, files: readonly string[], read: Reader = repoReader()): string[] {
    const c = entry.copies;
    if (!c) return [];
    const where: string[] = [];
    for (const m of c.members) {
        const text = read(m.path);
        if (text === null || (m.symbol && !getDetectRe(m.symbol).test(text))) continue;
        where.push(m.path);
    }
    if (c.detect) {
        const re = getDetectRe(c.detect);
        const skip = new Set([...c.members.map(m => m.path), ...REGISTRY_FILES]);
        for (const f of files) if (!skip.has(f) && re.test(read(f) ?? '')) where.push(f);
    }
    return where;
}

const FN_LIST_PREFIX = '\\bfunction\\s+(?:';
const FN_LIST_SUFFIX = ')\\b';
const FN_IDENT_LIST_RE = /^[A-Za-z0-9_|]+$/;
const FN_NAME_SCAN_RE = /\bfunction\s+([A-Za-z_$]\w*)\b/g;

// Single-pass copy scanner across all entries with `copies`: avoids re-reading and re-testing every file per entry.
export function parallelCopiesAll(entries: readonly Capability[], files: readonly string[], read: Reader = repoReader()): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const byFnName = new Map<string, { skip: Set<string>; list: string[] }[]>();
    const otherDetectors: { re: RegExp; guard?: (text: string) => boolean; skip: Set<string>; list: string[] }[] = [];
    const regSkip = new Set<string>(REGISTRY_FILES);
    for (const entry of entries) {
        const c = entry.copies;
        if (!c) continue;
        const list: string[] = [];
        out.set(entry.id, list);
        for (const m of c.members) {
            const text = read(m.path);
            if (text === null || (m.symbol && !getDetectRe(m.symbol).test(text))) continue;
            list.push(m.path);
        }
        if (c.detect) {
            const skip = new Set(c.members.map(m => m.path));
            const raw = c.detect;
            const inner = raw.startsWith(FN_LIST_PREFIX) && raw.endsWith(FN_LIST_SUFFIX)
                ? raw.slice(FN_LIST_PREFIX.length, -FN_LIST_SUFFIX.length)
                : '';
            if (inner && FN_IDENT_LIST_RE.test(inner)) {
                const target = { skip, list };
                for (const name of inner.split('|')) {
                    let bucket = byFnName.get(name);
                    if (!bucket) { bucket = []; byFnName.set(name, bucket); }
                    bucket.push(target);
                }
            } else {
                const guard = c.detect.includes('QUEST_PREREQ') ? (t: string) => t.includes('QUEST_PREREQ')
                    : c.detect.includes('3520') ? (t: string) => t.includes('3520')
                    : c.detect.includes('isMulti|inMulti') ? (t: string) => t.includes('isMulti') || t.includes('inMulti')
                    : c.detect.includes('measuredRespawn') ? (t: string) => t.includes('potter') || t.includes('measuredRespawn')
                    : undefined;
                otherDetectors.push({ re: getDetectRe(c.detect), guard, skip, list });
            }
        }
    }
    const seenBuckets = new Set<{ skip: Set<string>; list: string[] }>();
    for (let fi = 0; fi < files.length; fi++) {
        const f = files[fi]!;
        if (regSkip.has(f)) continue;
        const text = read(f);
        if (!text) continue;
        if (byFnName.size && text.includes('function ')) {
            seenBuckets.clear();
            FN_NAME_SCAN_RE.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = FN_NAME_SCAN_RE.exec(text)) !== null) {
                const buckets = byFnName.get(m[1]!);
                if (!buckets) continue;
                for (let bi = 0; bi < buckets.length; bi++) {
                    const b = buckets[bi]!;
                    if (!b.skip.has(f) && !seenBuckets.has(b)) {
                        seenBuckets.add(b);
                        b.list.push(f);
                    }
                }
            }
        }
        for (let i = 0; i < otherDetectors.length; i++) {
            const d = otherDetectors[i]!;
            if (d.skip.has(f) || (d.guard && !d.guard(text))) continue;
            if (d.re.test(text)) d.list.push(f);
        }
    }
    return out;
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

// --- Generated tables ---------------------------------------------------------------------------------------------

export const TABLES_FILE = 'research/capability-tables.md';
// The full view of the owner ideas, beside the dashboard's request inbox.
export const OWNER_IDEAS_VIEW_FILE = 'research/owner-requests.md';
export const GENERATED_FILES = [TABLES_FILE, OWNER_IDEAS_VIEW_FILE] as const;
const BEGIN = (name: string) => `<!-- capabilities:${name} generated by bun tools/capabilities.ts --write from tools/capability-registry.ts -->`;
const END = (name: string) => `<!-- /capabilities:${name} -->`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
// A path with parentheses breaks a code span for the link check, so it becomes a relative link with %-escapes.
const pathRef = (p: string, from = TABLES_FILE) => /[()]/.test(p)
    ? `[${posix.basename(p)}](${posix.relative(posix.dirname(from), p).replace(/\(/g, '%28').replace(/\)/g, '%29')})`
    : `\`${p}\``;
const code = (paths: readonly string[], from = TABLES_FILE) => paths.map(p => pathRef(p, from)).join(', ');
const placeCell = (list: PlaceStatus[], from = TABLES_FILE) => list.length
    ? list.map(s => s.place.files.length ? `${s.place.place} (${code(s.place.files, from)})` : s.place.place).join('; ')
    : 'none';

const ownerCell = (e: Capability) => e.owner === 'code audit' ? `code audit (${e.source ?? 'no source'})` : e.owner.map(q => `"${q.words}"`).join(' / ');
const placesRow = (e: Capability, read: Reader, from = TABLES_FILE) => {
    const st = entryStatus(e, read);
    const served = [e.served, st.served.length ? placeCell(st.served, from) : ''].filter(Boolean).join('; ') || 'none';
    return `| ${e.id} | ${cell(ownerCell(e))} | ${cell(e.scope)} | ${code(e.modules, from)} | ${cell(served)} | ${cell(placeCell(st.unserved, from))} | ${cell(e.next)} |`;
};
// Entries by harm, highest first. OI-1 (the idea that started the registry, with no audit score) leads; a code audit
// entry with no harm score follows the scored ones, by its audit rank.
const harmOf = (e: Capability) => e.harm ?? (e.id === 'OI-1' ? Infinity : -1);
export const byHarm = (list: readonly Capability[]) => [...list].sort((a, b) => harmOf(b) - harmOf(a) || (a.rank ?? 999) - (b.rank ?? 999));
export const TOP_OWNER_IDEAS = 20;
const PLACES_HEAD = ['| ID | Owner words | Whole scope | Modules | Serves it now | Not used yet | Next consumer |', '|---|---|---|---|---|---|---|'];

// The first table: the TOP_OWNER_IDEAS owner ideas (OI-<n>) of most harm, the owner-word rows of the code audit (CA-<n>)
// and the duties that no controller runs (DU-<n>).
export function renderOwnerIdeas(read: Reader = repoReader()): string {
    const ideas = byHarm(CAPABILITIES.filter(e => e.id.startsWith('OI-'))).slice(0, TOP_OWNER_IDEAS);
    const rows = [...ideas, ...CAPABILITIES.filter(e => /^(CA|DU)-/.test(e.id))].map(e => placesRow(e, read));
    return [BEGIN('owner-ideas'), ...PLACES_HEAD, ...rows, END('owner-ideas')].join('\n');
}

// Every owner idea by harm, for research/owner-requests.md.
export function renderAllOwnerIdeas(read: Reader = repoReader()): string {
    const rows = byHarm(CAPABILITIES.filter(e => e.id.startsWith('OI-'))).map(e => placesRow(e, read, OWNER_IDEAS_VIEW_FILE));
    return [BEGIN('owner-ideas-all'), ...PLACES_HEAD, ...rows, END('owner-ideas-all')].join('\n');
}

// The single-place methods (SP-<n>) and the written findings that no code consumes (UF-<n>), by audit rank.
export function renderFindings(read: Reader = repoReader()): string {
    const rows = CAPABILITIES.filter(e => /^(SP|UF)-/.test(e.id)).map(e => placesRow(e, read));
    return [BEGIN('findings'), ...PLACES_HEAD, ...rows, END('findings')].join('\n');
}

export function renderParallelCopies(read: Reader = repoReader(), files: readonly string[] = sourceFiles()): string {
    const rows = CAPABILITIES.filter(e => e.copies).map(e => {
        const where = parallelCopies(e, files, read);
        return `| ${e.id} | ${cell(e.title)}: ${cell(e.copies!.job)} | ${where.length} | ${code(where)} | ${cell(e.next)} |`;
    });
    return [BEGIN('parallel-copies'), '| ID | Job | Copies | Where | Next |', '|---|---|---|---|---|', ...rows, END('parallel-copies')].join('\n');
}

// The text of a file with each generated block replaced by its current render. A block that is missing is an error.
export function regenerate(plan: string, blocks: Record<string, string>, file: string = TABLES_FILE): string {
    let out = plan;
    for (const [name, body] of Object.entries(blocks)) {
        const start = out.indexOf(`<!-- capabilities:${name} `), end = out.indexOf(END(name));
        if (start < 0 || end < 0) throw new Error(`${file}: no generated block ${name}`);
        out = out.slice(0, start) + body + out.slice(end + END(name).length);
    }
    return out.replace(/\r\n/g, '\n');
}

export function tableBlocks(read: Reader = repoReader(), files?: readonly string[]): Record<string, string> {
    return { 'owner-ideas': renderOwnerIdeas(read), findings: renderFindings(read), 'parallel-copies': renderParallelCopies(read, files ?? sourceFiles()) };
}

// The generated blocks of each generated file.
export function generatedBlocks(read: Reader = repoReader(), files?: readonly string[]): Record<string, Record<string, string>> {
    return { [TABLES_FILE]: tableBlocks(read, files), [OWNER_IDEAS_VIEW_FILE]: { 'owner-ideas-all': renderAllOwnerIdeas(read) } };
}

// --- One line for each entry with unserved places, for bun tools/now.ts ---------------------------------------------

export function ideaLines(read: Reader = repoReader(), max = 5): string[] {
    const open = byHarm(CAPABILITIES.filter(e => e.places.length)).map(e => entryStatus(e, read)).filter(s => s.unserved.length);
    const line = (s: EntryStatus) => {
        const short = (t: string) => t.length > 70 ? `${t.slice(0, 67)}...` : t;
        const names = s.unserved.slice(0, 2).map(u => short(u.place.place)).join('; ');
        const more = s.unserved.length > 2 ? `; +${s.unserved.length - 2}` : '';
        return `ideas ${s.entry.id} ${s.entry.title}: ${s.unserved.length} of ${s.entry.places.length} places not served (${names}${more}); bun tools/brief.ts ${s.entry.id}`;
    };
    if (open.length <= max) return open.map(line);
    return [...open.slice(0, max - 1).map(line), `ideas ${open.length - max + 1} more entries with places not served: bun tools/capabilities.ts`];
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        console.log(`Prints each idea of the capability registry with the number of places that the code serves and does not serve.
Usage: bun tools/capabilities.ts [--write | --check]
  --write   writes ${GENERATED_FILES.join(' and ')} again
  --check   exits 1 when one of these files is not current`);
        process.exit(0);
    }
    const read = repoReader(), files = sourceFiles();
    if (args.includes('--write') || args.includes('--check')) {
        let stale = 0;
        for (const [file, blocks] of Object.entries(generatedBlocks(read, files))) {
            const text = read(file) ?? '';
            const next = regenerate(text, blocks, file);
            if (next === text.replace(/\r\n/g, '\n')) { console.log(`capabilities: ${file} is current`); continue; }
            if (args.includes('--check')) { console.error(`capabilities: ${file} is not current; run bun tools/capabilities.ts --write`); stale++; continue; }
            writeFileSync(join(REPO, file), next);
            console.log(`capabilities: wrote ${file}`);
        }
        process.exit(stale ? 1 : 0);
    }
    for (const e of CAPABILITIES) {
        const st = entryStatus(e, read);
        const copies = e.copies ? ` copies ${parallelCopies(e, files, read).length}` : '';
        const places = e.places.length ? ` places ${st.served.length} served, ${st.unserved.length} not served` : '';
        console.log(`${e.id} ${e.title}:${places}${copies}; used by ${consumers(e, files, read).length} files`);
    }
}

// --- Duplicate function bodies --------------------------------------------------------------------------------------

// The files that the duplicate body scan reads: non-test .ts under packages/, scripts/ and tools/, without
// scripts/generated/ and packages/dashboard/ (generated and browser code).
export function dupScanFiles(files: readonly string[]): string[] {
    return files.filter(f => f.endsWith('.ts') && !f.startsWith('scripts/generated/') && !f.startsWith('packages/dashboard/') && !REGISTRY_FILES.includes(f as typeof REGISTRY_FILES[number]));
}

// The body of each top-level function declaration of a source text, with comments and white space collapsed.
const FN_DECL_HINT_RE = /^(?:export\s+)?(?:async\s+)?function\*?\s+[\w$]+/m;
const FN_DECL_RE = /^(?:export\s+)?(?:async\s+)?function\*?\s+([\w$]+)/gm;
export function functionBodies(text: string): { name: string; body: string }[] {
    if (!text.includes('function') || !FN_DECL_HINT_RE.test(text)) return [];
    const src = codeOnly(text);
    const out: { name: string; body: string }[] = [];
    FN_DECL_RE.lastIndex = 0;
    for (const m of src.matchAll(FN_DECL_RE)) {
        let p = m.index! + m[0].length, depth = 0;
        const open = src.indexOf('(', p);
        if (open < 0) continue;
        for (p = open; p < src.length; p++) {
            const c = src[p];
            if (c === '(') depth++;
            else if (c === ')' && --depth === 0) break;
        }
        // Skip a return type: an object literal type is the first brace group after the colon.
        let q = p + 1;
        while (/\s/.test(src[q] ?? '')) q++;
        if (src[q] === ':') {
            q++;
            while (/\s/.test(src[q] ?? '')) q++;
            if (src[q] === '{') { depth = 0; for (; q < src.length; q++) { if (src[q] === '{') depth++; else if (src[q] === '}' && --depth === 0) { q++; break; } } }
        }
        const start = src.indexOf('{', q);
        if (start < 0) continue;
        depth = 0;
        let end = start;
        for (; end < src.length; end++) {
            if (src[end] === '{') depth++;
            else if (src[end] === '}' && --depth === 0) break;
        }
        out.push({ name: m[1]!, body: src.slice(start, end + 1).replace(/\s+/g, ' ').trim() });
    }
    return out;
}

const tokenOverlap = (a: string, b: string) => {
    const ta = new Set(a.split(/\W+/)), tb = new Set(b.split(/\W+/));
    let inter = 0;
    for (const x of ta) if (tb.has(x)) inter++;
    return inter / Math.max(1, Math.min(ta.size, tb.size));
};

export const DUP_BODY_MIN_CHARS = 150;
export const DUP_BODY_NEAR = 0.85;
export interface DupBodies { identical: string[]; near: string[] }

// The function names defined in two or more files with a body of DUP_BODY_MIN_CHARS or more: `identical` when two
// bodies are the same text, `near` when two share DUP_BODY_NEAR of their words (identical ones too). Each entry is
// `name: file, file`.
export function duplicateBodies(files: readonly string[], read: Reader = repoReader()): DupBodies {
    const scanList = dupScanFiles(files);
    // Pass 1: collect candidate function names without stripping comments so unique names skip codeOnly().
    const nameFiles = new Map<string, string[]>();
    const dupFiles = new Set<string>();
    const dupNames = new Set<string>();
    for (let i = 0; i < scanList.length; i++) {
        const f = scanList[i]!;
        const text = read(f);
        if (!text || text.length < DUP_BODY_MIN_CHARS || !text.includes('function')) continue;
        FN_DECL_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        let fileSeen: Set<string> | null = null;
        while ((m = FN_DECL_RE.exec(text)) !== null) {
            const name = m[1]!;
            if (fileSeen?.has(name)) continue;
            (fileSeen ??= new Set()).add(name);
            let list = nameFiles.get(name);
            if (!list) { nameFiles.set(name, [f]); continue; }
            list.push(f);
            if (list.length === 2) {
                dupNames.add(name);
                dupFiles.add(list[0]!);
            }
            dupFiles.add(f);
        }
    }
    // Pass 2: extract real comment-stripped bodies only for files that share a candidate function name.
    const byName = new Map<string, { file: string; body: string }[]>();
    for (const f of scanList) {
        if (!dupFiles.has(f)) continue;
        const seen = new Set<string>();
        for (const fn of functionBodies(read(f) ?? '')) {
            if (!dupNames.has(fn.name) || fn.body.length < DUP_BODY_MIN_CHARS || seen.has(fn.name)) continue;
            seen.add(fn.name);
            let list = byName.get(fn.name);
            if (!list) { list = []; byName.set(fn.name, list); }
            list.push({ file: f, body: fn.body });
        }
    }
    const identical: string[] = [], near: string[] = [];
    for (const [name, list] of [...byName].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (list.length < 2) continue;
        let same: string[] | null = null, close: string[] | null = null;
        for (let i = 0; i < list.length && !same; i++) for (let j = i + 1; j < list.length; j++) {
            const a = list[i]!, b = list[j]!;
            if (a.body === b.body) { same = [a.file, b.file]; close = same; break; }
            if (!close && tokenOverlap(a.body, b.body) >= DUP_BODY_NEAR) close = [a.file, b.file];
        }
        if (same) identical.push(`${name}: ${same.join(', ')}`);
        if (close) near.push(`${name}: ${close.join(', ')}`);
    }
    return { identical, near };
}

// --- Bench cases and tools that nothing names ---------------------------------------------------------------------

// The text files that can name a bench case or a tool: tracked files outside vendor/, knowledge/, node_modules/ and
// .practice/, without the ratchet baselines.
const CORPUS_EXT = /\.(?:ts|js|mjs|cjs|md|json|ya?ml|txt|sh|ps1|cmd|bat|tsv|csv|html|css|toml)$/;
// The ratchet baselines list the unnamed items, so they never name one.
// The registry and its generated blocks name the unnamed items too: a registry entry is not a caller.
const CORPUS_SKIP = new Set<string>(['tools/unnamed-baseline.json', 'tools/duplicate-bodies.json', ...REGISTRY_FILES]);
const withoutGeneratedBlocks = (text: string) => text.replace(/<!-- capabilities:([\w-]+) [\s\S]*?<!-- \/capabilities:\1 -->/g, '');
export function corpusFiles(root = REPO): string[] {
    const r = Bun.spawnSync(['git', '-C', root, 'ls-files'], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    return new TextDecoder().decode(r.stdout).split('\n').map(s => s.trim())
        .filter(f => f && CORPUS_EXT.test(f) && !/^(?:vendor|knowledge|node_modules|\.practice)\//.test(f) && !CORPUS_SKIP.has(f));
}

// Bench case definition files: a key in one of them defines the case, and does not name it.
export const isCaseDefinition = (f: string) => /^scripts\/measure\/[\w-]*cases\.ts$/.test(f) || f === 'scripts/measure/bench-case-types.ts';

// The tool folders whose files must have a consumer.
export const TOOL_DIRS = ['tools', 'tools/measure', 'scripts', 'scripts/measure', 'scripts/route', 'scripts/ironman-live-run'] as const;
export const isTool = (f: string) => /\.ts$/.test(f) && !/\.(?:test|d)\.ts$/.test(f) && (TOOL_DIRS as readonly string[]).includes(posix.dirname(f));

export interface Unnamed { cases: string[]; tools: string[] }

// A bench case is named when a file other than a case definition holds its key, its `extra:` name, or a bench
// pattern that selects it: a quoted string on a line that says bench, sweep or pattern that starts with ^ or holds a
// case key prefix (extra:, pvp:, ...), has no space and holds 3 word characters past the prefix, used as a regex with
// no lookahead. A tool is named when another file holds its path, its file name, or an
// import path that ends in its name.
export function unnamedItems(caseKeys: readonly string[], files: readonly string[], read: Reader): Unnamed {
    const tokenFiles = new Map<string, string>(); // token -> the first file, or '*' for two or more files
    const patterns = new Set<string>();
    const note = (tok: string, f: string) => {
        const had = tokenFiles.get(tok);
        if (had === undefined) tokenFiles.set(tok, f);
        else if (had !== f) tokenFiles.set(tok, '*');
    };
    for (const f of files) {
        const raw = CORPUS_SKIP.has(f) ? null : read(f);
        if (raw === null) continue;
        const text = withoutGeneratedBlocks(raw);
        const definition = isCaseDefinition(f);
        for (const raw of text.matchAll(/[\w.:\-/]+/g)) {
            const tok = raw[0].replace(/[.:\-/]+$/, '');
            if (!tok) continue;
            if (!definition) note(tok, f);
            const slash = tok.lastIndexOf('/');
            if (slash >= 0) note(`/${tok.slice(slash + 1)}`, f);
        }
        if (definition || f === 'tools/capabilities.ts') continue;
        for (const line of text.split('\n')) {
            if (!/bench|sweep|pattern/i.test(line)) continue;
            for (const q of line.matchAll(/'([^'\n]{3,200})'|"([^"\n]{3,200})"|`([^`\n]{3,200})`/g)) {
                const p = (q[1] ?? q[2] ?? q[3])!;
                if (!p.includes('(?!') && !p.includes('${') && (p.startsWith('^') || /\b[a-z][\w-]*:/.test(p))) patterns.add(p);
            }
        }
    }
    const named = new Set<string>();
    const prefixes = new Set(caseKeys.map(k => k.slice(0, k.indexOf(':') + 1)).filter(Boolean));
    for (const p of patterns) {
        const rest = [...prefixes].reduce((t, x) => t.split(x).join(''), p.replace(/^\^/, ''));
        if (/\s/.test(p) || rest.replace(/[^\w]/g, '').length < 3 || (!p.startsWith('^') && ![...prefixes].some(x => p.includes(x)))) patterns.delete(p);
    }
    for (const k of caseKeys) {
        if (tokenFiles.has(k) || (k.startsWith('extra:') && tokenFiles.has(k.slice(6)))) { named.add(k); continue; }
        // A key prefix of two or more parts names its family: skiller:cooking for skiller:cooking:wine, and
        // extra:clone-run1 for extra:clone-run1-dagger.
        const cuts = [...k.matchAll(/[:-]/g)].map(m => m.index!).filter(i => i > k.indexOf(':'));
        if (cuts.slice(k.startsWith('extra:') ? 1 : 0).some(i => tokenFiles.has(k.slice(0, i)))) named.add(k);
    }
    for (const p of patterns) {
        let re: RegExp;
        try { re = new RegExp(p); } catch { continue; }
        for (const k of caseKeys) if (!named.has(k) && re.test(k)) named.add(k);
    }
    const otherThan = (tok: string, f: string) => {
        const by = tokenFiles.get(tok);
        return by !== undefined && by !== f;
    };
    const tools = files.filter(isTool).filter(f => {
        const base = posix.basename(f), stem = base.replace(/\.ts$/, '');
        return !(otherThan(f, f) || otherThan(base, f) || otherThan(`/${base}`, f) || otherThan(`/${stem}`, f));
    });
    return { cases: caseKeys.filter(k => !named.has(k)), tools };
}

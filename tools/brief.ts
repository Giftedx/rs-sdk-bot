// The reuse block of an agent brief: the source files nearest to the owner's words, then the capability registry
// entries that match, with the places that each serves and does not serve yet (computed from the code), its modules, the
// files that use them, the parallel copies and the cheapest check. A coordinator pastes the block into every subagent
// and session brief (AGENTS.md "Several agents"), so its length has a limit. An entry ID prints the whole entry.
// Usage: bun tools/brief.ts "<owner words>" | <entry ID>
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { CAPABILITIES, type Capability } from './capability-registry';
import { consumers, entryById, entryStatus, headerComment, parallelCopies, repoReader, search, searchDocs, sourceFiles, type Reader } from './capabilities';

/** The brief of owner words stays under this many characters: each agent that gets it pays for all of it. */
export const BRIEF_MAX = 15_000;
/** The entries that a brief prints with their modules and places, then the entries that get one line. */
const FULL = 3, LINES = 12;

const list = (xs: readonly string[], max = 8) => xs.length > max ? `${xs.slice(0, max).join(', ')}, +${xs.length - max} more` : xs.join(', ') || 'none';
/** The items that fit in `max` characters (at least one), then the number of the others. */
const fit = (xs: readonly string[], max: number) => {
    let n = 1, size = xs[0]?.length ?? 0;
    while (n < xs.length && size + 2 + xs[n]!.length <= max) size += 2 + xs[n++]!.length;
    return xs.length ? xs.slice(0, n).join('; ') + (n < xs.length ? `; +${xs.length - n} more` : '') : 'none';
};

/** With `max`, the long lists of the entry share about so many characters. The lists come last, so that a cut keeps the rest. */
export function entryBlock(e: Capability, read: Reader, files: readonly string[], max = Infinity): string[] {
    const out = [`### ${e.id} ${e.title}`];
    if (e.owner === 'code audit') out.push(`Source: code audit (${e.source ?? 'no source'})`);
    else out.push(...(max === Infinity ? e.owner : e.owner.slice(0, 2)).map(q => `Owner: "${q.words}" (${q.source})`));
    out.push(`Whole scope: ${e.scope}`);
    out.push(`Modules: ${list(e.modules, 12)}`, `Cheapest check: ${e.check}`, `Next consumer: ${e.next}`);
    const st = entryStatus(e, read), place = (s: { place: { place: string; files: readonly string[] } }) => s.place.place + (s.place.files.length ? ` [${s.place.files.join(', ')}]` : '');
    if (e.places.length) {
        out.push(`Not served yet (${st.unserved.length}): ${fit(st.unserved.map(place), max * 0.4)}`);
        out.push(`Serves now (${st.served.length}): ${fit(st.served.map(place), max * 0.2)}`);
    }
    out.push(`Used by (computed): ${list(consumers(e, files, read))}`);
    if (e.copies) out.push(`Parallel copies (${e.copies.job}): ${list(parallelCopies(e, files, read), 12)}`);
    return out;
}

const RULES = [
    'Extend these files and modules to the places not served yet. Do not build a second copy.',
    'CI (tools/check-reuse.ts) fails a new module under packages/*/src, scripts/route, scripts/ironman-live-run or tools/ that',
    'no entry of tools/capability-registry.ts names, unless the PR body has `reuse: <path> extended` or',
    '`new: <path> differs from <path>: <reason>`. A known parallel copy cannot grow (PARALLEL_COPIES_RATCHET).',
];

// One read of the repository serves each brief of the same process.
const repos = new Map<string, { read: Reader; files: string[]; docs: ReturnType<typeof searchDocs> }>();
function repo(root = '') {
    let r = repos.get(root);
    if (!r) {
        const read = repoReader(root || undefined), files = sourceFiles(root || undefined);
        repos.set(root, r = { read, files, docs: searchDocs(root || undefined, read, files) });
    }
    return r;
}

export function brief(query: string, root?: string): string {
    const { read, files, docs } = repo(root), head = [`## Reuse brief: "${query}" (bun tools/brief.ts)`, ...RULES, ''];
    const byId = entryById(query.trim());
    if (byId) return [...head, ...entryBlock(byId, read, files)].join('\n');
    const hits = search(query, docs), entries = hits.entries.map(h => CAPABILITIES.find(c => c.id === h.doc.key)!);
    const near = hits.files.map(h => `- ${h.doc.key}: ${headerComment(read(h.doc.key) ?? '').slice(0, 160)}`);
    if (near.length) head.push('Nearest source files:', ...near, '');
    if (!entries.length) head.push('No registry entry matches. If the owner gave a new idea, add its entry to tools/capability-registry.ts in the first change.', '');
    const tail: string[] = [], also = entries.slice(FULL, FULL + LINES), more = entries.length - FULL - also.length;
    if (also.length) tail.push('Also near (`bun tools/brief.ts <ID>` prints one):', ...also.map(e => { const n = entryStatus(e, read).unserved.length; return `- ${e.id} ${e.title}: ${n} place${n === 1 ? '' : 's'} not served`; }));
    if (more > 0) tail.push(`- and ${more} more. Use more exact words, or bun tools/script-index.ts --capability ${query}`);
    if (also.length) tail.push('');
    if (hits.ownerWords.length) tail.push('Owner words rows (GLOSSARY.md):', ...hits.ownerWords.map(h => h.doc.text), '');
    if (hits.taskMap.length) tail.push('Task map rows (docs/script-contract.md):', ...hits.taskMap.map(h => h.doc.text));
    // The full entries share what the other parts leave of the limit.
    let left = BRIEF_MAX - [...head, ...tail].join('\n').length - 1;
    const full = entries.slice(0, FULL).flatMap((e, i, all) => {
        const room = Math.floor(left / (all.length - i)) - 2, text = entryBlock(e, read, files, room).join('\n'), end = `… (bun tools/brief.ts ${e.id})`;
        const block = text.length > room ? text.slice(0, room - end.length) + end : text;
        left -= block.length + 2;
        return [block, ''];
    });
    return [...head, ...full, ...tail].join('\n').trimEnd();
}

if (import.meta.main) {
    const q = process.argv.slice(2).join(' ').trim();
    if (!q || q === '--help' || q === '-h') {
        console.log('Prints the code and the owner ideas that already cover a task, so that an agent extends them.\nUsage: bun tools/brief.ts "<owner words>" | <entry ID>');
        process.exit(q ? 0 : 2);
    }
    console.log(brief(q));
}

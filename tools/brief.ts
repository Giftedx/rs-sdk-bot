// The reuse block of an agent brief: the capability registry entries that match the owner's words (or an entry ID),
// with the places each serves and does not serve yet (computed from the code), its modules, the files that use them,
// the parallel copies, the cheapest check and the nearest source files. A coordinator pastes the block into every
// subagent and session brief (AGENTS.md "Several agents").
// Usage: bun tools/brief.ts "<owner words>" | <entry ID>
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { CAPABILITIES, type Capability } from './capability-registry';
import { consumers, entryById, entryStatus, headerComment, parallelCopies, repoReader, search, searchDocs, sourceFiles, type Reader } from './capabilities';

const list = (xs: readonly string[], max = 8) => xs.length > max ? `${xs.slice(0, max).join(', ')}, +${xs.length - max} more` : xs.join(', ') || 'none';

export function entryBlock(e: Capability, read: Reader, files: readonly string[]): string[] {
    const out = [`### ${e.id} ${e.title}`];
    if (e.owner === 'code audit') out.push(`Source: code audit (${e.source ?? 'no source'})`);
    else for (const q of e.owner) out.push(`Owner: "${q.words}" (${q.source})`);
    out.push(`Whole scope: ${e.scope}`);
    out.push(`Modules: ${list(e.modules, 12)}`);
    const st = entryStatus(e, read);
    if (e.places.length) {
        out.push(`Serves now (${st.served.length}): ${st.served.map(s => `${s.place.place} [${s.place.files.join(', ')}]`).join('; ') || 'none'}`);
        out.push(`Not served yet (${st.unserved.length}): ${st.unserved.map(s => `${s.place.place} [${s.place.files.join(', ')}]`).join('; ') || 'none'}`);
    }
    out.push(`Used by (computed): ${list(consumers(e, files, read))}`);
    if (e.copies) out.push(`Parallel copies (${e.copies.job}): ${list(parallelCopies(e, files, read), 12)}`);
    out.push(`Cheapest check: ${e.check}`);
    out.push(`Next consumer: ${e.next}`);
    return out;
}

export function brief(query: string, root?: string): string {
    const read = repoReader(root), files = sourceFiles(root);
    const byId = entryById(query.trim());
    const result = byId ? null : search(query, searchDocs(root, read, files));
    const entries = byId ? [byId] : result!.entries.map(h => CAPABILITIES.find(c => c.id === h.doc.key)!);
    const out = [
        `## Reuse brief: "${query}" (bun tools/brief.ts)`,
        'Extend the modules below to the places not served yet; do not build a second copy. CI (tools/check-reuse.ts) fails',
        'a new module under packages/*/src, scripts/route, scripts/ironman-live-run or tools/ that no entry of',
        'tools/capability-registry.ts names, unless the PR body has `reuse: <path> extended` or `new: <path> differs from <path>: <reason>`.',
        'A known parallel copy cannot grow (tools/check-architecture.ts PARALLEL_COPIES_RATCHET).',
        '',
    ];
    if (!entries.length) out.push('No registry entry matches. If the owner gave a new idea, add its entry to tools/capability-registry.ts in the first change.', '');
    for (const e of entries) out.push(...entryBlock(e, read, files), '');
    if (result) {
        if (result.files.length) {
            out.push('Nearest source files (name, exports, header comment):');
            for (const h of result.files) out.push(`- ${h.doc.key}: ${headerComment(read(h.doc.key) ?? '').slice(0, 160)}`);
            out.push('');
        }
        if (result.ownerWords.length) out.push('Owner words rows (GLOSSARY.md):', ...result.ownerWords.map(h => h.doc.text), '');
        if (result.taskMap.length) out.push('Task map rows (docs/script-contract.md):', ...result.taskMap.map(h => h.doc.text), '');
    }
    return out.join('\n').trimEnd();
}

if (import.meta.main) {
    const q = process.argv.slice(2).join(' ').trim();
    if (!q || q === '--help' || q === '-h') {
        console.log('Usage: bun tools/brief.ts "<owner words>" | <entry ID>');
        process.exit(q ? 0 : 2);
    }
    console.log(brief(q));
}

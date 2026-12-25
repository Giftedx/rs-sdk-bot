// The types of the capability registry (tools/capability-registry.ts). The entry files import them from here, so no
// file of the registry imports another in a cycle.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
export interface OwnerQuote {
    words: string;
    source: string;
}

export interface ScopePlace {
    place: string;
    // `account` is a fact of the live fleet, and `owner` an act of the owner. Each other kind stands in a file.
    kind: 'stage-row' | 'worker' | 'need-kind' | 'account' | 'owner' | 'tool';
    // The code that handles the place. The place is served when every file uses a module of `via` (default: the
    // entry's modules), or holds `match` when the place is a config or document line.
    files: readonly string[];
    via?: readonly string[];
    match?: string;
}

// A job done in more than one place. A copy is a member file that exists (and holds `symbol` when one is given), or
// another file under packages/, scripts/ or tools/ whose text holds `detect`. The cap of each entry is in
// PARALLEL_COPIES_RATCHET of tools/check-architecture.ts and can only go down.
export interface ParallelCopies {
    job: string;
    members: readonly { path: string; symbol?: string }[];
    detect?: string;
}

export interface Capability {
    id: string;
    title: string;
    owner: readonly OwnerQuote[] | 'code audit';
    source?: string;
    words: readonly string[];
    scope: string;
    modules: readonly string[];
    places: readonly ScopePlace[];
    check: string;
    next: string;
    copies?: ParallelCopies;
    // The rank of the item in the code audit's list (Iron Man tick gain first). bun tools/now.ts shows low ranks first.
    rank?: number;
    // The harm score of the owner-ideas audit (owner repeats, days and places not served). bun tools/now.ts shows high harm first.
    harm?: number;
    // The audit's text of what serves the idea now, for an entry whose places are text.
    served?: string;
}

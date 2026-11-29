// Memoized reader and indexed map over knowledge/npcs.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Npc } from './npcs';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

let cachedNpcs: readonly Npc[] | undefined;
let cachedNpcsByDebug: ReadonlyMap<string, Npc> | undefined;

export function clearNpcsCatalogCache(): void {
    cachedNpcs = undefined;
    cachedNpcsByDebug = undefined;
}

export function loadNpcs(): readonly Npc[] {
    return cachedNpcs ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'npcs.json'), 'utf8')) as Npc[];
}

export function npcsByDebugname(): ReadonlyMap<string, Npc> {
    if (!cachedNpcsByDebug) {
        const m = new Map<string, Npc>();
        for (const n of loadNpcs()) if (!m.has(n.debugname)) m.set(n.debugname, n);
        cachedNpcsByDebug = m;
    }
    return cachedNpcsByDebug;
}

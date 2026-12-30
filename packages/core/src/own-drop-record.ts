// The items that an account put on the ground for a room that refuses them (the runes at Glarial's tombstone), kept in
// a file for the next login. The loot guard knows an own pile only from the session that dropped it (ironman-ground.ts),
// so after a lost connection the account could not take its own runes back.
//
// The guard (loot/own-kill.ts) lets a pickup with the reason OWN_DROP_BACK through only for a stack of this record: same
// account, server, tile, item and count, before the drop timer of the server ends, while it is the one pile of the item
// on the tile and no pile turned public there in view. The pile of a stranger could pass only if it had the same count
// on the same tile and the own pile was gone, in the 3 minutes of the record.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicFile } from './atomic-file';
import { sessionServer } from './localserver';
import { statusDirForServer } from './practice-paths';

export const OWN_DROP_BACK = 'own-drop-back';
/** A dropped item lies for 300 ticks of 600 ms (lootdrop_duration). The margin is the walk and the pickup. */
export const OWN_DROP_MS = 300 * 600 - 10_000;

export interface OwnDrop { at: number; x: number; z: number; level: number; items: { id: number; count: number }[] }
interface DropSession { name?: string; lifecycle?: { server?: string }; sdk?: object }

export function ownDropFile(s: DropSession): string | undefined {
    const server = sessionServer(s);
    return s.name && server ? join(statusDirForServer(server), '..', 'own-drops', `${s.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.json`) : undefined;
}

/** Keeps the drop for the next login. `at` is the wall clock before the first drop packet. */
export function keepOwnDrop(s: DropSession, drop: OwnDrop, file = ownDropFile(s)): void {
    if (file) writeAtomicFile(file, JSON.stringify(drop), { ensureDir: true });
}

export function forgetOwnDrop(s: DropSession, file = ownDropFile(s)): void {
    if (file) rmSync(file, { force: true });
}

/** The drop of an earlier login of this account, while its items can still lie on the ground. */
export function ownDropBefore(s: DropSession, now = Date.now(), file = ownDropFile(s)): OwnDrop | undefined {
    if (!file || !existsSync(file)) return undefined;
    try {
        const d = JSON.parse(readFileSync(file, 'utf8')) as OwnDrop;
        const sound = [d.at, d.x, d.z, d.level].every(Number.isSafeInteger) && Array.isArray(d.items);
        return sound && now >= d.at && now - d.at <= OWN_DROP_MS ? d : undefined;
    } catch { return undefined; }
}

/** Whether the ground holds this stack of the record: one pile of the item on the tile, with the count of the drop. */
export function isOwnDrop(drop: OwnDrop | undefined, item: { id: number; x: number; z: number }, level: number, ground: readonly { id: number; x: number; z: number; count?: number }[]): boolean {
    if (!drop || item.x !== drop.x || item.z !== drop.z || level !== drop.level) return false;
    const want = drop.items.find(i => i.id === item.id)?.count;
    const piles = ground.filter(g => g.id === item.id && g.x === item.x && g.z === item.z);
    return want !== undefined && piles.length === 1 && (piles[0]!.count ?? 1) === want;
}

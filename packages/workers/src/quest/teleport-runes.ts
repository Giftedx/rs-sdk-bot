// Whether a teleport spell can be cast from what the pack holds, the staff worn and the Magic level: every rune the
// spell costs (knowledge/teleports.json, from magic_spells.dbrow), a worn elemental staff standing in for its rune
// (magic_staff.dbrow), and the spell's level against the current Magic level (stat(magic), teleport.rs2).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { itemsById } from '../../../knowledge/src/runtime-catalog';

type Tele = { trigger?: string; runes?: { id: number; count: number; item: string }[]; requires?: { type: string; skill?: string; level?: number }[] };
type Staff = { rune: string; staffs: string[] };

const REPO_ROOT = resolve(import.meta.dir, '../../../..');
let data: { teleports: Tele[]; staffs: Staff[] } | undefined;
let teleportByTrigger: Map<string, Tele> | undefined;

const load = () => {
    if (!data) {
        data = JSON.parse(readFileSync(resolve(REPO_ROOT, 'knowledge/teleports.json'), 'utf8'));
        teleportByTrigger = new Map();
        for (const t of data!.teleports) if (t.trigger) teleportByTrigger.set(t.trigger, t);
    }
    return data!;
};
const debugname = (id: number) => itemsById().get(id)?.debugname;

// An unreadable journal leaves the spell's existing server refusal fallback in charge.
type JournalFlags = ReadonlyArray<{ name: string; state: string }> | null | undefined;
const questOpen = (quest: string, flags: JournalFlags): boolean => {
    const state = flags?.find(f => f.name.toLowerCase() === quest)?.state;
    return state !== 'not started' && state !== 'started';
};
export const isArdougneTeleportUnlocked = (flags: JournalFlags): boolean => questOpen('plague city', flags);

/** The quest that the server wants complete before the spell works (magic_teleport in the spell scripts). */
const TELEPORT_QUEST: Readonly<Record<string, string>> = {
    'magic:ardougne_teleport': 'plague city', 'magic:watchtower_teleport': 'watch tower', 'magic:trollheim_teleport': "eadgar's ruse",
};
export const isTeleportUnlocked = (comp: string, flags: JournalFlags): boolean => {
    const quest = TELEPORT_QUEST[comp];
    return quest === undefined || questOpen(quest, flags);
};

function findTeleport(comp: string, teleports?: readonly Tele[]): Tele | undefined {
    const trigger = `[if_button,${comp}]`;
    if (!teleports) {
        load();
        return teleportByTrigger!.get(trigger);
    }
    if (data && teleports === data.teleports) return teleportByTrigger!.get(trigger);
    return teleports.find(t => t.trigger === trigger);
}

// The runes a spell component costs, by item id; null for a component no teleport spell has.
export function spellRunes(comp: string, teleports?: readonly Tele[]): Record<number, number> | null {
    const t = findTeleport(comp, teleports);
    if (!t) return null;
    const out: Record<number, number> = {};
    for (const r of t.runes ?? []) out[r.id] = (out[r.id] ?? 0) + r.count;
    return out;
}

// The rune debugnames a set of worn staffs stands in for.
export function staffRunes(worn: readonly string[], staffs: readonly Staff[] = load().staffs): Set<string> {
    const out = new Set<string>();
    if (!worn.length) return out;
    for (let i = 0; i < staffs.length; i++) {
        const s = staffs[i]!;
        if (s.staffs.some(n => worn.includes(n))) out.add(s.rune);
    }
    return out;
}

let staffRuneIds: Map<number, number[]> | undefined;
// Every elemental staff of server data (magic_staff.dbrow) by item id, with the rune ids it stands in for: a combination
// staff (lava) gives two.
export function elementalStaffRunes(): ReadonlyMap<number, readonly number[]> {
    if (staffRuneIds) return staffRuneIds;
    const idOf = new Map<string, number>();
    for (const [id, item] of itemsById()) if (item.debugname) idOf.set(item.debugname, id);
    const out = new Map<number, number[]>();
    for (const s of load().staffs) {
        const rune = idOf.get(s.rune);
        if (rune === undefined) continue;
        for (const name of s.staffs) {
            const id = idOf.get(name);
            if (id === undefined) continue;
            const runes = out.get(id) ?? [];
            if (!runes.includes(rune)) runes.push(rune);
            out.set(id, runes);
        }
    }
    staffRuneIds = out;
    return out;
}

const RUNE_NAMES: Record<number, string> = { 554: 'firerune', 555: 'waterrune', 556: 'airrune', 557: 'earthrune', 563: 'lawrune' };

// The Magic level a spell needs; null for a component no teleport spell has.
export function spellLevel(comp: string, teleports?: readonly Tele[]): number | null {
    const t = findTeleport(comp, teleports);
    if (!t) return null;
    return t.requires?.find(r => r.type === 'skill' && r.skill === 'magic')?.level ?? 1;
}

// Standard teleports cannot leave with quest cargo: Monkey Madness monkey (4033) or Tourist Trap Ana in barrel (1842).
export const NO_TELEPORT_CARGO_IDS = [4033, 1842] as const;

export function hasNoTeleportCargo(count: (id: number) => number): boolean {
    return NO_TELEPORT_CARGO_IDS.some(id => count(id) > 0);
}

/** The bank rows of one cast, for a quest that starts at a bank with an empty pack. Empty when the level or a rune above `reserve` lacks. */
export function bankCastKit(comp: string, magic: number, bank: readonly { id: number; count: number }[], reserve: ReadonlyMap<number, number> = new Map()): { id: number; amount: number }[] {
    const owned = (id: number) => bank.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);
    const runes = Object.entries(spellRunes(comp) ?? {}).map(([id, amount]) => ({ id: Number(id), amount }));
    if (!runes.length || magic < (spellLevel(comp) ?? 99)) return [];
    return runes.every(r => owned(r.id) - (reserve.get(r.id) ?? 0) >= r.amount) ? runes : [];
}

/** The count of each item above the counts that a later step keeps (quest-lib keepForQuest). */
export const countAboveKeep = (count: (id: number) => number, keep?: ReadonlyMap<number, number>) => (id: number): number =>
    Math.max(0, count(id) - (keep?.get(id) ?? 0));

export function castable(
    comp: string,
    count: (id: number) => number,
    wornIds: readonly number[] = [],
    magic = 99,
    teleports?: readonly Tele[],
    staffs: readonly Staff[] = load().staffs,
): boolean {
    if (hasNoTeleportCargo(count)) return false;
    const t = findTeleport(comp, teleports);
    if (!t) return false;
    const level = t.requires?.find(r => r.type === 'skill' && r.skill === 'magic')?.level ?? 1;
    if (magic < level) return false;
    let covered: Set<string> | undefined;
    if (wornIds.length) {
        const wornNames: string[] = [];
        for (let i = 0; i < wornIds.length; i++) {
            const dn = debugname(wornIds[i]!);
            if (dn) wornNames.push(dn);
        }
        if (wornNames.length) covered = staffRunes(wornNames, staffs);
    }
    const runes: Record<number, number> = {};
    for (const r of t.runes ?? []) runes[r.id] = (runes[r.id] ?? 0) + r.count;
    for (const key in runes) {
        const id = Number(key);
        if (covered?.has(RUNE_NAMES[id] ?? '')) continue;
        if (count(id) < runes[key]!) return false;
    }
    return true;
}

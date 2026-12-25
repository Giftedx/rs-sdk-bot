// The own player's hitsplats and their types. A combat event of the bot (StateCollector damage_taken) has no hit type,
// but the client keeps one per splat slot (ClientEntity damageTypes), and poison damage has type hitmark_poison (2,
// hitmark.constant; poison.rs2 poison_damage). The client shows a splat for 70 cycles (ClientEntity.ts: damageCycles =
// loopCycle + 70), about 2.3 ticks, so the end cycle of a splat names it until its slot takes the next splat.
export const POISON_HITMARK = 2;

export interface OwnSplat { type: number; end: number }

type SplatClient = { localPlayer?: { damageTypes?: ArrayLike<number>; damageCycles?: ArrayLike<number> }; getClientCycle?: () => number };

// The splats on screen now, or null when the client gives no splat data.
export function ownSplats(client: unknown): OwnSplat[] | null {
    const c = client as SplatClient | undefined;
    const p = c?.localPlayer;
    if (!p?.damageTypes || !p.damageCycles || typeof c?.getClientCycle !== 'function') return null;
    const cycle = c.getClientCycle();
    const out: OwnSplat[] = [];
    for (let i = 0; i < 4; i++) {
        const end = p.damageCycles[i] ?? 0;
        if (end > cycle) out.push({ type: p.damageTypes[i] ?? 0, end });
    }
    return out;
}

// The end cycle of the newest poison splat on screen, or 0.
export function poisonSplat(client: unknown): number {
    let end = 0;
    for (const s of ownSplats(client) ?? []) if (s.type === POISON_HITMARK) end = Math.max(end, s.end);
    return end;
}

const EMPTY_SPLATS: OwnSplat[] = Object.freeze([]) as unknown as OwnSplat[];
const EMPTY_FRESH: { splats: OwnSplat[]; poisonOnly: boolean } = Object.freeze({ splats: EMPTY_SPLATS, poisonOnly: false });

// Splats that a reader has not seen yet. `fresh` gives the splats with an end cycle after the last read and whether all
// of them are poison splats, so that a damage event of the same tick is poison damage and no attacker's hit.
export function splatReader() {
    let seen = 0;
    return {
        fresh(client: unknown): { splats: OwnSplat[]; poisonOnly: boolean } | null {
            const c = client as SplatClient | undefined;
            const p = c?.localPlayer;
            const types = p?.damageTypes, cycles = p?.damageCycles;
            if (!types || !cycles || typeof c?.getClientCycle !== 'function') return null;
            const cycle = c.getClientCycle();
            const floor = cycle > seen ? cycle : seen;
            let splats: OwnSplat[] | null = null;
            let poisonOnly = true;
            for (let i = 0; i < 4; i++) {
                const end = cycles[i] ?? 0;
                if (end <= floor) continue;
                const type = types[i] ?? 0;
                if (splats === null) splats = [];
                splats.push({ type, end });
                if (type !== POISON_HITMARK) poisonOnly = false;
                if (end > seen) seen = end;
            }
            return splats === null ? EMPTY_FRESH : { splats, poisonOnly };
        },
    };
}

const LOOKUP_GETTER = (Object.prototype as { __lookupGetter__?: (this: object, prop: string) => (() => unknown) | undefined }).__lookupGetter__;
const EMPTY_VAR: readonly number[] = [];

let lastLazySkillsSt: unknown = null;
let lastLazySkillsVal = false;
let lastLazyNpcsSt: unknown = null;
let lastLazyNpcsVal = false;
let lastLazyLocsSt: unknown = null;
let lastLazyLocsVal = false;

function rawHasLazyOwnGetter(obj: object, key: string): boolean {
    if (LOOKUP_GETTER) return Object.hasOwn(obj, key) && typeof LOOKUP_GETTER.call(obj, key) === 'function';
    return typeof Object.getOwnPropertyDescriptor(obj, key)?.get === 'function';
}

/** True when `obj[key]` is still an unmaterialized own getter (lazy BotState property). */
export function hasLazyOwnGetter(obj: unknown, key: string): boolean {
    if (!obj || typeof obj !== 'object') return false;
    if (key === 'skills') {
        if (obj === lastLazySkillsSt) return lastLazySkillsVal;
        const v = rawHasLazyOwnGetter(obj, key);
        lastLazySkillsSt = obj;
        lastLazySkillsVal = v;
        return v;
    }
    if (key === 'nearbyNpcs') {
        if (obj === lastLazyNpcsSt) return lastLazyNpcsVal;
        const v = rawHasLazyOwnGetter(obj, key);
        lastLazyNpcsSt = obj;
        lastLazyNpcsVal = v;
        return v;
    }
    if (key === 'nearbyLocs') {
        if (obj === lastLazyLocsSt) return lastLazyLocsVal;
        const v = rawHasLazyOwnGetter(obj, key);
        lastLazyLocsSt = obj;
        lastLazyLocsVal = v;
        return v;
    }
    return rawHasLazyOwnGetter(obj, key);
}

let lastNpcScanSt: unknown = null;
let lastNpcScanClient: unknown = null;
let lastNpcScanCount = -1;
let lastNpcScanSlot = -2;
let lastNpcScanHit = true;

/**
 * Fast zero-allocation pre-check over `LiteClient.npc` before forcing the lazy `st.nearbyNpcs` getter.
 * Returns `true` whenever `st.nearbyNpcs` should be read normally (already materialized, non-LiteClient double,
 * unresolved target slot, or at least one live NPC matches `targetSlot` or `idMatch`).
 * Returns `false` only when guaranteed zero NPCs in `st.nearbyNpcs` can match.
 */
export function clientHasNpcMatch(
    client: unknown,
    st: unknown,
    targetSlot: number | null,
    idMatch?: (id: number) => boolean,
): boolean {
    if (!hasLazyOwnGetter(st, 'nearbyNpcs')) return true;
    const c = client as {
        npcCount?: unknown;
        npcIds?: ArrayLike<number>;
        npc?: ArrayLike<{ type?: { id?: number; multinpc?: unknown; getVisible?: (v: readonly number[]) => { id?: number } | null }; faceEntity?: number } | null | undefined>;
        var?: readonly number[];
    } | null | undefined;
    if (!c || typeof c.npcCount !== 'number' || !c.npcIds || !c.npc) return true;
    if (targetSlot === null && !idMatch) return true;
    if (targetSlot !== null && (!Number.isSafeInteger(targetSlot) || targetSlot < 0)) return true;
    const count = c.npcCount;
    if (count <= 0) return false;
    const slotKey = targetSlot === null ? -1 : targetSlot;
    if (!idMatch && st === lastNpcScanSt && c === lastNpcScanClient && count === lastNpcScanCount && slotKey === lastNpcScanSlot) {
        return lastNpcScanHit;
    }
    const targetFace = targetSlot !== null ? 32768 + targetSlot : -2;
    const ids = c.npcIds;
    const npcs = c.npc;
    const vars = c.var ?? EMPTY_VAR;
    let hit = false;
    for (let i = 0; i < count; i++) {
        const n = npcs[ids[i]!];
        if (!n || !n.type) continue;
        if (targetFace >= 0 && n.faceEntity === targetFace) { hit = true; break; }
        if (idMatch) {
            const nt = n.type.multinpc ? n.type.getVisible?.(vars) : n.type;
            if (nt && typeof nt.id === 'number' && idMatch(nt.id)) { hit = true; break; }
        }
    }
    if (!idMatch) {
        lastNpcScanSt = st;
        lastNpcScanClient = c;
        lastNpcScanCount = count;
        lastNpcScanSlot = slotKey;
        lastNpcScanHit = hit;
    }
    return hit;
}

/** Writes the indexes of the NPCs in view into `into`. It reads the client's own list, so a lazy `st.nearbyNpcs` stays unread. */
export function npcsInView(client: unknown, st: { nearbyNpcs?: readonly { index: number }[] }, into: number[]): void {
    const c = client as { npcCount?: unknown; npcIds?: ArrayLike<number> } | null | undefined;
    into.length = 0;
    if (c && typeof c.npcCount === 'number' && c.npcIds) for (let i = 0; i < c.npcCount; i++) into.push(c.npcIds[i]!);
    else for (const n of st.nearbyNpcs ?? []) into.push(n.index);
}

type StaticLocTile = { level: number; x: number; z: number };
const staticLocRangeCache = new WeakMap<object, Map<string, readonly StaticLocTile[]>>();
let lastStaticIndex: unknown = null;
let lastStaticLo = -1;
let lastStaticHi = -1;
let lastStaticTiles: readonly StaticLocTile[] = [];

function staticLocTilesInRange(index: { layers: ArrayLike<{ keys?: Int32Array; values?: Int32Array }> }, lo: number, hi: number): readonly StaticLocTile[] {
    if (index === lastStaticIndex && lo === lastStaticLo && hi === lastStaticHi) return lastStaticTiles;
    let byRange = staticLocRangeCache.get(index);
    if (!byRange) {
        byRange = new Map();
        staticLocRangeCache.set(index, byRange);
    }
    const key = `${lo}:${hi}`;
    let out = byRange.get(key);
    if (!out) {
        const built: StaticLocTile[] = [];
        const layerCount = Math.min(4, index.layers.length);
        for (let s = 0; s < layerCount; s++) {
            const layer = index.layers[s];
            const keys = layer?.keys;
            const values = layer?.values;
            if (!keys || !values) continue;
            for (let i = 0; i < values.length; i++) {
                const id = values[i]! >>> 7;
                if (id >= lo && id <= hi) {
                    const k = keys[i]!;
                    built.push({ level: (k >>> 28) & 0x3, x: (k >>> 14) & 0x3fff, z: k & 0x3fff });
                }
            }
        }
        byRange.set(key, built);
        out = built;
    }
    lastStaticIndex = index;
    lastStaticLo = lo;
    lastStaticHi = hi;
    lastStaticTiles = out;
    return out;
}

/**
 * Fast zero-allocation pre-check over `SceneLite` before forcing the lazy `st.nearbyLocs` getter.
 * Returns `false` only when guaranteed zero locs within 32 tiles of `p` have an ID in `[lo..hi]`.
 * Only valid for loc IDs that are never produced by a `multiloc` transform (e.g. `GAS_ROCK..GAS_CHEST`).
 */
export function clientSceneHasLocInRange(
    client: unknown,
    st: unknown,
    p: { x: number; z: number; level: number },
    lo: number,
    hi: number,
): boolean {
    if (!hasLazyOwnGetter(st, 'nearbyLocs')) return true;
    const world = (client as { world?: { overlay?: unknown; index?: { layers?: unknown } } } | null | undefined)?.world;
    const overlay = world?.overlay;
    const index = world?.index;
    if (!(overlay instanceof Map) || !index || !Array.isArray(index.layers) || index.layers.length < 4) return true;
    const tiles = staticLocTilesInRange(index as { layers: ArrayLike<{ keys?: Int32Array; values?: Int32Array }> }, lo, hi);
    for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i]!;
        if (t.level === p.level && Math.abs(t.x - p.x) <= 32 && Math.abs(t.z - p.z) <= 32) return true;
    }
    for (const v of overlay.values()) {
        if (typeof v === 'number' && v > 0) {
            const id = v >>> 7;
            if (id >= lo && id <= hi) return true;
        }
    }
    return false;
}

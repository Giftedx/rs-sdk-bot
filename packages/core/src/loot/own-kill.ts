// Strict Ironman ground-loot verification: permits picking up only verified fixed `.jm2` / player-private quest
// spawns, self-created tiles, own-kill NPC drops (tracked by NPC index, footprint, and tick), and own fired ammo.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Session } from '../inprocess';
import { type GroundPile, ironmanGroundRules, OwnGroundPiles, OWN_DROP_WINDOW_TICKS } from '../ironman-ground';
import {
    approveGroundOp,
    clearGroundApproval,
    drainRevealedGround,
    hasIronmanGroundGate,
    revealLedgerInstalled,
    setGroundDecider,
} from '../ironman-ground-gate';
import { isOwnDrop, OWN_DROP_BACK, ownDropBefore } from '../own-drop-record';
import { waitTicks } from '../ticks';

export interface FixedGroundSpawn {
    id: number;
    x?: number;
    z?: number;
    level?: number;
    radius?: number;
    /** Player-private `obj_add` or required co-op `obj_addall` (e.g. Grips' keyring). */
    playerPrivate?: boolean;
    /**
     * An untradeable item that reaches the ground by a drop or an `obj_add` only: the server never shows such a pile to
     * another player (Zone.revealObj), so each pile in view is the account's own, also one from before the login.
     */
    untradeable?: boolean;
    label?: string;
}

/**
 * Verified fixed non-monster ground spawns & player-private quest items from
 * `.jm2` / `.rs2` server content (never NPC drops from other players).
 */
export const EXPLICIT_GROUND_SPAWNS: readonly FixedGroundSpawn[] = [
    // Verified .jm2 static ground spawns (also backed by maps/*.jm2 lazy loader)
    { id: 1734, x: 3286, z: 3491, level: 0, radius: 1, label: 'varrock_thread_spawn' },
    { id: 1005, x: 3010, z: 3208, level: 0, radius: 1, label: 'port_sarim_white_apron' },
    { id: 2347, x: 2975, z: 3368, level: 1, radius: 1, label: 'falador_hammer' },
    { id: 231, x: 2906, z: 3297, level: 0, radius: 2, label: 'rimmington_snape_grass_1' },
    { id: 231, x: 2907, z: 3295, level: 0, radius: 2, label: 'rimmington_snape_grass_2' },
    { id: 231, x: 2917, z: 3274, level: 0, radius: 2, label: 'rimmington_snape_grass_3' },
    { id: 179, x: 2437, z: 3164, level: 0, radius: 1, label: 'castle_wars_antipoison_1' },
    { id: 179, x: 2467, z: 3177, level: 0, radius: 1, label: 'observatory_antipoison_1' },
    { id: 544, x: 3059, z: 3487, level: 1, radius: 1, label: 'monastery_monk_top' },
    { id: 542, x: 3059, z: 3488, level: 1, radius: 1, label: 'monastery_monk_bottom' },
    { id: 1785, x: 2652, z: 3454, level: 0, radius: 1, label: 'mcgrubors_glass_pipe' },
    { id: 1785, x: 2822, z: 3355, level: 0, radius: 1, label: 'entrana_glass_pipe' },
    { id: 1523, x: 2615, z: 9571, level: 0, radius: 1, label: 'yanille_dungeon_lockpick' },
    { id: 1482, x: 2386, z: 9677, level: 0, radius: 1, label: 'upass_orb_2' },
    { id: 1483, x: 2385, z: 9685, level: 0, radius: 1, label: 'upass_orb_3' },
    { id: 1484, x: 2416, z: 9698, level: 0, radius: 1, label: 'upass_orb_4' },
    { id: 19, x: 2649, z: 4684, level: 2, radius: 1, label: 'holy_grail' },
    // Player-private `obj_add` quest spawns & co-op Hero's Quest `obj_addall` key
    { id: 16, x: 3107, z: 3359, level: 2, radius: 3, playerPrivate: true, untradeable: true, label: 'magic_whistle_obj_add' },
    { id: 17, x: 2762, z: 4694, level: 0, radius: 3, playerPrivate: true, untradeable: true, label: 'grail_bell_obj_add' },
    { id: 35, playerPrivate: true, untradeable: true, label: 'excalibur_own_drop' },
    { id: 730, x: 2765, z: 9297, level: 0, radius: 3, playerPrivate: true, label: 'legends_book_of_binding' },
    { id: 740, playerPrivate: true, label: 'legends_viyeldi_hatchet' },
    { id: 2412, playerPrivate: true, label: 'mage_arena_saradomin_cape' },
    { id: 2413, playerPrivate: true, label: 'mage_arena_guthix_cape' },
    { id: 2414, playerPrivate: true, label: 'mage_arena_zamorak_cape' },
    { id: 1588, playerPrivate: true, label: 'heros_quest_grips_keyring_coop' },
    { id: 1438, x: 3105, z: 3162, level: 0, radius: 2, playerPrivate: true, label: 'duke_air_talisman' },
    { id: 2401, x: 3225, z: 9897, level: 0, radius: 1, playerPrivate: true, label: 'demon_slayer_key_3' },
    { id: 2966, x: 3437, z: 3337, level: 0, radius: 2, playerPrivate: true, label: 'druidspirit_mirror_obj_add' },
    { id: 609, playerPrivate: true, label: 'shilo_village_corpse_obj_add' },
    { id: 3166, playerPrivate: true, label: 'tbwt_corpse_obj_add' },
    { id: 4084, playerPrivate: true, label: 'troll_romance_waxed_sled' },
    { id: 1857, playerPrivate: true, label: 'tribal_totem_obj_add' },
    { id: 1858, playerPrivate: true, label: 'tribal_totem_label_obj_add' },
    { id: 280, playerPrivate: true, label: 'sheepherder_sheep_bones_1' },
    { id: 281, playerPrivate: true, label: 'sheepherder_sheep_bones_2' },
    { id: 282, playerPrivate: true, label: 'sheepherder_sheep_bones_3' },
    { id: 283, playerPrivate: true, label: 'sheepherder_sheep_bones_4' },
    { id: 1488, playerPrivate: true, label: 'upass_paladin_badge_1' },
    { id: 1489, playerPrivate: true, label: 'upass_paladin_badge_2' },
    { id: 1490, playerPrivate: true, label: 'upass_paladin_badge_3' },
    { id: 1497, playerPrivate: true, label: 'upass_othainian_amulet' },
    { id: 1498, playerPrivate: true, label: 'upass_doomion_amulet' },
    { id: 1499, playerPrivate: true, label: 'upass_holthion_amulet' },
    { id: 4272, x: 3660, z: 3516, level: 0, radius: 6, playerPrivate: true, untradeable: true, label: 'ahoy_bone_key_obj_add' },
];

let cachedJm2Spawns: Map<number, Array<{ x: number; z: number; level: number }>> | null = null;

function loadJm2GroundSpawns(): Map<number, Array<{ x: number; z: number; level: number }>> {
    if (cachedJm2Spawns) return cachedJm2Spawns;
    const map = new Map<number, Array<{ x: number; z: number; level: number }>>();
    const mapsDir = resolve(import.meta.dir, '..', '..', '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'maps');
    if (existsSync(mapsDir)) {
        try {
            for (const file of readdirSync(mapsDir)) {
                const m = /^m(\d+)_(\d+)\.jm2$/.exec(file);
                if (!m) continue;
                const mx = Number(m[1]) * 64;
                const mz = Number(m[2]) * 64;
                const txt = readFileSync(join(mapsDir, file), 'utf8');
                const idx = txt.indexOf('==== OBJ ====');
                if (idx < 0) continue;
                for (const raw of txt.slice(idx + 13).split(/\r?\n/)) {
                    const line = raw.trim();
                    if (!line) continue;
                    if (line.startsWith('====')) break;
                    const colon = line.indexOf(':');
                    if (colon < 0) continue;
                    const [lvlStr, lxStr, lzStr] = line.slice(0, colon).trim().split(/\s+/);
                    const [idStr] = line.slice(colon + 1).trim().split(/\s+/);
                    const id = Number(idStr);
                    const level = Number(lvlStr);
                    const lx = Number(lxStr);
                    const lz = Number(lzStr);
                    if (!Number.isFinite(id) || !Number.isFinite(level) || !Number.isFinite(lx) || !Number.isFinite(lz)) continue;
                    let list = map.get(id);
                    if (!list) {
                        list = [];
                        map.set(id, list);
                    }
                    list.push({ x: mx + lx, z: mz + lz, level });
                }
            }
        } catch {
            // Fall back cleanly to EXPLICIT_GROUND_SPAWNS if maps directory is unreadable
        }
    }
    cachedJm2Spawns = map;
    return map;
}

function coversGroundItem(entry: FixedGroundSpawn, item: { id: number; x: number; z: number }, level: number): boolean {
    if (entry.id !== item.id) return false;
    if (entry.playerPrivate && entry.x === undefined && entry.z === undefined) return true;
    if (entry.level !== undefined && entry.level !== level) return false;
    if (entry.x === undefined || entry.z === undefined) return false;
    const r = entry.radius ?? 1;
    return Math.max(Math.abs(item.x - entry.x), Math.abs(item.z - entry.z)) <= r;
}

const isUntradeableOwn = (item: { id: number; x: number; z: number }, level: number): boolean =>
    EXPLICIT_GROUND_SPAWNS.some(entry => !!entry.untradeable && coversGroundItem(entry, item, level));

export function isAllowlistedGroundSpawn(
    item: { id: number; x: number; z: number },
    level = 0,
    extraAllowlist: readonly FixedGroundSpawn[] = [],
): boolean {
    const checkList = (entries: readonly FixedGroundSpawn[]) => entries.some(entry => coversGroundItem(entry, item, level));
    if (checkList(extraAllowlist) || checkList(EXPLICIT_GROUND_SPAWNS)) return true;

    const jm2 = loadJm2GroundSpawns().get(item.id);
    if (!jm2) return false;
    return jm2.some(sp => sp.level === level && sp.x === item.x && sp.z === item.z);
}

export function canFitGroundItem(
    st: any,
    item: { id: number; count?: number },
    stackableHint?: boolean,
): boolean {
    const inv: any[] = st?.inventory ?? [];
    if (inv.length < 28) return true;
    const isStackable = stackableHint ?? inv.some(i => i.id === item.id && (i.count ?? 1) > 1);
    return isStackable && inv.some(i => i.id === item.id);
}

export interface TrackedNpcEngagement {
    index: number;
    id: number;
    x: number;
    z: number;
    minX?: number;
    maxX?: number;
    minZ?: number;
    maxZ?: number;
    size: number;
    level: number;
    lastSeenTick: number;
    contestedByOther: boolean;
    seenGroundCountsBefore: Map<string, number>;
}

// shared_droptables.rs2 randomherb, including Lantadyme and excluding Torstol.
const SPECTRE_HERBS = new Set([199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 2485]);

export interface OwnKillSpot {
    npcIndex: number;
    npcId: number;
    x: number;
    z: number;
    minX?: number;
    maxX?: number;
    minZ?: number;
    maxZ?: number;
    size: number;
    level: number;
    killedAtTick: number;
    seenGroundCountsBefore: Map<string, number>;
    // Only these piles (groundPileKey) count, each while its count stays above seenGroundCountsBefore: a contested kill.
    onlyKeys?: ReadonlySet<string>;
}

function inNpcFootprint(item: { x: number; z: number }, k: { x: number; z: number; minX?: number; maxX?: number; minZ?: number; maxZ?: number; size: number }): boolean {
    const x0 = k.minX ?? k.x;
    const x1 = k.maxX ?? k.x;
    const z0 = k.minZ ?? k.z;
    const z1 = k.maxZ ?? k.z;
    return item.x >= x0 - 1 && item.x <= x1 + k.size && item.z >= z0 - 1 && item.z <= z1 + k.size;
}

function npcBounds(n: any): { gx: number; gz: number; minX: number; maxX: number; minZ: number; maxZ: number } {
    const gx = n.tileX ?? n.x;
    const gz = n.tileZ ?? n.z;
    const rx = typeof n.x === 'number' ? n.x : gx;
    const rz = typeof n.z === 'number' ? n.z : gz;
    return {
        gx,
        gz,
        minX: Math.min(gx, rx),
        maxX: Math.max(gx, rx),
        minZ: Math.min(gz, rz),
        maxZ: Math.max(gz, rz),
    };
}

export interface SelfCreatedTile {
    x: number;
    z: number;
    level: number;
    createdAtTick: number;
    itemId?: number;
}

export interface FiredAmmoSpot {
    npcIndex: number;
    ammoId: number;
    x: number;
    z: number;
    size: number;
    level: number;
    firedAtTick: number;
    seenBeforeCount: number;
    seenGroundCountsBefore: Map<string, number>;
}

export interface OwnKillLootGuard {
    observe(st: any, nowTick: number): void;
    noteAttacked(st: any, npc: any, nowTick: number): void;
    noteFiredAmmo(st: any, npc: any, ammoId: number, nowTick: number): void;
    recordSelfTile(x: number, z: number, level: number, tick: number, itemId?: number): void;
    /**
     * A script of this account is about to add up to `piles` piles of the item on the tile (obj_add gives them to the
     * player who ran it, as with Holy Grail's whistles): they count as the account's own. With no item id, any item
     * (the overflow of a quest give into a full pack, packages/workers/src/quest/overflow-pickup.ts).
     */
    expectScriptSpawn?(x: number, z: number, level: number, tick: number, itemId: number | undefined, piles: number, windowTicks?: number): void;
    recordPendingDrop?(slot: number, itemId: number, count: number, level: number, tick: number, windowTicks?: number): void;
    recordKillAt(x: number, z: number, size: number, level: number, tick: number, npcIndex?: number, npcId?: number, seenKeysBefore?: Map<string, number> | Set<string>): void;
    /** The client got ObjReveal for this pile: another player's drop turned public on the tile. */
    noteRevealed?(id: number, x: number, z: number, level: number, tick: number): void;
    /** A public addition, zone replay or change to a public stack cannot prove the shot belongs to this player. */
    notePublicAmmo?(id: number, x: number, z: number, level: number, tick: number, self?: boolean): void;
    /** Iron Man: the account's death pile may be taken back only while it is the one pile of the item and none turned public there. */
    canTakeDeathPile?(st: any, item: { id: number; x: number; z: number }, nowTick: number): boolean;
    canLoot(
        st: any,
        item: { id: number; x: number; z: number; reachable?: boolean },
        nowTick: number,
        opts?: { extraAllowlist?: readonly FixedGroundSpawn[]; maxAgeTicks?: number; allowUnreachable?: boolean },
    ): boolean;
    lootAgeTicks?(
        st: any,
        item: { id: number; x: number; z: number },
        nowTick: number,
    ): number;
    findSafeLoot(
        st: any,
        ids: number | readonly number[],
        nowTick: number,
        opts?: { extraAllowlist?: readonly FixedGroundSpawn[]; maxAgeTicks?: number; maxDistance?: number; stackableIds?: ReadonlySet<number>; allowUnreachable?: boolean; excludeKeys?: ReadonlySet<string> },
    ): any | undefined;
    reset(): void;
}

function groundPileKey(g: { id: number; x: number; z: number }, level: number): string {
    return `${g.id}:${g.x}:${g.z}:${level}`;
}

function equippedAmmoIds(st: any): number[] {
    const ids: number[] = [];
    for (const eq of st?.equipment ?? []) {
        if (!eq || typeof eq.id !== 'number') continue;
        if (eq.slot === 13) {
            ids.push(eq.id);
        } else if (eq.slot === 3) {
            const isThrownName = typeof eq.name === 'string' && /dart|knife|knives|javelin|thrown|throwing|toktz-xil-ul/i.test(eq.name);
            const isStackNoName = !eq.name && (eq.count ?? 1) > 1;
            if (isThrownName || isStackNoName) ids.push(eq.id);
        }
    }
    return ids;
}

function fillOtherTargetedNpcIndices(st: any, out: Set<number>): Set<number> {
    out.clear();
    const players = st?.nearbyPlayers;
    if (!players || players.length === 0) return out;
    const selfName = st?.player?.name;
    for (let i = 0; i < players.length; i++) {
        const op = players[i];
        if (!op || (selfName !== undefined && op.name === selfName)) continue;
        if (op.combatTargetType === 'npc' && typeof op.combatTargetIndex === 'number' && op.combatTargetIndex >= 0) {
            out.add(op.combatTargetIndex);
        }
    }
    return out;
}

export function otherTargetedNpcIndices(st: any): Set<number> {
    return fillOtherTargetedNpcIndices(st, new Set<number>());
}

/**
 * Strict Ironman ground-loot guard: permits picking up ONLY
 * (1) verified fixed `.jm2` / player-private quest spawns,
 * (2) items on tiles where this bot lit a fire / dropped an item,
 * (3) drops on the tile/footprint of an NPC this bot engaged uncontested and killed, or
 * (4) own fired ammunition on an uncontested target's footprint where `nowCount > beforeCount`, or
 * (5) a pile that appears on the footprint of a contested NPC this bot engaged, within CONTESTED_DROP_TICKS of its
 *     death or within CONTESTED_VANISH_DROP_TICKS of its disappearance, while its count stays above the count the
 *     tick before. The server gives a drop to the player with the most damage (npc_findhero)
 *     and shows it to no one else for objRevealTicks (100) ticks (World.addObj), so a new pile seen at the death is ours.
 * Never loots drops from monsters killed by other players.
 */
// A drop shows on the death tick or the tick after it; a pile first seen later than this is not taken as ours.
export const CONTESTED_DROP_TICKS = 2;
// npc_death.rs2 can hold the death up to 3 ticks after the 0 hitpoint hit (npc_arrivedelay 2, npc_delay 1); the drop
// script runs obj_add right after npc_del. So a pile new on the tick the NPC disappears, or the tick after, is the drop.
export const CONTESTED_VANISH_DROP_TICKS = 1;
// A contested NPC at 0 hitpoints that stays visible longer than this is not watched for its disappearance.
export const CONTESTED_DEATH_WATCH_TICKS = 8;

const playerTile = (st: any): { x: number; z: number } | undefined => {
    const x = st?.player?.worldX ?? st?.player?.x, z = st?.player?.worldZ ?? st?.player?.z;
    return typeof x === 'number' && typeof z === 'number' ? { x, z } : undefined;
};

export function createOwnKillLootGuard(opts: { maxKillAgeTicks?: number; maxSelfTileAgeTicks?: number; maxFiredAmmoAgeTicks?: number; ironman?: boolean } = {}): OwnKillLootGuard {
    const defaultMaxKillAge = opts.maxKillAgeTicks ?? 90;
    const defaultMaxSelfAge = opts.maxSelfTileAgeTicks ?? 300;
    const defaultMaxAmmoAge = opts.maxFiredAmmoAgeTicks ?? 220;
    // An Iron Man stage also needs the server's rule (ironman-ground.ts): a pile is the account's own only when it
    // appeared, alone on its tile, just after the account's kill, drop or shot there.
    const own = (opts.ironman ?? ironmanGroundRules()) ? new OwnGroundPiles() : undefined;
    const expectKill = (k: { x: number; z: number; size: number; minX?: number; maxX?: number; minZ?: number; maxZ?: number }, tick: number) =>
        own?.expectArea({ minX: k.minX ?? k.x, maxX: k.maxX ?? k.x + k.size - 1, minZ: k.minZ ?? k.z, maxZ: k.maxZ ?? k.z + k.size - 1 }, tick);
    const engaged = new Map<number, TrackedNpcEngagement>();
    const killSpots: OwnKillSpot[] = [];
    const spectres: { x: number; z: number; until: number }[] = [];
    const selfTiles: SelfCreatedTile[] = [];
    const firedAmmoSpots: FiredAmmoSpot[] = [];
    // A contested target clears its shot history, but its arrows can still merge with public death drops.
    const firedAmmoIds = new Set<number>();
    const publicAmmoTiles = new Set<string>();
    const pendingDrops: { slot: number; itemId: number; count: number; level: number; tick: number; windowTicks: number }[] = [];
    const contestedDeaths: { minX: number; maxX: number; minZ: number; maxZ: number; level: number; killedAtTick: number; seenBefore: Map<string, number>; windowTicks?: number }[] = [];
    const dyingContested = new Map<number, { rec: TrackedNpcEngagement; diedAtTick: number }>();
    const npcByIndexScratch = new Map<number, any>();
    const otherTargetsScratch = new Set<number>();
    const emptyGround: readonly GroundPile[] = [];
    const playerAtScratch = { x: 0, z: 0 };
    // Flat previous-tick ground snapshot; materialized to Map<string, number> only if a contested NPC dies.
    let hasLastGround = false;
    let lastGroundLevel = 0;
    let lastGroundLen = 0;
    const lastGroundId: number[] = [];
    const lastGroundX: number[] = [];
    const lastGroundZ: number[] = [];
    const lastGroundCount: number[] = [];
    let lastLevel = 0;

    const materializeLastGround = (): Map<string, number> | undefined => {
        if (!hasLastGround) return undefined;
        const map = new Map<string, number>();
        for (let i = 0; i < lastGroundLen; i++) {
            const key = `${lastGroundId[i]}:${lastGroundX[i]}:${lastGroundZ[i]}:${lastGroundLevel}`;
            map.set(key, (map.get(key) ?? 0) + lastGroundCount[i]!);
        }
        return map;
    };

    const recordLastGround = (items: readonly any[] | undefined, level: number): void => {
        const len = items?.length ?? 0;
        if (hasLastGround && level === lastGroundLevel && len === lastGroundLen) {
            let same = true;
            for (let i = 0; i < len; i++) {
                const g = items![i];
                if (!g || typeof g.id !== 'number'
                    || g.id !== lastGroundId[i]
                    || g.x !== lastGroundX[i]
                    || g.z !== lastGroundZ[i]
                    || (g.count ?? 1) !== lastGroundCount[i]) {
                    same = false;
                    break;
                }
            }
            if (same) return;
        }
        hasLastGround = true;
        lastGroundLevel = level;
        let w = 0;
        for (let i = 0; i < len; i++) {
            const g = items![i];
            if (g && typeof g.id === 'number') {
                lastGroundId[w] = g.id;
                lastGroundX[w] = g.x;
                lastGroundZ[w] = g.z;
                lastGroundCount[w] = g.count ?? 1;
                w++;
            }
        }
        lastGroundLen = w;
        lastGroundId.length = w;
        lastGroundX.length = w;
        lastGroundZ.length = w;
        lastGroundCount.length = w;
    };

    const prune = (nowTick: number, maxKillAge = defaultMaxKillAge) => {
        for (let i = killSpots.length - 1; i >= 0; i--) {
            if (nowTick - killSpots[i]!.killedAtTick > maxKillAge) killSpots.splice(i, 1);
        }
        for (let i = selfTiles.length - 1; i >= 0; i--) {
            if (nowTick - selfTiles[i]!.createdAtTick > defaultMaxSelfAge) selfTiles.splice(i, 1);
        }
        for (let i = firedAmmoSpots.length - 1; i >= 0; i--) {
            if (nowTick - firedAmmoSpots[i]!.firedAtTick > defaultMaxAmmoAge) firedAmmoSpots.splice(i, 1);
        }
        for (let i = pendingDrops.length - 1; i >= 0; i--) {
            if (nowTick - pendingDrops[i]!.tick > 4) pendingDrops.splice(i, 1);
        }
    };

    const clearContestedAmmo = (npcIndex: number) => {
        for (let i = firedAmmoSpots.length - 1; i >= 0; i--) {
            if (firedAmmoSpots[i]!.npcIndex === npcIndex) firedAmmoSpots.splice(i, 1);
        }
    };

    const snapshotGroundCounts = (st: any, level: number): Map<string, number> => {
        const map = new Map<string, number>();
        for (const g of st?.groundItems ?? []) {
            if (g && typeof g.id === 'number') {
                const key = groundPileKey(g, level);
                map.set(key, (map.get(key) ?? 0) + (g.count ?? 1));
            }
        }
        return map;
    };

    const recordFiredAmmoSpot = (st: any, npc: any, ammoId: number, nowTick: number, preSnapshot?: Map<string, number>) => {
        if (!st?.player || !npc || typeof ammoId !== 'number' || ammoId <= 0) return;
        const npcIndex = typeof npc.index === 'number' ? npc.index : -1;
        const otherTargets = otherTargetedNpcIndices(st);
        if (npcIndex >= 0 && (otherTargets.has(npcIndex) || engaged.get(npcIndex)?.contestedByOther)) {
            clearContestedAmmo(npcIndex);
            return;
        }
        const level = st.player.level ?? 0;
        const gx = npc.tileX ?? npc.x;
        const gz = npc.tileZ ?? npc.z;
        if (typeof gx !== 'number' || typeof gz !== 'number') return;
        if (own) firedAmmoIds.add(ammoId);
        const size = Math.max(1, npc.size ?? 1);
        const existing = firedAmmoSpots.find(
            s => s.npcIndex === npcIndex && s.ammoId === ammoId && s.x === gx && s.z === gz && s.level === level,
        );
        if (existing) {
            existing.firedAtTick = nowTick;
            existing.size = size;
            // player_ranged.rs2 drops ammo via inv_dropitem_delayed ($delay >= 1t), so any pile already on the ground
            // on nowTick pre-dated this shot and must be observed as pre-existing before the expectation opens.
            own?.expectFiredAmmo({ minX: gx - 1, maxX: gx + size, minZ: gz - 1, maxZ: gz + size }, nowTick + 1, ammoId);
            return;
        }
        const beforeMap = preSnapshot
            ?? (npcIndex >= 0 ? engaged.get(npcIndex)?.seenGroundCountsBefore : undefined)
            ?? snapshotGroundCounts(st, level);
        const seenBeforeCount = beforeMap.get(groundPileKey({ id: ammoId, x: gx, z: gz }, level)) ?? 0;
        own?.expectFiredAmmo({ minX: gx - 1, maxX: gx + size, minZ: gz - 1, maxZ: gz + size }, nowTick + 1, ammoId);
        firedAmmoSpots.push({
            npcIndex,
            ammoId,
            x: gx,
            z: gz,
            size,
            level,
            firedAtTick: nowTick,
            seenBeforeCount,
            seenGroundCountsBefore: beforeMap,
        });
    };

    return {
        observe(st: any, nowTick: number): void {
            if (!st?.player) return;
            const level = st.player.level ?? 0;
            if (level !== lastLevel) {
                engaged.clear();
                spectres.length = 0;
                lastLevel = level;
            }
            prune(nowTick);
            const curX = st.player.worldX ?? st.player.x;
            const curZ = st.player.worldZ ?? st.player.z;
            if (pendingDrops.length > 0 && typeof curX === 'number' && typeof curZ === 'number') {
                const invBySlot = new Map<number, any>();
                for (const item of st.inventory ?? []) {
                    if (typeof item?.slot === 'number') invBySlot.set(item.slot, item);
                }
                // The server takes five drops in one tick, and each slot that it empties is one pile (the six logs that wait
                // outside Glarial's tomb). So the piles of one item are counted together: the guard names no more than that.
                const dropped = new Map<number, { piles: number; windowTicks: number }>();
                for (let i = pendingDrops.length - 1; i >= 0; i--) {
                    const d = pendingDrops[i]!;
                    if (level !== d.level) continue;
                    const cur = invBySlot.get(d.slot);
                    if (!cur || cur.id !== d.itemId || (cur.count ?? 1) < d.count) {
                        selfTiles.push({ x: curX, z: curZ, level, createdAtTick: nowTick, itemId: d.itemId });
                        dropped.set(d.itemId, { piles: (dropped.get(d.itemId)?.piles ?? 0) + 1, windowTicks: d.windowTicks });
                        pendingDrops.splice(i, 1);
                    }
                }
                for (const [id, d] of dropped) own?.expectArea({ minX: curX, maxX: curX, minZ: curZ, maxZ: curZ }, nowTick, [id], d.windowTicks, d.piles);
            }

            const combat = st.player.combat;
            const combatNpcIdx = combat?.targetType === 'npc' && typeof combat.targetIndex === 'number' && combat.targetIndex >= 0
                ? combat.targetIndex
                : -1;
            const hasCombatNpc = combatNpcIdx >= 0;
            const needNpcMap = engaged.size > 0 || dyingContested.size > 0;
            const needOtherTargets = hasCombatNpc || engaged.size > 0 || firedAmmoSpots.length > 0;

            let directCombatNpc: any;
            if (needNpcMap) {
                npcByIndexScratch.clear();
                const npcs: readonly any[] | undefined = st.nearbyNpcs;
                if (npcs) {
                    for (let i = 0; i < npcs.length; i++) {
                        const n = npcs[i];
                        if (n && typeof n.index === 'number') npcByIndexScratch.set(n.index, n);
                    }
                }
                if (hasCombatNpc) directCombatNpc = npcByIndexScratch.get(combatNpcIdx);
            } else if (hasCombatNpc) {
                const npcs: readonly any[] | undefined = st.nearbyNpcs;
                if (npcs) {
                    for (let i = 0; i < npcs.length; i++) {
                        const n = npcs[i];
                        if (n && n.index === combatNpcIdx) { directCombatNpc = n; break; }
                    }
                }
            }

            if (needOtherTargets) {
                fillOtherTargetedNpcIndices(st, otherTargetsScratch);
                if (firedAmmoSpots.length > 0) {
                    for (const idx of otherTargetsScratch) clearContestedAmmo(idx);
                }
            }

            // Record/refresh NPC currently targeted by our player
            if (directCombatNpc) {
                const n = directCombatNpc;
                const prev = engaged.get(n.index);
                const b = npcBounds(n);
                const size = n.size ?? 1;
                const contested = (prev?.contestedByOther ?? false) || otherTargetsScratch.has(n.index);
                let rec: TrackedNpcEngagement;
                if (prev) {
                    prev.x = b.gx;
                    prev.z = b.gz;
                    prev.minX = b.minX;
                    prev.maxX = b.maxX;
                    prev.minZ = b.minZ;
                    prev.maxZ = b.maxZ;
                    prev.size = size;
                    prev.level = level;
                    prev.lastSeenTick = nowTick;
                    prev.contestedByOther = contested;
                    rec = prev;
                } else {
                    rec = {
                        index: n.index,
                        id: n.id,
                        x: b.gx,
                        z: b.gz,
                        minX: b.minX,
                        maxX: b.maxX,
                        minZ: b.minZ,
                        maxZ: b.maxZ,
                        size,
                        level,
                        lastSeenTick: nowTick,
                        contestedByOther: contested,
                        seenGroundCountsBefore: snapshotGroundCounts(st, level),
                    };
                    engaged.set(n.index, rec);
                    // Newly engaged NPC also needs npcByIndexScratch populated for the engaged loop below.
                    if (!needNpcMap) {
                        npcByIndexScratch.clear();
                        npcByIndexScratch.set(n.index, n);
                    }
                }
                if (contested) {
                    clearContestedAmmo(n.index);
                } else {
                    for (const ammoId of equippedAmmoIds(st)) {
                        recordFiredAmmoSpot(st, n, ammoId, nowTick, rec.seenGroundCountsBefore);
                    }
                }
            }

            let prevGroundMap: Map<string, number> | undefined;
            const getSeenBeforeForContested = (): Map<string, number> => {
                prevGroundMap ??= materializeLastGround() ?? snapshotGroundCounts(st, level);
                return prevGroundMap;
            };

            // Check engaged NPCs for death (hp === 0 or disappeared immediately after engagement)
            if (engaged.size > 0) for (const [idx, rec] of engaged.entries()) {
                if (otherTargetsScratch.has(idx)) {
                    rec.contestedByOther = true;
                    clearContestedAmmo(idx);
                }
                const cur = npcByIndexScratch.get(idx);
                if (cur) {
                    const b = npcBounds(cur);
                    rec.x = b.gx;
                    rec.z = b.gz;
                    rec.minX = b.minX;
                    rec.maxX = b.maxX;
                    rec.minZ = b.minZ;
                    rec.maxZ = b.maxZ;
                    rec.size = cur.size ?? rec.size;
                    if (cur.hp === 0) {
                        if (rec.contestedByOther) {
                            expectKill(rec, nowTick);
                            contestedDeaths.push({ minX: rec.minX ?? rec.x, maxX: rec.maxX ?? rec.x + rec.size - 1, minZ: rec.minZ ?? rec.z, maxZ: rec.maxZ ?? rec.z + rec.size - 1, level: rec.level, killedAtTick: nowTick, seenBefore: getSeenBeforeForContested() });
                            dyingContested.set(idx, { rec, diedAtTick: nowTick });
                        } else {
                            expectKill(rec, nowTick);
                            // Only a witnessed, uncontested death can open the multi-herb exception.
                            if (own && rec.level === level && rec.id >= 1604 && rec.id <= 1607 && cur.id === rec.id) {
                                spectres.push({ x: rec.x, z: rec.z, until: nowTick + OWN_DROP_WINDOW_TICKS });
                            }
                            killSpots.push({
                                npcIndex: rec.index,
                                npcId: rec.id,
                                x: rec.x,
                                z: rec.z,
                                minX: rec.minX,
                                maxX: rec.maxX,
                                minZ: rec.minZ,
                                maxZ: rec.maxZ,
                                size: rec.size,
                                level: rec.level,
                                killedAtTick: nowTick,
                                seenGroundCountsBefore: rec.seenGroundCountsBefore,
                            });
                        }
                        engaged.delete(idx);
                    } else if (nowTick - rec.lastSeenTick > defaultMaxKillAge) {
                        engaged.delete(idx);
                    }
                } else {
                    const age = nowTick - rec.lastSeenTick;
                    const playerDist = Math.max(Math.abs((st.player.worldX ?? st.player.x) - rec.x), Math.abs((st.player.worldZ ?? st.player.z) - rec.z));
                    if (age <= 1 && playerDist <= 18 && rec.contestedByOther) {
                        expectKill(rec, nowTick);
                        contestedDeaths.push({ minX: rec.minX ?? rec.x, maxX: rec.maxX ?? rec.x + rec.size - 1, minZ: rec.minZ ?? rec.z, maxZ: rec.maxZ ?? rec.z + rec.size - 1, level: rec.level, killedAtTick: nowTick, seenBefore: getSeenBeforeForContested() });
                    }
                    if (age <= 14 && playerDist <= 18 && !rec.contestedByOther) {
                        expectKill(rec, nowTick);
                        killSpots.push({
                            npcIndex: rec.index,
                            npcId: rec.id,
                            x: rec.x,
                            z: rec.z,
                            minX: rec.minX,
                            maxX: rec.maxX,
                            minZ: rec.minZ,
                            maxZ: rec.maxZ,
                            size: rec.size,
                            level: rec.level,
                            killedAtTick: nowTick,
                            seenGroundCountsBefore: rec.seenGroundCountsBefore,
                        });
                    }
                    engaged.delete(idx);
                }
            }

            if (dyingContested.size > 0) for (const [idx, d] of dyingContested) {
                const rec = d.rec;
                if (npcByIndexScratch.has(idx)) {
                    if (nowTick - d.diedAtTick > CONTESTED_DEATH_WATCH_TICKS) dyingContested.delete(idx);
                    continue;
                }
                dyingContested.delete(idx);
                if (rec.level !== level) continue;
                expectKill(rec, nowTick);
                contestedDeaths.push({ minX: rec.minX ?? rec.x, maxX: rec.maxX ?? rec.x + rec.size - 1, minZ: rec.minZ ?? rec.z, maxZ: rec.maxZ ?? rec.z + rec.size - 1, level: rec.level, killedAtTick: nowTick, seenBefore: getSeenBeforeForContested(), windowTicks: CONTESTED_VANISH_DROP_TICKS });
            }

            const groundItems: readonly any[] = st.groundItems ?? emptyGround;
            if (contestedDeaths.length > 0 || publicAmmoTiles.size > 0) {
                const groundNow = snapshotGroundCounts(st, level);
                for (let i = contestedDeaths.length - 1; i >= 0; i--) {
                    const d = contestedDeaths[i]!;
                    if (nowTick - d.killedAtTick > (d.windowTicks ?? CONTESTED_DROP_TICKS)) {
                        contestedDeaths.splice(i, 1);
                        continue;
                    }
                    if (d.level !== level) continue;
                    for (const g of groundItems) {
                        if (!g || typeof g.id !== 'number' || g.x < d.minX || g.x > d.maxX || g.z < d.minZ || g.z > d.maxZ) continue;
                        const key = groundPileKey(g, level);
                        if ((groundNow.get(key) ?? 0) <= (d.seenBefore.get(key) ?? 0)) continue;
                        if (!killSpots.some(k => k.onlyKeys?.has(key) && k.killedAtTick === d.killedAtTick)) {
                            killSpots.push({ npcIndex: -1, npcId: -1, x: g.x, z: g.z, size: 1, level, killedAtTick: d.killedAtTick, seenGroundCountsBefore: d.seenBefore, onlyKeys: new Set([key]) });
                        }
                    }
                }
                for (const key of publicAmmoTiles) if (!groundNow.has(key)) publicAmmoTiles.delete(key);
            }
            recordLastGround(groundItems, level);
            // aberrant_specter.rs2 adds up to three herbs in one server tick. Never extend
            // this to older stacks, later arrivals, a contested kill or a second drop wave.
            if (own && spectres.length > 0) for (let i = spectres.length - 1; i >= 0; i--) {
                const { x, z, until } = spectres[i]!;
                const herbs: GroundPile[] = groundItems.filter((p: GroundPile) =>
                    p.x === x && p.z === z && SPECTRE_HERBS.has(p.id));
                if (nowTick <= until && !herbs.length) continue;
                spectres.splice(i, 1);
                if (nowTick > until || herbs.length < 2 || herbs.length > 3 ||
                    herbs.some(p => own.pilesAt(p) || own.isRevealed(p))) continue;
                for (const p of herbs) {
                    const count = herbs.filter(h => h.id === p.id).length;
                    if (count > 1) {
                        own.expectArea({ minX: x, maxX: x, minZ: z, maxZ: z }, nowTick, [p.id], 0, count);
                        break;
                    }
                }
            }
            if (own) {
                let at: { x: number; z: number } | undefined;
                if (typeof curX === 'number' && typeof curZ === 'number') {
                    playerAtScratch.x = curX;
                    playerAtScratch.z = curZ;
                    at = playerAtScratch;
                }
                own.observe(groundItems, nowTick, at);
            }
        },

        noteAttacked(st: any, npc: any, nowTick: number): void {
            if (!st?.player || !npc || typeof npc.index !== 'number' || npc.hp === 0) return;
            const level = st.player.level ?? 0;
            const b = npcBounds(npc);
            const size = npc.size ?? 1;
            const prev = engaged.get(npc.index);
            if (prev) {
                prev.x = b.gx;
                prev.z = b.gz;
                prev.minX = b.minX;
                prev.maxX = b.maxX;
                prev.minZ = b.minZ;
                prev.maxZ = b.maxZ;
                prev.size = size;
                prev.level = level;
                prev.lastSeenTick = nowTick;
            } else {
                engaged.set(npc.index, {
                    index: npc.index,
                    id: npc.id ?? -1,
                    x: b.gx,
                    z: b.gz,
                    minX: b.minX,
                    maxX: b.maxX,
                    minZ: b.minZ,
                    maxZ: b.maxZ,
                    size,
                    level,
                    lastSeenTick: nowTick,
                    contestedByOther: false,
                    seenGroundCountsBefore: snapshotGroundCounts(st, level),
                });
            }
        },

        noteFiredAmmo(st: any, npc: any, ammoId: number, nowTick: number): void {
            prune(nowTick);
            recordFiredAmmoSpot(st, npc, ammoId, nowTick);
        },

        recordSelfTile(x: number, z: number, level: number, tick: number, itemId?: number): void {
            selfTiles.push({ x, z, level, createdAtTick: tick, itemId });
            own?.expectDrop(x, z, tick, itemId === undefined ? undefined : [itemId], itemId === undefined ? OWN_DROP_WINDOW_TICKS : defaultMaxSelfAge);
        },
        expectScriptSpawn(x: number, z: number, level: number, tick: number, itemId: number | undefined, piles: number, windowTicks = defaultMaxSelfAge): void {
            selfTiles.push({ x, z, level, createdAtTick: tick, itemId });
            own?.expectArea({ minX: x, maxX: x, minZ: z, maxZ: z }, tick, itemId === undefined ? undefined : [itemId], windowTicks, piles);
        },
        recordPendingDrop(slot: number, itemId: number, count: number, level: number, tick: number, windowTicks = defaultMaxSelfAge): void {
            for (let i = pendingDrops.length - 1; i >= 0; i--) {
                if (pendingDrops[i]!.slot === slot) pendingDrops.splice(i, 1);
            }
            pendingDrops.push({ slot, itemId, count, level, tick, windowTicks });
        },

        recordKillAt(x: number, z: number, size: number, level: number, tick: number, npcIndex = -1, npcId = -1, seenKeysBefore: Map<string, number> | Set<string> = new Map()): void {
            const seenGroundCountsBefore = seenKeysBefore instanceof Map
                ? new Map(seenKeysBefore)
                : new Map(Array.from(seenKeysBefore, k => [k, 1]));
            expectKill({ x, z, size: Math.max(1, size) }, tick);
            killSpots.push({ npcIndex, npcId, x, z, size: Math.max(1, size), level, killedAtTick: tick, seenGroundCountsBefore });
        },

        noteRevealed(id: number, x: number, z: number, _level: number, tick: number): void {
            own?.markRevealed(x, z, id, tick);
        },

        notePublicAmmo(id, x, z, level, tick, self) {
            if (!own || !firedAmmoIds.has(id)) return;
            if (self) publicAmmoTiles.add(groundPileKey({ id, x, z }, level));
            else own.markRevealed(x, z, id, tick);
        },

        canTakeDeathPile(st, item, nowTick): boolean {
            if (!own) return true;
            own.observe(st?.groundItems ?? [], nowTick, playerTile(st));
            return !own.isRevealed(item) && own.pilesAt(item) <= 1;
        },

        canLoot(st, item, nowTick, canOpts = {}): boolean {
            if (!item || (!canOpts.allowUnreachable && item.reachable === false)) return false;
            const level = st?.player?.level ?? 0;
            if (own) {
                own.observe(st?.groundItems ?? [], nowTick, playerTile(st));
                // Another player can die on the public stack while we walk to it, before a count update reaches us.
                if (publicAmmoTiles.size && publicAmmoTiles.has(groundPileKey(item, level))
                    && st?.nearbyPlayers?.some((p: any) => p && (!p.name || p.name !== st.player?.name))) return false;
                // A fixed spawn has no owner, but a pickup takes the first pile on the tile: with two piles of the item
                // there, one may be another player's drop, unless the account's own script added them all or the item is
                // untradeable. A pile that turned public on the spawn tile is another player's drop, even while the spawn
                // is taken.
                if (isAllowlistedGroundSpawn(item, level, canOpts.extraAllowlist)) {
                    return !own.isRevealed(item) && (own.pilesAt(item) <= 1 || own.isOwn(item) || isUntradeableOwn(item, level));
                }
                if (!own.isOwn(item)) return false;
            } else if (isAllowlistedGroundSpawn(item, level, canOpts.extraAllowlist)) return true;

            const maxAge = canOpts.maxAgeTicks ?? defaultMaxKillAge;
            prune(nowTick, maxAge);

            for (const stTile of selfTiles) {
                if (stTile.level !== level) continue;
                if (stTile.itemId !== undefined && stTile.itemId !== item.id) continue;
                if (stTile.x === item.x && stTile.z === item.z) return true;
            }

            const key = groundPileKey(item, level);
            const nowCount = snapshotGroundCounts(st, level).get(key) ?? 1;
            for (const k of killSpots) {
                if (k.level !== level) continue;
                if (nowTick - k.killedAtTick > maxAge) continue;
                const beforeCount = k.seenGroundCountsBefore.get(key) ?? 0;
                if (nowCount <= beforeCount) continue;
                if (k.onlyKeys && !k.onlyKeys.has(key)) continue;
                if (inNpcFootprint(item, k)) return true;
            }
            for (const spot of firedAmmoSpots) {
                if (spot.level !== level) continue;
                if (spot.ammoId !== item.id) continue;
                if (nowTick - spot.firedAtTick > defaultMaxAmmoAge) continue;
                const beforeCount = spot.seenGroundCountsBefore.get(key) ?? spot.seenBeforeCount;
                if (!own && nowCount <= beforeCount) continue;
                const inFootprint = item.x >= spot.x - 1 && item.x <= spot.x + spot.size && item.z >= spot.z - 1 && item.z <= spot.z + spot.size;
                if (inFootprint) return true;
            }
            return false;
        },

        lootAgeTicks(st, item, nowTick): number {
            if (!item) return 0;
            const level = st?.player?.level ?? 0;
            const key = groundPileKey(item, level);
            const nowCount = snapshotGroundCounts(st, level).get(key) ?? 1;
            let oldest = 0;
            for (const k of killSpots) {
                if (k.level !== level) continue;
                const age = nowTick - k.killedAtTick;
                if (age < 0 || age > defaultMaxKillAge) continue;
                const beforeCount = k.seenGroundCountsBefore.get(key) ?? 0;
                if (nowCount <= beforeCount) continue;
                if (k.onlyKeys && !k.onlyKeys.has(key)) continue;
                if (inNpcFootprint(item, k) && age > oldest) oldest = age;
            }
            return oldest;
        },

        findSafeLoot(st, ids, nowTick, findOpts = {}): any | undefined {
            const want = Array.isArray(ids) ? ids : [ids];
            const maxDist = findOpts.maxDistance ?? 16;
            const exclude = findOpts.excludeKeys;
            const ground: any[] = st?.groundItems ?? [];
            return ground
                .filter((g: any) =>
                    g
                    && want.includes(g.id)
                    && (g.distance ?? 0) <= maxDist
                    && !(exclude && exclude.has(`${g.id}:${g.x}:${g.z}`))
                    && canFitGroundItem(st, g, findOpts.stackableIds?.has(g.id))
                    && this.canLoot(st, g, nowTick, findOpts))
                .sort((a: any, b: any) => (a.distance ?? 0) - (b.distance ?? 0))[0];
        },

        reset(): void {
            engaged.clear();
            killSpots.length = 0;
            spectres.length = 0;
            selfTiles.length = 0;
            firedAmmoSpots.length = 0;
            firedAmmoIds.clear();
            publicAmmoTiles.clear();
            pendingDrops.length = 0;
            contestedDeaths.length = 0;
            dyingContested.clear();
            npcByIndexScratch.clear();
            otherTargetsScratch.clear();
            hasLastGround = false;
            lastGroundLevel = 0;
            lastGroundLen = 0;
            lastGroundId.length = 0;
            lastGroundX.length = 0;
            lastGroundZ.length = 0;
            lastGroundCount.length = 0;
            own?.clear();
        },
    };
}

export async function pickupSafeGroundItem(
    q: any,
    guard: OwnKillLootGuard,
    ids: number | readonly number[],
    opts: {
        extraAllowlist?: readonly FixedGroundSpawn[];
        maxAgeTicks?: number;
        maxDistance?: number;
        stackableIds?: ReadonlySet<number>;
        timeoutTicks?: number;
        allowUnreachable?: boolean;
    } = {},
): Promise<boolean> {
    const tickNow = () => (typeof q.T === 'function' ? q.T() : (q.s?.tick?.() ?? 0));
    const st0 = q.st?.();
    const now0 = tickNow();
    guard.observe(st0, now0);
    const g0 = guard.findSafeLoot(st0, ids, now0, opts);
    if (!g0) return false;
    const before = q.cnt(g0.id);
    const targetId = g0.id;
    const targetX = g0.x;
    const targetZ = g0.z;
    const maxTicks = Math.max(1, opts.timeoutTicks ?? 8);
    const distToTarget = (st: any): number => {
        const px = st?.player?.worldX ?? st?.player?.x;
        const pz = st?.player?.worldZ ?? st?.player?.z;
        if (typeof px === 'number' && typeof pz === 'number') {
            return Math.max(Math.abs(px - targetX), Math.abs(pz - targetZ));
        }
        const matched = (st?.groundItems ?? []).find((it: any) => it?.id === targetId && it.x === targetX && it.z === targetZ);
        return matched?.distance ?? 0;
    };

    let lastDist = distToTarget(st0);
    let lastSentTick = now0;
    await q.s.direct({ type: 'pickupItem', x: targetX, z: targetZ, itemId: targetId, reason: 'SDK own-kill/allowlist loot' });
    if (q.cnt(targetId) > before) return true;

    for (let t = 0; t < maxTicks; t++) {
        await waitTicks(q.s, 1);
        if (q.cnt(targetId) > before) return true;
        const st = q.st?.();
        const now = tickNow();
        guard.observe(st, now);
        if (!st) continue;
        const stillThere = !Array.isArray(st.groundItems)
            || st.groundItems.some((it: any) => it?.id === targetId && it.x === targetX && it.z === targetZ);
        if (!stillThere) return q.cnt(targetId) > before;
        const distNow = distToTarget(st);
        const targetingAnyNpc = st.player?.combat?.targetType === 'npc' && (st.player.combat.targetIndex ?? -1) >= 0;
        const stalled = distNow >= lastDist && now - lastSentTick >= 1;
        if (targetingAnyNpc || stalled) {
            await q.s.direct({ type: 'pickupItem', x: targetX, z: targetZ, itemId: targetId, reason: 'SDK own-kill/allowlist loot retry' });
            lastSentTick = now;
        }
        lastDist = distNow;
    }
    return q.cnt(targetId) > before;
}

const sessionGuards = new WeakMap<object, OwnKillLootGuard>();
const sessionGuardExtraAllowlist = new WeakMap<object, readonly FixedGroundSpawn[] | undefined>();
// Feeds the reveals the session's client recorded into its guard before the guard reads the ground.
const sessionGuardDrains = new WeakMap<OwnKillLootGuard, (tick: number) => void>();

// A plan-row step gets a Proxy of the guarded session (borrowSession) that shares its client, so a lookup
// falls back to the guard key of the client.
const guardKeyOf = (s: object): object | undefined => {
    if (sessionGuards.has(s)) return s;
    const client = (s as { client?: unknown }).client;
    return client && typeof client === 'object' && sessionGuards.has(client) ? client : undefined;
};

export const ownKillLootGuardOf = (s: object): OwnKillLootGuard | undefined => {
    const key = guardKeyOf(s);
    return key ? sessionGuards.get(key) : undefined;
};

/**
 * Queries the active session's `OwnKillLootGuard` (if attached) before issuing a ground `pickupItem`
 * so gather/loot loops skip unowned drops at zero tick cost instead of hitting blocked retries.
 */
export function canSessionLootGroundItem(
    s: object,
    item: { id: number; x: number; z: number; reachable?: boolean },
    opts: { allowUnreachable?: boolean } = {},
): boolean {
    const key = guardKeyOf(s);
    const guard = key ? sessionGuards.get(key) : undefined;
    // An Iron Man account's session with no guard takes nothing: its gate would refuse the packet anyway.
    if (!key || !guard) return !hasIronmanGroundGate((s as { client?: unknown }).client);
    const sess = s as Partial<Pick<Session, 'sdk' | 'tick'>>;
    const st = sess.sdk?.getState?.();
    if (!st?.player) return !hasIronmanGroundGate((s as { client?: unknown }).client);
    const now = typeof sess.tick === 'function' ? sess.tick() : (st.tick ?? 0);
    const level = st.player.level ?? 0;
    const extraAllowlist = sessionGuardExtraAllowlist.get(key);
    sessionGuardDrains.get(guard)?.(now);
    guard.observe(st, now);
    const allowUnreachable = Boolean(opts.allowUnreachable) || isAllowlistedGroundSpawn(item, level, extraAllowlist);
    return guard.canLoot(st, item, now, { allowUnreachable, extraAllowlist });
}

/**
 * Matches a failed pickup result caused by `OwnKillLootGuard`, including via `bot.pickupItem` where
 * the SDK drops `result.reason` and preserves only the guard's message text.
 */
export function isOwnKillLootBlockedResult(res: unknown): boolean {
    if (!res || typeof res !== 'object') return false;
    const r = res as { success?: boolean; reason?: unknown; message?: unknown };
    if (r.success !== false) return false;
    return r.reason === 'own_kill_loot_guard' || /OwnKillLootGuard|own_kill_loot_guard/i.test(String(r.message ?? ''));
}

export interface AttachOwnKillLootGuardOptions {
    guard?: OwnKillLootGuard;
    extraAllowlist?: readonly FixedGroundSpawn[];
    log?: (line: string) => void;
    maxKillAgeTicks?: number;
    maxSelfTileAgeTicks?: number;
    maxFiredAmmoAgeTicks?: number;
}

const TINDERBOX = 590;
const ASHES = 592;
const JOGRE_BONES = 3125;
const BURNT_JOGRE_BONES = 3127;
const LOG_IDS = new Set([1511, 1513, 1515, 1517, 1519, 1521, 2862, 3438, 3440, 3442, 3444, 3446, 3448]);

/**
 * Attaches the loot guard to a session that carries the Iron Man ground gate (inprocess/connect.ts) and has no guard.
 * Without a guard, a gated session can take no pile, the drop of its own kill included (canSessionLootGroundItem).
 * The stage runner attaches the guard to its own sessions (scripts/ironman-live-run/run-module.ts). A script in its own
 * process, such as a partner pre-stage (live-runner.ts runPartnerPrestage), gets it here. Returns true when it
 * attached one.
 */
export function guardGatedSession(
    s: Parameters<typeof attachOwnKillLootGuard>[0],
    opts: AttachOwnKillLootGuardOptions = {},
): boolean {
    if (!hasIronmanGroundGate(s.client) || ownKillLootGuardOf(s)) return false;
    attachOwnKillLootGuard(s, opts);
    return true;
}

/**
 * Enforces strict `OwnKillLootGuard` at the session action boundary (`client.executeBotAction` / `direct`):
 * observes ticks, records engaged NPCs / fired ammo / self-dropped or burned tiles, and blocks `pickupItem`
 * and `spellOnGroundItem` actions for ground items that are neither allowlisted spawns nor own-kill/self drops.
 */
export function attachOwnKillLootGuard(
    s: Pick<Session, 'sdk' | 'tick' | 'onTick' | 'direct'> & Partial<Pick<Session, 'client' | 'ended'>>,
    opts: AttachOwnKillLootGuardOptions = {},
): { guard: OwnKillLootGuard; stop(): void } {
    const existing = ownKillLootGuardOf(s);
    if (existing) return { guard: existing, stop: () => {} };

    const guardClient = s.client && typeof s.client === 'object' ? s.client as object : undefined;
    // The session of a protected Iron Man account carries the ground gate from its login (inprocess/connect.ts).
    const gated = hasIronmanGroundGate(guardClient);
    const guard = opts.guard ?? createOwnKillLootGuard({
        maxKillAgeTicks: opts.maxKillAgeTicks,
        maxSelfTileAgeTicks: opts.maxSelfTileAgeTicks,
        maxFiredAmmoAgeTicks: opts.maxFiredAmmoAgeTicks,
        ...(gated ? { ironman: true } : {}),
    });
    sessionGuards.set(s, guard);
    sessionGuardExtraAllowlist.set(s, opts.extraAllowlist);
    if (guardClient && !sessionGuards.has(guardClient)) {
        sessionGuards.set(guardClient, guard);
        sessionGuardExtraAllowlist.set(guardClient, opts.extraAllowlist);
    }
    const log = opts.log ?? ((line: string) => console.log(line));
    let stopped = false;
    const ironmanRules = () => gated || ironmanGroundRules();

    const drainReveals = (tick: number) => {
        for (const r of drainRevealedGround(guardClient)) guard.noteRevealed?.(r.id, r.x, r.z, r.level, tick);
    };
    sessionGuardDrains.set(guard, drainReveals);

    const tickNow = (st: any) => (typeof s.tick === 'function' ? s.tick() : (st?.tick ?? 0));

    // Why an approved ground action may still not leave the client on an Iron Man account.
    const gateRefusal = (): string | null => gated && !revealLedgerInstalled()
        ? 'the client cannot identify public drops (headless-slim zone.ts or incoming.ts rewrite missing)'
        : null;

    const inspectAction = (action: unknown): { blocked: boolean; reason?: string; message?: string; approve?: { x: number; z: number; id: number; basis: string } } => {
        if (stopped || !action || typeof action !== 'object') return { blocked: false };
        const a = action as Record<string, unknown>;
        const st = s.sdk?.getState?.();
        if (!st?.player) return { blocked: false };
        const now = tickNow(st);
        const level = st.player.level ?? 0;
        drainReveals(now);

        if (a.type === 'interactNpc' || a.type === 'spellOnNpc') {
            const idx = a.npcIndex;
            const npc = typeof idx === 'number' ? (st.nearbyNpcs ?? []).find((n: any) => n?.index === idx) : undefined;
            if (npc) {
                guard.noteAttacked(st, npc, now);
                for (const ammoId of equippedAmmoIds(st)) {
                    guard.noteFiredAmmo(st, npc, ammoId, now);
                }
            }
            return { blocked: false };
        }

        if (a.type === 'dropItem' && typeof a.slot === 'number') {
            const item = (st.inventory ?? []).find((i: any) => i?.slot === a.slot);
            const px = st.player.worldX ?? st.player.x;
            const pz = st.player.worldZ ?? st.player.z;
            if (typeof px === 'number' && typeof pz === 'number') {
                guard.recordSelfTile(px, pz, level, now, item?.id);
            }
            if (item && typeof item.id === 'number') {
                guard.recordPendingDrop?.(a.slot, item.id, item.count ?? 1, level, now);
            }
            return { blocked: false };
        }

        if (a.type === 'useItemOnItem' && typeof a.sourceSlot === 'number' && typeof a.targetSlot === 'number') {
            const inv: any[] = st.inventory ?? [];
            const src = inv.find(i => i?.slot === a.sourceSlot);
            const dst = inv.find(i => i?.slot === a.targetSlot);
            if (src && dst && ((src.id === TINDERBOX && LOG_IDS.has(dst.id)) || (dst.id === TINDERBOX && LOG_IDS.has(src.id)))) {
                const px = st.player.worldX ?? st.player.x;
                const pz = st.player.worldZ ?? st.player.z;
                if (typeof px === 'number' && typeof pz === 'number') {
                    guard.recordSelfTile(px, pz, level, now, ASHES);
                }
                // The server drops the log before it lights it (firemaking.rs2 light_logs_inv), and a click on a prayer ends the
                // light. The log then lies there as the account's own (firemaking.ts relightAction). It shows with the tick that
                // empties its slot, or never when the light comes at once.
                const log = src.id === TINDERBOX ? dst : src;
                guard.recordPendingDrop?.(log.slot, log.id, log.count ?? 1, level, now, 1);
            }
            if (src && dst && ((src.id === TINDERBOX && dst.id === JOGRE_BONES) || (dst.id === TINDERBOX && src.id === JOGRE_BONES))) {
                const px = st.player.worldX ?? st.player.x;
                const pz = st.player.worldZ ?? st.player.z;
                if (typeof px === 'number' && typeof pz === 'number') {
                    guard.recordSelfTile(px, pz, level, now, JOGRE_BONES);
                    guard.recordSelfTile(px, pz, level, now, BURNT_JOGRE_BONES);
                }
            }
            return { blocked: false };
        }

        // On an Iron Man stage, lighting a log on the ground counts like taking it: another player's log ends the status.
        if (a.type === 'pickupItem' || a.type === 'spellOnGroundItem' || (a.type === 'interactGroundItem' && ironmanRules())) {
            const itemId = typeof a.itemId === 'number' ? a.itemId : -1;
            const x = typeof a.x === 'number' ? a.x : NaN;
            const z = typeof a.z === 'number' ? a.z : NaN;
            if (itemId < 0 || !Number.isFinite(x) || !Number.isFinite(z)) return { blocked: false };
            const refuse = (why: string) => {
                log(`OWN_KILL_LOOT_BLOCKED ${JSON.stringify({ id: itemId, x, z, level, tick: now, type: a.type, why })}`);
                return { blocked: true, reason: 'own_kill_loot_guard', message: `OwnKillLootGuard blocked ground item ${itemId} at ${x},${z},${level}: ${why}` };
            };
            const gateWhy = gateRefusal();
            if (gateWhy) return refuse(gateWhy);
            if (a.reason === 'death-recovery') {
                // The account's own death pile: on an Iron Man account only while no other pile of the item lies there.
                if (ironmanRules() && guard.canTakeDeathPile && !guard.canTakeDeathPile(st, { id: itemId, x, z }, now)) {
                    return refuse('death pile tile also holds a pile that is not the account\'s own');
                }
                return { blocked: false, approve: { x, z, id: itemId, basis: 'death-recovery' } };
            }
            if (a.reason === OWN_DROP_BACK) {
                // A stack that this account dropped in an earlier login, by its record (own-drop-record.ts).
                const item = { id: itemId, x, z };
                if (!isOwnDrop(ownDropBefore(s as { name?: string }), item, level, st.groundItems ?? [])
                    || (guard.canTakeDeathPile && !guard.canTakeDeathPile(st, item, now))) return refuse('not a stack of the account\'s own drop record');
                return { blocked: false, approve: { x, z, id: itemId, basis: OWN_DROP_BACK } };
            }
            guard.observe(st, now);
            const matched = (st.groundItems ?? []).find((g: any) => g && g.id === itemId && g.x === x && g.z === z);
            const allowUnreachable = a.type === 'spellOnGroundItem' || isAllowlistedGroundSpawn({ id: itemId, x, z }, level, opts.extraAllowlist);
            const allowed = guard.canLoot(
                st,
                { id: itemId, x, z, reachable: matched?.reachable },
                now,
                { allowUnreachable, extraAllowlist: opts.extraAllowlist },
            );
            if (!allowed) return refuse('not a pile of the account\'s own kill, drop or a fixed spawn');
            return { blocked: false, approve: { x, z, id: itemId, basis: String(a.reason ?? a.type) } };
        }
        return { blocked: false };
    };

    const offTick = s.onTick(() => {
        if (stopped) return;
        const st = s.sdk?.getState?.();
        if (!st) return;
        const now = tickNow(st);
        drainReveals(now);
        guard.observe(st, now);
    });

    // A raw ground packet (OPOBJU, op-obj-u.ts) has no bot action: the gate asks the guard here.
    const offDecider = setGroundDecider(guardClient, (op) => {
        if (stopped) return 'loot guard stopped';
        const gateWhy = gateRefusal();
        if (gateWhy) return gateWhy;
        const st = s.sdk?.getState?.();
        if (!st?.player) return 'no game state';
        const now = tickNow(st);
        drainReveals(now);
        guard.observe(st, now);
        const ok = guard.canLoot(st, { id: op.id, x: op.x, z: op.z }, now, { allowUnreachable: true, extraAllowlist: opts.extraAllowlist });
        return ok ? null : 'not a pile of the account\'s own kill, drop or a fixed spawn';
    });

    const client = s.client as {
        executeBotAction?: (action: unknown) => unknown;
        onPublicGround?: (id: number, x: number, z: number, level: number, self?: boolean) => void;
    } | undefined;
    const onPublicGround = (id: number, x: number, z: number, level: number, self?: boolean) =>
        guard.notePublicAmmo?.(id, x, z, level, s.tick(), self);
    if (client && ironmanRules()) client.onPublicGround = onPublicGround;
    const origExec = client?.executeBotAction;
    const runApproved = (check: ReturnType<typeof inspectAction>, send: () => unknown): unknown => {
        if (!check.approve || !gated) return send();
        approveGroundOp(guardClient, check.approve, check.approve.basis);
        let result: unknown;
        try {
            result = send();
        } catch (e) {
            clearGroundApproval(guardClient);
            throw e;
        }
        if (result && typeof (result as { then?: unknown }).then === 'function') {
            return (result as Promise<unknown>).finally(() => clearGroundApproval(guardClient));
        }
        clearGroundApproval(guardClient);
        return result;
    };
    const execWrapper = typeof origExec === 'function'
        ? function (this: unknown, action: unknown) {
            const check = inspectAction(action);
            if (check.blocked) return { success: false, reason: check.reason, message: check.message };
            return runApproved(check, () => origExec.call(this, action));
        }
        : undefined;
    if (client && execWrapper) client.executeBotAction = execWrapper;

    const origDirect = typeof origExec !== 'function' && typeof s.direct === 'function' ? s.direct : undefined;
    const directWrapper = origDirect
        ? async function (this: unknown, action: Parameters<Session['direct']>[0]) {
            const check = inspectAction(action);
            if (check.blocked) return { success: false, reason: check.reason, message: check.message };
            return runApproved(check, () => origDirect.call(this, action));
        }
        : undefined;
    if (directWrapper) (s as { direct: Session['direct'] }).direct = directWrapper as Session['direct'];

    // A drop sent straight to the SDK (quest-grail.ts and others) skips the bot action path: record it here too, so the
    // pile counts as the account's own when it comes back into view.
    const sdk = s.sdk as { sendDropItem?: (slot: number) => unknown } | undefined;
    const origDrop = sdk?.sendDropItem;
    const dropWrapper = typeof origDrop === 'function'
        ? function (this: unknown, slot: number) {
            inspectAction({ type: 'dropItem', slot });
            return origDrop.call(this, slot);
        }
        : undefined;
    if (sdk && dropWrapper) sdk.sendDropItem = dropWrapper;

    const stop = () => {
        if (stopped) return;
        stopped = true;
        offTick();
        offDecider();
        sessionGuardDrains.delete(guard);
        if (client?.onPublicGround === onPublicGround) delete client.onPublicGround;
        if (client && execWrapper && client.executeBotAction === execWrapper) {
            client.executeBotAction = origExec;
        }
        if (directWrapper && s.direct === directWrapper) {
            (s as { direct: Session['direct'] }).direct = origDirect!;
        }
        if (sdk && dropWrapper && sdk.sendDropItem === dropWrapper) sdk.sendDropItem = origDrop;
        for (const key of [s, guardClient]) {
            if (key && sessionGuards.get(key) === guard) {
                sessionGuards.delete(key);
                sessionGuardExtraAllowlist.delete(key);
            }
        }
    };

    void s.ended?.then(stop, stop);
    return { guard, stop };
}

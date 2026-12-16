// Focused local proof reader. Layout: engine/entity/PlayerLoading.ts; CRC: presets-mm.ts. Version 10 appends
// millisecond playtimes after the parts read here, so versions 5-10 share this layout.
import { readFileSync } from 'node:fs';

function checked(b: Buffer): Buffer {
    if (b.length < 140 || b.readUInt16BE(0) !== 0x2004) throw new Error('invalid local player save');
    if ((Bun.hash.crc32(b.subarray(0, -4)) >>> 0) !== b.readUInt32BE(b.length - 4)) {
        throw new Error('local player save CRC mismatch');
    }
    return b;
}

export interface SaveMeta {
    gender: number;
    afkZones: number[];
    lastAfkZone: number;
    recoveryItems: { id: number; count: number }[];
    levelPlaytime?: number[];
    playtimeMs?: bigint;
    levelPlaytimeMs?: bigint[];
}

export interface PracticeSave {
    version: number;
    position: { x: number; z: number; level: number };
    skills: { index: number; rawExperience: number; xp: number; level: number }[];
    vars: Record<number, number>;
    inventories: Record<number, { slot: number; id: number; count: number }[]>;
    gender?: number;
    afkZones?: number[];
    lastAfkZone?: number;
    recoveryItems?: { id: number; count: number }[];
}

const saveMetaByObject = new WeakMap<PracticeSave, SaveMeta>();

export function saveMetaOf(save: PracticeSave): SaveMeta | undefined {
    return saveMetaByObject.get(save);
}

export function readPracticeSave(path: string): PracticeSave {
    return parsePracticeSave(readFileSync(path));
}

type ParsedWithOffsets = {
    save: PracticeSave;
    meta: SaveMeta;
    levelPlaytimeOffset?: number;
    playtimeMsOffset?: number;
    levelPlaytimeMsOffset?: number;
};

function parseSaveWithOffsets(raw: Uint8Array): ParsedWithOffsets {
    const b = checked(Buffer.from(raw));
    const end = b.length - 4;
    const version = b.readUInt16BE(2);
    if (version < 5 || version > 10) throw new Error(`unsupported local save version${version}`);
    const gender = b.readUInt8(21);
    const skills = Array.from({ length: 21 }, (_, i) => ({
        index: i,
        rawExperience: b.readInt32BE(28 + i * 5),
        xp: Math.trunc(b.readInt32BE(28 + i * 5) / 10),
        level: b.readUInt8(32 + i * 5),
    }));
    let at = 133;
    const u1 = () => b.readUInt8(at++);
    const u2 = () => {
        const n = b.readUInt16BE(at);
        at += 2;
        return n;
    };
    const i4 = () => {
        const n = b.readInt32BE(at);
        at += 4;
        return n;
    };
    const i8 = () => {
        const n = b.readBigInt64BE(at);
        at += 8;
        return n;
    };
    const varInt = () => {
        let byte = u1();
        let n = 0;
        while (byte & 128) {
            n = (n | (byte & 127)) << 7;
            byte = u1();
        }
        return (n | byte) >>> 0;
    };
    const vars: Record<number, number> = {};
    const varCount = u2();
    if (varCount > 10000) throw new Error('invalid saved varp count');
    for (let i = 0; i < varCount; i++) {
        if (version >= 7) {
            const id = u2();
            vars[id] = varInt();
        } else {
            vars[i] = i4();
        }
    }
    const inventories: Record<number, { slot: number; id: number; count: number }[]> = {};
    for (let i = 0, n = u1(); i < n; i++) {
        const type = u2();
        const size = u2();
        if (size > 2000) throw new Error('invalid saved inventory size');
        const items: { slot: number; id: number; count: number }[] = [];
        for (let slot = 0; slot < size; slot++) {
            const id = u2() - 1;
            if (id < 0) continue;
            const short = u1();
            const count = short === 255 ? i4() : short;
            items.push({ slot, id, count });
        }
        inventories[type] = items;
    }
    const afkZones: number[] = [];
    let lastAfkZone = 0;
    if (version >= 3 && at < end) {
        const afkCount = u1();
        for (let i = 0; i < afkCount; i++) afkZones.push(i4());
        lastAfkZone = u2();
    }
    if (version >= 4 && at < end) u1(); // packed chat modes
    if (version >= 6 && at + 8 <= end) at += 8; // last login timestamp
    const recoveryItems: { id: number; count: number }[] = [];
    if (version >= 8 && at + 2 <= end) {
        const recCount = u2();
        for (let i = 0; i < recCount; i++) recoveryItems.push({ id: u2(), count: i4() });
    }
    let levelPlaytimeOffset: number | undefined;
    let levelPlaytime: number[] | undefined;
    if (version >= 9 && at + 21 * 4 <= end) {
        levelPlaytimeOffset = at;
        levelPlaytime = Array.from({ length: 21 }, () => i4());
    }
    let playtimeMsOffset: number | undefined;
    let playtimeMs: bigint | undefined;
    let levelPlaytimeMsOffset: number | undefined;
    let levelPlaytimeMs: bigint[] | undefined;
    if (version >= 10 && at + 22 * 8 <= end) {
        playtimeMsOffset = at;
        playtimeMs = i8();
        levelPlaytimeMsOffset = at;
        levelPlaytimeMs = Array.from({ length: 21 }, () => i8());
    }
    const save: PracticeSave = {
        version,
        position: { x: b.readUInt16BE(4), z: b.readUInt16BE(6), level: b.readUInt8(8) },
        skills,
        vars,
        inventories,
    };
    const meta: SaveMeta = {
        gender,
        afkZones,
        lastAfkZone,
        recoveryItems,
        ...(levelPlaytime ? { levelPlaytime } : {}),
        ...(playtimeMs !== undefined ? { playtimeMs } : {}),
        ...(levelPlaytimeMs ? { levelPlaytimeMs } : {}),
    };
    saveMetaByObject.set(save, meta);
    return {
        save,
        meta,
        levelPlaytimeOffset,
        playtimeMsOffset,
        levelPlaytimeMsOffset,
    };
}

export function parsePracticeSave(raw: Uint8Array): PracticeSave {
    return parseSaveWithOffsets(raw).save;
}

export function parseSaveMeta(raw: Uint8Array): SaveMeta {
    return parseSaveWithOffsets(raw).meta;
}

// Run energy (0-10000) and the server's logged-in tick count (Player.playtime, +1 each tick the account is online),
// from the save header (Player.save).
export function saveClock(raw: Uint8Array): { energy: number; playtime: number } {
    const b = checked(Buffer.from(raw));
    return { energy: b.readUInt16BE(22), playtime: b.readUInt32BE(24) };
}

// The save with its logged-in tick count set to playtime, its v9/v10 per-skill and millisecond clocks rebased
// coherently (levelPlaytime <= playtime, levelPlaytimeMs <= playtimeMs), and its CRC recomputed.
export function withSavePlaytime(raw: Uint8Array, playtime: number): Uint8Array {
    const b = Buffer.from(checked(Buffer.from(raw)));
    const { levelPlaytimeOffset, playtimeMsOffset, levelPlaytimeMsOffset } = parseSaveWithOffsets(b);
    const oldPlaytime = b.readUInt32BE(24);
    const nextPlaytime = Math.max(0, Math.trunc(playtime)) >>> 0;
    const delta = nextPlaytime - oldPlaytime;
    b.writeUInt32BE(nextPlaytime, 24);
    if (levelPlaytimeOffset !== undefined) {
        for (let i = 0; i < 21; i++) {
            const off = levelPlaytimeOffset + i * 4;
            const old = b.readInt32BE(off);
            if (old > 0) {
                const next = Math.max(0, Math.min(nextPlaytime, old + delta));
                b.writeInt32BE(next, off);
            }
        }
    }
    if (playtimeMsOffset !== undefined && levelPlaytimeMsOffset !== undefined) {
        const oldMs = b.readBigInt64BE(playtimeMsOffset);
        let nextMs: bigint;
        if (nextPlaytime === 0) {
            nextMs = 0n;
        } else if (oldPlaytime > 0 && oldMs > 0n) {
            const msPerTick = Math.max(1, Math.round(Number(oldMs) / oldPlaytime));
            const shifted = oldMs + BigInt(delta) * BigInt(msPerTick);
            nextMs = shifted > 0n ? shifted : BigInt(nextPlaytime) * BigInt(msPerTick);
        } else {
            nextMs = BigInt(nextPlaytime) * 150n;
        }
        const deltaMs = nextMs - oldMs;
        b.writeBigInt64BE(nextMs, playtimeMsOffset);
        for (let i = 0; i < 21; i++) {
            const off = levelPlaytimeMsOffset + i * 8;
            const oldLMs = b.readBigInt64BE(off);
            if (oldLMs > 0n) {
                const shifted = oldLMs + deltaMs;
                const nextLMs = shifted < 0n ? 0n : shifted > nextMs ? nextMs : shifted;
                b.writeBigInt64BE(nextLMs, off);
            }
        }
    }
    b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
    return b;
}

// Varp 134 (last_logout) is read only by castlewars_login inside the Castle Wars game map squares
// (vendor/rs-sdk/server/content/scripts/minigames/game_castlewars/scripts/castlewars.rs2). Outside those squares,
// last_logout reflects logout map_clock rather than gameplay state.
const LAST_LOGOUT_VARP = 134;

// Music track unlock bitmasks (musicmulti_1..9, read only by music_playbybutton in music.rs2) and client UI
// preferences (option_brightness, option_music, option_sounds, option_mouse, option_chat): zero gameplay reads.
export const COSMETIC_VARPS: ReadonlySet<number> = new Set([
    20, 21, 22, 23, 24, 25, 298, 311, 346,
    166, 168, 169, 170, 171,
]);

// Bumped whenever the canonical fingerprint schema or exclusion set changes so cached segment keys rotate cleanly.
export const SAVE_FINGERPRINT_VERSION = 2;

export function inCastleWarsGame(pos: { x: number; z: number; level: number }): boolean {
    if (pos.x >= 2368 && pos.x <= 2431 && pos.level >= 0 && pos.level <= 3 && pos.z >= 3072 && pos.z <= 3135) return true;
    return pos.level === 0 && pos.x >= 2368 && pos.x <= 2431 && pos.z >= 9472 && pos.z <= 9535;
}

// The gameplay-relevant state of a save as one hash: position, run energy, gender, exact XP and current level of every
// skill, every non-zero gameplay varp (excluding varp 134 outside Castle Wars and cosmetic music/UI varps; keeping
// varp 300 sa_energy), every non-empty inventory container with exact slots, AFK aggression zone state (afkZones and
// lastAfkZone, which gates NPC aggression at 1000), and pending recoveryItems applied on login. Playtime, body/colors,
// login timestamp, chat modes and millisecond clocks are excluded.
export function saveFingerprint(save: PracticeSave, energy: number): string {
    const meta = saveMetaByObject.get(save);
    const ignoreLastLogout = !inCastleWarsGame(save.position);
    const invs = Object.keys(save.inventories)
        .map(Number)
        .sort((a, b) => a - b)
        .filter(type => save.inventories[type]!.length > 0)
        .map(type => [type, save.inventories[type]!.map(i => [i.slot, i.id, i.count])]);
    const vars = Object.keys(save.vars)
        .map(Number)
        .sort((a, b) => a - b)
        .filter(id => save.vars[id] !== 0 && !COSMETIC_VARPS.has(id) && (!ignoreLastLogout || id !== LAST_LOGOUT_VARP))
        .map(id => [id, save.vars[id]]);
    const state = {
        fv: SAVE_FINGERPRINT_VERSION,
        p: save.position,
        e: energy,
        g: save.gender ?? meta?.gender ?? 0,
        s: save.skills.map(k => [k.rawExperience, k.level]),
        v: vars,
        i: invs,
        a: [save.afkZones ?? meta?.afkZones ?? [], save.lastAfkZone ?? meta?.lastAfkZone ?? 0],
        r: (save.recoveryItems ?? meta?.recoveryItems ?? []).map(item => [item.id, item.count]),
    };
    return new Bun.CryptoHasher('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 32);
}

// Logout acknowledgement can precede the engine's final .sav publication.
// Wait for the actual required state; a timeout retains the unmatched data.
export async function waitPracticeSave(
    path: string,
    ready: (save: PracticeSave) => boolean,
    options: { timeoutMs?: number; intervalMs?: number; read?: () => PracticeSave } = {},
) {
    const deadline = Date.now() + (options.timeoutMs ?? 6000);
    const read = options.read ?? (() => readPracticeSave(path));
    let first: PracticeSave | undefined;
    let last: PracticeSave | undefined;
    let reads = 0;
    let lastError = '';
    do {
        try {
            last = read();
            reads++;
            first ??= last;
            if (ready(last)) return { matched: true, save: last, first, reads, lastError };
        } catch (e) {
            lastError = String(e);
        }
        if (Date.now() >= deadline) break;
        await Bun.sleep(options.intervalMs ?? 250);
    } while (Date.now() <= deadline);
    if (!last) throw new Error(`native save never became readable: ${lastError}`);
    return { matched: false, save: last, first, reads, lastError };
}

// The Iron Man block (rs-sdk Player.save): tag 'IRON', eligible, reason, PvP XP in tenths, shop saving in gp (14 bytes).
// The relog block follows it: tag 'RLOG', the relog total, then the relogs at each of the 21 level stamps (92 bytes).
// Both sit between the v10 body and the CRC. A save without the Iron Man block loads on the server as not an Iron Man
// ("legacy"). A save without the relog block loads with 0 relogs.
export const IRONMAN_SAVE_TAG = 0x49524f4e;
export const IRONMAN_SAVE_BYTES = 14;
export const RELOG_SAVE_TAG = 0x524c4f47;
export const RELOG_SAVE_BYTES = 4 + 4 + 21 * 4;
export const IRONMAN_REASONS = ['none', 'legacy', 'trade', 'grand_exchange', 'duel_stake', 'ground_pickup', 'pvp_loot', 'party_room', 'shop_unstocked', 'shop_price_manipulation', 'pvp_xp'] as const;

export interface SaveIronman {
    eligible: boolean;
    reason: string;
    pvpXp: number;
    shopAdvantageGp: number;
}

export interface SaveRelogs {
    /** Logins after the first (not takeovers or reconnects). Each one adds 6 ticks to every hiscore board's time. */
    relogs: number;
    /** The relog count stamped when each of the 21 boards last reached a new level. */
    levelRelogs: number[];
}

/** Where the tagged blocks start, or null without the Iron Man block. */
function tagBlocks(b: Buffer): { iron: number; relog: number | null } | null {
    const crc = b.length - 4;
    const relog = crc - RELOG_SAVE_BYTES;
    if (relog - IRONMAN_SAVE_BYTES >= 140 && b.readUInt32BE(relog) === RELOG_SAVE_TAG && b.readUInt32BE(relog - IRONMAN_SAVE_BYTES) === IRONMAN_SAVE_TAG) {
        return { iron: relog - IRONMAN_SAVE_BYTES, relog };
    }
    const iron = crc - IRONMAN_SAVE_BYTES;
    return iron >= 140 && b.readUInt32BE(iron) === IRONMAN_SAVE_TAG ? { iron, relog: null } : null;
}

export function ironmanOfSave(raw: Uint8Array): SaveIronman | null {
    const b = checked(Buffer.from(raw));
    const at = tagBlocks(b)?.iron;
    if (at === undefined) return null;
    const reason = b.readUInt8(at + 5);
    return {
        eligible: b.readUInt8(at + 4) === 1,
        reason: IRONMAN_REASONS[reason] ?? `unknown_${reason}`,
        pvpXp: b.readInt32BE(at + 6) / 10,
        shopAdvantageGp: b.readInt32BE(at + 10),
    };
}

export function relogsOfSave(raw: Uint8Array): SaveRelogs | null {
    const b = checked(Buffer.from(raw));
    const at = tagBlocks(b)?.relog;
    if (at === null || at === undefined) return null;
    return { relogs: b.readInt32BE(at + 4), levelRelogs: Array.from({ length: 21 }, (_, i) => b.readInt32BE(at + 8 + i * 4)) };
}

/**
 * A practice copy of a save that loads as an untouched Iron Man: the Iron Man block added, or replaced, and the CRC
 * recomputed. A relog block in the save is kept.
 */
export function withIronmanBlock(raw: Uint8Array): Uint8Array {
    const b = checked(Buffer.from(raw));
    const blocks = tagBlocks(b);
    const body = b.subarray(0, blocks ? blocks.iron : b.length - 4);
    const relog = blocks?.relog != null ? b.subarray(blocks.relog, b.length - 4) : Buffer.alloc(0);
    const out = Buffer.alloc(body.length + IRONMAN_SAVE_BYTES + relog.length + 4);
    body.copy(out, 0);
    out.writeUInt32BE(IRONMAN_SAVE_TAG, body.length);
    out.writeUInt8(1, body.length + 4);
    out.writeUInt8(0, body.length + 5);
    out.writeInt32BE(0, body.length + 6);
    out.writeInt32BE(0, body.length + 10);
    relog.copy(out, body.length + IRONMAN_SAVE_BYTES);
    out.writeUInt32BE(Bun.hash.crc32(out.subarray(0, -4)) >>> 0, out.length - 4);
    return out;
}

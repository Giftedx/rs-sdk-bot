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

export interface PracticeSave {
    version: number;
    position: { x: number; z: number; level: number };
    skills: { index: number; rawExperience: number; xp: number; level: number }[];
    vars: Record<number, number>;
    inventories: Record<number, { slot: number; id: number; count: number }[]>;
}

export function readPracticeSave(path: string): PracticeSave {
    return parsePracticeSave(readFileSync(path));
}

export function parsePracticeSave(raw: Uint8Array): PracticeSave {
    const b = checked(Buffer.from(raw));
    const version = b.readUInt16BE(2);
    if (version < 5 || version > 10) throw new Error(`unsupported local save version${version}`);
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
    return {
        version,
        position: { x: b.readUInt16BE(4), z: b.readUInt16BE(6), level: b.readUInt8(8) },
        skills,
        vars,
        inventories,
    };
}

// Run energy (0-10000) and the server's logged-in tick count (Player.playtime, +1 each tick the account is online),
// from the save header (Player.save).
export function saveClock(raw: Uint8Array): { energy: number; playtime: number } {
    const b = checked(Buffer.from(raw));
    return { energy: b.readUInt16BE(22), playtime: b.readUInt32BE(24) };
}

// The save with its logged-in tick count set to playtime and its CRC made again.
export function withSavePlaytime(raw: Uint8Array, playtime: number): Uint8Array {
    const b = Buffer.from(checked(Buffer.from(raw)));
    b.writeUInt32BE(playtime >>> 0, 24);
    b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
    return b;
}

// Varp 134 (last_logout) is read only by castlewars_login inside the Castle Wars game map squares
// (vendor/rs-sdk/server/content/scripts/minigames/game_castlewars/scripts/castlewars.rs2). Outside those squares,
// last_logout reflects logout map_clock rather than gameplay state.
const LAST_LOGOUT_VARP = 134;

export function inCastleWarsGame(pos: { x: number; z: number; level: number }): boolean {
    if (pos.x >= 2368 && pos.x <= 2431 && pos.level >= 0 && pos.level <= 3 && pos.z >= 3072 && pos.z <= 3135) return true;
    return pos.level === 0 && pos.x >= 2368 && pos.x <= 2431 && pos.z >= 9472 && pos.z <= 9535;
}

// The game state of a save as one hash: position, run energy, exact XP and current level of every skill, every saved
// varp (excluding varp 134 outside Castle Wars) and every inventory slot. Playtime, appearance, login time and the
// millisecond clocks are left out, so two saves that reached the same state by different paths or at different times
// hash the same.
export function saveFingerprint(save: PracticeSave, energy: number): string {
    const ignoreLastLogout = !inCastleWarsGame(save.position);
    const invs = Object.keys(save.inventories).map(Number).sort((a, b) => a - b)
        .map(type => [type, save.inventories[type]!.map(i => [i.slot, i.id, i.count])]);
    const vars = Object.keys(save.vars)
        .map(Number)
        .sort((a, b) => a - b)
        .filter(id => save.vars[id] !== 0 && (!ignoreLastLogout || id !== LAST_LOGOUT_VARP))
        .map(id => [id, save.vars[id]]);
    const state = { p: save.position, e: energy, s: save.skills.map(k => [k.rawExperience, k.level]), v: vars, i: invs };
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

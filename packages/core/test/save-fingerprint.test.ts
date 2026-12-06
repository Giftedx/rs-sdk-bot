import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { parsePracticeSave, parseSaveMeta, saveClock, saveFingerprint, withSavePlaytime } from '../src/player-save';

// The CRC covers every byte but the last four (player-save.ts checked).
function withPlaytime(raw: Uint8Array, playtime: number): Uint8Array {
    const b = Buffer.from(raw);
    b.writeUInt32BE(playtime, 24);
    b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
    return b;
}

const fp = (raw: Uint8Array) => saveFingerprint(parsePracticeSave(raw), saveClock(raw).energy);

describe('save fingerprint', () => {
    const base = { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 1351, count: 1 }], bank: [{ id: 995, count: 25 }] };
    test('reads run energy and the logged-in tick count', () => {
        expect(saveClock(createSaveData(base))).toEqual({ energy: 10000, playtime: 1000 });
        expect(saveClock(withPlaytime(createSaveData(base), 4321)).playtime).toBe(4321);
    });
    test('the same state hashes the same at any playtime and login time', () => {
        const a = fp(createSaveData(base));
        const b = fp(withPlaytime(createSaveData(base), 99_999));
        expect(b).toBe(a);
    });
    test('a different tile, item or skill gives another hash', () => {
        const a = fp(createSaveData(base));
        expect(fp(createSaveData({ ...base, position: { x: 3222, z: 3219, level: 0 } }))).not.toBe(a);
        expect(fp(createSaveData({ ...base, bank: [{ id: 995, count: 26 }] }))).not.toBe(a);
        expect(fp(createSaveData({ ...base, skills: { Cooking: 2 } }))).not.toBe(a);
    });
    test('a rebased clock keeps the state and a valid CRC', () => {
        const raw = createSaveData(base);
        const moved = withSavePlaytime(raw, 873);
        expect(saveClock(moved).playtime).toBe(873);
        expect(fp(moved)).toBe(fp(raw));
    });
    test('last_logout (varp 134) is excluded outside Castle Wars and kept inside Castle Wars', () => {
        const a = parsePracticeSave(createSaveData({ ...base, varps: { 134: 100, 101: 5 } }));
        const b = parsePracticeSave(createSaveData({ ...base, varps: { 134: 524, 101: 5 } }));
        expect(saveFingerprint(a, 10000)).toBe(saveFingerprint(b, 10000));

        // Adversarial: non-134 varp changes (quest points, special attack energy) must miss.
        const diffQuest = parsePracticeSave(createSaveData({ ...base, varps: { 134: 100, 101: 6 } }));
        const diffSpec = parsePracticeSave(createSaveData({ ...base, varps: { 134: 100, 101: 5, 300: 500 } }));
        expect(saveFingerprint(diffQuest, 10000)).not.toBe(saveFingerprint(a, 10000));
        expect(saveFingerprint(diffSpec, 10000)).not.toBe(saveFingerprint(a, 10000));

        // Adversarial: inside Castle Wars game surface and underground zones, varp 134 affects login and must miss.
        for (const position of [{ x: 2400, z: 3100, level: 0 }, { x: 2400, z: 9500, level: 0 }]) {
            const cwA = parsePracticeSave(createSaveData({ ...base, position, varps: { 134: 100 } }));
            const cwB = parsePracticeSave(createSaveData({ ...base, position, varps: { 134: 524 } }));
            expect(saveFingerprint(cwA, 10000)).not.toBe(saveFingerprint(cwB, 10000));
        }
    });

    // Builds a minimal valid v10 save matching PlayerLoading.ts layout for binary-level adversarial tests.
    function buildV10Save(opts: {
        gender?: number;
        energy?: number;
        playtime?: number;
        afkZones?: number[];
        lastAfkZone?: number;
        recoveryItems?: { id: number; count: number }[];
        levelPlaytime?: number[];
        playtimeMs?: bigint;
        levelPlaytimeMs?: bigint[];
        vars?: Record<number, number>;
        bank?: { slot: number; id: number; count: number }[];
    } = {}): Uint8Array {
        const parts: Buffer[] = [];
        const header = Buffer.alloc(133);
        header.writeUInt16BE(0x2004, 0);
        header.writeUInt16BE(10, 2);
        header.writeUInt16BE(3222, 4);
        header.writeUInt16BE(3218, 6);
        header.writeUInt8(0, 8);
        header.writeUInt8(opts.gender ?? 0, 21);
        header.writeUInt16BE(opts.energy ?? 10000, 22);
        header.writeUInt32BE(opts.playtime ?? 1101, 24);
        for (let i = 0; i < 21; i++) {
            header.writeInt32BE(i === 3 ? 11540 : 0, 28 + i * 5);
            header.writeUInt8(i === 3 ? 10 : 1, 32 + i * 5);
        }
        parts.push(header);
        const varEntries = Object.entries(opts.vars ?? {}).map(([k, v]) => [Number(k), v] as const);
        const varBuf = Buffer.alloc(2 + varEntries.length * 7);
        let vat = 0;
        varBuf.writeUInt16BE(varEntries.length, vat); vat += 2;
        for (const [id, val] of varEntries) {
            varBuf.writeUInt16BE(id, vat); vat += 2;
            const bytes: number[] = [];
            let n = val >>> 0;
            bytes.push(n & 0x7f);
            n >>>= 7;
            while (n > 0) { bytes.push((n & 0x7f) | 0x80); n >>>= 7; }
            for (let j = bytes.length - 1; j >= 0; j--) varBuf.writeUInt8(bytes[j]!, vat++);
        }
        parts.push(varBuf.subarray(0, vat));
        if (opts.bank !== undefined) {
            const slots = opts.bank;
            const maxSlot = slots.reduce((m, s) => Math.max(m, s.slot + 1), 0);
            const size = Math.max(4, maxSlot);
            const invBuf = Buffer.alloc(1 + 4 + size * 7);
            let iat = 0;
            invBuf.writeUInt8(1, iat++);
            invBuf.writeUInt16BE(95, iat); iat += 2;
            invBuf.writeUInt16BE(size, iat); iat += 2;
            const bySlot = new Map(slots.map(s => [s.slot, s]));
            for (let s = 0; s < size; s++) {
                const it = bySlot.get(s);
                if (!it) { invBuf.writeUInt16BE(0, iat); iat += 2; continue; }
                invBuf.writeUInt16BE(it.id + 1, iat); iat += 2;
                if (it.count >= 255) { invBuf.writeUInt8(255, iat++); invBuf.writeInt32BE(it.count, iat); iat += 4; }
                else invBuf.writeUInt8(it.count, iat++);
            }
            parts.push(invBuf.subarray(0, iat));
        } else {
            parts.push(Buffer.from([0]));
        }
        const afk = opts.afkZones ?? [52563331, 52743551];
        const afkBuf = Buffer.alloc(1 + afk.length * 4 + 2 + 1 + 8);
        let aat = 0;
        afkBuf.writeUInt8(afk.length, aat++);
        for (const z of afk) { afkBuf.writeInt32BE(z, aat); aat += 4; }
        afkBuf.writeUInt16BE(opts.lastAfkZone ?? 0, aat); aat += 2;
        afkBuf.writeUInt8(0, aat++); // chat modes
        afkBuf.writeBigInt64BE(1_700_000_000_000n, aat); aat += 8;
        parts.push(afkBuf);
        const rec = opts.recoveryItems ?? [];
        const recBuf = Buffer.alloc(2 + rec.length * 6);
        recBuf.writeUInt16BE(rec.length, 0);
        for (let i = 0; i < rec.length; i++) {
            recBuf.writeUInt16BE(rec[i]!.id, 2 + i * 6);
            recBuf.writeInt32BE(rec[i]!.count, 4 + i * 6);
        }
        parts.push(recBuf);
        const lp = Buffer.alloc(21 * 4);
        for (let i = 0; i < 21; i++) lp.writeInt32BE(opts.levelPlaytime?.[i] ?? 0, i * 4);
        parts.push(lp);
        const ms = Buffer.alloc(22 * 8);
        ms.writeBigInt64BE(opts.playtimeMs ?? BigInt((opts.playtime ?? 1101) * 150), 0);
        for (let i = 0; i < 21; i++) ms.writeBigInt64BE(opts.levelPlaytimeMs?.[i] ?? 0n, (i + 1) * 8);
        parts.push(ms);
        const body = Buffer.concat(parts);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0, 0);
        return Buffer.concat([body, crc]);
    }

    test('cosmetic music/UI varps and empty containers hit; semantic fields (afkZones, lastAfkZone, recoveryItems, gender, current level, bank slots) miss', () => {
        const clean = buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }] });
        const baseFp = fp(clean);

        // Safe hits: musicmulti_1..9, client UI preferences, and empty container vs absent container.
        const withMusic = buildV10Save({
            vars: { 101: 5, 20: 1671376407, 25: 1342179886, 298: 42, 311: 8372608, 346: 263826, 166: 3, 168: 1, 169: 4, 170: 1, 171: 1 },
            bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }],
        });
        expect(fp(withMusic)).toBe(baseFp);
        expect(fp(buildV10Save({ bank: [] }))).toBe(fp(buildV10Save({ bank: undefined })));

        // Adversarial MUST-MISS cases:
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], lastAfkZone: 1000 }))).not.toBe(baseFp);
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], lastAfkZone: 995 }))).not.toBe(
            fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], lastAfkZone: 1000 })),
        );
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], afkZones: [52563332, 52743551] }))).not.toBe(baseFp);
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], recoveryItems: [{ id: 995, count: 10 }] }))).not.toBe(baseFp);
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 995, count: 25 }, { slot: 1, id: 1351, count: 1 }], gender: 1 }))).not.toBe(baseFp);
        // Bank slot order stays exact (sortNativeBank depends on bank slot order).
        expect(fp(buildV10Save({ vars: { 101: 5 }, bank: [{ slot: 0, id: 1351, count: 1 }, { slot: 1, id: 995, count: 25 }] }))).not.toBe(baseFp);
        // Current skill level drain (same raw XP) must miss.
        const drained = parsePracticeSave(clean);
        drained.skills[3] = { ...drained.skills[3]!, level: 9 };
        expect(saveFingerprint(drained, 10000)).not.toBe(baseFp);
    });

    test('withSavePlaytime rebases v10 playtimeMs, levelPlaytime, and levelPlaytimeMs coherently', () => {
        const levelPlaytime = Array(21).fill(0);
        const levelPlaytimeMs = Array(21).fill(0n);
        levelPlaytime[14] = 1100;
        levelPlaytimeMs[14] = 165000n;
        levelPlaytime[3] = 20;
        levelPlaytimeMs[3] = 3000n;
        const raw = buildV10Save({ playtime: 1101, playtimeMs: 165150n, levelPlaytime, levelPlaytimeMs });

        const back = withSavePlaytime(raw, 1051);
        const parsedBack = parseSaveMeta(back);
        expect(saveClock(back).playtime).toBe(1051);
        expect(parsedBack.playtimeMs).toBe(157650n);
        expect(parsedBack.levelPlaytime![14]).toBe(1050);
        expect(parsedBack.levelPlaytimeMs![14]).toBe(157500n);
        expect(parsedBack.levelPlaytime![3]).toBe(0);
        expect(parsedBack.levelPlaytimeMs![3]).toBe(0n);
        expect(parsedBack.levelPlaytime!.every(t => t >= 0 && t <= 1051)).toBe(true);
        expect(parsedBack.levelPlaytimeMs!.every(t => t >= 0n && t <= 157650n)).toBe(true);
        expect(fp(back)).toBe(fp(raw));

        const fwd = withSavePlaytime(raw, 2000);
        const parsedFwd = parseSaveMeta(fwd);
        expect(saveClock(fwd).playtime).toBe(2000);
        expect(parsedFwd.playtimeMs).toBe(300000n);
        expect(parsedFwd.levelPlaytime![14]).toBe(1999);
        expect(parsedFwd.levelPlaytimeMs![14]).toBe(299850n);
        expect(fp(fwd)).toBe(fp(raw));

        const zero = withSavePlaytime(raw, 0);
        const parsedZero = parseSaveMeta(zero);
        expect(saveClock(zero).playtime).toBe(0);
        expect(parsedZero.playtimeMs).toBe(0n);
        expect(parsedZero.levelPlaytime!.every(t => t === 0)).toBe(true);
        expect(parsedZero.levelPlaytimeMs!.every(t => t === 0n)).toBe(true);
    });
});


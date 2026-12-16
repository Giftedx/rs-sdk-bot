import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { ironmanOfSave, parsePracticeSave, relogsOfSave, saveFingerprint, saveClock, withIronmanBlock, withSavePlaytime } from '../src/player-save';

const base = { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 1351, count: 1 }], bank: [{ id: 995, count: 25 }] };
const fp = (raw: Uint8Array) => saveFingerprint(parsePracticeSave(raw), saveClock(raw).energy);

describe('the Iron Man block of a save', () => {
    test('a save without the block has no Iron Man state (the server loads it as legacy)', () => {
        expect(ironmanOfSave(createSaveData(base))).toBeNull();
    });

    test('a stamped save reads as an untouched Iron Man, with a valid CRC and the same fingerprint', () => {
        const raw = createSaveData(base);
        const iron = withIronmanBlock(raw);
        expect(ironmanOfSave(iron)).toEqual({ eligible: true, reason: 'none', pvpXp: 0, shopAdvantageGp: 0 });
        expect(iron.length).toBe(raw.length + 14);
        expect(fp(iron)).toBe(fp(raw));
        expect(ironmanOfSave(withIronmanBlock(iron))).toEqual(ironmanOfSave(iron));
        expect(withIronmanBlock(iron).length).toBe(iron.length);
    });

    test('a lost status reads back with its reason', () => {
        const b = Buffer.from(withIronmanBlock(createSaveData(base)));
        const at = b.length - 18;
        b.writeUInt8(0, at + 4);
        b.writeUInt8(5, at + 5);
        b.writeInt32BE(1234, at + 6);
        b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
        expect(ironmanOfSave(b)).toEqual({ eligible: false, reason: 'ground_pickup', pvpXp: 123.4, shopAdvantageGp: 0 });
    });

    test('a playtime rebase keeps the block', () => {
        const iron = withIronmanBlock(createSaveData(base));
        expect(ironmanOfSave(withSavePlaytime(iron, 5000))?.eligible).toBe(true);
    });
});

// rs-sdk e46f281b1 Player.save writes the relog block after the Iron Man block: p4 'RLOG', p4 relogs, 21 x p4 level stamps.
function withRelogBlock(raw: Uint8Array, relogs: number, levelRelogs: number[]): Buffer {
    const b = Buffer.from(raw);
    const out = Buffer.alloc(b.length + 92);
    b.copy(out, 0, 0, b.length - 4);
    let at = b.length - 4;
    out.writeUInt32BE(0x524c4f47, at); at += 4;
    out.writeInt32BE(relogs, at); at += 4;
    for (let i = 0; i < 21; i++, at += 4) out.writeInt32BE(levelRelogs[i] ?? 0, at);
    out.writeUInt32BE(Bun.hash.crc32(out.subarray(0, -4)) >>> 0, out.length - 4);
    return out;
}

describe('the relog block of a save', () => {
    const stamps = Array.from({ length: 21 }, (_, i) => i);
    const saved = () => withRelogBlock(withIronmanBlock(createSaveData(base)), 37, stamps);

    test('the Iron Man block reads the same with a relog block after it', () => {
        expect(ironmanOfSave(saved())).toEqual({ eligible: true, reason: 'none', pvpXp: 0, shopAdvantageGp: 0 });
        expect(relogsOfSave(saved())).toEqual({ relogs: 37, levelRelogs: stamps });
    });

    test('a save from before relogs were counted has no relog block', () => {
        expect(relogsOfSave(withIronmanBlock(createSaveData(base)))).toBeNull();
        expect(relogsOfSave(createSaveData(base))).toBeNull();
    });

    test('a stamped copy keeps the relog block and the fingerprint', () => {
        const b = Buffer.from(saved());
        const at = b.length - 4 - 92 - 14;
        b.writeUInt8(0, at + 4);
        b.writeUInt8(2, at + 5);
        b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
        expect(ironmanOfSave(b)?.reason).toBe('trade');
        const again = withIronmanBlock(b);
        expect(again.length).toBe(b.length);
        expect(ironmanOfSave(again)).toEqual({ eligible: true, reason: 'none', pvpXp: 0, shopAdvantageGp: 0 });
        expect(relogsOfSave(again)).toEqual({ relogs: 37, levelRelogs: stamps });
        expect(fp(again)).toBe(fp(b));
    });
});

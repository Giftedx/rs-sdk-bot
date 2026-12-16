import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { ironmanOfSave, parsePracticeSave, saveFingerprint, saveClock, withIronmanBlock, withSavePlaytime } from '../src/player-save';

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

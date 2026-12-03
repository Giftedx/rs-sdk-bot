import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { parsePracticeSave, saveFingerprint } from '../src/player-save';

// The CRC covers every byte but the last four (player-save.ts checked).
function withPlaytime(raw: Uint8Array, playtime: number): Uint8Array {
    const b = Buffer.from(raw);
    b.writeUInt32BE(playtime, 24);
    b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
    return b;
}

describe('save fingerprint', () => {
    const base = { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 1351, count: 1 }], bank: [{ id: 995, count: 25 }] };
    test('reads run energy and the logged-in tick count', () => {
        const save = parsePracticeSave(createSaveData(base));
        expect(save.energy).toBe(10000);
        expect(save.playtime).toBe(1000);
        expect(parsePracticeSave(withPlaytime(createSaveData(base), 4321)).playtime).toBe(4321);
    });
    test('the same state hashes the same at any playtime and login time', () => {
        const a = saveFingerprint(parsePracticeSave(createSaveData(base)));
        const b = saveFingerprint(parsePracticeSave(withPlaytime(createSaveData(base), 99_999)));
        expect(b).toBe(a);
    });
    test('a different tile, item or skill gives another hash', () => {
        const a = saveFingerprint(parsePracticeSave(createSaveData(base)));
        expect(saveFingerprint(parsePracticeSave(createSaveData({ ...base, position: { x: 3222, z: 3219, level: 0 } })))).not.toBe(a);
        expect(saveFingerprint(parsePracticeSave(createSaveData({ ...base, bank: [{ id: 995, count: 26 }] })))).not.toBe(a);
        expect(saveFingerprint(parsePracticeSave(createSaveData({ ...base, skills: { Cooking: 2 } })))).not.toBe(a);
    });
});

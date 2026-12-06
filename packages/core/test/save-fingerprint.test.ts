import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { parsePracticeSave, saveClock, saveFingerprint, withSavePlaytime } from '../src/player-save';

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
});


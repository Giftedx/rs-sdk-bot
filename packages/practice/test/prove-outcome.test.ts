import { describe, expect, test } from 'bun:test';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { verifyExpectedSave } from '../src/prove-outcome';

describe('prove-outcome declarative save assertions', () => {
    test('verifies skills, inventory/bank items, and position from encoded .sav bytes', () => {
        const bytes = Buffer.from(createSaveData({
            position: { x: 3092, z: 3243, level: 0 },
            skills: { Cooking: 75, Runecraft: 44 },
            inventory: [{ id: 556, count: 27 }],
            bank: [{ id: 1436, count: 100 }],
        }));

        const pass = verifyExpectedSave('alpha', bytes, {
            skills: { Cooking: 70, Runecraft: 40 },
            items: { '556': { in: 'inventory', min: 27 }, '1436': { in: 'bank', min: 50 } },
            position: { x: 3092, z: 3243, level: 0, radius: 2 },
        });
        expect(pass.ok).toBe(true);
        expect(pass.detail).toContain('verified 5 save expectation(s)');

        const fail = verifyExpectedSave('alpha', bytes, {
            skills: { Cooking: 99 },
            items: { '556': { in: 'inventory', min: 50 } },
        });
        expect(fail.ok).toBe(false);
        expect(fail.detail).toContain('skill.Cooking>=99');
        expect(fail.detail).toContain('item.556.inventory');
    });

    test('rejects unchanged save bytes when beforeSha256 matches', () => {
        const bytes = Buffer.from(createSaveData({ position: { x: 3222, z: 3218, level: 0 } }));
        const first = verifyExpectedSave('alpha', bytes, { position: { x: 3222, z: 3218, level: 0, radius: 1 } });
        expect(first.ok).toBe(true);

        const { createHash } = require('node:crypto') as typeof import('node:crypto');
        const sha = createHash('sha256').update(bytes).digest('hex');
        const unchanged = verifyExpectedSave('alpha', bytes, { position: { x: 3222, z: 3218, level: 0, radius: 1 } }, { beforeSha256: sha });
        expect(unchanged.ok).toBe(false);
        expect(unchanged.detail).toContain('no independent state change');
    });
});

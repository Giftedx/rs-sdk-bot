import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ikovBowStringReserve, ikovSouthWall } from './frem-ikov-misc-prep';

test('Ikov returns to the mapped giant room from the final bone using world coordinates', () => {
    const drop = { x: 48, z: 53, worldX: 3112, worldZ: 9829, level: 0 };
    expect(ikovSouthWall(drop)).toBe(true);
    expect(ikovSouthWall({ ...drop, worldZ: 9830 })).toBe(false);
    expect(ikovSouthWall({ ...drop, worldX: 2835 })).toBe(false);
    expect(ikovSouthWall({ ...drop, level: 1 })).toBe(false);
    expect(ikovSouthWall(null)).toBe(false);
});

test('ikovBowStringReserve keeps 1 bow string reserved until Magic shortbow (861) is owned', () => {
    expect(ikovBowStringReserve(0)).toBe(1);
    expect(ikovBowStringReserve(1)).toBe(0);
});

test('quest-ikov retains the player knife after picking up Boots of Lightness', () => {
    const src = readFileSync(join(import.meta.dir, '../generated/quest-ikov.ts'), 'utf8');
    expect(src).toContain('await drop([ITEM.candle]);');
    expect(src).not.toContain('await drop([ITEM.knife, ITEM.candle]);');
});

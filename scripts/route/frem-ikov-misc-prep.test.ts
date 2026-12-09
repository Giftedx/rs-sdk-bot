import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ikovBowStringReserve } from './frem-ikov-misc-prep';

test('ikovBowStringReserve keeps 1 bow string reserved until Magic shortbow (861) is owned', () => {
    expect(ikovBowStringReserve(0)).toBe(1);
    expect(ikovBowStringReserve(1)).toBe(0);
});

test('quest-ikov retains the player knife after picking up Boots of Lightness', () => {
    const src = readFileSync(join(import.meta.dir, '../generated/quest-ikov.ts'), 'utf8');
    expect(src).toContain('await drop([ITEM.candle]);');
    expect(src).not.toContain('await drop([ITEM.knife, ITEM.candle]);');
});

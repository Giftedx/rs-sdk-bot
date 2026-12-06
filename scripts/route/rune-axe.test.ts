import { expect, test } from 'bun:test';
import { HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { RUNE_AXE_ORES_SLOTS, RUNE_PICKAXE, runeAxeKitMissing } from './rune-axe';

test('runeAxeKitMissing skips bank trip only when pickaxe, hammer, and 9 ore slots are ready', () => {
    const ready = runeAxeKitMissing(id => id === RUNE_PICKAXE || id === HAMMER, 2);
    expect(ready).toEqual({ needPick: false, needHammer: false, needBank: false });

    const missingPick = runeAxeKitMissing(id => id === HAMMER, 1);
    expect(missingPick).toEqual({ needPick: true, needHammer: false, needBank: true });

    const missingHammer = runeAxeKitMissing(id => id === RUNE_PICKAXE, 1);
    expect(missingHammer).toEqual({ needPick: false, needHammer: true, needBank: true });

    const crowded = runeAxeKitMissing(id => id === RUNE_PICKAXE || id === HAMMER, 28 - RUNE_AXE_ORES_SLOTS + 1);
    expect(crowded.needBank).toBe(true);
});

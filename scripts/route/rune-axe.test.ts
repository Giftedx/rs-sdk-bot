import { expect, test } from 'bun:test';
import { HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { KNIFE, WILLOW_LOGS, findKnifeResetLog, knifeCut, pickKnifeResetLog } from '../../packages/workers/src/gather/knife-reset';
import { RUNE_AXE_ORES_SLOTS, RUNE_PICKAXE, runeAxeKitMissing, runiteDepletedError } from './rune-axe';
import { parseWaitOffline } from '../../packages/core/src/wait-offline';
import { componentId } from '../../packages/core/src/logout';

test('runeAxeKitMissing skips bank trip only when pickaxe, hammer, and 9 ore slots are ready', () => {
    const ready = runeAxeKitMissing(id => id === RUNE_PICKAXE || id === HAMMER, 2);
    expect(ready).toEqual({ needPick: false, needHammer: false, needBank: false });

    const missingPick = runeAxeKitMissing(id => id === HAMMER, 1);
    expect(missingPick).toEqual({ needPick: true, needHammer: false, needBank: true });

    const missingHammer = runeAxeKitMissing(id => id === RUNE_PICKAXE, 1);
    expect(missingHammer).toEqual({ needPick: false, needHammer: true, needBank: true });

    const crowded = runeAxeKitMissing(id => id === RUNE_PICKAXE || id === HAMMER, 28 - RUNE_AXE_ORES_SLOTS + 1);
    expect(crowded.needBank).toBe(true);

    const hasEightCoal = runeAxeKitMissing(id => id === RUNE_PICKAXE || id === HAMMER, 27, { coal: 8 });
    expect(hasEightCoal).toEqual({ needPick: false, needHammer: false, needBank: false });

    const hasBar = runeAxeKitMissing(id => id === HAMMER, 27, { bar: 1 });
    expect(hasBar).toEqual({ needPick: false, needHammer: false, needBank: false });
});

test('runiteDepletedError emits wait_offline=500 however long the run took: held coal carries into the rerun', () => {
    const msg = runiteDepletedError(30);
    expect(msg).toContain('runite: depleted after 30t');
    expect(parseWaitOffline(msg)).toBe(500);
});

test('rune-axe 3-tick knife fallback accepts willow logs at Fletching 35+ with skill_multi2:make1_a', () => {
    const bank = [{ id: 1265, count: 1 }, { id: KNIFE, count: 1 }, { id: WILLOW_LOGS, count: 145 }];
    expect(pickKnifeResetLog(bank, 35)?.id).toBe(WILLOW_LOGS);
    const inv = [{ id: KNIFE, slot: 2 }, { id: WILLOW_LOGS, slot: 3 }];
    const spec = findKnifeResetLog(inv, 35)!;
    expect(spec.menu).toBe('skill_multi2:make1_a');
    expect(knifeCut(inv, componentId(spec.menu), spec.id)).toEqual([
        { type: 'useItemOnItem', sourceSlot: 2, targetSlot: 3 },
        { type: 'clickComponent', componentId: componentId('skill_multi2:make1_a') },
    ]);
});

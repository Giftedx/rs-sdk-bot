import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { KNIFE, WILLOW_LOGS, findKnifeResetLog, knifeCut, pickKnifeResetLog } from '../../packages/workers/src/gather/knife-reset';
import { RUNE_AXE_ORES_SLOTS, RUNE_PICKAXE, RUNITE_RERUN_COST_TICKS, RUNITE_RESPAWN_TICKS, RUNITE_SCAN_TICKS, runeAxeKitMissing, runiteDepletedError, runiteNoRockStep } from './rune-axe';
import { parseSiteToken } from '../../packages/core/src/site-census';
import { RESPAWN_MARGIN_TICKS, parseWaitOffline, respawnWatch } from '../../packages/core/src/wait-offline';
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

test('runiteDepletedError asks for the full server respawn by default: held coal carries into the rerun', () => {
    expect(RUNITE_RESPAWN_TICKS).toBe(2400);
    const msg = runiteDepletedError(30);
    expect(msg).toContain('runite: depleted after 30t');
    expect(msg).toMatch(/ contested site=heroes-runite$/);
    expect(parseSiteToken(msg)).toBe('heroes-runite');
    expect(parseWaitOffline(msg)).toBe(2400);
    expect(parseWaitOffline(runiteDepletedError(3, 900))).toBe(900);
    expect(parseWaitOffline(runiteDepletedError(3, RUNITE_RERUN_COST_TICKS))).toBeNull();
});

const rockAt = (x: number, z: number, up: boolean) => ({
    id: up ? (x === 2937 ? 2107 : 2106) : 450,
    x,
    z,
    level: 0,
    optionsWithIndex: up ? [{ text: 'Mine' }] : [{ text: 'Prospect' }],
});

test('runiteNoRockStep leaves at once for both rocks seen depleted, with the full respawn', () => {
    const watch = respawnWatch();
    const step = runiteNoRockStep({ locs: [rockAt(2937, 9882, false), rockAt(2941, 9884, false)], watch, tick: 10, emptyTicks: 0 });
    expect(step.action).toBe('leave');
    expect(parseWaitOffline((step as { error: string }).error)).toBe(2400 + RESPAWN_MARGIN_TICKS);
});

test('runiteNoRockStep scans while the rock tiles load, then leaves with the full respawn', () => {
    const watch = respawnWatch();
    expect(runiteNoRockStep({ locs: [], watch, tick: 1, emptyTicks: 0 }).action).toBe('wait');
    const step = runiteNoRockStep({ locs: [], watch, tick: 6, emptyTicks: RUNITE_SCAN_TICKS });
    expect(step.action).toBe('leave');
    expect(parseWaitOffline((step as { error: string }).error)).toBe(2400 + RESPAWN_MARGIN_TICKS);
});

test('runiteNoRockStep sizes the wait to the rest of a respawn it saw start, and waits online when the rock is due', () => {
    const watch = respawnWatch();
    const both = (a: boolean, b: boolean) => [rockAt(2937, 9882, a), rockAt(2941, 9884, b)];
    watch.observe('2941,9884', false, 0);
    watch.observe('2937,9882', true, 100);
    const step = runiteNoRockStep({ locs: both(false, false), watch, tick: 101, emptyTicks: 0 });
    expect(parseWaitOffline((step as { error: string }).error)).toBe(2400 + RESPAWN_MARGIN_TICKS);
    const later = runiteNoRockStep({ locs: both(false, false), watch, tick: 1101, emptyTicks: 0 });
    expect(parseWaitOffline((later as { error: string }).error)).toBe(1400 + RESPAWN_MARGIN_TICKS);

    const due = respawnWatch();
    due.observe('2937,9882', true, 0);
    due.observe('2937,9882', false, 1);
    expect(runiteNoRockStep({ locs: both(false, false), watch: due, tick: 2395, emptyTicks: 0 }).action).toBe('wait');
    const late = runiteNoRockStep({ locs: both(false, false), watch: due, tick: 2395, emptyTicks: 30 });
    expect(parseWaitOffline((late as { error: string }).error)).toBe(2400);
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
    const src = readFileSync('scripts/route/rune-axe.ts', 'utf8');
    expect(src).toContain('if (s.sdk.getState()?.player?.delayed)');
});

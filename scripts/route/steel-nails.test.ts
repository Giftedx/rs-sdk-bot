import { expect, test } from 'bun:test';
import { OVERWORLD_BANKS, findNearestBank } from '../../packages/core/src/bank-trip';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { pickInitialBank, steelBarsFor } from './steel-nails';
import { FALADOR_WEST_BANK } from './smith-unlock';

test('pickInitialBank prefers nearest bank when far from Falador and Falador near Falador', () => {
    const bridge = { x: 2599, z: 3608, level: 0 };
    const banks = nearestBanks(bridge);
    const chosen = pickInitialBank(bridge, banks);
    expect(chosen).not.toEqual(FALADOR_WEST_BANK);
    expect(chosen).toEqual({ x: banks[0]!.x, z: banks[0]!.z, level: banks[0]!.level });

    expect(pickInitialBank({ x: 2960, z: 3380, level: 0 }, banks)).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(undefined, banks)).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(bridge, [])).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(bridge, [{ x: 2947, z: 3368, level: 0 }])).toEqual(FALADOR_WEST_BANK);
    expect(OVERWORLD_BANKS.length).toBeGreaterThan(10);
    expect(findNearestBank({ x: 2610, z: 3090, level: 0 }).name).toBe('Yanille');
    expect(findNearestBank({ x: 2610, z: 3090, level: 0 }, { exclude: ['Yanille'] }).name).toBe('Castle Wars');
});

test('steelBarsFor accounts for nails already held', () => {
    expect(steelBarsFor(8, 8)).toBe(0);
    expect(steelBarsFor(8, 3)).toBe(3);
});

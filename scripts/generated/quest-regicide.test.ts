import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { selectQuestFood } from '../../packages/core/src/sustain';
import { REGICIDE_FOOD, REGICIDE_RESERVED_FOOD, buildSpikeGridReplayTiles, regicideBankWithdrawals, spikeGridBandZ, spikeGridColumnTiles } from './quest-regicide';
import { resolveQuestFood } from './quest-lib';

describe('Regicide cooked rabbit', () => {
    const item = (id: number, slot: number) => ({ id, slot, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
    // The rabbit cooked from a Tirannwn kill sits in a slot before the Falador sharks; hitpoints 34 of 93 at eatAt 45.
    const state = { skills: [{ name: 'Hitpoints', level: 34, baseLevel: 93 }], inventory: [item(3228, 0), item(385, 1)] };
    const food = resolveQuestFood(REGICIDE_FOOD);

    test('the sustain eats a shark, not the rabbit for the lazy guard', () => {
        expect(selectQuestFood(state, { food, eatAt: 45 })?.item.id).toBe(3228);
        expect(selectQuestFood(state, { food, eatAt: 45, reserved: REGICIDE_RESERVED_FOOD })?.item.id).toBe(385);
        expect(selectQuestFood({ ...state, inventory: [item(3228, 0)] }, { food, eatAt: 45, reserved: REGICIDE_RESERVED_FOOD })).toBeNull();
    });

    test('the Falador bank gives its cooked rabbit even when the pack holds a raw one', () => {
        expect(regicideBankWithdrawals(false).map(([re]) => re.test('Cooked rabbit'))).toEqual([false, true, false]);
        expect(regicideBankWithdrawals(true).some(([re]) => re.test('Cooked rabbit'))).toBe(false);
    });
});

describe('Regicide spike grid replay helper', () => {
    test('maps straight paths across all three columns using exact server band z-coords', () => {
        expect(spikeGridBandZ(1)).toBe(9673);
        expect(spikeGridBandZ(5)).toBe(9681);
        expect(buildSpikeGridReplayTiles([3, 3, 3])).toEqual([
            [2476, 9677], [2475, 9677], [2474, 9677],
            [2473, 9677], [2472, 9677], [2471, 9677], [2470, 9677],
            [2469, 9677], [2468, 9677], [2467, 9677],
        ]);
    });

    test('inserts vertical band step tiles on the previous column end x before crossing diagonally', () => {
        expect(spikeGridColumnTiles(0, 4, 2)).toEqual([
            [2476, 9679], [2475, 9679], [2474, 9679],
        ]);
        expect(spikeGridColumnTiles(1, 4, 2)).toEqual([
            [2474, 9676], [2474, 9677], [2474, 9678], [2474, 9679],
            [2473, 9679], [2472, 9679], [2471, 9679], [2470, 9679],
        ]);
        expect(buildSpikeGridReplayTiles([2, 3, 2])).toEqual([
            [2476, 9675], [2475, 9675], [2474, 9675],
            [2474, 9676], [2474, 9677],
            [2473, 9677], [2472, 9677], [2471, 9677], [2470, 9677],
            [2470, 9676], [2470, 9675],
            [2469, 9675], [2468, 9675], [2467, 9675],
        ]);
    });

    test('guards top-level execution and persists savedGridPath across pass(1) and pass(2)', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-regicide.ts'), 'utf8');
        expect(src).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
        expect(src).toContain('let savedGridPath: number[] | null = null;');
        expect(src).toContain('buildSpikeGridReplayTiles(savedGridPath)');
    });
});

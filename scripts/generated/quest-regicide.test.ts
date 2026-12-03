import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSpikeGridReplayTiles, spikeGridBandZ, spikeGridColumnTiles } from './quest-regicide';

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

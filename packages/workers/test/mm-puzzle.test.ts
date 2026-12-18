import { expect, test } from 'bun:test';
import { applyClick, scramble, solvePanel, solved } from '../src/quest/mm-puzzle';

test('the panel finishes even with the full-board search disabled', () => {
    let seed = 7;
    const next = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
    for (let i = 0; i < 128; i++) {
        const start = i ? scramble(255, next) : Array.from({length:25}, (_, j) => 24 - j);
        const board = start.slice();
        const clicks = solvePanel(start, 0);
        expect(clicks).not.toBeNull();
        expect(start).toEqual(board);
        expect(clicks!.every(slot => applyClick(board, slot))).toBe(true);
        expect(solved(board)).toBe(true);
    }
});

test('short panel solutions, malformed reads and unreachable permutations', () => {
    const board = scramble(0);
    expect(solvePanel(board)).toEqual([]);
    applyClick(board, 23);
    expect(solvePanel(board)).toEqual([24]);
    expect(solvePanel(board.slice(1))).toBeNull();
    expect(solvePanel(board.map(x => x === 1 ? 0 : x))).toBeNull();
    [board[0], board[1]] = [2, 1];
    expect(solvePanel(board)).toBeNull();
});

test('the panel search keeps a scramble within 120 moves', () => {
    // 115 moves (23 ticks at 5 clicks a tick) in route chain 50295358473 seed 8 with the old 4096-node search.
    let seed = 11;
    const next = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
    let total = 0;
    for (let i = 0; i < 4; i++) {
        const start = scramble(255, next);
        const board = start.slice();
        const clicks = solvePanel(start)!;
        expect(clicks.every(slot => applyClick(board, slot))).toBe(true);
        expect(solved(board)).toBe(true);
        expect(clicks.length).toBeLessThanOrEqual(120);
        total += clicks.length;
    }
    expect(total / 4).toBeLessThan(100);
});

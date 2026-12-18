import { expect, test } from 'bun:test';
import { witchWindow, witchXAfter } from './quest-ball';

test('the witch walks 1 tile a tick and turns at each end of her row with no stop', () => {
    // Route chain 50237482484 seed 7: 2929 at tick 8360 going east, 2930 at 8361, 2929 at 8362, 2917 at 8374.
    expect(witchXAfter(2929, 1, 1)).toBe(2930);
    expect(witchXAfter(2929, 1, 2)).toBe(2929);
    expect(witchXAfter(2929, 1, 14)).toBe(2917);
    // 2911 at 8394 going east, 2927 at 8410, 2926 at 8417 (she turned at 2930 out of view).
    expect(witchXAfter(2911, 1, 16)).toBe(2927);
    expect(witchXAfter(2911, 1, 23)).toBe(2926);
    expect(witchXAfter(2905, -1, 1)).toBe(2904);
    expect(witchXAfter(2905, -1, 2)).toBe(2905);
    expect(witchXAfter(2917, -1, 52)).toBe(2917);
});

test('a known direction narrows the witch positions a hop must avoid', () => {
    // Without a direction: every x she can reach either way, as before.
    expect(witchWindow(2917, 0, 4)).toEqual([2912, 2922]);
    expect(witchWindow(undefined, 0, 4)).toEqual([2904, 2930]);
    // Going east from 2917, a tile reached in 4 ticks needs her x from 3 to 6 ticks ahead.
    expect(witchWindow(2917, 1, 4)).toEqual([2920, 2923]);
    expect(witchWindow(2917, -1, 4)).toEqual([2911, 2914]);
    // Across a turn at the east end.
    expect(witchWindow(2928, 1, 3)).toEqual([2927, 2930]);
});

import { expect, test } from 'bun:test';
import { shelfRandom } from '../packages/practice/src/live-shelves';
import { fitShelf, playShelf, seenCounts, shelfMiss } from './live-shelves';

const MINUTE = 60_000;

test('each look counts, and the looks of one visit share one weight', () => {
    // Nine looks in one visit at an empty shelf, then three visits to a stocked one.
    const camp = Array.from({ length: 9 }, (_, i) => ({ at: i * MINUTE, count: 0 }));
    const seen = seenCounts([...camp, { at: 60 * MINUTE, count: 40 }, { at: 120 * MINUTE, count: 80 }, { at: 180 * MINUTE, count: 900 }], 100);
    expect(seen).toHaveLength(21);
    expect([seen[0], seen[5], seen[10], seen[15], seen[20]]).toEqual([0, 0, 40, 80, 100]);
});

test('the fitted buyers bring a shelf close to the live counts, closer than a shelf with no buyer', () => {
    // The nature runes of the Magic Guild: one unit restocked each 300 ticks.
    const seen = [0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 12, 26, 31, 39, 75, 96, 126, 173, 297, 445, 1000];
    const { every, miss } = fitShelf(seen, 300);
    expect(every).toBeWithin(5_000, 120_000);
    expect(miss).toBeLessThan(0.08);
    const play = (gap: number) => shelfMiss(seen, Array.from({ length: 12 }, (_, i) => playShelf(seen, gap, 300, shelfRandom(`calm ${i}`))).flat());
    expect(play(0)).toBeGreaterThan(2 * miss);
});

test('a shelf that each look found at one count needs no buyer', () => {
    expect(fitShelf(Array(21).fill(0), 30)).toEqual({ every: 0, miss: 0 });
});

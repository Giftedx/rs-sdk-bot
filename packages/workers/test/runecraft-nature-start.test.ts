import { expect, test } from 'bun:test';
import { AIR_RUINS_TILE, AIR_RUN, CLEAR_WAY, KARAMJA_RUN, natureWay, runClick, SPIDER_WAY, type Tile } from '../src/runecraft/nature-start';

const gap = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const length = (from: Tile, points: readonly Tile[]) => points.reduce((sum, p, i) => sum + gap(i ? points[i - 1]! : from, p), 0);

/** Ticks of a run of two tiles a tick, with the click of a tick in force in the next tick. Counts the ticks without a step. */
function play(from: Tile, points: readonly Tile[]): { ticks: number; idle: number } {
    let at = from, sent = -1, moved = false, ticks = 0, idle = 0;
    while (gap(at, points.at(-1)!) > 0 && ticks < 400) {
        const next = runClick(at, points, sent, moved);
        if (next !== null) sent = next;
        const to = points[sent]!, step = (a: number, b: number) => a + Math.sign(b - a) * Math.min(2, Math.abs(b - a));
        const now: Tile = [step(at[0], to[0]), step(at[1], to[1])];
        moved = gap(now, at) > 0;
        if (!moved) idle++;
        at = now;
        ticks++;
    }
    return { ticks, idle };
}

test('both runs click the next point before the last one ends, so no tick is idle', () => {
    for (const [from, points] of [[[2967, 3378], AIR_RUN], [[2918, 3176], [...KARAMJA_RUN, ...SPIDER_WAY]], [[2918, 3176], [...KARAMJA_RUN, ...CLEAR_WAY]]] as const) {
        const run = play(from, points);
        expect(run.idle).toBe(0);
        expect(run.ticks).toBeLessThanOrEqual(Math.ceil(length(from, points) / 2) + 2);
    }
});

test('the next click waits while the last one has tiles to go, and repeats when the account stands still', () => {
    const points: Tile[] = [[16, 0], [32, 0]];
    expect(runClick([0, 0], points, -1, false)).toBe(0);
    expect(runClick([2, 0], points, 0, true)).toBeNull();
    expect(runClick([2, 0], points, 0, false)).toBe(0);
    expect(runClick([8, 0], points, 0, true)).toBe(1);
    expect(runClick([30, 0], points, 1, true)).toBeNull();
});

test('the Air run ends one tick before the tile of the kit trade', () => {
    expect(gap(AIR_RUN.at(-1)!, AIR_RUINS_TILE)).toBe(2);
});

test('a spider near the short way sends the account round it, a far one does not', () => {
    expect(natureWay([])).toBe(SPIDER_WAY);
    expect(natureWay([[2792, 3112], [2777, 3116]])).toBe(SPIDER_WAY);
    expect(natureWay([[2797, 3113]])).toBe(CLEAR_WAY);
});

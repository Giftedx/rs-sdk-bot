import { expect, test } from 'bun:test';
import { hitBeatTick, planHitBeat, type HitBeatState } from '../src/gather/knife-reset';

function play(ticks: number, hitAt: (t: number) => boolean, expected = hitAt): number[] {
    let s: HitBeatState = { delay: -1, chopping: false };
    const rolls: number[] = [];
    for (let t = 0; t < ticks; t++) {
        const hits = new Set(Array.from({ length: 14 }, (_, i) => t + i).filter(expected));
        const next = hitBeatTick(s, t, planHitBeat(s, t, hits), hitAt(t));
        if (next.roll) rolls.push(t);
        s = next;
    }
    return rolls;
}

test('a swing each 5 ticks gives 2 rolls in 5 ticks', () => {
    expect(play(500, t => t % 5 === 0).length).toBeGreaterThanOrEqual(199);
});

test('without an attacker the knife gives a roll each 3 ticks', () => {
    expect(play(300, () => false)).toHaveLength(100);
});

test('a hit on a chopping player does not cancel its roll', () => {
    expect(hitBeatTick({ delay: 7, chopping: true }, 7, 'none', true)).toEqual({ delay: 7, chopping: true, roll: true });
    expect(hitBeatTick({ delay: 6, chopping: true }, 7, 'clear', true)).toEqual({ delay: 8, chopping: false, roll: false });
});

test('a swing that does not come costs one roll, not the rhythm', () => {
    expect(play(500, t => t % 5 === 0 && t !== 100, t => t % 5 === 0).length).toBeGreaterThanOrEqual(197);
});

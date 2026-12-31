import { expect, test } from 'bun:test';
import { pairTick } from '../src/gather/pair-tick';

const clock = () => {
    let n = 0;
    const heard = new Set<() => void>();
    return { tick: () => n, onTick: (cb: () => void) => { heard.add(cb); return () => { heard.delete(cb); }; }, go: () => { n++; for (const cb of heard) cb(); }, heard };
};

test('the loop waits until the second account has the tick too', async () => {
    const main = clock(), other = clock(), pair = pairTick(main as never, other as never, 1_000);
    other.go(); main.go();
    await pair.both();
    expect(pair.waits).toBe(0);
    // The server plays the second account later now.
    main.go();
    let done = false;
    const both = pair.both().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    other.go();
    await both;
    expect([pair.waits, pair.lost]).toEqual([1, 0]);
    pair.stop();
    expect(other.heard.size).toBe(0);
});

test('a second account that stays behind holds the loop for some ticks only', async () => {
    const main = clock(), other = clock(), pair = pairTick(main as never, other as never, 1);
    other.go(); main.go();
    await pair.both();
    for (let i = 0; i < 6; i++) { main.go(); if (i) other.go(); await pair.both(); }
    expect(pair.lost).toBe(4);
});

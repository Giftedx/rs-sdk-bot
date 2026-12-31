import { expect, test } from 'bun:test';
import { sendClock } from '../src/gather/send-clock';

test('the clock gives the time from a tick to the last send of that tick', () => {
    let at = 0, tick = () => {}, off = false;
    const clock = sendClock({ onTick: cb => { tick = cb; return () => { off = true; }; } }, () => at);
    for (const took of [4, 6, 5, 90]) { at += 400; tick(); at += took; clock.sent(); }
    // Without a new tick a second mark counts nothing.
    at += 50;
    clock.sent();
    expect(clock.text()).toBe('p50=5.0 p99=6.0 max=90.0');
    clock.stop();
    expect(off).toBe(true);
});

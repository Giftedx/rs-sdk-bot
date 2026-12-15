import { expect, test } from 'bun:test';
import { earthPortal } from '../src/bank-artisan/earth-portal';

const edge = { worldX: 2657, worldZ: 4831, level: 0 };
const outside = { worldX: 3303, worldZ: 3477, level: 0 };

function fixture(replies: (boolean | Error)[], arrival: number, stopAt = 100) {
    let tick = 0;
    const sent: number[] = [];
    const frames = new Map<number, typeof edge | undefined>();
    const portal = { id: 2468, x: 2657, z: 4830, optionsWithIndex: [{ opIndex: 1, text: 'Use' }] };
    const stopped = () => tick >= stopAt;
    const s = {
        tick: () => tick,
        onTick: (notify: () => void) => {
            let active = true;
            const next = () => {
                if (!active) return;
                tick++;
                notify();
                if (active) queueMicrotask(next);
            };
            queueMicrotask(next);
            return () => { active = false; };
        },
        sdk: {
            getState: () => ({
                player: frames.has(tick) ? frames.get(tick) : tick >= arrival ? outside : edge,
                nearbyLocs: tick >= arrival ? [] : [portal],
            }),
            findPath: () => ({ reachedDestination: true }),
            sendInteractLoc: async (x: number, z: number, id: number, option: number) => {
                expect([x, z, id, option]).toEqual([2657, 4830, 2468, 1]);
                sent.push(tick);
                const reply = replies[sent.length - 1];
                if (reply instanceof Error) throw reply;
                return { success: reply ?? false };
            },
        },
        bot: { walkTo: async () => { throw Error('already beside the portal'); } },
    };
    const { exitEarth } = earthPortal(s as unknown as Parameters<typeof earthPortal>[0], stopped, () => {
        if (stopped()) throw Error('stopped');
    });
    return { exitEarth, sent, frames, tick: () => tick };
}

test('a rejected Earth portal click can recover on a fresh tick', async () => {
    const f = fixture([false, true], 2);
    await f.exitEarth();
    expect(f.sent).toEqual([0, 1]);
    expect(f.tick()).toBe(2);
});

test('a delayed arrival including a missing player frame needs one portal click', async () => {
    const f = fixture([true], 20);
    f.frames.set(1, undefined);
    await f.exitEarth();
    expect(f.sent).toEqual([0]);
    expect(f.tick()).toBe(20);
});

test('the Earth portal requires the exact landing tile and plane', async () => {
    const f = fixture([true], 4);
    f.frames.set(1, { ...outside, worldX: outside.worldX + 1 });
    f.frames.set(2, { ...outside, worldZ: outside.worldZ - 1 });
    f.frames.set(3, { ...outside, level: 1 });
    await f.exitEarth();
    expect(f.tick()).toBe(4);
    expect(f.sent).toEqual([0]);
});

test('a near miss at the Earth portal retry boundary permits no second dispatch', async () => {
    const f = fixture([true], Infinity);
    f.frames.set(20, { ...outside, worldX: outside.worldX + 1 });
    await expect(f.exitEarth()).rejects.toThrow('earth exit face unobserved');
    expect(f.sent).toEqual([0]);
});

test('an ACK without movement keeps its full arrival window before retrying', async () => {
    const f = fixture([true, true], 21);
    await f.exitEarth();
    await f.exitEarth();
    expect(f.sent).toEqual([0, 20]);
    expect(f.tick()).toBe(21);
});

test('a missing position at the retry boundary permits no second dispatch', async () => {
    const f = fixture([true], Infinity);
    f.frames.set(20, undefined);
    await expect(f.exitEarth()).rejects.toThrow('earth exit face unobserved');
    expect(f.sent).toEqual([0]);
});

test('arrival after a negative reply wins over a retry', async () => {
    const f = fixture([false], 1);
    await f.exitEarth();
    expect(f.sent).toEqual([0]);
});

test('the exit obeys stop and never repeats an outstanding click after stop', async () => {
    const f = fixture([true], 9, 2);
    await expect(f.exitEarth()).rejects.toThrow('stopped');
    expect(f.sent).toEqual([0]);
});

test('cleanup does not reissue an action whose reply was lost', async () => {
    const f = fixture([Error('lost reply')], Infinity);
    await expect(f.exitEarth()).rejects.toThrow('lost reply');
    await expect(f.exitEarth()).rejects.toThrow('earth exit unobserved');
    expect(f.sent).toEqual([0]);
});

test('the main trip and cleanup share a finite portal retry budget', async () => {
    const f = fixture([], Infinity);
    await expect(f.exitEarth()).rejects.toThrow('earth exit unobserved');
    await expect(f.exitEarth()).rejects.toThrow('earth exit unobserved');
    expect(f.sent).toEqual([0, 1, 2]);
});

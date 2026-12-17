import { test, expect } from 'bun:test';
import { checked, xpGained, atTile, levelIs, invGained, standingStill } from '../src/act';
import { fakeSession, at } from './fake';

const wc = (xp: number) => [{ name: 'Woodcutting', level: 1, baseLevel: 1, experience: xp }];

test('checked succeeds when the effect appears on tick 2', async () => {
    const s = fakeSession([at(0, 0), at(0, 0), at(0, 0, 0, { skills: wc(25) })]);
    const p = checked(s as any, { name: 'chop', send: async () => {}, effect: xpGained('Woodcutting'), timeoutTicks: 10 });
    await s.run(3);
    expect(await p).toEqual({ ok: true, ticks: 2 });
});

test('a silent server refusal is reported as rejected, not timeout', async () => {
    const s = fakeSession([at(0, 0), at(0, 0, 0, { opFeedback: { opRejectedCount: 1 } })]);
    const p = checked(s as any, { name: 'chop', send: async () => {}, effect: xpGained('Woodcutting'), timeoutTicks: 10 });
    await s.run(2);
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('rejected');
});

test('a failed precondition never calls send', async () => {
    const s = fakeSession([at(0, 0)]);
    let sent = false;
    const r = await checked(s as any, { name: 'chop', pre: () => 'no axe', send: async () => { sent = true; }, effect: () => true, timeoutTicks: 5 });
    expect(r).toMatchObject({ ok: false, reason: 'precondition', detail: 'no axe' });
    expect(sent).toBe(false);
});

test('no effect within the budget is a timeout', async () => {
    const s = fakeSession([at(0, 0)]);
    const p = checked(s as any, { name: 'chop', send: async () => {}, effect: xpGained('Woodcutting'), timeoutTicks: 3 });
    await s.run(4);
    expect(await p).toMatchObject({ ok: false, reason: 'timeout' });
});

test('an abort signal ends the action as aborted', async () => {
    const s = fakeSession([at(0, 0)]);
    const ac = new AbortController();
    const p = checked(s as any, { name: 'chop', send: async () => {}, effect: xpGained('Woodcutting'), timeoutTicks: 50, signal: ac.signal });
    await s.run(1);
    ac.abort('reflex');
    await s.run(1);
    expect(await p).toMatchObject({ ok: false, reason: 'aborted' });
});

test('effect helpers read tiles, levels and inventory', () => {
    const before = at(0, 0) as any;
    expect(atTile(3, 4, 0, 1)(before, at(3, 5) as any)).toBe(true);
    expect(atTile(3, 4, 0, 1)(before, at(3, 6) as any)).toBe(false);
    expect(levelIs(1)(before, at(0, 0, 1) as any)).toBe(true);
    expect(invGained(/logs/i)(before, at(0, 0, 0, { inventory: [{ slot: 0, id: 1511, name: 'Logs', count: 1 }] }) as any)).toBe(true);
});

test('a send that itself reports failure ends at once as rejected, with its message', async () => {
    const s = fakeSession([at(0, 0)]);
    const p = checked(s as any, { name: 'climb', send: async () => ({ success: false, message: "I can't reach that!" }), effect: xpGained('Woodcutting'), timeoutTicks: 50 });
    await s.run(1);
    const r = await p;
    expect(r).toMatchObject({ ok: false, reason: 'rejected' });
    if (!r.ok) expect(r.detail).toContain("I can't reach that!");
});

test('a known outcome returns at once even while send() is still running (e.g. a long walkTo)', async () => {
    const s = fakeSession([at(0, 0), at(0, 0, 0, { opFeedback: { opRejectedCount: 1 } })]);
    const p = checked(s as any, { name: 'walk', send: () => new Promise(() => {}), effect: xpGained('Woodcutting'), timeoutTicks: 50 });
    await s.run(2);
    const r = await Promise.race([p, Bun.sleep(200).then(() => 'still waiting')]);
    expect(r).toMatchObject({ ok: false, reason: 'rejected' });
});

test('a send() that throws becomes a rejected outcome, not an exception', async () => {
    const s = fakeSession([at(0, 0)]);
    const r = await checked(s as any, { name: 'boom', send: async () => { throw new Error('socket gone'); }, effect: () => false, timeoutTicks: 50 });
    expect(r).toMatchObject({ ok: false, reason: 'rejected', detail: expect.stringContaining('socket gone') });
});

test('a broken effect rejects its action and leaves later tick consumers running', async () => {
    const listeners = new Set<() => void>();
    const s = {
        sdk: { getState: () => ({}) }, tick: () => 0,
        onTick(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    };
    let otherTicks = 0;
    const pending = checked(s, { name: 'broken', send: async () => {}, effect: () => { throw Error('bad observation'); }, timeoutTicks: 5 });
    s.onTick(() => { otherTicks++; });
    expect(() => { for (const listener of listeners) listener(); }).not.toThrow();
    expect(await pending).toMatchObject({ ok: false, reason: 'rejected', detail: expect.stringContaining('bad observation') });
    expect(otherTicks).toBe(1);
    expect(listeners.size).toBe(1);
});

test('an observation read failure rejects its action and releases the tick watch', async () => {
    const listeners = new Set<() => void>();
    let broken = false;
    const s = {
        sdk: { getState: () => { if (broken) throw Error('state unavailable'); return {}; } }, tick: () => 0,
        onTick(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    };
    const pending = checked(s, { name: 'read', send: async () => {}, effect: () => false, timeoutTicks: 5 });
    broken = true;
    expect(() => { for (const listener of listeners) listener(); }).not.toThrow();
    expect(await pending).toMatchObject({ ok: false, reason: 'rejected', detail: expect.stringContaining('state unavailable') });
    expect(listeners.size).toBe(0);
});

test('a dropped climb op ends as stalled once the player stands still, not at the timeout', async () => {
    // Bench trace: the server dropped the Magic Guild stairstop op (act op=-1 kept=false) and the player stood at
    // 2589,3092 on level 1 for the 150-tick leg timeout.
    const stuck = at(2589, 3092, 1);
    const s = fakeSession([at(2591, 3092, 1), stuck]);
    const p = checked(s as any, { name: 'stairstop op1', send: async () => {}, effect: levelIs(0), timeoutTicks: 150, stallTicks: 8, rejectOnFeedback: false });
    await s.run(12);
    const r = await p;
    expect(r).toMatchObject({ ok: false, reason: 'rejected' });
    if (!r.ok) {
        expect(r.detail).toContain('stalled 8 ticks');
        expect(r.ticks).toBeLessThanOrEqual(10);
    }
});

test('a climb animation, a dialog or a walk does not count as standing still', async () => {
    const anim = at(2590, 3092, 1, { player: { worldX: 2590, worldZ: 3092, level: 1, animId: 828 } } as any);
    const s = fakeSession([...Array(12).fill(anim), at(2590, 3088, 0)]);
    const p = checked(s as any, { name: 'stairstop op1', send: async () => {}, effect: levelIs(0), timeoutTicks: 150, stallTicks: 8 });
    await s.run(14);
    expect(await p).toMatchObject({ ok: true });
    expect(standingStill(at(1, 1), at(1, 1, 0, { dialog: { isOpen: true } } as any))).toBe(false);
    expect(standingStill(at(1, 1), at(1, 2))).toBe(false);
    expect(standingStill(at(1, 1), at(1, 1))).toBe(true);
    // Without stallTicks the action keeps its old end: the timeout.
    const t = fakeSession([at(2589, 3092, 1)]);
    const q = checked(t as any, { name: 'stairstop op1', send: async () => {}, effect: levelIs(0), timeoutTicks: 20 });
    await t.run(21);
    expect(await q).toMatchObject({ ok: false, reason: 'timeout' });
});

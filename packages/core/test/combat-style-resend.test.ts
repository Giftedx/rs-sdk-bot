import { expect, test } from 'bun:test';
import { STYLE_RESEND_TICKS, setCombatStyleSeen } from '../src/open-board-style';

// A session whose ticks the test drives. The server applies a style click on the next tick, unless the click is dropped.
function fakeSession(dropFirst: number) {
    const listeners = new Set<() => void>();
    let tick = 0, style = 0, pending: number | undefined, sends = 0;
    const s = {
        sdk: { getState: () => ({ combatStyle: { currentStyle: style } }) },
        tick: () => tick,
        onTick(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    };
    const send = async (want: number) => { sends++; if (sends > dropFirst) pending = want; };
    const step = () => { tick++; if (pending !== undefined) { style = pending; pending = undefined; } for (const l of [...listeners]) l(); };
    return { s, send, step, sends: () => sends, style: () => style };
}

async function drive(f: ReturnType<typeof fakeSession>, run: Promise<boolean>, ticks: number) {
    for (let i = 0; i < ticks; i++) { await Promise.resolve(); await Promise.resolve(); f.step(); }
    return run;
}

test('a dropped style click is sent again and the style is seen', async () => {
    const f = fakeSession(1);
    const run = setCombatStyleSeen(f.s, () => f.send(1), () => f.style() === 1, 12);
    expect(await drive(f, run, 12)).toBe(true);
    expect(f.sends()).toBe(2);
});

test('a style click the server applies is sent once', async () => {
    const f = fakeSession(0);
    const run = setCombatStyleSeen(f.s, () => f.send(1), () => f.style() === 1, 12);
    expect(await drive(f, run, 12)).toBe(true);
    expect(f.sends()).toBe(1);
});

test('a style the server never applies fails after the wait, with one send for each resend gap', async () => {
    const f = fakeSession(Infinity);
    const run = setCombatStyleSeen(f.s, () => f.send(1), () => f.style() === 1, 12);
    expect(await drive(f, run, 20)).toBe(false);
    expect(f.sends()).toBe(12 / STYLE_RESEND_TICKS);
});

test('a style already set sends nothing', async () => {
    const f = fakeSession(0);
    expect(await setCombatStyleSeen(f.s, () => f.send(0), () => f.style() === 0, 12)).toBe(true);
    expect(f.sends()).toBe(0);
});

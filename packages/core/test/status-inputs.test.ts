import { expect, test } from 'bun:test';
import { recordInputs } from '../src/status';

function session(refuse: (a: { type: string }) => boolean) {
    let tick = 10;
    const cbs = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
        sdk: { getState: () => ({ skills: [] }) },
        direct: async (a: { type: string }) => (refuse(a) ? { success: false, reason: 'own_kill_loot_guard' } : { success: true }),
        step: () => { tick++; for (const cb of [...cbs]) cb(); },
    };
    return s;
}

test('a pickup the loot guard refused is not counted beside the attack sent in the same tick', async () => {
    const s = session(a => a.type === 'pickupItem');
    const inputs = recordInputs(s);
    await s.direct({ type: 'pickupItem' });
    await s.direct({ type: 'interactNpc' });
    s.step();
    await s.direct({ type: 'pickupItem' });
    s.step();
    expect(inputs.summary().combos.map(c => c.k).sort()).toEqual(['interactNpc', 'none']);
    inputs.stop();
});

test('a pickup the guard allowed still counts with the attack', async () => {
    const s = session(() => false);
    const inputs = recordInputs(s);
    await s.direct({ type: 'pickupItem' });
    await s.direct({ type: 'interactNpc' });
    s.step();
    expect(inputs.summary().combos.map(c => c.k)).toEqual(['interactNpc+pickupItem']);
    inputs.stop();
});

test('ring-buffer strip keeps exact last 300 ticks and merges explicit none actions with idle ticks', async () => {
    let xp = 100;
    let tick = 1;
    const cbs = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
        sdk: { getState: () => ({ skills: [{ name: 'Magic', experience: xp }] }) },
        direct: async () => ({ success: true }),
        step: (gain = 0) => { tick++; xp += gain; for (const cb of [...cbs]) cb(); },
    };
    const inputs = recordInputs(s);
    // Action literally named 'none' before any empty tick must share the same combo counter as empty ticks.
    await s.direct({ type: 'none' });
    s.step(0);
    s.step(15); // credits +15 XP to the tick-1 'none' action, records empty tick ('none' n=2)
    s.step(5);  // credits +5 XP to the tick-2 empty tick, records empty tick ('none' n=3)
    const expectedDigits: string[] = ['1', '0', '0'];
    for (let i = 0; i < 347; i++) {
        const count = i % 12;
        for (let k = 0; k < count; k++) await s.direct({ type: k % 2 === 0 ? 'walkTo' : 'interactNpc' });
        s.step(count > 0 ? 1 : 0);
        expectedDigits.push(String(Math.min(9, count)));
    }
    const summary = inputs.summary();
    expect(summary.strip).toBe(expectedDigits.slice(-300).join(''));
    expect(summary.strip.length).toBe(300);
    const noneRow = summary.combos.find(c => c.k === 'none');
    expect(noneRow?.n).toBe(3 + Math.ceil(347 / 12));
    expect(noneRow?.xp).toBeGreaterThanOrEqual(20);
    inputs.stop();
});

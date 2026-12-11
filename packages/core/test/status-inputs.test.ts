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

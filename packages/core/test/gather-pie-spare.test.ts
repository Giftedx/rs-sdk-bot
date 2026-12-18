import { expect, test } from 'bun:test';
import { USE_SOURCES, gatherItems, gatherPlan, spareOnHand } from '../src/gather';
import type { Session } from '../src/inprocess';

test('a redberry pie has two spares of dough and redberries: the burnt pie gives the dish back', () => {
    const palace = { x: 3222, z: 3480, level: 0 };
    const seller = (id: number) => (id === 1933 || id === 1951 ? 280 : Infinity);
    const spawns = (id: number) => (id === 2313 ? [{ x: 3222, z: 3494, level: 0 }, { x: 2820, z: 3455, level: 0 }] : id === 1925 ? [{ x: 3220, z: 3490, level: 0 }, { x: 3221, z: 3491, level: 0 }] : []);
    const plan = gatherPlan([{ id: 2325, count: 1 }], palace, spawns, seller, () => [], 99, 1, () => []);
    // The spares are marked, so the gathers and the buys take them only when on hand.
    expect(plan.gathers).toEqual([
        { id: 1925, count: 3, how: 'spawn', spare: 2 }, { id: 1929, count: 3, how: 'use', spare: 2 }, { id: 1953, count: 3, how: 'combine', spare: 2 },
        { id: 2313, count: 1, how: 'spawn' }, { id: 2315, count: 1, how: 'combine' }, { id: 2321, count: 1, how: 'combine' }, { id: 2325, count: 1, how: 'use' },
    ]);
    expect(plan.still).toEqual([{ id: 1933, count: 3, spare: 2 }, { id: 1951, count: 3, spare: 2 }]);
    expect(USE_SOURCES[2325]!.refill).toEqual({ burnt: 2329, back: 2313, remake: [2315, 2321] });
});

test('a gather with no spare marks nothing', () => {
    const plan = gatherPlan([{ id: 1929, count: 2 }], { x: 3222, z: 3480, level: 0 }, id => (id === 1925 ? [{ x: 3220, z: 3490, level: 0 }, { x: 3221, z: 3491, level: 0 }] : []), () => Infinity, () => [], 99, 1, () => []);
    expect(plan.gathers).toEqual([{ id: 1925, count: 2, how: 'spawn' }, { id: 1929, count: 2, how: 'use' }]);
});

test('a spare is on hand for a spawn and for a use or combine whose inputs the pack holds', () => {
    const pack = new Map([[1925, 1], [1933, 1]]);
    const held = (id: number) => pack.get(id) ?? 0;
    expect(spareOnHand({ id: 1925, how: 'spawn' }, held)).toBe(true);
    expect(spareOnHand({ id: 1929, how: 'use' }, held)).toBe(true);
    expect(spareOnHand({ id: 1953, how: 'combine' }, held)).toBe(false);
    pack.set(1929, 1);
    expect(spareOnHand({ id: 1953, how: 'combine' }, held)).toBe(true);
    expect(spareOnHand({ id: 1925, how: 'kill' }, held)).toBe(false);
});

// Route chain 50062386793, knights-sword, all seeds: the third bucket's spawn was bare after two, and the offline
// respawn wait logged the account out ("spawn depleted item=1925 held=2 wait_offline=102").
function bucketSession(onGround: number) {
    let tick = 0;
    const at = { x: 3026, z: 3289 };
    const inv: { id: number; count: number }[] = [];
    const ground = Array.from({ length: onGround }, (_, i) => ({ id: 1925, x: at.x + i + 1, z: at.z, distance: i + 1, reachable: true }));
    const session = {
        sdk: {
            getState: () => ({ inventory: inv, player: { worldX: at.x, worldZ: at.z, level: 0 }, groundItems: ground, nearbyLocs: [] }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: {
            pickupItem: async (p: { x: number }) => {
                ground.splice(ground.findIndex(g => g.x === p.x), 1);
                inv.push({ id: 1925, count: 1 });
                return { success: true };
            },
        },
    } as unknown as Session;
    return { session, inv, ticks: () => tick };
}

test('a spawn gather takes its spares from the ground in view and never waits or logs out for one', async () => {
    for (const onGround of [1, 2, 3]) {
        const { session, inv } = bucketSession(onGround);
        const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 1925, count: 3, how: 'spawn', spare: 2 }],
            async () => ({ ok: true }), { offlineRespawn: true });
        expect(why).toBeNull();
        expect(inv).toHaveLength(onGround);
    }
});

test('a spawn gather short of its needed count still waits offline for the respawn', async () => {
    const { session, inv } = bucketSession(1);
    const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 1925, count: 3, how: 'spawn', spare: 1 }],
        async () => ({ ok: true }), { offlineRespawn: true });
    expect(inv).toHaveLength(1);
    expect(why).toMatch(/^spawn depleted item=1925 held=1 /);
});

test('a gather whose needed count is held does not walk for a spare', async () => {
    const { session, inv } = bucketSession(0);
    inv.push({ id: 1925, count: 1 });
    const walks: unknown[] = [];
    const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: 1925, count: 2, how: 'spawn', spare: 2 }],
        async to => { walks.push(to); return { ok: true }; }, { offlineRespawn: true });
    expect(why).toBeNull();
    expect(walks).toEqual([]);
});

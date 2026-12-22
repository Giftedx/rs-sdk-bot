import { expect, test } from 'bun:test';
import { gatherItems } from '../src/gather';
import { fartherSpawns } from '../src/gather/execute';
import type { Session } from '../src/inprocess';

const SWAMP_TAR = 1939;

// A session in Varrock without Priest in Peril: no route leads into Morytania (x 3400 and up).
test('swamp tar from Varrock: closed Morytania spawns take no walk from the budget, and Lumbridge swamp is reached', async () => {
    let tick = 0, tar = 0, at = { x: 3254, z: 3420 };
    const walks: { x: number; z: number }[] = [];
    const s = {
        sdk: {
            getState: () => ({
                inventory: tar ? [{ id: SWAMP_TAR, count: tar, slot: 0 }] : [],
                player: { worldX: at.x, worldZ: at.z, level: 0 }, nearbyLocs: [],
                groundItems: [{ id: SWAMP_TAR, name: 'Swamp tar', count: 1, x: at.x, z: at.z, level: 0, distance: 0 }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 30, baseLevel: 30 }),
            sendPickup: async () => { tar++; return { success: true }; },
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: { pickupItem: async () => { tar++; return { success: true }; }, dismissBlockingUI: async () => {} },
    } as unknown as Session;
    const why = await gatherItems(s, {} as never, [{ id: SWAMP_TAR, count: 1, how: 'spawn' }], async to => {
        walks.push(to);
        if (to.x >= 3400) return { ok: false, reason: 'precondition', detail: `no route to ${to.x},${to.z},0` };
        at = { x: to.x, z: to.z };
        return { ok: true };
    });
    expect(why).toBeNull();
    expect(walks.length).toBeGreaterThan(6);
    expect(walks.at(-1)!.x).toBeLessThan(3260);
    expect(walks.at(-1)!.z).toBeLessThan(3220);
});

test('fartherSpawns gives one tile a cluster and none of a cluster already listed', () => {
    const t = (x: number, z: number) => ({ x, z, level: 0 });
    expect(fartherSpawns([t(0, 0), t(2, 0), t(200, 0), t(201, 1), t(400, 0)], [t(1, 1)])).toEqual([t(200, 0), t(400, 0)]);
});

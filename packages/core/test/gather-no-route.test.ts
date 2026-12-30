import { expect, test } from 'bun:test';
import { fartherSpawns, gatherItems } from '../src/gather';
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

// The full-pack start of smith-15-unlock: 30 refused pickups of one log at the Wizards' Tower, until the watchdog ended the run after 450 ticks.
const LOG = 1511, SALMON = 329, NO_SPACE = "You don't have enough inventory space to hold that item.";
type Row = { id: number; count: number; slot: number };
const pack = (first: number, size = 28): Row[] => Array.from({ length: size }, (_, slot) => ({ id: slot ? SALMON : first, count: 1, slot }));

/** Gathers from a spawn that is always in view. `answer` plays the server for each pickup and returns its game text. */
async function pickups(inventory: Row[], gather: Parameters<typeof gatherItems>[2][number], answer: (sent: number, inventory: Row[]) => string | null) {
    let tick = 0, sent = 0;
    const gameMessages: { type: number; text: string; tick: number }[] = [];
    const pickup = async () => {
        const text = answer(++sent, inventory);
        tick += 4;
        if (text) gameMessages.push({ type: 0, text, tick });
        return { success: true };
    };
    const s = {
        sdk: {
            getState: () => ({
                inventory, player: { worldX: 3209, worldZ: 3224, level: 2 }, nearbyLocs: [], gameMessages,
                groundItems: [{ id: gather.id, name: 'Item', count: 1, x: 3209, z: 3224, level: 2, distance: 0 }],
            }),
            getEquipment: () => [], getSkill: () => ({ level: 30, baseLevel: 30 }), sendPickup: pickup,
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 0); return () => clearInterval(timer); },
        bot: { pickupItem: pickup, dismissBlockingUI: async () => {} },
    } as unknown as Session;
    return { why: await gatherItems(s, {} as never, [gather], async () => ({ ok: true })), sent };
}

test('a full pack ends a spawn gather at the first item', async () => {
    const full = 'pack full: no slot for item 1511 (spawn)';
    expect(await pickups(pack(SALMON), { id: LOG, count: 1, how: 'spawn' }, () => NO_SPACE)).toEqual({ why: full, sent: 0 });
    // One log in the pack can be a stack as far as the pack shows, so it gets one try.
    expect(await pickups(pack(LOG), { id: LOG, count: 1, how: 'spawn' }, () => NO_SPACE)).toEqual({ why: full, sent: 1 });
});

test('a full pack with the needed count ends the gather well: only the spares lack a slot', async () => {
    const taken = await pickups(pack(SALMON, 27), { id: LOG, count: 3, how: 'spawn', spare: 2 }, (_, inv) => { inv.push({ id: LOG, count: 1, slot: 27 }); return null; });
    expect(taken).toEqual({ why: null, sent: 1 });
});

test('a pickup lost to another player leaves the try of a one-item stack', async () => {
    const taken = await pickups(pack(SWAMP_TAR), { id: SWAMP_TAR, count: 1, how: 'spawn' }, (sent, inv) => { if (sent === 3) inv[0]!.count++; return null; });
    expect(taken).toEqual({ why: null, sent: 3 });
});

test('a gather that got nothing names the last game text', async () => {
    const { why } = await pickups(pack(SALMON, 5), { id: LOG, count: 1, how: 'spawn' }, () => "You can't reach that!");
    expect(why).toBe("gathered 0 of 1 item 1511 (spawn), last game text: You can't reach that!");
});

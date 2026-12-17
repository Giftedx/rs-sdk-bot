import { expect, test } from 'bun:test';
import { gatherItems, nextDue, objSpotter, raceObjTake, standTile } from '../src/gather';
import type { Session } from '../src/inprocess';

const COINS = 995;
type Tile = { x: number; z: number; level: number };
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// A fake server on the engine's tick order (World.ts cycle): actions sent during tick t's callback are processed in
// t+1's processPlayers; the obj respawns in processZones; the state goes out (processClientsOut) and the client runs its
// tick listeners. The rival is processed before our bot in its tick, the worst case for a tie.
function raceWorld(o: { respawnTick: number; rivalTick: number; windowOpen?: boolean; start?: Tile }) {
    let tick = 0, inCallback = false, present = false, rivalGot = false;
    let spawn: Tile = o.start ?? { x: 3226, z: 3506, level: 0 };
    let player = { worldX: spawn.x, worldZ: spawn.z, level: spawn.level };
    const inv: { id: number; count: number; slot: number }[] = [];
    const pending: any[] = [];
    const sends: { tick: number; inCallback: boolean; action: any }[] = [];
    const listeners = new Set<() => void>();
    const state = () => ({
        tick,
        player,
        inventory: inv,
        groundItems: present ? [{ id: COINS, name: 'Coins', count: 1, x: spawn.x, z: spawn.z, distance: cheb({ x: player.worldX, z: player.worldZ }, spawn), reachable: true }] : [],
        nearbyLocs: [],
        dialog: { isOpen: !!o.windowOpen, options: [] },
    });
    const queue = (action: any) => { sends.push({ tick, inCallback, action }); pending.push(action); };
    const step = () => {
        tick++;
        if (present && tick === o.rivalTick) { present = false; rivalGot = true; }
        for (const a of pending.splice(0)) {
            if (a.type === 'pickupItem' && present && a.x === spawn.x && a.z === spawn.z) { present = false; inv.push({ id: COINS, count: 1, slot: inv.length }); }
            if (a.type === 'walkTo') player = { ...player, worldX: a.x, worldZ: a.z };
        }
        if (tick === o.respawnTick) present = true;
        inCallback = true;
        for (const l of [...listeners]) l();
        inCallback = false;
    };
    const timer = setInterval(step, 1);
    const oneTick = () => new Promise<void>(r => { const l = () => { listeners.delete(l); r(); }; listeners.add(l); });
    const session = {
        sdk: {
            getState: state,
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
            sendPickup: async (x: number, z: number, itemId: number) => { queue({ type: 'pickupItem', x, z, itemId }); return { success: true }; },
        },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: (action: any) => { queue(action); return Promise.resolve({ success: true, phase: 'dispatch' }); },
        bot: {
            // The stock SDK take (vendor/rs-sdk/sdk/actions.ts _pickupItemOnce): one tick of wait, then the send.
            pickupItem: async (item: { x: number; z: number; id: number }) => {
                await oneTick();
                await session.sdk.sendPickup(item.x, item.z, item.id);
                return { success: true };
            },
            dismissBlockingUI: async () => {},
        },
    };
    const walk = async (to: Tile) => {
        spawn = to;
        player = { worldX: to.x, worldZ: to.z, level: to.level };
        return { ok: true };
    };
    return {
        session: session as unknown as Session,
        walk,
        sends,
        held: () => inv.length,
        rivalGot: () => rivalGot,
        stop: () => clearInterval(timer),
    };
}

test('a spawn gather takes a respawn ahead of a rival that takes it one tick after the earliest take', async () => {
    // The item respawns in tick 5 and is in tick 5's state. The earliest take is processed in tick 6; the rival takes it
    // in tick 7. The stock SDK take (one tick of wait) is processed in tick 7, after the rival.
    const w = raceWorld({ respawnTick: 5, rivalTick: 7 });
    try {
        const why = await gatherItems(w.session, {} as Parameters<typeof gatherItems>[1], [{ id: COINS, count: 1, how: 'spawn' }], w.walk);
        expect(why).toBeNull();
        expect(w.held()).toBe(1);
        expect(w.rivalGot()).toBe(false);
        const take = w.sends.filter(x => x.action.type === 'pickupItem');
        expect(take).toHaveLength(1);
        // Sent in the tick callback of the state that first shows the item, not in a later microtask or tick.
        expect(take[0]!.tick).toBe(5);
        expect(take[0]!.inCallback).toBe(true);
    } finally {
        w.stop();
    }
});

test('the race holds the take for the caller while a window is open', async () => {
    const w = raceWorld({ respawnTick: 2, rivalTick: 100, windowOpen: true });
    try {
        const r = await raceObjTake(w.session, {
            items: st => st.groundItems,
            held: st => st.inventory.length,
            sendable: (_, st) => !st.dialog.isOpen,
            timeoutTicks: 10,
        });
        expect(r.kind).toBe('fallback');
        expect(w.sends).toHaveLength(0);
    } finally {
        w.stop();
    }
});

test('a tie lost to the server player order reads as lost, not taken', async () => {
    const w = raceWorld({ respawnTick: 2, rivalTick: 3 });
    try {
        const r = await raceObjTake(w.session, { items: st => st.groundItems, held: st => st.inventory.length, timeoutTicks: 10 });
        expect(r.kind).toBe('lost');
        if (r.kind === 'lost') expect(r.sentTick).toBe(2);
        expect(w.held()).toBe(0);
    } finally {
        w.stop();
    }
});

test('an obj spotter times each tile, measures the respawn and names the tile due back first', () => {
    const A = { x: 10, z: 10, level: 0 }, B = { x: 12, z: 10, level: 0 };
    const sp = objSpotter(COINS, [A, B]);
    const frame = (items: Tile[], at = { worldX: 10, worldZ: 10, level: 0 }) => ({ player: at, groundItems: items.map(t => ({ id: COINS, x: t.x, z: t.z })) });
    for (let t = 0; t <= 2; t++) sp.observe(frame([A, B]), t);
    sp.observe(frame([B]), 3);
    sp.observe(frame([]), 4);
    sp.observe(frame([]), 5);
    let spot = sp.snapshot(5);
    expect(spot.rocks.find(r => r.x === A.x)).toMatchObject({ up: false, depletedAtMs: 3 });
    expect(spot.rocks.find(r => r.x === B.x)).toMatchObject({ up: false, depletedAtMs: 4 });
    expect(standTile(spot, [A, B])).toEqual(A);
    // Out of view (more than 15 tiles away, or another level): no change.
    expect(sp.observe(frame([A], { worldX: 40, worldZ: 10, level: 0 }), 6)).toEqual([]);
    expect(sp.observe(frame([A], { worldX: 10, worldZ: 10, level: 1 }), 6)).toEqual([]);
    for (let t = 6; t < 103; t++) sp.observe(frame([]), t);
    sp.observe(frame([A]), 103);
    spot = sp.snapshot(103);
    expect(spot.respawnTicks).toBe(100);
    expect(nextDue(spot, 103, 999, 5)).toEqual({ x: A.x, z: A.z, dueTicks: 0 });
    sp.observe(frame([]), 104);
    // A left at 104, B is due at 4 + 100.
    expect(nextDue(sp.snapshot(104), 104, 999, 5)).toEqual({ x: B.x, z: B.z, dueTicks: 0 });
    // A change seen after a gap has no known time: no depletion time, only the first look.
    sp.observe(frame([B]), 105);
    sp.observe(frame([]), 110);
    expect(sp.snapshot(110).rocks.find(r => r.x === B.x)).toEqual({ x: B.x, z: B.z, up: false, downSinceMs: 110 });
});

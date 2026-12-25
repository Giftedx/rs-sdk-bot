import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { npcTravel, type Travel } from '../src/travel';
import { walkRoute } from '../src/walk';

const records = JSON.parse(readFileSync('knowledge/npc-travel.json', 'utf8')).records as any[];
const shantay = npcTravel([records.find(r => r.id === 'shantay_guard_still:kharidian-desert-south-of-shantay-pass')])[0]!;

// The Shantay Guard moves the player from 3303,3118 to 3304,3115 (shantay_pass.rs2:105). The start tile is 3 tiles
// from the landing, so "within 8 tiles of the landing" is true before the player talks to the guard.
function fixture(t: Travel, end: { x: number; z: number } | null) {
    let tick = 0;
    const calls: any[] = [];
    const state: any = {
        player: { worldX: t.from!.x, worldZ: t.from!.z - 1, level: 0 },
        nearbyNpcs: [{ index: 7, name: (t.run as { npc: string }).npc, distance: 1 }],
        nearbyLocs: [],
        dialog: { isOpen: false, isWaiting: false, options: [] },
    };
    const s: any = {
        sdk: { getState: () => state, getDialog: () => state.dialog, sendClickDialog: async () => ({ success: true }) },
        tick: () => tick,
        onTick: (cb: () => void) => { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: any) => { calls.push(a); if (a.type === 'interactNpc' && end) Object.assign(state.player, { worldX: end.x, worldZ: end.z }); return { success: true }; },
        bot: { walkTo: async () => ({ success: true }) },
    };
    return { s, calls, run: () => walkRoute(s, [{ kind: 'travel', travel: t, at: t.from!, to: t.to }], { maxRetriesPerLeg: 1 }) };
}

test('the Shantay Guard edge is a short NPC passage', () => {
    expect(shantay.from).toMatchObject({ x: 3303, z: 3118, level: 0 });
    expect(shantay.to).toMatchObject({ x: 3304, z: 3115, level: 0 });
    expect(shantay.run).toMatchObject({ how: 'npc', npc: 'Shantay Guard' });
});

test('a short NPC passage arrives only on its landing', async () => {
    const through = fixture(shantay, { x: 3304, z: 3115 });
    expect(await through.run()).toMatchObject({ ok: true });
    expect(through.calls.filter(c => c.type === 'interactNpc')).toHaveLength(1);
    // The guard did not move the player: still north of the gate, 2 tiles from the landing.
    const stuck = fixture(shantay, null);
    expect(await stuck.run()).toMatchObject({ ok: false, reason: 'timeout' });
});

test('the toll gate passage from 3267,3229 is not done one tile short of its landing', async () => {
    const toll = npcTravel(records.filter(r => r.id === 'borderguard1:al-kharid-east-of-the-toll-gate'))
        .find(t => t.from!.x === 3267 && t.from!.z === 3229)!;
    expect(toll.to).toMatchObject({ x: 3268, z: 3227, level: 0 });
    // heroes-quest seeds 8 and 9: the player stepped to 3267,3228 (west of the gate, diagonal to the landing) during
    // the talk. That is not a crossing: the walk after it went round the fence (101 ticks against a floor of 11).
    const short = fixture(toll, { x: 3267, z: 3228 });
    expect(await short.run()).toMatchObject({ ok: false, reason: 'timeout' });
    const through = fixture(toll, { x: 3268, z: 3227 });
    expect(await through.run()).toMatchObject({ ok: true });
});

test('on the tile of the guard the passage steps to the free side nearest the gate, then talks', async () => {
    const toll = npcTravel(records.filter(r => r.id === 'borderguard1:al-kharid-east-of-the-toll-gate'))
        .find(t => t.from!.x === 3267 && t.from!.z === 3229)!;
    const play = async (x: number, z: number) => {
        const f = fixture(toll, null), state = f.s.sdk.getState(), steps: string[] = [];
        Object.assign(state.player, { worldX: x, worldZ: z });
        state.nearbyNpcs = [{ index: 7, id: 925, name: 'Border Guard', x: 3267, z: 3229, size: 1, distance: 0 }];
        // The fence stands east of the guard, and the tile north of him is not free.
        const flags = new Int32Array(104 * 104).fill(0x280100), base = { x: 3217, z: 3179 };
        const set = (tx: number, tz: number, flag: number) => { flags[(tx - base.x) * 104 + tz - base.z] = flag; };
        set(3267, 3229, 0x8); set(3268, 3229, 0x80); set(3266, 3229, 0); set(3267, 3228, 0x8);
        f.s.client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: base.x, mapBuildBaseZ: base.z };
        f.s.direct = async (a: any) => {
            steps.push(a.type === 'walkTo' ? `walk ${a.x},${a.z}` : a.type);
            if (a.type === 'walkTo') Object.assign(state.player, { worldX: a.x, worldZ: a.z });
            // Hosted run 51715528836, seed 7: four talks from the guard's own tile got no answer in 25 ticks.
            else if (state.player.worldX !== 3267 || state.player.worldZ !== 3229) Object.assign(state.player, { worldX: 3268, worldZ: 3227 });
            return { success: true };
        };
        return { result: await f.run(), steps };
    };
    const under = await play(3267, 3229);
    expect(under.steps).toEqual(['walk 3267,3228', 'interactNpc']);
    expect(under.result).toMatchObject({ ok: true });
    const beside = await play(3266, 3229);
    expect(beside.steps).toEqual(['interactNpc']);
    expect(beside.result).toMatchObject({ ok: true });
});

test('an NPC passage right after a bank left with no wait waits for the bank to read closed', async () => {
    // bank-trip.ts leaveBank: the bank reads open until the next tick. The guard's loop stops on an open interface, so
    // the passage first waits for the closed state (one tick) instead of failing on the open bank.
    const f = fixture(shantay, { x: 3304, z: 3115 });
    const state = f.s.sdk.getState();
    state.bank = { isOpen: true };
    let tick = 0;
    f.s.tick = () => tick;
    f.s.onTick = (cb: () => void) => { queueMicrotask(() => { tick++; state.bank.isOpen = false; cb(); }); return () => {}; };
    const direct = f.s.direct;
    const sentAt: number[] = [];
    f.s.direct = async (a: any) => { if (a.type === 'interactNpc') sentAt.push(tick); return direct(a); };
    expect(await f.run()).toMatchObject({ ok: true });
    expect(sentAt).toEqual([1]);
});

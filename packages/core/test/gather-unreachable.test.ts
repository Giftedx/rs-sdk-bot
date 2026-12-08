import { expect, test } from 'bun:test';
import { gatherItems } from '../src/gather';
import type { Session } from '../src/inprocess';

const COINS = 995, BONES = 526;

function spawnSession(reply: { success: boolean; reason?: string; message?: string }) {
    let tick = 0, pickups = 0, at = { x: 3226, z: 3506 };
    const session = {
        sdk: {
            getState: () => ({
                inventory: [],
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: [{ id: COINS, x: at.x, z: at.z, distance: 1, reachable: true }],
                nearbyLocs: [],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: { pickupItem: async () => { pickups++; return reply; } },
    } as unknown as Session;
    const walks: { x: number; z: number }[] = [];
    const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
    return { session, walk, counts: () => ({ pickups, walks }) };
}

function killSession() {
    let tick = 0, attacks = 0, at = { x: 3198, z: 3355 };
    const session = {
        sdk: {
            getState: () => ({
                inventory: [],
                player: { worldX: at.x, worldZ: at.z, level: 0 },
                groundItems: [],
                nearbyLocs: [],
                nearbyNpcs: [{ id: 41, index: 1, name: 'Chicken', x: at.x, z: at.z, distance: 2, inCombat: false, reachable: false }],
            }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
        bot: { attack: async () => { attacks++; return { success: true }; } },
    } as unknown as Session;
    const walks: { x: number; z: number }[] = [];
    const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
    return { session, walk, counts: () => ({ attacks, walks, tick }) };
}

const near = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= 20;

test('an unreachable ground spawn leaves its cluster on the first cant_reach reply', async () => {
    const f = spawnSession({ success: false, reason: 'cant_reach', message: 'Cannot reach Coins: no route' });
    const result = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: COINS, count: 100, how: 'spawn' }], f.walk);
    expect(result).toContain('gathered 0 of 100 item 995 (spawn)');
    const { pickups, walks } = f.counts();
    expect(walks.length).toBeGreaterThan(1);
    expect(walks.length).toBeLessThanOrEqual(6);
    expect(pickups).toBe(walks.length);
    walks.forEach((w, i) => walks.slice(0, i).forEach(v => expect(near(w, v)).toBe(false)));
});

test('a kill source whose matching NPCs are all unreachable skips the cluster without idling', async () => {
    const f = killSession();
    const result = await gatherItems(f.session, {} as Parameters<typeof gatherItems>[1], [{ id: BONES, count: 25, how: 'kill' }], f.walk);
    expect(result).toContain('gathered 0 of 25 item 526 (kill)');
    const { attacks, walks, tick } = f.counts();
    expect(attacks).toBe(0);
    expect(walks.length).toBeGreaterThan(1);
    expect(walks.length).toBeLessThanOrEqual(6);
    expect(tick).toBeLessThan(10);
    walks.forEach((w, i) => walks.slice(0, i).forEach(v => expect(near(w, v)).toBe(false)));
});

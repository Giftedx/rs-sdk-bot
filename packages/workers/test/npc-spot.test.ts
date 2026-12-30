import { expect, test } from 'bun:test';
import { genericCombatNpcIds, runGenericCombatSession } from '../src/combat/melee-gather';
import { killWalk, npcSpotter, respawnStand, strikeOnSight } from '../src/combat/npc-spot';
import { clientStep } from '../../core/src/reach';

const WIZARD = [...genericCombatNpcIds('wizard')][0]!;
const ATTACK = [{ text: 'Attack', opIndex: 2 }];
const npcAt = (index: number, x: number, z: number, extra: Record<string, unknown> = {}) =>
    ({ kind: 'npc', index, id: WIZARD, name: 'Wizard', x, z, tileX: x, tileZ: z, size: 1, distance: 3, hp: null, maxHp: null, inCombat: false, targetIndex: -1, reachable: true, optionsWithIndex: ATTACK, ...extra });

test('the spotter measures a respawn from the tick an NPC leaves the view near it to the tick it comes back', () => {
    const sp = npcSpotter({ ids: new Set([WIZARD]) });
    const me = { x: 3110, z: 3162 };
    for (let t = 1; t <= 5; t++) sp.observe([npcAt(7, 3115, 3166)], me, t);
    for (let t = 6; t <= 25; t++) sp.observe([], me, t);
    // A death with no respawn seen yet gives no spawn tile, so nothing is due.
    expect(sp.next(25)).toBeNull();
    sp.observe([npcAt(7, 3114, 3165)], me, 26);
    expect(sp.get(7)).toMatchObject({ up: true, spawn: { x: 3114, z: 3165 }, respawnTicks: 20 });
    sp.observe([npcAt(7, 3114, 3165)], me, 27);
    sp.observe([], me, 28);
    expect(sp.next(30)).toEqual({ index: 7, spawn: { x: 3114, z: 3165 }, size: 1, dueTicks: 18 });
    // A spawn more than NPC_RESPAWN_LATE_TICKS past its due came back out of sight: it is not due any more.
    expect(sp.next(48 + 6)).toBeNull();
});

test('a skipped tick or a spawn out of view gives no measurement and no due spawn', () => {
    const me = { x: 3110, z: 3162 };
    const gap = npcSpotter({ ids: new Set([WIZARD]) });
    gap.observe([npcAt(7, 3114, 3165)], me, 1);
    gap.observe([], me, 3);
    gap.observe([npcAt(7, 3114, 3165)], me, 4);
    expect(gap.get(7)?.respawnTicks).toBeUndefined();
    const far = npcSpotter({ ids: new Set([WIZARD]) });
    far.observe([npcAt(7, 3114, 3165)], me, 1);
    far.observe([], me, 2);
    // The watcher walks to the bank: the spawn tile leaves its view, so the death tick is lost.
    far.observe([], { x: 3092, z: 3243 }, 3);
    far.observe([npcAt(7, 3114, 3165)], me, 50);
    expect(far.get(7)?.respawnTicks).toBeUndefined();
    expect(far.get(7)?.spawn).toBeUndefined();
});

test('the stand tile is the side neighbour of the spawn footprint nearest the watcher, never a corner', () => {
    const due = { index: 7, spawn: { x: 3114, z: 3165 }, size: 1, dueTicks: 4 };
    expect(respawnStand(due, { x: 3110, z: 3162 })).toEqual({ x: 3113, z: 3165 });
    expect(respawnStand(due, { x: 3110, z: 3162 }, new Set(['3113,3165']))).toEqual({ x: 3114, z: 3164 });
    // A size-2 NPC: its spawn tile is the south-west tile of the footprint.
    expect(respawnStand({ ...due, size: 2 }, { x: 3120, z: 3165 })).toEqual({ x: 3116, z: 3165 });
    expect(respawnStand(null, { x: 0, z: 0 })).toBeUndefined();
});

test('a stand tile that holds a blocking loc or sits behind a wall is never picked', () => {
    // The Wizards' Tower ground floor (m48_49): the diagonal brickwall on 3107,3159 north of the spawn 3107,3158 and
    // the table on 3111,3159. A walk to either tile never arrives (hosted seed 11: 1,240 ticks at 3107,3160).
    const flags = new Int32Array(104 * 104);
    const base = { x: 3072, z: 3136 };
    const at = (x: number, z: number) => (x - base.x) * 104 + (z - base.z);
    flags[at(3107, 3159)] = 0x100;
    flags[at(3111, 3159)] = 0x100;
    // A wall on the east side of 3108,3158 parts it from 3109,3158.
    flags[at(3108, 3158)] = 0x8;
    flags[at(3109, 3158)] = 0x80;
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: base.x, mapBuildBaseZ: base.z };
    const me = { x: 3107, z: 3160 };
    const probe = clientStep(client, () => ({ ...me, level: 0 }))!;
    const step = (a: { x: number; z: number }, b: { x: number; z: number }) => probe({ ...a, level: 0 }, { ...b, level: 0 });
    const due = { index: 7, spawn: { x: 3107, z: 3158 }, size: 1, dueTicks: 4 };
    expect(respawnStand(due, me)).toEqual({ x: 3107, z: 3159 });
    expect(respawnStand(due, me, new Set(), step)).toEqual({ x: 3106, z: 3158 });
    const table = { ...due, spawn: { x: 3110, z: 3159 } };
    expect(respawnStand(table, { x: 3112, z: 3159 })).toEqual({ x: 3111, z: 3159 });
    expect(respawnStand(table, { x: 3112, z: 3159 }, new Set(), step)).toEqual({ x: 3110, z: 3158 });
    // The walled side: the stand 3108,3158 of the spawn 3109,3158 is a free tile, but the wall parts it from the spawn.
    const walled = { ...due, spawn: { x: 3109, z: 3158 } };
    expect(respawnStand(walled, { x: 3106, z: 3158 })).toEqual({ x: 3108, z: 3158 });
    expect(respawnStand(walled, { x: 3106, z: 3158 }, new Set(), step)).toEqual({ x: 3109, z: 3157 });
    // No collision map: the probe is absent and the stand is the nearest neighbour as before.
    expect(clientStep({}, () => null)).toBeNull();
    expect(probe({ x: 3107, z: 3159, level: 0 }, { x: 3107, z: 3157, level: 0 })).toBeNull();
});

// A fake world: each step is one server tick. A click sent in tick t is processed in tick t+1 (processClientsIn), in
// send order; the first processed attack owns the NPC (single-way combat: player_in_combat_check).
function world(script: (tick: number, w: { npcs: any[]; rivalClick(): void }) => void) {
    let tick = 0, dispatching = false;
    const listeners = new Set<() => void>();
    const clicks: { who: 'us' | 'rival'; tick: number; inCallback: boolean }[] = [];
    const npcs: any[] = [];
    let owner: 'us' | 'rival' | undefined;
    const player: any = { worldX: 3110, worldZ: 3162, level: 0, lifeId: 1, respawnCount: 0, isDead: false, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } };
    const inventory = Array.from({ length: 20 }, (_, slot) => ({ id: 385, name: 'Shark', count: 1, slot }));
    const s: any = {
        name: 'npc-spot', client: { selfSlot: 1, npc: {} }, tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({ player, inventory, equipment: [{ id: 1333, count: 1, slot: 3, name: 'Rune scimitar' }], nearbyNpcs: npcs, nearbyLocs: [], nearbyPlayers: [], groundItems: [], bank: { isOpen: false } }),
            getInventory: () => inventory,
            getSkill: (name: string) => (name === 'Hitpoints' ? { name, level: 50, baseLevel: 50, experience: 0 } : undefined),
            getStateAge: () => 0,
        },
        bot: {}, bankObservation: () => null,
        direct: async (a: any) => { if (a.type === 'interactNpc') clicks.push({ who: 'us', tick, inCallback: dispatching }); return { success: true }; },
    };
    const step = () => {
        tick++;
        for (const c of clicks) if (c.tick === tick - 1) owner ??= c.who;
        npcs.length = 0;
        script(tick, { npcs, rivalClick: () => clicks.push({ who: 'rival', tick, inCallback: true }) });
        dispatching = true;
        for (const f of [...listeners]) f();
        dispatching = false;
    };
    const pump = async (done: () => boolean, max = 400) => {
        for (let i = 0; i < max && !done(); i++) {
            step();
            await new Promise(r => setTimeout(r, 0));
        }
    };
    return { s, player, clicks, owner: () => owner, pump, setTick: (n: number) => { tick = n; } };
}

test('strikeOnSight sends the attack inside the tick callback of the first state that shows the target', async () => {
    const w = world((t, x) => { if (t >= 3) x.npcs.push(npcAt(7, 3111, 3162)); if (t === 4) x.rivalClick(); });
    let result: any;
    const run = strikeOnSight(w.s, st => st?.nearbyNpcs?.[0], { ticks: 10 }).then(r => (result = r));
    await w.pump(() => result !== undefined);
    await run;
    expect(result?.index).toBe(7);
    expect(w.clicks[0]).toEqual({ who: 'us', tick: 3, inCallback: true });
    await w.pump(() => w.owner() !== undefined, 3);
    expect(w.owner()).toBe('us');
});

// The generic combat loop at the Wizards' Tower. A rival kills wizard 7 twice; the loop learns its spawn tile and its
// 20-tick respawn, waits beside the spawn, and attacks on the first tick the wizard shows. The rival clicks 1 tick later.
test('the generic combat loop waits beside the spawn due soonest and wins the respawn on its first visible tick', async () => {
    const SPAWN = { x: 3114, z: 3165 }, rivalOn = { inCombat: true, targetIndex: 32768 + 5 };
    let stopAt = Infinity;
    const w = world((t, x) => {
        if (t <= 5) x.npcs.push(npcAt(7, 3115, 3166, rivalOn));
        else if (t >= 26 && t <= 29) x.npcs.push(npcAt(7, SPAWN.x, SPAWN.z, rivalOn));
        else if (t === 50) x.npcs.push(npcAt(7, SPAWN.x, SPAWN.z));
        else if (t === 51) { x.npcs.push(npcAt(7, SPAWN.x, SPAWN.z, { inCombat: true, targetIndex: 32768 + 1 })); x.rivalClick(); }
        if (t === 52) stopAt = t;
    });
    const walks: { x: number; z: number; tol: number }[] = [];
    let result: any;
    const run = runGenericCombatSession(w.s, {
        target: 'wizard', cap: 1000, env: {}, stop: () => false,
        walk: async (x, z, tol) => { walks.push({ x, z, tol }); w.player.worldX = x; w.player.worldZ = z; return true; },
    }).then(r => (result = r));
    await w.pump(() => w.s.tick() >= stopAt);
    w.setTick(100_000);
    await w.pump(() => result !== undefined, 20);
    await run;
    expect(walks).toEqual([{ x: 3113, z: 3165, tol: 0 }]);
    expect(w.clicks.filter(c => c.who === 'us')[0]).toEqual({ who: 'us', tick: 50, inCallback: true });
    expect(w.owner()).toBe('us');
});

test('the walk between two kills goes once to the next target, and else to the spawn that is due soonest', () => {
    const spotter = npcSpotter({ ids: new Set([WIZARD]) });
    const me = { worldX: 3110, worldZ: 3162, level: 0 }, walks: string[] = [];
    let now = 0, blocked = false;
    const s = { tick: () => now, sdk: { getState: () => ({ player: me }) },
        direct: async (a: { type: string; x: number; z: number }) => { walks.push(`${a.type} ${a.x},${a.z}`); return { success: true }; } };
    const walk = killWalk(s as never, { spotter, inReach: () => !blocked });
    // Beside the target: no walk.
    expect([walk.toward(npcAt(3, 3111, 3162)), walks]).toEqual([true, []]);
    expect(walk.toward(npcAt(3, 3115, 3162))).toBe(true);
    now = 1;
    expect(walk.toward(npcAt(3, 3115, 3162))).toBe(true);
    expect(walks).toEqual(['walkTo 3114,3162']);
    // No spawn is known, then two are dead: 7 is due at tick 48 and 8 at tick 40.
    expect(walk.toSpawn()).toBe(false);
    const view = (...n: { index: number }[]) => spotter.observe(n as never, { x: me.worldX, z: me.worldZ }, now);
    const a = npcAt(7, 3116, 3166), b = npcAt(8, 3104, 3162);
    for (const [t, n] of [[2, [a, b]], [3, []], [23, [a, b]], [24, [a, b]]] as const) for (now = Math.max(now + 1, t); now <= t; now++) view(...n);
    for (now = 4; now < 23; now++) view();
    // Skipped ticks give no measurement, so watch one full round.
    for (now = 30; now <= 32; now++) view(a, b);
    for (now = 33; now < 53; now++) view();
    for (now = 53; now < 55; now++) view(a, b);
    for (now = 55; now < 60; now++) view(a);
    for (now = 60; now < 63; now++) view();
    walks.length = 0;
    expect(walk.toSpawn(5)).toBe(false);
    blocked = true;
    expect(walk.toSpawn()).toBe(false);
    blocked = false;
    expect(walk.toSpawn()).toBe(true);
    expect(walks).toEqual(['walkTo 3105,3162']);
    me.worldX = 3105;
    expect([walk.toSpawn(), walks.length]).toEqual([true, 1]);
});

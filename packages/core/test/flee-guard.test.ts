import { test, expect } from 'bun:test';
import { pulseCoversMelee, startPrayerGuard } from '../src/prayer-guard';
import { watchRandomEvents } from '../src/randomevents';
import { installHpFloor } from '../src/hp-floor';

const wizard = (index: number, combatLevel: number | undefined) =>
    ({ index, id: 13, name: 'Wizard', combatLevel, x: 3213, z: 3462, tileX: 3213, tileZ: 3462, distance: 1, targetIndex: 32768 + 5 });

// A fake session for the flee guard: the player stands at (3212,3462) with no food, NPC 7 targets it.
// `reply` answers each action that reaches the client; `step` lets the send results settle before the next tick.
function fake(opts: { hp: number; maxHp: number; combatLevel?: number; events?: boolean; reply?: (a: any) => any }) {
    let t = 0;
    const listeners = new Set<() => void>(), sent: any[] = [], safe: string[] = [], lines: string[] = [];
    const st: any = {
        player: { worldX: 3212, worldZ: 3462, level: 0, hp: opts.hp, maxHp: opts.maxHp, animId: -1 }, inventory: [],
        nearbyNpcs: [wizard(7, opts.combatLevel)], nearbyPlayers: [], groundItems: [],
    };
    const s: any = {
        name: 'x', bot: {}, tick: () => t, sdk: { getState: () => ({ ...st, tick: t }), send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => { sent.push({ t, ...a }); return opts.reply ? opts.reply(a) : { success: true }; }, ended: new Promise(() => {}),
    };
    const w = watchRandomEvents(s, {
        pf: null, ifReader: null, danger: new Map(), events: opts.events ?? false, log: l => lines.push(l),
        flee: { hp: 0.3, onSafe: d => safe.push(d) },
    });
    const step = async (n = 1) => {
        for (let i = 0; i < n; i++) { t++; for (const l of [...listeners]) l(); await new Promise(r => setTimeout(r, 0)); }
    };
    const walks = () => sent.filter(a => a.type === 'walkTo');
    return { s, st, sent, safe, lines, w, step, walks };
}

test('flee owns movement while the protection click reaches the client on the same tick', async () => {
    const f = fake({ hp: 8, maxHp: 10, events: true });
    f.st.nearbyNpcs[0] = { ...wizard(7, 44), name: 'Khazard Scorpion', id: 271 };
    await f.step();
    expect(f.w.busy()).toBe(true);
    const walk = f.s.direct({ type: 'walkTo', x: 3000, z: 3001 });
    const prayer = f.s.direct({ type: 'togglePrayer', prayerIndex: 14 });
    const clicked = f.sent.filter(a => a.type === 'togglePrayer');
    f.w.stop();
    expect(clicked).toMatchObject([{ t: 1, prayerIndex: 14 }]);
    expect((await prayer).success).toBe(true);
    expect((await walk).success).toBe(false);
    expect(f.sent.some(a => a.x === 3000)).toBe(false);
    expect(f.sent.filter(a => a.type === 'togglePrayer')).toHaveLength(1);
});

test('flee guard: Giant 117 hits four, with the full two-hit margin and only active protection credited', async () => {
    const f = fake({ hp: 10, maxHp: 10, combatLevel: 28 });
    Object.assign(f.st.nearbyNpcs[0], { id: 117, name: 'Giant' });
    await f.step();
    expect(f.w.busy()).toBe(false);
    f.st.player.hp = 8;
    f.st.prayers = { activePrayers: { 14: true }, prayerPoints: 45 };
    await f.step();
    expect(f.w.busy()).toBe(false);
    f.st.player.hp = 2;
    await f.step();
    expect(f.w.busy()).toBe(false);
    f.st.player.hp = 8;
    f.st.prayers.prayerPoints = 0;
    await f.step();
    expect(f.w.busy()).toBe(true);
    f.w.stop();
});

// The prayer guard has the prayer on only at the hits (prayer-guard/pulse.ts). The flee guard counts on it only while the guard
// can put the prayer on. `lose` drops the buttons, as the server does in the delay of a wall.
for (const [what, change] of [
    ['the points are used up', (f: any) => { f.st.prayers.prayerPoints = 0; }],
    ['the player is delayed', (f: any) => { f.st.player.delayed = true; }],
    ['a window is open', (f: any) => { f.st.interface = { isOpen: true, interfaceId: 5292 }; f.st.bank = { isOpen: true }; }],
    ['the server drops the buttons', (f: any) => { f.lose = true; }],
    ['the guard stops', (f: any) => { f.guard.stop(); }],
] as const) test(`flee guard: a prayer that is on only at the hits counts no longer when ${what}`, async () => {
    const f: any = fake({
        hp: 10, maxHp: 10, combatLevel: 28,
        reply: a => {
            if (a.type === 'togglePrayer' && !f.lose) f.st.prayers.activePrayers[a.prayerIndex] = !f.st.prayers.activePrayers[a.prayerIndex];
            return { success: true };
        },
    });
    Object.assign(f.st.nearbyNpcs[0], { id: 117, name: 'Giant', hp: 35, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    f.st.prayers = { activePrayers: Array(18).fill(false), prayerPoints: 45, prayerLevel: 47 };
    f.s.client = { selfSlot: 5 };
    f.guard = startPrayerGuard(f.s, { npcThreats: new Map([[117, { maxHit: 4 }]]) as any });
    // The Giant attacks in every fourth tick.
    const tick = async () => {
        if ((f.s.tick() + 1) % 4 === 0) f.st.combatEvents = [{ tick: f.s.tick() + 1, type: 'damage_taken', damage: 0, sourceType: 'npc', sourceIndex: 7, targetType: 'player', targetIndex: -1 }];
        await f.step();
    };
    let between = 0, on = 0;
    for (let i = 0; i < 20; i++) {
        if (i === 6) f.st.player.hp = 8;
        await tick();
        expect(f.w.busy()).toBe(false);
        if (f.st.prayers.activePrayers[14]) on++;
        else if (pulseCoversMelee(f.s.sdk)) between++;
    }
    expect(on).toBeGreaterThan(2);
    expect(between).toBeGreaterThan(4);
    // The change comes between two hits, while the prayer is off.
    for (let i = 0; i < 4 && f.st.prayers.activePrayers[14]; i++) await tick();
    expect(f.st.prayers.activePrayers[14]).toBe(false);
    change(f);
    for (let i = 0; i < 8 && !f.w.busy(); i++) await tick();
    expect([what, f.w.busy()]).toEqual([what, true]);
    f.w.stop();
});

// Fight Arena approach: the prayer guard flicks Protect from Melee, so the state shows it off between hit ticks. A
// forced Khazard Scorpion attack on a 10 Hitpoints account with Prayer 47 fled at 10/10 and failed the stage.
const scorpionAt = (hp: number, prayer: { base: number; points: number }) => {
    const f = fake({ hp, maxHp: 10 });
    f.st.nearbyNpcs[0] = { ...wizard(7, 44), name: 'Khazard Scorpion', id: 271 };
    f.st.skills = [{ name: 'Prayer', level: prayer.points, baseLevel: prayer.base }];
    f.st.prayers = { activePrayers: { 14: false }, prayerPoints: prayer.points };
    return f;
};

test('flee guard: a flicking prayer guard holds a melee-only attacker until a hit gets through', async () => {
    const f = scorpionAt(10, { base: 47, points: 47 });
    await f.step(3);
    expect(f.w.busy()).toBe(false);
    f.st.player.hp = 9;
    await f.step();
    expect(f.w.busy()).toBe(true);
    expect(f.lines.some(l => /^EVENT flee_guard flee t=\d+ hp=9\/10 /.test(l))).toBe(true);
    f.w.stop();
});

test('flee guard: no flicked-protection credit below Prayer 43, at 0 points, with the guard off or beside an unknown attacker', async () => {
    for (const prayer of [{ base: 42, points: 42 }, { base: 47, points: 0 }]) {
        const f = scorpionAt(10, prayer);
        await f.step();
        expect(f.w.busy()).toBe(true);
        f.w.stop();
    }
    const mixed = scorpionAt(10, { base: 47, points: 47 });
    mixed.st.nearbyNpcs.push({ ...wizard(8, 28), id: 999999 });
    await mixed.step();
    expect(mixed.w.busy()).toBe(true);
    mixed.w.stop();
    const saved = process.env.PRAYER_GUARD;
    process.env.PRAYER_GUARD = '0';
    try {
        const off = scorpionAt(10, { base: 47, points: 47 });
        await off.step();
        expect(off.w.busy()).toBe(true);
        off.w.stop();
    } finally {
        if (saved === undefined) delete process.env.PRAYER_GUARD; else process.env.PRAYER_GUARD = saved;
    }
});

test('flee guard: melee prayer cannot hide an unknown attacker alongside the Giant', async () => {
    const f = fake({ hp: 8, maxHp: 10, combatLevel: 28 });
    Object.assign(f.st.nearbyNpcs[0], { id: 117, name: 'Giant' });
    f.st.nearbyNpcs.push({ ...wizard(8, 28), id: 999999 });
    f.st.prayers = { activePrayers: { 14: true }, prayerPoints: 45 };
    await f.step();
    expect(f.w.busy()).toBe(true);
    f.w.stop();
});

test('flee guard: 4 of 11 Hitpoints against a level 9 Wizard starts the flee (two of its hits, not 30%)', async () => {
    const f = fake({ hp: 4, maxHp: 11, combatLevel: 9 });
    await f.step();
    expect(f.walks().length).toBe(1);
    expect(f.w.busy()).toBe(true);
    f.w.stop();
});

test('flee guard: 30% of a large Hitpoints pool stays the line against a weak attacker', async () => {
    const above = fake({ hp: 26, maxHp: 84, combatLevel: 33 });
    await above.step();
    expect(above.walks().length).toBe(0);
    above.w.stop();
    const below = fake({ hp: 25, maxHp: 84, combatLevel: 33 });
    await below.step();
    expect(below.walks().length).toBe(1);
    below.w.stop();
});

test('flee guard: a walkTo the client refuses is not sent again; the job picks another tile', async () => {
    let first: { x: number; z: number } | null = null;
    const f = fake({
        hp: 2, maxHp: 10, combatLevel: 9,
        reply: a => {
            if (a.type !== 'walkTo') return { success: true };
            first ??= { x: a.x, z: a.z };
            return a.x === first.x && a.z === first.z
                ? { success: false, message: 'Failed to walk', phase: 'validation', reason: 'client_rejected' }
                : { success: true };
        },
    });
    await f.step(4);
    const walks = f.walks();
    expect(walks.length).toBeGreaterThanOrEqual(2);
    expect(walks.filter(a => a.x === first!.x && a.z === first!.z).length).toBe(1);
    expect(f.lines.filter(l => /^EVENT flee_guard dest /.test(l)).length).toBeGreaterThanOrEqual(2);
    f.w.stop();
});

test('flee guard: every tile refused moves the pick to new tiles, never a refused one', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9, reply: a => (a.type === 'walkTo' ? { success: false, message: 'Failed to walk' } : { success: true }) });
    await f.step(20);
    const tiles = f.walks().map(a => `${a.x},${a.z}`);
    expect(tiles.length).toBeGreaterThanOrEqual(10);
    expect(new Set(tiles).size).toBe(tiles.length);
    f.w.stop();
});

test('flee guard: a bot that does not move after the sends refuses the tile and picks another', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    await f.step(12);
    const tiles = new Set(f.walks().map(a => `${a.x},${a.z}`));
    expect(tiles.size).toBeGreaterThanOrEqual(2);
    expect(f.lines.some(l => /^EVENT flee_guard flee-repick /.test(l))).toBe(true);
    f.w.stop();
});

test('flee guard: the 90-tick timeout stops the session once and keeps the script held', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    await f.step(95);
    expect(f.safe.length).toBe(1);
    expect(f.safe[0]).toMatch(/^flee_guard timeout id=13 at=3212,3462 ticks=\d+ refused=\d+$/);
    expect(f.w.busy()).toBe(true);
    const before = f.walks().length;
    await f.step(6);
    // The NPC still targets the bot: the flee goes on after the timeout.
    expect(f.walks().length).toBeGreaterThan(before);
    expect(f.safe.length).toBe(1);
    f.w.stop();
});

test('flee guard: once the flee job ends, a new low-Hitpoints attack starts a new flee', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9, events: true });
    await f.step();
    expect(f.lines.filter(l => /^EVENT flee_guard flee /.test(l)).length).toBe(1);
    // The attacker leaves view; after 50 ticks unseen the watcher drops it and the flee job ends.
    f.st.nearbyNpcs = [];
    await f.step(60);
    f.st.nearbyNpcs = [wizard(8, 9)];
    await f.step(2);
    expect(f.lines.filter(l => /^EVENT flee_guard flee /.test(l)).length).toBe(2);
    f.w.stop();
});

test('flee guard: cake or bread with an Eat option does not turn the flee off; a plain fish does', async () => {
    const cake = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    cake.st.inventory = [{ slot: 0, id: 1891, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }, { slot: 1, id: 2309, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    await cake.step();
    expect(cake.walks().length).toBe(1);
    cake.w.stop();
    const fish = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    fish.st.inventory = [{ slot: 0, id: 329, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    await fish.step();
    expect(fish.walks().length).toBe(0);
    fish.w.stop();
});

test('flee guard: with a Hitpoints floor each food that the floor eats turns the flee off, and a reserved or missing one does not', async () => {
    const food = (id: number) => ({ slot: 0, id, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
    const cases: [any[], Record<number, number>, boolean][] = [
        [[food(1891)], {}, false], [[food(329)], {}, false], [[food(1891)], { 1891: 1 }, true], [[food(333)], { 333: 1 }, true], [[], {}, true],
    ];
    for (const [inventory, reserved, flees] of cases) {
        const f = fake({ hp: 6, maxHp: 10, combatLevel: 9 });
        const hitpoints = (hp: number) => { f.st.player.hp = hp; f.st.skills = [{ name: 'Hitpoints', level: hp, baseLevel: 10 }]; };
        f.st.inventory = inventory;
        hitpoints(6);
        const floor = installHpFloor(f.s, { reserved: () => reserved, log: () => {} });
        await f.step();
        hitpoints(5);
        await f.step();
        expect(f.lines.some(l => /flee_guard flee/.test(l))).toBe(flees);
        expect(f.sent.some(a => a.type === 'useInventoryItem')).toBe(!flees);
        floor.stop();
        f.w.stop();
    }
});

test('flee guard: the flee job sends no walk after the player dies', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    await f.step(3);
    expect(f.walks().length).toBeGreaterThanOrEqual(1);
    f.st.player = { ...f.st.player, hp: 0, isDead: true };
    await f.step();
    const after = f.walks().length;
    await f.step(10);
    expect(f.walks().length).toBe(after);
    expect(f.lines.some(l => /^EVENT flee_guard dead /.test(l))).toBe(true);
    f.w.stop();
});

test('flee guard: pickFleeTile bounds synchronous findLongPath calls per tick instead of scanning the full ring', async () => {
    let t = 0;
    let findLongPathCalls = 0;
    const listeners = new Set<() => void>();
    const st: any = {
        player: { worldX: 3212, worldZ: 3462, level: 0, hp: 2, maxHp: 10, animId: -1 },
        inventory: [],
        nearbyNpcs: [wizard(7, 9)],
        nearbyPlayers: [],
        groundItems: [],
    };
    const s: any = {
        name: 'x', bot: {}, tick: () => t,
        sdk: { getState: () => ({ ...st, tick: t }), send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async () => ({ success: true }),
        ended: new Promise(() => {}),
    };
    const pf = {
        isTileWalkable: () => true,
        findLongPath: (_lvl: number, _sx: number, _sz: number, tx: number, tz: number) => {
            findLongPathCalls++;
            return [{ x: tx, z: tz }];
        },
    };
    const w = watchRandomEvents(s, {
        pf: pf as any, ifReader: null, danger: new Map([[13, 12]]), events: false, log: () => {},
        flee: { hp: 0.3, onSafe: () => {} },
    });
    t++;
    for (const l of [...listeners]) l();
    await new Promise(r => setTimeout(r, 0));
    expect(findLongPathCalls).toBeGreaterThanOrEqual(1);
    expect(findLongPathCalls).toBeLessThanOrEqual(8);
    w.stop();
});

test('flee guard: after FLEE_GUARD safe fires onSafe, hold releases after grace ticks so onStop wind-down does not deadlock', async () => {
    const f = fake({ hp: 2, maxHp: 10, combatLevel: 9 });
    // Trigger flee on tick 1.
    await f.step(5);
    expect(f.w.busy()).toBe(true);
    // Player escapes outside range and attacker stops targeting.
    f.st.player = { ...f.st.player, worldX: 3190, worldZ: 3462 };
    f.st.nearbyNpcs = [{ ...wizard(7, 9), targetIndex: -1 }];
    await f.step(2);
    expect(f.safe.length).toBe(1);
    expect(f.safe[0]).toMatch(/^flee_guard id=13 at=3190,3462 ticks=\d+$/);
    // Holds briefly right after safe so immediate finish() can settle, then releases cleanly so onStop wind-down never deadlocks.
    expect(f.w.busy()).toBe(true);
    await f.step(12);
    expect(f.w.busy()).toBe(false);
    const res = await f.s.direct({ type: 'walkTo', x: 3188, z: 3462 });
    expect(res.success).toBe(true);
    f.w.stop();
});

test('flee guard skips local pathfinder WASM inside hosted pools (RS_HOST_POOL=1)', async () => {
    const prevPool = process.env.RS_HOST_POOL;
    process.env.RS_HOST_POOL = '1';
    let t = 0, pfCalls = 0;
    const listeners = new Set<() => void>(), sent: any[] = [];
    const st: any = {
        player: { worldX: 3212, worldZ: 3462, level: 0, hp: 2, maxHp: 10, animId: -1 }, inventory: [],
        nearbyNpcs: [wizard(7, 9)], nearbyPlayers: [], groundItems: [],
    };
    const s: any = {
        name: 'x', bot: {}, tick: () => t, sdk: { getState: () => ({ ...st, tick: t }), send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => { sent.push(a); return { success: true }; }, ended: new Promise(() => {}),
    };
    const pf = {
        isTileWalkable: () => { pfCalls++; return true; },
        findLongPath: () => { pfCalls++; return []; },
    };
    const w = watchRandomEvents(s, {
        pf: pf as any, ifReader: null, danger: new Map([[13, 12]]), events: false, log: () => {},
        flee: { hp: 0.3, onSafe: () => {} },
    });
    try {
        t++;
        for (const l of [...listeners]) l();
        await new Promise(r => setTimeout(r, 0));
        expect(pfCalls).toBe(0);
        expect(sent.some(a => a.type === 'walkTo')).toBe(true);
    } finally {
        w.stop();
        if (prevPool === undefined) delete process.env.RS_HOST_POOL;
        else process.env.RS_HOST_POOL = prevPool;
    }
});

test('flee guard uses client.selfSlot and ignores NPCs fighting out-of-view players when player.index is absent', async () => {
    let t = 0;
    const listeners = new Set<() => void>(), sent: any[] = [];
    const st: any = {
        player: { worldX: 2664, worldZ: 3280, level: 0, hp: 4, maxHp: 99, animId: -1 },
        inventory: [],
        nearbyNpcs: [{ ...wizard(23, 46), name: 'Knight of Ardougne', x: 2665, z: 3280, tileX: 2665, tileZ: 3280, distance: 1, targetIndex: 32768 + 99 }],
        nearbyPlayers: [],
        groundItems: [],
    };
    const s: any = {
        name: 'x', bot: {}, tick: () => t,
        client: { selfSlot: 42 },
        sdk: { getState: () => ({ ...st, tick: t }), send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => { sent.push(a); return { success: true }; },
        ended: new Promise(() => {}),
    };
    const w = watchRandomEvents(s, { pf: null, ifReader: null, danger: new Map(), events: false, log: () => {}, flee: { hp: 0.3, onSafe: () => {} } });
    try {
        t++;
        for (const l of [...listeners]) l();
        await new Promise(r => setTimeout(r, 0));
        expect(sent).toHaveLength(0);
        st.nearbyNpcs[0].targetIndex = 32768 + 42;
        t++;
        for (const l of [...listeners]) l();
        await new Promise(r => setTimeout(r, 0));
        expect(sent.some(a => a.type === 'walkTo')).toBe(true);
    } finally {
        w.stop();
    }
});

test('flee guard skips fleeing while plannedLowHp returns true and resumes when cleared', async () => {
    let t = 0;
    let lowPlanned = true;
    const listeners = new Set<() => void>(), sent: any[] = [];
    const st: any = {
        player: { worldX: 2671, worldZ: 10098, level: 2, hp: 5, maxHp: 99, animId: -1, index: 1 },
        inventory: [],
        nearbyNpcs: [{ ...wizard(1, 148), id: 1293, name: 'Koschei the deathless', x: 2672, z: 10098, tileX: 2672, tileZ: 10098, targetIndex: 32768 + 1 }],
        nearbyPlayers: [],
        groundItems: [],
    };
    const s: any = {
        name: 'IronHaggis', bot: {}, tick: () => t,
        sdk: { getState: () => ({ ...st, tick: t }), send: () => {}, handleMessage: () => {} },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => { sent.push(a); return { success: true }; },
        ended: new Promise(() => {}),
    };
    const w = watchRandomEvents(s, {
        pf: null, ifReader: null, danger: new Map(), events: false, log: () => {},
        flee: { hp: 0.3, plannedLowHp: () => lowPlanned, onSafe: () => {} },
    });
    try {
        t++;
        for (const l of [...listeners]) l();
        await new Promise(r => setTimeout(r, 0));
        expect(sent).toHaveLength(0);
        expect(w.busy()).toBe(false);

        lowPlanned = false;
        t++;
        for (const l of [...listeners]) l();
        await new Promise(r => setTimeout(r, 0));
        expect(sent.some(a => a.type === 'walkTo')).toBe(true);
        expect(w.busy()).toBe(true);
    } finally {
        w.stop();
    }
});

test('flee guard leaves a quest with cakes to the HP floor, and flees when the quest has no meal left', async () => {
    const f = fake({ hp: 29, maxHp: 99, combatLevel: 88 });
    f.w.stop();
    f.st.inventory = [{ slot: 0, id: 1891, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    let meal = true;
    const safe: string[] = [];
    const w = watchRandomEvents(f.s, {
        pf: null, ifReader: null, danger: new Map(), events: false, log: () => {},
        flee: { hp: 0.3, holdsFood: () => meal, onSafe: d => safe.push(d) },
    });
    await f.step(3);
    expect(w.busy()).toBe(false);
    meal = false;
    await f.step();
    expect(w.busy()).toBe(true);
    w.stop();
});

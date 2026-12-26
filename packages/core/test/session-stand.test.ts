import { expect, test } from 'bun:test';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { createShim } from '../src/inprocess';
import { createStandWatch, STAND_COMMANDS, STAND_TICKS, standTicksNow, standView, plannedWait, startStandWatch, type Stand, type StandView } from '../src/session-stand';

type View = { x: number; z: number; level?: number; anim?: number; pack?: number; xp?: number; msgs?: string[]; dialog?: boolean; hits?: number[]; target?: number; unsets?: number };
const state = (v: View) => ({
    player: { worldX: v.x, worldZ: v.z, level: v.level ?? 0, animId: v.anim ?? -1, spotanimId: -1, isDead: false, combat: { targetIndex: v.target ?? -1 } },
    combatEvents: (v.hits ?? []).map(tick => ({ tick, type: 'damage_dealt', damage: 1 })),
    opFeedback: { mapFlagUnsetCount: v.unsets ?? 0 },
    inventory: [{ id: 995, count: v.pack ?? 100 }],
    skills: [{ experience: v.xp ?? 1000 }],
    gameMessages: (v.msgs ?? []).map((text, i) => ({ tick: i, text })),
    dialog: { isOpen: !!v.dialog },
    interface: { isOpen: false },
});
type Cmd = { type: string; x?: number; z?: number; ok?: boolean };
/** Runs states from tick `from` on; `cmds` maps a tick to the commands sent after its state. Returns the fire tick. */
function run(from: number, views: View[], cmds: Record<number, Cmd[]>, limit = STAND_TICKS): { at: number; stand: ReturnType<ReturnType<typeof createStandWatch>['tick']> } | null {
    const w = createStandWatch({ limit });
    for (let i = 0; i < views.length; i++) {
        const t = from + i;
        const hit = w.tick(t, state(views[i]!));
        if (hit) return { at: t, stand: hit };
        for (const c of cmds[t] ?? []) w.command(t, c, c.ok !== false);
    }
    return null;
}
const still = (n: number, v: View): View[] => Array.from({ length: n }, () => ({ ...v }));

test('the HaggisIron agility arena stand ends 25 ticks after its first accepted walk', () => {
    // tbwt-agility-potion haggisiron-1797606375557 t466-512: the player stops at 2785,9579 (level 3) on t466. The
    // walks and loc clicks get no move, animation, message or dialog, and the session drops on t512.
    const walk = (x: number, z: number): Cmd[] => [{ type: 'walkTo', x, z }];
    const cmds: Record<number, Cmd[]> = {
        468: walk(2778, 9579), 481: walk(2783, 9580), 487: [{ type: 'interactLoc', x: 2783, z: 9581 }], 489: [{ type: 'interactLoc', x: 2783, z: 9581 }],
        493: walk(2783, 9574), 495: walk(2783, 9574), 512: walk(2792, 9579),
    };
    const hit = run(465, [{ x: 2786, z: 9579, level: 3 }, ...still(47, { x: 2785, z: 9579, level: 3 })], cmds);
    expect(hit?.at).toBe(468 + STAND_TICKS);
    expect(hit?.stand).toEqual({ since: 468, ticks: 25, commands: 4, tile: '2785,9579,3', first: 'walkTo(2778,9579)' });
});

test('clicks that need no step count too: the regicide-prep stand at the fishing spot', () => {
    // regicide-prep haggisiron-1797568240800 t15269-15317: the bot clicks the spot next to it and its items each tick;
    // no animation, catch or XP comes until the disconnect.
    const cmds: Record<number, Cmd[]> = {};
    for (let t = 15269; t < 15318; t += 3) cmds[t] = [{ type: 'interactNpc' }, { type: 'useItemOnItem' }, { type: 'closeModal' }];
    expect(run(15268, still(50, { x: 2836, z: 3432 }), cmds)?.at).toBe(15269 + STAND_TICKS);
});

test('the longest legit stretch (23 ticks of walks to a blocked tile, then a step) does not fire', () => {
    // dwarfcannon haggisiron-1797590490235 t3890-3913: walks to 2562,3356 from 2561,3356 every 2 ticks; the player
    // steps on t3913.
    const cmds: Record<number, Cmd[]> = {};
    for (let t = 3890; t < 3913; t += 2) cmds[t] = [{ type: 'walkTo', x: 2562, z: 3356 }];
    const views = [...still(24, { x: 2561, z: 3356 }), ...still(10, { x: 2562, z: 3357 })];
    expect(run(3889, views, cmds)).toBeNull();
});

test('a sign of life starts a new stretch: a step, animation, pack, XP, new message or open dialog', () => {
    const cmds: Record<number, Cmd[]> = {};
    for (let t = 1; t < 60; t += 2) cmds[t] = [{ type: 'interactLoc', x: 10, z: 10 }];
    const signs: View[] = [{ x: 1, z: 2 }, { x: 1, z: 1, anim: 875 }, { x: 1, z: 1, pack: 101 }, { x: 1, z: 1, xp: 1010 }, { x: 1, z: 1, msgs: ['Nothing interesting happens.'] }, { x: 1, z: 1, dialog: true }];
    for (const sign of signs) {
        const views = [...still(20, { x: 1, z: 1 }), sign, ...still(20, { x: 1, z: 1, ...(sign.x === 1 && sign.z === 2 ? { z: 2 } : {}), ...(sign.pack ? { pack: sign.pack } : {}), ...(sign.xp ? { xp: sign.xp } : {}), ...(sign.msgs ? { msgs: sign.msgs } : {}) })];
        expect(run(0, views, cmds)).toBeNull();
    }
    // With no sign the same commands fire.
    expect(run(0, still(41, { x: 1, z: 1 }), cmds)?.at).toBe(1 + STAND_TICKS);
});

test('closing a window in answer to closeModal resets the stretch before a planned Brimhaven pillar wait (50741396388 s8)', () => {
    // 50741396388 s8 tbwt-agility-potion t4188-4252: pillar tag opens mesbox at t4188, closeModal closes it at t4189,
    // bot waits 63 ticks at (2772,9569,3) for the 100t arena arrow rotation, then clicks the next obstacle at t4251
    // (which has a 1t p_delay(0) before moving on t4253). The answered closeModal must not count as an open stand.
    const views: View[] = [
        { x: 2772, z: 9569, level: 3, dialog: true },
        ...still(64, { x: 2772, z: 9569, level: 3, dialog: false }),
        { x: 2772, z: 9570, level: 3, dialog: false },
    ];
    const cmds: Record<number, Cmd[]> = {
        4188: [{ type: 'closeModal' }],
        4251: [{ type: 'interactLoc', x: 2772, z: 9571 }],
    };
    expect(run(4188, views, cmds)).toBeNull();

    // Negative control: an unanswered closeModal when no window was open still triggers a real stand.
    const closedViews = still(40, { x: 2772, z: 9569, level: 3, dialog: false });
    const deadCmds: Record<number, Cmd[]> = {
        4188: [{ type: 'closeModal' }],
        [4188 + STAND_TICKS - 1]: [{ type: 'interactLoc', x: 2772, z: 9571 }],
    };
    expect(run(4188, closedViews, deadCmds)?.stand).toEqual({
        since: 4188,
        ticks: STAND_TICKS,
        commands: 2,
        tile: '2772,9569,3',
        first: 'closeModal',
    });
});

test('one command and a wait, refused commands, prayer flicks and walks to the own tile are not a stand', () => {
    const many = (c: Cmd): Record<number, Cmd[]> => Object.fromEntries(Array.from({ length: 30 }, (_, i) => [1 + 2 * i, [c]]));
    const views = still(70, { x: 5, z: 5 });
    // aio-market morehaggis-1797595764828 t9823-9851: one useItemOnItem, then 28 ticks until a dialog opens.
    expect(run(0, views, { 1: [{ type: 'useItemOnItem' }] })).toBeNull();
    // quest-legends haggisiron-1797581696624 t2938-2978: the client refuses each useItemOnLoc (item_not_found).
    expect(run(0, views, many({ type: 'useItemOnLoc', x: 9, z: 9, ok: false }))).toBeNull();
    expect(run(0, views, many({ type: 'togglePrayer' }))).toBeNull();
    expect(run(0, views, many({ type: 'walkTo', x: 5, z: 5 }))).toBeNull();
});

test('startStandWatch fires once from the session hooks, and STAND_TICKS=0 or a session with no command hook gets no watch', () => {
    let tick = 0, onTick: (() => void) | null = null, onCmd: ((sentAt: number, a: unknown, r: unknown) => void) | null = null;
    const s = {
        tick: () => tick,
        sdk: { getState: () => state({ x: 3, z: 3 }) },
        onTick: (cb: () => void) => { onTick = cb; return () => { onTick = null; }; },
        onCommand: (cb: (sentAt: number, a: unknown, r: unknown) => void) => { onCmd = cb; return () => { onCmd = null; }; },
    };
    const stands: string[] = [];
    startStandWatch(s, d => stands.push(d), { limit: 5 });
    const hooks = () => ({ tick: onTick as (() => void) | null, cmd: onCmd as ((sentAt: number, a: unknown, r: unknown) => void) | null });
    for (; tick < 12 && hooks().tick; tick++) { hooks().tick!(); hooks().cmd?.(tick, { type: 'walkTo', x: 9, z: 9 }, { success: true }); }
    expect(stands).toEqual(['stand: 5 ticks at 3,3,0 with 5 accepted commands and no move, animation, pack, XP, message, hit, server answer or dialog (first walkTo(9,9) at t0)']);
    expect(onTick).toBeNull();
    expect(onCmd).toBeNull();
    expect(standTicksNow({ STAND_TICKS: '0' })).toBe(0);
    expect(standTicksNow({})).toBe(STAND_TICKS);
    let hooked = false;
    startStandWatch({ ...s, onTick: () => { hooked = true; return () => {}; } }, () => {}, { limit: 0 });
    const { onCommand: _none, ...bare } = s;
    startStandWatch({ ...bare, onTick: () => { hooked = true; return () => {}; } }, () => {});
    expect(hooked).toBe(false);
});

for (const loan of [false, true]) test(`a planned wait after the commands is no stand, and the watch goes on after it (borrowed=${loan})`, () => {
    let tick = 0, onTick: (() => void) | null = null, onCmd: ((sentAt: number, a: unknown, r: unknown) => void) | null = null;
    const s = {
        tick: () => tick,
        sdk: { getState: () => state({ x: 3, z: 3 }) },
        onTick: (cb: () => void) => { onTick = cb; return () => { onTick = null; }; },
        onCommand: (cb: (sentAt: number, a: unknown, r: unknown) => void) => { onCmd = cb; return () => {}; },
    };
    const stands: number[] = [], play = (until: number, each: () => void) => { for (; tick < until; tick++) { onTick?.(); each(); } };
    const click = () => onCmd!(tick, { type: 'interactLoc', x: 4, z: 3 }, { success: true });
    startStandWatch(s, () => stands.push(tick), { limit: 5 });
    play(3, click);
    const worker = loan ? new Proxy(s, {
        get: (target, key) => key === Symbol.for('rsbot.workerExecution.rawTarget') ? target : Reflect.get(target, key),
    }) : s;
    play(40, () => plannedWait(worker));
    expect(stands).toEqual([]);
    play(60, click);
    expect(stands).toEqual([45]);
    // With no watch on the session the call does nothing.
    plannedWait({});
});

test('the shim reports each answered command with the tick it was sent on, refused ones included', async () => {
    const client = {
        collectBotState: (tick: number) => ({ tick, inGame: true, player: { worldX: 1, worldZ: 1, level: 0 }, skills: [], inventory: [], gameMessages: [] }),
        executeBotAction: (action: any): unknown => action.type === 'useItemOnLoc' ? { success: false, message: 'item_not_found' } : { success: true },
        setOnGameTickCallback: (_cb: (() => void) | null) => {},
    };
    const sdk = new BotSDK({ botUsername: 'standfixture', password: 'fixture', autoLaunchBrowser: false, autoReconnect: false } as any);
    const shim = createShim(client, sdk);
    shim.start();
    const seen: string[] = [];
    const off = shim.onCommand((t, a: any, r: any) => seen.push(`${t}:${a.type}:${r.success}`));
    try {
        await shim.direct({ type: 'walkTo', x: 2, z: 2, reason: 'test' } as any);
        await sdk.sendUseItemOnLoc(0, 3, 3, 1);
        off();
        await shim.direct({ type: 'closeModal', reason: 'test' });
        expect(seen).toEqual(['0:walkTo:true', '0:useItemOnLoc:false']);
    } finally { shim.stop('fixture-ended'); }
});

test('server data is a sign of life: a new hit, a combat target change or an unset map flag (herb-druids t1696-1725)', () => {
    // The player fights druid 6061 from t1696; hits, target changes and map-flag unsets come until t1724. The bot waits
    // and sends a walk now and then: no stand.
    const cmds: Record<number, Cmd[]> = { 1700: [{ type: 'interactNpc' }], 1721: [{ type: 'walkTo', x: 2562, z: 3356 }], 1723: [{ type: 'walkTo', x: 2562, z: 3356 }] };
    for (let t = 1726; t < 1760; t += 2) cmds[t] = [{ type: 'walkTo', x: 2562, z: 3356 }];
    const at = (t: number): View => ({ x: 2561, z: 3356, target: t < 1703 ? 6061 : -1, unsets: t < 1702 ? t - 1680 : 22, hits: t < 1724 ? [1653] : [1653, 1679] });
    const views = Array.from({ length: 30 }, (_, i) => at(1696 + i));
    expect(run(1696, views, cmds)).toBeNull();
    // Each kind alone resets a stretch that would fire at t1725 + STAND_TICKS.
    const quiet = (extra: Partial<View>, from: number) => Array.from({ length: 60 }, (_, i): View => ({ x: 2561, z: 3356, ...(i + 1726 >= from ? extra : {}) }));
    const walks: Record<number, Cmd[]> = {};
    for (let t = 1726; t < 1790; t += 2) walks[t] = [{ type: 'walkTo', x: 2562, z: 3356 }];
    expect(run(1726, quiet({}, 0), walks)?.at).toBe(1726 + STAND_TICKS);
    expect(run(1726, quiet({ hits: [1740] }, 1740), walks)?.at).toBe(1740 + STAND_TICKS);
    expect(run(1726, quiet({ target: 6061 }, 1740), walks)?.at).toBe(1740 + STAND_TICKS);
    expect(run(1726, quiet({ unsets: 1 }, 1740), walks)?.at).toBe(1740 + STAND_TICKS);
});

// Reference oracle matching the pre-optimization standView()-based createStandWatch verbatim.
function createReferenceStandWatch(o: { limit?: number; commands?: number } = {}) {
    const limit = o.limit ?? STAND_TICKS, need = o.commands ?? STAND_COMMANDS;
    const free = new Set(['togglePrayer', 'wait', 'none', 'scanNearbyLocs', 'scanGroundItems']);
    let prev: StandView | null = null, seen = new Set<string>(), seenHits = new Set<string>();
    let since = -1, count = 0, first = '', fired = false;
    let pending: { t: number; type: string; x?: number; z?: number }[] = [];
    const reset = () => { since = -1; count = 0; first = ''; fired = false; pending = []; };
    return {
        command(t: number, action: { type?: unknown; x?: unknown; z?: unknown }, ok: boolean): void {
            const type = String(action?.type ?? '');
            if (!ok || !type || free.has(type)) return;
            pending.push({ t, type, ...(typeof action.x === 'number' && typeof action.z === 'number' ? { x: action.x, z: action.z } : {}) });
        },
        tick(t: number, st: unknown): Stand | null {
            const v = standView(st);
            if (!v) return null;
            const fresh = v.messages.some(m => !seen.has(m)), hit = v.hits.some(h => !seenHits.has(h));
            seen = new Set(v.messages);
            seenHits = new Set(v.hits);
            const sign = !prev || v.tile !== prev.tile || v.moving || v.pack !== prev.pack || v.xp !== prev.xp || fresh || v.open
                || v.open !== prev.open || hit || v.target !== prev.target || v.unsets !== prev.unsets;
            prev = v;
            if (sign) { reset(); return null; }
            for (const c of pending) {
                if (c.type === 'walkTo' && c.x === v.x && c.z === v.z) continue;
                if (since < 0) { since = c.t; first = `${c.type}${c.x !== undefined ? `(${c.x},${c.z})` : ''}`; }
                count++;
            }
            pending = [];
            if (fired || since < 0 || count < need || t - since < limit) return null;
            fired = true;
            return { since, ticks: t - since, commands: count, tile: v.tile, first };
        },
        current(): { since: number; commands: number; first: string } | null {
            return since < 0 ? null : { since, commands: count, first };
        },
    };
}

test('createStandWatch matches standView reference identically across pack, message, hit, and edge-case transitions', () => {
    const fast = createStandWatch({ limit: 4 });
    const ref = createReferenceStandWatch({ limit: 4 });
    let rng = 0x5eed1234;
    const next = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng; };

    // Edge-case transitions first: null player, NaN/undefined/non-numeric ticks, falsy/object pack slots, same-tick & shrinking lists.
    const edgeStates: unknown[] = [
        null,
        { player: null },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [null, undefined, false, 0, '', { id: 995, count: 10 }], skills: [{ experience: 50 }], gameMessages: [{ tick: 1, text: 'a' }], combatEvents: [{ tick: 1, type: 'damage_dealt', damage: 2 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [undefined, null, false, -0, '', { id: 995, count: 10 }], skills: [{ experience: 50 }], gameMessages: [{ tick: 1, text: 'a' }], combatEvents: [{ tick: 1, type: 'damage_dealt', damage: 2 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: 995, count: NaN }, { id: undefined, count: 1 }], skills: [{ experience: 50 }], gameMessages: [{ tick: 1, text: 'a' }, { tick: 1, text: 'same-tick-second' }], combatEvents: [{ tick: 1, type: 'damage_dealt', damage: 2 }, { tick: 1, type: 'damage_taken', damage: 1 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: 995, count: null }, { id: null, count: 1 }], skills: [{ experience: 50 }], gameMessages: [{ tick: 1, text: 'same-tick-second' }], combatEvents: [{ tick: 1, type: 'damage_taken', damage: 1 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: { k: 1 }, count: 1 }], skills: [{ experience: 50 }], gameMessages: [{ tick: '1', text: 'same-tick-second' }], combatEvents: [{ tick: '1', type: 'damage_taken', damage: 1 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: { k: 2 }, count: 1 }], skills: [{ experience: 50 }], gameMessages: [{ tick: NaN, text: 'nan' }], combatEvents: [{ tick: Infinity, type: 'x', damage: 0 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: 995, count: 10 }], skills: [{ experience: 50 }], gameMessages: [{ tick: NaN, text: 'nan' }], combatEvents: [{ tick: Infinity, type: 'x', damage: 0 }] },
        { player: { worldX: 10, worldZ: 20, level: 0, animId: -1, spotanimId: -1, isDead: false }, inventory: [{ id: 995, count: 10 }], skills: [{ experience: 50 }], gameMessages: [], combatEvents: [] },
    ];
    for (let i = 0; i < edgeStates.length; i++) {
        expect(fast.tick(i, edgeStates[i])).toEqual(ref.tick(i, edgeStates[i]));
        expect(fast.current()).toEqual(ref.current());
        fast.command(i, { type: 'walkTo', x: 99, z: 99 }, true);
        ref.command(i, { type: 'walkTo', x: 99, z: 99 }, true);
    }

    // Seeded 1,200-tick stateful fuzz mixing quiet stretches (firing stands) with every sign-of-life mutation.
    let x = 3200, z = 3200, level = 0, xp = 1000, target = -1, unsets = 0;
    let inv: any[] = [{ id: 995, count: 500 }, { id: 379, count: 1 }];
    let msgs: { tick: number; text: string }[] = [];
    let hits: { tick: number; type: string; damage: number }[] = [];
    for (let t = 10; t < 1210; t++) {
        const r = next() % 100;
        let animId = -1, spotanimId = -1, isDead = false, dialogOpen = false;
        if (r === 0) x += 1;
        else if (r === 1) level = (level + 1) % 3;
        else if (r === 2) animId = 875;
        else if (r === 3) spotanimId = 100;
        else if (r === 4) isDead = true;
        else if (r === 5) dialogOpen = true;
        else if (r === 6) xp += 25;
        else if (r === 7) target = target === -1 ? 42 : -1;
        else if (r === 8) unsets++;
        else if (r === 9) inv = [...inv.map(i => ({ ...i })), { id: 526, count: 1 }];
        else if (r === 10 && inv.length > 1) inv = inv.slice(0, inv.length - 1).map(i => ({ ...i }));
        else if (r === 11 && inv.length > 0) inv = inv.map((i, k) => k === 0 ? { id: i.id, count: i.count + 1 } : { ...i });
        else if (r === 12) { msgs = [...msgs.slice(-19), { tick: t, text: `msg-${t}` }]; }
        else if (r === 13 && msgs.length > 0) { msgs = [...msgs.slice(-19), { tick: msgs[msgs.length - 1]!.tick, text: `dup-${next() % 3}` }]; }
        else if (r === 14 && msgs.length > 1) { msgs = msgs.slice(1); }
        else if (r === 15) { hits = [...hits.slice(-7), { tick: t, type: 'damage_dealt', damage: next() % 10 }]; }
        else if (r === 16 && hits.length > 0) { hits = [...hits.slice(-7), { tick: hits[hits.length - 1]!.tick, type: 'damage_taken', damage: next() % 3 }]; }
        else if (r === 17 && hits.length > 1) { hits = hits.slice(1); }

        const st = {
            player: { worldX: x, worldZ: z, level, animId, spotanimId, isDead, combat: { targetIndex: target } },
            opFeedback: { mapFlagUnsetCount: unsets },
            inventory: inv.map(i => ({ ...i })),
            skills: [{ experience: xp }, { experience: 500 }],
            gameMessages: msgs.map(m => ({ ...m })),
            combatEvents: hits.map(h => ({ ...h })),
            dialog: { isOpen: dialogOpen },
            interface: { isOpen: false },
        };
        expect(fast.tick(t, st)).toEqual(ref.tick(t, st));
        expect(fast.current()).toEqual(ref.current());

        if (next() % 3 === 0) {
            const cmd = next() % 5 === 0
                ? { type: 'walkTo', x, z }
                : next() % 4 === 0
                    ? { type: 'togglePrayer' }
                    : { type: 'interactLoc', x: x + 1, z };
            const ok = next() % 7 !== 0;
            fast.command(t, cmd, ok);
            ref.command(t, cmd, ok);
        }
    }
});

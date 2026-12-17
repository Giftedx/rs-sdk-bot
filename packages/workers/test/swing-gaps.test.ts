import { expect, test } from 'bun:test';
import { classifyFightTick, fightTargetOf, formatFightTicks, watchFightTicks, type FightTickView } from '../src/combat/swing-gaps';

const view = (o: Partial<FightTickView>): FightTickView => ({
    away: false, swung: false, cooldownLeft: 0, packGained: false, packLost: false, moved: false, target: 'engaged', ...o,
});

test('a fight tick takes the first cause in order: away, swing, cooldown, loot, eat, respawn, walk, retarget, ready', () => {
    expect(classifyFightTick(view({ away: true, swung: true }))).toBe('away');
    expect(classifyFightTick(view({ swung: true, cooldownLeft: 3 }))).toBe('swing');
    expect(classifyFightTick(view({ cooldownLeft: 1, moved: true, packGained: true }))).toBe('cooldown');
    expect(classifyFightTick(view({ packGained: true, packLost: true }))).toBe('loot');
    expect(classifyFightTick(view({ packLost: true, target: 'none' }))).toBe('eat');
    expect(classifyFightTick(view({ moved: true, looting: true, target: 'none' }))).toBe('loot');
    expect(classifyFightTick(view({ looting: true, target: 'free' }))).toBe('retarget');
    expect(classifyFightTick(view({ target: 'none', moved: true }))).toBe('respawn');
    expect(classifyFightTick(view({ target: 'free', moved: true }))).toBe('walk');
    expect(classifyFightTick(view({ target: 'free' }))).toBe('retarget');
    expect(classifyFightTick(view({ target: 'engaged' }))).toBe('ready');
});

test('the target of a tick: engaged beats free, a dead or taken NPC is no target', () => {
    const ids = new Set([32]);
    const npc = (o: object) => ({ index: 1, id: 32, hp: 22, distance: 3, reachable: true, inCombat: false, targetIndex: -1, ...o });
    expect(fightTargetOf({ nearbyNpcs: [npc({})] }, ids, 5)).toBe('free');
    expect(fightTargetOf({ nearbyNpcs: [npc({}), npc({ index: 2, targetIndex: 32768 + 5, inCombat: true })] }, ids, 5)).toBe('engaged');
    expect(fightTargetOf({ player: { combat: { targetType: 'npc', targetIndex: 1 } }, nearbyNpcs: [npc({ inCombat: true })] }, ids, 5)).toBe('engaged');
    expect(fightTargetOf({ nearbyNpcs: [npc({ hp: 0 })] }, ids, 5)).toBe('none');
    expect(fightTargetOf({ nearbyNpcs: [npc({ inCombat: true, targetIndex: 32768 + 9 })] }, ids, 5)).toBe('none');
    expect(fightTargetOf({ nearbyNpcs: [npc({ id: 7 })] }, ids, 5)).toBe('none');
    expect(fightTargetOf({ nearbyNpcs: [npc({ reachable: false })] }, ids, 5)).toBe('none');
});

// A 4-tick weapon fight: swings at ticks 1, 5 and 9 kill guard 1 (hp 0 at tick 9); the loop stands 2 ticks with the
// next guard free (ticks 13 and 14 after the weapon is ready at 13), walks 1 tick (15) and swings at 16.
test('watchFightTicks splits the ticks of a fight and measures the kill-to-swing gap', () => {
    let t = 0;
    const cbs: (() => void)[] = [];
    let state: any;
    const sent: string[] = [];
    const s: any = {
        sdk: { getState: () => state },
        tick: () => t,
        onTick: (cb: () => void) => { cbs.push(cb); return () => cbs.splice(cbs.indexOf(cb), 1); },
        direct: (a: any) => { sent.push(a.type); return { success: true }; },
        client: { selfSlot: 5 },
    };
    const guard = (index: number, o: object = {}) => ({ index, id: 32, hp: 22, distance: 1, reachable: true, inCombat: false, targetIndex: -1, ...o });
    let events: any[] = [{ type: 'damage_dealt', sourceType: 'player', targetType: 'npc', targetIndex: 1, tick: -3, observationId: 1 }];
    let obs = 1;
    const hit = (index: number) => { events = [...events, { type: 'damage_dealt', sourceType: 'player', targetType: 'npc', targetIndex: index, tick: t, observationId: ++obs }]; };
    let x = 10;
    let npcs: any[] = [guard(1, { inCombat: true, targetIndex: 32768 + 5 }), guard(2, { distance: 2 })];
    const frame = () => { state = { tick: t, player: { worldX: x, worldZ: 10, combat: {} }, nearbyNpcs: npcs, combatEvents: events, inventory: [] }; };
    frame();
    const w = watchFightTicks(s, { ids: new Set([32]), speed: () => 4 });
    const step = (before?: () => void) => { t++; before?.(); frame(); for (const cb of [...cbs]) cb(); };
    step(() => hit(1)); // 1 swing
    step(); step(); step(); // 2-4 cooldown
    step(() => hit(1)); // 5 swing
    step(); step(); step(); // 6-8 cooldown
    step(() => { hit(1); npcs = [guard(1, { hp: 0, inCombat: true, targetIndex: 32768 + 5 }), guard(2, { distance: 2 })]; }); // 9 killing swing
    step(() => { npcs = [guard(2, { distance: 2 })]; }); // 10 cooldown
    step(); step(); // 11-12 cooldown
    s.direct({ type: 'togglePrayer' });
    step(); // 13 retarget, after a prayer toggle
    step(); // 14 retarget
    step(() => { x = 11; npcs = [guard(2, { inCombat: true, targetIndex: 32768 + 5 })]; }); // 15 walk
    step(() => hit(2)); // 16 swing
    step(() => { npcs = []; }); // 17 cooldown
    step(); step(); step(); // 18-20: 18-19 cooldown, 20 respawn
    const tally = w.tally();
    expect(tally.counts).toEqual({ swing: 4, cooldown: 12, loot: 0, eat: 0, respawn: 1, walk: 1, retarget: 2, ready: 0, away: 0 });
    expect(tally.kills).toBe(2);
    expect(tally.killGaps).toEqual([3]);
    expect(tally.prayerTicks).toBe(1);
    expect(w.line()).toBe('FIGHT_TICKS {"swing":4,"cooldown":12,"loot":0,"eat":0,"respawn":1,"walk":1,"retarget":2,"ready":0,"away":0,"fight":20,"waste":4,"wastePct":20,"kills":2,"killGapSum":3,"killGapMedian":3,"killGapMax":3,"prayer":1,"speed":4}');
    w.dispose();
    expect(cbs.length).toBe(0);
    expect(typeof s.direct).toBe('function');
    s.direct({ type: 'walkTo' });
    expect(sent).toEqual(['togglePrayer', 'walkTo']);
});

test('the FIGHT_TICKS line of an empty fight has no waste share', () => {
    const counts = { swing: 0, cooldown: 0, loot: 0, eat: 0, respawn: 0, walk: 0, retarget: 0, ready: 0, away: 5 };
    expect(formatFightTicks({ counts, ticks: 5, kills: 0, killGaps: [], prayerTicks: 0, speed: 4 }))
        .toBe('FIGHT_TICKS {"swing":0,"cooldown":0,"loot":0,"eat":0,"respawn":0,"walk":0,"retarget":0,"ready":0,"away":5,"fight":0,"waste":0,"wastePct":0,"kills":0,"killGapSum":0,"killGapMedian":0,"killGapMax":0,"prayer":0,"speed":4}');
});

test('a read-only direct is not wrapped: the watch still counts the fight ticks', () => {
    let t = 0;
    const cbs: (() => void)[] = [];
    const state = { tick: 0, player: { worldX: 1, worldZ: 1, combat: {} }, nearbyNpcs: [], combatEvents: [], inventory: [] };
    const direct = () => ({ success: true });
    const s: any = Object.defineProperties({}, {
        sdk: { value: { getState: () => state } },
        tick: { value: () => t },
        onTick: { value: (cb: () => void) => { cbs.push(cb); return () => {}; } },
        direct: { value: direct },
    });
    const w = watchFightTicks(s, { ids: new Set([32]), speed: () => 4 });
    t++;
    for (const cb of cbs) cb();
    expect(w.tally().counts.respawn).toBe(1);
    w.dispose();
    expect(s.direct).toBe(direct);
});

test('the sender session is wrapped for the prayer count and restored at dispose', () => {
    const owned: any = { direct: (a: any) => a.type };
    const original = owned.direct;
    let t = 0;
    const cbs: (() => void)[] = [];
    const state = { tick: 0, player: { worldX: 1, worldZ: 1, combat: {} }, nearbyNpcs: [{ index: 1, id: 32, hp: 22, distance: 1, inCombat: false, targetIndex: -1 }], combatEvents: [], inventory: [] };
    const scope: any = Object.defineProperties({}, {
        sdk: { value: { getState: () => state } },
        tick: { value: () => t },
        onTick: { value: (cb: () => void) => { cbs.push(cb); return () => {}; } },
        direct: { value: (a: any) => owned.direct(a) },
    });
    const w = watchFightTicks(scope, { ids: new Set([32]), speed: () => 4, sender: owned });
    expect(scope.direct({ type: 'togglePrayer' })).toBe('togglePrayer');
    for (let i = 0; i < 2; i++) { t++; for (const cb of cbs) cb(); }
    expect(w.tally().prayerTicks).toBe(1);
    w.dispose();
    expect(owned.direct).toBe(original);
});

test('a walk after a pickup sent through the SDK counts as loot', () => {
    let t = 0;
    const cbs: (() => void)[] = [];
    let x = 1;
    const send = () => undefined;
    const sdk: any = { getState: () => ({ tick: t, player: { worldX: x, worldZ: 1, combat: {} }, nearbyNpcs: [{ index: 1, id: 32, hp: 22, distance: 3, inCombat: false, targetIndex: -1 }], combatEvents: [], inventory: [] }), send };
    const s: any = { sdk, tick: () => t, onTick: (cb: () => void) => { cbs.push(cb); return () => {}; } };
    const w = watchFightTicks(s, { ids: new Set([32]), speed: () => 4 });
    const step = () => { t++; for (const cb of cbs) cb(); };
    step();
    sdk.send({ type: 'sdk_action', action: { type: 'pickupItem' } });
    x = 2; step();
    sdk.send({ type: 'sdk_action', action: { type: 'interactNpc' } });
    x = 3; step();
    expect(w.tally().counts).toMatchObject({ retarget: 1, loot: 1, walk: 1 });
    w.dispose();
    expect(sdk.send).toBe(send);
});

// The SDK of a plan row step: an execution-context proxy as plan-row-live.ts wrapAsyncObj makes it. Each read of a
// function gives a new function; a write goes to the SDK under it.
const RAW_TARGET = Symbol.for('rsbot.workerExecution.rawTarget');
const rowSdkProxy = (raw: any) => new Proxy(raw, {
    get(target, prop) {
        if (prop === RAW_TARGET) return target;
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? (...args: unknown[]) => v.apply(target, args) : v;
    },
    set(target, prop, value) { return Reflect.set(target, prop, value, target); },
});

test('a fight under a plan row SDK proxy gives the SDK its own send back at dispose', () => {
    let t = 0;
    const cbs: (() => void)[] = [];
    const fightSent: string[] = [];
    const send = (m: any) => { fightSent.push(m.action.type); };
    const raw: any = { getState: () => ({ tick: t, player: { worldX: 1, worldZ: 1, combat: {} }, nearbyNpcs: [], combatEvents: [], inventory: [] }), send };
    const s: any = { sdk: rowSdkProxy(raw), tick: () => t, onTick: (cb: () => void) => { cbs.push(cb); return () => {}; } };
    const w = watchFightTicks(s, { ids: new Set([32]), speed: () => 4 });
    s.sdk.send({ type: 'sdk_action', action: { type: 'pickupItem' } });
    t++; for (const cb of cbs) cb();
    expect(fightSent).toEqual(['pickupItem']);
    w.dispose();
    expect(raw.send).toBe(send);
    // The next script of the same session puts its own input path on the SDK: its actions reach that path only.
    const nextSent: string[] = [];
    raw.send = (m: any) => { nextSent.push(m.action.type); };
    rowSdkProxy(raw).send({ type: 'sdk_action', action: { type: 'clickDialogOption' } });
    expect(nextSent).toEqual(['clickDialogOption']);
    expect(fightSent).toEqual(['pickupItem']);
});

test('an inherited send is not left as an own property after dispose', () => {
    const cbs: (() => void)[] = [];
    class Sdk { getState() { return { tick: 0, player: { worldX: 1, worldZ: 1, combat: {} }, nearbyNpcs: [], combatEvents: [], inventory: [] }; } send(_m: unknown) { return undefined; } }
    const sdk: any = new Sdk();
    const w = watchFightTicks({ sdk, tick: () => 0, onTick: (cb: () => void) => { cbs.push(cb); return () => {}; } } as any, { ids: new Set([32]), speed: () => 4 });
    expect(Object.prototype.hasOwnProperty.call(sdk, 'send')).toBe(true);
    w.dispose();
    expect(Object.prototype.hasOwnProperty.call(sdk, 'send')).toBe(false);
});

test('a swing published with the NPC hit on the player under one observationId counts', () => {
    let t = 0;
    const cbs: (() => void)[] = [];
    let events: any[] = [];
    const s: any = {
        sdk: { getState: () => ({ tick: t, player: { worldX: 1, worldZ: 1, combat: { targetType: 'npc', targetIndex: 1 } }, nearbyNpcs: [{ index: 1, id: 32, hp: 9, distance: 1 }], combatEvents: events, inventory: [] }) },
        tick: () => t,
        onTick: (cb: () => void) => { cbs.push(cb); return () => {}; },
    };
    const w = watchFightTicks(s, { ids: new Set([32]), speed: () => 4 });
    t++;
    events = [
        { type: 'damage_taken', sourceType: 'npc', targetType: 'player', targetIndex: -1, tick: t, observationId: 7 },
        { type: 'damage_dealt', sourceType: 'player', targetType: 'npc', targetIndex: 1, tick: t, observationId: 7 },
    ];
    for (const cb of cbs) cb();
    expect(w.tally().counts.swing).toBe(1);
});

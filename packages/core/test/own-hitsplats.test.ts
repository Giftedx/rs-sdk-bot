import { expect, test } from 'bun:test';
import { damageLog } from '../src/death-recovery';
import { startEatGuard } from '../src/eat-guard';
import { startHpFloor } from '../src/hp-floor';
import { startLedger } from '../src/ledger';
import {
    clientHasNpcMatch,
    clientSceneHasLocInRange,
    hasLazyOwnGetter,
    npcsInView,
    ownSplats,
    POISON_HITMARK,
    poisonSplat,
    splatReader,
} from '../src/own-hitsplats';
import { startPrayerGuard } from '../src/prayer-guard';
import { watchRandomEvents } from '../src/randomevents';

const client = (types: number[], ends: number[], cycle: number) => ({ localPlayer: { damageTypes: types, damageCycles: ends }, getClientCycle: () => cycle });

test('ownSplats lists the splats on screen and is null without splat data', () => {
    expect(ownSplats({})).toBeNull();
    expect(ownSplats(client([1, 2, 0, 0], [170, 90, 0, 0], 100))).toEqual([{ type: 1, end: 170 }]);
});

test('npcsInView takes the list of the client and leaves the lazy state unread', () => {
    const into = [99];
    const lazy = { get nearbyNpcs(): { index: number }[] { throw Error('read'); } };
    npcsInView({ npcCount: 2, npcIds: Int32Array.of(5, 9, 11) }, lazy, into);
    expect(into).toEqual([5, 9]);
    npcsInView({}, { nearbyNpcs: [{ index: 3 }] }, into);
    expect(into).toEqual([3]);
});

test('poisonSplat gives the end cycle of the newest poison splat on screen', () => {
    expect(poisonSplat(client([POISON_HITMARK, POISON_HITMARK, 1, 0], [150, 170, 180, 0], 100))).toBe(170);
    expect(poisonSplat(client([1, 0, 0, 0], [170, 0, 0, 0], 100))).toBe(0);
});

test('splatReader marks a read of only new poison splats as poison, and gives each splat once', () => {
    const r = splatReader();
    const c = { localPlayer: { damageTypes: [POISON_HITMARK, 0, 0, 0], damageCycles: [170, 0, 0, 0] }, getClientCycle: () => 100 };
    expect(r.fresh(c)).toEqual({ splats: [{ type: POISON_HITMARK, end: 170 }], poisonOnly: true });
    expect(r.fresh(c)).toEqual({ splats: [], poisonOnly: false });
    c.localPlayer.damageTypes[1] = 1; c.localPlayer.damageCycles[1] = 200;
    c.localPlayer.damageTypes[2] = POISON_HITMARK; c.localPlayer.damageCycles[2] = 200;
    expect(r.fresh(c)?.poisonOnly).toBe(false);
    // Out-of-order end cycles in the same read both count once (slot 0 higher than slot 1)
    const r2 = splatReader();
    const c2 = { localPlayer: { damageTypes: [POISON_HITMARK, 1, 0, 0], damageCycles: [250, 210, 0, 0] }, getClientCycle: () => 100 };
    expect(r2.fresh(c2)).toEqual({ splats: [{ type: POISON_HITMARK, end: 250 }, { type: 1, end: 210 }], poisonOnly: false });
    expect(r2.fresh(c2)).toEqual({ splats: [], poisonOnly: false });
    expect(splatReader().fresh({})).toBeNull();
});

function makeLazyState(getters: Record<string, () => unknown>) {
    const st: Record<string, unknown> = {};
    for (const [key, fn] of Object.entries(getters)) {
        Object.defineProperty(st, key, {
            enumerable: true,
            configurable: true,
            get(this: Record<string, unknown>) {
                const val = fn();
                Object.defineProperty(this, key, { value: val, enumerable: true, writable: true, configurable: true });
                return val;
            },
        });
    }
    return st;
}

test('hasLazyOwnGetter detects unmaterialized own getters and falls back on plain properties', () => {
    let calls = 0;
    const st = makeLazyState({ skills: () => { calls++; return []; } });
    expect(hasLazyOwnGetter(st, 'skills')).toBe(true);
    expect(calls).toBe(0);
    expect(hasLazyOwnGetter({ skills: [] }, 'skills')).toBe(false);
    expect(hasLazyOwnGetter(null, 'skills')).toBe(false);
});

test('clientHasNpcMatch skips lazy nearbyNpcs when no NPC targets self or matches idMatch, and handles multinpc', () => {
    let getterCalls = 0;
    const st = makeLazyState({ nearbyNpcs: () => { getterCalls++; return []; } });
    const c: any = {
        npcCount: 2,
        npcIds: Int32Array.of(5, 9),
        var: Int32Array.of(0, 1),
        npc: [],
    };
    c.npc[5] = { type: { id: 23 }, faceEntity: -1 };
    c.npc[9] = { type: { id: 99, multinpc: true, getVisible: (v: Int32Array) => ({ id: v[1] === 1 ? 409 : 99 }) }, faceEntity: -1 };

    // Neither NPC targets slot 1 -> skips lazy getter completely.
    expect(clientHasNpcMatch(c, st, 1)).toBe(false);
    expect(getterCalls).toBe(0);

    // Repeating on same state hits single-entry cache cleanly.
    expect(clientHasNpcMatch(c, st, 1)).toBe(false);
    expect(getterCalls).toBe(0);

    // Multinpc transforms to 409 (genie) -> idMatch detects it!
    expect(clientHasNpcMatch(c, st, null, id => id === 409)).toBe(true);
    expect(getterCalls).toBe(0);

    // When an NPC targets selfSlot 1 (32768 + 1), a new state sees the match immediately.
    c.npc[5].faceEntity = 32769;
    const st2 = makeLazyState({ nearbyNpcs: () => { getterCalls++; return []; } });
    expect(clientHasNpcMatch(c, st2, 1)).toBe(true);
    expect(getterCalls).toBe(0);

    // Non-lazy state, missing LiteClient fields, or unresolved targetSlot (-1 or null without idMatch) fall back to true.
    expect(clientHasNpcMatch(c, { nearbyNpcs: [] }, 1)).toBe(true);
    expect(clientHasNpcMatch({}, st2, 1)).toBe(true);
    expect(clientHasNpcMatch(c, st2, -1)).toBe(true);
    expect(clientHasNpcMatch(c, st2, null)).toBe(true);
});

test('unresolved selfSlot (-1/undefined) still triggers damageLog, hpFloor, and fleeGuard on lazy nearbyNpcs', () => {
    let npcReads = 0;
    const c: any = {
        selfSlot: -1,
        npcCount: 1,
        npcIds: Int32Array.of(7),
        npc: [],
        var: new Int32Array(16),
    };
    c.npc[7] = { type: { id: 23 }, faceEntity: 32775 }; // targets slot 7 (unknown selfSlot fallback via nearbyPlayers=[])
    let curTick = 1;
    let curState: any = null;
    const listeners = new Set<() => void>();
    const session: any = {
        name: 'Hero',
        client: c,
        sdk: { getState: () => curState, getDialog: () => null },
        tick: () => curTick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async () => ({ success: true }),
    };
    const makeUnresolvedState = (t: number, hp: number) => {
        const st: any = {
            tick: t,
            player: { name: 'Hero', worldX: 3200, worldZ: 3200, level: 0, hp, maxHp: 70, combatLevel: 80, animId: -1, lifeId: 1, isDead: false, combat: { inCombat: true, targetIndex: -1, targetType: 'none', lastDamageTick: t } },
            nearbyPlayers: [],
            gameMessages: [],
            combatEvents: [],
            dialog: { isOpen: false, options: [] },
            bank: { isOpen: false, items: [] },
            shop: { isOpen: false, shopItems: [], playerItems: [] },
            trade: { isOpen: false, myOffer: [], theirOffer: [] },
            interface: { isOpen: false, interfaceId: -1, options: [] },
            modalOpen: false,
            inventory: [],
            equipment: [],
            skills: [{ name: 'Hitpoints', level: hp, baseLevel: 70, experience: 1000 }],
        };
        const lazy = makeLazyState({
            nearbyNpcs: () => {
                npcReads++;
                return [{ id: 23, index: 7, name: 'Knight', combatLevel: 46, tileX: 3201, tileZ: 3200, x: 3201, z: 3200, size: 1, distance: 1, targetIndex: 32775, hp: 40, maxHp: 40, optionsWithIndex: [{ text: 'Attack', opIndex: 1 }], options: ['Attack'], reachable: true }];
            },
        });
        Object.defineProperties(st, Object.getOwnPropertyDescriptors(lazy));
        return st;
    };
    const dmg = damageLog();
    const floor = startHpFloor(session, { log() {} });
    const rand = watchRandomEvents(session, { events: false, flee: { hp: 0.3, onSafe() {} }, danger: new Map(), ifReader: null, pf: null, log() {} });
    curState = makeUnresolvedState(1, 15);
    dmg.read(curState, c);
    for (const fn of [...listeners]) fn();
    expect(npcReads).toBe(1);
    expect(dmg.cause()).toContain('by=Knight#23');
    expect(floor.line().maxHit).toBeGreaterThan(0);
    expect(rand.busy()).toBe(true);
    rand.stop(); floor.stop();
});

test('clientSceneHasLocInRange checks static LocIndex tiles and dynamic SceneLite overlays without forcing nearbyLocs', () => {
    const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
    const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
    const layers = [
        { keys: Int32Array.of(packKey(0, 3200, 3200), packKey(0, 2650, 3300)), values: Int32Array.of(packVal(1516, 10, 0), packVal(2126, 10, 0)) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
    ];
    const overlay = new Map<number, number>();
    const c: any = { world: { overlay, index: { layers } } };
    let getterCalls = 0;
    const st = makeLazyState({ nearbyLocs: () => { getterCalls++; return []; } });

    // Far from static 2126 (2650,3300) and overlay empty -> false, zero getter calls.
    expect(clientSceneHasLocInRange(c, st, { x: 3200, z: 3200, level: 0 }, 2119, 2141)).toBe(false);
    expect(getterCalls).toBe(0);

    // Within 32 tiles of static 2126 on same level -> true.
    expect(clientSceneHasLocInRange(c, st, { x: 2660, z: 3310, level: 0 }, 2119, 2141)).toBe(true);
    // Different level -> false.
    expect(clientSceneHasLocInRange(c, st, { x: 2660, z: 3310, level: 1 }, 2119, 2141)).toBe(false);

    // Dynamic overlay adds GAS_CHEST (2141) -> true even far from static tile.
    overlay.set(1, packVal(2141, 10, 0));
    expect(clientSceneHasLocInRange(c, st, { x: 3200, z: 3200, level: 0 }, 2119, 2141)).toBe(true);
    expect(getterCalls).toBe(0);

    // Non-lazy state or non-SceneLite world falls back to true.
    expect(clientSceneHasLocInRange(c, { nearbyLocs: [] }, { x: 3200, z: 3200, level: 0 }, 2119, 2141)).toBe(true);
    expect(clientSceneHasLocInRange({}, st, { x: 3200, z: 3200, level: 0 }, 2119, 2141)).toBe(true);
});

test('all six per-tick guards skip lazy nearbyNpcs/nearbyLocs/groundItems/skills on calm ticks and trigger on threat ticks', () => {
    const counts = { nearbyNpcs: 0, nearbyLocs: 0, groundItems: 0, skills: 0, inventory: 0, equipment: 0 };
    const packKey = (l: number, x: number, z: number) => ((l & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
    const packVal = (id: number, shape: number, angle: number) => (id << 7) | ((shape & 0x1f) << 2) | (angle & 0x3);
    const overlay = new Map<number, number>();
    const layers = [
        { keys: Int32Array.of(packKey(0, 3205, 3205)), values: Int32Array.of(packVal(1516, 10, 0)) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
        { keys: new Int32Array(0), values: new Int32Array(0) },
    ];
    const client: any = {
        selfSlot: 1,
        npcCount: 1,
        npcIds: Int32Array.of(7),
        npc: [],
        var: new Int32Array(256),
        statVersion: 1,
        statXP: new Int32Array(21).fill(1000),
        invVersion: 1,
        world: { overlay, index: { layers } },
    };
    client.npc[7] = { type: { id: 23 }, faceEntity: -1 };

    let curTick = 0;
    let curState: any = null;
    const listeners = new Set<() => void>();
    const sent: any[] = [];
    const session: any = {
        name: 'Hero',
        client,
        sdk: { getState: () => curState, getDialog: () => curState?.dialog ?? null },
        tick: () => curTick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => { sent.push(a); return { success: true }; },
    };

    const makeState = (t: number, opts: { npcFace?: number; npcId?: number; hp?: number; hasGenie?: boolean } = {}) => {
        const npcId = opts.npcId ?? 23;
        const npcFace = opts.npcFace ?? -1;
        client.npc[7] = { type: { id: npcId }, faceEntity: npcFace };
        const st: any = {
            tick: t,
            player: { name: 'Hero', worldX: 3200, worldZ: 3200, level: 0, hp: opts.hp ?? 70, maxHp: 70, combatLevel: 80, animId: -1, lifeId: 1, isDead: false, index: 1, combat: { inCombat: false, targetIndex: -1, targetType: 'none', lastDamageTick: -1 } },
            nearbyPlayers: [],
            gameMessages: [],
            combatEvents: [],
            dialog: { isOpen: false, options: [] },
            bank: { isOpen: false, items: [] },
            shop: { isOpen: false, shopItems: [], playerItems: [] },
            trade: { isOpen: false, myOffer: [], theirOffer: [] },
            interface: { isOpen: false, interfaceId: -1, options: [] },
            modalOpen: false,
            prayers: { activePrayers: new Array(15).fill(false), prayerPoints: 50, prayerLevel: 50 },
        };
        const lazy = makeLazyState({
            nearbyNpcs: () => {
                counts.nearbyNpcs++;
                return [{ id: npcId, index: 7, name: opts.hasGenie ? 'Genie' : 'Knight', combatLevel: 46, tileX: 3201, tileZ: 3200, x: 3201, z: 3200, size: 1, distance: 1, targetIndex: npcFace, hp: 40, maxHp: 40, optionsWithIndex: [{ text: opts.hasGenie ? 'Talk-to' : 'Attack', opIndex: 1 }], options: [opts.hasGenie ? 'Talk-to' : 'Attack'], reachable: true }];
            },
            nearbyLocs: () => { counts.nearbyLocs++; return []; },
            groundItems: () => { counts.groundItems++; return []; },
            skills: () => {
                counts.skills++;
                return Array.from({ length: 21 }, (_, i) => ({ name: i === 3 ? 'Hitpoints' : i === 10 ? 'Fishing' : `S${i}`, level: opts.hp ?? 70, baseLevel: 70, experience: client.statXP[i] }));
            },
            inventory: () => { counts.inventory++; return [{ id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }]; },
            equipment: () => { counts.equipment++; return []; },
        });
        Object.defineProperties(st, Object.getOwnPropertyDescriptors(lazy));
        return st;
    };

    curState = makeState(0);
    const led = startLedger(session, () => null, 100, { fromLogin: false });
    const eat = startEatGuard(session, { log() {} });
    const floor = startHpFloor(session, { log() {} });
    const pray = startPrayerGuard(session, { log() {} });
    const rand = watchRandomEvents(session, { events: true, flee: { hp: 0.3, onSafe() {} }, danger: new Map(), ifReader: null, pf: null, log() {} });
    const dmg = damageLog();
    const offDmg = session.onTick(() => dmg.read(curState, client));

    // Tick 1 warms initial inv/xpStart; ticks 2..6 are calm with zero threats and unchanged invVersion/statVersion.
    curTick = 1;
    curState = makeState(1);
    for (const fn of [...listeners]) fn();
    const afterTick1 = { ...counts };
    for (let t = 2; t <= 6; t++) {
        curTick = t;
        curState = makeState(t);
        for (const fn of [...listeners]) fn();
    }
    expect(counts.nearbyNpcs).toBe(0);
    expect(counts.nearbyLocs).toBe(0);
    expect(counts.groundItems).toBe(0);
    // Zero lazy materializations across calm ticks 2..6 while invVersion/statVersion are unchanged.
    expect(counts.skills - afterTick1.skills).toBe(0);
    expect(counts.inventory - afterTick1.inventory).toBe(0);
    expect(counts.equipment - afterTick1.equipment).toBe(0);

    // Tick 7: NPC targets selfSlot 1 (32769) -> prayer-guard/hp-floor/damageLog immediately materialize nearbyNpcs & engage!
    curTick = 7;
    curState = makeState(7, { npcFace: 32769 });
    for (const fn of [...listeners]) fn();
    expect(counts.nearbyNpcs).toBe(1);
    expect(sent.some(a => a.type === 'togglePrayer' && a.prayerIndex === 14)).toBe(true);

    // Tick 8: GAS_CHEST (2141) added to SceneLite overlay -> randomevents immediately materializes nearbyLocs!
    overlay.set(42, packVal(2141, 10, 0));
    curTick = 8;
    curState = makeState(8);
    for (const fn of [...listeners]) fn();
    expect(counts.nearbyLocs).toBe(1);

    offDmg(); rand.stop(); pray.stop(); floor.stop(); eat.stop(); led.stop();
});

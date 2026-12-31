import { expect, test } from 'bun:test';
import { ATTACK_TICKS, startHpFloor } from '../packages/core/src/hp-floor';
import type { Session } from '../packages/core/src/inprocess';
import { chooseStartStage, FAIL_COVER_TICKS, inAlKharid, insidePalace, karimWay, KEBAB, lastKebabAt, palaceWay, passTollGate, Table, thiefPlannedLowHp, underAttack, walkCorners } from './iron-thief-lib';

const STAGE_CFG = { warriorLevel: 25, banditLevel: 45, scimitarCoins: 1_100, feudCoins: 560 } as const;

function makeTickSession(init: {
    x: number; z: number; hp?: number; maxHp?: number;
    inventory?: { id: number; slot: number; count: number; optionsWithIndex?: { text: string; opIndex: number }[] }[];
    nearbyNpcs?: any[];
    nearbyPlayers?: any[];
    nearbyLocs?: any[];
    selfSlot?: number;
    onDirect?: (a: any) => any;
}) {
    let now = 0;
    const listeners = new Set<() => void>();
    const player = { worldX: init.x, worldZ: init.z, level: 0, hp: init.hp ?? 10, maxHp: init.maxHp ?? 10, isDead: false, index: init.selfSlot ?? 7 };
    const state = {
        tick: 0,
        player,
        skills: [{ name: 'Hitpoints', level: player.hp, baseLevel: player.maxHp }],
        inventory: init.inventory ?? [],
        equipment: [],
        nearbyNpcs: init.nearbyNpcs ?? [],
        nearbyPlayers: init.nearbyPlayers ?? [],
        nearbyLocs: init.nearbyLocs ?? [],
        gameMessages: [] as any[],
        dialog: { isOpen: false, isWaiting: false, options: [] },
    };
    const client: { selfSlot: number; executeBotAction: (a: any) => any } = {
        selfSlot: init.selfSlot ?? 7,
        executeBotAction: (a: any) => init.onDirect ? init.onDirect(a) : { success: true },
    };
    const session = {
        name: 'test_thief',
        client,
        tick: () => now,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => client.executeBotAction(a),
        sdk: {
            getState: () => {
                state.tick = now;
                state.skills[0]!.level = player.hp;
                state.skills[0]!.baseLevel = player.maxHp;
                return state;
            },
            getInventory: () => state.inventory,
            getDialog: () => state.dialog,
        },
    } as unknown as Session;
    const step = async (n = 1) => {
        for (let k = 0; k < n; k++) {
            now++;
            for (const cb of [...listeners]) cb();
            for (let m = 0; m < 8; m++) await Promise.resolve();
        }
    };
    return { session, state, player, step };
}

test('inAlKharid and chooseStartStage resume inside Al Kharid without walking back to the toll gate', () => {
    expect(inAlKharid({ x: 3267, z: 3227 })).toBe(false);
    expect(inAlKharid({ x: 3268, z: 3227 })).toBe(true);
    expect(inAlKharid({ x: 3267, z: 3205 })).toBe(true);
    expect(inAlKharid({ x: 3293, z: 3179 })).toBe(true);
    expect(inAlKharid({ x: 3249, z: 3193 })).toBe(false);

    // Retry at the palace with mithril scimitar coins already held goes straight to the Zeke step.
    expect(chooseStartStage({ ...STAGE_CFG, pos: { x: 3293, z: 3179 }, buy: true, level: 54, coins: 1116, meals: 0 })).toBe('after-warriors');
    // Retry in Al Kharid town with kebabs already held walks straight to the palace.
    expect(chooseStartStage({ ...STAGE_CFG, pos: { x: 3279, z: 3194 }, buy: true, level: 25, coins: 44, meals: 19 })).toBe('palace');
    expect(palaceWay({ x: 3279, z: 3194 })).toEqual([[3291, 3180], [3293, 3174]]);
    expect(palaceWay({ x: 3293, z: 3179 })).toEqual([[3293, 3174]]);
    expect(karimWay({ x: 3293, z: 3179 })[0]).toEqual([3291, 3180]);
    expect(karimWay({ x: 3279, z: 3194 })).toEqual([[3274, 3183]]);
    expect(insidePalace({ x: 3304, z: 3120 })).toBe(false);
    // Retry in Al Kharid with no meals refills at Karim directly.
    expect(chooseStartStage({ ...STAGE_CFG, pos: { x: 3267, z: 3205 }, buy: true, level: 35, coins: 400, meals: 0 })).toBe('karim');
    // Retry in Lumbridge still starts at Lumbridge men and crosses the toll gate.
    expect(chooseStartStage({ ...STAGE_CFG, pos: { x: 3249, z: 3193 }, buy: true, level: 1, coins: 0, meals: 2 })).toBe('lumbridge');
    // Full Thieving run past warrior goal skips straight to after-warriors.
    expect(chooseStartStage({ ...STAGE_CFG, pos: { x: 3293, z: 3174 }, buy: false, level: 45, coins: 560, meals: 7 })).toBe('after-warriors');
    expect(insidePalace({ x: 3293, z: 3179 })).toBe(true);
    expect(insidePalace({ x: 3279, z: 3194 })).toBe(false);
});

test('passTollGate returns immediately when already on the Al Kharid west shore', async () => {
    const f = makeTickSession({ x: 3267, z: 3205, nearbyLocs: [] });
    await expect(passTollGate(f.session, () => {})).resolves.toBeUndefined();
});

test('walkCorners falls back to the session pathfinder when straight-line clicks are client_rejected', async () => {
    let pos = { x: 3248, z: 3193, level: 0 };
    const ticks = new Set<() => void>();
    const clicks: string[] = [];
    let realPlanCalls = 0;
    const wall = (x: number, z: number) => z > 3193 && z < 3220 && x <= 3245;
    const fakeDeps = {
        pos: () => pos,
        onTick: (cb: () => void) => { ticks.add(cb); return () => ticks.delete(cb); },
        locs: () => [],
        walk: (x: number, z: number) => {
            clicks.push(`${x},${z}`);
            if (wall(x, z)) return { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' };
            pos = { x, z, level: 0 };
            return { success: true };
        },
        interactLoc: () => ({ success: true }),
        plan: (_level: number, _from: { x: number; z: number }, to: { x: number; z: number }) => {
            realPlanCalls++;
            return [{ x: 3254, z: 3193 }, { x: 3254, z: 3226 }, to];
        },
    };
    const f = makeTickSession({ x: pos.x, z: pos.z });
    let done = false;
    const walk = walkCorners(f.session, [[3222, 3219], [3267, 3227]], 2, () => false, async () => fakeDeps as any).finally(() => { done = true; });
    for (let i = 0; i < 40 && !done; i++) {
        for (const cb of [...ticks]) cb();
        for (let m = 0; m < 8; m++) await Promise.resolve();
    }
    expect(done).toBe(true);
    expect(await walk).toBe(true);
    expect(realPlanCalls).toBeGreaterThanOrEqual(1);
    expect(Math.max(Math.abs(pos.x - 3267), Math.abs(pos.z - 3227))).toBeLessThanOrEqual(2);
});

test('walkCorners does not retry fallback when blocked by hp_floor', async () => {
    const pos = { x: 3272, z: 3181, level: 0 };
    const ticks = new Set<() => void>();
    let realPlanCalls = 0;
    const fakeDeps = {
        pos: () => pos,
        onTick: (cb: () => void) => { ticks.add(cb); return () => ticks.delete(cb); },
        locs: () => [],
        walk: () => ({ success: false, phase: 'validation', reason: 'hp_floor', message: 'hp floor: the session escapes at low Hitpoints' }),
        interactLoc: () => ({ success: true }),
        plan: (_level: number, _from: { x: number; z: number }, to: { x: number; z: number }) => { realPlanCalls++; return [to]; },
    };
    const f = makeTickSession({ x: pos.x, z: pos.z });
    let done = false;
    const walk = walkCorners(f.session, [[3276, 3181], [3293, 3174]], 2, () => false, async () => fakeDeps as any).finally(() => { done = true; });
    for (let i = 0; i < 20 && !done; i++) {
        for (const cb of [...ticks]) cb();
        for (let m = 0; m < 8; m++) await Promise.resolve();
    }
    expect(done).toBe(true);
    expect(await walk).toBe(false);
    expect(realPlanCalls).toBe(0);
});

test('bad kebab 3-damage on the palace walk never triggers HP floor escape, even with late clicks and no non-kebab food', async () => {
    const logs: string[] = [];
    const pendingEats: { at: number; slot: number }[] = [];
    const kebabs = Array.from({ length: 21 }, (_, slot) => ({ id: KEBAB, slot, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }));
    let eatNum = 0;
    const f = makeTickSession({
        x: 3275, z: 3180, hp: 6, maxHp: 10,
        inventory: kebabs,
        onDirect: a => {
            if (a.type === 'useInventoryItem') pendingEats.push({ at: f.session.tick() + 2, slot: a.slot });
            return { success: true };
        },
    });
    const floor = startHpFloor(f.session, {
        log: l => logs.push(l),
        stop: () => true,
        plannedLowHp: () => thiefPlannedLowHp({ session: f.session, leaving: false, planned: false, failedAt: -Infinity, hp: f.player.hp, enough: Infinity }),
    });
    const table = new Table(f.session);
    const offTable = f.session.onTick(() => {
        for (let i = pendingEats.length - 1; i >= 0; i--) {
            if (pendingEats[i]!.at <= f.session.tick()) {
                const { slot } = pendingEats.splice(i, 1)[0]!;
                const idx = f.state.inventory.findIndex(x => x.slot === slot);
                if (idx >= 0) f.state.inventory.splice(idx, 1);
                eatNum++;
                // First kebab rolls kebab.rs2:31-34 (~damage_self(3)); second heals +7 back to 10/10.
                f.player.hp = eatNum === 1 ? f.player.hp - 3 : Math.min(10, f.player.hp + 7);
            }
        }
        table.keep(6);
    });
    await f.step(25);
    offTable();
    floor.stop();
    expect(eatNum).toBe(2);
    expect(lastKebabAt(f.session)).toBeGreaterThan(0);
    expect(f.player.hp).toBe(10);
    expect(floor.stats().escapes).toBe(0);
    expect(floor.stats().blocked).toBe(0);
    expect(logs.some(l => l.startsWith('HP_FLOOR escape'))).toBe(false);

    // Control on the exact same fixture without kebab self-damage cover: HP floor escapes as in FAILURE.log.
    const rawLogs: string[] = [];
    const ctrl = makeTickSession({ x: 3275, z: 3180, hp: 6, maxHp: 10, inventory: [{ id: KEBAB, slot: 0, count: 1 }] });
    const ctrlFloor = startHpFloor(ctrl.session, { log: l => rawLogs.push(l), stop: () => true, plannedLowHp: () => false });
    await ctrl.step(1);
    ctrl.player.hp = 3;
    await ctrl.step(1);
    expect(ctrlFloor.escaping()).toBe(true);
    expect(rawLogs.some(l => l.includes('HP_FLOOR escape hp=3/10 floor=6 maxHit=3 food=0'))).toBe(true);
    ctrlFloor.stop();
});

test('failed pickpocket at zero meals stays covered for the full ATTACK_TICKS window', async () => {
    const f = makeTickSession({ x: 3293, z: 3179, hp: 10, maxHp: 10, inventory: [] });
    let failedAt = -Infinity;
    const floor = startHpFloor(f.session, {
        log: () => {},
        stop: () => true,
        plannedLowHp: () => thiefPlannedLowHp({ session: f.session, leaving: false, planned: true, failedAt, hp: f.player.hp, enough: Infinity }),
    });
    // Earlier bad kebab raised floorLine to 8 (4 * 2), then last kebab ran out before a failed pick.
    await f.step(1);
    failedAt = f.session.tick();
    await f.step(2);
    f.player.hp = 6; // -4 drop -> curFloor = 8
    expect(FAIL_COVER_TICKS).toBeGreaterThanOrEqual(ATTACK_TICKS + 4);
    await f.step(ATTACK_TICKS + 8);
    expect(floor.escaping()).toBe(false);
    expect(floor.stats().escapes).toBe(0);
    floor.stop();

    // Control with the old 9-tick cover: expires inside ATTACK_TICKS (16) and triggers escape.
    const ctrl = makeTickSession({ x: 3293, z: 3179, hp: 10, maxHp: 10, inventory: [] });
    let ctrlFail = -Infinity;
    const ctrlFloor = startHpFloor(ctrl.session, {
        log: () => {},
        stop: () => true,
        plannedLowHp: () => ctrl.session.tick() - ctrlFail <= 9,
    });
    await ctrl.step(1);
    ctrlFail = ctrl.session.tick();
    await ctrl.step(2);
    ctrl.player.hp = 6;
    await ctrl.step(10);
    expect(ctrlFloor.escaping()).toBe(true);
    ctrlFloor.stop();
});

test('real monster targeting the player overrides self-damage cover so HP floor still escapes', async () => {
    const f = makeTickSession({
        x: 3275, z: 3180, hp: 6, maxHp: 10,
        inventory: [{ id: KEBAB, slot: 0, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
    });
    const table = new Table(f.session);
    const floor = startHpFloor(f.session, {
        log: () => {},
        stop: () => true,
        plannedLowHp: () => thiefPlannedLowHp({ session: f.session, leaving: false, planned: false, failedAt: f.session.tick(), hp: f.player.hp, enough: Infinity }),
    });
    await f.step(1);
    table.keep(6); // recent kebab click AND recent failedAt
    expect(underAttack(f.session)).toBe(false);
    // Real Scorpion targets the player and hits 3.
    f.state.nearbyNpcs.push({ id: 107, name: 'Scorpion', combatLevel: 14, x: 3276, z: 3180, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    f.player.hp = 3;
    expect(underAttack(f.session)).toBe(true);
    await f.step(1);
    expect(floor.escaping()).toBe(true);
    expect(floor.stats().escapes).toBe(1);
    floor.stop();
});

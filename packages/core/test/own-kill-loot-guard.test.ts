import { describe, expect, test } from 'bun:test';
import {
    EXPLICIT_GROUND_SPAWNS,
    attachOwnKillLootGuard,
    canFitGroundItem,
    canSessionLootGroundItem,
    createOwnKillLootGuard,
    isAllowlistedGroundSpawn,
    isOwnKillLootBlockedResult,
    ownKillLootGuardOf,
    pickupSafeGroundItem,
} from '../src/loot';

function makeMockSession(initialState: any) {
    let tick = initialState.tick ?? 100;
    const tickListeners = new Set<() => void>();
    const executed: any[] = [];
    let endResolve!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { endResolve = r; });

    const client: any = {
        executeBotAction(action: unknown) {
            executed.push(action);
            return { success: true, phase: 'dispatch' };
        },
    };
    const session: any = {
        name: initialState.player?.name ?? 'IrnBru',
        tick: () => tick,
        sdk: { getState: () => ({ ...initialState, tick }) },
        onTick: (cb: () => void) => {
            tickListeners.add(cb);
            return () => tickListeners.delete(cb);
        },
        direct: (action: unknown) => Promise.resolve(client.executeBotAction(action)),
        client,
        ended,
        stepTick: (nextTick?: number) => {
            tick = nextTick ?? tick + 1;
            for (const cb of [...tickListeners]) cb();
        },
        endSession: (reason = 'logged-out') => endResolve({ reason }),
        executed,
    };
    return session;
}

describe('OwnKillLootGuard in core loot', () => {
    test('blocks other-player drops and pre-existing piles while allowing uncontested own kills and self-tiles', () => {
        const guard = createOwnKillLootGuard();
        const stBefore: any = {
            player: { name: 'IrnBru', worldX: 3000, worldZ: 3200, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyPlayers: [{ name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 22 }],
            nearbyNpcs: [
                { index: 11, id: 2, tileX: 3002, tileZ: 3202, size: 1, hp: 5 },
                { index: 22, id: 2, tileX: 3008, tileZ: 3208, size: 1, hp: 5 },
            ],
            groundItems: [{ id: 526, x: 3005, z: 3205, reachable: true, distance: 5 }],
        };
        guard.observe(stBefore, 100);
        // Pre-existing pile is not own-kill
        expect(guard.canLoot(stBefore, { id: 526, x: 3005, z: 3205 }, 101)).toBe(false);

        // Engage NPC 11, then NPC 11 dies -> drop at 3002,3202 is allowed
        guard.noteAttacked(stBefore, stBefore.nearbyNpcs[0], 101);
        const stKilled: any = {
            ...stBefore,
            nearbyNpcs: [
                { index: 11, id: 2, tileX: 3002, tileZ: 3202, size: 1, hp: 0 },
                { index: 22, id: 2, tileX: 3008, tileZ: 3208, size: 1, hp: 0 },
            ],
            groundItems: [
                ...stBefore.groundItems,
                { id: 526, x: 3002, z: 3202, reachable: true, distance: 2 },
                { id: 526, x: 3008, z: 3208, reachable: true, distance: 8 },
            ],
        };
        guard.observe(stKilled, 102);
        expect(guard.canLoot(stKilled, { id: 526, x: 3002, z: 3202 }, 103)).toBe(true);
        expect(guard.canLoot(stKilled, { id: 526, x: 3008, z: 3208 }, 103)).toBe(false);

        // Self-created tile (drop / fire ashes) is allowed on exact tile & level across the 300-tick ground timer
        guard.recordSelfTile(3010, 3210, 0, 103, 592);
        expect(guard.canLoot(stKilled, { id: 592, x: 3010, z: 3210 }, 104)).toBe(true);
        expect(guard.canLoot(stKilled, { id: 592, x: 3010, z: 3210 }, 303)).toBe(true);
        expect(guard.canLoot(stKilled, { id: 592, x: 3010, z: 3210 }, 404)).toBe(false);
        expect(guard.canLoot(stKilled, { id: 592, x: 3011, z: 3210 }, 104)).toBe(false);
    });

    test('a contested NPC this bot engaged: a pile new at its death is ours; an older or later pile is not', () => {
        const guard = createOwnKillLootGuard();
        const other = [{ name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 11 }];
        const me = { name: 'IrnBru', worldX: 3100, worldZ: 9830, level: 0, combat: { targetType: 'npc', targetIndex: 11 } };
        const giant = (hp: number) => ({ index: 11, id: 117, tileX: 3102, tileZ: 9832, size: 2, hp });
        const old = { id: 532, x: 3103, z: 9833, reachable: true, distance: 3 };
        const st = (tick: number, hp: number, ground: any[], others = other) => ({ tick, player: me, nearbyPlayers: others, nearbyNpcs: hp >= 0 ? [giant(hp)] : [], groundItems: ground });
        guard.observe(st(100, 40, [old]), 100);
        guard.observe(st(101, 10, [old]), 101);
        const drop = { id: 532, x: 3102, z: 9832, reachable: true, distance: 2 };
        guard.observe(st(102, 0, [old, drop]), 102);
        expect(guard.canLoot(st(102, 0, [old, drop]), drop, 102)).toBe(true);
        expect(guard.canLoot(st(102, 0, [old, drop]), old, 102)).toBe(false);
        const late = { id: 1623, x: 3103, z: 9832, reachable: true, distance: 3 };
        guard.observe(st(103, -1, [old, drop]), 103);
        guard.observe(st(104, -1, [old, drop]), 104);
        guard.observe(st(105, -1, [old, drop, late]), 105);
        expect(guard.canLoot(st(105, -1, [old, drop, late]), late, 105)).toBe(false);
        expect(guard.canLoot(st(105, -1, [old, drop, late]), drop, 105)).toBe(true);
    });

    test('a contested drop on a foreign pile of the same item: only the count above the pre-death pile is ours', () => {
        const guard = createOwnKillLootGuard();
        const me = { name: 'IrnBru', worldX: 3100, worldZ: 9830, level: 0, combat: { targetType: 'npc', targetIndex: 11 } };
        const st = (hp: number, ground: any[]) => ({ player: me, nearbyPlayers: [{ name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 11 }], nearbyNpcs: hp >= 0 ? [{ index: 11, id: 117, tileX: 3102, tileZ: 9832, size: 2, hp }] : [], groundItems: ground });
        const bones = (n: number) => Array.from({ length: n }, () => ({ id: 532, x: 3102, z: 9832, reachable: true, distance: 2 }));
        guard.observe(st(20, bones(1)), 300);
        guard.observe(st(0, bones(2)), 301);
        expect(guard.canLoot(st(0, bones(2)), bones(1)[0], 301)).toBe(true);
        guard.observe(st(-1, bones(1)), 302);
        expect(guard.canLoot(st(-1, bones(1)), bones(1)[0], 302)).toBe(false);
        const later = { id: 1623, x: 3102, z: 9832, reachable: true, distance: 2 };
        guard.observe(st(-1, [...bones(1), later]), 340);
        expect(guard.canLoot(st(-1, [...bones(1), later]), later, 340)).toBe(false);
    });

    test('plan-51 ice warrior: a contested death held by npc_arrivedelay drops when the NPC disappears; that pile is ours', () => {
        // Live plan-51: Law rune (563) at 3057,9586, tick 287. npc_death.rs2 holds the death up to 3 ticks after the
        // 0 hitpoint hit, then npc_del and obj_add run in one script turn.
        const guard = createOwnKillLootGuard();
        // The bot drops its target at the kill, so only the disappearance marks the drop tick.
        const me = (target: number) => ({ name: 'IronHaggis', worldX: 3056, worldZ: 9584, level: 0, combat: { targetType: target >= 0 ? 'npc' : 'none', targetIndex: target } });
        const others = [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 40 }];
        const warrior = (hp: number) => ({ index: 40, id: 125, tileX: 3057, tileZ: 9586, size: 1, hp });
        const law = { id: 563, x: 3057, z: 9586, count: 2, reachable: true, distance: 2 };
        const st = (hp: number, ground: any[]) => ({ player: me(hp > 0 ? 40 : -1), nearbyPlayers: others, nearbyNpcs: hp >= 0 ? [warrior(hp)] : [], groundItems: ground });
        guard.observe(st(20, []), 280);
        guard.observe(st(0, []), 282);
        guard.observe(st(0, []), 283);
        guard.observe(st(0, []), 284);
        guard.observe(st(-1, [law]), 285);
        expect(guard.canLoot(st(-1, [law]), law, 287)).toBe(true);
    });

    test('plan-51 ice warrior: a pile that shows two ticks after the contested NPC disappears is not ours', () => {
        const guard = createOwnKillLootGuard();
        const me = { name: 'IronHaggis', worldX: 3058, worldZ: 9569, level: 0, combat: { targetType: 'npc', targetIndex: 41 } };
        const others = [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 41 }];
        const st = (hp: number, ground: any[]) => ({ player: me, nearbyPlayers: others, nearbyNpcs: hp >= 0 ? [{ index: 41, id: 125, tileX: 3059, tileZ: 9569, size: 1, hp }] : [], groundItems: ground });
        const revealed = { id: 563, x: 3059, z: 9569, count: 2, reachable: true, distance: 1 };
        guard.observe(st(10, []), 460);
        guard.observe(st(0, []), 461);
        guard.observe(st(-1, []), 463);
        guard.observe(st(-1, []), 464);
        guard.observe(st(-1, [revealed]), 465);
        expect(guard.canLoot(st(-1, [revealed]), revealed, 466)).toBe(false);
    });

    test('a contested NPC this bot never engaged stays blocked', () => {
        const guard = createOwnKillLootGuard();
        const me = { name: 'IrnBru', worldX: 3100, worldZ: 9830, level: 0, combat: { targetType: 'none', targetIndex: -1 } };
        const st = (hp: number, ground: any[]) => ({ player: me, nearbyPlayers: [{ name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 22 }], nearbyNpcs: [{ index: 22, id: 117, tileX: 3110, tileZ: 9840, size: 2, hp }], groundItems: ground });
        guard.observe(st(10, []), 200);
        const drop = { id: 532, x: 3110, z: 9840, reachable: true, distance: 10 };
        guard.observe(st(0, [drop]), 201);
        expect(guard.canLoot(st(0, [drop]), drop, 201)).toBe(false);
    });

    test('allowlists .jm2 static ground spawns and EXPLICIT_GROUND_SPAWNS by level and radius', () => {
        // Explicit Varrock thread spawn and monastery monk top (level 1 only)
        expect(isAllowlistedGroundSpawn({ id: 1734, x: 3286, z: 3491 }, 0)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 1734, x: 3200, z: 3200 }, 0)).toBe(false);
        expect(isAllowlistedGroundSpawn({ id: 544, x: 3059, z: 3487 }, 1)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 544, x: 3059, z: 3487 }, 0)).toBe(false);
        // .jm2 static spawn (Restless Ghost skull 553 at 3120,9567, level 0 in m48_149.jm2)
        expect(isAllowlistedGroundSpawn({ id: 553, x: 3120, z: 9567 }, 0)).toBe(true);
        // Player-private obj_add entries (Demon Slayer key 3, Druidspirit mirror)
        expect(EXPLICIT_GROUND_SPAWNS.some(e => e.id === 2401 && e.playerPrivate)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 2401, x: 3225, z: 9897 }, 0)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 2966, x: 3437, z: 3337 }, 0)).toBe(true);
        // The bone key falls where Necrovarus stands (ahoy_necrovarus.rs2, wander range 2).
        expect(isAllowlistedGroundSpawn({ id: 4272, x: 3661, z: 3517 }, 0)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 4272, x: 3690, z: 3466 }, 0)).toBe(false);

        const fullInv = Array.from({ length: 28 }, (_, slot) => ({ slot, id: 314, count: 10 }));
        expect(canFitGroundItem({ inventory: fullInv }, { id: 1931, count: 1 }, false)).toBe(false);
        expect(canFitGroundItem({ inventory: fullInv }, { id: 314, count: 10 }, true)).toBe(true);
    });

    test('tracks own fired ammo and rejects contested or pre-existing ammo piles', () => {
        const guard = createOwnKillLootGuard();
        const st: any = {
            player: { name: 'IrnBru', worldX: 3000, worldZ: 3200, level: 0, combat: { targetType: 'npc', targetIndex: 5 } },
            equipment: [{ slot: 13, id: 882, count: 50 }],
            nearbyPlayers: [],
            nearbyNpcs: [{ index: 5, id: 41, tileX: 3004, tileZ: 3200, size: 1, hp: 3 }],
            groundItems: [{ id: 882, x: 3004, z: 3200, count: 2, reachable: true }],
        };
        guard.observe(st, 200);
        // Existing count is 2 -> blocked until our shot increases pile count
        expect(guard.canLoot(st, { id: 882, x: 3004, z: 3200 }, 201)).toBe(false);

        st.groundItems = [{ id: 882, x: 3004, z: 3200, count: 3, reachable: true }];
        expect(guard.canLoot(st, { id: 882, x: 3004, z: 3200 }, 202)).toBe(true);

        // If another player contests the NPC, fired ammo on that NPC is cleared
        st.nearbyPlayers = [{ name: 'Other', combatTargetType: 'npc', combatTargetIndex: 5 }];
        guard.observe(st, 203);
        expect(guard.canLoot(st, { id: 882, x: 3004, z: 3200 }, 204)).toBe(false);
    });

    test('attachOwnKillLootGuard blocks non-own-kill pickups at session executeBotAction boundary and allows own kills & spawns', async () => {
        const blockedLogs: string[] = [];
        const st: any = {
            tick: 10,
            player: { name: 'IrnBru', worldX: 3200, worldZ: 3200, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            inventory: [{ slot: 0, id: 590, count: 1 }, { slot: 1, id: 1511, count: 1 }],
            equipment: [],
            nearbyPlayers: [{ name: 'Stranger', combatTargetType: 'npc', combatTargetIndex: 9 }],
            nearbyNpcs: [
                { index: 7, id: 708, tileX: 3201, tileZ: 3200, size: 1, hp: 8 },
                { index: 9, id: 708, tileX: 3205, tileZ: 3205, size: 1, hp: 0 },
            ],
            groundItems: [
                { id: 1470, x: 3205, z: 3205, count: 1, reachable: true },
                { id: 1734, x: 3286, z: 3491, count: 1, reachable: true },
            ],
        };
        const sess = makeMockSession(st);
        const handle = attachOwnKillLootGuard(sess, { log: l => blockedLogs.push(l) });
        expect(ownKillLootGuardOf(sess)).toBe(handle.guard);

        // Stranger's drop at 3205,3205 is blocked
        const blockedRes: any = await sess.direct({ type: 'pickupItem', x: 3205, z: 3205, itemId: 1470, reason: 'SDK' });
        expect(blockedRes.success).toBe(false);
        expect(blockedRes.reason).toBe('own_kill_loot_guard');
        expect(blockedLogs).toHaveLength(1);
        expect(blockedLogs[0]).toContain('OWN_KILL_LOOT_BLOCKED');

        // Death recovery is never blocked
        const recoveryRes: any = await sess.direct({ type: 'pickupItem', x: 3205, z: 3205, itemId: 1470, reason: 'death-recovery' });
        expect(recoveryRes.success).toBe(true);

        // Verified explicit/.jm2 spawn is allowed
        const spawnRes: any = await sess.direct({ type: 'pickupItem', x: 3286, z: 3491, itemId: 1734, reason: 'SDK' });
        expect(spawnRes.success).toBe(true);

        // Attack NPC 7 -> kill NPC 7 -> own-kill drop at 3201,3200 is allowed
        await sess.direct({ type: 'interactNpc', npcIndex: 7, optionIndex: 2, reason: 'SDK' });
        st.nearbyNpcs[0].hp = 0;
        st.groundItems.push({ id: 1472, x: 3201, z: 3200, count: 1, reachable: true });
        sess.stepTick(11);
        const ownRes: any = await sess.direct({ type: 'pickupItem', x: 3201, z: 3200, itemId: 1472, reason: 'SDK' });
        expect(ownRes.success).toBe(true);

        // Stop restores executeBotAction and unregisters session guard
        handle.stop();
        expect(ownKillLootGuardOf(sess)).toBeUndefined();
        const afterStop: any = await sess.direct({ type: 'pickupItem', x: 3205, z: 3205, itemId: 1470, reason: 'SDK' });
        expect(afterStop.success).toBe(true);
    });

    test('pickupSafeGroundItem picks up verified loot when present', async () => {
        const guard = createOwnKillLootGuard();
        guard.recordKillAt(3201, 3200, 1, 0, 50, 7, 708);
        const actions: any[] = [];
        let invCount = 0;
        const q = {
            T: () => 52,
            st: () => ({
                player: { worldX: 3200, worldZ: 3200, level: 0 },
                inventory: [],
                groundItems: [{ id: 1470, x: 3201, z: 3200, distance: 1, reachable: true }],
            }),
            cnt: () => invCount,
            s: {
                direct: async (a: any) => {
                    actions.push(a);
                    invCount = 1;
                    return { success: true };
                },
            },
        };
        const ok = await pickupSafeGroundItem(q, guard, [1470], { timeoutTicks: 2 });
        expect(ok).toBe(true);
        expect(actions).toHaveLength(1);
    });

    test('permits player-private Sheep Herder bones regardless of pen death tile', async () => {
        const guard = createOwnKillLootGuard();
        const st: any = {
            tick: 100,
            player: { name: 'Tester', worldX: 2597, worldZ: 3361, level: 0 },
            inventory: [],
            groundItems: [{ id: 282, x: 2597, z: 3360, count: 1, reachable: true }],
        };
        expect(guard.canLoot(st, { id: 282, x: 2597, z: 3360, reachable: true }, 100)).toBe(true);
    });

    test('permits multi-tile NPC drop when tileX/tileZ and x/z diverge and across >40t interruption', () => {
        const guard = createOwnKillLootGuard();
        const st0: any = {
            player: { name: 'IrnBru', worldX: 2135, worldZ: 4558, level: 1, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyPlayers: [],
            nearbyNpcs: [{ index: 42, id: 917, x: 2134, z: 4555, tileX: 2131, tileZ: 4554, size: 3, hp: 87 }],
            groundItems: [],
        };
        guard.observe(st0, 2600);
        guard.noteAttacked(st0, st0.nearbyNpcs[0], 2600);

        // Simulate 55 ticks clearing another monster while Holthion stays visible in scene
        const stMid: any = {
            ...st0,
            player: { name: 'IrnBru', worldX: 2135, worldZ: 4558, level: 1, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyNpcs: [{ index: 42, id: 917, x: 2134, z: 4555, tileX: 2131, tileZ: 4554, size: 3, hp: 50 }],
        };
        guard.observe(stMid, 2655);

        const stDead: any = {
            ...stMid,
            nearbyNpcs: [{ index: 42, id: 917, x: 2134, z: 4555, tileX: 2131, tileZ: 4554, size: 3, hp: 0 }],
            groundItems: [{ id: 1499, x: 2134, z: 4555, count: 1, reachable: true }],
        };
        guard.observe(stDead, 2657);
        expect(guard.canLoot(stDead, { id: 1499, x: 2134, z: 4555, reachable: true }, 2658)).toBe(true);
    });

    test('permits picking up an own-kill drop when the same NPC respawns and dies twice on the same tile (Ironman Holthion)', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        const amulet = { id: 1499, x: 2134, z: 4555, count: 1, reachable: true };
        const ashes = { id: 592, x: 2134, z: 4555, count: 1, reachable: true };
        const holthion = (hp: number) => ({ index: 1245, id: 1000, x: 2135, z: 4556, tileX: 2134, tileZ: 4555, size: 3, hp });
        const makeState = (npcs: any[], groundItems: any[], targetIndex = -1): any => ({
            player: {
                name: 'Aiobf 5o4l1',
                worldX: 2135,
                worldZ: 4564,
                level: 1,
                combat: targetIndex >= 0 ? { targetType: 'npc', targetIndex } : { targetType: 'none', targetIndex: -1 },
            },
            inventory: [],
            nearbyPlayers: [],
            nearbyNpcs: npcs,
            groundItems,
        });

        // Kill #1: player attacks Holthion, switches to a respawned Doomion while the final arrow finishes Holthion.
        const st1 = makeState([holthion(5)], [], 1245);
        guard.observe(st1, 13512);
        guard.noteAttacked(st1, holthion(5), 13512);
        guard.observe(makeState([holthion(0)], [], 1246), 13515);
        const stDrop1 = makeState([], [ashes, amulet], 1246);
        guard.observe(stDrop1, 13518);
        expect(guard.canLoot(stDrop1, amulet, 13518)).toBe(true);
        expect(guard.canLoot(stDrop1, ashes, 13518)).toBe(true);

        // Kill #2: Holthion respawns with the same index and dies on the exact same tile while pile #1 still lies there.
        const st2 = makeState([holthion(87)], [ashes, amulet], 1245);
        guard.observe(st2, 13581);
        guard.noteAttacked(st2, holthion(87), 13581);
        guard.observe(makeState([holthion(0)], [ashes, amulet], 1245), 13629);
        const stDrop2 = makeState([], [ashes, amulet, ashes, amulet], -1);
        guard.observe(stDrop2, 13632);
        expect(guard.canLoot(stDrop2, amulet, 13636)).toBe(true);
        expect(guard.canLoot(stDrop2, ashes, 13636)).toBe(true);

        // An unexplained 3rd pile on the tile must still be refused even for allowlisted items.
        const stForeign3 = makeState([], [ashes, amulet, ashes, amulet, amulet], -1);
        guard.observe(stForeign3, 13637);
        expect(guard.canLoot(stForeign3, amulet, 13637)).toBe(false);
    });

    test('permits player-private Underground Pass amulets and paladin badges', () => {
        const guard = createOwnKillLootGuard();
        const st: any = {
            tick: 2488,
            player: { name: 'Tester', worldX: 2133, worldZ: 4555, level: 1 },
            inventory: [],
        };
        for (const id of [1488, 1489, 1490, 1497, 1498, 1499]) {
            expect(guard.canLoot(st, { id, x: 2133, z: 4555, reachable: true }, 2488)).toBe(true);
        }
    });

    test('records dropped item settled tile when player steps onto next tile before drop executes', async () => {
        const st: any = {
            tick: 10,
            player: { name: 'Tester', worldX: 2557, worldZ: 3443, level: 0 },
            inventory: [{ slot: 0, id: 556, count: 6 }],
            groundItems: [],
        };
        const session = makeMockSession(st);
        attachOwnKillLootGuard(session);

        await session.direct({ type: 'dropItem', slot: 0 });
        st.player.worldZ = 3444;
        st.inventory = [];
        st.groundItems = [{ id: 556, x: 2557, z: 3444, count: 6, reachable: true }];
        session.stepTick(11);

        const ok = await session.direct({ type: 'pickupItem', x: 2557, z: 3444, itemId: 556 });
        expect(ok.blocked).toBeFalsy();
        const blocked = await session.direct({ type: 'pickupItem', x: 2557, z: 3445, itemId: 556 });
        expect(blocked.success).toBe(false);
        expect(blocked.reason).toContain('own_kill_loot_guard');
    });

    test('canSessionLootGroundItem and isOwnKillLootBlockedResult classify unowned, allowlisted, and own-kill piles', async () => {
        const st: any = {
            tick: 100,
            player: { name: 'Tester', worldX: 3232, worldZ: 3298, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyPlayers: [],
            nearbyNpcs: [{ index: 9, id: 41, x: 3234, z: 3298, size: 1, hp: 3 }],
            inventory: [],
            groundItems: [{ id: 2138, x: 3231, z: 3300, count: 1, reachable: true }],
        };
        const session = makeMockSession(st);

        // Unguarded session permits querying without error
        expect(canSessionLootGroundItem(session, { id: 2138, x: 3231, z: 3300, reachable: true })).toBe(true);

        const handle = attachOwnKillLootGuard(session);
        // Unowned drop is false; allowlisted Varrock thread spawn is true
        expect(canSessionLootGroundItem(session, { id: 2138, x: 3231, z: 3300, reachable: true })).toBe(false);
        expect(canSessionLootGroundItem(session, { id: 1734, x: 3286, z: 3491, reachable: true })).toBe(true);

        // Own kill drop becomes allowed
        await session.direct({ type: 'interactNpc', npcIndex: 9, optionIndex: 2, reason: 'SDK' });
        st.nearbyNpcs[0].hp = 0;
        st.groundItems.push({ id: 2138, x: 3234, z: 3298, count: 1, reachable: true });
        session.stepTick(101);
        expect(canSessionLootGroundItem(session, { id: 2138, x: 3234, z: 3298, reachable: true })).toBe(true);

        // A plan-row step queries through a Proxy of the session (borrowSession) that shares its client.
        const borrowed = new Proxy(session, {});
        expect(ownKillLootGuardOf(borrowed)).toBe(handle.guard);
        expect(canSessionLootGroundItem(borrowed, { id: 2138, x: 3231, z: 3300, reachable: true })).toBe(false);
        expect(canSessionLootGroundItem(borrowed, { id: 2138, x: 3234, z: 3298, reachable: true })).toBe(true);
        expect(attachOwnKillLootGuard(borrowed).guard).toBe(handle.guard);

        // Stopping guard restores unguarded behavior
        handle.stop();
        expect(canSessionLootGroundItem(borrowed, { id: 2138, x: 3231, z: 3300, reachable: true })).toBe(true);
        expect(canSessionLootGroundItem(session, { id: 2138, x: 3231, z: 3300, reachable: true })).toBe(true);

        // Matches both reason-tagged direct replies and message-only bot.pickupItem replies
        expect(isOwnKillLootBlockedResult({ success: false, reason: 'own_kill_loot_guard', message: 'blocked' })).toBe(true);
        expect(isOwnKillLootBlockedResult({ success: false, message: 'OwnKillLootGuard blocked non-own-kill ground item 2138 at 3231,3300,0' })).toBe(true);
        expect(isOwnKillLootBlockedResult({ success: false, reason: 'cant_reach', message: 'no route' })).toBe(false);
        expect(isOwnKillLootBlockedResult({ success: true })).toBe(false);
    });

    test('the worker prefilter and the action boundary agree on each pile at the same tick', async () => {
        // The live runner attaches the guard to the session (run-module.ts attachSessionGuards); the combat worker
        // prefilters through a Proxy of it (melee-gather.ts canLoot: canSessionLootGroundItem).
        const st: any = {
            tick: 2100,
            player: { name: 'Tester', worldX: 3107, worldZ: 9940, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyPlayers: [{ name: 'Other', combatTargetType: 'npc', combatTargetIndex: 8 }],
            nearbyNpcs: [
                { index: 7, id: 181, x: 3105, z: 9941, size: 1, hp: 5 },
                { index: 8, id: 181, x: 3112, z: 9929, size: 1, hp: 5 },
            ],
            inventory: [],
            groundItems: [{ id: 227, x: 3107, z: 9944, count: 1, reachable: true }],
        };
        const session = makeMockSession(st);
        attachOwnKillLootGuard(session, { log: () => {} });
        const worker = new Proxy(session, {});
        await worker.direct({ type: 'interactNpc', npcIndex: 7, optionIndex: 2, reason: 'SDK' });
        st.nearbyNpcs[0].hp = 0;
        st.nearbyNpcs[1].hp = 0;
        st.groundItems.push({ id: 227, x: 3105, z: 9941, count: 1, reachable: true }, { id: 227, x: 3112, z: 9929, count: 1, reachable: true });
        session.stepTick(2101);
        const piles = [
            { id: 227, x: 3105, z: 9941, reachable: true }, // own kill
            { id: 227, x: 3112, z: 9929, reachable: true }, // another player's kill
            { id: 227, x: 3107, z: 9944, reachable: true }, // on the ground before the kill
        ];
        for (const tick of [2102, 2190]) {
            session.stepTick(tick);
            for (const pile of piles) {
                const prefilter = canSessionLootGroundItem(worker, pile);
                const sent = await worker.direct({ type: 'pickupItem', x: pile.x, z: pile.z, itemId: pile.id, reason: 'SDK' });
                expect({ tick, pile: `${pile.x},${pile.z}`, blocked: isOwnKillLootBlockedResult(sent) }).toEqual({ tick, pile: `${pile.x},${pile.z}`, blocked: !prefilter });
            }
        }
        expect(canSessionLootGroundItem(worker, piles[0]!)).toBe(true);
        expect(canSessionLootGroundItem(worker, piles[1]!)).toBe(false);
    });
});

describe('OwnKillLootGuard on an Iron Man stage (server rule: another player\'s drop ends Iron Man status)', () => {
    const me = { name: 'IronKilt', worldX: 3230, worldZ: 3297, level: 0, combat: { targetType: 'npc', targetIndex: 7 } };
    const st = (hp: number, ground: any[]) => ({
        player: me,
        nearbyPlayers: [],
        nearbyNpcs: hp >= 0 ? [{ index: 7, id: 41, tileX: 3230, tileZ: 3299, size: 1, hp }] : [],
        groundItems: ground,
    });
    const pile = (id = 314, x = 3230, z = 3299) => ({ id, x, z, reachable: true, distance: 2 });

    test('Spectre duplicates need one fresh server batch at a witnessed death', () => {
        const loot = (ids: number[], before: number[], npc = 1604, reveal = false, contest = false) => {
            const g = createOwnKillLootGuard({ ironman: true });
            const state = (hp: number, items: number[]) => {
                const s = st(hp, items.map(id => pile(id)));
                for (const n of s.nearbyNpcs) n.id = npc;
                return { ...s, nearbyPlayers: contest ? [{ name: 'Other', combatTargetType: 'npc', combatTargetIndex: 7 }] : [] };
            };
            g.observe(state(10, []), 100);
            g.observe(state(0, before), 101);
            if (reveal) g.noteRevealed?.(ids[0]!, 3230, 3299, 0, 102);
            const end = state(-1, ids);
            g.observe(end, 102);
            return g.canLoot(end, pile(ids[0]), 102);
        };
        expect(loot([199, 199], [])).toBe(true);
        expect(loot([2485, 2485, 2485], [], 1607)).toBe(true);
        expect(loot([207, 211, 207], [], 1606)).toBe(true);
        expect(loot([199, 199, 199, 199], [])).toBe(false);
        expect(loot([199, 199], [199])).toBe(false);
        expect(loot([199, 199], [], 1604, true)).toBe(false);
        expect(loot([199, 199], [], 1604, false, true)).toBe(false);
        expect(loot([199, 199], [], 41)).toBe(false);
        expect(loot([219, 219], [])).toBe(false);
    });

    test('a pile that appears on the own kill tile at the kill is the account\'s own', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(st(3, []), 100);
        guard.observe(st(0, []), 101);
        guard.observe(st(-1, [pile()]), 103);
        expect(guard.canLoot(st(-1, [pile()]), pile(), 103)).toBe(true);
    });

    test('a foreign pile of the item on the kill tile blocks the tile, because a pickup takes the first pile', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(st(3, [pile()]), 100);
        guard.observe(st(0, [pile()]), 101);
        guard.observe(st(-1, [pile(), pile()]), 103);
        expect(guard.canLoot(st(-1, [pile(), pile()]), pile(), 103)).toBe(false);
        expect(createOwnKillLootGuard({ ironman: false }).canLoot(st(-1, [pile(), pile()]), pile(), 103)).toBe(false);
    });

    test('a pile that turns public on the kill tile after the drop window is not the account\'s own', () => {
        const strict = createOwnKillLootGuard({ ironman: true });
        const loose = createOwnKillLootGuard({ ironman: false });
        for (const g of [strict, loose]) {
            g.observe(st(3, []), 100);
            g.observe(st(0, []), 101);
            g.observe(st(-1, []), 103);
            g.observe(st(-1, [pile()]), 140);
        }
        expect(loose.canLoot(st(-1, [pile()]), pile(), 140)).toBe(true);
        expect(strict.canLoot(st(-1, [pile()]), pile(), 140)).toBe(false);
    });

    test('a fixed spawn is taken only when it is the only pile of the item on its tile', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        const thread = { id: 1734, x: 3286, z: 3491, reachable: true, distance: 1 };
        const at = (ground: any[]) => ({ player: { ...me, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: ground });
        guard.observe(at([thread]), 200);
        expect(guard.canLoot(at([thread]), thread, 200)).toBe(true);
        guard.observe(at([thread, thread]), 201);
        expect(guard.canLoot(at([thread, thread]), thread, 201)).toBe(false);
    });

    test('an own drop picked up again is the account\'s own', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        const at = (ground: any[]) => ({ player: { ...me, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: ground });
        guard.observe(at([]), 300);
        guard.recordSelfTile(3230, 3297, 0, 300, 1511);
        const log = { id: 1511, x: 3230, z: 3297, reachable: true, distance: 0 };
        guard.observe(at([log]), 301);
        expect(guard.canLoot(at([log]), log, 301)).toBe(true);
    });

    // Waterfall Quest: Glarial's tomb refuses logs, so the six logs of the pack wait on the ground outside it. The server takes
    // five drops in one tick.
    describe('several of one item on one tile', () => {
        const tomb = { x: 2557, z: 3444 }, log = { id: 1511, ...tomb, reachable: true, distance: 0 };
        const outside = (slots: number[]): any => ({ tick: 650, player: { ...me, worldX: tomb.x, worldZ: tomb.z, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [],
            inventory: [{ slot: 0, id: 590, count: 1 }, ...slots.map(slot => ({ slot, id: 1511, count: 1 }))], groundItems: [] });
        const play = async (slots: number[], run: (session: ReturnType<typeof makeMockSession>, st: any, step: (tick: number, slots: number[], ground: any[]) => void) => Promise<void>) => {
            const before = process.env.IRONMAN_ELIGIBLE;
            process.env.IRONMAN_ELIGIBLE = '1';
            try {
                const st = outside(slots), session = makeMockSession(st);
                const handle = attachOwnKillLootGuard(session, { log: () => {} });
                session.stepTick(650);
                await run(session, st, (tick, left, ground) => {
                    st.inventory = outside(left).inventory;
                    st.groundItems = ground;
                    session.stepTick(tick);
                });
                handle.stop();
            } finally {
                if (before === undefined) delete process.env.IRONMAN_ELIGIBLE; else process.env.IRONMAN_ELIGIBLE = before;
            }
        };
        const drop = async (session: any, slots: number[]) => { for (const slot of slots) await session.direct({ type: 'dropItem', slot, reason: 'SDK' }); };
        const pile = (count: number) => Array.from({ length: count }, () => log);

        test('the logs of one tick are the account\'s own, also after the way through the tomb', () => play([3, 4, 5, 6, 7, 8], async (session, st, step) => {
            await drop(session, [3, 4, 5, 6, 7]);
            step(651, [8], pile(5));
            expect(canSessionLootGroundItem(session, log)).toBe(true);
            await drop(session, [8]);
            step(652, [], pile(6));
            st.player = { ...st.player, worldX: 2554, worldZ: 9844 };
            step(660, [], []);
            st.player = { ...st.player, worldX: tomb.x, worldZ: tomb.z };
            for (let left = 6; left > 0; left--) {
                step(747 - left, [], pile(left));
                const taken = await session.direct({ type: 'pickupItem', x: log.x, z: log.z, itemId: log.id, reason: 'SDK' });
                expect(taken.success).toBe(true);
            }
        }));

        test('one pile more than the account dropped blocks the tile', () => play([3, 4], async (session, _st, step) => {
            await drop(session, [3, 4]);
            step(651, [], pile(3));
            expect(canSessionLootGroundItem(session, log)).toBe(false);
        }));

        test('the logs of the account do not name a log that lay there before', () => play([3, 4], async (session, _st, step) => {
            step(651, [3, 4], pile(1));
            await drop(session, [3, 4]);
            step(652, [], pile(3));
            expect(canSessionLootGroundItem(session, log)).toBe(false);
        }));

        // firemaking.rs2 light_logs_inv: the log goes to the ground first. A prayer click ends the light, and the log stays.
        test('the log that a tinderbox click drops is the account\'s own, and the account may light it there', () => play([3, 4], async (session, _st, step) => {
            await session.direct({ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 3, reason: 'SDK' });
            step(651, [4], pile(1));
            expect(canSessionLootGroundItem(session, log)).toBe(true);
            const lit = await session.direct({ type: 'interactGroundItem', x: log.x, z: log.z, itemId: log.id, optionIndex: 4, reason: 'SDK' });
            expect(lit.success).toBe(true);
            step(652, [4], pile(2));
            expect(canSessionLootGroundItem(session, log)).toBe(false);
        }));

        test('a log that shows later on the tile of a log that burnt at once is not the account\'s own', () => play([3, 4], async (session, _st, step) => {
            await session.direct({ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 3, reason: 'SDK' });
            step(651, [4], []);
            step(660, [4], pile(1));
            expect(canSessionLootGroundItem(session, log)).toBe(false);
        }));
    });

    // Holy Grail (quest-grail.ts): the scimitar stays on the Port Sarim dock while the player sails to Entrana and back.
    const sword = { id: 1329, x: 3048, z: 3234, reachable: true, distance: 0 };
    const near = (ground: any[]) => ({ player: { ...me, worldX: 3048, worldZ: 3234, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: ground });
    const entrana = { player: { ...me, worldX: 2834, worldZ: 3331, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: [] };

    test('an own drop that leaves the view while the player is away is the account\'s own when it comes back', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(near([]), 9500);
        guard.recordSelfTile(3048, 3234, 0, 9500, 1329);
        guard.observe(near([sword]), 9501);
        guard.observe(entrana, 9560);
        guard.observe(near([sword]), 9700);
        expect(guard.canLoot(near([sword]), sword, 9700)).toBe(true);
    });

    test('an own drop that goes while the player is near is not the account\'s own when a pile comes back', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(near([]), 9500);
        guard.recordSelfTile(3048, 3234, 0, 9500, 1329);
        guard.observe(near([sword]), 9501);
        guard.observe(near([]), 9560);
        guard.observe(near([sword]), 9600);
        expect(guard.canLoot(near([sword]), sword, 9600)).toBe(false);
    });

    test('an own drop out of view after its drop window is not the account\'s own', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(near([]), 9500);
        guard.recordSelfTile(3048, 3234, 0, 9500, 1329);
        guard.observe(near([sword]), 9501);
        guard.observe(entrana, 9560);
        guard.observe(near([sword]), 9900);
        expect(guard.canLoot(near([sword]), sword, 9900)).toBe(false);
    });

    test('two piles a quest script adds for the account are its own; two unnamed piles are not', () => {
        const item = { id: 1438, x: 3105, z: 3162, reachable: true, distance: 2 };
        const room = (ground: any[]) => ({ player: { ...me, worldX: 3105, worldZ: 3163, level: 0, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: ground });
        const named = createOwnKillLootGuard({ ironman: true });
        const unnamed = createOwnKillLootGuard({ ironman: true });
        for (const g of [named, unnamed]) g.observe(room([]), 10500);
        named.expectScriptSpawn!(3105, 3162, 0, 10500, 1438, 12);
        for (const g of [named, unnamed]) g.observe(room([item, item]), 10502);
        expect(named.canLoot(room([item, item]), item, 10502)).toBe(true);
        expect(unnamed.canLoot(room([item, item]), item, 10502)).toBe(false);
    });

    // A new process after a stop does not know what the first one dropped. Zone.revealObj never shows an untradeable
    // pile to another player, so the ones in view at the login are the account's own.
    test('an untradeable quest item in view at the login is the account\'s own; a tradeable one is not', () => {
        const dock = (ground: any[]) => ({ player: { ...me, worldX: 3046, worldZ: 3236, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: ground });
        const excalibur = { id: 35, x: 3046, z: 3237, reachable: true, distance: 1 };
        const scimitar = { ...excalibur, id: 1329 };
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(dock([excalibur, scimitar]), 9700);
        expect(guard.canLoot(dock([excalibur, scimitar]), excalibur, 9700)).toBe(true);
        expect(guard.canLoot(dock([excalibur, scimitar]), scimitar, 9700)).toBe(false);
        // The whistle door adds two at each opening, the fisherman one bell at each talk.
        const whistle = { id: 16, x: 3107, z: 3359, reachable: true, distance: 2 };
        const room = { player: { ...me, worldX: 3106, worldZ: 3360, level: 2, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: [whistle, whistle] };
        const second = createOwnKillLootGuard({ ironman: true });
        second.observe(room, 100);
        expect(second.canLoot(room, whistle, 100)).toBe(true);
        // Legends' Quest, hosted cut sweep at 35% on seed 8: a full pack sent the book back, and the rocks then showed a second one.
        const book = { id: 730, x: 2766, z: 9296, reachable: true, distance: 2 };
        const gems = { player: { ...me, worldX: 2764, worldZ: 9296, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], groundItems: [book, book] };
        const third = createOwnKillLootGuard({ ironman: true });
        third.observe(gems, 200);
        expect(third.canLoot(gems, book, 200)).toBe(true);
    });

    test('a drop sent straight to the SDK counts as the account\'s own', () => {
        const before = process.env.IRONMAN_ELIGIBLE;
        process.env.IRONMAN_ELIGIBLE = '1';
        try {
            const st: any = { tick: 9500, player: { ...me, worldX: 3048, worldZ: 3234, combat: undefined }, nearbyPlayers: [], nearbyNpcs: [], inventory: [{ slot: 4, id: 1329, count: 1 }], groundItems: [] };
            const session = makeMockSession(st);
            const sent: number[] = [];
            const rawDrop = (slot: number) => { sent.push(slot); return true; };
            session.sdk.sendDropItem = rawDrop;
            const handle = attachOwnKillLootGuard(session, { log: () => {} });
            session.stepTick(9500);
            expect(session.sdk.sendDropItem(4)).toBe(true);
            st.inventory = [];
            st.groundItems = [sword];
            session.stepTick(9501);
            expect(sent).toEqual([4]);
            expect(canSessionLootGroundItem(session, sword)).toBe(true);
            handle.stop();
            expect(session.sdk.sendDropItem).toBe(rawDrop);
        } finally {
            if (before === undefined) delete process.env.IRONMAN_ELIGIBLE; else process.env.IRONMAN_ELIGIBLE = before;
        }
    });
});

// Live IronKilt plan-36 (Tai Bwo Wannai Trio): at the Crafting Guild peninsula hobgoblins the run left a steel spear
// (1241 at 2908,3287) with no pickup and no OWN_KILL_LOOT_BLOCKED line, so the prefilter refused it, and kept its first
// spear from its own kill. Both guards take the spear of the account's melee kill and refuse a spear that shows near the
// account without an own kill under it (another player's kill, shown to the account 100 ticks later by objRevealTicks).
describe('hobgoblin spears at the TBWT peninsula', () => {
    for (const ironman of [false, true]) {
        test(`own melee kill spear is taken and a revealed foreign spear is left (ironman=${ironman})`, () => {
            const hob = (hp: number) => ({ index: 7, id: 122, name: 'Hobgoblin', x: 2907, z: 3287, tileX: 2907, tileZ: 3287, size: 1, hp, distance: 1, reachable: true });
            const st: any = {
                tick: 100,
                player: { name: 'IronKilt', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: true, targetType: 'npc', targetIndex: 7 } },
                nearbyPlayers: [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 9 }],
                nearbyNpcs: [hob(29)],
                groundItems: [],
            };
            const session = makeMockSession(st);
            const handle = attachOwnKillLootGuard(session, { guard: createOwnKillLootGuard({ ironman }), log: () => {} });
            session.stepTick(100);
            void session.direct({ type: 'interactNpc', npcIndex: 7, optionIndex: 2 });
            session.stepTick(101);
            st.nearbyNpcs = [hob(0)];
            session.stepTick(102);
            st.player.combat = { inCombat: false, targetType: 'none', targetIndex: -1 };
            session.stepTick(103);
            st.nearbyNpcs = [];
            const ownSpear = { id: 1241, x: 2907, z: 3287, distance: 1, reachable: true };
            st.groundItems = [{ id: 526, x: 2907, z: 3287, distance: 1, reachable: true }, ownSpear];
            session.stepTick(104);
            expect(canSessionLootGroundItem(session, ownSpear)).toBe(true);

            const foreignSpear = { id: 1239, x: 2910, z: 3285, distance: 3, reachable: true };
            for (let t = 105; t < 130; t++) session.stepTick(t);
            st.groundItems = [...st.groundItems, foreignSpear];
            session.stepTick(130);
            expect(canSessionLootGroundItem(session, foreignSpear)).toBe(false);
            handle.stop();
        });
    }
});

// Qualification 50675122048 (s7/s8/s9 plan-49-ranged-dragons): kills lasting >100t cross objRevealTicks so the
// earlier own iron-arrow stack turns public (still owner64=self, no ObjReveal sent to self) and the next fired
// arrow creates a second private stack on the same tile (World.addObj getObjOfReceiver). Both stacks are ours.
describe('Iron Man own fired ammo across objRevealTicks stack split', () => {
    const dragon = (hp: number) => ({
        index: 1418,
        id: 55,
        name: 'Blue dragon',
        x: 2901,
        z: 9806,
        tileX: 2899,
        tileZ: 9804,
        size: 4,
        hp,
    });
    const mkState = (hp: number, ground: any[], others: any[] = []) => ({
        player: {
            name: 'MoreHaggis',
            worldX: 2904,
            worldZ: 9808,
            level: 0,
            combat: hp > 0 ? { inCombat: true, targetType: 'npc', targetIndex: 1418 } : { inCombat: false, targetType: 'none', targetIndex: -1 },
        },
        equipment: [
            { slot: 3, id: 861, count: 1 },
            { slot: 13, id: 884, count: 500 },
        ],
        nearbyPlayers: others,
        nearbyNpcs: hp >= 0 ? [dragon(hp)] : [],
        groundItems: ground,
    });
    const arrow = (count: number) => ({ id: 884, x: 2899, z: 9804, count, reachable: true, distance: 5 });

    test('permits both own iron-arrow stacks after >100t kill while blocking revealed, foreign, and contested piles', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(mkState(105, []), 100);
        // First own arrow stack lands on dragon SW tile.
        const pile1 = arrow(18);
        guard.observe(mkState(60, [pile1]), 104);
        expect(guard.canLoot(mkState(60, [pile1]), pile1, 104)).toBe(true);

        // Fight continues past objRevealTicks (100t): pile1 turns public on server (no ObjReveal to owner),
        // then next shot adds a second private stack on the same tile.
        for (let t = 110; t <= 200; t += 10) guard.observe(mkState(25, [pile1]), t);
        const pile2 = arrow(6);
        const twoPiles = [pile1, pile2];
        guard.observe(mkState(10, twoPiles), 205);
        guard.observe(mkState(0, [...twoPiles, { id: 536, x: 2899, z: 9804, count: 1, reachable: true }]), 209);
        expect(guard.canLoot(mkState(-1, twoPiles), pile1, 212)).toBe(true);
        // After picking up pile1, pile2 remains lootable.
        guard.observe(mkState(-1, [pile2]), 213);
        expect(guard.canLoot(mkState(-1, [pile2]), pile2, 213)).toBe(true);

        // Safety 1: another player's revealed arrow on the same tile must still block the tile.
        const gReveal = createOwnKillLootGuard({ ironman: true });
        gReveal.observe(mkState(105, []), 100);
        gReveal.observe(mkState(60, [pile1]), 104);
        gReveal.noteRevealed!(884, 2899, 9804, 0, 150);
        gReveal.observe(mkState(40, [pile1, pile2]), 150);
        expect(gReveal.canLoot(mkState(40, [pile1, pile2]), pile1, 151)).toBe(false);

        // Safety 2: a pre-existing foreign arrow pile on the tile must stay blocked even after our shot adds a pile.
        const gForeign = createOwnKillLootGuard({ ironman: true });
        gForeign.observe(mkState(105, [arrow(4)]), 100);
        gForeign.observe(mkState(60, [arrow(4), arrow(3)]), 104);
        expect(gForeign.canLoot(mkState(60, [arrow(4), arrow(3)]), arrow(3), 105)).toBe(false);

        // Safety 3: another player contesting the dragon clears fired-ammo eligibility.
        const gContest = createOwnKillLootGuard({ ironman: true });
        gContest.observe(mkState(105, []), 100);
        gContest.observe(mkState(60, [pile1]), 104);
        gContest.observe(mkState(40, [pile1], [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 1418 }]), 105);
        expect(gContest.canLoot(mkState(40, [pile1], [{ name: 'Rival', combatTargetType: 'npc', combatTargetIndex: 1418 }]), pile1, 106)).toBe(false);
    });

    test('lazy lastGround materialization preserves contested-kill before-counts across quiet ticks and reset()', () => {
        const guard = createOwnKillLootGuard({ ironman: false });
        const prePile = { id: 526, x: 3000, z: 3000, count: 1, reachable: true };
        const newDrop = { id: 995, x: 3000, z: 3000, count: 50, reachable: true };
        const npc = (hp: number) => ({ index: 77, id: 100, name: 'Goblin', x: 3000, z: 3000, tileX: 3000, tileZ: 3000, hp, size: 1 });
        const rival = [{ name: 'Other', combatTargetType: 'npc', combatTargetIndex: 77 }];
        // Quiet non-combat ticks record flat ground snapshot with prePile already present.
        const quiet = { player: { name: 'Hero', worldX: 3001, worldZ: 3000, level: 0, combat: { targetType: 'none', targetIndex: -1 } }, nearbyNpcs: [npc(5)], nearbyPlayers: rival, groundItems: [prePile] };
        guard.observe(quiet, 10);
        guard.observe(quiet, 11);
        // Contested engage + death on tick 12 while newDrop appears alongside prePile.
        const death = { player: { name: 'Hero', worldX: 3001, worldZ: 3000, level: 0, combat: { targetType: 'npc', targetIndex: 77 } }, nearbyNpcs: [npc(0)], nearbyPlayers: rival, groundItems: [prePile, newDrop] };
        guard.observe(death, 12);
        expect(guard.canLoot(death, newDrop, 12)).toBe(true);
        expect(guard.canLoot(death, prePile, 12)).toBe(false);
        guard.reset();
        expect(guard.canLoot(death, newDrop, 12)).toBe(false);
    });
});

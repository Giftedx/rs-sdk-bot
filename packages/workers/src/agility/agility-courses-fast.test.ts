// Unit tests for Rev 289 Agility course optimizations B1-B5:
// B1 ropeswing $start_pos pre-step, B2 Wilderness rocks zeroDone + same-plane pre-click parity,
// B3 alignment & nearest alt locs, B4 OBSTACLE_SETTLE + pit/ledge recovery, B5 Brimhaven ping-pong + entry food batching.
import { describe, expect, test } from 'bun:test';
import type { Session } from '../../../core/src/inprocess';
import { stopStays } from '../../../core/src/stop-hold';
import { ENDED_WAIT_MS } from '../../../core/src/ticks';
import {
    COURSES,
    OBSTACLE_SETTLE,
    agilityOptions,
    barbarianStarted,
    brimhavenPlatformZone,
    bySkeletons,
    logClickMayGo,
    courseStarted,
    gnomeStarted,
    nextWildernessProgress,
    freeStepTarget,
    resolveStepTarget,
    stepApproachTile,
    wildernessStarted,
} from './courses';
import { leaveSkeletons } from './course-exit';
import { buyEntryFood, entryFoodBatch } from './entry';
import { runAgility, weaveWhileRunning, type AgilityWeaveState } from './runner';

describe('B1: exact $start_pos pre-step for Wilderness & Barbarian ropeswings', () => {
    test('stepApproachTile targets exact $start_pos without crossing boundary z', () => {
        const wildySwing = COURSES.wilderness.steps[1]!;
        const barbSwing = COURSES.barbarian.steps[0]!;
        expect(wildySwing.startPos).toEqual({ x: 3005, z: 3953 });
        expect(barbSwing.startPos).toEqual({ x: 2551, z: 3554 });

        expect(stepApproachTile('wilderness', wildySwing, { worldX: 3004, worldZ: 3950, level: 0 })).toEqual({ x: 3005, z: 3953 });
        expect(stepApproachTile('wilderness', wildySwing, { worldX: 3005, worldZ: 3951, level: 0 })).toEqual({ x: 3005, z: 3953 });
        expect(stepApproachTile('wilderness', wildySwing, { worldX: 3005, worldZ: 3953, level: 0 })).toBeNull();

        expect(stepApproachTile('barbarian', barbSwing, { worldX: 2543, worldZ: 3553, level: 0 })).toEqual({ x: 2551, z: 3554 });
        expect(stepApproachTile('barbarian', barbSwing, { worldX: 2552, worldZ: 3558, level: 0 })).toEqual({ x: 2551, z: 3554 });
        expect(stepApproachTile('barbarian', barbSwing, { worldX: 2551, worldZ: 3554, level: 0 })).toBeNull();
    });

    test('Wilderness ropeswing pre-steps onto (3005,3953) then interacts with distance 0 on arrival tick', async () => {
        let tick = 0;
        let xp = 123660;
        let base = 52;
        const player = { worldX: 3004, worldZ: 3950, level: 0, animId: -1 };
        const callbacks = new Set<() => void>();
        const sent: { tick: number; type: string; x?: number; z?: number; locId?: number; at: string }[] = [];
        let walkGoal: { x: number; z: number } | null = null;
        const swingDelays: number[] = [];

        const s = {
            name: 'wildy-swing-b1',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages: [], dialog: { isOpen: false }, opFeedback: { opRejectedCount: 0, mapFlagUnsetCount: 0 } }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; x?: number; z?: number; locId?: number }) => {
                sent.push({ tick, type: a.type, x: a.x, z: a.z, locId: a.locId, at: `${player.worldX},${player.worldZ}` });
                if (a.type === 'walkTo' && a.x !== undefined && a.z !== undefined) {
                    walkGoal = { x: a.x, z: a.z };
                } else if (a.type === 'interactLoc' && a.locId === 2283) {
                    swingDelays.push(Math.max(Math.abs(player.worldX - 3005), Math.abs(player.worldZ - 3953)));
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (swingDelays.length > 0) {
                xp += 500;
                base = 53;
                player.worldX = 3005;
                player.worldZ = 3958;
            } else if (walkGoal) {
                // Move 2 tiles toward walkGoal (running).
                for (let step = 0; step < 2; step++) {
                    if (player.worldX < walkGoal.x) player.worldX++;
                    else if (player.worldX > walkGoal.x) player.worldX--;
                    if (player.worldZ < walkGoal.z) player.worldZ++;
                    else if (player.worldZ > walkGoal.z) player.worldZ--;
                }
                if (player.worldX === walkGoal.x && player.worldZ === walkGoal.z) walkGoal = null;
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const res = await runAgility(s as unknown as Session, agilityOptions('wilderness', '53', {}));
            expect(res.ok).toBe(true);
            const firstWalk = sent.find(e => e.type === 'walkTo');
            const swingClick = sent.find(e => e.type === 'interactLoc' && e.locId === 2283);
            expect(firstWalk).toMatchObject({ type: 'walkTo', x: 3005, z: 3953 });
            expect(swingClick).toMatchObject({ type: 'interactLoc', locId: 2283, at: '3005,3953' });
            expect(swingDelays).toEqual([0]);
            // Arrival at (3005,3953) happens on tick 2 (3 tiles at 2 tiles/tick); click fires immediately on tick 2.
            expect(swingClick!.tick).toBe(2);
            // Must never pre-click stones (2311) while standing on $start_pos before swinging.
            expect(sent.some(e => e.locId === 2311 && e.tick <= swingClick!.tick)).toBe(false);
        } finally {
            clearInterval(timer);
        }
    });

    test('Barbarian ropeswing pre-steps onto (2551,3554) and weaveWhileRunning re-asserts walkTo during approach', async () => {
        const sent: Record<string, unknown>[] = [];
        const s = {
            tick: () => 5,
            sdk: {
                getState: () => ({ player: { worldX: 2543, worldZ: 3553, level: 0, animId: -1 }, dialog: { isOpen: false }, equipment: [] }),
                getInventory: () => [
                    { slot: 0, id: 52, count: 150, name: 'Arrow shaft' },
                    { slot: 1, id: 314, count: 150, name: 'Feather' },
                ],
                getSkill: () => ({ level: 50, baseLevel: 50 }),
            },
            direct: async (a: Record<string, unknown>) => {
                sent.push(a);
                return { success: true };
            },
        };
        const weave: AgilityWeaveState = { alchReadyAt: -Infinity, needsReclick: false, fletches: 0, alchs: 0 };
        const wove = await weaveWhileRunning(s as unknown as Session, COURSES.barbarian.steps[0]!, weave, {
            reassertWalk: { x: 2551, z: 3554 },
        });
        expect(wove).toBe(true);
        expect(weave.fletches).toBe(4);
        expect(sent.at(-1)).toMatchObject({ type: 'walkTo', x: 2551, z: 3554, running: true });
    });

    test('rejected pre-step walkTo immediately falls back to direct interactLoc', async () => {
        let tick = 0;
        let xp = 42000;
        let base = 52;
        const player = { worldX: 3004, worldZ: 3950, level: 0, animId: -1 };
        const callbacks = new Set<() => void>();
        const sent: string[] = [];
        const s = {
            name: 'walk-fallback',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player, inventory: [], gameMessages: [], dialog: { isOpen: false } }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                sent.push(`${a.type}:${a.locId ?? ''}`);
                if (a.type === 'walkTo') return { success: false };
                if (a.locId === 2283) { xp += 500; base = 53; }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...callbacks]) cb(); }, 1);
        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('wilderness', '53', {}));
            expect(r.ok).toBe(true);
            expect(sent.slice(0, 2)).toEqual(['walkTo:', 'interactLoc:2283']);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('B2: Wilderness rocks zeroDone fix & same-plane pre-click parity', () => {
    test('nextWildernessProgress mirrors update_wilderness_varp (0..4 -> 0 on rocks, skips preserve progress)', () => {
        let p = 0;
        p = nextWildernessProgress(p, 'pipe'); expect(p).toBe(1);
        p = nextWildernessProgress(p, 'ropeswing'); expect(p).toBe(2);
        p = nextWildernessProgress(p, 'stones'); expect(p).toBe(3);
        p = nextWildernessProgress(p, 'log'); expect(p).toBe(4);
        p = nextWildernessProgress(p, 'rocks'); expect(p).toBe(0);

        // Rope swing fall leaves progress at 1; pit exit -> log does not advance 1 to 4.
        expect(nextWildernessProgress(1, 'log')).toBe(1);
        expect(nextWildernessProgress(1, 'rocks')).toBe(1);
    });

    test('started predicates cover same-plane obstacles and never pre-click across planes', () => {
        // Wilderness: rocks added; ropeswing strictly north of $start_pos (3005,3953).
        expect(wildernessStarted('rocks', { worldX: 2993, worldZ: 3936, level: 0 })).toBe(true);
        expect(wildernessStarted('rocks', { worldX: 2995, worldZ: 3933, level: 0 })).toBe(true);
        expect(wildernessStarted('rocks', { worldX: 2994, worldZ: 3937, level: 0 })).toBe(false);
        expect(wildernessStarted('ropeswing', { worldX: 3005, worldZ: 3953, level: 0 })).toBe(false);
        expect(wildernessStarted('ropeswing', { worldX: 3005, worldZ: 3958, level: 0 })).toBe(true);

        // Gnome: log, rope, net2, pipe enabled; plane-changing net, branch, treedown always false.
        expect(gnomeStarted('log', { worldX: 2474, worldZ: 3432, level: 0 })).toBe(true);
        expect(gnomeStarted('log', { worldX: 2474, worldZ: 3436, level: 0 })).toBe(false);
        expect(gnomeStarted('rope', { worldX: 2480, worldZ: 3420, level: 2 })).toBe(true);
        expect(gnomeStarted('rope', { worldX: 2477, worldZ: 3420, level: 2 })).toBe(false);
        expect(gnomeStarted('net2', { worldX: 2484, worldZ: 3427, level: 0 })).toBe(true);
        expect(gnomeStarted('net2', { worldX: 2484, worldZ: 3425, level: 0 })).toBe(false);
        expect(gnomeStarted('pipe', { worldX: 2484, worldZ: 3434, level: 0 })).toBe(true);
        expect(gnomeStarted('pipe', { worldX: 2484, worldZ: 3430, level: 0 })).toBe(false);
        expect(gnomeStarted('net', { worldX: 2473, worldZ: 3425, level: 0 })).toBe(false);
        expect(gnomeStarted('branch', { worldX: 2473, worldZ: 3422, level: 1 })).toBe(false);
        expect(gnomeStarted('treedown', { worldX: 2486, worldZ: 3419, level: 2 })).toBe(false);

        // Barbarian: ropeswing, log, ledge, wall1..3 enabled; plane-changing net, ladder always false.
        expect(barbarianStarted('ropeswing', { worldX: 2551, worldZ: 3554, level: 0 })).toBe(false);
        expect(barbarianStarted('ropeswing', { worldX: 2551, worldZ: 3549, level: 0 })).toBe(true);
        expect(barbarianStarted('log', { worldX: 2545, worldZ: 3546, level: 0 })).toBe(true);
        expect(barbarianStarted('log', { worldX: 2551, worldZ: 3546, level: 0 })).toBe(false);
        expect(barbarianStarted('ledge', { worldX: 2534, worldZ: 3547, level: 1 })).toBe(true);
        expect(barbarianStarted('ledge', { worldX: 2532, worldZ: 3546, level: 1 })).toBe(true);
        expect(barbarianStarted('ledge', { worldX: 2536, worldZ: 3547, level: 1 })).toBe(false);
        expect(barbarianStarted('wall1', { worldX: 2536, worldZ: 3553, level: 0 })).toBe(true);
        expect(barbarianStarted('wall1', { worldX: 2535, worldZ: 3553, level: 0 })).toBe(false);
        expect(barbarianStarted('wall2', { worldX: 2539, worldZ: 3553, level: 0 })).toBe(true);
        expect(barbarianStarted('wall3', { worldX: 2543, worldZ: 3553, level: 0 })).toBe(true);
        expect(barbarianStarted('net', { worldX: 2538, worldZ: 3545, level: 0 })).toBe(false);
        expect(barbarianStarted('ladder', { worldX: 2532, worldZ: 3545, level: 1 })).toBe(false);

        expect(courseStarted('gnome', 'log', { worldX: 2474, worldZ: 3432, level: 0 })).toBe(true);
        expect(courseStarted('barbarian', 'ledge', { worldX: 2532, worldZ: 3546, level: 1 })).toBe(true);
        expect(courseStarted('wilderness', 'rocks', { worldX: 2994, worldZ: 3934, level: 0 })).toBe(true);
    });

    test('Wilderness rocks with progress=4 waits for lap bonus XP instead of firing zeroDone during final p_delay(0)', async () => {
        let tick = 0;
        let xp = 123660;
        let base = 52;
        let delayed = false;
        let rocksStage = 0;
        let lapPipeDispatchesWhileDelayed = 0;
        let lapPipeDispatchesReady = 0;
        const player = { worldX: 3004, worldZ: 3937, level: 0, animId: -1 };
        const callbacks = new Set<() => void>();
        let nextAction: { type: string; locId?: number; x?: number; z?: number } | null = null;

        const s = {
            name: 'wildy-rocks-b2',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages: [], dialog: { isOpen: false }, opFeedback: { opRejectedCount: 0, mapFlagUnsetCount: 0 } }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number; x?: number; z?: number }) => {
                if (rocksStage === 2 && (a.locId === 2288 || (a.type === 'walkTo' && a.x === 3004 && a.z === 3937))) {
                    // Stage 2 is z=3933 landing tick while agility_walk's final p_delay(0) is active; pre-clicks are expected,
                    // but a non-speculative step advance must NOT happen yet (rocks must wait for XP).
                    if (delayed) lapPipeDispatchesWhileDelayed++;
                }
                if (rocksStage === 3 && (a.locId === 2288 || (a.type === 'walkTo' && a.x === 3004 && a.z === 3937))) {
                    if (!delayed) lapPipeDispatchesReady++;
                }
                nextAction = a;
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (rocksStage === 1) {
                // Landing tick on z=3933: agility_walk final p_delay(0) is still active, no XP yet!
                player.worldX = 2994;
                player.worldZ = 3933;
                delayed = true;
                rocksStage = 2;
            } else if (rocksStage === 2) {
                // Final p_delay(0) finishes: lap bonus XP lands and delay clears.
                delayed = false;
                xp += 12472;
                rocksStage = 3;
            } else if (nextAction) {
                const a = nextAction;
                nextAction = null;
                if (a.type === 'walkTo' && a.x !== undefined && a.z !== undefined) {
                    player.worldX = a.x;
                    player.worldZ = a.z;
                } else if (a.type === 'interactLoc') {
                    if (a.locId === 2288 && rocksStage === 0) {
                        xp += 312;
                        player.worldX = 3004;
                        player.worldZ = 3950;
                    } else if (a.locId === 2283) {
                        xp += 500;
                        player.worldX = 3005;
                        player.worldZ = 3958;
                    } else if (a.locId === 2311) {
                        xp += 500;
                        player.worldX = 2996;
                        player.worldZ = 3960;
                    } else if (a.locId === 2297) {
                        xp += 500;
                        player.worldX = 2994;
                        player.worldZ = 3945;
                    } else if (a.locId === 2328) {
                        player.worldX = 2994;
                        player.worldZ = 3936;
                        delayed = true;
                        rocksStage = 1;
                    } else if (a.locId === 2288 && rocksStage === 3) {
                        xp += 312;
                        base = 53;
                    }
                }
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const res = await runAgility(s as unknown as Session, agilityOptions('wilderness', '53', {}));
            expect(res.ok).toBe(true);
            expect(res.laps).toBe(1);
            // Total XP includes all 4 obstacles + 12472 lap bonus + next pipe (312): proves rocks did not advance early before lap XP!
            expect(res.xpGained).toBe(312 + 500 + 500 + 500 + 12472 + 312);
            expect(lapPipeDispatchesReady).toBeGreaterThanOrEqual(1);
            // Pre-click on rocks z=3933 fires while delayed (harmlessly dropped), and real advance fires on tick after XP.
            expect(lapPipeDispatchesWhileDelayed).toBeLessThanOrEqual(1);
        } finally {
            clearInterval(timer);
        }
    });

    test('Gnome pre-clicks on same-plane log and never pre-clicks across plane-changing net', async () => {
        let tick = 0;
        let xp = 0;
        let base = 1;
        const player = { worldX: 2474, worldZ: 3437, level: 0, animId: -1 };
        const callbacks = new Set<() => void>();
        const sent: { tick: number; locId?: number; level: number; z: number }[] = [];
        let stage = 0;

        const s = {
            name: 'gnome-preclick-b2',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages: [], dialog: { isOpen: false } }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 10, baseLevel: 10 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                sent.push({ tick, locId: a.locId, level: player.level, z: player.worldZ });
                if (a.locId === 2295 && stage === 0) stage = 1;
                if (a.locId === 2285 && stage === 3) stage = 4;
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (stage === 1) {
                // Mid-log on same plane 0: gnomeStarted('log') should pre-click net (2285).
                player.worldZ = 3432;
                stage = 2;
            } else if (stage === 2) {
                player.worldZ = 3429;
                xp += 187;
                stage = 3;
            } else if (stage === 4) {
                // Climbing net (plane 0 -> 1): must NOT pre-click branch (2313) while still on plane 0.
                player.worldX = 2473;
                player.worldZ = 3426;
                stage = 5;
            } else if (stage === 5) {
                player.level = 1;
                player.worldZ = 3424;
                xp += 187;
                base = 2;
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const res = await runAgility(s as unknown as Session, agilityOptions('gnome', '2', {}));
            expect(res.ok).toBe(true);
            // Pre-clicked net (2285) during log (z=3432, level=0).
            expect(sent.some(e => e.locId === 2285 && e.z === 3432 && e.level === 0)).toBe(true);
            // Never pre-clicked branch (2313) from plane 0.
            expect(sent.some(e => e.locId === 2313 && e.level === 0)).toBe(false);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('endOnGround (AGI_END_GROUND=1)', () => {
    const at = (worldX: number, level: number, base: number) => {
        let tick = 0, xp = 0, clicked = 0;
        const player = { worldX, worldZ: 3420, level, animId: -1 };
        const callbacks = new Set<() => void>(), sent: number[] = [];
        const s = {
            name: 'gnome-end-ground', tick: () => tick, ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages: [], dialog: { isOpen: false } }),
                getInventory: () => [], getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 10, baseLevel: 10 }),
            },
            direct: async (a: { locId?: number }) => { if (a.locId) sent.push(clicked = a.locId); return { success: true }; },
            onTick: (cb: () => void) => { callbacks.add(cb); return () => { callbacks.delete(cb); }; },
        };
        const timer = setInterval(() => {
            tick++;
            if (clicked === 2312 && player.worldX < 2483) { player.worldX = 2483; xp += 188; base = 25; }
            else if (clicked === 2314 && player.level === 2) { player.worldX = 2487; player.level = 0; }
            clicked = 0;
            for (const cb of [...callbacks]) cb();
        }, 1);
        return { s: s as unknown as Session, sent, player, stop: () => clearInterval(timer) };
    };
    const ground = agilityOptions('gnome', '25', { AGI_END_GROUND: '1' });

    test('a lap that reaches the level on the rope goes on down the tree', async () => {
        const f = at(2477, 2, 24);
        try {
            expect((await runAgility(f.s, ground)).level).toBe(25);
            expect(f.player.level).toBe(0);
            expect([...new Set(f.sent)].slice(0, 2)).toEqual([2312, 2314]);
        } finally { f.stop(); }
        const plain = at(2477, 2, 24);
        try {
            await runAgility(plain.s, agilityOptions('gnome', '25', {}));
            expect(plain.player.level).toBe(2);
        } finally { plain.stop(); }
    });

    test('a start on the platform at the level only climbs down, and a start on the ground has nothing to do', async () => {
        const f = at(2484, 2, 25);
        try {
            expect(await runAgility(f.s, ground)).toMatchObject({ ok: true, xpGained: 0, laps: 0 });
            expect(f.player.level).toBe(0);
            const clicks = f.sent.length;
            expect(await runAgility(f.s, ground)).toMatchObject({ ok: true, xpGained: 0 });
            expect(f.sent.length).toBe(clicks);
            await expect(runAgility(f.s, agilityOptions('gnome', '25', {}))).rejects.toThrow('already at target');
        } finally { f.stop(); }
    });
});

describe('B3: optimal alignment & nearest alt locs', () => {
    test('Gnome net2 targets (2483,3426) dead-south of pipe 154, and Wilderness rocks has alt locs', () => {
        const net2 = COURSES.gnome.steps.find(s => s.name === 'net2')!;
        expect(net2).toMatchObject({ id: 2286, x: 2483, z: 3426 });

        const rocks = COURSES.wilderness.steps.find(s => s.name === 'rocks')!;
        expect(rocks.alt).toEqual([
            { id: 2328, x: 2993, z: 3936 },
            { id: 2328, x: 2995, z: 3936 },
        ]);

        // Equal-distance tie from log landing (2994,3945) preserves primary (2994,3936) (4 run ticks, not 5).
        expect(resolveStepTarget(rocks, { worldX: 2994, worldZ: 3945, level: 0 })).toEqual({ id: 2328, x: 2994, z: 3936 });
        // Orthogonal adjacency to west rock picks (2993,3936) directly.
        expect(resolveStepTarget(rocks, { worldX: 2993, worldZ: 3937, level: 0 })).toEqual({ id: 2328, x: 2993, z: 3936 });
        // East displacement picks (2995,3936).
        expect(resolveStepTarget(rocks, { worldX: 2997, worldZ: 3939, level: 0 })).toEqual({ id: 2328, x: 2995, z: 3936 });
    });

    test('Wilderness pipe & Barbarian wall1 align via approach tile and release inside 1-run-tick zone', () => {
        const pipe = COURSES.wilderness.steps[0]!;
        expect(stepApproachTile('wilderness', pipe, { worldX: 2994, worldZ: 3933, level: 0 })).toEqual({ x: 3004, z: 3937 });
        expect(stepApproachTile('wilderness', pipe, { worldX: 3003, worldZ: 3938, level: 0 })).toEqual({ x: 3004, z: 3937 });
        expect(stepApproachTile('wilderness', pipe, { worldX: 3002, worldZ: 3935, level: 0 })).toBeNull();
        expect(stepApproachTile('wilderness', pipe, { worldX: 3003, worldZ: 3936, level: 0 })).toBeNull();
        expect(stepApproachTile('wilderness', pipe, { worldX: 3004, worldZ: 3937, level: 0 })).toBeNull();

        const wall1 = COURSES.barbarian.steps[5]!;
        expect(stepApproachTile('barbarian', wall1, { worldX: 2532, worldZ: 3546, level: 0 })).toEqual({ x: 2535, z: 3553 });
        expect(stepApproachTile('barbarian', wall1, { worldX: 2535, worldZ: 3552, level: 0 })).toEqual({ x: 2535, z: 3553 });
        expect(stepApproachTile('barbarian', wall1, { worldX: 2534, worldZ: 3552, level: 0 })).toBeNull();
        expect(stepApproachTile('barbarian', wall1, { worldX: 2535, worldZ: 3553, level: 0 })).toBeNull();
    });
});

describe('B4: OBSTACLE_SETTLE.quietTicks = 1, instant pit fail & Barbarian ledge fall recovery', () => {
    test('OBSTACLE_SETTLE.quietTicks is 1 and ropeswing instant pit fail settles in 0 ticks before eating + climbing', async () => {
        expect(OBSTACLE_SETTLE.quietTicks).toBe(1);

        let tick = 0;
        let xp = 123660;
        let base = 52;
        let hp = 36;
        const player = { worldX: 3005, worldZ: 3953, level: 0, animId: -1 };
        const inventory = [{ id: 379, name: 'Lobster', count: 1, slot: 0 }];
        const gameMessages: { observationId: number; tick: number; text: string }[] = [];
        const callbacks = new Set<() => void>();
        const sent: { tick: number; type: string; locId?: number }[] = [];
        let pendingAction: { type: string; locId?: number } | null = null;
        let fallTick = -1;
        let pitExitTick = -1;

        const s = {
            name: 'pit-instant-b4',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({
                    player: { ...player },
                    inventory,
                    gameMessages,
                    dialog: { isOpen: false },
                    opFeedback: { opRejectedCount: 0, mapFlagUnsetCount: 0 },
                }),
                getInventory: () => inventory,
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: hp, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                sent.push({ tick, type: a.type, locId: a.locId });
                pendingAction = a;
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (pendingAction) {
                const a = pendingAction;
                pendingAction = null;
                if (a.locId === 2283) {
                    // agility_instant_fail: 0 p_delay, telejumps into pit with low HP.
                    player.worldX = 3004;
                    player.worldZ = 10357;
                    hp = 28;
                    fallTick = tick;
                    gameMessages.push({ observationId: 1, tick, text: 'You slip and fall to the pit below.' });
                } else if (a.type === 'useInventoryItem') {
                    inventory.splice(0, 1);
                    hp = 40;
                } else if (a.locId === 1755) {
                    // ladders.rs2:154-161 ends in p_telejump with 0 trailing delay.
                    player.worldX = 3005;
                    player.worldZ = 3962;
                    pitExitTick = tick;
                } else if (a.locId === 2297) {
                    xp += 500;
                    base = 53;
                }
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('wilderness', '53', {}));
            expect(r.falls).toBe(1);
            expect(r.pitExits).toBe(1);
            expect(r.eats).toBe(1);
            // Eat dispatches on the exact pit landing tick (0 quiet ticks after agility_instant_fail).
            const eat = sent.find(e => e.type === 'useInventoryItem')!;
            expect(eat.tick).toBe(fallTick);
            // Pit exit clicks log (2297) on the exact ladder exit tick, never stones (2311).
            const logClick = sent.find(e => e.locId === 2297)!;
            expect(logClick.tick).toBe(pitExitTick);
            expect(sent.some(e => e.locId === 2311)).toBe(false);
        } finally {
            clearInterval(timer);
        }
    });

    test('Barbarian ledge fall routes east of net 2284 (2539,3546) before climbing and never clicks net from x <= 2538', async () => {
        const net = COURSES.barbarian.steps[2]!;
        expect(stepApproachTile('barbarian', net, { worldX: 2534, worldZ: 3545, level: 0 })).toEqual({ x: 2539, z: 3546, required: true });
        expect(stepApproachTile('barbarian', net, { worldX: 2537, worldZ: 3545, level: 0 })).toEqual({ x: 2539, z: 3546, required: true });
        expect(stepApproachTile('barbarian', net, { worldX: 2539, worldZ: 3547, level: 0 })).toBeNull();
        expect(stepApproachTile('barbarian', net, { worldX: 2541, worldZ: 3546, level: 0 })).toBeNull();

        let tick = 0;
        let xp = 22406;
        let base = 35;
        const player = { worldX: 2536, worldZ: 3547, level: 1, animId: -1 };
        const gameMessages: { observationId: number; tick: number; text: string }[] = [];
        const callbacks = new Set<() => void>();
        const sent: { tick: number; type: string; locId?: number; x?: number; z?: number; atX: number }[] = [];
        let fell = false;
        let fallTick = -1;
        let delayedUntil = -1;
        let walkStep = -1;
        // Exact corridor from (2534,3545) around the north side of net 2284 to (2539,3546).
        const corridor: [number, number][] = [
            [2536, 3545],
            [2537, 3547],
            [2539, 3547],
            [2539, 3546],
        ];

        const s = {
            name: 'barb-ledge-b4',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages, dialog: { isOpen: false } }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number; x?: number; z?: number }) => {
                sent.push({ tick, type: a.type, locId: a.locId, x: a.x, z: a.z, atX: player.worldX });
                if (tick < delayedUntil) return { success: true };
                if (a.locId === 2302 && !fell) {
                    fell = true;
                } else if (a.type === 'walkTo' && a.x === 2539 && a.z === 3546) {
                    if (walkStep < 0) walkStep = 0;
                } else if (a.locId === 2284) {
                    // barbarian_course.rs2:69 silently returns when coordx(coord) <= 2538.
                    if (player.worldX <= 2538) return { success: true };
                    xp += 187;
                    base = 36;
                    player.level = 1;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (fell && fallTick < 0) {
                // barbarian_course.rs2:92-94: telejump to (2534,3545,0) + trailing p_delay(0) (1 tick).
                player.level = 0;
                player.worldX = 2534;
                player.worldZ = 3545;
                fallTick = tick;
                delayedUntil = tick + 1;
                gameMessages.push({ observationId: 1, tick, text: 'You slip and fall onto the spikes below.' });
            } else if (walkStep >= 0 && walkStep < corridor.length) {
                const [nx, nz] = corridor[walkStep++]!;
                player.worldX = nx;
                player.worldZ = nz;
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const opts = { ...agilityOptions('barbarian', '36', {}), barcrawl: 2 };
            const r = await runAgility(s as unknown as Session, opts);
            expect(r.falls).toBe(1);
            // Switches immediately on fallTick to walk around to east side (2539,3546) without still >= 1 stall.
            const eastWalks = sent.filter(e => e.type === 'walkTo' && e.x === 2539 && e.z === 3546);
            expect(eastWalks[0]!.tick).toBe(fallTick);
            // Never dispatches net (2284) while west of the net (x <= 2538).
            const netClicks = sent.filter(e => e.locId === 2284);
            expect(netClicks).toHaveLength(1);
            expect(netClicks[0]!.atX).toBeGreaterThan(2538);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('B5: Brimhaven Arena ping-pong fix & Wydin entry food batching', () => {
    test('brimhavenPlatformZone maps grid coordinates cleanly', () => {
        expect(brimhavenPlatformZone({ worldX: 2805, worldZ: 9590, level: 3 })).toBe('4,4');
        expect(brimhavenPlatformZone({ worldX: 2794, worldZ: 9590, level: 3 })).toBe('3,4');
        expect(brimhavenPlatformZone({ worldX: 2805, worldZ: 9579, level: 3 })).toBe('4,3');
    });

    test('runBrimhavenArena holds active obstacle while running >2 tiles instead of ping-ponging', async () => {
        let tick = 0;
        let xp = 22406;
        let base = 40;
        const player = { worldX: 2805, worldZ: 9590, level: 3, animId: -1 };
        const callbacks = new Set<() => void>();
        const clicked: { tick: number; locId?: number; x?: number; z?: number }[] = [];
        let runTarget: { id: number; x: number; z: number } | null = null;
        let runTicks = 0;

        // Two obstacles >2 tiles away on platform (2805, 9590): obstacle A is closer to hint pillar (2794, 9590).
        const obsA = { id: 3565, name: 'Low wall', x: 2800, z: 9590, distance: 5 };
        const obsB = { id: 3570, name: 'Plank', x: 2805, z: 9585, distance: 5 };

        const s = {
            name: 'brimhaven-b5',
            tick: () => tick,
            ended: new Promise(() => {}),
            client: { hintType: 2, hintTileX: 2794, hintTileZ: 9590 },
            sdk: {
                getState: () => ({
                    player: { ...player },
                    inventory: [],
                    gameMessages: [],
                    dialog: { isOpen: false },
                    nearbyLocs: [
                        { ...obsA, distance: Math.max(Math.abs(obsA.x - player.worldX), Math.abs(obsA.z - player.worldZ)) },
                        { ...obsB, distance: Math.max(Math.abs(obsB.x - player.worldX), Math.abs(obsB.z - player.worldZ)) },
                    ],
                }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number; x?: number; z?: number }) => {
                clicked.push({ tick, locId: a.locId, x: a.x, z: a.z });
                if (a.type === 'interactLoc' && a.locId && a.x !== undefined && a.z !== undefined) {
                    runTarget = { id: a.locId, x: a.x, z: a.z };
                    runTicks = 0;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (runTarget) {
                runTicks++;
                // Takes 3 running ticks to reach obstacle A (5 tiles away) and complete it.
                if (runTarget.id === obsA.id) {
                    if (runTicks === 1) player.worldX = 2803;
                    else if (runTicks === 2) player.worldX = 2801;
                    else if (runTicks >= 3) {
                        player.worldX = 2794;
                        xp += 200;
                        base = 41;
                        runTarget = null;
                    }
                }
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('brimhaven', '41', {}));
            expect(r.ok).toBe(true);
            // Clicked obstacle A once and never ping-ponged to obstacle B while running toward A.
            expect(clicked.filter(c => c.locId === obsA.id)).toHaveLength(1);
            expect(clicked.filter(c => c.locId === obsB.id)).toHaveLength(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('entryFoodBatch picks Buy-5 when stock/need allows and Buy-1 packets when reserve-capped', () => {
        // Wydin default: 3 stock, plenty of coins -> 1 Buy-5 packet buys all 3.
        expect(entryFoodBatch(6, 3, 2, 440, 60)).toEqual({ want: 3, directAmount: 5, directPackets: 1 });
        // Stock >= 5 and need >= 5 -> 1 Buy-5 packet.
        expect(entryFoodBatch(6, 10, 2, 440, 60)).toEqual({ want: 5, directAmount: 5, directPackets: 1 });
        // Coins=64, reserve=60, price=2 -> affordable=2 < stock 3 -> 2 Buy-1 packets so reserve is never breached.
        expect(entryFoodBatch(6, 3, 2, 64, 60)).toEqual({ want: 2, directAmount: 1, directPackets: 2 });
        // Insufficient spare coins -> 0.
        expect(entryFoodBatch(6, 3, 2, 61, 60)).toEqual({ want: 0, directAmount: 0, directPackets: 0 });
    });

    test('buyEntryFood dispatches single Buy-5 direct packets per food line when s.direct is available', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        const player = { worldX: 3015, worldZ: 3206, level: 0 };
        const inventory: { id: number; name: string; count: number; slot: number }[] = [{ id: 995, name: 'Coins', count: 440, slot: 0 }];
        const wydin = { id: 557, index: 7, name: 'Wydin', x: 3014, z: 3204, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] };
        const shop = {
            isOpen: false,
            title: "Wydin's Food Store",
            shopItems: [
                { slot: 4, id: 1963, name: 'Banana', count: 3, buyPrice: 2 },
                { slot: 8, id: 1985, name: 'Cheese', count: 3, buyPrice: 4 },
            ],
        };
        const directCalls: { type: string; slot: number; amount: number; reason?: string }[] = [];
        const s = {
            name: 'shop-direct-b5',
            tick: () => tick,
            sdk: {
                getState: () => ({ tick, player, inventory, nearbyNpcs: [wydin], shop }),
                getInventory: () => inventory,
            },
            bot: {
                openShop: async () => { shop.isOpen = true; return { success: true, message: 'Opened' }; },
                closeShop: async () => { shop.isOpen = false; return { success: true }; },
                buyFromShop: async () => { throw Error('should use direct batched shopBuy'); },
            },
            direct: async (a: { type: string; slot: number; amount: number; reason?: string }) => {
                directCalls.push(a);
                const line = shop.shopItems.find(x => x.slot === a.slot)!;
                const qty = Math.min(line.count, a.amount);
                inventory[0]!.count -= line.buyPrice * qty;
                const held = inventory.find(i => i.id === line.id);
                if (held) held.count += qty;
                else inventory.push({ id: line.id, name: line.name, count: qty, slot: inventory.length });
                line.count -= qty;
                return { success: true };
            },
            onTick: (cb: () => void) => { callbacks.add(cb); return () => { callbacks.delete(cb); }; },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...callbacks]) cb(); }, 1);
        const coins = () => inventory.filter(i => i.id === 995).reduce((n, i) => n + i.count, 0);
        const owned = () => inventory.filter(i => /^(banana|cheese)$/i.test(i.name)).reduce((n, i) => n + i.count, 0);
        try {
            const res = await buyEntryFood(s as unknown as Session, {
                approach: async () => {},
                left: () => {},
                live: () => {},
                coins,
                owned,
                deadline: 1000,
            });
            expect(res).toEqual({ bought: 6, spent: 18 });
            // 2 Buy-5 packets total (Banana + Cheese) instead of 6 sequential Buy-1 round-trips.
            expect(directCalls).toEqual([
                { type: 'shopBuy', slot: 4, amount: 5, reason: 'SDK' },
                { type: 'shopBuy', slot: 8, amount: 5, reason: 'SDK' },
            ]);
            expect(coins()).toBe(422);
        } finally {
            clearInterval(timer);
        }
    });

    test('runBrimhavenArena switches from stalled obstacle A to obstacle B once still >= 1 and anim === -1', async () => {
        let tick = 0;
        let xp = 22406;
        let base = 40;
        const player = { worldX: 2805, worldZ: 9590, level: 3, animId: -1 };
        const callbacks = new Set<() => void>();
        const clicked: number[] = [];
        const obsA = { id: 3565, name: 'Low wall', x: 2800, z: 9590, distance: 5 };
        const obsB = { id: 3570, name: 'Plank', x: 2805, z: 9585, distance: 5 };

        const s = {
            name: 'brimhaven-stall-b5',
            tick: () => tick,
            ended: new Promise(() => {}),
            client: { hintType: 2, hintTileX: 2794, hintTileZ: 9590 },
            sdk: {
                getState: () => ({
                    player: { ...player },
                    inventory: [],
                    gameMessages: [],
                    dialog: { isOpen: false },
                    nearbyLocs: [obsA, obsB],
                }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                if (a.locId) clicked.push(a.locId);
                // Obstacle A never moves the player (simulates blocked/unreachable); obstacle B succeeds.
                if (a.locId === obsB.id) {
                    player.worldZ = 9579;
                    xp += 200;
                    base = 41;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...callbacks]) cb(); }, 1);
        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('brimhaven', '41', {}));
            expect(r.ok).toBe(true);
            expect(clicked.slice(0, 2)).toEqual([obsA.id, obsB.id]);
        } finally {
            clearInterval(timer);
        }
    });

    test('non-XP obstacle failure settles after OBSTACLE_SETTLE.quietTicks (1 quiet tick, not 6)', async () => {
        let tick = 0;
        let xp = 112166;
        let level = 52;
        let hp = 36;
        let anim = -1;
        let delayed = false;
        let dropped = 0;
        let step = 0;
        const player = { worldX: 3005, worldZ: 3962, level: 0 };
        const inventory = [{ id: 379, name: 'Lobster', count: 1, slot: 1 }];
        const gameMessages: { observationId: number; tick: number; text: string }[] = [];
        const callbacks = new Set<() => void>();
        const sent: { tick: number; type: string; locId?: number }[] = [];

        const s = {
            name: 'non-xp-settle-b4',
            tick: () => tick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({
                    player: { ...player, animId: anim },
                    inventory,
                    gameMessages,
                    dialog: { isOpen: false },
                    opFeedback: { opRejectedCount: 0, mapFlagUnsetCount: 0 },
                }),
                getInventory: () => inventory,
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level, baseLevel: level } : { level: hp, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                sent.push({ tick, type: a.type, locId: a.locId });
                if (a.type === 'useInventoryItem') {
                    if (delayed) dropped++;
                    else {
                        inventory.splice(0, 1);
                        hp = 48;
                    }
                } else if (a.locId === 2311 && step === 0) {
                    step = 1;
                    delayed = true;
                } else if (a.locId === 2311 && step === 4) {
                    xp += 500;
                    level = 53;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (step === 1) {
                // Fail stones into lava (no XP): anim active on tick 1, settles by tick 2.
                anim = 741;
                hp = 30;
                player.worldX = 3002;
                player.worldZ = 3963;
                gameMessages.push({ observationId: 1, tick, text: '...You lose your footing and fall into the lava.' });
                step = 2;
            } else if (step === 2) {
                anim = -1;
                delayed = false;
                step = 3;
            } else if (step === 3) {
                step = 4;
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('wilderness', '53', {}));
            expect(r.ok).toBe(true);
            expect(r.falls).toBe(1);
            expect(r.eats).toBe(1);
            expect(dropped).toBe(0);
            // Tick 1: anim=741, Tick 2: anim=-1 (quiet=0), Tick 3: anim=-1 (quiet=1 -> settled & eat dispatched!).
            const eat = sent.find(e => e.type === 'useInventoryItem')!;
            expect(eat.tick).toBe(3);
        } finally {
            clearInterval(timer);
        }
    });

    test('runBrimhavenArena never clicks obstacles or pillars while player.delayed is true', async () => {
        let tick = 0;
        let xp = 22406;
        let base = 40;
        const player = { worldX: 2805, worldZ: 9590, level: 3, animId: -1, delayed: true };
        const callbacks = new Set<() => void>();
        const clicked: Array<{ tick: number; delayed: boolean; locId?: number }> = [];
        const obsA = { id: 3565, name: 'Low wall', x: 2800, z: 9590, distance: 5 };

        const s = {
            name: 'brimhaven-delayed',
            tick: () => tick,
            ended: new Promise(() => {}),
            client: { hintType: 2, hintTileX: 2794, hintTileZ: 9590 },
            sdk: {
                getState: () => ({
                    player: { ...player },
                    inventory: [],
                    gameMessages: [],
                    dialog: { isOpen: false },
                    nearbyLocs: [{ ...obsA, distance: Math.max(Math.abs(obsA.x - player.worldX), Math.abs(obsA.z - player.worldZ)) }],
                }),
                getInventory: () => [],
                getSkillXp: () => xp,
                getSkill: (name: string) => (name === 'Agility' ? { level: base, baseLevel: base } : { level: 70, baseLevel: 70 }),
            },
            direct: async (a: { type: string; locId?: number }) => {
                clicked.push({ tick, delayed: player.delayed, locId: a.locId });
                if (a.type === 'interactLoc' && a.locId === obsA.id) {
                    player.delayed = true;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => {
                callbacks.add(cb);
                return () => { callbacks.delete(cb); };
            },
        };

        const timer = setInterval(() => {
            tick++;
            if (tick === 3) player.delayed = false;
            if (tick === 5) {
                player.worldX = 2794;
                xp += 200;
                base = 41;
                player.delayed = false;
            }
            for (const cb of [...callbacks]) cb();
        }, 1);

        try {
            const r = await runAgility(s as unknown as Session, agilityOptions('brimhaven', '41', {}));
            expect(r.ok).toBe(true);
            expect(clicked.length).toBeGreaterThan(0);
            expect(clicked.every(c => !c.delayed)).toBe(true);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('B6: the Gnome pipes hold one player at a time', () => {
    const pipe = COURSES.gnome.steps.find(s => s.name === 'pipe')!;
    const landing = { worldX: 2484, worldZ: 3427, level: 0 }, mouth = { worldX: 2484, worldZ: 3430, level: 0 };

    test('freeStepTarget takes the pipe that is free first, and counts the way to the other one', () => {
        expect(freeStepTarget(pipe, landing, 100, new Map())).toMatchObject({ id: 154, x: 2484 });
        // Pipe 1 is taken until tick 113 and pipe 2 is empty.
        expect(freeStepTarget(pipe, mouth, 100, new Map([[2484, 100]]))).toMatchObject({ id: 4058, x: 2487 });
        // Pipe 1 opens next tick: the way to pipe 2 takes 2 ticks.
        expect(freeStepTarget(pipe, mouth, 112, new Map([[2484, 100]]))).toMatchObject({ id: 154, x: 2484 });
        // Both are taken: the older player leaves first.
        expect(freeStepTarget(pipe, mouth, 103, new Map([[2484, 102], [2487, 96]]))).toMatchObject({ id: 4058, x: 2487 });
        expect(freeStepTarget(pipe, mouth, 103, new Map([[2484, 96], [2487, 102]]))).toMatchObject({ id: 154, x: 2484 });
        // An obstacle with no lock keeps the nearest target.
        const net = COURSES.gnome.steps.find(s => s.name === 'net2')!;
        expect(freeStepTarget(net, landing, 100, new Map([[2483, 100]]))).toMatchObject({ id: 2286, x: 2483 });
    });

    /** Starts south of the pipes. Pipe 1 refuses each click until tick `until`, and pipe 2 until tick `until2`. */
    const course = (until: number, until2 = 0, other?: { worldX: number; worldZ: number; name: string }) => {
        let tick = 0, xp = 0, base = 1, target: number | undefined;
        const player = { worldX: 2484, worldZ: 3429, level: 0, animId: -1 }, gameMessages: { observationId: number; tick: number; text: string }[] = [];
        const callbacks = new Set<() => void>(), sent: { tick: number; locId?: number }[] = [];
        const s = {
            name: 'gnome-pipe-b6', tick: () => tick, ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { ...player }, inventory: [], gameMessages: [...gameMessages], nearbyPlayers: other ? [other] : [], dialog: { isOpen: false } }),
                getInventory: () => [], getSkillXp: () => xp,
                getSkill: (name: string) => name === 'Agility' ? { level: base, baseLevel: base } : { level: 10, baseLevel: 10 },
            },
            direct: async (a: { type: string; locId?: number }) => {
                if (a.type === 'interactLoc') { sent.push({ tick, locId: a.locId }); target = a.locId; }
                return { success: true };
            },
            onTick: (cb: () => void) => { callbacks.add(cb); return () => { callbacks.delete(cb); }; },
        };
        const timer = setInterval(() => {
            tick++;
            const x = target === 154 ? 2484 : target === 4058 ? 2487 : undefined;
            if (x !== undefined && player.worldZ < 3431) {
                if (player.worldX !== x || player.worldZ !== 3430) {
                    player.worldX += Math.sign(x - player.worldX) * Math.min(2, Math.abs(x - player.worldX));
                    player.worldZ = 3430;
                } else if (tick < (x === 2484 ? until : until2)) {
                    gameMessages.push({ observationId: tick, tick, text: 'The pipe is being used' });
                    target = undefined;
                } else { player.worldZ = 3437; xp += 1000; base = 2; }
            }
            for (const cb of [...callbacks]) cb();
        }, 1);
        return { s: s as unknown as Session, sent, stop: () => clearInterval(timer) };
    };

    test('a refusal with no player in view keeps the player at its pipe', async () => {
        const f = course(40);
        try {
            expect((await runAgility(f.s, agilityOptions('gnome', '2', {}))).ok).toBe(true);
            expect(f.sent.every(c => c.locId === 154)).toBe(true);
            expect(f.sent.at(-1)!.tick).toBeLessThan(44);
        } finally { f.stop(); }
    });

    test('a player seen in pipe 1 sends the first click to pipe 2', async () => {
        const f = course(400, 0, { worldX: 2484, worldZ: 3433, name: 'other' });
        try {
            await runAgility(f.s, agilityOptions('gnome', '2', {}));
            expect(f.sent.every(c => c.locId === 4058)).toBe(true);
        } finally { f.stop(); }
    });
});

describe('the ground of the skeletons on the Wilderness course', () => {
    const course = (x: number, z: number, o: { onInput?: (a: any, move: (x: number, z: number) => void) => void; carried?: [number, number][] } = {}) => {
        let tick = 0, at = { worldX: x, worldZ: z, level: 0 };
        const inputs: any[] = [], listeners = new Set<() => void>(), carried = [...(o.carried ?? [])];
        const input = (a: any) => { inputs.push(a); o.onInput?.(a, (nx, nz) => { at = { worldX: nx, worldZ: nz, level: 0 }; }); return { success: true }; };
        // The lite client sends no packet for a walkTo to the own tile (bank-trip.ts ownTileWalk writes it).
        let out: number[] = [];
        const s = {
            tick: () => tick, ended: new Promise(() => {}),
            client: { writeOpcode: () => { out = []; }, out: { p1: () => {}, p2: (v: number) => { out.push(v); } }, flush: () => { input({ type: 'raw walk', x: out[0], z: out[1] }); } },
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            sdk: { getState: () => ({ tick, player: at }) },
            direct: async (a: any) => input(a),
        };
        const timer = setInterval(() => {
            tick++;
            const next = carried.shift();
            if (next) at = { worldX: next[0], worldZ: next[1], level: 0 };
            for (const cb of [...listeners]) cb();
        }, 1);
        return { s: s as any, inputs, at: () => [at.worldX, at.worldZ], drop: () => { carried.length = 0; }, end: () => clearInterval(timer) };
    };

    test('covers the log, which leads there, and not the tiles before it', () => {
        const by = (worldX: number, worldZ: number) => bySkeletons({ worldX, worldZ, level: 0 });
        expect([by(2995, 3945), by(2998, 3945), by(3001, 3945), by(2994, 3937)]).toEqual([true, true, true, true]);
        expect([by(3002, 3945), by(2996, 3960), by(2994, 3933), by(3004, 3945)]).toEqual([false, false, false, false]);
    });

    test('a click on the log that is still pending is dropped where the laps end', async () => {
        const c = course(3002, 3945);
        try { expect(await leaveSkeletons(c.s)).toBe(true); } finally { c.end(); }
        expect(c.inputs).toEqual([{ type: 'raw walk', x: 3002, z: 3945 }]);
        // The logout step waits there. Its walk away from monsters led over the ridge to the wolves.
        expect(stopStays(c.s.sdk)).toBe(true);
    });

    test('a walk to the log ends at a raw walk packet, and not at walkTo to the own tile', async () => {
        const carried: [number, number][] = [[2995, 3957], [2995, 3955], [2997, 3953], [2999, 3951], [3001, 3949], [3001, 3947], [3001, 3945], [2997, 3945], [2994, 3945]];
        const c = course(2995, 3959, {
            carried,
            onInput: a => { if (a.type === 'raw walk') c.drop(); },
        });
        try { expect(await leaveSkeletons(c.s)).toBe(true); await Bun.sleep(20); } finally { c.end(); }
        expect(c.at()).toEqual([2995, 3959]);
    });

    test('the log is clicked so that the account gets there soon after a roster', () => {
        const stones = { worldX: 2996, worldZ: 3960, level: 0 }, pit = { worldX: 3005, worldZ: 3962, level: 0 };
        const ages = (p: typeof stones) => Array.from({ length: 10 }, (_, age) => age).filter(age => logClickMayGo(age, p));
        // 8 ticks from the stones and 17 from the pit ladder.
        expect(ages(stones)).toEqual([3, 4, 5]);
        expect(ages(pit)).toEqual([4, 5, 6]);
        // No feed, or one that went silent, holds nothing.
        expect([logClickMayGo(undefined, stones), logClickMayGo(13, stones)]).toEqual([true, true]);
    });

    test('an account that the log carries over leaves by the rocks', async () => {
        const c = course(3002, 3945, {
            carried: [[3000, 3945], [2997, 3945], [2994, 3945]],
            onInput: (a, move) => { if (a.type === 'interactLoc' && c.at()[0]! <= 2994) move(2994, 3933); },
        });
        try { expect(await leaveSkeletons(c.s)).toBe(true); } finally { c.end(); }
        expect(c.at()).toEqual([2994, 3933]);
        expect(c.inputs.filter(a => a.type === 'interactLoc').every(a => a.locId === 2328 && a.z === 3936)).toBe(true);
    });

    test('ends with its session: the clock and the state then stand still', async () => {
        const c = course(2994, 3940);
        let end!: () => void;
        c.s.ended = new Promise(done => { end = () => done({ reason: 'disconnected' }); });
        try {
            const left = leaveSkeletons(c.s);
            await Bun.sleep(5);
            c.end();
            end();
            expect(await Promise.race([left, Bun.sleep(3 * ENDED_WAIT_MS).then(() => 'hangs')])).toBe(false);
            // A session that ended before the call sends a click at most.
            const sent = c.inputs.length;
            expect(await Promise.race([leaveSkeletons(c.s), Bun.sleep(3 * ENDED_WAIT_MS).then(() => 'hangs')])).toBe(false);
            expect(c.inputs.length - sent).toBeLessThanOrEqual(1);
        } finally { c.end(); }
    });

    test('does nothing off the course, and says so when the rocks do not take the account', async () => {
        const off = course(3090, 3956), stuck = course(2994, 3940);
        try {
            expect(await leaveSkeletons(off.s)).toBe(false);
            expect(off.inputs).toEqual([]);
            expect(await leaveSkeletons(stuck.s)).toBe(false);
        } finally { off.end(); stuck.end(); }
    });
});

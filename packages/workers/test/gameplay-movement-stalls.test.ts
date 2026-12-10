import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPrayerGuard } from '../../core/src/prayer-guard';
import { runLegacyCraftJewelryCli } from '../src/bank-artisan/crafting';
import { LOOT_FAIL_COOLDOWN_TICKS, lootItemKey, selectCombatLootCandidate } from '../src/combat/melee-gather';
import { runStagedFishing } from '../src/gather/fishing';
import { runFlax } from '../src/gather/foraging';
import {
    KNIGHT_PATROL_IDLE_TICKS,
    KNIGHT_PATROL_WAYPOINTS,
    geometricStallSight,
    runGoldfarmKnights,
    stallSight,
} from '../src/gather/thieving';
import { runYewsGather, woodRequiredLevel } from '../src/gather/woodcutting';
import { resolveMainRootAsync, resolveMainRootFromGitFile } from '../src/logistics/recover';
import { inEdgevilleDungeon, inTaverleyDungeon, rescueDungeonExit, walkFirstReachable } from '../src/logistics/walk';
import { isRandomEventBlocked, runShopBuy, wrapPlanShortCheck } from '../src/market/shop-buy';

function makeTickClock(startTick = 10) {
    let tick = startTick;
    const listeners = new Set<() => void>();
    const step = (n = 1) => {
        for (let i = 0; i < n; i++) {
            tick++;
            for (const fn of [...listeners]) fn();
        }
    };
    return {
        tick: () => tick,
        step,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        start: (ms = 2) => setInterval(() => step(1), ms),
    };
}

describe('gameplay movement and standing-still stall fixes', () => {
    test('wrapPlanShortCheck wraps async planAsync as well as sync plan and restores both', async () => {
        const inward = [{ x: 2720, z: 3480 }, { x: 2679, z: 3437 }];
        const origPlan = (_lv: number, _from: { x: number; z: number }, _goal: { x: number; z: number }) => inward;
        const origPlanAsync = async (_lv: number, _from: { x: number; z: number }, _goal: { x: number; z: number }) => inward;
        const deps = { plan: origPlan, planAsync: origPlanAsync };
        const wrapped = wrapPlanShortCheck(deps, 2);

        await expect(deps.planAsync!(0, { x: 2727, z: 3493 }, { x: 2673, z: 3434 })).rejects.toThrow(/^plan ends short: 2679,3437/);
        expect(wrapped.short()).toMatch(/^plan ends short: 2679,3437/);
        wrapped.restore();
        expect(deps.plan).toBe(origPlan);
        expect(deps.planAsync).toBe(origPlanAsync);
        expect(isRandomEventBlocked({ reason: 'random_event', message: 'random event in progress' })).toBe(true);
        expect(isRandomEventBlocked({ reason: 'timeout', detail: 'no effect' })).toBe(false);
    });

    test('runShopBuy exits immediately on coin-reserve without burning NO_BUY_TICKS and skips post-stop bank cleanup', async () => {
        const clock = makeTickClock(100);
        let bankOpens = 0;
        const s: any = {
            name: 'shop-coin-fast',
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            direct: async () => ({ success: true }),
            sdk: {
                getInventory: () => [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                getEquipment: () => [],
                getSkill: () => ({ level: 99 }),
                getDialog: () => ({ isOpen: false }),
                getState: () => ({
                    player: { worldX: 3253, worldZ: 3420, level: 0 },
                    inventory: [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                    bank: { isOpen: false, items: [{ id: 995, name: 'Coins', count: 0 }] },
                    shop: { isOpen: false, shopItems: [] },
                }),
            },
            bot: {
                openBank: async () => {
                    bankOpens++;
                    return { success: true };
                },
                closeInterface: async () => ({ success: true }),
                withdrawItem: async () => ({ success: false }),
                depositItem: async () => ({ success: true }),
            },
        };
        const timer = clock.start();
        try {
            const res = await runShopBuy(
                s,
                {
                    family: 'shop-buy',
                    mode: 'aubury',
                    botName: 'shop-coin-fast',
                    profile: 'aubury',
                    capTicks: 500,
                    coinReserve: 1000,
                    float: 2000,
                    noBuyTicks: 120,
                    maxItems: 10,
                    maxSpend: 1000,
                } as any,
                () => false,
            );
            expect(res.stop).toBe('coin-reserve');
            expect(res.ticks).toBeLessThan(20);
        } finally {
            clearInterval(timer);
        }

        // When stop() fires (e.g. FLEE_GUARD safe), post-loop bank cleanup must not run.
        let bankCallsAfterStop = 0;
        let stopped = true;
        const sStopped: any = {
            ...s,
            name: 'shop-stop-fast',
            bot: {
                ...s.bot,
                openBank: async () => {
                    bankCallsAfterStop++;
                    return { success: true };
                },
            },
        };
        const resStopped = await runShopBuy(
            sStopped,
            {
                family: 'shop-buy',
                mode: 'aubury',
                botName: 'shop-stop-fast',
                profile: 'aubury',
                capTicks: 500,
                coinReserve: 0,
                float: 2000,
                maxItems: 10,
                maxSpend: 1000,
            } as any,
            () => stopped,
        );
        expect(bankCallsAfterStop).toBe(0);
        expect(resStopped.ticks).toBeLessThan(5);
        expect(bankOpens).toBeGreaterThanOrEqual(1);
    });

    test('runLegacyCraftJewelryCli breaks immediately when bank has no uncut gems instead of looping to cap', async () => {
        const clock = makeTickClock(10);
        let bankOpens = 0;
        const s: any = {
            name: 'legacy-jewelry-empty',
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getInventory: () => [{ id: 1755, name: 'Chisel', count: 1, slot: 0 }],
                getState: () => ({
                    player: { worldX: 3269, worldZ: 3167, level: 0 },
                    inventory: [{ id: 1755, name: 'Chisel', count: 1, slot: 0 }],
                }),
                sendUseItemOnItem: async () => ({ success: true }),
            },
            bot: {
                openBank: async () => {
                    bankOpens++;
                    clock.step(1);
                    return { success: true };
                },
                depositItem: async () => ({ success: true }),
                withdrawItem: async () => ({ success: false }),
                closeInterface: async () => ({ success: true }),
                walkTo: async () => ({ success: true }),
                craftJewelry: async () => ({ success: false }),
            },
        };

        const res = await runLegacyCraftJewelryCli('legacy-jewelry-empty', ['900', 'cut', 'sapphire'], {}, {
            session: s,
            waitTicks: async (_sess, n) => clock.step(n),
            waitUntil: async () => false,
            finish: (async () => {}) as any,
        });
        expect(res.ok).toBe(false);
        expect(res.failure).toBe('legacy-jewelry out of materials');
        expect(bankOpens).toBe(1);
        expect(res.ticks).toBeLessThan(10);
    });

    test('runStagedFishing breaks early on adjacent animId=-1 idle and re-interacts with stationary spot', async () => {
        let tick = 0;
        let interacts = 0;
        let caught = 0;
        let xp = 1000;
        let animId = -1;
        let interactTick = -1;

        const driver: any = {
            tick: () => tick,
            stopped: () => false,
            state: () => ({
                player: { worldX: 2801, worldZ: 3009, level: 0, lifeId: 1, respawnCount: 0, isDead: false, animId },
                skills: [
                    { name: 'Fishing', level: 20, baseLevel: 20, experience: xp },
                    { name: 'Hitpoints', level: 20, baseLevel: 20, experience: 5000 },
                ],
                inventory: [
                    { id: 303, name: 'Small fishing net', count: 1, slot: 0 },
                    ...(caught > 0 ? [{ id: 3150, name: 'Raw karambwanji', count: caught, slot: 1 }] : []),
                ],
                nearbyNpcs: [{ index: 77, id: 1174, name: 'Fishing spot', x: 2801, z: 3010, distance: 1, optionsWithIndex: [{ text: 'Net', opIndex: 1 }] }],
                dialog: { isOpen: false },
                modalOpen: false,
            }),
            interact: async () => {
                interacts++;
                interactTick = tick;
                // First interaction fails to animate (simulating interrupted action); second starts fishing and catches.
                animId = interacts >= 2 ? 621 : -1;
                return { success: true };
            },
            combine: async () => ({ success: true }),
            step: async () => {
                tick++;
            },
            wait: async (pred: () => boolean, maxTicks: number) => {
                const start = tick;
                while (tick - start < maxTicks) {
                    if (interacts >= 2 && tick - interactTick >= 2 && caught === 0) {
                        caught = 1;
                        xp += 125;
                    }
                    if (pred()) return true;
                    tick++;
                }
                return pred();
            },
        };

        const res = await runStagedFishing(driver, {
            method: 'karambwanji',
            amount: 1,
            cap: 200,
            maxAttempts: 10,
            progressTicks: 100,
            xpRate: 25,
        });
        expect(res.caught).toBe(1);
        expect(interacts).toBe(2);
        // Must recover in ~6 ticks instead of waiting 40+ ticks on the stalled first click.
        expect(res.ticks).toBeLessThan(15);
    });

    test('selectCombatLootCandidate skips unreachable, distant, and cooldown-blacklisted ground items', () => {
        const items = [
            { id: 207, name: 'Grimy ranarr', x: 2930, z: 9848, distance: 1, reachable: false },
            { id: 209, name: 'Grimy irit', x: 2931, z: 9848, distance: 2, reachable: true },
            { id: 211, name: 'Grimy avantoe', x: 2932, z: 9848, distance: 3, reachable: true },
            { id: 213, name: 'Grimy kwuarm', x: 2960, z: 9848, distance: 30, reachable: true },
        ];
        const cooldowns = new Map<string, number>([[lootItemKey(items[1]!), 100 + LOOT_FAIL_COOLDOWN_TICKS]]);

        const pick = selectCombatLootCandidate(items, /^grimy/i, cooldowns, 110, false);
        expect(pick?.id).toBe(211);

        // Once cooldown expires, the closer reachable item is eligible again.
        const afterCooldown = selectCombatLootCandidate(items, /^grimy/i, cooldowns, 100 + LOOT_FAIL_COOLDOWN_TICKS, false);
        expect(afterCooldown?.id).toBe(209);

        // canLoot rejects unowned drops while allowing eligible owned drops.
        const ownedOnly = selectCombatLootCandidate(items, /^grimy/i, new Map(), 100, false, {
            canLoot: (item) => item.id !== 209,
        });
        expect(ownedOnly?.id).toBe(211);
    });

    test('runYewsGather refuses immediately when Woodcutting level is below tree requirement', async () => {
        expect(woodRequiredLevel('oak')).toBe(15);
        expect(woodRequiredLevel('yew')).toBe(60);
        expect(woodRequiredLevel('magic')).toBe(75);

        const s: any = {
            name: 'wc-low-level',
            tick: () => 1,
            onTick: () => () => {},
            ended: new Promise(() => {}),
            sdk: {
                getSkill: (name: string) => (name === 'Woodcutting' ? { level: 45, baseLevel: 45 } : { level: 99, baseLevel: 99 }),
                getState: () => ({ player: { worldX: 3084, worldZ: 3238, level: 0, combatLevel: 80 } }),
            },
        };
        const out = await runYewsGather(
            s,
            {
                family: 'woodcutting',
                mode: 'yews',
                botName: 'wc-low-level',
                spot: 'magic',
                args: [],
                env: { TREE: 'magic', WOOD_GROVE: 'native-processing' },
            } as any,
            () => false,
        );
        expect(out.ok).toBe(false);
        expect(out.kind).toBe('refused');
        expect(out.detail).toContain('requires Woodcutting 75');
        expect(out.delta?.elapsedTicks).toBe(0);
    });

    test('geometricStallSight and stallSight avoid WASM pathfinder and block sightlines across stalls', async () => {
        const blockers = [{ x: 2667, z: 3310, width: 2, length: 2 }];
        expect(geometricStallSight(2666, 3310, 2669, 3310, blockers)).toBe(false);
        expect(geometricStallSight(2666, 3310, 2666, 3312, blockers)).toBe(true);

        const s: any = {
            client: { locTypeOf: () => ({ width: 2, length: 2, blockrange: true }) },
            sdk: {
                getState: () => ({ nearbyLocs: [{ id: 2561, x: 2667, z: 3310, level: 0 }] }),
            },
        };
        const sight = await stallSight(s, { loc: 2561 } as any);
        expect(sight?.(2666, 3310, 2669, 3310, 0)).toBe(false);
        expect(sight?.(2666, 3310, 2666, 3312, 0)).toBe(true);
    });

    test('runGoldfarmKnights holds prayer guard out of combat, releases on exit, and patrols after 6 idleNone ticks', async () => {
        const clock = makeTickClock(1);
        const walks: { x: number; z: number }[] = [];
        let playerPos = { worldX: 2653, worldZ: 3302, level: 0, animId: -1, spotanimId: -1, combat: { inCombat: false } };
        let prayerToggles = 0;
        const sdk: any = {
            getInventory: () => [{ id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
            getSkill: () => ({ level: 99, baseLevel: 99, experience: 13_034_431 }),
            getState: () => ({
                tick: clock.tick(),
                player: playerPos,
                prayers: { activePrayers: Array(19).fill(false), prayerPoints: 99 },
                combatEvents: [{ type: 'damage_taken', targetType: 'player', damage: 3, tick: clock.tick() }],
                inventory: [
                    { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                    { id: 385, name: 'Shark', count: 1, slot: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                ],
                nearbyNpcs: [],
                dialog: { isOpen: false },
                modalOpen: false,
            }),
        };
        const s: any = {
            name: 'goldfarm-patrol',
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk,
            direct: async (a: { type: string }) => {
                if (a.type === 'togglePrayer') prayerToggles++;
                return { success: true };
            },
            bot: {
                walkTo: async (x: number, z: number) => {
                    walks.push({ x, z });
                    playerPos = { ...playerPos, worldX: x, worldZ: z };
                    return { success: true };
                },
            },
        };
        const guard = startPrayerGuard(s, { melee: () => false });
        const timer = clock.start();
        try {
            await runGoldfarmKnights(
                s,
                {
                    family: 'thieving',
                    mode: 'goldfarm',
                    botName: 'goldfarm-patrol',
                    target: { capTicks: KNIGHT_PATROL_IDLE_TICKS + 4 },
                    args: [],
                    env: { TICKS: String(KNIGHT_PATROL_IDLE_TICKS + 4), BANK_AT: '50000' },
                } as any,
                () => false,
            );
            expect(prayerToggles).toBe(0);
            expect(guard.stats().holds).toBe(0);
            expect(walks.some(w => w.x === KNIGHT_PATROL_WAYPOINTS[1]!.x && w.z === KNIGHT_PATROL_WAYPOINTS[1]!.z)).toBe(true);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('resolveMainRootFromGitFile and resolveMainRootAsync resolve worktree .git without sync git spawn', async () => {
        const root = mkdtempSync(join(tmpdir(), 'recover-main-root-'));
        const mainRepo = join(root, 'main');
        const wt = join(root, 'wt');
        mkdirSync(join(mainRepo, '.practice'), { recursive: true });
        mkdirSync(join(mainRepo, '.git', 'worktrees', 'wt'), { recursive: true });
        mkdirSync(wt, { recursive: true });
        writeFileSync(join(wt, '.git'), `gitdir: ${join(mainRepo, '.git', 'worktrees', 'wt')}\n`);

        expect(resolveMainRootFromGitFile(wt)).toBe(mainRepo);
        expect(await resolveMainRootAsync(wt)).toBe(mainRepo);
    });

    test('walkFirstReachable skips remaining surface banks when underground start gets no route without moving', async () => {
        const tried: { x: number; z: number }[] = [];
        const tiles = [
            { x: 3185, z: 3436, level: 0 },
            { x: 2619, z: 3332, level: 0 },
            { x: 2727, z: 3493, level: 0 },
            { x: 3094, z: 3491, level: 0 },
        ];
        const logs: string[] = [];
        const res = await walkFirstReachable(
            tiles,
            async t => {
                tried.push({ x: t.x, z: t.z });
                return { ok: false, reason: 'precondition', detail: `no route to ${t.x},${t.z},${t.level}` };
            },
            l => logs.push(l),
            () => ({ x: 3090, z: 9972, level: 0 }),
        );
        expect(res.ok).toBe(false);
        expect(tried).toEqual([{ x: 3185, z: 3436 }]);
        expect(logs[0]).toContain('"next":null');
    });

    test('rescueDungeonExit detects Edgeville Wildy and Taverley dungeons and climbs ladder to surface', async () => {
        expect(inEdgevilleDungeon({ x: 3090, z: 9972, level: 0 })).toBe(true);
        expect(inTaverleyDungeon({ x: 2907, z: 9873, level: 0 })).toBe(true);

        const clock = makeTickClock(1);
        let pos = { worldX: 3090, worldZ: 9972, level: 0 };
        const steps: string[] = [];
        const s: any = {
            tick: clock.tick,
            onTick: clock.onTick,
            sdk: {
                getState: () => ({
                    player: pos,
                    nearbyLocs: pos.worldX === 3096 && pos.worldZ === 9867
                        ? [{ id: 1755, name: 'Ladder', x: 3096, z: 9867, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] }]
                        : [],
                }),
            },
            bot: {
                walkTo: async (x: number, z: number) => {
                    steps.push(`walk:${x},${z}`);
                    pos = { worldX: x, worldZ: z, level: 0 };
                    return { success: true };
                },
                interactLoc: async (loc: { id: number }) => {
                    steps.push(`loc:${loc.id}`);
                    pos = { worldX: 3097, worldZ: 3468, level: 0 };
                    clock.step(1);
                    return { success: true };
                },
            },
        };
        const out = await rescueDungeonExit(s, { x: 3185, z: 3436, level: 0 });
        expect(out).toBe('exited');
        expect(steps).toEqual(['walk:3131,9921', 'walk:3131,9916', 'walk:3096,9867', 'loc:1755']);
        expect(pos.worldZ).toBeLessThan(6400);
    });

    test('runFlax skips redundant final bank walk when approach already failed with no route and 0 flax', async () => {
        const clock = makeTickClock(1);
        let bankWalks = 0;
        const s: any = {
            name: 'flax-no-route',
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getInventory: () => [],
                getSkill: () => ({ level: 54 }),
                getState: () => ({ player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0 }, inventory: [] }),
            },
            bot: {
                dismissBlockingUI: async () => {},
                openBank: async () => ({ success: false }),
            },
        };
        const res = await runFlax(s, {
            cap: 200,
            bankAt: 28,
            approach: async () => false,
            waiting: () => false,
            walk: async () => {
                bankWalks++;
                return false;
            },
        });
        expect(res.ok).toBe(false);
        expect(res.failure).toBe('no flax progress: no route to the flax field');
        expect(bankWalks).toBe(0);
    });
});

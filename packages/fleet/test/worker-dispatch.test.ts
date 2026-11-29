import { expect, test } from 'bun:test';
import type { AccountPlan, ActivityDefinition } from '../../brain/src/contracts';
import { createActivityCatalog } from '../../brain/src/catalog';
import { buildFleetState } from '../../brain/src/scheduler';
import { applyDispatchedPreflightBlocks } from '../src/brain-runtime';
import { resolveActivityWorkerRoute, type WorkerRouteStep } from '../../brain/src/worker-routing';
import { parseStep } from '../../core/src/chain-step';
import { WORKER_FAMILIES } from '../../workers/src/contracts';
import {
    chainRoundsForSteps,
    dispatchAccountPlan,
    dispatchPlannedStep,
    dispatchWorkerStep,
    preflightAccountDispatch,
    runWorkerModuleStep,
    UNIFIED_WORKER_MODULES,
} from '../src/worker-dispatch';

const CATALOG_SAMPLE: ActivityDefinition[] = [
    {
        id: 'gather:fishing-shark',
        workerId: 'gather',
        family: 'gather',
        kind: 'gather',
        label: 'Catch sharks',
        skill: 'Fishing',
        config: { aioCategory: 'skiller', aioRoute: 'fishing:shark', skill: 'fishing', method: 'shark' },
        baselineRate: { xpPerTick: 100, unitsPerTick: 0.1, gpPerTick: 50, setupTicks: 20, minBatchUnits: 50, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'bank-artisan:cook-shark',
        workerId: 'bank-artisan',
        family: 'bank-artisan',
        kind: 'produce',
        label: 'Cook sharks',
        skill: 'Cooking',
        config: { aioCategory: 'skiller', aioRoute: 'cooking:food', defaultArgs: ['2000', 'shark'] },
        baselineRate: { xpPerTick: 210, unitsPerTick: 0.25, gpPerTick: 15, setupTicks: 20, minBatchUnits: 50, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'combat:kbd',
        workerId: 'combat',
        family: 'combat',
        kind: 'train',
        label: 'Kill KBD',
        config: { aioCategory: 'boss', aioRoute: 'kbd', boss: 'kbd', defaultEnv: { TRIP_CAP: '2000' } },
        baselineRate: { xpPerTick: 80, unitsPerTick: 0.01, gpPerTick: 400, setupTicks: 40, minBatchUnits: 5, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'agility:gnome',
        workerId: 'agility',
        family: 'agility',
        kind: 'train',
        label: 'Gnome agility',
        skill: 'Agility',
        config: { method: 'gnome' },
        baselineRate: { xpPerTick: 86, unitsPerTick: 0.05, gpPerTick: 0, setupTicks: 15, minBatchUnits: 10, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'runecraft:air',
        workerId: 'runecraft',
        family: 'runecraft',
        kind: 'produce',
        label: 'Air runes',
        skill: 'Runecraft',
        config: { method: 'bank-craft', defaultEnv: { RUNE_ALTAR: 'air' } },
        baselineRate: { xpPerTick: 30, unitsPerTick: 0.5, gpPerTick: 10, setupTicks: 20, minBatchUnits: 28, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'quest:cook',
        workerId: 'quest',
        family: 'quest',
        kind: 'quest',
        label: "Cook's Assistant",
        questSlug: 'cook',
        config: { aioCategory: 'quester', aioRoute: 'cook', questSlug: 'cook', mode: 'sweep' },
        baselineRate: { xpPerTick: 120, unitsPerTick: 0.01, gpPerTick: 0, setupTicks: 15, minBatchUnits: 1, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'market:ge-buy',
        workerId: 'market',
        family: 'market',
        kind: 'ge_buy',
        label: 'GE buy',
        config: { aioCategory: 'market', aioRoute: 'ge-buy', mode: 'ge-buy' },
        baselineRate: { xpPerTick: 0, unitsPerTick: 10, gpPerTick: 0, setupTicks: 30, minBatchUnits: 1, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'logistics:banker',
        workerId: 'logistics',
        family: 'logistics',
        kind: 'recover',
        label: 'Stationed banker',
        config: { aioCategory: 'logistics', aioRoute: 'banker', role: 'banker' },
        baselineRate: { xpPerTick: 0, unitsPerTick: 1, gpPerTick: 0, setupTicks: 10, minBatchUnits: 1, confidence: 'practice' },
        trust: 'practice_passed',
    },
    {
        id: 'pvp:hunt',
        workerId: 'pvp',
        family: 'pvp',
        kind: 'pk',
        label: 'Wildy PK hunt',
        config: { aioCategory: 'pvp', aioRoute: 'hunt', mode: 'hunt' },
        baselineRate: { xpPerTick: 0, unitsPerTick: 0.02, gpPerTick: 250, setupTicks: 25, minBatchUnits: 1, confidence: 'practice' },
        trust: 'practice_passed',
    },
];

test('UNIFIED_WORKER_MODULES binds every WorkerFamily directly to its WorkerModule', () => {
    for (const family of WORKER_FAMILIES) {
        const mod = UNIFIED_WORKER_MODULES[family];
        expect(mod).toBeDefined();
        expect(mod.family).toBe(family);
        expect(typeof mod.preflight).toBe('function');
        expect(typeof mod.estimate).toBe('function');
        expect(typeof mod.run).toBe('function');
    }
});

test('dispatchWorkerStep maps all 9 worker families directly without ScriptAdapter', () => {
    const scripts = new Map<string, string>();
    for (const act of CATALOG_SAMPLE) {
        const route: WorkerRouteStep = {
            account: 'Tester',
            stepKind: 'work',
            executionMode: 'worker',
            ...resolveActivityWorkerRoute(act),
        };
        const res = dispatchWorkerStep(route);
        expect(res.step.script).toMatch(/^scripts\/[\w./-]+\.ts$/);
        expect(res.warnings).toEqual([]);
        scripts.set(act.family, res.step.script);
    }

    expect(scripts.get('gather')).toBe('scripts/aio-skiller.ts');
    expect(scripts.get('bank-artisan')).toBe('scripts/aio-skiller.ts');
    expect(scripts.get('agility')).toBe('scripts/aio-skiller.ts');
    expect(scripts.get('runecraft')).toBe('scripts/aio-skiller.ts');
    expect(scripts.get('combat')).toBe('scripts/aio-boss.ts');
    expect(scripts.get('quest')).toBe('scripts/aio-quester.ts');
    expect(scripts.get('market')).toBe('scripts/aio-market.ts');
    expect(scripts.get('logistics')).toBe('scripts/aio-logistics.ts');
    expect(scripts.get('pvp')).toBe('scripts/aio-pvp.ts');
});

test('dispatchPlannedStep and dispatchAccountPlan compile recover, acquire, gear_upgrade, unlock, and work into chain-compatible steps', () => {
    const ctx = { activities: CATALOG_SAMPLE };

    const logoutRec = dispatchPlannedStep(
        'UnloadMe',
        { stepKind: 'recover', recoveryKind: 'logout', estimatedTicks: 20, reason: 'held proof' },
        ctx,
    );
    expect(logoutRec.executionMode).toBe('session_recovery');
    expect(logoutRec.step.script).toBe('scripts/cloud-recover.ts');
    expect(logoutRec.step.args).toEqual(['--account=UnloadMe']);

    const locRec = dispatchPlannedStep(
        'UnloadMe',
        { stepKind: 'recover', recoveryKind: 'location', targetHub: 'ardougne', estimatedTicks: 60, reason: 'stranded' },
        ctx,
    );
    expect(locRec.step.script).toBe('scripts/aio-logistics.ts');
    expect(locRec.step.args[0]).toBe('walk-to');

    const plan: AccountPlan = {
        account: 'Packhorse',
        demandId: 'd:sharks',
        scorePerHour: 18,
        steps: [
            {
                stepKind: 'acquire',
                source: 'ge',
                itemId: 383,
                quantity: 100,
                estimatedTicks: 40,
                estimatedCoinCost: 40_000,
                coinFloatPreserved: 1000,
            },
            {
                stepKind: 'gear_upgrade',
                itemId: 775,
                slot: 'hands',
                netXpPerTickGain: 2,
                remainingBandTicks: 3000,
                acquisitionTicks: 20,
                paybackNetTicks: 200,
                source: 'own_bank',
            },
            {
                stepKind: 'work',
                activityId: 'bank-artisan:cook-shark',
                demandId: 'd:sharks',
                workerId: 'bank-artisan',
                batchUnits: 100,
                estimatedTicks: 425,
                expectedValuePerHour: 18,
                config: {},
            },
        ],
    };

    const dispatched = dispatchAccountPlan(plan, ctx);
    expect(dispatched.steps.length).toBe(3);
    expect(dispatched.combinedStep?.script).toBe('scripts/chain.ts');
    expect(dispatched.combinedStep?.args.length).toBe(3);
    for (const rawChainText of dispatched.combinedStep!.args) {
        const parsed = parseStep(rawChainText);
        expect(parsed.script).toMatch(/^scripts\/aio-/);
    }
});

test('dispatchWorkerStep accepts every default ActivityCatalog entry cleanly with zero warnings for practice_passed', () => {
    const catalog = createActivityCatalog();
    for (const act of catalog.list()) {
        const route: WorkerRouteStep = {
            account: 'Tester',
            stepKind: 'work',
            executionMode: 'worker',
            ...resolveActivityWorkerRoute(act),
        };
        const res = dispatchWorkerStep(route);
        expect(res.step.script).toMatch(/^scripts\/[\w./-]+\.ts$/);
        if (act.trust !== 'experimental') {
            expect(res.warnings).toEqual([]);
        }
    }
});

test('chainRoundsForSteps raises ROUNDS for short repeatable work chains while keeping acquire/quest chains at 1', () => {
    expect(chainRoundsForSteps(
        [
            { stepKind: 'work', family: 'gather', executionMode: 'worker' },
            { stepKind: 'work', family: 'bank-artisan', executionMode: 'worker' },
        ],
        [{ estimatedTicks: 150 }, { estimatedTicks: 150 }],
    )).toBe(4);
    expect(chainRoundsForSteps(
        [
            { stepKind: 'acquire', family: 'market', executionMode: 'worker' },
            { stepKind: 'work', family: 'bank-artisan', executionMode: 'worker' },
        ],
        [{ estimatedTicks: 50 }, { estimatedTicks: 150 }],
    )).toBe(1);
});

test('W-09 preflightAccountDispatch and runWorkerModuleStep wire WorkerModule.preflight() and in-process run()', async () => {
    const now = 1_800_000_000_000;
    const lowAgilityAcct: any = {
        name: 'AgiBot',
        side: 'local',
        role: 'auto',
        protectedClock: false,
        lifecycle: 'idle',
        skills: { Agility: { level: 1, xp: 0 }, Hitpoints: { level: 10, xp: 1154 } },
        quests: {},
        pos: { x: 2474, z: 3438, level: 0 },
        inventory: {},
        equipment: {},
        bank: { items: {}, observedAt: now, trusted: true },
    };
    const world: any = {
        schemaVersion: 1,
        at: now,
        side: 'local',
        server: 'rs-sdk-demo.fly.dev',
        accounts: { agibot: lowAgilityAcct },
    };
    const plan: AccountPlan = {
        account: 'AgiBot',
        demandId: 'd:agi',
        scorePerHour: 100,
        steps: [
            {
                stepKind: 'work',
                activityId: 'agility:wilderness',
                demandId: 'd:agi',
                workerId: 'agility',
                batchUnits: 10,
                estimatedTicks: 500,
                expectedValuePerHour: 100,
                config: { course: 'wilderness' },
            },
        ],
    };
    const dispatched = dispatchAccountPlan(plan, { account: lowAgilityAcct, world });
    expect(dispatched.preflight?.ok).toBe(false);
    expect(preflightAccountDispatch(lowAgilityAcct, dispatched, world).ok).toBe(false);

    const outcome = await runWorkerModuleStep(dispatched.route.steps[0]!, {} as any, { account: lowAgilityAcct, world });
    expect(outcome.kind).not.toBe('target_met');

    // applyDispatchedPreflightBlocks removes preflight-blocked plans from activeChains/spotAllocations and records idleReasons + heldAccounts.
    const gated = applyDispatchedPreflightBlocks(
        {
            schemaVersion: 1,
            plannedAt: now,
            side: 'local',
            maxBots: 1,
            retentionMarginRatio: 0,
            recoveryQueue: [],
            accountPlans: { AgiBot: plan },
            transferOrders: [],
            spotAllocations: { 'agility:wilderness': ['AgiBot'] },
            selectedSlots: 1,
        },
        createActivityCatalog(),
        world,
    );
    expect(gated.fleetPlan.selectedSlots).toBe(0);
    expect(gated.fleetPlan.spotAllocations['agility:wilderness']).toBeUndefined();
    expect(gated.dispatchedPlans.AgiBot?.preflight?.ok).toBe(false);
    const fleetState = buildFleetState(gated.fleetPlan, { world, goals: [] });
    expect(fleetState.activeChains.AgiBot).toBeUndefined();
    expect(fleetState.idleReasons.AgiBot).toContain('worker preflight blocked:');
    expect(fleetState.heldAccounts?.AgiBot).toContain('worker preflight blocked:');
});

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RECYCLED_SPECIALISTS, SPECIALIST_BOARDS, isActiveSpecialist } from '../../core/src/specialist-boards';
import type { ActivityCatalog } from '../src/catalog';
import {
    campaignShortfalls,
    createDemandEngine,
    defaultActivityCatalog,
    evaluateCampaigns,
    evaluateMissions,
    levelToXp,
    loadCampaignManifests,
    missionShortfalls,
    validateCampaign,
    validateGoalDemand,
    validateMission,
    TICKS_PER_HOUR,
    type AccountState,
    type ActivityDefinition,
    type Campaign,
    type MarketQuotesMap,
    type Mission,
    type WorldSnapshot,
} from '../src/index';
import { xpForLevel } from '../../core/src/xp-curve';

let tempRoot = '';
const NOW = 1_800_000_000_000;

function makeAccount(
    name: string,
    opts: Partial<AccountState> = {},
): AccountState {
    return {
        name,
        side: 'local',
        role: opts.role ?? 'helper',
        protectedClock: opts.protectedClock ?? false,
        lifecycle: opts.lifecycle ?? 'idle',
        skills: opts.skills ?? {
            Attack: { level: 50, xp: 101_333 },
            Strength: { level: 50, xp: 101_333 },
            Defence: { level: 50, xp: 101_333 },
            Hitpoints: { level: 50, xp: 101_333 },
            Ranged: { level: 40, xp: 37_224 },
            Magic: { level: 40, xp: 37_224 },
            Prayer: { level: 43, xp: 50_339 },
        },
        quests: opts.quests ?? {},
        pos: { x: 3185, z: 3436, level: 0 },
        inventory: opts.inventory ?? {},
        equipment: opts.equipment ?? {},
        bank: opts.bank ?? { items: {}, observedAt: NOW - 10_000, trusted: true },
        ...(opts.maxLevels ? { maxLevels: opts.maxLevels } : {}),
    };
}

function makeSnapshot(
    accounts: Record<string, AccountState>,
    extra: Partial<WorldSnapshot> = {},
): WorldSnapshot {
    return {
        schemaVersion: 1,
        at: NOW,
        side: 'local',
        server: 'rs-sdk-demo.fly.dev',
        accounts,
        ...extra,
    };
}

beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'brain-demand-'));
});

afterEach(() => {
    if (tempRoot) {
        rmSync(tempRoot, { recursive: true, force: true });
        tempRoot = '';
    }
});

describe('Campaigns, Missions & DemandEngine', () => {
    test('loads Haggis and all active (never-logged-in) Specialist campaigns cleanly', () => {
        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        expect(Object.keys(SPECIALIST_BOARDS)).toHaveLength(19);
        const active = Object.keys(SPECIALIST_BOARDS).filter(isActiveSpecialist);
        expect(active).toHaveLength(19 - RECYCLED_SPECIALISTS.length);
        expect(manifests).toHaveLength(1 + active.length);
        // A recycled specialist (it has logged in) gets no specialist campaign.
        for (const name of RECYCLED_SPECIALISTS) expect(manifests.some((c) => c.account === name)).toBe(false);

        for (const c of manifests) {
            expect(validateCampaign(c)).toEqual([]);
            expect(c.protectedClock).toBe(true);
        }
        expect(manifests.some((c) => c.account === 'haggis' && c.board === 'Overall')).toBe(true);
        for (const name of active) {
            expect(manifests.some((c) => c.account === name && c.board === SPECIALIST_BOARDS[name]!.name)).toBe(true);
        }
    });

    test('computes campaign supply shortfalls against stagingHolder minus reserves and gates on paused/completed/proof/margin', () => {
        const campaignStaging: Campaign = {
            id: 'campaign:hiltsdeep',
            account: 'hiltsdeep',
            protectedClock: true,
            board: 'Attack',
            requiredSupplies: [
                { itemId: 536, itemName: 'Dragon bones', count: 50 },
                { itemId: 556, itemName: 'Air rune', count: 1000 },
            ],
            stagingHolder: 'StagerOne',
            rehearsalProof: { verified: false },
            hiscoreMargin: {
                board: 'Attack',
                rivalTicks: 4000,
                ourTicks: 3800,
                marginTicks: 200,
                marginRatio: 0.05,
                checkedAt: NOW,
                meetsMargin: true,
            },
            state: 'staging',
            weight: 1.5,
        };

        const pausedCampaign: Campaign = { ...campaignStaging, id: 'campaign:paused', account: 'rocksolid', board: 'Defence', state: 'paused' };
        const completedCampaign: Campaign = { ...campaignStaging, id: 'campaign:done', account: 'bigswinger', board: 'Strength', state: 'completed' };

        const snapshot = makeSnapshot(
            {
                StagerOne: makeAccount('StagerOne', {
                    bank: { items: { 536: 35, 556: 1200 }, observedAt: NOW - 1000, trusted: true },
                }),
            },
            {
                reserves: { StagerOne: { 536: 10 } }, // 35 - 10 = 25 available -> shortfall 25 Dragon bones; 1200 Air runes >= 1000 -> 0 shortfall
            },
        );

        const evals = evaluateCampaigns([campaignStaging, pausedCampaign, completedCampaign], snapshot);
        expect(evals[0]!.launchReady).toBe(false);
        expect(evals[0]!.missingGates).toContain('rehearsalProof');
        expect(evals[0]!.missingGates).toContain('supplies');
        expect(evals[0]!.shortfalls).toHaveLength(1);
        expect(evals[0]!.shortfalls[0]!.goalKind).toBe('specialist_prep');
        expect(evals[0]!.shortfalls[0]!.fulfilled).toBe(25);
        expect(evals[0]!.shortfalls[0]!.remaining).toBe(25);

        expect(evals[1]!.shortfalls).toEqual([]);
        expect(evals[2]!.shortfalls).toEqual([]);

        const readyCampaign: Campaign = {
            ...campaignStaging,
            rehearsalProof: { verified: true, ticks: 3800 },
            state: 'ready',
        };
        // Supplies are still short (25/50 Dragon bones), so launchReady must be false.
        const shortEval = campaignShortfalls(readyCampaign, snapshot);
        expect(shortEval.launchReady).toBe(false);
        expect(shortEval.missingGates).toContain('supplies');

        // Stale hiscore margin (> 1 h old) blocks launch even when supplies are satisfied.
        const fullSnapshot = makeSnapshot(
            {
                StagerOne: makeAccount('StagerOne', {
                    bank: { items: { 536: 60, 556: 1200 }, observedAt: NOW - 1000, trusted: true },
                }),
            },
            { reserves: { StagerOne: { 536: 10 } } },
        );
        expect(campaignShortfalls(readyCampaign, fullSnapshot).launchReady).toBe(true);

        const staleCampaign: Campaign = {
            ...readyCampaign,
            hiscoreMargin: {
                ...readyCampaign.hiscoreMargin!,
                checkedAt: NOW - 2 * 3_600_000,
            },
        };
        const staleEval = campaignShortfalls(staleCampaign, fullSnapshot);
        expect(staleEval.launchReady).toBe(false);
        expect(staleEval.missingGates).toContain('staleHiscore');
    });

    test('Mission paused emits zero demand while active missions compete proportionally by weight', () => {
        const pausedMission: Mission = {
            id: 'mission:pk-paused',
            participants: ['Alpha', 'Beta'],
            state: 'paused',
            kitTargets: [{ itemId: 1333, itemName: 'Rune scimitar', countPerParticipant: 1 }],
            consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 20 }],
            weight: 3.0,
        };
        const lowWeightMission: Mission = {
            id: 'mission:pk-low',
            participants: ['Alpha', 'Beta'],
            state: 'staging',
            kitTargets: [{ itemId: 1333, itemName: 'Rune scimitar', countPerParticipant: 1 }],
            consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 20 }],
            weight: 1.0,
        };
        const highWeightMission: Mission = {
            id: 'mission:pk-high',
            participants: ['Alpha', 'Beta'],
            state: 'running',
            kitTargets: [{ itemId: 1333, itemName: 'Rune scimitar', countPerParticipant: 1 }],
            consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 20 }],
            weight: 4.0,
        };

        const snapshot = makeSnapshot({
            Alpha: makeAccount('Alpha', { role: 'army', bank: { items: { 385: 10 }, observedAt: NOW - 1000, trusted: true } }),
            Beta: makeAccount('Beta', { role: 'army', bank: { items: {}, observedAt: NOW - 1000, trusted: true } }),
        });

        const evals = evaluateMissions([pausedMission, lowWeightMission, highWeightMission], snapshot);
        expect(evals[0]!.effectiveWeight).toBe(0);
        expect(evals[0]!.shortfalls).toEqual([]);

        expect(evals[1]!.effectiveWeight).toBe(1.0);
        expect(evals[2]!.effectiveWeight).toBe(4.0);

        const lowShark = evals[1]!.shortfalls.find((d) => d.target.kind === 'item' && d.target.itemId === 385)!;
        const highShark = evals[2]!.shortfalls.find((d) => d.target.kind === 'item' && d.target.itemId === 385)!;
        expect(lowShark.remaining).toBe(30); // 2 * 20 - 10
        expect(highShark.valueScore).toBeCloseTo(lowShark.valueScore * 4, 5);
        expect(missionShortfalls(highWeightMission, snapshot).totalFulfilledUnits).toBe(10);
    });

    test('DemandEngine emits all 7 GoalKinds normalized in valuePerHour and respects army maxLevels caps', () => {
        const catalog = defaultActivityCatalog();
        const campaigns: Campaign[] = [
            {
                id: 'campaign:haggis',
                account: 'haggis',
                protectedClock: true,
                board: 'Overall',
                requiredSupplies: [{ itemId: 1519, itemName: 'Willow logs', count: 200 }],
                stagingHolder: 'HelperSupply',
                rehearsalProof: null,
                hiscoreMargin: null,
                state: 'staging',
                weight: 2.0,
            },
            {
                id: 'campaign:hiltsdeep',
                account: 'hiltsdeep',
                protectedClock: true,
                board: 'Attack',
                requiredSupplies: [{ itemId: 536, itemName: 'Dragon bones', count: 50 }],
                stagingHolder: 'HelperSupply',
                rehearsalProof: null,
                hiscoreMargin: null,
                state: 'staging',
                weight: 1.5,
            },
        ];

        const missions: Mission[] = [
            {
                id: 'mission:pk-squad',
                participants: ['PureOne'],
                state: 'staging',
                kitTargets: [{ itemId: 1333, itemName: 'Rune scimitar', countPerParticipant: 1 }],
                consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 20 }],
                weight: 1.0,
            },
        ];

        const engine = createDemandEngine({
            catalog,
            campaigns,
            missions,
            root: tempRoot,
            coinReserveFloor: 200_000,
            gearTargets: [{ itemId: 4587, itemName: 'Dragon scimitar', slot: 'righthand', count: 1, valueWeight: 120 }],
            questCatalog: [{ slug: 'waterfall_quest', valueScore: 300 }],
            skillTargets: [{ account: 'HelperSupply', skill: 'Woodcutting', targetLevel: 60, goalKind: 'main_supply' }],
        });

        const snapshot = makeSnapshot({
            haggis: makeAccount('haggis', { protectedClock: true, lifecycle: 'reserved', role: 'main' }),
            hiltsdeep: makeAccount('hiltsdeep', { protectedClock: true, lifecycle: 'reserved', role: 'specialist' }),
            HelperSupply: makeAccount('HelperSupply', {
                role: 'helper',
                skills: { Woodcutting: { level: 30, xp: 13_363 } },
                bank: { items: { 995: 50_000, 1519: 50 }, observedAt: NOW - 1000, trusted: true },
            }),
            PureOne: makeAccount('PureOne', {
                role: 'army',
                maxLevels: { Defence: 1 },
                skills: {
                    Attack: { level: 60, xp: 273_742 },
                    Strength: { level: 85, xp: 3_258_594 },
                    Defence: { level: 1, xp: 0 },
                    Hitpoints: { level: 80, xp: 1_986_068 },
                    Ranged: { level: 85, xp: 3_258_594 },
                    Magic: { level: 85, xp: 3_258_594 },
                    Prayer: { level: 52, xp: 123_660 },
                },
                bank: { items: { 995: 10_000 }, observedAt: NOW - 1000, trusted: true },
            }),
        });

        const report = engine.evaluate(snapshot);
        expect(report.demands.length).toBeGreaterThan(0);

        const goalKinds = new Set(report.demands.map((d) => d.goalKind));
        expect(goalKinds.has('main_supply')).toBe(true);
        expect(goalKinds.has('specialist_prep')).toBe(true);
        expect(goalKinds.has('quest_board')).toBe(true);
        expect(goalKinds.has('gear_collection')).toBe(true);
        expect(goalKinds.has('pk_army')).toBe(true);
        expect(goalKinds.has('squad_supply')).toBe(true);
        expect(goalKinds.has('coin_fund')).toBe(true);

        const targetKinds = new Set(report.demands.map((d) => d.target.kind));
        expect(targetKinds.has('item')).toBe(true);
        expect(targetKinds.has('skill')).toBe(true);
        expect(targetKinds.has('quest')).toBe(true);
        expect(targetKinds.has('coins')).toBe(true);
        expect(targetKinds.has('combat_readiness')).toBe(true);

        // Verify sorting is strictly descending by valuePerHour and all demands validate
        for (let i = 0; i < report.demands.length; i++) {
            const d = report.demands[i]!;
            expect(validateGoalDemand(d)).toEqual([]);
            expect(d.valuePerHour).toBeGreaterThan(0);
            if (i > 0) {
                expect(report.demands[i - 1]!.valuePerHour!).toBeGreaterThanOrEqual(d.valuePerHour!);
            }
        }

        // PureOne Defence cap=1 must be honored in combat_readiness target
        const pureArmyDemand = report.demands.find(
            (d) => d.goalKind === 'pk_army' && d.target.kind === 'combat_readiness' && d.target.account === 'PureOne',
        );
        expect(pureArmyDemand).toBeDefined();
        if (pureArmyDemand?.target.kind === 'combat_readiness') {
            expect(pureArmyDemand.target.targets.Defence).toBe(1);
        }

        // Operator command pausing mission removes squad_supply demands
        const pausedOk = engine.applyOperatorCommand({
            schemaVersion: 1,
            id: 'cmd-pause-pk',
            issuedAt: NOW + 1000,
            issuedBy: 'owner',
            kind: 'set_mission_state',
            missionId: 'mission:pk-squad',
            state: 'paused',
        });
        expect(pausedOk).toBe(true);
        expect(engine.activeDemands(snapshot).some((d) => d.goalKind === 'squad_supply')).toBe(false);
    });

    test('DemandEngine skips quest:mode-* and experimental quests and resolves lowercase-keyed snapshot accounts', () => {
        const catalog = defaultActivityCatalog();
        const engine = createDemandEngine({
            catalog,
            skillTargets: [
                { account: 'LowercaseBot', skill: 'Mining', targetLevel: 60, goalKind: 'specialist_prep', valueScore: 100 },
            ],
        });
        const lvl50Bot = makeAccount('LowercaseBot', {
            skills: { Mining: { level: 50, xp: 105_000 } },
        });
        const lvl1Bot = makeAccount('LowercaseBot', {
            skills: { Mining: { level: 1, xp: 0 } },
        });
        const lowerSnap = makeSnapshot({ lowercasebot: lvl50Bot });
        const lvl1Snap = makeSnapshot({ lowercasebot: lvl1Bot });

        const lowerDemands = engine.activeDemands(lowerSnap);
        expect(lowerDemands.some((d) => d.id.startsWith('goal:quest_board:mode-'))).toBe(false);
        expect(lowerDemands.some((d) => ['goal:quest_board:arrav', 'goal:quest_board:hero', 'goal:quest_board:legends'].includes(d.id))).toBe(false);

        const skillDemand50 = lowerDemands.find((d) => d.id === 'goal:specialist_prep:skill:LowercaseBot:Mining')!;
        const skillDemand1 = engine.activeDemands(lvl1Snap).find((d) => d.id === 'goal:specialist_prep:skill:LowercaseBot:Mining')!;
        expect(skillDemand50).toBeDefined();
        expect(skillDemand50.valuePerHour!).toBeGreaterThan(skillDemand1.valuePerHour!);
    });

    test('levelToXp matches server 25x xp-curve, aliases suppress completed quests, tightened specialists down-rank, and noted supplies canonicalize', () => {
        expect(levelToXp(99)).toBe(xpForLevel(99));
        expect(levelToXp(90)).toBe(xpForLevel(90));

        const catalog = defaultActivityCatalog();
        const engine = createDemandEngine({
            catalog,
            questCatalog: [
                { slug: 'dig', valueScore: 200 },
                { slug: 'itwatchtower', valueScore: 200 },
                { slug: 'barcrawl', valueScore: 200 },
            ],
        });
        const questSnap = makeSnapshot({
            QuestDoneBot: makeAccount('QuestDoneBot', {
                quests: {
                    'Digsite Quest': 'complete',
                    'Watch Tower': 'complete',
                },
            }),
        });
        const questDemands = engine.activeDemands(questSnap).filter((d) => d.goalKind === 'quest_board');
        expect(questDemands.some((d) => d.id === 'goal:quest_board:dig')).toBe(false);
        expect(questDemands.some((d) => d.id === 'goal:quest_board:itwatchtower')).toBe(false);
        expect(questDemands.some((d) => d.id === 'goal:quest_board:barcrawl')).toBe(true);

        const readyPositive: Campaign = {
            id: 'campaign:polevaulter',
            account: 'polevaulter',
            protectedClock: true,
            board: 'Agility',
            requiredSupplies: [{ itemId: 3032, itemName: 'Agility potion(4)', count: 6 }],
            stagingHolder: 'Stager',
            rehearsalProof: { verified: true, ticks: 5913 },
            hiscoreMargin: {
                board: 'Agility',
                rivalTicks: 6155,
                ourTicks: 5913,
                marginTicks: 242,
                marginRatio: 0.039,
                checkedAt: NOW,
                meetsMargin: true,
            },
            state: 'ready',
            weight: 1.0,
        };
        const tightenedBoard: Campaign = {
            id: 'campaign:hiltsdeep',
            account: 'hiltsdeep',
            protectedClock: true,
            board: 'Attack',
            requiredSupplies: [{ itemId: 536, itemName: 'Dragon bones', count: 11 }],
            stagingHolder: 'Stager',
            rehearsalProof: { verified: true, ticks: 3815 },
            hiscoreMargin: {
                board: 'Attack',
                rivalTicks: 2607,
                ourTicks: 3815,
                marginTicks: -1208,
                marginRatio: -0.46,
                checkedAt: NOW,
                meetsMargin: false,
            },
            state: 'staging',
            weight: 1.0,
        };
        const notedSpecialist: Campaign = {
            id: 'campaign:fullblooded',
            account: 'fullblooded',
            protectedClock: true,
            board: 'Hitpoints',
            requiredSupplies: [
                { itemId: 386, itemName: 'Shark', count: 20 },
                { itemId: 2435, itemName: 'Prayer potion(4)', count: 18 },
            ],
            stagingHolder: 'Stager',
            rehearsalProof: null,
            hiscoreMargin: null,
            state: 'staging',
            weight: 1.0,
        };
        const supplySnap = makeSnapshot({
            Stager: makeAccount('Stager', {
                bank: { items: { 385: 20, 2434: 8 }, observedAt: NOW - 1000, trusted: true },
            }),
        });
        const evals = evaluateCampaigns([readyPositive, tightenedBoard, notedSpecialist], supplySnap);
        expect(evals[0]!.shortfalls[0]!.priorityWeight).toBe(1.0);
        expect(evals[1]!.shortfalls[0]!.priorityWeight).toBeCloseTo(0.15, 5);
        expect(evals[2]!.shortfalls).toHaveLength(1);
        expect(evals[2]!.shortfalls[0]!.target.kind === 'item' && evals[2]!.shortfalls[0]!.target.itemId).toBe(2434);
        expect(evals[2]!.shortfalls[0]!.fulfilled).toBe(8);
        expect(evals[2]!.shortfalls[0]!.remaining).toBe(10);
    });

    test('default gear_collection demands exclude staffOnly items like Poisoned dagger(p) (1235)', () => {
        const catalog = defaultActivityCatalog();
        const gearEngine = createDemandEngine({ catalog });
        const snap = makeSnapshot({
            IdleBot: makeAccount('IdleBot'),
        });
        const gearDemands = gearEngine.activeDemands(snap).filter((d) => d.goalKind === 'gear_collection');
        expect(gearDemands.some((d) => d.target.kind === 'item' && d.target.itemId === 1235)).toBe(false);
    });

    test('missionShortfalls deducts acct.reserves, lowercase snapshot.reserves, and globalReserves via effectiveItemReserve', () => {
        const mission: Mission = {
            id: 'mission:reserve-check',
            participants: ['Alpha', 'Beta', 'Gamma'],
            state: 'staging',
            kitTargets: [],
            consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 10 }],
            weight: 1,
        };
        const snap: WorldSnapshot = {
            ...makeSnapshot({
                Alpha: {
                    ...makeAccount('Alpha', {
                        bank: { items: { 385: 10 }, observedAt: NOW - 1000, trusted: true },
                    }),
                    reserves: { 385: 4 }, // max(4, 0) + global 3 = 7 reserved -> 3 unreserved
                },
                Beta: makeAccount('Beta', {
                    bank: { items: { 385: 10 }, observedAt: NOW - 1000, trusted: true },
                }),
                Gamma: makeAccount('Gamma', {
                    bank: { items: { 385: 10 }, observedAt: NOW - 1000, trusted: true },
                }),
            }),
            reserves: { beta: { 385: 5 } }, // lowercase key: max(0, 5) + global 3 = 8 reserved -> 2 unreserved
            globalReserves: { 385: 3 }, // Gamma: 0 + 3 = 3 reserved -> 7 unreserved
        };
        const evalRes = missionShortfalls(mission, snap);
        expect(evalRes.totalRequiredUnits).toBe(30);
        expect(evalRes.totalFulfilledUnits).toBe(12); // 3 + 2 + 7
        expect(evalRes.shortfalls).toHaveLength(1);
        expect(evalRes.shortfalls[0]).toMatchObject({ fulfilled: 12, remaining: 18 });
    });

    test('DemandEngine skips shortfalls with zero goalWeight and prefers non-experimental activities when estimating item hours', () => {
        const expFastAct: ActivityDefinition = {
            id: 'gather:exp-sharks',
            workerId: 'gather',
            family: 'gather',
            kind: 'gather',
            label: 'Experimental ultra-fast sharks',
            outputs: [{ itemId: 385, countPerUnit: 1 }],
            config: { requiredLevel: 1 },
            baselineRate: { xpPerTick: 10, unitsPerTick: 10, gpPerTick: 0, setupTicks: 1, minBatchUnits: 1, confidence: 'model' },
            trust: 'experimental',
            protectedAllowed: false,
        };
        const trustedAct: ActivityDefinition = {
            id: 'gather:live-sharks',
            workerId: 'gather',
            family: 'gather',
            kind: 'gather',
            label: 'Verified sharks',
            outputs: [{ itemId: 385, countPerUnit: 1 }],
            config: { requiredLevel: 1 },
            baselineRate: { xpPerTick: 10, unitsPerTick: 0.1, gpPerTick: 0, setupTicks: 20, minBatchUnits: 10, confidence: 'live' },
            trust: 'live_proven',
            protectedAllowed: false,
        };
        const list = [expFastAct, trustedAct];
        const catalog: ActivityCatalog = {
            get: (id) => list.find((a) => a.id === id),
            require: (id) => {
                const hit = list.find((a) => a.id === id);
                if (!hit) throw new Error(id);
                return hit;
            },
            has: (id) => list.some((a) => a.id === id),
            list: () => list,
            byFamily: (f) => list.filter((a) => a.family === f),
            byWorkerKind: (k) => list.filter((a) => a.kind === k),
            findByOutputItem: (id) => list.filter((a) => a.outputs?.some((o) => o.itemId === id)),
            findBySkill: (sk) => list.filter((a) => a.skill?.toLowerCase() === sk.toLowerCase()),
            findByQuest: () => [],
            size: () => list.length,
        };
        const campaign: Campaign = {
            id: 'campaign:haggis',
            account: 'haggis',
            protectedClock: true,
            board: 'Overall',
            requiredSupplies: [{ itemId: 385, itemName: 'Shark', count: 200, stage: 'prep' }],
            stagingHolder: null,
            rehearsalProof: null,
            hiscoreMargin: null,
            state: 'staging',
            weight: 2,
        };
        const snap = makeSnapshot({ IdleBot: makeAccount('IdleBot') });

        // With main_supply weight=0, campaign shortfall is omitted rather than emitted as zero-value demand.
        const zeroWeightEngine = createDemandEngine({
            catalog,
            campaigns: [campaign],
            goalWeights: { main_supply: 0 },
        });
        expect(zeroWeightEngine.activeDemands(snap).some((d) => d.goalKind === 'main_supply')).toBe(false);

        const activeEngine = createDemandEngine({ catalog, campaigns: [campaign] });
        const itemDemand = activeEngine.activeDemands(snap).find((d) => d.goalKind === 'main_supply' && d.target.kind === 'item' && d.target.itemId === 385)!;
        const estHours = activeEngine.estimateEndToEndHours(itemDemand, snap);
        // 200 sharks at 0.1/tick -> >2000 ticks (>0.2h), not skewed by the experimental 10/tick entry.
        expect(estHours).toBeGreaterThan(0.2);
    });

    test('missionShortfalls designates deficit participant as target.holder and market fallback uses realistic >= 450 tick timing', () => {
        const alpha = makeAccount('Alpha', {
            role: 'army',
            bank: { items: { 385: 15 }, observedAt: NOW - 1000, trusted: true },
        });
        const beta = makeAccount('Beta', {
            role: 'army',
            bank: { items: {}, observedAt: NOW - 1000, trusted: true },
        });
        const mission: Mission = {
            id: 'mission:pk-holder-test',
            participants: ['Alpha', 'Beta'],
            state: 'staging',
            kitTargets: [],
            consumables: [{ itemId: 385, itemName: 'Shark', countPerParticipant: 10 }],
            weight: 1.0,
        };
        const snap = makeSnapshot({ Alpha: alpha, Beta: beta });
        const evalRes = missionShortfalls(mission, snap);
        expect(evalRes.shortfalls).toHaveLength(1);
        const sharkDemand = evalRes.shortfalls[0]!;
        expect(sharkDemand.remaining).toBe(5);
        expect(sharkDemand.fulfilled).toBe(15);
        expect(sharkDemand.target.kind === 'item' && sharkDemand.target.holder).toBe('Beta');

        const emptyCatalog: ActivityCatalog = {
            get: () => undefined,
            require: (id) => {
                throw new Error(id);
            },
            has: () => false,
            list: () => [],
            byFamily: () => [],
            byWorkerKind: () => [],
            findByOutputItem: () => [],
            findBySkill: () => [],
            findByQuest: () => [],
            size: () => 0,
        };
        const engine = createDemandEngine({ catalog: emptyCatalog, campaigns: [], missions: [] });
        const unproducibleItemDemand = {
            id: 'd:market-fallback',
            goalKind: 'main_supply' as const,
            valueScore: 100,
            target: { kind: 'item' as const, itemId: 1317, itemName: 'Adamant 2h sword', count: 1 },
            fulfilled: 0,
            remaining: 1,
            priorityWeight: 1,
            active: true,
        };
        const hours = engine.estimateEndToEndHours(unproducibleItemDemand, snap);
        // 450+ ticks at 400ms/tick = >= 0.05 hours (prevents 4x inflation over quests/combat).
        expect(hours).toBeGreaterThanOrEqual(0.05);
    });

    test('estimateEndToEndHours waits one shop restock per unit past the shelf', () => {
        // Item 1592 sells only at craftingshop2: a shelf of 4, one unit restocked each 100 ticks (knowledge/shops.json).
        const engine = createDemandEngine({ catalog: defaultActivityCatalog(), campaigns: [], missions: [] });
        const demand = {
            id: 'd:small-shelf',
            goalKind: 'main_supply' as const,
            valueScore: 100,
            target: { kind: 'item' as const, itemId: 1592, count: 50 },
            fulfilled: 0,
            remaining: 50,
            priorityWeight: 1,
            active: true,
        };
        const hours = engine.estimateEndToEndHours(demand, makeSnapshot({ IdleBot: makeAccount('IdleBot') }));
        expect(hours).toBeGreaterThanOrEqual((450 + 46 * 100) / TICKS_PER_HOUR);
    });

    test('estimateEndToEndHours prices a skill climb with the methods the account can use at each level', () => {
        const catalog = defaultActivityCatalog();
        const engine = createDemandEngine({ catalog, campaigns: [], missions: [] });
        const smith = makeAccount('Smith', { skills: { Smithing: { level: 1, xp: 0 } } });
        const snap = makeSnapshot({ Smith: smith });
        const hoursTo = (targetLevel: number) => engine.estimateEndToEndHours({
            id: `d:smithing-${targetLevel}`,
            goalKind: 'specialist_prep' as const,
            valueScore: 100,
            target: { kind: 'skill' as const, account: 'Smith', skill: 'Smithing', targetLevel },
            fulfilled: 0,
            remaining: 1,
            priorityWeight: 1,
            active: true,
        }, snap);
        expect(hoursTo(99)).toBeGreaterThanOrEqual(hoursTo(98));
        // Levels 1->2 can only use a level-1 method.
        const levelOneRates = catalog.findBySkill('Smithing')
            .filter((a) => a.family !== 'quest' && a.trust !== 'experimental')
            .filter((a) => (typeof a.config?.requiredLevel === 'number' ? a.config.requiredLevel : 1) <= 1)
            .map((a) => a.baselineRate.skillXpPerTick?.Smithing ?? a.baselineRate.xpPerTick)
            .filter((x) => x > 0);
        expect(levelOneRates.length).toBeGreaterThan(0);
        expect(hoursTo(99)).toBeGreaterThanOrEqual(levelToXp(2) / Math.max(...levelOneRates) / TICKS_PER_HOUR);
        expect(hoursTo(99)).toBeGreaterThan(hoursTo(30));
    });

    test('DemandEngine propagates finite multi-hop supply-chain demands when intermediate items have GE sell=0 and 0 fleet stock', () => {
        const catalog = defaultActivityCatalog();
        const heroHelper = makeAccount('HeroHelper', {
            role: 'helper',
            quests: { hero: 'complete' },
            bank: { items: {}, observedAt: NOW - 1000, trusted: true },
        });
        const snap = makeSnapshot({ HeroHelper: heroHelper });

        const campaign: Campaign = {
            id: 'campaign:rocksolid',
            account: 'rocksolid',
            protectedClock: true,
            board: 'Defence',
            state: 'staging',
            weight: 1.0,
            stagingHolder: 'HeroHelper',
            rehearsalProof: null,
            hiscoreMargin: null,
            requiredSupplies: [
                { itemId: 2552, itemName: 'Ring of dueling(8)', count: 2, stage: 'Defence' },
                { itemId: 1712, itemName: 'Amulet of glory(4)', count: 1, stage: 'Defence' },
                { itemId: 1319, itemName: 'Rune 2h sword', count: 1, stage: 'Defence' },
            ],
        };

        const engine = createDemandEngine({
            catalog,
            campaigns: [campaign],
            missions: [],
            goalWeights: { gear_collection: 0 },
        });

        // Without marketQuotes, legacy behavior omits synthetic supply_chain demands.
        expect(engine.activeDemands(snap).some((d) => d.id.startsWith('goal:supply_chain:'))).toBe(false);

        const quotes = {
            2552: { ask: 50000, sell: 0, trades: 0 },
            1639: { ask: null, sell: 0, trades: 0 },
            1605: { ask: 2000, sell: 50, trades: 1 },
            2357: { ask: 400, sell: 500, trades: 10 },
            1712: { ask: 4000000, sell: 0, trades: 0 },
            1704: { ask: 3000000, sell: 0, trades: 0 },
            1702: { ask: null, sell: 0, trades: 0 },
            1683: { ask: null, sell: 0, trades: 0 },
            1615: { ask: null, sell: 0, trades: 0 },
            1631: { ask: 1000000, sell: 20, trades: 5 },
            1759: { ask: 250, sell: 100, trades: 5 },
            1319: { ask: null, sell: 0, trades: 0 },
            2363: { ask: null, sell: 0, trades: 0 },
            451: { ask: null, sell: 0, trades: 0 },
            453: { ask: 449, sell: 1000, trades: 10 },
        };
        const demands = engine.activeDemands(snap, { marketQuotes: quotes });
        const byItem = new Map(
            demands
                .filter((d) => d.id.startsWith('goal:supply_chain:') && d.target.kind === 'item')
                .map((d) => [(d.target as { itemId: number }).itemId, d]),
        );

        // Multi-hop intermediates propagate with exact finite shortfalls and stop before GE-stocked leaves.
        expect(byItem.get(1639)?.remaining).toBe(2);   // Emerald ring for 2x Ring of dueling(8)
        expect(byItem.get(1704)?.remaining).toBe(1);   // Amulet of glory (uncharged)
        expect(byItem.get(1702)?.remaining).toBe(1);   // Dragonstone amulet (strung)
        expect(byItem.get(1683)?.remaining).toBe(1);   // Dragonstone amulet (unstrung)
        expect(byItem.get(1615)?.remaining).toBe(1);   // Dragonstone (cut)
        expect(byItem.get(2363)?.remaining).toBe(3);   // Runite bars (3x for 1x Rune 2h sword)
        expect(byItem.has(1605)).toBe(false);          // Emerald has GE sell=50
        expect(byItem.has(2357)).toBe(false);          // Gold bar has GE sell=500
        expect(byItem.has(1631)).toBe(false);          // Uncut dragonstone has GE sell=20
        expect(byItem.get(451)?.remaining).toBe(3);    // Runite ore propagates via gather:mining-heroes-runite

        // Once 2x Runite bar is already held by HeroHelper, remaining shrinks to 1.
        const stockedHero = makeAccount('HeroHelper', {
            role: 'helper',
            quests: { hero: 'complete' },
            bank: { items: { 2363: 2 }, observedAt: NOW - 1000, trusted: true },
        });
        const stockedDemands = engine.activeDemands(makeSnapshot({ HeroHelper: stockedHero }), { marketQuotes: quotes });
        const barDemand = stockedDemands.find((d) => d.id === 'goal:supply_chain:2363');
        expect(barDemand?.fulfilled).toBe(2);
        expect(barDemand?.remaining).toBe(1);
    });

    test('ready-campaign critical-path finishing tier separates small <=25 shortfalls across supply_chain hops ahead of bulk staging', () => {
        const catalog = defaultActivityCatalog();
        const readyRockSolid: Campaign = {
            id: 'campaign:rocksolid',
            account: 'rocksolid',
            protectedClock: true,
            board: 'Defence',
            requiredSupplies: [{ itemId: 1319, itemName: 'Rune 2h sword', count: 1, stage: 'Defence' }],
            stagingHolder: null,
            rehearsalProof: { verified: true, ticks: 1800, contextSha256: 'abc', verifiedAt: NOW - 1000, reportPath: 'r.json' },
            hiscoreMargin: { board: 'Defence', rivalTicks: 2600, ourTicks: 1800, marginTicks: 800, marginRatio: 0.3, meetsMargin: true, checkedAt: NOW - 1000 },
            state: 'ready',
            weight: 1.0,
        };
        const bulkHaggis: Campaign = {
            id: 'campaign:haggis',
            account: 'haggis',
            protectedClock: true,
            board: 'Overall',
            requiredSupplies: [{ itemId: 2363, itemName: 'Runite bar', count: 150, stage: 'Overall' }],
            stagingHolder: null,
            rehearsalProof: null,
            hiscoreMargin: null,
            state: 'staging',
            weight: 1.0,
        };
        const engine = createDemandEngine({ catalog, campaigns: [readyRockSolid, bulkHaggis] });
        const quotes: MarketQuotesMap = {
            1319: { ask: 50_000, sell: 0, trades: 0 },
            2363: { ask: 15_000, sell: 0, trades: 0 },
            451: { ask: 12_000, sell: 0, trades: 0 },
            453: { ask: 150, sell: 1000, trades: 100 },
        };
        const snap = makeSnapshot({ HeroHelper: makeAccount('HeroHelper', { role: 'helper', quests: { hero: 'complete' } }) });
        const demands = engine.activeDemands(snap, { marketQuotes: quotes });
        const readyOre = demands.find((d) => d.id === 'goal:supply_chain:ready:451');
        const bulkOre = demands.find((d) => d.id === 'goal:supply_chain:451');
        expect(readyOre?.remaining).toBe(3);
        expect(bulkOre?.remaining).toBe(150);
        expect(readyOre!.valuePerHour ?? 0).toBeGreaterThan(bulkOre!.valuePerHour ?? 0);
    });
});

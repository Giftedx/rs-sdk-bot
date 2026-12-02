import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginSessionAttempt } from '../../core/src/session-lifecycle';
import {
    classifyRawWorkerExit,
    createDemandEngine,
    defaultActivityCatalog,
    DEFAULT_LIVE_SERVER,
    isFleetWideDefect,
    loadWorldSnapshot,
    OutcomeClassifier,
    planAccount,
    xpForLevel,
    type AccountState,
    type ActivityDefinition,
    type DefectRecord,
    type GoalDemand,
    type WorldSnapshot,
} from '../src/index';

const NOW = 1_800_000_000_000;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function makeAccount(overrides: Partial<AccountState> = {}): AccountState {
    return {
        name: 'OptBot',
        side: 'local',
        role: 'helper',
        protectedClock: false,
        lifecycle: 'idle',
        skills: {
            Attack: { level: 40, xp: xpForLevel(40) },
            Strength: { level: 40, xp: xpForLevel(40) },
            Defence: { level: 40, xp: xpForLevel(40) },
            Hitpoints: { level: 40, xp: xpForLevel(40) },
            Runecraft: { level: 1, xp: 0 },
            Mining: { level: 40, xp: xpForLevel(40) },
        },
        quests: {},
        pos: { x: 3185, z: 3436, level: 0 },
        inventory: {},
        equipment: {},
        bank: { items: { 995: 50_000 }, observedAt: NOW - 10_000, trusted: true },
        ...overrides,
    };
}

function makeSnapshot(accounts: Record<string, AccountState>, overrides: Partial<WorldSnapshot> = {}): WorldSnapshot {
    return {
        schemaVersion: 1,
        at: NOW,
        server: 'http://localhost:8888',
        side: 'local',
        accounts,
        reserves: {},
        globalReserves: {},
        activeTransfers: [],
        marketCooldowns: {},
        ...overrides,
    };
}

// The snapshot loader reads FLEET_SIDE; pin it to the default side so ambient env cannot change results.
let savedFleetSide: string | undefined;

beforeEach(() => {
    savedFleetSide = process.env.FLEET_SIDE;
    delete process.env.FLEET_SIDE;
});

afterEach(() => {
    if (savedFleetSide === undefined) delete process.env.FLEET_SIDE;
    else process.env.FLEET_SIDE = savedFleetSide;
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('OPT-007 / OPT-008 / OPT-011 Brain optimizations', () => {
    test('OPT-007: catalog sets runemysteries and maxSkillLevel on runecraft activities and planner skips workerPreflight-blocked candidate', () => {
        const catalog = defaultActivityCatalog();
        const bankCraft = catalog.require('runecraft:runecraft-bank-craft');
        const supply = catalog.require('runecraft:runecraft-supply');
        expect(bankCraft.config?.requiredQuests).toEqual(['runemysteries']);
        expect(supply.config?.maxSkillLevel).toEqual({ Runecraft: 20 });

        const blockedAct: ActivityDefinition = {
            ...supply,
            id: 'runecraft:test-high-rc-supply',
            baselineRate: { xpPerTick: 999, unitsPerTick: 1, gpPerTick: 0, setupTicks: 10, minBatchUnits: 1, confidence: 'live' },
        };
        const fallbackAct: ActivityDefinition = {
            ...catalog.require('gather:mining-ore'),
            id: 'gather:mining-ore',
            skills: ['Mining', 'Runecraft'],
            baselineRate: { xpPerTick: 50, unitsPerTick: 0.2, gpPerTick: 10, setupTicks: 20, minBatchUnits: 10, confidence: 'live' },
        };
        const highRcAcct = makeAccount({
            skills: {
                ...makeAccount().skills,
                Runecraft: { level: 25, xp: xpForLevel(25) },
                Mining: { level: 40, xp: xpForLevel(40) },
            },
            quests: { runemysteries: 'complete' },
        });
        const demand: GoalDemand = {
            id: 'd:rc',
            goalKind: 'specialist_prep',
            valueScore: 100,
            priorityWeight: 1,
            active: true,
            target: { kind: 'skill', skill: 'Runecraft', targetLevel: 50, account: 'OptBot' },
            fulfilled: 0,
            remaining: xpForLevel(50) - xpForLevel(25),
        };
        const plan = planAccount(highRcAcct, {
            world: makeSnapshot({ OptBot: highRcAcct }),
            activities: [blockedAct, fallbackAct],
            demands: [demand],
        });
        expect(plan.steps.some((s) => 'activityId' in s && s.activityId === 'gather:mining-ore')).toBe(true);
        expect(plan.steps.some((s) => 'activityId' in s && s.activityId === blockedAct.id)).toBe(false);
    });

    test('OPT-008: classifyRawWorkerExit returns target_met on RESULT ok even with non-zero exitCode/teardown text', () => {
        const out = classifyRawWorkerExit({
            activityId: 'gather:fishing-shrimps',
            account: 'OptBot',
            exitCode: 1,
            error: 'timeout closing socket',
            status: 'RESULT ok boughtTotal=0 stop=none ticks=42',
            ticksElapsed: 42,
        });
        expect(out.kind).toBe('target_met');
    });

    test('OPT-008: quest defects isolate per-account, lift on workerRelease change, and exit_unknown never quarantines fleet-wide', () => {
        const qDefect: DefectRecord = {
            id: 'def-q1',
            activityId: 'quest:dragon',
            faultSignature: 'quest:dragon:blocked',
            outcomeKind: 'worker_defect',
            account: 'BotA',
            observedAt: NOW - 1_000,
            quarantinedAt: NOW - 1_000,
            expiresAt: NOW + 600_000,
            quarantined: true,
            count: 3,
            logPath: '',
            detail: 'quest blocked',
            workerRelease: 'rel-1',
        };
        expect(isFleetWideDefect(qDefect)).toBe(false);

        const exitUnknownDefect: DefectRecord = {
            id: 'def-u1',
            activityId: 'gather:mining-ore',
            faultSignature: 'gather:mining-ore:exit_unknown',
            outcomeKind: 'worker_defect',
            account: 'BotA',
            observedAt: NOW - 1_000,
            quarantinedAt: NOW - 1_000,
            expiresAt: NOW + 600_000,
            quarantined: true,
            count: 4,
            logPath: '',
            detail: 'exit_unknown',
        };
        expect(isFleetWideDefect(exitUnknownDefect)).toBe(false);

        const dir = makeTempDir('opt-classifier-');
        const classifier = new OutcomeClassifier({ filePath: join(dir, 'defects.json'), persist: true });
        classifier.applyOutcome(
            {
                kind: 'worker_defect',
                activityId: 'quest:dragon',
                account: 'BotA',
                ticksElapsed: 5,
                durationMs: 2_000,
                faultSignature: 'quest:dragon:blocked',
            },
            { now: NOW, workerRelease: 'rel-1', workerEntries: ['scripts/aio-quester.ts'] },
        );
        const lifted = classifier.liftChangedReleaseHolds(
            () => 'rel-2',
            NOW + 1_000,
            () => ['scripts/aio-quester.ts'],
        );
        expect(lifted.length).toBeGreaterThanOrEqual(1);
        expect(lifted[0]!.quarantined).toBe(false);
    });

    test('OPT-008: snapshot preserves offline bank.trusted across clean non-banking session and hub bank clears location_stranded hold', () => {
        const root = makeTempDir('opt-snapshot-');
        const live = join(root, '.practice', 'live');
        mkdirSync(join(live, 'status'), { recursive: true });
        mkdirSync(join(live, 'fleet-data', 'fleet'), { recursive: true });
        writeFileSync(
            join(live, 'fleet-data', 'fleet', 'owners.json'),
            JSON.stringify({ accounts: { CleanBot: { side: 'local', server: DEFAULT_LIVE_SERVER } } }),
        );
        const attempt = beginSessionAttempt(
            { account: 'CleanBot', server: DEFAULT_LIVE_SERVER },
            { root: join(live, 'session-lifecycle'), now: () => NOW - 30_000 },
        );
        attempt.record('ready');
        attempt.record('ended', 'logged-out');
        writeFileSync(
            join(live, 'status', 'CleanBot.json'),
            JSON.stringify({
                name: 'CleanBot',
                server: DEFAULT_LIVE_SERVER,
                at: NOW - 5_000,
                started: NOW - 30_000,
                loggedIn: false,
                pos: { x: 3185, z: 3436, level: 0 },
                skills: [{ name: 'Attack', level: 40, xp: xpForLevel(40) }],
                quests: [],
                inventory: [],
                bank: [{ id: 995, name: 'Coins', count: 12_345 }],
                bankAt: NOW - 60_000,
                sessionAttemptId: attempt.attemptId,
                result: 'RESULT ok finished gather ticks=30',
            }),
        );
        writeFileSync(
            join(live, 'session-attempts.json'),
            JSON.stringify({
                CleanBot: {
                    at: NOW - 30_000,
                    attemptId: attempt.attemptId,
                    activityId: 'gather:woodcutting-oak',
                    resultAt: NOW - 5_000,
                    status: 'ok',
                },
            }),
        );
        const snap = loadWorldSnapshot({
            root,
            now: NOW,
            server: DEFAULT_LIVE_SERVER,
            holdsByAccount: new Map([
                [
                    'cleanbot',
                    [{
                        kind: 'maintenance',
                        key: 'location_stranded',
                        reason: 'location_stranded: stuck earlier',
                        createdAt: NOW - 20_000,
                        expiresAt: NOW + 60_000,
                    }],
                ],
            ]),
        });
        const bot = snap.accounts.cleanbot!;
        expect(bot.bank.trusted).toBe(true);
        expect(bot.bank.items[995]).toBe(12_345);
        expect(bot.systemHolds ?? []).toEqual([]);

        const plan = planAccount(
            {
                ...bot,
                systemHolds: [{
                    kind: 'maintenance',
                    key: 'location_stranded',
                    reason: 'location_stranded: stuck earlier',
                    createdAt: NOW - 20_000,
                    expiresAt: NOW + 60_000,
                }],
            },
            {
                world: snap,
                activities: defaultActivityCatalog().list(),
                demands: [
                    {
                        id: 'd:wc',
                        goalKind: 'specialist_prep',
                        valueScore: 50,
                        priorityWeight: 1,
                        active: true,
                        target: { kind: 'skill', skill: 'Woodcutting', targetLevel: 15, account: 'CleanBot' },
                        fulfilled: 0,
                        remaining: xpForLevel(15),
                    },
                ],
            },
        );
        expect(plan.idleReason ?? '').not.toContain('location_stranded');
    });

    test('OPT-011: catalog fighter output drops match Rev-289 rates and feathers route to NPC shops not chickens', () => {
        const catalog = defaultActivityCatalog();
        const outRate = (actId: string, itemId: number) =>
            catalog.require(actId).outputs?.find((o) => o.itemId === itemId)?.countPerUnit;

        expect(outRate('combat:chicken', 314)).toBe(5);
        expect(outRate('combat:druid', 231)).toBeCloseTo(1 / 128, 8);
        expect(outRate('combat:druid', 563)).toBeCloseTo(14 / 128, 8);
        expect(outRate('combat:druid', 561)).toBeCloseTo(3 / 128, 8);
        expect(outRate('combat:wizard', 1444)).toBeCloseTo(3 / 128, 8);
        expect(outRate('combat:fire-giant', 1333)).toBeCloseTo(1 / 128, 8);

        const acct = makeAccount({ bank: { items: { 995: 50_000 }, observedAt: NOW - 5_000, trusted: true } });
        const snap = makeSnapshot({ OptBot: acct });
        const featherDemand: GoalDemand = {
            id: 'd:feathers',
            goalKind: 'main_supply',
            valueScore: 100,
            priorityWeight: 1,
            active: true,
            target: { kind: 'item', itemId: 314, itemName: 'Feather', count: 1000 },
            fulfilled: 0,
            remaining: 1000,
        };
        const demandEngine = createDemandEngine({ catalog });
        const estHours = demandEngine.estimateEndToEndHours(featherDemand, snap);
        expect(estHours).toBeLessThan(0.08);

        const plan = planAccount(acct, {
            world: snap,
            activities: catalog.list(),
            demands: [featherDemand],
        });
        expect(plan.steps.some((s) => s.stepKind === 'work' && s.activityId === 'market:shop-buy')).toBe(true);
        expect(plan.steps.some((s) => s.stepKind === 'work' && s.activityId === 'combat:chicken')).toBe(false);
    });
});

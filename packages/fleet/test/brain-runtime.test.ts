import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    HUB_BANKER_LOCATIONS,
    validateFleetPlan,
    validateFleetState,
    type ActivityDefinition,
    type FleetPlan,
    type TransferOrder,
    type WorldSnapshot,
} from '../../brain/src/contracts';
import { createActivityCatalog, defaultActivityCatalog, type ActivityCatalog } from '../../brain/src/catalog';
import { createRateStore } from '../../brain/src/rate-store';
import { OutcomeClassifier } from '../../brain/src/outcome-classifier';
import { PVP_DEATH_SCHEMA } from '../../core/src/pvp-deaths';
import { validOrder } from '../../core/src/fleet-trade-settlement';
import { MARKET_CACHE_MS, writeMarketCache } from '../../core/src/market-cache';
import { fleetStateFile, liveRoot, liveStatusDir, operatorCommandsDir, practiceRoot } from '../../core/src/practice-paths';
import {
    activityWorkerEntries,
    applyActivityOverridesToPlan,
    captureRunBaseline,
    extractWorkerOutcomeInput,
    gateHeldRunEnd,
    isSafeOperatorCommandId,
    listDeadAccounts,
    materializeBrainTransferOrders,
    queueBatchClearDead,
    readAccountOverrides,
    recordWorkerOutcome,
    runBrainCycle,
    writeAccountOverrides,
} from '../src/brain-runtime';
import { InfraCircuitBreaker } from '../src/infra-circuit-breaker';

describe('activityWorkerEntries', () => {
    // A hold saved without entry files takes the entries of its activity's job for the release check.
    test('a fight and a quest take the entry files of their jobs; an unknown activity takes none', () => {
        const repo = join(import.meta.dir, '..', '..', '..');
        const entriesOf = activityWorkerEntries(defaultActivityCatalog(repo), repo);
        expect(entriesOf('combat:cow')).toEqual(['scripts/aio-fighter.ts']);
        expect(entriesOf('quest:druid')).toEqual(['scripts/aio-quester.ts']);
        expect(entriesOf('combat:no-such-target')).toBeUndefined();
    });
});

const tempRoots: string[] = [];

function makeTempRoot(): string {
    const dir = mkdtempSync(join(tmpdir(), 'brain-runtime-'));
    tempRoots.push(dir);
    mkdirSync(join(dir, 'fleet'), { recursive: true });
    writeFileSync(
        join(dir, 'fleet', 'owners.json'),
        JSON.stringify({ accounts: { AlphaBot: { side: 'local', server: 'rs-sdk-demo.fly.dev' } } }, null, 2),
    );
    writeFileSync(
        join(dir, 'swarm.json'),
        JSON.stringify({ maxBots: 4, minFreeGB: 4, jobs: [] }, null, 2),
    );
    return dir;
}

afterEach(() => {
    for (const dir of tempRoots.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('packages/fleet/src/brain-runtime', () => {
    test('gateHeldRunEnd: release holds and stop-file ends are not activity outcomes; a refusal before a stop still is', () => {
        expect(gateHeldRunEnd('release-paused after 1 runs', 'RESULT fail Error: no worker progress: release peer state unknown; verify offline before rollout')).toBe(true);
        expect(gateHeldRunEnd('gave-up after 21 runs', 'RESULT fail Error: no worker progress: release peer state unknown; verify offline before rollout')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail stop file chain rounds=1 ok=0 failed=1')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail live admission paused by stop file chain rounds=1 ok=0 failed=1')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail stop file ticks=1200 picks=80 fails=2')).toBe(true);
        expect(gateHeldRunEnd('stopped after 0 runs', undefined)).toBe(true);
        // Live quarantines that were only a gate: a login refusal with its "login: " prefix, a held claim, and a
        // stop that the worker names in its own words.
        expect(gateHeldRunEnd('gave-up after 21 runs', 'RESULT fail login: Error: no worker progress: release peer state unknown; verify offline before rollout chain rounds=1 ok=0 failed=1')).toBe(true);
        expect(gateHeldRunEnd('gave-up after 3 runs', 'RESULT fail login: Error: fleet account claim held by swarm')).toBe(true);
        expect(gateHeldRunEnd('blocked after 2 runs', 'RESULT fail Error: fleet trade claim held for order xfer-1795716352592-1')).toBe(true);
        expect(gateHeldRunEnd('blocked after 2 runs', 'RESULT fail fleet account claim held by swarm chain rounds=1 ok=0 failed=1')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail Error: cargo stopped')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail {"ok":false,"recipe":"brew:3doseprayerrestore","made":0,"failure":"production session stopped"}')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail magic-order stop requested level=15 target=56 casts=11 spent=0 chain rounds=1 ok=0 failed=1')).toBe(true);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail Error: smelt travel to Al Kharid bank failed: walk to 3269,3167,0: Error: smelt original session/input owner/life/stop unavailable')).toBe(true);
        // The swarm stop aborts a route signal: a run that crafted 1053 earth runes ended with the abort as its failure.
        const aborted = 'RESULT fail ok=false mode=craft talismansReady=0 crafted=1053 failure=Error: earth production route: {"ok":false,"reason":"aborted","detail":"AbortError: The operation was aborted.","ticks":40}';
        expect(gateHeldRunEnd('stopped after 1 runs', aborted)).toBe(true);
        expect(gateHeldRunEnd('gave-up after 2 runs', aborted)).toBe(false);
        expect(gateHeldRunEnd('blocked after 2 runs', 'RESULT fail Error: cargo stopped')).toBe(false);
        expect(gateHeldRunEnd('stopped after 1 runs', 'RESULT fail smith refused: integer CAP>=1, PRODUCT_ID, MAX_MAKE>=1 and BAR_RESERVE>=0 required chain rounds=1 ok=0 failed=1')).toBe(false);
        expect(gateHeldRunEnd('blocked after 2 runs', 'RESULT fail Error: account, native spell and NPC ID required')).toBe(false);
        expect(gateHeldRunEnd('gave-up after 21 runs', 'RESULT fail feathers=2000 gained=0 kills=0 idle=0 ticks=2')).toBe(false);
        expect(gateHeldRunEnd('done after 1 runs', 'RESULT ok level=99')).toBe(false);
    });

    test('a failed run names its defect by its RESULT text, not by the supervisor end reason', () => {
        const root = makeTempRoot();
        const startedAt = 1_700_000_500_000;
        const raw = extractWorkerOutcomeInput({
            root, account: 'AlphaBot', activityId: 'bank-artisan:skill:smithing:bronze_arrowheads', server: 'rs-sdk-demo.fly.dev',
            startedAt, finishedAt: startedAt + 5_000, exitCode: 1, endReason: 'stopped after 1 runs', successful: false,
            lastResultLine: 'RESULT fail smith refused: integer CAP>=1, PRODUCT_ID, MAX_MAKE>=1 and BAR_RESERVE>=0 required chain rounds=1 ok=0 failed=1',
            logPath: join(practiceRoot(root), 'logs', 'AlphaBot.log'),
        });
        expect(raw.detail).toContain('smith refused');
        const catalog = createActivityCatalog();
        const classifier = new OutcomeClassifier({ rateStore: createRateStore({ catalog, root }), root });
        const res = classifier.classifyAndApplyRaw(raw, { now: startedAt + 5_000, domain: 'live' });
        expect(res.outcome.kind).toBe('worker_defect');
        if (res.outcome.kind !== 'worker_defect') throw Error('unreachable');
        expect(res.outcome.faultSignature).toStartWith('RESULT fail smith refused');
        expect(res.outcome.faultSignature).not.toContain('stopped after');
        const ok = extractWorkerOutcomeInput({
            root, account: 'AlphaBot', activityId: 'gather:thieving-knights', server: 'rs-sdk-demo.fly.dev',
            startedAt, finishedAt: startedAt + 5_000, exitCode: 0, endReason: 'done after 1 runs', successful: true,
            lastResultLine: 'RESULT ok level=99', logPath: join(practiceRoot(root), 'logs', 'AlphaBot.log'),
        });
        expect(ok.detail).toBeUndefined();
    });

    test('a shop run that exits 0 with nothing bought cools down its own shop for the item, so the next plan takes another source', () => {
        const root = makeTempRoot();
        const startedAt = 1_700_000_500_000;
        const raw = extractWorkerOutcomeInput({
            root, account: 'AlphaBot', activityId: 'market:shop-buy', server: 'rs-sdk-demo.fly.dev',
            startedAt, finishedAt: startedAt + 30_000, exitCode: 0, endReason: 'done after 1 runs', successful: true,
            lastResultLine: 'RESULT ok ticks=72 boughtTotal=0 bankedTotal=0 bankTrips=2 shopTrips=1 coinsLeft=1066 spentTotal=0 maxItems=1 stop=stock-wait targetMet=0',
            logPath: join(practiceRoot(root), 'logs', 'AlphaBot.log'), marketItemId: 1621, marketVenue: 'shop:gemshop2',
        });
        expect(raw).toMatchObject({ marketItemId: 1621, marketVenue: 'shop:gemshop2' });
        const catalog = createActivityCatalog();
        const classifier = new OutcomeClassifier({ rateStore: createRateStore({ catalog, root }), root });
        const res = classifier.classifyAndApplyRaw(raw, { now: startedAt + 30_000, domain: 'live' });
        expect(res.outcome).toMatchObject({ kind: 'market_unavailable', itemId: 1621, venue: 'shop:gemshop2' });
        expect(Object.keys(classifier.activeMarketCooldowns(startedAt + 31_000))).toEqual(['1621:shop:gemshop2']);
        // A shop run that bought part of the order passes and names no venue.
        const partial = extractWorkerOutcomeInput({
            root, account: 'AlphaBot', activityId: 'market:shop-buy', server: 'rs-sdk-demo.fly.dev',
            startedAt, finishedAt: startedAt + 30_000, exitCode: 0, endReason: 'done after 1 runs', successful: true,
            lastResultLine: 'RESULT ok ticks=385 boughtTotal=53 bankedTotal=53 stop=stock-wait targetMet=0',
            logPath: join(practiceRoot(root), 'logs', 'AlphaBot.log'), marketItemId: 44, marketVenue: 'shop:rangeshop',
        });
        expect(partial.marketItemId).toBeUndefined();
    });

    test('a brain cycle lifts a repeat-fault hold whose worker release changed', () => {
        const root = makeTempRoot();
        const now = 1_700_000_100_000;
        const catalog = createActivityCatalog();
        const classifier = new OutcomeClassifier({ rateStore: createRateStore({ catalog, root }), root });
        const detail = 'RESULT fail quest-sweep tree missing 2434:2 (unsold; others in shops)';
        for (const [i, account] of ['AlphaBot', 'BetaBot', 'GammaBot'].entries()) {
            classifier.classifyAndApplyRaw(
                { activityId: 'quest:tree', account, exitCode: 1, status: 'fail', reason: 'gave-up after 1 runs', detail, durationMs: 20_000 },
                { now: now - 1_000 + i, workerRelease: 'rel-a', workerEntries: ['scripts/aio-quester.ts'] },
            );
        }
        const cycle = (release: string) => runBrainCycle({ root, fleetDir: join(root, 'fleet'), now, side: 'local', maxBots: 4, marketQuotes: {}, classifier, releaseOf: () => release });
        cycle('rel-a');
        expect(classifier.quarantinedDefects(now).map((d) => d.activityId)).toEqual(['quest:tree']);
        cycle('rel-b');
        expect(classifier.quarantinedDefects(now)).toEqual([]);
    });

    test('runs an offline Brain cycle and publishes a valid FleetState file', () => {
        const root = makeTempRoot();
        const now = 1_700_000_100_000;
        const result = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now,
            side: 'local',
            maxBots: 4,
            marketQuotes: {},
        });

        expect(validateFleetState(result.fleetState)).toEqual([]);
        expect(existsSync(fleetStateFile(root))).toBe(true);
        const persisted = JSON.parse(readFileSync(fleetStateFile(root), 'utf8'));
        expect(persisted.schemaVersion).toBe(1);
        expect(persisted.side).toBe('local');
        expect(persisted.emittedAt).toBe(now);
        expect(persisted.accounts.alphabot).toBeDefined();
        expect(persisted.accounts.alphabot.name).toBe('AlphaBot');
    });

    test('applies pause/resume, override_account, set_campaign_state, clear_defect, and idempotent replay', () => {
        const root = makeTempRoot();
        const now = 1_700_000_200_000;
        const cmdDir = operatorCommandsDir(root);
        mkdirSync(cmdDir, { recursive: true });

        // First pause AlphaBot via operator command.
        const pauseCmd = {
            schemaVersion: 1,
            id: 'cmd-pause-1',
            issuedAt: now,
            issuedBy: 'operator',
            kind: 'pause_account',
            account: 'AlphaBot',
            reason: 'manual audit',
        };
        writeFileSync(join(cmdDir, '001-pause.json'), JSON.stringify(pauseCmd));

        // Seed a quarantined worker_defect so clear_defect has a real defect to clear.
        recordWorkerOutcome({
            root,
            now: now - 1000,
            raw: {
                activityId: 'skiller:fishing:cage',
                account: 'AlphaBot',
                status: 'fail',
                error: 'boom',
            },
        });

        // Add clear_defect + override_account + set_campaign_state commands.
        writeFileSync(
            join(cmdDir, '002-clear-defect.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-clear-defect-1',
                issuedAt: now + 1,
                issuedBy: 'operator',
                kind: 'clear_defect',
                activityId: 'skiller:fishing:cage',
            }),
        );
        writeFileSync(
            join(cmdDir, '003-override.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-override-1',
                issuedAt: now + 2,
                issuedBy: 'operator',
                kind: 'override_account',
                account: 'AlphaBot',
                activityId: 'skiller:woodcutting:yews',
                role: 'helper',
                expiresAt: now + 3_600_000,
            }),
        );
        writeFileSync(
            join(cmdDir, '004-campaign.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-campaign-1',
                issuedAt: now + 3,
                issuedBy: 'operator',
                kind: 'set_campaign_state',
                campaignId: 'campaign:haggis',
                state: 'paused',
            }),
        );

        const firstRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 10,
            side: 'local',
            marketQuotes: {},
        });

        expect(firstRun.fleetState.accounts.alphabot?.lifecycle).toBe('paused_owner');
        expect(firstRun.fleetState.accounts.alphabot?.role).toBe('helper');
        expect(existsSync(join(practiceRoot(root), 'stop-AlphaBot'))).toBe(true);
        expect(existsSync(join(cmdDir, 'applied', 'cmd-pause-1.json'))).toBe(true);
        expect(firstRun.fleetState.quarantinedDefects).toEqual([]);
        const campaignHaggis = firstRun.fleetState.campaigns.find((c) => c.id === 'campaign:haggis');
        expect(campaignHaggis?.state).toBe('paused');
        expect(readAccountOverrides(root, now + 10).alphabot?.activityId).toBe('skiller:woodcutting:yews');

        // Duplicate command replay with same id must be ignored cleanly, while resume_account unpauses.
        writeFileSync(join(cmdDir, '005-dup-pause.json'), JSON.stringify(pauseCmd));
        writeFileSync(
            join(cmdDir, '006-resume.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-resume-1',
                issuedAt: now + 20,
                issuedBy: 'operator',
                kind: 'resume_account',
                account: 'AlphaBot',
            }),
        );

        const secondRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 30,
            side: 'local',
            marketQuotes: {},
        });

        expect(secondRun.appliedCommands.find((c) => c.id === 'cmd-pause-1')?.duplicate).toBe(true);
        expect(existsSync(join(practiceRoot(root), 'stop-AlphaBot'))).toBe(false);
        expect(secondRun.fleetState.accounts.alphabot?.lifecycle).not.toBe('paused_owner');
        expect(existsSync(join(liveRoot(root), 'fleet-state.json'))).toBe(true);
    });

    test('extractWorkerOutcomeInput captures live ticks/xp/units/coins for RateStore and avoids false defect quarantine', () => {
        const root = makeTempRoot();
        const statusDir = liveStatusDir(root);
        mkdirSync(statusDir, { recursive: true });
        const startedAt = 1_700_000_500_000;

        // Pre-run status
        writeFileSync(
            join(statusDir, 'AlphaBot.json'),
            JSON.stringify({
                name: 'AlphaBot',
                server: 'rs-sdk-demo.fly.dev',
                at: startedAt - 10_000,
                started: startedAt - 60_000,
                tick: 100,
                skills: [{ name: 'Thieving', level: 55, xp: 170_000 }],
                inventory: [{ id: 995, count: 1000 }],
                bank: [{ id: 995, count: 5000 }],
                bankAt: startedAt - 12_000,
                result: 'ok done',
            }),
        );

        const baseline = captureRunBaseline(root, 'AlphaBot', 'rs-sdk-demo.fly.dev');
        expect(baseline).not.toBeNull();
        expect(baseline!.coins).toBe(6000);

        // Post-run status with real XP, units, coins, and missing_supply RESULT
        writeFileSync(
            join(statusDir, 'AlphaBot.json'),
            JSON.stringify({
                name: 'AlphaBot',
                server: 'rs-sdk-demo.fly.dev',
                at: startedAt + 30_000,
                started: startedAt,
                tick: 400,
                pos: { x: 2662, z: 3305, level: 0 },
                skills: [{ name: 'Thieving', level: 56, xp: 190_000 }],
                inventory: [{ id: 995, count: 8000 }],
                bank: [{ id: 995, count: 5000 }],
                bankAt: startedAt + 25_000,
                counters: { output: 140 },
                result: 'fail missing_supply item=385 required=20',
            }),
        );

        const raw = extractWorkerOutcomeInput({
            root,
            account: 'AlphaBot',
            activityId: 'gather:thieving-knights',
            server: 'rs-sdk-demo.fly.dev',
            startedAt,
            finishedAt: startedAt + 31_000,
            exitCode: 1,
            endReason: 'fail missing_supply',
            successful: false,
            lastResultLine: 'RESULT fail missing_supply item=385 required=20',
            logPath: join(practiceRoot(root), 'logs', 'AlphaBot.log'),
            baseline,
        });

        expect(raw.ticksElapsed).toBe(400);
        expect(raw.xpGained).toEqual({ Thieving: 20_000 });
        expect(raw.unitsCompleted).toBe(140);
        expect(raw.coinsDelta).toBe(7000);
        expect(raw.pos).toEqual({ x: 2662, z: 3305, level: 0 });
        expect(raw.stdout).toContain('missing_supply');
        expect(raw.logPath).toContain('AlphaBot.log');

        const catalog = createActivityCatalog();
        const rateStore = createRateStore({ catalog, root, minSamplesToOverride: 1, minTicksToOverride: 300 });
        const classifier = new OutcomeClassifier({ rateStore, root });

        // First classify a successful run so RateStore records a live sample
        const okRaw = { ...raw, exitCode: 0, status: 'ok', reason: 'done', stdout: 'RESULT ok done', detail: undefined };
        const okRes = classifier.classifyAndApplyRaw(okRaw, { now: startedAt + 31_000, domain: 'live' });
        expect(okRes.outcome.kind).toBe('target_met');
        expect(okRes.recordedRateSample?.ticksElapsed).toBe(400);
        expect(rateStore.hasOverride('gather:thieving-knights')).toBe(true);
        expect(rateStore.estimate('gather:thieving-knights').confidence).toBe('live');

        // Missing-supply result classifies as missing_supply, NOT quarantined worker_defect
        const supplyRes = classifier.classifyAndApplyRaw(raw, { now: startedAt + 32_000, domain: 'live' });
        expect(supplyRes.outcome.kind).toBe('missing_supply');
        expect(classifier.quarantinedDefects(startedAt + 32_000)).toEqual([]);
    });

    test('materializeBrainTransferOrders writes validOrder JSONs and deduplicates active pair+item transfers', () => {
        const root = makeTempRoot();
        const fleetDir = join(root, 'fleet');
        const now = 1_700_000_600_000;
        const world: WorldSnapshot = {
            schemaVersion: 1,
            at: now,
            side: 'local',
            server: 'rs-sdk-demo.fly.dev',
            accounts: {
                alphabot: {
                    name: 'AlphaBot',
                    side: 'local',
                    role: 'helper',
                    protectedClock: false,
                    lifecycle: 'idle',
                    skills: {},
                    quests: {},
                    pos: { x: 3185, z: 3436, level: 0 },
                    inventory: {},
                    equipment: {},
                    bank: { items: { 385: 100 }, observedAt: now - 1000, trusted: true },
                },
                betabot: {
                    name: 'BetaBot',
                    side: 'local',
                    role: 'army',
                    protectedClock: false,
                    lifecycle: 'idle',
                    skills: {},
                    quests: {},
                    pos: { x: 3185, z: 3436, level: 0 },
                    inventory: {},
                    equipment: {},
                    bank: { items: {}, observedAt: now - 1000, trusted: true },
                },
            },
        };
        const order1: TransferOrder = {
            id: 'xfer-brain-1',
            server: 'rs-sdk-demo.fly.dev',
            from: 'AlphaBot',
            to: 'BetaBot',
            hub: 'varrock_west',
            items: [{ itemId: 385, itemName: 'Shark', count: 50 }],
            demandId: 'd:shark',
            reason: 'supply sharks',
            createdAt: now,
            expiresAt: now + 600_000,
            state: 'planned',
            bothIdleVerified: true,
            donorLogoutConfirmedAt: now - 5_000,
            recipientLogoutConfirmedAt: now - 5_000,
            antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
        };
        const orderDup: TransferOrder = { ...order1, id: 'xfer-brain-2' };
        // A protected Iron Man account is never a party: the order is skipped and no file is written.
        const iron = materializeBrainTransferOrders([{ ...order1, id: 'xfer-brain-iron', to: 'MoreHaggis' }], { fleetDir, side: 'local', world, now });
        expect(iron).toEqual({ written: [], skipped: ['xfer-brain-iron'] });
        expect(existsSync(join(fleetDir, 'orders', 'xfer-brain-iron.json'))).toBe(false);

        const first = materializeBrainTransferOrders([order1, orderDup], { fleetDir, side: 'local', world, now });
        expect(first.written).toEqual(['xfer-brain-1']);
        expect(first.skipped).toEqual(['xfer-brain-2']);

        const writtenFile = join(fleetDir, 'orders', 'xfer-brain-1.json');
        expect(existsSync(writtenFile)).toBe(true);
        const parsed = JSON.parse(readFileSync(writtenFile, 'utf8'));
        expect(validOrder(parsed)).toBe(true);
        expect(parsed.takerWaits).toBe(true);
        expect(parsed.itemId).toBe(385);
        expect(parsed.count).toBe(50);
        expect(parsed.meet).toEqual([
            HUB_BANKER_LOCATIONS.varrock_west.meetTiles[0],
            HUB_BANKER_LOCATIONS.varrock_west.meetTiles[1],
        ]);
        expect(parsed.meet[0]).not.toEqual(parsed.meet[1]);

        const second = materializeBrainTransferOrders([{ ...order1, id: 'xfer-brain-3' }], {
            fleetDir,
            side: 'local',
            world,
            now: now + 1000,
        });
        expect(second.written).toEqual([]);
        expect(second.skipped).toEqual(['xfer-brain-3']);

        // MixedCase world.accounts keys still detect bothLocal -> takerWaits=true
        const mixedWorld: WorldSnapshot = {
            ...world,
            accounts: {
                AlphaBot: world.accounts.alphabot!,
                BetaBot: world.accounts.betabot!,
            },
        };
        const mixedRes = materializeBrainTransferOrders(
            [{ ...order1, id: 'xfer-brain-mixed', items: [{ itemId: 536, itemName: 'Dragon bones', count: 10 }] }],
            { fleetDir, side: 'local', world: mixedWorld, now: now + 2000 },
        );
        expect(mixedRes.written).toEqual(['xfer-brain-mixed']);
        const mixedParsed = JSON.parse(readFileSync(join(fleetDir, 'orders', 'xfer-brain-mixed.json'), 'utf8'));
        expect(mixedParsed.takerWaits).toBe(true);
    });

    test('applyActivityOverridesToPlan enforces protectedClock, stop-swarm, open circuit breaker, quarantine, and maxBots', () => {
        const root = makeTempRoot();
        writeFileSync(
            join(root, 'fleet', 'owners.json'),
            JSON.stringify({
                accounts: {
                    haggis: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                    AlphaBot: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                    BetaBot: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                },
            }, null, 2),
        );
        const now = 1_700_000_700_000;
        writeAccountOverrides(root, {
            haggis: {
                account: 'haggis',
                activityId: 'gather:woodcutting-loop',
                issuedAt: now - 1000,
                expiresAt: now + 3_600_000,
            },
            alphabot: {
                account: 'AlphaBot',
                activityId: 'gather:woodcutting-loop',
                issuedAt: now - 1000,
                expiresAt: now + 3_600_000,
            },
            betabot: {
                account: 'BetaBot',
                activityId: 'gather:mining-ore',
                issuedAt: now - 1000,
                expiresAt: now + 3_600_000,
            },
        });

        // 1. Protected account (haggis) stays blocked even with override_account; maxBots bounds selected slots.
        const zeroSlots = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now,
            side: 'local',
            maxBots: 0,
            marketQuotes: {},
        });
        expect(zeroSlots.fleetPlan.accountPlans.haggis?.steps ?? []).toEqual([]);
        expect(zeroSlots.fleetPlan.accountPlans.AlphaBot?.steps ?? []).toEqual([]);
        expect(zeroSlots.fleetPlan.accountPlans.BetaBot?.steps ?? []).toEqual([]);

        const oneSlot = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 50,
            side: 'local',
            maxBots: 1,
            marketQuotes: {},
        });
        expect(oneSlot.fleetPlan.accountPlans.haggis?.steps ?? []).toEqual([]);
        const oneSlotActive = Object.values(oneSlot.fleetPlan.accountPlans).filter(p => p.steps.length > 0).length;
        expect(oneSlotActive).toBeLessThanOrEqual(1);

        const normal = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 100,
            side: 'local',
            maxBots: 4,
            marketQuotes: {},
        });
        expect(normal.fleetPlan.accountPlans.haggis?.steps ?? []).toEqual([]);
        const normalSteps = normal.fleetPlan.accountPlans.AlphaBot?.steps ?? [];
        expect(normalSteps.some(s => 'activityId' in s && s.activityId === 'gather:woodcutting-loop')).toBe(true);

        // 2. Quarantined activity is never synthesized via override_account.
        recordWorkerOutcome({
            root,
            now: now + 200,
            raw: {
                activityId: 'gather:woodcutting-loop',
                account: 'AlphaBot',
                status: 'fail',
                error: 'boom',
            },
        });
        const quarantinedRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 300,
            side: 'local',
            maxBots: 4,
            marketQuotes: {},
        });
        const quarantinedSteps = quarantinedRun.fleetPlan.accountPlans.AlphaBot?.steps ?? [];
        expect(quarantinedSteps.some(s => 'activityId' in s && s.activityId === 'gather:woodcutting-loop')).toBe(false);
        // The overridden account waits idle: it takes no other work while its override is blocked.
        expect(quarantinedSteps).toEqual([]);

        const wcActivity = defaultActivityCatalog().get('gather:woodcutting-loop')!;
        expect(wcActivity).toBeDefined();
        const singleCatalog: ActivityCatalog = {
            get: id => (id === wcActivity.id ? wcActivity : undefined),
            require: id => {
                if (id === wcActivity.id) return wcActivity;
                throw new Error(`Missing ${id}`);
            },
            has: id => id === wcActivity.id,
            list: () => [wcActivity],
            byFamily: f => (wcActivity.family === f ? [wcActivity] : []),
            byWorkerKind: k => (wcActivity.kind === k ? [wcActivity] : []),
            findByOutputItem: () => [],
            findBySkill: s => (wcActivity.skill?.toLowerCase() === s.toLowerCase() ? [wcActivity] : []),
            findByQuest: () => [],
            size: () => 1,
        };
        const quarantinedOnlyRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 350,
            side: 'local',
            maxBots: 4,
            catalog: singleCatalog,
            marketQuotes: {},
        });
        expect(quarantinedOnlyRun.fleetPlan.accountPlans.AlphaBot?.steps ?? []).toEqual([]);

        // 3. stop-swarm and open InfraCircuitBreaker both block overrides.
        writeAccountOverrides(root, {
            alphabot: {
                account: 'AlphaBot',
                activityId: 'gather:mining-ore',
                issuedAt: now,
                expiresAt: now + 3_600_000,
            },
        });
        const breaker = new InfraCircuitBreaker({ baseMs: 60_000, jitterRatio: 0, now: () => now + 400 });
        breaker.recordFailure('ERR_PROXY_CONNECTION_FAILED', 'proxy');
        const breakerOpenRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 400,
            side: 'local',
            maxBots: 4,
            infraBreaker: breaker,
            marketQuotes: {},
        });
        expect(breakerOpenRun.fleetPlan.accountPlans.AlphaBot?.steps ?? []).toEqual([]);

        writeFileSync(join(practiceRoot(root), 'stop-swarm'), 'owner pause');
        const stoppedRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 500,
            side: 'local',
            maxBots: 4,
            marketQuotes: {},
        });
        expect(stoppedRun.fleetPlan.accountPlans.AlphaBot?.steps ?? []).toEqual([]);
    });

    test('drainOperatorCommands rejects path-traversal OperatorCommand ids without escaping applied/', () => {
        const root = makeTempRoot();
        const now = 1_700_000_800_000;
        const cmdDir = operatorCommandsDir(root);
        mkdirSync(cmdDir, { recursive: true });

        expect(isSafeOperatorCommandId('cmd-valid_1.2')).toBe(true);
        expect(isSafeOperatorCommandId('../escape')).toBe(false);
        expect(isSafeOperatorCommandId('a/b')).toBe(false);
        expect(isSafeOperatorCommandId('a\\b')).toBe(false);
        expect(isSafeOperatorCommandId('..')).toBe(false);

        writeFileSync(
            join(cmdDir, '001-traversal.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: '../escaped-receipt',
                issuedAt: now,
                issuedBy: 'operator',
                kind: 'pause_account',
                account: 'AlphaBot',
            }),
        );

        runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 10,
            side: 'local',
            marketQuotes: {},
        });

        expect(existsSync(join(cmdDir, 'escaped-receipt.json'))).toBe(false);
        expect(existsSync(join(cmdDir, 'rejected', '001-traversal.json'))).toBe(true);
        expect(existsSync(join(practiceRoot(root), 'stop-AlphaBot'))).toBe(false);
    });

    test('pause/resume commands preserve empty owner stops, gate dead resumes on clearDead, and write id-keyed rejection receipts', () => {
        const root = makeTempRoot();
        const now = 1_700_000_900_000;
        const cmdDir = operatorCommandsDir(root);
        mkdirSync(cmdDir, { recursive: true });
        mkdirSync(liveRoot(root), { recursive: true });

        // Empty stop-AlphaBot in .practice/live/ is a manual owner pause and must not be overwritten.
        writeFileSync(join(liveRoot(root), 'stop-AlphaBot'), '');
        writeFileSync(
            join(cmdDir, '001-pause.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-pause-owner-preserve',
                issuedAt: now,
                issuedBy: 'dashboard',
                kind: 'pause_account',
                account: 'AlphaBot',
                reason: 'dashboard operator pause',
            }),
        );

        // Seed a death overlay on AlphaBot; resume_account without clearDead must refuse (applied: false) and keep stop file.
        recordWorkerOutcome({
            root,
            now: now - 500,
            raw: {
                activityId: 'combat:fire-giant',
                account: 'AlphaBot',
                died: true,
                status: 'fail',
                reason: 'died',
            },
        });
        writeFileSync(
            join(cmdDir, '002-resume-no-cleardead.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-resume-dead-refused',
                issuedAt: now + 1,
                issuedBy: 'dashboard',
                kind: 'resume_account',
                account: 'AlphaBot',
            }),
        );
        // Campaign transition lacking rehearsalProof throws inside applyCommand -> rejected/<cmd.id>.json.
        writeFileSync(
            join(cmdDir, '003-bad-campaign.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-invalid-campaign-err',
                issuedAt: now + 2,
                issuedBy: 'dashboard',
                kind: 'set_campaign_state',
                campaignId: 'campaign:haggis',
                state: 'running',
            }),
        );

        const first = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 10,
            side: 'local',
            marketQuotes: {},
        });

        expect(readFileSync(join(liveRoot(root), 'stop-AlphaBot'), 'utf8')).toBe('');
        const resumeRefused = first.appliedCommands.find(c => c.id === 'cmd-resume-dead-refused');
        expect(resumeRefused?.applied).toBe(false);
        expect(first.fleetState.accounts.alphabot?.lifecycle).toBe('paused_owner');
        expect(existsSync(join(cmdDir, 'rejected', 'cmd-invalid-campaign-err.json'))).toBe(true);

        // Replaying the rejected command id must be treated as duplicate.
        writeFileSync(
            join(cmdDir, '004-replay-rejected.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-invalid-campaign-err',
                issuedAt: now + 15,
                issuedBy: 'dashboard',
                kind: 'set_campaign_state',
                campaignId: 'campaign:haggis',
                state: 'running',
            }),
        );
        // resume_account with clearDead: true clears both the death overlay and stop file.
        writeFileSync(
            join(cmdDir, '005-resume-cleardead.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-resume-cleardead',
                issuedAt: now + 20,
                issuedBy: 'dashboard',
                kind: 'resume_account',
                account: 'AlphaBot',
                clearDead: true,
            }),
        );

        // The swarm passes clearDeath to remove the record from its in-memory end map too.
        const clearDeathCalls: string[] = [];
        const second = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 30,
            side: 'local',
            marketQuotes: {},
            clearDeath: (account) => { clearDeathCalls.push(account); return 1; },
        });

        expect(clearDeathCalls).toEqual(['AlphaBot']);
        expect(second.appliedCommands.find(c => c.id === 'cmd-invalid-campaign-err')?.duplicate).toBe(true);
        expect(second.appliedCommands.find(c => c.id === 'cmd-resume-cleardead')?.applied).toBe(true);
        expect(existsSync(join(liveRoot(root), 'stop-AlphaBot'))).toBe(false);
        expect(second.fleetState.accounts.alphabot?.lifecycle).toBe('idle');
    });

    test('overrides cannot promote roles to main, mutate protectedClock roles, or double-book single-account spots', () => {
        const root = makeTempRoot();
        writeFileSync(
            join(root, 'fleet', 'owners.json'),
            JSON.stringify({
                accounts: {
                    haggis: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                    AlphaBot: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                    BetaBot: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
                },
            }, null, 2),
        );
        const now = 1_700_001_000_000;
        const baseAct = defaultActivityCatalog().get('gather:woodcutting-loop')!;
        const exclusiveAct: ActivityDefinition = {
            ...baseAct,
            id: 'gather:exclusive-spot',
            spotId: 'spot:single',
            maxConcurrentAccounts: 1,
        };
        const singleCatalog: ActivityCatalog = {
            get: id => (id === exclusiveAct.id ? exclusiveAct : undefined),
            require: id => {
                if (id === exclusiveAct.id) return exclusiveAct;
                throw new Error(`Missing ${id}`);
            },
            has: id => id === exclusiveAct.id,
            list: () => [exclusiveAct],
            byFamily: f => (exclusiveAct.family === f ? [exclusiveAct] : []),
            byWorkerKind: k => (exclusiveAct.kind === k ? [exclusiveAct] : []),
            findByOutputItem: () => [],
            findBySkill: s => (exclusiveAct.skill?.toLowerCase() === s.toLowerCase() ? [exclusiveAct] : []),
            findByQuest: () => [],
            size: () => 1,
        };

        writeAccountOverrides(root, {
            haggis: { account: 'haggis', role: 'helper', issuedAt: now - 100, expiresAt: now + 60_000 },
            alphabot: { account: 'AlphaBot', activityId: exclusiveAct.id, role: 'main', issuedAt: now - 100, expiresAt: now + 60_000 },
            betabot: { account: 'BetaBot', activityId: exclusiveAct.id, role: 'helper', issuedAt: now - 100, expiresAt: now + 60_000 },
        }, now);

        const cycle = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now,
            side: 'local',
            maxBots: 4,
            catalog: singleCatalog,
            marketQuotes: {},
        });

        expect(cycle.world.accounts.haggis?.role).toBe('main');
        expect(cycle.world.accounts.alphabot?.role).not.toBe('main');
        expect(cycle.fleetPlan.spotAllocations['spot:single']?.length ?? 0).toBeLessThanOrEqual(1);
        const assignedToSpot = Object.values(cycle.fleetPlan.accountPlans).filter(p => p.steps.length > 0);
        expect(assignedToSpot.length).toBe(1);
    });

    test('applyActivityOverridesToPlan counts in_trade accounts and assignedIdleDonors toward slot caps and skips reserved donors', () => {
        const root = makeTempRoot();
        const now = 1_700_001_100_000;
        const catalog = createActivityCatalog();
        const rateStore = createRateStore({ catalog, root, persist: false });
        const act = catalog.get('gather:woodcutting-loop')!;
        const emptyAcct = (name: string, lifecycle: 'idle' | 'in_trade') => ({
            name,
            side: 'local',
            server: 'rs-sdk-demo.fly.dev',
            role: 'helper' as const,
            lifecycle,
            protectedClock: false,
            skills: {},
            quests: {},
            combatLevel: 3,
            questPoints: 0,
            totalLevel: 32,
            totalXp: 1000,
            pos: { x: 3185, z: 3436, level: 0 },
            coins: 1000,
            inventory: {},
            equipment: {},
            bank: { items: {}, observedAt: now - 1000, trusted: true },
            holds: [],
            cooldowns: {},
            recentLossCount: 0,
        });
        const world: WorldSnapshot = {
            schemaVersion: 1,
            at: now,
            side: 'local',
            server: 'rs-sdk-demo.fly.dev',
            accounts: {
                traderbot: emptyAcct('TraderBot', 'in_trade'),
                donorbot: emptyAcct('DonorBot', 'idle'),
                recipbot: emptyAcct('RecipBot', 'idle'),
                extrabot: emptyAcct('ExtraBot', 'idle'),
            },
            fleetSides: { local: { side: 'local', seenAt: now, capacity: 3, stopped: false } },
            activeTransfers: [],
            marketCooldowns: {},
            spotOccupancy: {},
        };

        const basePlan: FleetPlan = {
            schemaVersion: 1,
            plannedAt: now,
            side: 'local',
            maxBots: 3,
            retentionMarginRatio: 0.15,
            recoveryQueue: [],
            accountPlans: {
                TraderBot: { account: 'TraderBot', steps: [], scorePerHour: 0, idleReason: 'in_trade' },
                DonorBot: { account: 'DonorBot', steps: [], scorePerHour: 0, idleReason: 'reserved_for_transfer' },
                RecipBot: {
                    account: 'RecipBot',
                    demandId: 'd1',
                    steps: [
                        {
                            stepKind: 'work',
                            activityId: act.id,
                            demandId: 'd1',
                            workerId: act.workerId,
                            batchUnits: 1,
                            estimatedTicks: 10,
                            expectedValuePerHour: 100,
                            config: act.config,
                        },
                    ],
                    scorePerHour: 100,
                },
                ExtraBot: { account: 'ExtraBot', steps: [], scorePerHour: 0, idleReason: 'max_bots_limit' },
            },
            transferOrders: [
                {
                    id: 'xfer-1',
                    server: 'rs-sdk-demo.fly.dev',
                    from: 'DonorBot',
                    to: 'RecipBot',
                    hub: 'varrock_west',
                    items: [{ itemId: 995, count: 500 }],
                    demandId: 'd1',
                    reason: 'fund',
                    createdAt: now - 1000,
                    expiresAt: now + 60_000,
                    state: 'planned',
                    bothIdleVerified: true,
                    donorLogoutConfirmedAt: now - 5_000,
                    recipientLogoutConfirmedAt: now - 5_000,
                    antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
                },
            ],
            spotAllocations: {},
            selectedSlots: 2,
        };

        // 1 in_trade + 1 assignedIdleDonor + 1 planned = 3 === maxBots -> neither DonorBot nor ExtraBot can be added.
        const blocked = applyActivityOverridesToPlan(basePlan, {
            world,
            overrides: {
                donorbot: { account: 'DonorBot', activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 },
                extrabot: { account: 'ExtraBot', activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 },
            },
            catalog,
            demands: [],
            campaigns: [],
            defects: [],
            rateStore,
            marketQuotes: {},
            minTrust: 'experimental',
            allowExperimentalFallback: true,
        });
        expect(blocked.accountPlans.DonorBot?.steps).toEqual([]);
        expect(blocked.accountPlans.ExtraBot?.steps).toEqual([]);
        expect(blocked.selectedSlots).toBe(2);

        // With maxBots = 4, ExtraBot can launch while DonorBot stays skipped; selectedSlots counts all 4 reserved/planned slots.
        const expanded = applyActivityOverridesToPlan(
            { ...basePlan, maxBots: 4 },
            {
                world: { ...world, fleetSides: { local: { side: 'local', seenAt: now, capacity: 4, stopped: false } } },
                overrides: {
                    donorbot: { account: 'DonorBot', activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 },
                    extrabot: { account: 'ExtraBot', activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 },
                },
                catalog,
                demands: [],
                campaigns: [],
                defects: [],
                rateStore,
                marketQuotes: {},
                minTrust: 'experimental',
                allowExperimentalFallback: true,
            },
        );
        expect(expanded.accountPlans.DonorBot?.steps).toEqual([]);
        expect(expanded.accountPlans.ExtraBot?.steps.length).toBeGreaterThan(0);
        expect(expanded.selectedSlots).toBe(4);
        expect(validateFleetPlan(expanded)).toEqual([]);

        // A held plan is in no slot: with maxBots = 3, ExtraBot takes the slot that RecipBot's ended job held.
        const held = 'ended: blocked after 2 runs';
        const heldPlan: FleetPlan = { ...basePlan, heldAccounts: { RecipBot: held } };
        const override = (account: string) => ({
            world,
            overrides: { [account.toLowerCase()]: { account, activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 } },
            catalog, demands: [], campaigns: [], defects: [], rateStore, marketQuotes: {},
            minTrust: 'experimental' as const, allowExperimentalFallback: true,
        });
        const withHeld = applyActivityOverridesToPlan(heldPlan, override('ExtraBot'));
        expect(withHeld.accountPlans.ExtraBot?.steps.length).toBeGreaterThan(0);
        expect(withHeld.selectedSlots).toBe(3);
        expect(withHeld.heldAccounts).toEqual({ RecipBot: held });
        expect(validateFleetPlan(withHeld)).toEqual([]);
        // An override gives RecipBot a new job, which leaves the held set and takes a slot. Its transfer order goes.
        const replaced = applyActivityOverridesToPlan(heldPlan, override('RecipBot'));
        expect(replaced.heldAccounts).toBeUndefined();
        expect(replaced.transferOrders).toEqual([]);
        expect(replaced.selectedSlots).toBe(2);

        // A selected account held idle by a blocked override frees its slot for the next overridden account.
        const fullPlan: FleetPlan = { ...basePlan, maxBots: 1, transferOrders: [], selectedSlots: 1 };
        const freed = applyActivityOverridesToPlan(fullPlan, {
            world: { ...world, accounts: { recipbot: world.accounts.recipbot!, extrabot: world.accounts.extrabot! } },
            overrides: {
                recipbot: { account: 'RecipBot', activityId: 'gather:no-such-activity', issuedAt: now - 50, expiresAt: now + 60_000 },
                extrabot: { account: 'ExtraBot', activityId: act.id, issuedAt: now - 50, expiresAt: now + 60_000 },
            },
            catalog, demands: [], campaigns: [], defects: [], rateStore, marketQuotes: {},
            minTrust: 'experimental', allowExperimentalFallback: true,
        });
        expect(freed.accountPlans.RecipBot?.steps).toEqual([]);
        expect(freed.accountPlans.ExtraBot?.steps.length).toBeGreaterThan(0);
        expect(freed.selectedSlots).toBe(1);
    });

    test('runBrainCycle forwards simulated now to loadMarketQuotesFromRoot so market-all.json freshness uses opts.now', () => {
        const root = makeTempRoot();
        const now = 1_700_001_200_000;
        const statusDir = liveStatusDir(root);
        mkdirSync(statusDir, { recursive: true });
        writeFileSync(
            join(statusDir, 'AlphaBot.json'),
            JSON.stringify({
                name: 'AlphaBot',
                server: 'rs-sdk-demo.fly.dev',
                at: now - 1_200_000,
                pos: { x: 3185, z: 3436, level: 0 },
                skills: [{ name: 'Prayer', level: 1, xp: 0 }],
                inventory: [{ id: 995, count: 50_000 }],
                bank: [],
                bankAt: now - 1_200_000,
                result: 'ok done',
            }),
        );
        // Historical market cache valid at `now` (2023), expired relative to Date.now().
        writeMarketCache(
            root,
            { 1511: { name: 'Logs', price: 4, bid: 4, ask: 4, trades: 10, sell: 100 } },
            now - 60_000,
        );

        const baseAct = defaultActivityCatalog().get('bank-artisan:prayer-bury')!;
        const geCraftAct: ActivityDefinition = {
            ...baseAct,
            id: 'craft:test-logs-ge',
            inputs: [{ itemId: 1511, countPerUnit: 1 }],
            baselineRate: {
                ...baseAct.baselineRate,
                gpPerTick: 10,
            },
        };
        const geCatalog: ActivityCatalog = {
            get: id => (id === geCraftAct.id ? geCraftAct : undefined),
            require: id => {
                if (id === geCraftAct.id) return geCraftAct;
                throw new Error(`Missing ${id}`);
            },
            has: id => id === geCraftAct.id,
            list: () => [geCraftAct],
            byFamily: f => (geCraftAct.family === f ? [geCraftAct] : []),
            byWorkerKind: k => (geCraftAct.kind === k ? [geCraftAct] : []),
            findByOutputItem: () => [],
            findBySkill: s => (geCraftAct.skill?.toLowerCase() === s.toLowerCase() ? [geCraftAct] : []),
            findByQuest: () => [],
            size: () => 1,
        };

        const freshRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now,
            side: 'local',
            maxBots: 2,
            catalog: geCatalog,
            minTrust: 'experimental',
            allowExperimentalFallback: true,
        });
        const freshPlan = freshRun.fleetPlan.accountPlans.AlphaBot;
        expect(freshPlan).toEqual(
            expect.objectContaining({
                steps: expect.arrayContaining([
                    expect.objectContaining({ stepKind: 'acquire', source: 'ge' }),
                ]),
            }),
        );

        // Once simulated `now` passes MARKET_CACHE_MS, the same cache expires and GE acquire stops planning.
        const staleRun = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + MARKET_CACHE_MS + 60_000,
            side: 'local',
            maxBots: 2,
            catalog: geCatalog,
            minTrust: 'experimental',
            allowExperimentalFallback: true,
        });
        const stalePlan = staleRun.fleetPlan.accountPlans.AlphaBot;
        expect(stalePlan?.steps.some(s => s.stepKind === 'acquire' && s.source === 'ge')).toBe(false);
    });

    test('persist: false leaves operator commands untouched, pause normalizes auto-stop markers, death records gate resume, and invalid transfer hubs skip cleanly', () => {
        const root = makeTempRoot();
        const now = 1_700_002_000_000;
        const cmdDir = operatorCommandsDir(root);
        mkdirSync(cmdDir, { recursive: true });

        // 1. persist: false must not drain operator-commands/ or mutate stop files by default.
        writeFileSync(
            join(cmdDir, '001-pause.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-non-persist',
                issuedAt: now,
                issuedBy: 'operator',
                kind: 'pause_account',
                account: 'AlphaBot',
                reason: 'swarm stopped',
            }),
        );
        const dryRes = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 10,
            side: 'local',
            persist: false,
            marketQuotes: {},
        });
        expect(dryRes.appliedCommands).toEqual([]);
        expect(existsSync(join(cmdDir, '001-pause.json'))).toBe(true);
        expect(existsSync(join(practiceRoot(root), 'stop-AlphaBot'))).toBe(false);

        // 2. Draining pause_account with reason "swarm stopped" normalizes it so it stays an owner pause.
        const appliedRes = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 20,
            side: 'local',
            persist: true,
            marketQuotes: {},
        });
        expect(appliedRes.appliedCommands.find(c => c.id === 'cmd-non-persist')?.applied).toBe(true);
        expect(readFileSync(join(practiceRoot(root), 'stop-AlphaBot'), 'utf8')).toBe('operator pause: swarm stopped');
        expect(appliedRes.fleetState.accounts.alphabot?.lifecycle).toBe('paused_owner');

        // 3. A persisted death record in swarm-deaths.json gates resume_account unless clearDead: true.
        writeFileSync(
            join(liveRoot(root), 'swarm-deaths.json'),
            JSON.stringify({ AlphaBot: { at: now + 25, reason: 'died after 1 runs' } }),
        );
        writeFileSync(
            join(cmdDir, '002-resume-dead.json'),
            JSON.stringify({
                schemaVersion: 1,
                id: 'cmd-resume-swarm-dead',
                issuedAt: now + 30,
                issuedBy: 'operator',
                kind: 'resume_account',
                account: 'AlphaBot',
            }),
        );
        const blockedResume = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 40,
            side: 'local',
            persist: true,
            marketQuotes: {},
        });
        expect(blockedResume.appliedCommands.find(c => c.id === 'cmd-resume-swarm-dead')?.applied).toBe(false);
        expect(existsSync(join(practiceRoot(root), 'stop-AlphaBot'))).toBe(true);

        // 4. Invalid hub in materializeBrainTransferOrders skips cleanly without throwing.
        const badHubRes = materializeBrainTransferOrders(
            [{
                id: 'xfer-bad-hub',
                server: 'rs-sdk-demo.fly.dev',
                from: 'AlphaBot',
                to: 'BetaBot',
                hub: 'unknown_hub' as any,
                items: [{ itemId: 385, itemName: 'Shark', count: 5 }],
                demandId: 'd:shark',
                reason: 'test',
                createdAt: now,
                expiresAt: now + 60_000,
                state: 'planned',
                bothIdleVerified: true,
                donorLogoutConfirmedAt: now - 1000,
                recipientLogoutConfirmedAt: now - 1000,
                antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
            }],
            { fleetDir: join(root, 'fleet'), side: 'local', world: blockedResume.world, now },
        );
        expect(badHubRes).toEqual({ written: [], skipped: ['xfer-bad-hub'] });
    });

    test('extractWorkerOutcomeInput attaches marketItemId/marketVenue only on failed market-unavailable runs and forwards skipRateSample', () => {
        const root = makeTempRoot();
        const now = 1_700_003_000_000;

        const failedShop = extractWorkerOutcomeInput({
            root,
            account: 'AlphaBot',
            activityId: 'market:shop-buy',
            startedAt: now - 10_000,
            finishedAt: now,
            exitCode: 1,
            endReason: 'blocked after 1 runs',
            successful: false,
            lastResultLine: 'RESULT fail ticks=30 boughtTotal=0 stop=stock-wait targetMet=0',
            logPath: 'alpha.log',
            marketItemId: 1317,
            marketVenue: 'shop:taverley2hand',
        });
        expect(failedShop.marketItemId).toBe(1317);
        expect(failedShop.marketVenue).toBe('shop:taverley2hand');

        const okShop = extractWorkerOutcomeInput({
            root,
            account: 'AlphaBot',
            activityId: 'market:shop-buy',
            startedAt: now - 10_000,
            finishedAt: now,
            exitCode: 0,
            endReason: 'done after 1 runs',
            successful: true,
            lastResultLine: 'RESULT ok boughtTotal=5 stop=item-cap',
            logPath: 'alpha.log',
            marketItemId: 1317,
            marketVenue: 'shop:taverley2hand',
        });
        expect(okShop.marketItemId).toBeUndefined();
        expect(okShop.marketVenue).toBeUndefined();

        mkdirSync(liveStatusDir(root), { recursive: true });
        writeFileSync(
            join(liveStatusDir(root), 'AlphaBot.json'),
            JSON.stringify({
                name: 'AlphaBot',
                server: 'rs-sdk-demo.fly.dev',
                started: now - 10_000,
                at: now - 1_000,
                tick: 100,
                counters: { units: 20 },
                result: 'ok done',
            }),
        );
        const chainRaw = extractWorkerOutcomeInput({
            root,
            account: 'AlphaBot',
            activityId: 'gather:woodcutting-fresh45',
            startedAt: now - 10_000,
            finishedAt: now,
            exitCode: 0,
            endReason: 'done after 1 runs',
            successful: true,
            logPath: 'alpha.log',
            skipRateSample: true,
        });
        expect(chainRaw.skipRateSample).toBe(true);
        expect(chainRaw.ticksElapsed).toBe(100);
        expect(chainRaw.unitsCompleted).toBe(20);
        const rateStore = createRateStore({ catalog: defaultActivityCatalog(), root, minSamplesToOverride: 1, minTicksToOverride: 10 });
        const classifier = new OutcomeClassifier({ rateStore, root });
        const out = recordWorkerOutcome({ root, catalog: defaultActivityCatalog(), rateStore, classifier, raw: chainRaw, now });
        expect(out.outcome.kind).toBe('target_met');
        expect(out.recordedRateSample).toBeUndefined();
    });

    test('applyActivityOverridesToPlan enforces protectedAllowed, max_level_cap, and prunes stale TransferOrders; resume_account clears pvp-deaths.json', () => {
        const root = makeTempRoot();
        const now = 1_700_003_000_000;
        const catalog = createActivityCatalog();
        const wcAct = catalog.require('gather:woodcutting-loop');

        const world: WorldSnapshot = {
            schemaVersion: 1,
            at: now,
            side: 'local',
            server: 'rs-sdk-demo.fly.dev',
            accounts: {
                hiltsdeep: {
                    name: 'hiltsdeep',
                    side: 'local',
                    role: 'specialist',
                    lifecycle: 'idle',
                    protectedClock: true,
                    pos: { x: 3185, z: 3436, level: 0 },
                    skills: { Woodcutting: { level: 1, xp: 0 } },
                    quests: {},
                    inventory: {},
                    equipment: {},
                    bank: { items: { 995: 10_000 }, observedAt: now, trusted: true },
                },
                CappedBot: {
                    name: 'CappedBot',
                    side: 'local',
                    role: 'helper',
                    lifecycle: 'idle',
                    protectedClock: false,
                    maxLevels: { Woodcutting: 40 },
                    pos: { x: 3185, z: 3436, level: 0 },
                    skills: { Woodcutting: { level: 55, xp: 170_000 } },
                    quests: {},
                    inventory: {},
                    equipment: {},
                    bank: { items: { 995: 10_000 }, observedAt: now, trusted: true },
                },
                AlphaBot: {
                    name: 'AlphaBot',
                    side: 'local',
                    role: 'helper',
                    lifecycle: 'idle',
                    protectedClock: false,
                    pos: { x: 3185, z: 3436, level: 0 },
                    skills: { Woodcutting: { level: 10, xp: 1200 }, Mining: { level: 10, xp: 1200 } },
                    quests: {},
                    inventory: {},
                    equipment: {},
                    bank: { items: { 995: 10_000 }, observedAt: now, trusted: true },
                },
                DonorBot: {
                    name: 'DonorBot',
                    side: 'local',
                    role: 'helper',
                    lifecycle: 'idle',
                    protectedClock: false,
                    pos: { x: 3185, z: 3436, level: 0 },
                    skills: {},
                    quests: {},
                    inventory: {},
                    equipment: {},
                    bank: { items: { 995: 100_000 }, observedAt: now, trusted: true },
                },
            },
        };

        const staleOrder: TransferOrder = {
            id: 'xfer-alpha-1',
            server: 'rs-sdk-demo.fly.dev',
            from: 'DonorBot',
            to: 'AlphaBot',
            hub: 'varrock_west',
            items: [{ itemId: 1351, itemName: 'Bronze axe', count: 1 }],
            demandId: 'd:wc',
            reason: 'tool acquire',
            createdAt: now,
            expiresAt: now + 60_000,
            state: 'planned',
            bothIdleVerified: true,
            donorLogoutConfirmedAt: now - 1000,
            recipientLogoutConfirmedAt: now - 1000,
            antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
        };
        const basePlan: FleetPlan = {
            schemaVersion: 1,
            plannedAt: now,
            side: 'local',
            maxBots: 4,
            retentionMarginRatio: 0.15,
            selectedSlots: 2,
            accountPlans: {
                AlphaBot: {
                    account: 'AlphaBot',
                    demandId: 'd:wc',
                    steps: [
                        {
                            stepKind: 'acquire',
                            source: 'hub_banker',
                            itemId: 1351,
                            quantity: 1,
                            estimatedTicks: 40,
                            estimatedCoinCost: 0,
                            coinFloatPreserved: 1000,
                            donorAccount: 'DonorBot',
                            hub: 'varrock_west',
                            transferOrderId: 'xfer-alpha-1',
                        },
                        {
                            stepKind: 'work',
                            activityId: 'gather:woodcutting-loop',
                            demandId: 'd:wc',
                            workerId: 'gather',
                            batchUnits: 1,
                            estimatedTicks: 100,
                            expectedValuePerHour: 100,
                            config: wcAct.config,
                        },
                    ],
                    scorePerHour: 100,
                    retentionMarginApplied: false,
                },
            },
            transferOrders: [staleOrder],
            recoveryQueue: [],
            spotAllocations: {},
        };

        // hiltsdeep is marked launch-ready via matching ready campaign, yet protectedAllowed: false still blocks gather:woodcutting-loop.
        const readyCampaign = {
            id: 'campaign:hiltsdeep',
            kind: 'specialist' as const,
            account: 'hiltsdeep',
            protectedClock: true,
            board: 'Attack',
            targetLevel: 99,
            ourEstimatedTicks: 2200,
            rivalTicks: 2600,
            stagingHolder: null,
            requiredSupplies: [],
            stagingHolders: [],
            rehearsalProof: { verified: true, died: false, loggedOut: true, checkedAt: now - 1000 },
            hiscoreMargin: { board: 'Attack', rivalTicks: 2600, ourTicks: 2200, marginTicks: 400, marginRatio: 400 / 2600, checkedAt: now - 1000, meetsMargin: true },
            state: 'ready' as const,
        };

        const overridden = applyActivityOverridesToPlan(basePlan, {
            world,
            catalog,
            demands: [],
            campaigns: [readyCampaign],
            defects: [],
            rateStore: createRateStore({ catalog, persist: false }),
            minTrust: 'experimental',
            allowExperimentalFallback: true,
            marketQuotes: {},
            overrides: {
                hiltsdeep: { account: 'hiltsdeep', activityId: 'gather:woodcutting-loop', issuedAt: now, expiresAt: now + 60_000 },
                cappedbot: { account: 'CappedBot', activityId: 'gather:woodcutting-loop', issuedAt: now, expiresAt: now + 60_000 },
                alphabot: { account: 'AlphaBot', activityId: 'gather:mining-ore', issuedAt: now, expiresAt: now + 60_000 },
            },
        });
        expect(overridden.accountPlans.hiltsdeep).toBeUndefined();
        expect(overridden.accountPlans.CappedBot).toBeUndefined();
        expect(overridden.accountPlans.AlphaBot?.steps[0]).toMatchObject({ activityId: 'gather:mining-ore' });
        expect(overridden.transferOrders).toEqual([]);
        expect(overridden.selectedSlots).toBe(1);

        // Single donor holding multiple remaining TransferOrders must be counted once in selectedSlots.
        const multiOrderPlan: FleetPlan = {
            ...basePlan,
            maxBots: 5,
            selectedSlots: 3,
            accountPlans: {
                ...basePlan.accountPlans,
                CappedBot: {
                    account: 'CappedBot',
                    demandId: 'd:wc',
                    steps: basePlan.accountPlans.AlphaBot!.steps,
                    scorePerHour: 100,
                    retentionMarginApplied: false,
                },
            },
            transferOrders: [
                { ...staleOrder, id: 'xfer-cap-1', to: 'CappedBot' },
                { ...staleOrder, id: 'xfer-cap-2', to: 'CappedBot', items: [{ itemId: 995, count: 500 }] },
            ],
        };
        const multiDonorOverridden = applyActivityOverridesToPlan(multiOrderPlan, {
            world,
            catalog,
            demands: [],
            campaigns: [readyCampaign],
            defects: [],
            rateStore: createRateStore({ catalog, persist: false }),
            minTrust: 'experimental',
            allowExperimentalFallback: true,
            marketQuotes: {},
            overrides: {
                alphabot: { account: 'AlphaBot', activityId: 'gather:mining-ore', issuedAt: now, expiresAt: now + 60_000 },
            },
        });
        expect(multiDonorOverridden.transferOrders).toHaveLength(2);
        expect(multiDonorOverridden.selectedSlots).toBe(3); // DonorBot (1) + AlphaBot + CappedBot = 3, not 4.

        // resume_account enforces pvp-deaths.json and clears both death ledgers when clearDead: true.
        mkdirSync(liveRoot(root), { recursive: true });
        writeFileSync(
            join(liveRoot(root), 'pvp-deaths.json'),
            JSON.stringify([{ schema: PVP_DEATH_SCHEMA, account: 'AlphaBot', server: 'rs-sdk-demo.fly.dev', at: now, script: 'pk', near: null }]),
        );
        writeFileSync(
            join(liveRoot(root), 'swarm-deaths.json'),
            JSON.stringify({ AlphaBot: { at: now, reason: 'died after 1 runs' } }),
        );
        const cmdDir = operatorCommandsDir(root);
        mkdirSync(cmdDir, { recursive: true });
        writeFileSync(
            join(cmdDir, '001-resume-blocked.json'),
            JSON.stringify({ schemaVersion: 1, id: 'cmd-pvp-blocked', issuedAt: now + 10, issuedBy: 'operator', kind: 'resume_account', account: 'AlphaBot' }),
        );
        const blockedRes = runBrainCycle({ root, fleetDir: join(root, 'fleet'), now: now + 20, side: 'local', persist: true, marketQuotes: {} });
        expect(blockedRes.appliedCommands.find((c) => c.id === 'cmd-pvp-blocked')?.applied).toBe(false);
        const blockedAlpha = blockedRes.world.accounts.AlphaBot ?? blockedRes.world.accounts.alphabot;
        expect(blockedAlpha?.lifecycle).toBe('dead');

        writeFileSync(
            join(cmdDir, '002-resume-clear.json'),
            JSON.stringify({ schemaVersion: 1, id: 'cmd-pvp-clear', issuedAt: now + 30, issuedBy: 'operator', kind: 'resume_account', account: 'AlphaBot', clearDead: true }),
        );
        const clearedRes = runBrainCycle({ root, fleetDir: join(root, 'fleet'), now: now + 40, side: 'local', persist: true, marketQuotes: {} });
        expect(clearedRes.appliedCommands.find((c) => c.id === 'cmd-pvp-clear')?.applied).toBe(true);
        const clearedAlpha = clearedRes.world.accounts.AlphaBot ?? clearedRes.world.accounts.alphabot;
        expect(clearedAlpha?.lifecycle).not.toBe('dead');
        expect(JSON.parse(readFileSync(join(liveRoot(root), 'pvp-deaths.json'), 'utf8'))).toEqual([]);
        expect(JSON.parse(readFileSync(join(liveRoot(root), 'swarm-deaths.json'), 'utf8'))).toEqual({});
    });

    test('materializeBrainTransferOrders consolidates distinct items sharing (from, to, hub) into one multi-line order', () => {
        const root = makeTempRoot();
        const fleetDir = join(root, 'fleet');
        const now = 1_800_000_000_000;
        const world: WorldSnapshot = {
            schemaVersion: 1,
            at: now,
            side: 'local',
            server: 'rs-sdk-demo.fly.dev',
            accounts: {
                alphabot: {
                    name: 'AlphaBot',
                    side: 'local',
                    role: 'helper',
                    protectedClock: false,
                    lifecycle: 'idle',
                    skills: {},
                    quests: {},
                    pos: { x: 3185, z: 3436, level: 0 },
                    inventory: {},
                    equipment: {},
                    bank: { items: { 385: 50, 536: 10 }, observedAt: now, trusted: true },
                },
                betabot: {
                    name: 'BetaBot',
                    side: 'local',
                    role: 'auto',
                    protectedClock: false,
                    lifecycle: 'idle',
                    skills: {},
                    quests: {},
                    pos: { x: 3185, z: 3436, level: 0 },
                    inventory: {},
                    equipment: {},
                    bank: { items: {}, observedAt: now, trusted: true },
                },
            },
        };
        const baseOrder = {
            demandId: 'd:1',
            server: 'rs-sdk-demo.fly.dev',
            from: 'AlphaBot',
            to: 'BetaBot',
            hub: 'varrock_west' as const,
            createdAt: now,
            expiresAt: now + 900_000,
            state: 'planned' as const,
            bothIdleVerified: true,
            donorLogoutConfirmedAt: now - 5_000,
            recipientLogoutConfirmedAt: now - 5_000,
            antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
        };
        const res = materializeBrainTransferOrders([
            { ...baseOrder, id: 'xfer-hub-1', items: [{ itemId: 385, itemName: 'Shark', count: 20 }], reason: 'food' },
            { ...baseOrder, id: 'xfer-hub-2', items: [{ itemId: 536, itemName: 'Dragon bones', count: 10 }], reason: 'bones' },
        ], { fleetDir, side: 'local', world, now });
        expect(res.written).toEqual(['xfer-hub-1']);
        expect(res.skipped).toEqual(['xfer-hub-2']);
        const written = JSON.parse(readFileSync(join(fleetDir, 'orders', 'xfer-hub-1.json'), 'utf8'));
        expect(written.itemId).toBe(385);
        expect(written.extra).toEqual([{ item: 'Dragon bones', count: 10, itemId: 536 }]);
    });

    test('listDeadAccounts and queueBatchClearDead triage deaths and rehabilitate helpers while skipping protected accounts', () => {
        const root = makeTempRoot();
        const now = 1_800_000_000_000;
        mkdirSync(liveRoot(root), { recursive: true });
        writeFileSync(
            join(liveRoot(root), 'swarm-deaths.json'),
            JSON.stringify({
                AlphaBot: { at: now, reason: 'died after 1 runs' },
                Haggis: { at: now, reason: 'died after 1 runs' },
            }),
        );
        const triaged = listDeadAccounts({ root, now });
        expect(triaged.map((t) => `${t.account}:${t.protectedAccount}`)).toEqual([
            'AlphaBot:false',
            'Haggis:true',
        ]);

        const queued = queueBatchClearDead({ root, now });
        expect(queued.queued).toEqual(['AlphaBot']);
        expect(queued.skippedProtected).toEqual(['Haggis']);

        const res = runBrainCycle({
            root,
            fleetDir: join(root, 'fleet'),
            now: now + 1000,
            side: 'local',
            persist: true,
            marketQuotes: {},
        });
        expect(res.appliedCommands.some((c) => c.applied)).toBe(true);
        expect(listDeadAccounts({ root, now: now + 1000 }).map((d) => d.account)).toEqual(['Haggis']);
    });
});

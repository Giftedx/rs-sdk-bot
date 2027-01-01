import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginSessionAttempt } from '../../core/src/session-lifecycle';
import { RECOVERY_SCRIPT } from '../../core/src/session-recovery-permit';
import { recordShopShelf } from '../../core/src/shop-shelf';
import {
    classifyAccountLifecycle,
    createExpiringHold,
    DEFAULT_LIVE_SERVER,
    inspectWorldSnapshot,
    isStrandedPosition,
    lifecycleAutoExpires,
    loadWorldSnapshot,
    validateWorldSnapshot,
} from '../src/index';

let tempRoot = '';
const NOW = 1_800_000_000_000;

function writeJson(filePath: string, data: unknown): void {
    mkdirSync(join(filePath, '..'), { recursive: true });
    writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function writeText(filePath: string, text: string): void {
    mkdirSync(join(filePath, '..'), { recursive: true });
    writeFileSync(filePath, text, 'utf8');
}

// The loader reads FLEET_SIDE; pin it to the default side so ambient env cannot change results.
let savedFleetSide: string | undefined;

beforeEach(() => {
    savedFleetSide = process.env.FLEET_SIDE;
    delete process.env.FLEET_SIDE;
    tempRoot = mkdtempSync(join(tmpdir(), 'brain-snapshot-'));
});

afterEach(() => {
    if (savedFleetSide === undefined) delete process.env.FLEET_SIDE;
    else process.env.FLEET_SIDE = savedFleetSide;
    if (tempRoot) {
        rmSync(tempRoot, { recursive: true, force: true });
        tempRoot = '';
    }
});

describe('WorldSnapshot loader & AccountLifecycle', () => {
    test('classifyAccountLifecycle enforces exact precedence and non-expiring flags', () => {
        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                ownerPaused: true,
                dead: true,
                protectedClock: true,
                running: true,
                inTrade: true,
                logoutProofState: 'held',
                strandedHold: true,
            }),
        ).toBe('paused_owner');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                ownerPaused: false,
                dead: true,
                protectedClock: true,
                running: true,
            }),
        ).toBe('dead');

        expect(
            classifyAccountLifecycle({
                name: 'rocksolid',
                protectedClock: true,
                running: false,
            }),
        ).toBe('reserved');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                inTrade: true,
                running: false,
                logoutProofState: 'confirmed',
                strandedHold: true,
            }),
        ).toBe('in_trade');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                running: true,
                logoutProofState: 'held',
                strandedHold: true,
            }),
        ).toBe('running');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                logoutProofState: 'held',
                strandedHold: true,
            }),
        ).toBe('needs_logout_recovery');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                logoutProofState: 'confirmed',
                pos: { x: 3208, z: 3214, level: 1 }, // Castle middle floor -> stranded
            }),
        ).toBe('needs_location_recovery');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                logoutProofState: 'confirmed',
                pos: { x: 3208, z: 3218, level: 2 }, // Lumbridge Castle Bank top floor -> safe hub
            }),
        ).toBe('idle');

        expect(
            classifyAccountLifecycle({
                name: 'Bot1',
                protectedClock: false,
                logoutProofState: 'confirmed',
                pos: { x: 3185, z: 3436, level: 0 },
            }),
        ).toBe('idle');

        expect(lifecycleAutoExpires('paused_owner')).toBe(false);
        expect(lifecycleAutoExpires('dead')).toBe(false);
        expect(lifecycleAutoExpires('needs_location_recovery')).toBe(true);
        expect(lifecycleAutoExpires('needs_logout_recovery')).toBe(true);
    });

    test('isStrandedPosition recognizes mainland hubs vs upstairs/remote/wilderness spots', () => {
        expect(isStrandedPosition(null)).toBe(false);
        expect(isStrandedPosition({ x: 3185, z: 3436, level: 0 })).toBe(false); // Varrock west bank
        expect(isStrandedPosition({ x: 2809, z: 3441, level: 0 })).toBe(false); // Catherby
        expect(isStrandedPosition({ x: 3208, z: 3218, level: 2 })).toBe(false); // Lumbridge Castle bank top floor
        expect(isStrandedPosition({ x: 3222, z: 3218, level: 1 })).toBe(true); // upstairs trap
        expect(isStrandedPosition({ x: 3100, z: 3700, level: 0 })).toBe(true); // Wilderness
        expect(isStrandedPosition({ x: 2050, z: 4500, level: 0 })).toBe(true); // isolated instance
    });

    test('loads .practice/live and legacy .practice paths, honors stop-swarm without pausing accounts, and validates bank trust', () => {
        // Fleet owners under .practice/live/fleet-data/fleet/owners.json
        writeJson(join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet', 'owners.json'), {
            accounts: {
                HelperOne: { side: 'local', server: DEFAULT_LIVE_SERVER },
                HelperTwo: { side: 'local', server: DEFAULT_LIVE_SERVER },
                HelperThree: { side: 'local', server: DEFAULT_LIVE_SERVER },
                DeadGuy: { side: 'local', server: DEFAULT_LIVE_SERVER },
                PausedGuy: { side: 'local', server: DEFAULT_LIVE_SERVER },
                rocksolid: { side: 'local', server: DEFAULT_LIVE_SERVER },
                hiltsdeep: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });

        // Side-wide stop-swarm sets fleetSides.local.stopped=true, NOT per-account paused_owner
        writeText(join(tempRoot, '.practice', 'stop-swarm'), 'owner pause requested\n');

        // Explicit owner pause on PausedGuy (in .practice/live) vs stale controller auto-stop on HelperOne (in legacy .practice)
        writeText(join(tempRoot, '.practice', 'live', 'stop-PausedGuy'), 'owner stop: manual audit\n');
        writeText(join(tempRoot, '.practice', 'stop-HelperOne'), 'fleet-health auto-paused: stale test\n');

        // Legacy swarm-deaths.json with a non-death "done" row for HelperOne and real "died" row for DeadGuy
        writeJson(join(tempRoot, '.practice', 'swarm-deaths.json'), {
            HelperOne: { reason: 'done after 1 runs', at: NOW - 10_000 },
            DeadGuy: { reason: 'died to moss giant', at: NOW - 5_000 },
        });

        // HelperOne: confirmed logout + fresh bank after latest attempt start -> idle & bank trusted=true
        const attempt1 = beginSessionAttempt(
            { account: 'HelperOne', server: DEFAULT_LIVE_SERVER },
            { root: join(tempRoot, '.practice', 'live', 'session-lifecycle'), now: () => NOW - 600_000 },
        );
        attempt1.record('ready');
        attempt1.record('ended', 'logged-out');

        writeJson(join(tempRoot, '.practice', 'live', 'status', 'HelperOne.json'), {
            name: 'HelperOne',
            server: DEFAULT_LIVE_SERVER,
            at: NOW - 120_000,
            started: NOW - 600_000,
            result: 'done',
            pos: { x: 3185, z: 3436, level: 0 },
            skills: [{ name: 'Attack', level: 50, xp: 101_333 }],
            quests: [{ name: 'cooks_assistant', state: 'complete' }],
            bank: [{ id: 995, count: 250_000 }],
            bankAt: NOW - 300_000,
            inventory: [
                { id: 1351, baseId: 1351, count: 1, slot: 0 },
                { id: 2352, baseId: 2351, count: 11, slot: 1 },
                { id: 379, baseId: 379, count: 1, slot: 2 },
                { id: 379, baseId: 379, count: 1, slot: 3 },
            ],
        });
        recordShopShelf(DEFAULT_LIVE_SERVER, 'gemshop2', [{ id: 1621, count: 0 }], NOW - 60_000, tempRoot);

        // HelperTwo: legacy .practice/status/, bank observed BEFORE latest login attempt (without logout proof -> held)
        const attempt2 = beginSessionAttempt(
            { account: 'HelperTwo', server: DEFAULT_LIVE_SERVER },
            { root: join(tempRoot, '.practice', 'session-lifecycle'), now: () => NOW - 90_000 },
        );
        attempt2.record('ready');
        writeJson(join(tempRoot, '.practice', 'status', 'HelperTwo.json'), {
            name: 'HelperTwo',
            server: DEFAULT_LIVE_SERVER,
            at: NOW - 90_000,
            started: NOW - 90_000,
            result: 'fail disconnected',
            pos: { x: 3185, z: 3436, level: 0 },
            bank: [{ id: 385, count: 100 }],
            bankAt: NOW - 500_000, // older than lastLoginAttemptAt
        });

        // HelperThree: confirmed logout, but stranded upstairs on floor 1 -> needs_location_recovery
        const attempt3 = beginSessionAttempt(
            { account: 'HelperThree', server: DEFAULT_LIVE_SERVER },
            { root: join(tempRoot, '.practice', 'live', 'session-lifecycle'), now: () => NOW - 400_000 },
        );
        attempt3.record('ended', 'logged-out');
        writeJson(join(tempRoot, '.practice', 'live', 'status', 'HelperThree.json'), {
            name: 'HelperThree',
            server: DEFAULT_LIVE_SERVER,
            at: NOW - 350_000,
            result: 'fail stuck',
            pos: { x: 3208, z: 3214, level: 1 },
            bank: [],
            bankAt: NOW - 360_000,
        });

        // Hired expiring + active holds check
        const expiredHold = createExpiringHold({
            kind: 'retry_backoff',
            key: 'old-backoff',
            reason: 'old transient fault',
            now: NOW - 120_000,
            ttlMs: 60_000,
        });
        const activeHold = createExpiringHold({
            kind: 'maintenance',
            key: 'check-me',
            reason: 'still active',
            now: NOW - 10_000,
            ttlMs: 60_000,
        });

        const snapshot = loadWorldSnapshot({
            root: tempRoot,
            now: NOW,
            holdsByAccount: new Map([['helperone', [expiredHold, activeHold]]]),
            cooldownsByAccount: new Map([
                ['helperone', { '385:ge': NOW - 1, '1333:ge': NOW + 60_000 }],
            ]),
        });

        expect(validateWorldSnapshot(snapshot)).toEqual([]);
        expect(snapshot.fleetSides?.local?.stopped).toBe(true);

        const h1 = snapshot.accounts.helperone!;
        expect(h1.name).toBe('HelperOne');
        expect(h1.lifecycle).toBe('idle');
        expect(h1.bank.trusted).toBe(true);
        expect(h1.bank.items[995]).toBe(250_000);
        // Each status pack row is one slot; a noted stack counts under its base id.
        expect(h1.packSlots).toEqual({ 1351: 1, 2351: 1, 379: 2 });
        expect(snapshot.shopShelves).toEqual({ '1621:shop:gemshop2': { count: 0, at: NOW - 60_000 } });
        expect(h1.systemHolds?.map((h) => h.key)).toEqual(['check-me']);
        expect(h1.cooldowns).toEqual({ '1333:ge': NOW + 60_000 });

        const h2 = snapshot.accounts.helpertwo!;
        expect(h2.lifecycle).toBe('needs_logout_recovery');
        expect(h2.bank.trusted).toBe(false);

        const h3 = snapshot.accounts.helperthree!;
        expect(h3.lifecycle).toBe('needs_location_recovery');

        expect(snapshot.accounts.deadguy!.lifecycle).toBe('dead');
        expect(snapshot.accounts.pausedguy!.lifecycle).toBe('paused_owner');
        expect(snapshot.accounts.rocksolid!.lifecycle).toBe('reserved');
        expect(snapshot.accounts.rocksolid!.protectedClock).toBe(true);
        // A recycled specialist (it has logged in) is a normal fleet account.
        expect(snapshot.accounts.hiltsdeep!.lifecycle).toBe('idle');
        expect(snapshot.accounts.hiltsdeep!.protectedClock).toBe(false);
    });

    test('settled fleet transfer newer than bank observation invalidates offline bank trust unless re-observed in same session', () => {
        writeJson(join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet', 'owners.json'), {
            accounts: {
                TraderA: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        const attempt = beginSessionAttempt(
            { account: 'TraderA', server: DEFAULT_LIVE_SERVER },
            { root: join(tempRoot, '.practice', 'live', 'session-lifecycle'), now: () => NOW - 500_000 },
        );
        attempt.record('ready');
        attempt.record('ended', 'logged-out');

        writeJson(join(tempRoot, '.practice', 'live', 'status', 'TraderA.json'), {
            name: 'TraderA',
            server: DEFAULT_LIVE_SERVER,
            at: NOW - 400_000,
            started: NOW - 500_000,
            result: 'done',
            pos: { x: 3185, z: 3436, level: 0 },
            bank: [{ id: 995, count: 1000 }],
            bankAt: NOW - 450_000,
        });

        // Transfer receipt occurred AFTER bankAt (-450_000) -> untrusted!
        writeJson(join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet', 'receipts', 't1.json'), {
            version: 2,
            id: 't1',
            account: 'TraderA',
            server: DEFAULT_LIVE_SERVER,
            state: 'settled',
            at: NOW - 200_000,
        });

        const snapshot = loadWorldSnapshot({ root: tempRoot, now: NOW });
        expect(validateWorldSnapshot(snapshot)).toEqual([]);
        expect(snapshot.accounts.tradera!.bank.trusted).toBe(false);
    });

    test('orders/receipts cache invalidates immediately when a new order or receipt file is written (>100 files)', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                TraderA: { side: 'local', server: DEFAULT_LIVE_SERVER },
                TraderB: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        for (let i = 0; i < 105; i++) {
            writeJson(join(fleetDir, 'orders', `expired-${i}.json`), {
                id: `expired-${i}`,
                server: DEFAULT_LIVE_SERVER,
                from: 'TraderA',
                to: 'TraderB',
                item: 'Shark',
                itemId: 385,
                count: 10,
                start: NOW - 20_000,
                end: NOW - 10_000,
            });
        }

        const before = loadWorldSnapshot({ root: tempRoot, now: NOW });
        expect(before.accounts.tradera!.lifecycle).toBe('idle');
        expect(before.accounts.traderb!.lifecycle).toBe('idle');

        // Add a fresh active order + prepared receipt after caching has populated.
        writeJson(join(fleetDir, 'orders', 'active-1.json'), {
            id: 'active-1',
            server: DEFAULT_LIVE_SERVER,
            from: 'TraderA',
            to: 'TraderB',
            item: 'Shark',
            itemId: 385,
            count: 10,
            start: NOW - 1_000,
            end: NOW + 60_000,
        });
        writeJson(join(fleetDir, 'receipts', 'active-1.from.json'), {
            version: 2,
            id: 'active-1',
            account: 'TraderA',
            role: 'from',
            server: DEFAULT_LIVE_SERVER,
            state: 'prepared',
            at: NOW,
        });

        const during = loadWorldSnapshot({ root: tempRoot, now: NOW });
        expect(during.accounts.tradera!.lifecycle).toBe('in_trade');
        expect(during.accounts.traderb!.lifecycle).toBe('in_trade');
        expect(during.activeTransfers?.map((t) => t.id)).toEqual(['active-1']);

        // Settle the order with valid terminal v2 receipts and confirm cache invalidates.
        writeJson(join(fleetDir, 'receipts', 'active-1.from.json'), {
            version: 2,
            id: 'active-1',
            account: 'TraderA',
            partner: 'TraderB',
            role: 'from',
            server: DEFAULT_LIVE_SERVER,
            claim: '00000000-0000-4000-8000-000000000001',
            state: 'settled',
            ok: true,
            item: 'Shark',
            requested: 10,
            count: 10,
            inventory: { before: 10, after: 0 },
            logout: { attemptId: '1790000000000-1-1', sha256: 'a'.repeat(64), at: NOW },
            at: NOW,
        });
        writeJson(join(fleetDir, 'receipts', 'active-1.to.json'), {
            version: 2,
            id: 'active-1',
            account: 'TraderB',
            partner: 'TraderA',
            role: 'to',
            server: DEFAULT_LIVE_SERVER,
            claim: '00000000-0000-4000-8000-000000000002',
            state: 'settled',
            ok: true,
            item: 'Shark',
            requested: 10,
            count: 10,
            inventory: { before: 0, after: 10 },
            bank: { count: 10, at: NOW },
            logout: { attemptId: '1790000000000-2-1', sha256: 'b'.repeat(64), at: NOW },
            at: NOW,
        });

        const after = loadWorldSnapshot({ root: tempRoot, now: NOW + 1_000 });
        expect(after.accounts.tradera!.lifecycle).toBe('idle');
        expect(after.accounts.traderb!.lifecycle).toBe('idle');
    });

    test('an open order that no party has claimed yet holds both parties in trade; a future one does not', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                TraderA: { side: 'local', server: DEFAULT_LIVE_SERVER },
                TraderB: { side: 'local', server: DEFAULT_LIVE_SERVER },
                TraderC: { side: 'local', server: DEFAULT_LIVE_SERVER },
                TraderD: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        const base = { server: DEFAULT_LIVE_SERVER, item: 'Shark', itemId: 385, count: 10 };
        writeJson(join(fleetDir, 'orders', 'fresh-1.json'), { ...base, id: 'fresh-1', from: 'TraderA', to: 'TraderB', start: NOW - 5_000, end: NOW + 900_000 });
        writeJson(join(fleetDir, 'orders', 'later-1.json'), { ...base, id: 'later-1', from: 'TraderC', to: 'TraderD', start: NOW + 600_000, end: NOW + 1_500_000 });

        const snap = loadWorldSnapshot({ root: tempRoot, now: NOW });
        expect(validateWorldSnapshot(snap)).toEqual([]);
        expect(snap.accounts.tradera!.lifecycle).toBe('in_trade');
        expect(snap.accounts.traderb!.lifecycle).toBe('in_trade');
        expect(snap.activeTransfers?.map((t) => t.id)).toEqual(['fresh-1']);
        expect(snap.accounts.traderc!.lifecycle).toBe('idle');
        expect(snap.accounts.traderd!.lifecycle).toBe('idle');
    });

    test('orders/receipts cache expires when a future order starts (>100 files, no file change)', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                TraderA: { side: 'local', server: DEFAULT_LIVE_SERVER },
                TraderB: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        const base = { server: DEFAULT_LIVE_SERVER, item: 'Shark', itemId: 385, count: 10, from: 'TraderA', to: 'TraderB' };
        for (let i = 0; i < 101; i++) {
            writeJson(join(fleetDir, 'orders', `old-${i}.json`), { ...base, id: `old-${i}`, start: NOW - 40 * 3_600_000, end: NOW - 39 * 3_600_000 });
        }
        writeJson(join(fleetDir, 'orders', 'later-1.json'), { ...base, id: 'later-1', start: NOW + 60_000, end: NOW + 960_000 });

        const before = loadWorldSnapshot({ root: tempRoot, now: NOW });
        expect(before.accounts.tradera!.lifecycle).toBe('idle');
        const started = loadWorldSnapshot({ root: tempRoot, now: NOW + 61_000 });
        expect(started.accounts.tradera!.lifecycle).toBe('in_trade');
        expect(started.accounts.traderb!.lifecycle).toBe('in_trade');
    });

    test('spotOccupancy aggregates remote-side claims without double-counting local running Brain accounts', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                LocalRunner: { side: 'local', server: DEFAULT_LIVE_SERVER },
                RemoteRunner: { side: 'cloud', server: DEFAULT_LIVE_SERVER },
            },
        });
        writeJson(join(fleetDir, 'claims', 'cloud.json'), {
            side: 'cloud',
            at: NOW - 5_000,
            resources: ['catherby-sharks', 'catherby-sharks'],
        });
        writeJson(join(fleetDir, 'claims', 'local.json'), {
            side: 'local',
            at: NOW - 5_000,
            resources: ['ardougne-knights'],
        });

        const snapshot = loadWorldSnapshot({
            root: tempRoot,
            now: NOW,
            side: 'local',
            activitySpotById: new Map([['gather:fishing-shark', 'catherby-sharks']]),
            activeAccounts: new Map([
                ['localrunner', { activityId: 'gather:fishing-shark', demandId: 'd:shark', startedAt: NOW - 20_000 }],
            ]),
        });

        expect(snapshot.accounts.localrunner?.lifecycle).toBe('running');
        // Remote claims count (2), local own claims & local running job are NOT double-counted into spotOccupancy.
        expect(snapshot.spotOccupancy).toEqual({ 'catherby-sharks': 2 });
    });

    test('stale auto-stop stop-swarm does not mask an active owner stop-all pause', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: { HelperOne: { side: 'local', server: DEFAULT_LIVE_SERVER } },
        });
        mkdirSync(join(tempRoot, '.practice', 'live'), { recursive: true });
        writeFileSync(join(tempRoot, '.practice', 'live', 'stop-swarm'), 'auto stop: old limit\n');
        writeFileSync(join(tempRoot, '.practice', 'live', 'stop-all'), 'owner manual pause\n');

        const snapshot = loadWorldSnapshot({ root: tempRoot, now: NOW, side: 'local' });
        expect(snapshot.fleetSides?.local?.stopped).toBe(true);
    });

    test('swarm.json reservations and disabled hand jobs mark non-protected local accounts as paused_owner while keeping protected clocks reserved', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                Haggis: { side: 'local', server: DEFAULT_LIVE_SERVER },
                Mightyrod: { side: 'local', server: DEFAULT_LIVE_SERVER },
                Balls: { side: 'local', server: DEFAULT_LIVE_SERVER },
                WeeQuickie: { side: 'local', server: DEFAULT_LIVE_SERVER },
                HandHold: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        writeJson(join(tempRoot, 'swarm.json'), {
            maxBots: 10,
            jobs: [
                { name: 'main', account: 'Haggis', script: '', enabled: false, role: 'main' },
                { name: 'pvp', account: 'Mightyrod', script: '', enabled: false, role: 'pvp' },
                { name: 'rehearsal', accounts: ['Balls', 'WeeQuickie'], script: '', enabled: false },
                { name: 'hand', account: 'HandHold', script: 'scripts/manual.ts', enabled: false },
            ],
        });

        const { snapshot, accounts: accountDiags } = inspectWorldSnapshot({ root: tempRoot, now: NOW, side: 'local' });
        expect(snapshot.accounts.haggis?.lifecycle).toBe('reserved');
        expect(snapshot.accounts.mightyrod?.lifecycle).toBe('paused_owner');
        expect(snapshot.accounts.balls?.lifecycle).toBe('paused_owner');
        expect(snapshot.accounts.weequickie?.lifecycle).toBe('paused_owner');
        expect(snapshot.accounts.handhold?.lifecycle).toBe('paused_owner');
        expect(accountDiags.mightyrod?.reason).toBe('swarm.json owner hold');
    });

    // Live YewFirst: offline in Pollnivneach between two parts of the Thieving run, it got a recovery walk to Varrock, and the login of the run failed.
    test('the helpers that a running specialist job names get no recovery and no work', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet'), pollnivneach = { x: 3350, z: 2960, level: 0 };
        const helpers = ['YewFirst', 'PocketPool', 'Shaftsinker', 'Shaftmaker', 'Woodenstaff', 'FreeBot'];
        writeJson(join(fleetDir, 'owners.json'), { accounts: Object.fromEntries(helpers.map(name => [name, { side: 'local', server: DEFAULT_LIVE_SERVER }])) });
        for (const name of helpers) {
            writeJson(join(tempRoot, '.practice', 'live', 'status', `${name.toLowerCase()}.json`), {
                name, server: DEFAULT_LIVE_SERVER, at: NOW - 60 * 60_000, started: NOW - 61 * 60_000, result: 'RESULT ok done', pos: pollnivneach,
            });
        }
        const row = (account: string, enabled: boolean, env: Record<string, string>) =>
            ({ account, script: 'scripts/thieving-knockout-specialist.ts', role: 'specialist', enabled, repeat: false, env });
        writeJson(join(tempRoot, 'swarm.json'), { maxBots: 10, jobs: [
            row('HaggisSwipe', true, { SUPPLIER: 'YewFirst,PocketPool', TANKS: 'Shaftsinker' }),
            // Its run is over, and its row is still enabled.
            row('HaggisStr', true, { SUPPLIER: 'Shaftmaker' }),
            row('HaggisDef', false, { SUPPLIER: 'Woodenstaff' }),
        ] });
        const look = (accounts: string[]) => {
            writeJson(join(tempRoot, '.practice', 'live', 'swarm-state.json'), { runs: [{ accounts, script: 'x', goal: 'x', started: NOW - 1000 }] });
            const { snapshot, accounts: why } = inspectWorldSnapshot({ root: tempRoot, now: NOW, side: 'local' });
            return Object.fromEntries(helpers.map(n => [n, [snapshot.accounts[n.toLowerCase()]?.lifecycle, why[n.toLowerCase()]?.reason]]));
        };
        const free = ['needs_location_recovery', 'stranded position or location hold'], held = ['paused_owner', 'helper of a running specialist'];
        expect(look(['HaggisSwipe'])).toEqual({ YewFirst: held, PocketPool: held, Shaftsinker: held, Shaftmaker: free, Woodenstaff: free, FreeBot: free });
        // The end of the run frees them.
        expect(look(['Somebody'])).toEqual(Object.fromEntries(helpers.map(n => [n, free])));
    });

    // Live mmtha0205: MoreHaggis named it --arrav-alt, and Fleet Brain gave it a flax job one second later.
    test('the partners that an enabled Iron Man live-runner job names have a protected clock', () => {
        const fleetDir = join(tempRoot, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: Object.fromEntries(['MoreHaggis', 'mmtha0205', 'Mightyrod', 'Kiltlifter', 'FreeBot']
                .map(name => [name, { side: 'local', server: DEFAULT_LIVE_SERVER }])),
        });
        writeJson(join(tempRoot, 'swarm.json'), {
            maxBots: 10,
            jobs: [
                { account: 'MoreHaggis', script: 'scripts/ironman-live-run/live-runner.ts', enabled: true, repeat: false,
                    args: ['--account', 'MoreHaggis', '--alt', 'Mightyrod', '--arrav-alt', 'mmtha0205', '--plan', 'optimized', '--resume', '--ready-only'] },
                { account: 'IronKilt', script: 'scripts/ironman-live-run/live-runner.ts', enabled: false, args: ['--alt', 'Kiltlifter'] },
            ],
        });
        const { snapshot } = inspectWorldSnapshot({ root: tempRoot, now: NOW, side: 'local' });
        expect(snapshot.accounts.mmtha0205?.protectedClock).toBe(true);
        expect(snapshot.accounts.mightyrod?.protectedClock).toBe(true);
        // A disabled live-runner job protects no partner.
        expect(snapshot.accounts.kiltlifter?.protectedClock).toBe(false);
        expect(snapshot.accounts.freebot?.protectedClock).toBe(false);
    });
});

test('an account in walled West Ardougne before Biohazard needs location recovery; after Biohazard it is idle', () => {
    const hq = { x: 2546, z: 3325, level: 0 };
    const base = { name: 'KnightRider', protectedClock: false, logoutProofState: 'confirmed' as const, statusSettledOffline: true, pos: hq };
    expect(classifyAccountLifecycle({ ...base, quests: { elena: 'complete', biohazard: 'started' } })).toBe('needs_location_recovery');
    expect(classifyAccountLifecycle({ ...base, quests: { Biohazard: 'complete' } })).toBe('idle');
    // East Ardougne, outside the wall, stays a safe hub.
    expect(classifyAccountLifecycle({ ...base, pos: { x: 2617, z: 3333, level: 0 }, quests: {} })).toBe('idle');
});

test('an account in the fenced Lumber Yard needs location recovery; just outside the fence it is idle', () => {
    const base = { name: 'YardBot', protectedClock: false, logoutProofState: 'confirmed' as const, statusSettledOffline: true };
    expect(classifyAccountLifecycle({ ...base, pos: { x: 3313, z: 3509, level: 0 } })).toBe('needs_location_recovery');
    expect(classifyAccountLifecycle({ ...base, pos: { x: 3293, z: 3493, level: 0 } })).toBe('needs_location_recovery');
    expect(classifyAccountLifecycle({ ...base, pos: { x: 3305, z: 3492, level: 0 } })).toBe('idle');
    expect(classifyAccountLifecycle({ ...base, pos: { x: 3314, z: 3509, level: 0 } })).toBe('idle');
});

test('recovery status rows do not synthesize activeJob or running lifecycle in fleet-state snapshots', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-snapshot-recovery-'));
    try {
        const fleetDir = join(root, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                RecRole: { side: 'local', server: DEFAULT_LIVE_SERVER },
                RecGoal: { side: 'local', server: DEFAULT_LIVE_SERVER },
                NormalBot: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        const statusDir = join(root, '.practice', 'live', 'status');
        writeJson(join(statusDir, 'RecRole.json'), {
            name: 'RecRole', server: DEFAULT_LIVE_SERVER, at: NOW - 2_000, started: NOW - 10_000,
            role: 'recovery', goal: 'session recovery',
        });
        writeJson(join(statusDir, 'RecGoal.json'), {
            name: 'RecGoal', server: DEFAULT_LIVE_SERVER, at: NOW - 2_000, started: NOW - 10_000,
            role: 'worker', goal: RECOVERY_SCRIPT,
        });
        writeJson(join(statusDir, 'NormalBot.json'), {
            name: 'NormalBot', server: DEFAULT_LIVE_SERVER, at: NOW - 2_000, started: NOW - 10_000,
            role: 'supply', goal: 'gather:woodcutting-willow',
        });

        const snap = loadWorldSnapshot({ root, now: NOW, side: 'local' });
        expect(snap.accounts.recrole?.activeJob).toBeUndefined();
        expect(snap.accounts.recrole?.lifecycle).not.toBe('running');
        expect(snap.accounts.recgoal?.activeJob).toBeUndefined();
        expect(snap.accounts.recgoal?.lifecycle).not.toBe('running');
        expect(snap.accounts.normalbot?.activeJob).toBeDefined();
        expect(snap.accounts.normalbot?.lifecycle).toBe('running');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('active orders cache stays coherent when active orders exist and invalidates on receipt changes', () => {
    const root = mkdtempSync(join(tmpdir(), 'brain-snapshot-orders-cache-'));
    try {
        const fleetDir = join(root, '.practice', 'live', 'fleet-data', 'fleet');
        writeJson(join(fleetDir, 'owners.json'), {
            accounts: {
                Giver: { side: 'local', server: DEFAULT_LIVE_SERVER },
                Taker: { side: 'local', server: DEFAULT_LIVE_SERVER },
            },
        });
        const orderId = 'xfer-cache-1';
        writeJson(join(fleetDir, 'orders', `${orderId}.json`), {
            id: orderId, server: DEFAULT_LIVE_SERVER, from: 'Giver', to: 'Taker',
            item: 'Coins', itemId: 995, count: 1000, start: NOW - 10_000, end: NOW + 600_000,
        });

        const first = loadWorldSnapshot({ root, now: NOW, side: 'local' });
        expect(first.activeTransfers?.map(t => t.id)).toEqual([orderId]);
        expect(first.accounts.giver?.lifecycle).toBe('in_trade');
        expect(first.accounts.taker?.lifecycle).toBe('in_trade');

        // Second call within the active window reuses the cache cleanly.
        const second = loadWorldSnapshot({ root, now: NOW + 2_000, side: 'local' });
        expect(second.activeTransfers?.map(t => t.id)).toEqual([orderId]);
        expect(second.accounts.giver?.lifecycle).toBe('in_trade');
        expect(second.accounts.taker?.lifecycle).toBe('in_trade');

        // Writing both settled v2 receipts invalidates the cache and clears in_trade.
        writeJson(join(fleetDir, 'receipts', `${orderId}.from.json`), {
            version: 2, id: orderId, account: 'Giver', partner: 'Taker', role: 'from',
            server: DEFAULT_LIVE_SERVER, claim: '00000000-0000-4000-8000-000000000011',
            state: 'settled', ok: true, item: 'Coins', requested: 1000, count: 1000,
            inventory: { before: 1000, after: 0 },
            logout: { attemptId: '1790000000000-1-1', sha256: 'a'.repeat(64), at: NOW + 3_000 },
            at: NOW + 3_000,
        });
        writeJson(join(fleetDir, 'receipts', `${orderId}.to.json`), {
            version: 2, id: orderId, account: 'Taker', partner: 'Giver', role: 'to',
            server: DEFAULT_LIVE_SERVER, claim: '00000000-0000-4000-8000-000000000012',
            state: 'settled', ok: true, item: 'Coins', requested: 1000, count: 1000,
            inventory: { before: 0, after: 1000 },
            bank: { count: 1000, at: NOW + 3_000 },
            logout: { attemptId: '1790000000000-2-1', sha256: 'b'.repeat(64), at: NOW + 3_000 },
            at: NOW + 3_000,
        });
        const third = loadWorldSnapshot({ root, now: NOW + 4_000, side: 'local' });
        expect(third.accounts.giver?.lifecycle).toBe('idle');
        expect(third.accounts.taker?.lifecycle).toBe('idle');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

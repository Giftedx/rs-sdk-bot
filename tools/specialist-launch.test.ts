import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { sha } from '../packages/core/src/launch-evidence';
import { missionSignature } from '../packages/core/src/session-admission';
import { assertSpecialistLogin, specialistContext, specialistTokenPath } from '../packages/core/src/specialist-launch';
import { capabilityRevision, workerEntries } from '../packages/core/src/worker-release';
import { START_BUDGET_GB } from '../packages/fleet/src/swarm';
import { assertKitCoins, assertLaunchMemory, assertSwingTanks, companionJobs, supplierKitFor } from '../scripts/specialist-companions';
import { resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import {
    assertMatchesMasterWorkerRelease,
    parseSpecialistLaunchArgs,
    resolveSpecialistHiscoresRel,
    runSpecialistLaunch,
    validateHiscoreSnapshot,
    type SpawnSyncFn,
} from './specialist-launch';

const MELEE_KIT_LINES = [
    { item: 'Shark', count: 1, itemId: 385 },
    { item: 'Dragon bones', count: 11, itemId: 536 },
    { item: 'Water rune', count: 6, itemId: 555 },
    { item: 'Air rune', count: 6, itemId: 556 },
    { item: 'Earth rune', count: 6, itemId: 557 },
    { item: 'Rope', count: 1, itemId: 954 },
    { item: 'Rune 2h sword', count: 1, itemId: 1319 },
    { item: 'Amulet of strength', count: 1, itemId: 1725 },
    { item: 'Prayer potion(4)', count: 2, itemId: 2434 },
    { item: 'Ring of dueling(8)', count: 1, itemId: 2552 },
];

const REPO_ROOT = resolve(import.meta.dir, '..');
const NOW = 1_800_000_000_000;
let tempRoot = '';

function writeFileRel(root: string, relPath: string, content: string | Buffer): { path: string; sha256: string } {
    const abs = join(root, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    return { path: relPath.replaceAll('\\', '/'), sha256: sha(Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')) };
}

function writeJsonRel(root: string, relPath: string, data: unknown): { path: string; sha256: string } {
    return writeFileRel(root, relPath, JSON.stringify(data, null, 2) + '\n');
}

function setupWorkerTree(root: string, account = 'tipmyshaft'): {
    script: string;
    source: string;
    rehearsalMission: string;
    context: string;
    requirements: Array<{ item: string; count: number; itemId: number }>;
} {
    const script = 'scripts/fletching-specialist.ts';
    const items = [
        { id: 39, name: 'Bronze arrowtips', tradeable: true },
        { id: 40, name: 'Iron arrowtips', tradeable: true },
        { id: 41, name: 'Steel arrowtips', tradeable: true },
        { id: 42, name: 'Mithril arrowtips', tradeable: true },
        { id: 43, name: 'Adamant arrowtips', tradeable: true },
        { id: 44, name: 'Rune arrowtips', tradeable: true },
        { id: 53, name: 'Headless arrow', tradeable: true },
    ];
    writeJsonRel(root, 'package.json', { name: 'test-fixture', version: '1.0.0' });
    writeFileRel(root, 'bun.lock', '{}');
    writeFileRel(root, 'tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ESNext' } }));
    writeFileRel(root, 'rs-sdk.pin', 'pin-1\n');
    writeJsonRel(root, 'knowledge/items.json', items);
    writeFileRel(root, 'vendor/rs-sdk/sdk/index.ts', 'export const sdk = 1;\n');
    writeFileRel(root, 'vendor/rs-sdk/server/webclient/src/Client.ts', 'export const client = 1;\n');
    writeFileRel(root, 'vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js', 'export const pf = 1;\n');
    writeFileRel(root, 'scripts/fletching-specialist.ts', 'export const FLETCH = 1;\n');
    writeFileRel(root, 'packages/core/src/bot.ts', 'export const bot = 1;\n');
    writeFileRel(root, 'packages/practice/src/supervise.ts', 'export const supervise = 1;\n');
    writeFileRel(root, 'packages/practice/src/supervise-host.ts', 'export const superviseHost = 1;\n');

    const entries = workerEntries(script, [], root);
    const source = capabilityRevision(entries, root);
    const rehearsalMission = missionSignature({
        account,
        script,
        args: [],
        env: { CAP: '200', COORDINATOR_RUN_ID: '' },
    });
    const requirements = [
        { item: 'Bronze arrowtips', count: 60, itemId: 39 },
        { item: 'Iron arrowtips', count: 90, itemId: 40 },
        { item: 'Steel arrowtips', count: 135, itemId: 41 },
        { item: 'Mithril arrowtips', count: 225, itemId: 42 },
        { item: 'Adamant arrowtips', count: 495, itemId: 43 },
        { item: 'Rune arrowtips', count: 2595, itemId: 44 },
        { item: 'Headless arrow', count: 3600, itemId: 53 },
    ];
    const context = specialistContext(account, source, rehearsalMission, requirements);
    return { script, source, rehearsalMission, context, requirements };
}

function writeFullRehearsalFixture(
    root: string,
    opts: {
        account?: string;
        context: string;
        board?: string;
        planTicks?: number;
        boardTick?: number;
        requirements: Array<{ item: string; count: number; itemId: number }>;
        at?: number;
    },
): string {
    const account = opts.account ?? 'tipmyshaft';
    const board = opts.board ?? 'Fletching';
    const planTicks = opts.planTicks ?? 54;
    const boardTick = opts.boardTick ?? 54;
    const at = opts.at ?? NOW - 60_000;
    const baseDir = `.practice/hosted-rehearse/${account}`;
    const finalSave = writeFileRel(root, `${baseDir}/tipmyshaft-fletching.final.sav`, 'sav-bytes');
    const tradeLedger = writeFileRel(root, `${baseDir}/trades.jsonl`, '');
    const tickRecord = writeFileRel(root, `${baseDir}/tipmyshaft-fletching.ticks.ndjson.gz`, 'gz-bytes');

    const baseStamp = {
        version: 2,
        context: opts.context,
        runId: 'rhtip1',
        actor: 'rhtip1',
        server: '127.0.0.1:8889',
        at,
        startPlaytime: 0,
        endPlaytime: boardTick,
        planTicks,
        ok: true,
        died: false,
        logout: 'logged-out',
        boardTicks: { [board]: boardTick },
        externalSupplies: opts.requirements,
        artifacts: { finalSave, tradeLedger, tickRecord },
    };
    const logRef = writeFileRel(
        root,
        `${baseDir}/tipmyshaft-fletching.log`,
        `START 3094 3106 0\nLOGOUT logged-out\nRESULT ok level=99 ticks=${boardTick}\nREHEARSAL ${JSON.stringify(baseStamp)}\n`,
    );
    const receiptRel = `${baseDir}/tipmyshaft-fletching.receipt.json`;
    writeJsonRel(root, receiptRel, { ...baseStamp, log: logRef });
    return receiptRel;
}

function writeHiscoresFixture(
    root: string,
    opts: {
        account?: string;
        board?: string;
        category?: number;
        leaderTicks?: number;
        leaderLevel?: number;
        takenAt?: number;
        relPath?: string;
    } = {},
): void {
    const account = opts.account ?? 'tipmyshaft';
    const board = opts.board ?? 'Fletching';
    const category = opts.category ?? 10;
    const leaderTicks = opts.leaderTicks ?? 56;
    const takenAt = opts.takenAt ?? NOW - 30_000;
    writeJsonRel(root, opts.relPath ?? '.practice/live/specialist-launch/hiscores.json', {
        base: 'https://rs-sdk-demo.fly.dev',
        takenAt: new Date(takenAt).toISOString(),
        tickMs: 400,
        boards: [
            {
                board,
                category,
                rows: [{ rank: 1, name: 'nickarrowz', level: opts.leaderLevel ?? 99, ticks: leaderTicks }],
            },
        ],
        profiles: [{ name: account, status: 404, at: takenAt }],
    });
}

function writeHolderStagingInputs(
    root: string,
    holder: string,
    donor: string,
    requirements: Array<{ item: string; count: number; itemId: number }>,
): void {
    const items = requirements.map((r) => ({ id: r.itemId, name: r.item, count: r.count }));
    writeJsonRel(root, `.practice/live/status/${holder}.json`, {
        name: holder,
        server: 'rs-sdk-demo.fly.dev',
        at: NOW - 15_000,
        bankAt: NOW - 20_000,
        bank: items,
        inventory: [],
    });
    writeJsonRel(root, '.practice/specialist-launch/tipmyshaft.delivery.json', {
        ok: true,
        observed: true,
        server: 'rs-sdk-demo.fly.dev',
        from: donor,
        to: holder,
        at: NOW - 30_000,
        before: [],
        after: items.map((i) => ({ id: i.id, count: i.count })),
        items: items.map((i) => ({ id: i.id, count: i.count })),
    });
    writeJsonRel(root, 'fleet/owners.json', {
        accounts: {
            [holder]: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
            [donor]: { side: 'local', server: 'rs-sdk-demo.fly.dev' },
        },
    });
}

beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'specialist-launch-cli-'));
});

afterEach(() => {
    if (tempRoot) {
        rmSync(tempRoot, { recursive: true, force: true });
        tempRoot = '';
    }
});

describe('tools/specialist-launch CLI', () => {
    test('parses arguments and rejects invalid accounts, reserved holders, or bad flags', () => {
        expect(parseSpecialistLaunchArgs(['TipMyShaft', '--holder', 'YewFirst', '--dry-run'])).toEqual({
            account: 'tipmyshaft',
            holder: 'YewFirst',
            dryRun: true,
            launch: false,
            skipHiscores: false,
            receiptPath: undefined,
            bankPath: undefined,
            deliveryPath: undefined,
            runId: undefined,
        });
        expect(parseSpecialistLaunchArgs(['fullblooded', '--holder=Woodenstaff', '--launch'])).toMatchObject({
            account: 'fullblooded',
            holder: 'Woodenstaff',
            dryRun: false,
            launch: true,
        });
        expect(() => parseSpecialistLaunchArgs([])).toThrow(/usage:/);
        expect(() => parseSpecialistLaunchArgs(['NotASpecialist', '--holder', 'YewFirst'])).toThrow(/unknown specialist/);
        // A recycled specialist has logged in: it gets no specialist launch.
        expect(() => parseSpecialistLaunchArgs(['hiltsdeep', '--holder=Quickhandjob', '--launch'])).toThrow(/has logged in and is recycled/);
        expect(() => parseSpecialistLaunchArgs(['tipmyshaft', '--holder', 'rocksolid'])).toThrow(/reserved account/);
        expect(() => parseSpecialistLaunchArgs(['tipmyshaft', '--bogus'])).toThrow(/unknown flag/);
        expect(() => parseSpecialistLaunchArgs(['tipmyshaft', '--run-id', 'BAD_RUN'])).toThrow(/--run-id/);
    });

    test('resolveSpecialistHiscoresRel and validateHiscoreSnapshot prefer .practice/live and fall back to legacy', () => {
        expect(resolveSpecialistHiscoresRel(tempRoot)).toBe('.practice/live/specialist-launch/hiscores.json');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        expect(resolveSpecialistHiscoresRel(tempRoot)).toBe('.practice/specialist-launch/hiscores.json');
        expect(validateHiscoreSnapshot(tempRoot, 'tipmyshaft', NOW).snapshotPath).toBe('.practice/specialist-launch/hiscores.json');

        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 50, relPath: '.practice/live/specialist-launch/hiscores.json' });
        expect(resolveSpecialistHiscoresRel(tempRoot)).toBe('.practice/live/specialist-launch/hiscores.json');
        const liveRes = validateHiscoreSnapshot(tempRoot, 'tipmyshaft', NOW);
        expect(liveRes.snapshotPath).toBe('.practice/live/specialist-launch/hiscores.json');
        expect(liveRes.leader.ticks).toBe(50);
    });

    test('the board Overall allows the total of all skills as the best level, and each other board only 99', () => {
        const overall = { account: 'haggismaxed', board: 'Overall', category: 0, leaderTicks: 92_749 };
        writeHiscoresFixture(tempRoot, { ...overall, leaderLevel: 20 * 99 });
        expect(() => validateHiscoreSnapshot(tempRoot, 'haggismaxed', NOW)).not.toThrow();
        writeHiscoresFixture(tempRoot, { ...overall, leaderLevel: 20 * 99 + 1 });
        expect(() => validateHiscoreSnapshot(tempRoot, 'haggismaxed', NOW)).toThrow('missing valid #1 record for Overall');
        writeHiscoresFixture(tempRoot, { leaderLevel: 100 });
        expect(() => validateHiscoreSnapshot(tempRoot, 'tipmyshaft', NOW)).toThrow('missing valid #1 record for Fletching');
    });

    test('end-to-end: refreshes hiscores, validates receipt against WORKER_RELEASE & 2% margin, builds staging, writes <acct>.json + .go.json', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        const receiptRel = writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 54,
            boardTick: 54,
            requirements: fx.requirements,
        });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);

        let scoutCmd: string[] = [];
        const spawn: SpawnSyncFn = (cmd) => {
            scoutCmd = cmd;
            writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/live/specialist-launch/hiscores.json' });
            writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
            return { exitCode: 0, stdout: 'saved', stderr: '' };
        };

        // Dry run must NOT invoke scout-cli or write output files.
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56 });
        const dry = runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--dry-run'], {
            root: tempRoot,
            now: NOW,
            spawn,
            log: () => {},
        });
        expect(dry.dryRun).toBe(true);
        expect(dry.launched).toBe(false);
        expect(scoutCmd).toEqual([]);
        expect(existsSync(join(tempRoot, '.practice/specialist-launch/tipmyshaft.json'))).toBe(false);
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);

        // Full run refreshes hiscores with --fresh-account and writes .staging.json, .json, and .go.json.
        rmSync(join(tempRoot, '.practice/live/specialist-launch/hiscores.json'));
        const res = runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--run-id', 'launch-tip-1'], {
            root: tempRoot,
            now: NOW,
            spawn,
            log: () => {},
        });
        expect(scoutCmd).toEqual([
            'bun',
            'packages/planner/src/scout-cli.ts',
            '--out=.practice/live/specialist-launch/hiscores.json',
            '--fresh-account=tipmyshaft',
        ]);
        expect(res.ok).toBe(true);
        expect(res.launched).toBe(false);
        expect(res.receiptPath).toBe(receiptRel);
        expect(res.marginRequired).toBe(2);
        expect(res.marginObserved).toBe(2);

        const evidence = JSON.parse(readFileSync(join(tempRoot, '.practice/specialist-launch/tipmyshaft.json'), 'utf8'));
        expect(evidence.version).toBe(1);
        expect(evidence.account).toBe('tipmyshaft');
        expect(evidence.board).toBe('Fletching');
        expect(evidence.context).toBe(fx.context);
        expect(evidence.staging.path).toBe('.practice/specialist-launch/tipmyshaft.staging.json');

        const token = JSON.parse(readFileSync(join(tempRoot, specialistTokenPath('tipmyshaft')), 'utf8'));
        expect(token.version).toBe(2);
        expect(token.account).toBe('tipmyshaft');
        expect(token.runId).toBe('launch-tip-1');
        expect(token.source).toBe(fx.source);
        expect(token.runUntil).toBe(token.at + 86_400_000);
        expect(token.mission).toMatch(/^[a-f0-9]{64}$/);

        // Verify the emitted .go.json authorizes assertSpecialistLogin when swarm.json job is active.
        writeJsonRel(tempRoot, 'swarm.json', {
            maxBots: 17,
            jobs: [
                {
                    account: 'tipmyshaft',
                    script: fx.script,
                    enabled: true,
                    env: { CAP: '200', SUPPLIER: 'YewFirst', TICK_RECORD: '1', FLEET_RUN_ID: 'launch-tip-1' },
                },
            ],
        });
        writeJsonRel(tempRoot, '.practice/live/fleet-runs/launch-tip-1/owner.json', {
            runId: 'launch-tip-1',
            pid: process.pid,
            mission: token.mission,
            source: token.source,
        });
        const ticket = assertSpecialistLogin(
            tempRoot,
            'TipMyShaft',
            NOW + 5_000,
            {
                FLEET_RUN_ID: 'launch-tip-1',
                WORKER_RELEASE: token.source,
                SWARM_MISSION_HASH: token.mission,
            },
            'rs-sdk-demo.fly.dev',
            (pid, marker) => pid === process.pid && marker === 'launch-tip-1',
        );
        expect(ticket).toMatch(/^[a-f0-9]{64}$/);
    });

    test('rejects stale/mismatched WORKER_RELEASE context, insufficient 2% margin, and unbanked holder stock', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 54,
            boardTick: 54,
            requirements: fx.requirements,
        });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);

        // Mutating worker source invalidates WORKER_RELEASE context.
        writeFileRel(tempRoot, 'scripts/fletching-specialist.ts', 'export const FLETCH = 2;\n');
        expect(() =>
            runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores'], {
                root: tempRoot,
                now: NOW,
                log: () => {},
            }),
        ).toThrow(/does not match current WORKER_RELEASE/);

        // Restore source, then test failing 2% margin (55t vs #1 56t -> margin 1 < required 2).
        setupWorkerTree(tempRoot, 'tipmyshaft');
        writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 55,
            boardTick: 55,
            requirements: fx.requirements,
        });
        expect(() =>
            runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores'], {
                root: tempRoot,
                now: NOW,
                log: () => {},
            }),
        ).toThrow(/fail the margin of 2t/);

        // Restore 54t receipt, then put items in inventory instead of bank to verify clear bank error.
        writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 54,
            boardTick: 54,
            requirements: fx.requirements,
        });
        writeJsonRel(tempRoot, '.practice/live/status/YewFirst.json', {
            name: 'YewFirst',
            server: 'rs-sdk-demo.fly.dev',
            at: NOW - 15_000,
            bankAt: NOW - 20_000,
            bank: [],
            inventory: fx.requirements.map((r) => ({ id: r.itemId, name: r.item, count: r.count })),
        });
        expect(() =>
            runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores'], {
                root: tempRoot,
                now: NOW,
                log: () => {},
            }),
        ).toThrow(/unbanked in inventory/);
    });

    test('one holder that the worker opens itself gets no job, and still counts for the memory', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot);
        writeFullRehearsalFixture(tempRoot, { context: fx.context, requirements: fx.requirements });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });
        writeJsonRel(tempRoot, '.practice/hosted-rehearse/tipmyshaft.segment.json', {
            script: fx.script, env: { CAP: '200' },
            suppliers: [{ script: fx.script, args: [], openedBy: 'worker', save: { inventory: fx.requirements.map((r) => ({ id: r.itemId, count: r.count })) } }],
        });
        const launch = (freeGB: number) => runSpecialistLaunch(
            ['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-own-1'],
            { root: tempRoot, now: NOW, log: () => {}, freeGB },
        );
        expect(() => launch(4 + 2 * START_BUDGET_GB - 0.1)).toThrow(/2 sessions need/);
        launch(64);
        const swarm = JSON.parse(readFileSync(join(tempRoot, 'swarm.json'), 'utf8')) as { jobs: Array<{ account: string; env: Record<string, string> }> };
        expect(swarm.jobs.map((j) => [j.account, j.env.SUPPLIER])).toEqual([['tipmyshaft', 'YewFirst']]);
    });

    test('--launch writes operator command and swarm.json job, and master diff check blocks dirty worker files', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 54,
            boardTick: 54,
            requirements: fx.requirements,
        });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });

        const need2 = 4 + 2 * START_BUDGET_GB;
        expect(() =>
            runSpecialistLaunch(
                ['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-tip-2'],
                { root: tempRoot, now: NOW, log: () => {}, freeGB: need2 - 0.1 },
            ),
        ).toThrow(new RegExp(`2 sessions need ${need2.toFixed(1).replace('.', '\\.')} GiB`));
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);

        const res = runSpecialistLaunch(
            ['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-tip-2'],
            { root: tempRoot, now: NOW, log: () => {}, freeGB: 64 },
        );
        expect(res.launched).toBe(true);
        expect(JSON.parse(readFileSync(join(tempRoot, '.practice/live/fleet-runs/launch-tip-2/owner.json'), 'utf8'))).toMatchObject({
            runId: 'launch-tip-2',
            controller: 'swarm',
        });

        const cmdPath = join(tempRoot, '.practice/live/operator-commands', `launch-tipmyshaft-${NOW}.json`);
        expect(existsSync(cmdPath)).toBe(true);
        const cmd = JSON.parse(readFileSync(cmdPath, 'utf8'));
        expect(cmd.kind).toBe('set_campaign_state');
        expect(cmd.campaignId).toBe('campaign:tipmyshaft');
        expect(cmd.state).toBe('running');

        const swarm = JSON.parse(readFileSync(join(tempRoot, 'swarm.json'), 'utf8'));
        expect(swarm.jobs).toHaveLength(2);
        expect(swarm.jobs[0]).toMatchObject({
            account: 'tipmyshaft',
            script: fx.script,
            enabled: true,
            env: { CAP: '200', SUPPLIER: 'YewFirst', TICK_RECORD: '1', FLEET_RUN_ID: 'launch-tip-2' },
        });
        expect(swarm.jobs[1]).toEqual({
            account: 'YewFirst',
            script: 'scripts/aio-logistics.ts',
            args: ['specialist-supplier', 'tipmyshaft', '--kit=fletching'],
            role: 'specialist-supplier',
            goal: 'Fletching specialist tipmyshaft: hand over the fletching kit',
            enabled: true,
            repeat: false,
            env: { FLEET_RUN_ID: 'launch-tip-2', STALL_TICKS: '3000' },
        });

        const launchToken = JSON.parse(readFileSync(join(tempRoot, specialistTokenPath('tipmyshaft')), 'utf8'));

        // The swarm that runs this plan owns the run: no run process, the live swarm owner record and the active job.
        writeJsonRel(tempRoot, '.practice/live/swarm-owner.json', { pid: 4242, plan: join(tempRoot, 'swarm.json'), side: 'local', at: NOW });
        const swarmLogin = (ownerMatches: (pid: number, marker: string) => boolean) =>
            assertSpecialistLogin(
                tempRoot,
                'TipMyShaft',
                NOW + 5_000,
                { FLEET_RUN_ID: 'launch-tip-2', WORKER_RELEASE: launchToken.source, SWARM_MISSION_HASH: launchToken.mission },
                'rs-sdk-demo.fly.dev',
                ownerMatches,
            );
        expect(swarmLogin((pid, marker) => pid === 4242 && marker === 'swarm.ts')).toMatch(/^[a-f0-9]{64}$/);
        expect(() => swarmLogin(() => false)).toThrow(/controller run is no longer active/);
        writeJsonRel(tempRoot, '.practice/live/swarm-owner.json', { pid: 4242, plan: join(tempRoot, 'other.json'), side: 'local', at: NOW });
        expect(() => swarmLogin(() => true)).toThrow(/controller run is no longer active/);
        writeJsonRel(tempRoot, '.practice/live/swarm-owner.json', { pid: 4242, plan: join(tempRoot, 'swarm.json'), side: 'local', at: NOW });
        writeJsonRel(tempRoot, 'swarm.json', { ...swarm, jobs: [{ ...swarm.jobs[0], enabled: false }, swarm.jobs[1]] });
        expect(() => swarmLogin(() => true)).toThrow(/no longer active/);
        writeJsonRel(tempRoot, 'swarm.json', swarm);
        writeJsonRel(tempRoot, '.practice/live/fleet-runs/launch-tip-2/owner.json', {
            runId: 'launch-tip-2',
            pid: process.pid,
            mission: launchToken.mission,
            source: launchToken.source,
        });
        const launchTicket = assertSpecialistLogin(
            tempRoot,
            'TipMyShaft',
            NOW + 5_000,
            {
                FLEET_RUN_ID: 'launch-tip-2',
                WORKER_RELEASE: launchToken.source,
                SWARM_MISSION_HASH: launchToken.mission,
            },
            'rs-sdk-demo.fly.dev',
            (pid, marker) => pid === process.pid && marker === 'launch-tip-2',
        );
        expect(launchTicket).toMatch(/^[a-f0-9]{64}$/);

        // Verify assertMatchesMasterWorkerRelease rejects dirty/off-master worker closure when .git exists.
        mkdirSync(join(tempRoot, '.git'), { recursive: true });
        expect(() =>
            assertMatchesMasterWorkerRelease(tempRoot, ['scripts/fletching-specialist.ts'], (cmdArgs) => {
                if (cmdArgs[1] === 'rev-parse') return { exitCode: 0, stdout: 'abc\n', stderr: '' };
                if (cmdArgs[1] === 'diff') return { exitCode: 0, stdout: 'scripts/fletching-specialist.ts\n', stderr: '' };
                return { exitCode: 0, stdout: '', stderr: '' };
            }),
        ).toThrow(/differs from master/);
        // The release can hold more files than one Windows command line takes, and a change outside it is no difference.
        assertMatchesMasterWorkerRelease(tempRoot, ['scripts/fletching-specialist.ts'], (cmdArgs) => {
            expect(cmdArgs.length).toBeLessThan(10);
            return { exitCode: 0, stdout: cmdArgs[1] === 'diff' ? 'docs/other.md\nswarm.json\n' : 'abc\n', stderr: '' };
        });
        expect(() => assertMatchesMasterWorkerRelease(tempRoot, ['scripts/fletching-specialist.ts'],
            (cmdArgs) => cmdArgs[1] === 'diff' ? { exitCode: 128, stdout: '', stderr: 'fatal: bad object' } : { exitCode: 0, stdout: 'abc\n', stderr: '' }),
        ).toThrow(/git diff against master failed/);
        expect(existsSync(join(REPO_ROOT, 'tools', 'specialist-launch.ts'))).toBe(true);
    });

    test('--tanks forwards comma-separated TANKS into swarm.json env and jobMissionHash for assertSpecialistLogin', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, {
            account: 'tipmyshaft',
            context: fx.context,
            board: 'Fletching',
            planTicks: 54,
            boardTick: 54,
            requirements: fx.requirements,
        });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });

        expect(() =>
            runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--tanks', 'RockSolid', '--skip-hiscores'], {
                root: tempRoot,
                now: NOW,
                log: () => {},
            }),
        ).toThrow(/reserved account/);

        const res = runSpecialistLaunch(
            ['tipmyshaft', '--holder', 'YewFirst', '--tanks', 'TankOne, TankTwo,TankOne', '--skip-hiscores', '--launch', '--run-id', 'launch-tanks-1'],
            { root: tempRoot, now: NOW, log: () => {}, freeGB: 64 },
        );
        expect(res.tanks).toBe('TankOne,TankTwo');

        const swarm = JSON.parse(readFileSync(join(tempRoot, 'swarm.json'), 'utf8'));
        expect(swarm.jobs.map((j: { account: string; script: string }) => `${j.account}:${j.script}`)).toEqual([
            `tipmyshaft:${fx.script}`,
            'YewFirst:scripts/aio-logistics.ts',
            'TankOne:scripts/companion-tank.ts',
            'TankTwo:scripts/companion-tank.ts',
        ]);
        expect(swarm.jobs[3].args).toEqual(['tipmyshaft', '1', '200']);
        expect(swarm.jobs[0].env).toMatchObject({
            CAP: '200',
            SUPPLIER: 'YewFirst',
            TANKS: 'TankOne,TankTwo',
            TICK_RECORD: '1',
            FLEET_RUN_ID: 'launch-tanks-1',
        });

        const launchToken = JSON.parse(readFileSync(join(tempRoot, specialistTokenPath('tipmyshaft')), 'utf8'));
        writeJsonRel(tempRoot, '.practice/live/fleet-runs/launch-tanks-1/owner.json', {
            runId: 'launch-tanks-1',
            pid: process.pid,
            mission: launchToken.mission,
            source: launchToken.source,
        });
        expect(
            assertSpecialistLogin(
                tempRoot,
                'TipMyShaft',
                NOW + 5_000,
                {
                    FLEET_RUN_ID: 'launch-tanks-1',
                    WORKER_RELEASE: launchToken.source,
                    SWARM_MISSION_HASH: launchToken.mission,
                },
                'rs-sdk-demo.fly.dev',
                (pid, marker) => pid === process.pid && marker === 'launch-tanks-1',
            ),
        ).toMatch(/^[a-f0-9]{64}$/);
    });

    test('a launch accepts the snapshot that its own scout saves after the tool started', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeFullRehearsalFixture(tempRoot, { account: 'tipmyshaft', context: fx.context, board: 'Fletching', planTicks: 54, boardTick: 54, requirements: fx.requirements });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        let clock = NOW;
        const real = Date.now;
        Date.now = () => clock;
        try {
            const res = runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst'], {
                root: tempRoot,
                log: () => {},
                spawn: () => {
                    clock += 20_000;
                    writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, takenAt: clock, relPath: '.practice/live/specialist-launch/hiscores.json' });
                    return { exitCode: 0, stdout: 'saved', stderr: '' };
                },
            });
            expect(res.ok).toBe(true);
        } finally {
            Date.now = real;
        }
    });

    test('--launch refuses a holder or a tank that is an Iron Man partner, before any ticket', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, { account: 'tipmyshaft', context: fx.context, board: 'Fletching', planTicks: 54, boardTick: 54, requirements: fx.requirements });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        writeJsonRel(tempRoot, 'swarm.json', {
            maxBots: 17,
            minFreeGB: 4,
            jobs: [{ account: 'MoreHaggis', script: 'scripts/ironman-live-run/live-runner.ts', args: ['--account', 'MoreHaggis', '--arrav-alt', 'YewFirst'], enabled: true }],
        });
        for (const extra of [[], ['--dry-run']]) {
            expect(() =>
                runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-partner-1', ...extra], { root: tempRoot, now: NOW, log: () => {}, freeGB: 64 }),
            ).toThrow(/companion YewFirst is the Iron Man partner of MoreHaggis/);
        }
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
    });

    test('--launch refuses a login that names another server, also in a dry run', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, { account: 'tipmyshaft', context: fx.context, board: 'Fletching', planTicks: 54, boardTick: 54, requirements: fx.requirements });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        const env = join(tempRoot, 'vendor', 'rs-sdk', 'bots', 'tipmyshaft', 'bot.env');
        mkdirSync(dirname(env), { recursive: true });
        writeFileSync(env, 'SERVER=other.example\n');
        for (const extra of [[], ['--dry-run']]) {
            expect(() =>
                runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-server-1', ...extra], { root: tempRoot, now: NOW, log: () => {}, freeGB: 64 }),
            ).toThrow(/names the server other\.example/);
        }
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
    });

    test('no worker script leaves its main work unawaited, because the live host ends a worker with its script body', () => {
        const dir = join(import.meta.dir, '..', 'scripts');
        const loose = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).filter((f) => {
            const body = readFileSync(join(dir, f), 'utf8').split(/^if \(import\.meta\.main\)/m)[1] ?? '';
            return /^\s*\{?\s*(?:void\s+)?[A-Za-z_]\w*\([^\n]*\)\s*\.(?:catch|then)\(/m.test(body);
        });
        expect(loose).toEqual([]);
    });

    test('--launch refuses a companion that another enabled swarm.json job holds, before any ticket', () => {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot, { account: 'tipmyshaft', board: 'Fletching', category: 10, leaderTicks: 56, relPath: '.practice/specialist-launch/hiscores.json' });
        writeFullRehearsalFixture(tempRoot, { account: 'tipmyshaft', context: fx.context, board: 'Fletching', planTicks: 54, boardTick: 54, requirements: fx.requirements });
        writeHolderStagingInputs(tempRoot, 'YewFirst', 'Dipstick', fx.requirements);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [{ account: 'YewFirst', script: 'scripts/aio-skiller.ts', enabled: true }] });
        expect(() =>
            runSpecialistLaunch(['tipmyshaft', '--holder', 'YewFirst', '--skip-hiscores', '--launch', '--run-id', 'launch-busy-1'], {
                root: tempRoot,
                now: NOW,
                log: () => {},
                freeGB: 64,
            }),
        ).toThrow(/companion YewFirst already has an enabled swarm\.json job \(scripts\/aio-skiller\.ts\)/);
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
        expect(existsSync(join(tempRoot, '.practice/live/fleet-runs/launch-busy-1/owner.json'))).toBe(false);
    });
});

describe('a launch with several holders', () => {
    const SKILLS = { Magic: 90 };
    const RUNES = { id: 566, count: 4 };
    type Row = { item: string; count: number; itemId: number };

    /** Two rehearsed suppliers: the first brings the arrowtips, the second the headless arrows and four soul runes. */
    function setup(change: { short?: number; magic?: number; runes?: number; rehearsed?: number; grounded?: boolean } = {}): { script: string; argv: string[] } {
        const fx = setupWorkerTree(tempRoot, 'tipmyshaft');
        writeHiscoresFixture(tempRoot);
        // Items that lie on the ground are in no trade, so the receipt lists no supplies.
        writeFullRehearsalFixture(tempRoot, change.grounded
            ? { context: specialistContext('tipmyshaft', fx.source, fx.rehearsalMission, []), requirements: [] }
            : { context: fx.context, requirements: fx.requirements });
        const parts = [fx.requirements.slice(0, 6), fx.requirements.slice(6)];
        const rows = (lines: readonly Row[]) => lines.map((r) => ({ id: r.itemId, count: r.count }));
        writeJsonRel(tempRoot, '.practice/hosted-rehearse/tipmyshaft.segment.json', {
            script: fx.script,
            env: { CAP: '200' },
            suppliers: parts.map((lines, i) => ({
                script: 'scripts/aio-logistics.ts',
                args: ['specialist-supplier', '{ACTOR}', `--runner=${i}/2`, '2000'],
                env: { EAT_GUARD: '0', STALL_TICKS: '0' },
                save: {
                    ...(i === 1 ? { skills: SKILLS } : {}),
                    inventory: i === 1 ? [RUNES] : [],
                    bank: rows(lines).map((r, n) => (i === 0 && n === 0 ? { ...r, count: r.count + (change.rehearsed ?? 0) } : r)),
                },
            })),
        });
        for (const [i, name] of ['TipsFirst', 'ArrowsNext'].entries()) {
            const items = rows(parts[i]!);
            // The first holder also owns what the second one must bring, so only a check of each part finds a gap.
            const bank = i === 0 ? rows(fx.requirements) : items.map((r) => ({ ...r, count: r.count - (change.short ?? 0) }));
            writeJsonRel(tempRoot, `.practice/live/status/${name}.json`, {
                name, server: 'rs-sdk-demo.fly.dev', at: NOW - 15_000, bankAt: NOW - 20_000, bank,
                inventory: i === 1 ? [{ id: RUNES.id, count: change.runes ?? RUNES.count }] : [],
                skills: [{ name: 'Magic', level: i === 1 ? (change.magic ?? 90) : 1 }],
            });
            writeJsonRel(tempRoot, `.practice/specialist-launch/tipmyshaft/${name.toLowerCase()}/delivery.json`, {
                ok: true, observed: true, server: 'rs-sdk-demo.fly.dev', from: 'Dipstick', to: name, at: NOW - 30_000, before: [], after: items, items,
            });
        }
        const live = { side: 'local', server: 'rs-sdk-demo.fly.dev' };
        writeJsonRel(tempRoot, 'fleet/owners.json', { accounts: { TipsFirst: live, ArrowsNext: live, Dipstick: live } });
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });
        // A ready line of an older run must not count.
        for (const name of ['TipsFirst', 'ArrowsNext']) writeFileRel(tempRoot, `.practice/swarm-logs/${name}.log`, 'SUPPLIER_READY {}\n');
        return { script: fx.script, argv: ['tipmyshaft', '--holder', 'TipsFirst, ArrowsNext', '--skip-hiscores', '--launch', '--run-id', 'launch-two-1'] };
    }
    const launch = (argv: string[], sleep: (ms: number) => void = () => { throw Error('no holder may start'); }) =>
        runSpecialistLaunch(argv, { root: tempRoot, now: NOW, log: () => {}, freeGB: 64, sleep });
    const swarmJobs = () => (JSON.parse(readFileSync(join(tempRoot, 'swarm.json'), 'utf8')) as { jobs: Array<{ account: string; script: string; args?: string[]; enabled: boolean; env: Record<string, string> }> }).jobs;
    const ready = (name: string) => writeFileRel(tempRoot, `.practice/swarm-logs/${name}.log`, 'SUPPLIER_READY {}\nJOB\nSUPPLIER_READY {"holder":1}\n');

    test('the holders start first with their rehearsed jobs, and the specialist starts when both are ready', () => {
        const { script, argv } = setup();
        const seen: string[][] = [];
        const res = launch(argv, () => {
            seen.push(swarmJobs().map((j) => j.account));
            expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
            ready(seen.length === 1 ? 'TipsFirst' : 'ArrowsNext');
        });
        expect(seen).toEqual([['TipsFirst', 'ArrowsNext'], ['TipsFirst', 'ArrowsNext']]);
        const jobs = swarmJobs();
        expect(jobs.map((j) => [j.account, j.script, ...(j.args ?? [])])).toEqual([
            ['TipsFirst', 'scripts/aio-logistics.ts', 'specialist-supplier', 'tipmyshaft', '--runner=0/2', '2000'],
            ['ArrowsNext', 'scripts/aio-logistics.ts', 'specialist-supplier', 'tipmyshaft', '--runner=1/2', '2000'],
            ['tipmyshaft', script],
        ]);
        expect(jobs[0]!.env).toEqual({ EAT_GUARD: '0', STALL_TICKS: '3000', FLEET_RUN_ID: 'launch-two-1' });
        expect(jobs[2]!.env).toEqual({ CAP: '200', SUPPLIER: 'TipsFirst,ArrowsNext', TICK_RECORD: '1', FLEET_RUN_ID: 'launch-two-1' });
        expect(jobs.every((j) => j.enabled)).toBe(true);
        const staging = JSON.parse(readFileSync(join(tempRoot, res.stagingPath!), 'utf8')) as { allocations: Array<{ holder: string; itemId: number }> };
        expect(staging.allocations.map((a) => `${a.holder}:${a.itemId}`)).toEqual([39, 40, 41, 42, 43, 44].map((id) => `TipsFirst:${id}`).concat('ArrowsNext:53'));
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(true);
    });

    test('a holder that is not ready turns the holder jobs off, and the specialist gets no job and no ticket', () => {
        const { argv } = setup();
        expect(() => launch(argv, () => ready('TipsFirst'))).toThrow(/^ArrowsNext printed no SUPPLIER_READY/);
        expect(swarmJobs().map((j) => [j.account, j.enabled])).toEqual([['TipsFirst', false], ['ArrowsNext', false]]);
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
    });

    test('suppliers that lay their items on the ground leave no supply line, and their holders are still required and checked', () => {
        const { argv } = setup({ grounded: true });
        const alone = argv.filter((a) => a !== '--holder' && a !== 'TipsFirst, ArrowsNext');
        expect(() => launch(alone)).toThrow(/had 2 suppliers: name one holder for each/);
        const res = launch(argv, () => { ready('TipsFirst'); ready('ArrowsNext'); });
        expect(res.stagingPath).toBeUndefined();
        expect(swarmJobs().map((j) => j.account)).toEqual(['TipsFirst', 'ArrowsNext', 'tipmyshaft']);
        const short = setup({ grounded: true, short: 1 });
        expect(() => launch(short.argv)).toThrow(/holder ArrowsNext has 3599 of 3600 of item 53/);
    });

    test('holders that the worker opens get no job, and their part, their spare items and their other jobs are still checked', () => {
        const opened = () => {
            const fx = setup();
            const path = '.practice/hosted-rehearse/tipmyshaft.segment.json';
            const segment = JSON.parse(readFileSync(join(tempRoot, path), 'utf8')) as { suppliers: Array<Record<string, unknown> & { save: { inventory: unknown[] } }> };
            const [first, second] = segment.suppliers;
            // Two headless arrows more than the rehearsal used: a spare part.
            second!.save.inventory.push({ id: 53, count: 2 });
            segment.suppliers = [first!, second!].map(({ save }) => ({ script: 'scripts/agility-camp-route.ts', args: [], openedBy: 'worker', save }));
            writeJsonRel(tempRoot, path, segment);
            return fx.argv;
        };
        expect(() => launch(opened())).toThrow(/holder ArrowsNext has 3600 of 3602 of item 53/);
        const argv = opened();
        const file = '.practice/live/status/ArrowsNext.json';
        const status = JSON.parse(readFileSync(join(tempRoot, file), 'utf8')) as { inventory: unknown[] };
        status.inventory.push({ id: 53, count: 2 });
        writeJsonRel(tempRoot, file, status);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [{ account: 'ArrowsNext', script: 'scripts/aio-skiller.ts', enabled: true }] });
        expect(() => launch(argv)).toThrow(/companion ArrowsNext already has an enabled swarm\.json job/);
        writeJsonRel(tempRoot, 'swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });
        launch(argv);
        expect(swarmJobs().map((j) => [j.account, j.env.SUPPLIER])).toEqual([['tipmyshaft', 'TipsFirst,ArrowsNext']]);
    });

    test('evidence that changes while the holders start turns their jobs off again', () => {
        const { argv } = setup();
        expect(() => launch(argv, () => {
            ready('TipsFirst');
            ready('ArrowsNext');
            writeHiscoresFixture(tempRoot, { leaderTicks: 50 });
        })).toThrow(/need a 1-tick margin against the record/);
        expect(swarmJobs().map((j) => [j.account, j.enabled])).toEqual([['TipsFirst', false], ['ArrowsNext', false]]);
        expect(existsSync(join(tempRoot, specialistTokenPath('tipmyshaft')))).toBe(false);
    });

    test('each holder must own its own part, although another holder has the missing items', () => {
        for (const [change, message] of [
            [{ short: 1 }, /holder ArrowsNext bank short for tipmyshaft: Headless arrow \(53\): bank 3599\/3600/],
            [{ magic: 89 }, /holder ArrowsNext has Magic 89, and the rehearsal needs 90/],
            [{ runes: 3 }, /holder ArrowsNext has 3 of 4 of item 566/],
            [{ rehearsed: 1 }, /the rehearsed suppliers of tipmyshaft hold 61 Bronze arrowtips, and the rehearsal used 60/],
        ] as const) {
            const { argv } = setup(change);
            expect(() => launch(argv)).toThrow(message);
            expect(swarmJobs()).toEqual([]);
        }
    });

    test('the names of --holder are one for each rehearsed supplier, without a repeat, a tank or a single bank file', () => {
        const { argv } = setup();
        const named = (holder: string, ...extra: string[]) => () => launch([argv[0]!, '--holder', holder, ...argv.slice(3), ...extra]);
        expect(named('TipsFirst,ArrowsNext,Dipstick')).toThrow(/had 2 suppliers, and --holder names 3/);
        expect(named('TipsFirst,tipsfirst')).toThrow(/names one account twice/);
        expect(named('TipsFirst,ArrowsNext', '--bank', 'x.json')).toThrow(/--bank is the bank of one holder/);
        expect(named('TipsFirst,ArrowsNext', '--tanks', 'arrowsnext')).toThrow(/cannot also be a tank/);
        expect(swarmJobs()).toEqual([]);
    });
});

describe('specialist launch companions', () => {
    test('the supplier kit is the kit whose lines equal the rehearsed supplies, the board name first', () => {
        expect(supplierKitFor('Strength', MELEE_KIT_LINES)).toBe('strength');
        expect(supplierKitFor('Defence', MELEE_KIT_LINES)).toBe('defence');
        expect(() => supplierKitFor('Strength', MELEE_KIT_LINES.slice(1))).toThrow(/no supplier kit matches the 9 rehearsed supply lines of Strength/);
    });

    test('the holder of the Slayer run gets its job from the supply lines of a real receipt', () => {
        // The external supplies of the hosted receipt of seed 51. The holder paid 10 of its 60,000 coins at the gate of Al Kharid.
        const requirements = ([
            ['Super attack(3)', 145, 24], ['Lobster', 379, 6], ['Shark', 385, 123], ['Dragon bones', 536, 301], ['Fire rune', 554, 250],
            ['Water rune', 555, 280], ['Air rune', 556, 1400], ['Earth rune', 557, 350], ['Mind rune', 558, 80], ['Law rune', 563, 250],
            ['Cosmic rune', 564, 40], ['Knife', 946, 1], ['Rope', 954, 1], ['Coins', 995, 59990], ['Rune axe', 1359, 1],
            ['Anti-dragon shield', 1540, 1], ['Uncut sapphire', 1623, 9], ['Uncut opal', 1625, 18], ['Uncut jade', 1627, 6], ['Sapphire ring', 1637, 12],
            ['Emerald ring', 1639, 20], ['Amulet of strength', 1725, 1], ['Chisel', 1755, 1], ['Prayer potion(4)', 2434, 62], ['Super strength(4)', 2440, 20],
            ['Ring of dueling(8)', 2552, 1], ['Games necklace(8)', 3853, 8], ['Abyssal whip', 4151, 1],
        ] as const).map(([item, itemId, count]) => ({ item, itemId, count }));
        const jobsWith = (coins: number) => companionJobs({
            account: 'HaggisSlayer', board: 'Slayer', holder: 'Woodenstaff', tanks: 'Shaftsinker,Spitroaster', runId: 'r', cap: '150000',
            requirements: requirements.map((r) => (r.itemId === 995 ? { ...r, count: coins } : r)),
            swingEnv: { WEAPON_ID: '4151', SWING_MODE: 'normal', SWING_PLACE: 'duel' },
        });
        expect(jobsWith(59_990).map((j) => [j.account, ...j.args])).toEqual([
            ['Woodenstaff', 'specialist-supplier', 'HaggisSlayer', '--kit=slayer-run'],
            ['Shaftsinker', 'HaggisSlayer', '0', '150000'],
            ['Spitroaster', 'HaggisSlayer', '1', '150000'],
        ]);
        for (const coins of [59_980, 59_989, 59_991, 60_000]) expect(() => jobsWith(coins)).toThrow(/no supplier kit matches/);
        // The holder still takes all 60,000 from its bank, so the toll does not come out of what the player gets.
        expect(resolveSupplierKitPlan('slayer-run').legs.flatMap((l) => l.kit).filter((k) => k.id === 995).map((k) => k.count)).toEqual([60_000]);
        expect(() => assertKitCoins('Woodenstaff', 'slayer-run', [{ id: 995, count: 59_999 }])).toThrow(/holder Woodenstaff has 59999 of the 60000 coins/);
        assertKitCoins('Woodenstaff', 'slayer-run', [{ id: 995, count: 60_000 }]);
    });

    test('the holder hands over the kit and each tank holds one Keep post for the specialist cap', () => {
        const jobs = companionJobs({
            account: 'bigswinger',
            board: 'Strength',
            holder: 'Woodenstaff',
            tanks: 'Shaftsinker,Spitroaster,Unsheathed',
            requirements: MELEE_KIT_LINES,
            runId: 'specialist-bigswinger-1',
            cap: '6000',
        });
        expect(jobs.map((j) => [j.account, j.script, ...j.args])).toEqual([
            ['Woodenstaff', 'scripts/aio-logistics.ts', 'specialist-supplier', 'bigswinger', '--kit=strength'],
            ['Shaftsinker', 'scripts/companion-tank.ts', 'bigswinger', '0', '6000'],
            ['Spitroaster', 'scripts/companion-tank.ts', 'bigswinger', '1', '6000'],
            ['Unsheathed', 'scripts/companion-tank.ts', 'bigswinger', '2', '6000'],
        ]);
        expect(jobs.every((j) => j.enabled && !j.repeat && j.env.FLEET_RUN_ID === 'specialist-bigswinger-1')).toBe(true);
        expect(companionJobs({ account: 'x', board: 'Agility', requirements: [], runId: 'r', cap: '1' })).toEqual([]);
        expect(() => companionJobs({ account: 'x', board: 'Strength', tanks: 'A,B,C,D', requirements: [], runId: 'r', cap: '1' })).toThrow(/at most 3 tanks/);
        expect(() =>
            companionJobs({ account: 'x', board: 'Strength', holder: 'Woodenstaff', tanks: 'woodenstaff', requirements: MELEE_KIT_LINES, runId: 'r', cap: '1' }),
        ).toThrow(/cannot also be a tank/);
    });

    const SWING_ENV = { WEAPON_ID: '1333', SWING_MODE: 'normal', SWING_PLACE: 'duel', NEXT_BOARDS: 'defence,hitpoints', CAP: '14000' };

    test('the tanks get the swing mode, the place and one of them the potion kit', () => {
        const jobs = companionJobs({ account: 'bigswinger', board: 'Strength', tanks: 'A,B', requirements: [], runId: 'r', cap: '14000', swingEnv: SWING_ENV });
        expect(jobs.map((j) => j.env)).toEqual([
            { FLEET_RUN_ID: 'r', SWING_MODE: 'normal', SWING_PLACE: 'duel', STALL_TICKS: '3000' },
            { FLEET_RUN_ID: 'r', SWING_MODE: 'normal', SWING_PLACE: 'duel', STALL_TICKS: '3000', TANK_KIT: '1' },
        ]);
        const relog = companionJobs({ account: 'bigswinger', board: 'Strength', tanks: 'A,B', requirements: [], runId: 'r', cap: '1', swingEnv: {} });
        expect(relog.map((j) => j.env)).toEqual([{ FLEET_RUN_ID: 'r' }, { FLEET_RUN_ID: 'r' }]);
    });

    test('a start with normal swings names the tank, the potion or the food that is missing', () => {
        const tank = (name: string, o: { hp?: number; def?: number; strength?: number; food?: number; bankAt?: number } = {}) =>
            writeJsonRel(tempRoot, `.practice/live/status/${name}.json`, {
                name,
                server: 'rs-sdk-demo.fly.dev',
                at: NOW - 15_000,
                bankAt: o.bankAt ?? NOW - 20_000,
                skills: [{ name: 'Hitpoints', level: o.hp ?? 99 }, { name: 'Defence', level: o.def ?? 1 }],
                bank: [{ id: 2434, count: 200 }, { id: 2436, count: 100 }, { id: 2440, count: o.strength ?? 100 }, { id: 385, count: o.food ?? 5_000 }],
                inventory: [],
            });
        const check = (tanks: string | undefined, env: Record<string, string> = SWING_ENV) => () => assertSwingTanks(tempRoot, 'Strength', tanks, env, NOW);
        tank('A');
        tank('B');
        expect(check('A,B')).not.toThrow();
        expect(check(undefined, {})).not.toThrow();
        expect(check('A')).toThrow(/duel needs 2 tanks, got 1/);
        tank('B', { strength: 11 });
        expect(check('A,B')).toThrow(/tank B has 11 of \d+ Super strength\(4\)/);
        expect(check('A,B', { ...SWING_ENV, SWING_POTIONS: '0' })).not.toThrow();
        const free = companionJobs({ account: 'haggismelee', board: 'Hitpoints', tanks: 'A,B', requirements: [], runId: 'r', cap: '1', swingEnv: { ...SWING_ENV, NEXT_BOARDS: '', FIRST_BOARDS: 'strength', SWING_POTIONS: '0' } });
        expect([free.length, free.some((j) => 'TANK_KIT' in j.env)]).toEqual([2, false]);
        tank('B', { food: 10 });
        expect(check('A,B')).toThrow(/tank B has 10 of \d+ sharks or manta rays/);
        tank('B', { hp: 60 });
        expect(check('A,B')).toThrow(/tank B is not qualified: Hitpoints 60/);
        // Defence with the whip takes the weaker pair. Each other board and the scimitar refuse it.
        tank('B', { hp: 79 });
        const defence = (env: Record<string, string>, board = 'Defence') => () => assertSwingTanks(tempRoot, board, 'A,B', { ...SWING_ENV, NEXT_BOARDS: '', SWING_POTIONS: '0', ...env }, NOW);
        expect(defence({ WEAPON_ID: '4151' })).not.toThrow();
        expect(defence({})).toThrow(/Hitpoints 79, the duel needs 83/);
        expect(defence({}, 'Ranged')).toThrow(/Hitpoints 79, the duel needs 83/);
        tank('B', { bankAt: NOW - 7_200_000 });
        expect(check('A,B')).toThrow(/no fresh live bank observation .* B/);
        tank('B', { def: 99 });
        expect(check('A,B')).toThrow(/tank B is not qualified: Defence 99, the duel takes at most 1/);
        tank('C');
        expect(check('A,B,C', { ...SWING_ENV, SWING_PLACE: 'keep' })).toThrow(/tank B is not qualified: Defence 99/);
    });

    test('a launch needs the memory floor plus the swarm start budget for every session', () => {
        expect(START_BUDGET_GB).toBe(0.25);
        const need5 = 4 + 5 * START_BUDGET_GB;
        const need1 = 5 + START_BUDGET_GB;
        expect(() => assertLaunchMemory(5, need5, 4)).not.toThrow();
        expect(() => assertLaunchMemory(5, need5 - 0.1, 4)).toThrow(
            `host has ${(need5 - 0.1).toFixed(1)} GiB free; 5 sessions need ${need5.toFixed(1)} GiB (floor 4 + ${START_BUDGET_GB} each), so the first-login window would expire`,
        );
        expect(() => assertLaunchMemory(1, need1 - 0.1, 5)).toThrow(new RegExp(`need ${need1.toFixed(1).replace('.', '\\.')} GiB \\(floor 5`));
    });
});

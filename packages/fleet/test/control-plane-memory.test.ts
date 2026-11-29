import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspectWorldSnapshot } from '../../brain/src/snapshot';
import { LEAN_BUN_ENV, leanBunEnv } from '../../core/src/lean-bun-env';
import { liveRoot } from '../../core/src/practice-paths';
import { beginSessionAttempt } from '../../core/src/session-lifecycle';
import { NATIVE_RECOVERY_CHECKS, RECOVERY_SCHEMA, RECOVERY_SCRIPT } from '../../core/src/session-recovery-permit';
import { cachedLaunchRevision, cachedReleaseFor } from '../../core/src/worker-release';
import { clearHaggisBoardsCache, haggisActivities } from '../../planner/src/haggis';
import { clearArtisanRecipeCache, inventoryRecipes } from '../../workers/src/bank-artisan/recipes';
import { WORKER_FAMILIES } from '../../workers/src/contracts';
import { launcherScript } from '../src/watchdog-install';
import { UNIFIED_WORKER_MODULES } from '../src/worker-dispatch';

const REPO = resolve(import.meta.dir, '../../..');
const dirs: string[] = [];
const scratch = () => {
    const d = mkdtempSync(join(tmpdir(), 'control-plane-mem-test-'));
    dirs.push(d);
    return d;
};

afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function runSubprocessJson<T>(code: string): T {
    const r = Bun.spawnSync([process.execPath, '--smol', '-e', code], {
        cwd: REPO,
        env: leanBunEnv(process.env),
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 30_000,
        windowsHide: true,
    });
    if (r.exitCode !== 0) {
        throw new Error(`subprocess failed (${r.exitCode}): ${r.stderr.toString()} ${r.stdout.toString()}`);
    }
    return JSON.parse(r.stdout.toString().trim().split(/\r?\n/).at(-1)!) as T;
}

describe('control-plane memory and import-boundary invariants', () => {
    test('watchdog launcherScript applies --smol and all LEAN_BUN_ENV settings', () => {
        const vbs = launcherScript('C:\\bun.exe', 'D:\\repo');
        expect(vbs).toContain('--smol');
        expect(vbs).toContain('watchdog.ts');
        expect(vbs).toContain('shell.Environment("PROCESS")');
        for (const [key, value] of Object.entries(LEAN_BUN_ENV)) {
            expect(vbs).toContain(`env("${key}") = "${value}"`);
        }
    });

    test('fleet-agent, cloud-side, and scripts/aio-pvp import without Brain catalog/planner, swarm.ts, or vendor/rs-sdk', () => {
        const res = runSubprocessJson<{
            fleetAgent: string[];
            cloudSide: string[];
            aioPvp: string[];
        }>(`
            const check = async (mod) => {
                const before = new Set(Object.keys(require.cache));
                await import(mod);
                return Object.keys(require.cache).filter(k => !before.has(k));
            };
            const aioPvp = await check('./scripts/aio-pvp.ts');
            const cloudSide = await check('./packages/fleet/src/cloud-side.ts');
            const fleetAgent = await check('./packages/fleet/src/fleet-agent.ts');
            console.log(JSON.stringify({ fleetAgent, cloudSide, aioPvp }));
        `);
        const forbidden = [
            /packages[\\/]+fleet[\\/]+src[\\/]+swarm\.ts$/,
            /packages[\\/]+brain[\\/]+src[\\/]+catalog\.ts$/,
            /packages[\\/]+brain[\\/]+src[\\/]+planner\.ts$/,
            /packages[\\/]+brain[\\/]+src[\\/]+scheduler\.ts$/,
            /collision-data\.json$/,
            /rsmod-pathfinder/,
            /vendor[\\/]+rs-sdk[\\/]+sdk[\\/]+(index|actions|pathfinding|spells)\.ts$/,
        ];
        for (const [name, loaded] of Object.entries(res)) {
            for (const pat of forbidden) {
                const bad = loaded.filter((p) => pat.test(p));
                expect(bad, `${name} unexpectedly loaded ${pat}: ${bad.join(', ')}`).toEqual([]);
            }
        }
    });

    test('dispatchWorkerStep across all 9 families matches UNIFIED_WORKER_MODULES ids without loading worker runtime or SDK/pathfinder', () => {
        const dispatched = runSubprocessJson<{ ids: Record<string, string>; loadedHeavyVendor: string[]; loadedWorkerIndex: string[] }>(`
            const { dispatchWorkerStep } = await import('./packages/fleet/src/worker-dispatch.ts');
            const routes = [
                { account: 'T', family: 'gather', stepKind: 'work', executionMode: 'worker', args: ['mining', 'ore'], env: {}, config: { skill: 'mining', method: 'ore' }, warnings: [] },
                { account: 'T', family: 'bank-artisan', stepKind: 'work', executionMode: 'worker', args: ['cooking', 'fish'], env: {}, config: { skill: 'cooking', method: 'fish' }, warnings: [] },
                { account: 'T', family: 'combat', stepKind: 'work', executionMode: 'worker', args: ['cow'], env: {}, config: { target: 'cow' }, warnings: [] },
                { account: 'T', family: 'agility', stepKind: 'work', executionMode: 'worker', args: ['agility', 'gnome'], env: {}, config: { course: 'gnome' }, warnings: [] },
                { account: 'T', family: 'runecraft', stepKind: 'work', executionMode: 'worker', args: ['runecraft', 'bank-craft'], env: {}, config: { method: 'bank-craft' }, warnings: [] },
                { account: 'T', family: 'quest', stepKind: 'work', executionMode: 'worker', args: ['sweep', 'cook'], env: {}, config: { mode: 'sweep', questSlug: 'cook' }, warnings: [] },
                { account: 'T', family: 'market', stepKind: 'work', executionMode: 'worker', args: ['ge-buy'], env: {}, config: { mode: 'ge-buy' }, warnings: [] },
                { account: 'T', family: 'logistics', stepKind: 'work', executionMode: 'worker', args: ['walk-to', '3222', '3218'], env: {}, config: { role: 'walk-to' }, warnings: [] },
                { account: 'T', family: 'pvp', stepKind: 'work', executionMode: 'worker', args: ['hunt'], env: {}, config: { mode: 'hunt' }, warnings: [] },
            ];
            const ids = {};
            for (const r of routes) {
                const out = dispatchWorkerStep(r);
                ids[r.family] = out.workerId;
            }
            const loaded = Object.keys(require.cache);
            console.log(JSON.stringify({
                ids,
                loadedHeavyVendor: loaded.filter(k => /collision-data\.json$|rsmod-pathfinder|vendor[\\\\/]+rs-sdk[\\\\/]+sdk[\\\\/]+(index|actions|pathfinding|spells)\.ts$/.test(k)),
                loadedWorkerIndex: loaded.filter(k => /packages[\\\\/]+workers[\\\\/]+src[\\\\/]+[^\\\\/]+[\\\\/]+(index|module)\\.ts$/.test(k)),
            }));
        `);
        expect(dispatched.loadedHeavyVendor).toEqual([]);
        expect(dispatched.loadedWorkerIndex).toEqual([]);
        for (const family of WORKER_FAMILIES) {
            expect(dispatched.ids[family]).toBe(UNIFIED_WORKER_MODULES[family].id);
        }
    });

    test('session-recovery --dispatch-one uses its own PID as ownerPid without spawning a keepalive child', async () => {
        const root = scratch();
        const server = 'rs-sdk-demo.fly.dev';
        const lRoot = join(liveRoot(root), 'session-lifecycle');
        const okAttempt = beginSessionAttempt({ account: 'worker1', server }, { root: lRoot });
        okAttempt.record('ready');
        okAttempt.record('ended', 'logged-out');

        const source = cachedLaunchRevision(REPO);
        const capRev = cachedReleaseFor(['scripts/session-check.ts', RECOVERY_SCRIPT], REPO);
        const delivDir = join(root, '.practice', 'deliveries', 'rec-self-pid');
        mkdirSync(delivDir, { recursive: true });
        const runnerDst = join(root, RECOVERY_SCRIPT);
        mkdirSync(join(runnerDst, '..'), { recursive: true });
        const runnerBytes = await Bun.file(join(REPO, RECOVERY_SCRIPT)).bytes();
        writeFileSync(runnerDst, runnerBytes);
        const runnerSha = createHash('sha256').update(runnerBytes).digest('hex');
        const evPath = join(delivDir, 'ev.txt');
        writeFileSync(evPath, 'ok');
        const evSha = createHash('sha256').update('ok').digest('hex');
        const checks = Object.fromEntries(NATIVE_RECOVERY_CHECKS.map(k => [k, { ok: true, level: 'native-test', cases: ['c1'], evidence: [{ path: 'ev.txt', sha256: evSha }] }]));
        const proofPath = join(delivDir, 'proof.json');
        writeFileSync(proofPath, JSON.stringify({
            ok: true,
            level: 'native-controller-recovery',
            runtimeRevision: capRev,
            runnerSha256: runnerSha,
            cases: [{ id: 'c1', ok: true, level: 'native-test', evidence: [{ path: 'ev.txt', sha256: evSha }] }],
            checks,
        }));
        const proofSha = createHash('sha256').update(await Bun.file(proofPath).bytes()).digest('hex');
        const qual = {
            id: 'session-recovery-only',
            deliveredAt: Date.now() - 10_000,
            runtimeRevision: capRev,
            proof: { path: '.practice/deliveries/rec-self-pid/proof.json', sha256: proofSha },
        };
        const runId = 'fleet-recovery-selfpid-1';
        const nonce = 'nonce-selfpid-1';
        const endedAt = Date.now() - 20_000;
        const resultsFile = join(root, '.practice', 'swarm-repair.json.results.jsonl');

        const child = Bun.spawn([
            process.execPath,
            '--smol',
            join(REPO, 'packages', 'fleet', 'src', 'session-recovery.ts'),
            '--dispatch-one',
            `--root=${root}`,
            '--account=worker1',
            `--ended-at=${endedAt}`,
            `--server=${server}`,
            `--run-id=${runId}`,
            `--nonce=${nonce}`,
            `--source=${source}`,
            `--qualification=${Buffer.from(JSON.stringify(qual), 'utf8').toString('base64url')}`,
        ], {
            cwd: REPO,
            env: leanBunEnv(process.env),
            stdout: 'pipe',
            stderr: 'pipe',
            windowsHide: true,
        });

        const ownerFile = join(liveRoot(root), 'fleet-runs', runId, 'owner.json');
        const deadline = Date.now() + 10_000;
        while (!existsSync(ownerFile) && Date.now() < deadline) await Bun.sleep(25);
        expect(existsSync(ownerFile)).toBe(true);
        const ownerWritten = JSON.parse(readFileSync(ownerFile, 'utf8'));
        expect(ownerWritten.runId).toBe(runId);
        expect(ownerWritten.pid).toBe(child.pid);

        const raw = JSON.stringify({
            schema: RECOVERY_SCHEMA,
            kind: 'session-recovery',
            account: 'worker1',
            server,
            runId,
            nonce,
            endedAt,
            source,
            qualification: qual,
        });
        writeFileSync(resultsFile, JSON.stringify({ at: Date.now(), raw, result: { changed: false, sessionRecovered: true, reason: 'confirmed' } }) + '\n');
        const exitCode = await child.exited;
        const out = await new Response(child.stdout).text();
        expect(exitCode).toBe(0);
        expect(out).toContain('FLEET_DISPATCH_RESULT');
    }, 30_000);

    test('packed snapshot dirOrderCaches preserves settled timestamps, server filtering, and active order/receipt matching across passes', () => {
        const root = scratch();
        const fleetDir = join(root, 'fleet');
        const ordersDir = join(fleetDir, 'orders');
        const receiptsDir = join(fleetDir, 'receipts');
        mkdirSync(ordersDir, { recursive: true });
        mkdirSync(receiptsDir, { recursive: true });
        const server = 'rs-sdk-demo.fly.dev';
        const now = 1_800_000_000_000;
        const oldTime = new Date(Date.now() - 60_000);

        const statusDir = join(liveRoot(root), 'status');
        mkdirSync(statusDir, { recursive: true });
        writeFileSync(join(statusDir, 'Donor.json'), JSON.stringify({
            name: 'Donor',
            server,
            at: now - 100_000,
            pos: { x: 3185, z: 3436, level: 0 },
            skills: [{ name: 'Hitpoints', level: 10, xp: 1154 }],
            bank: [{ id: 995, count: 5000 }],
            bankAt: now - 9_600_000, // older than old-settled receipt at now - 9_500_000 -> bank untrusted
        }));
        writeFileSync(join(fleetDir, 'owners.json'), JSON.stringify({
            accounts: {
                Donor: { side: 'local', server },
                Taker: { side: 'local', server },
            },
        }));
        const varrockMeet = [{ x: 3183, z: 3440, level: 0 }, { x: 3182, z: 3440, level: 0 }];
        const oldOrderFile = join(ordersDir, 'old-settled.json');
        writeFileSync(oldOrderFile, JSON.stringify({
            id: 'old-settled', server, from: 'Donor', to: 'Taker', item: 'Coins', count: 500, itemId: 995,
            start: now - 10_000_000, end: now - 9_000_000,
            meet: varrockMeet,
        }));
        const oldReceiptFile = join(receiptsDir, 'old-settled.from.json');
        writeFileSync(oldReceiptFile, JSON.stringify({
            id: 'old-settled', role: 'from', account: 'Donor', server, ok: true, at: now - 9_500_000,
        }));
        const altServerReceipt = join(receiptsDir, 'other-server.from.json');
        writeFileSync(altServerReceipt, JSON.stringify({
            id: 'other-server', role: 'from', account: 'Donor', server: 'localhost:8880', ok: true, at: now - 1_000,
        }));
        const invalidOrder = join(ordersDir, 'bad.json');
        writeFileSync(invalidOrder, '{"broken":true}');
        const activeOrderFile = join(ordersDir, 'active-1.json');
        writeFileSync(activeOrderFile, JSON.stringify({
            id: 'active-1', server, from: 'Donor', to: 'Taker', item: 'Coins', count: 1000, itemId: 995,
            start: now - 10_000, end: now + 60_000,
            meet: varrockMeet,
        }));
        for (const f of [oldOrderFile, oldReceiptFile, altServerReceipt, invalidOrder, activeOrderFile]) {
            utimesSync(f, oldTime, oldTime);
        }

        const first = inspectWorldSnapshot({ root, fleetDir, side: 'local', server, now });
        expect((first.snapshot.activeTransfers ?? []).map(t => t.id)).toEqual(['active-1']);
        expect(first.snapshot.accounts.donor?.bank.trusted).toBe(false);
        // Second call exercises the packed string cache hit path (nowWall - mtimeMs > 1000).
        const second = inspectWorldSnapshot({ root, fleetDir, side: 'local', server, now: now + 500 });
        expect((second.snapshot.activeTransfers ?? []).map(t => t.id)).toEqual(['active-1']);
        expect(second.snapshot.accounts.donor?.bank.trusted).toBe(false);
    });

    test('clearArtisanRecipeCache and clearHaggisBoardsCache rebuild cleanly with identical counts', () => {
        const beforeRecipes = inventoryRecipes().length;
        clearArtisanRecipeCache();
        expect(inventoryRecipes().length).toBe(beforeRecipes);

        const beforeBoards = haggisActivities().length;
        clearHaggisBoardsCache();
        expect(haggisActivities().length).toBe(beforeBoards);
    });
});

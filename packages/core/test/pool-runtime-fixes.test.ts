import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import {
    createCoalescedAtomicWriter,
    renameRetryAsync,
    writeAtomicFileAsync,
} from '../src/atomic-file';
import { bindHostedScope, currentHostedScope } from '../src/bot';
import { clearCargoCache, courierWaiting } from '../src/cargo';
import { createBufferedLogWriter } from '../src/host';
import { stopLoopWatchdog } from '../src/loop-watchdog';
import { clearRecentCommandLines, pidStartedAfterAsync, PROCESS_MATCH_CACHE_MS, processStartTimesAsync, recentCommandLine } from '../src/proc';
import { launchObservations } from '../src/session-recovery-permit';
import { clearShopShelfCache, readShopShelves, recordShopShelfAsync, shelfKey } from '../src/shop-shelf';
import { startStatus } from '../src/status';
import {
    assertWorkerReleaseAsync,
    cachedReleaseFor,
    cachedReleaseForAsync,
    capabilityRevision,
    forgetReleaseMemory,
    readPeerStatuses,
    runtimeTrees,
} from '../src/worker-release';

const dirs: string[] = [];
afterEach(() => {
    stopLoopWatchdog();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    clearCargoCache();
    clearShopShelfCache();
    forgetReleaseMemory();
});

const tempDir = (prefix: string) => {
    const d = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(d);
    return d;
};

test('renameRetryAsync and createCoalescedAtomicWriter avoid blocking the event loop and drop superseded payloads', async () => {
    const dir = tempDir('atomic-async-');
    const target = join(dir, 'status.json');
    let timerTicks = 0;
    const iv = setInterval(() => { timerTicks++; }, 15);
    try {
        let fails = 3;
        await renameRetryAsync('a', 'b', async () => {
            if (fails-- > 0) throw Object.assign(Error('busy'), { code: 'EPERM' });
        }, 10, 10);
        expect(timerTicks).toBeGreaterThanOrEqual(2);

        await writeAtomicFileAsync(target, JSON.stringify({ v: 1 }), { ensureDir: true });
        expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ v: 1 });

        const writer = createCoalescedAtomicWriter(target);
        for (let i = 0; i < 20; i++) writer.schedule(JSON.stringify({ v: i }));
        await writer.drain();
        expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ v: 19 });

        writer.flushSync(JSON.stringify({ v: 'final' }));
        expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ v: 'final' });
    } finally {
        clearInterval(iv);
    }
});

test('startStatus captures HostedScope.env for goal/role/release even when tick callbacks run outside AsyncLocalStorage', async () => {
    const dir = tempDir('status-scope-');
    const name = `ScopeBot${process.pid}`;
    const tickCbs: (() => void)[] = [];
    let tick = 1;
    const state: any = {
        tick: 1,
        player: { worldX: 3200, worldZ: 3200, level: 0, runEnergy: 100, combatLevel: 3 },
        skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }],
        inventory: [],
        equipment: [],
        groundItems: [],
    };
    const sess: any = {
        name,
        tick: () => tick,
        sdk: { getState: () => state },
        onTick: (cb: () => void) => { tickCbs.push(cb); return () => { const idx = tickCbs.indexOf(cb); if (idx >= 0) tickCbs.splice(idx, 1); }; },
    };
    const ctxLog = () => {};
    bindHostedScope(ctxLog, {
        name,
        env: {
            BOT_GOAL: 'aio-market:shop-buy/ranging_guild_bowshop',
            BOT_ROLE: 'gatherer',
            WORKER_RELEASE: 'a'.repeat(64),
            WORKER_ENTRY: 'scripts/aio-market.ts',
            FLEET_RUN_ID: 'run-scope-1',
            TARGET: '75',
            CAP: '5000',
        },
        log: () => {},
        finish: async () => new Promise<never>(() => {}),
        openBot: async () => sess,
        exit: () => { throw Error('unexpected exit'); },
    });

    const ac = new AbortController();
    const status = executionContext.run({ signal: ac.signal, log: ctxLog }, () =>
        startStatus(sess, 'rs-sdk-demo.fly.dev', undefined, undefined, { dir, env: currentHostedScope()?.env }),
    );
    try {
        const file = join(dir, `${name}.json`);
        const initial = JSON.parse(readFileSync(file, 'utf8'));
        expect(initial.goal).toBe('aio-market:shop-buy/ranging_guild_bowshop');
        expect(initial.role).toBe('gatherer');
        expect(initial.workRevision).toBe('a'.repeat(64));
        expect(initial.workEntry).toBe('scripts/aio-market.ts');
        expect(initial.coordinatorRunId).toBe('run-scope-1');
        expect(initial.env).toEqual({ target: '75', cap: '5000' });

        // Fire 12 ticks outside executionContext (simulating LiteClient timer callback) and wait for async coalesce.
        for (let i = 0; i < 12; i++) {
            tick++;
            state.tick = tick;
            for (const cb of tickCbs) cb();
        }
        await status.drain();
        const live = JSON.parse(readFileSync(file, 'utf8'));
        expect(live.tick).toBe(13);
        expect(live.goal).toBe('aio-market:shop-buy/ranging_guild_bowshop');
        expect(live.role).toBe('gatherer');
        expect(live.workRevision).toBe(initial.workRevision);
        expect(live.workEntry).toBe(initial.workEntry);
        expect(live.coordinatorRunId).toBe(initial.coordinatorRunId);
        expect(live.env).toEqual(initial.env);
    } finally {
        status.stop();
    }
});

test('createBufferedLogWriter batches async log writes in order and flushes synchronously on close', async () => {
    const dir = tempDir('buf-log-');
    const file = join(dir, 'bot.log');
    const writer = createBufferedLogWriter(file, 30);
    writer.write('line-1');
    writer.write('line-2\n');
    await writer.flush();
    writer.write('line-3');
    writer.close();
    expect(readFileSync(file, 'utf8')).toBe('line-1\nline-2\nline-3\n');
});

test('readPeerStatuses and cachedReleaseFor respect TTL memoization and clear on forgetReleaseMemory', () => {
    const root = tempDir('release-ttl-');
    const statusDir = join(root, '.practice', 'live', 'status');
    mkdirSync(statusDir, { recursive: true });
    writeFileSync(join(statusDir, 'Alpha.json'), JSON.stringify({ name: 'Alpha', at: 1000 }));

    const t0 = 10_000;
    const first = readPeerStatuses(root, { ttlMs: 3_000, now: t0 });
    expect(first.map(r => r.row.name)).toEqual(['Alpha']);

    writeFileSync(join(statusDir, 'Beta.json'), JSON.stringify({ name: 'Beta', at: 1001 }));
    // Within TTL: returns cached scan without re-reading directory.
    expect(readPeerStatuses(root, { ttlMs: 3_000, now: t0 + 1_000 }).map(r => r.row.name)).toEqual(['Alpha']);
    // After TTL: picks up Beta.
    expect(readPeerStatuses(root, { ttlMs: 3_000, now: t0 + 3_500 }).map(r => r.row.name).sort()).toEqual(['Alpha', 'Beta']);

    forgetReleaseMemory();
    writeFileSync(join(statusDir, 'Gamma.json'), JSON.stringify({ name: 'Gamma', at: 1002 }));
    expect(readPeerStatuses(root, { ttlMs: 3_000, now: t0 + 3_600 }).map(r => r.row.name).sort()).toEqual(['Alpha', 'Beta', 'Gamma']);

    // Verify cachedReleaseFor TTL skips re-statting within ttlMs and refreshes after ttlMs on a lightweight fixture.
    for (const dir of [...runtimeTrees, 'scripts', 'packages/practice/src', 'packages/core/src']) {
        mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'bun.lock'), '');
    writeFileSync(join(root, 'tsconfig.json'), '{}');
    writeFileSync(join(root, 'scripts/worker.ts'), 'export const v = 1;\n');
    writeFileSync(join(root, 'packages/practice/src/supervise.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/practice/src/supervise-host.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/core/src/host.ts'), 'export {};\n');

    forgetReleaseMemory();
    const rev1 = cachedReleaseFor(['scripts/worker.ts'], root, { ttlMs: 3_000, now: 50_000 });
    writeFileSync(join(root, 'scripts/worker.ts'), 'export const v = 2;\n');
    // Within TTL: returns memoized revision without re-statting.
    expect(cachedReleaseFor(['scripts/worker.ts'], root, { ttlMs: 3_000, now: 51_000 })).toBe(rev1);
    // After TTL expires: detects file change and recomputes.
    const rev2 = cachedReleaseFor(['scripts/worker.ts'], root, { ttlMs: 3_000, now: 53_500 });
    expect(rev2).not.toBe(rev1);
});

test('courierWaiting TTL cache avoids repeated FS scans and respects clearCargoCache', () => {
    const dir = tempDir('cargo-ttl-');
    const owned = new Set(['courier']);
    const t0 = 1_750_000_000_000;
    expect(courierWaiting('Worker', { dir, owned, ttlMs: 3_000, now: t0 })).toBe(false);
    writeFileSync(join(dir, 'request-Worker.json'), JSON.stringify({ worker: 'Worker', courier: 'Courier', at: t0, ready: true }));
    // Within TTL: cached false avoids hitting disk every tick.
    expect(courierWaiting('Worker', { dir, owned, ttlMs: 3_000, now: t0 + 1_000 })).toBe(false);
    // After TTL or cache clear: sees the request immediately.
    expect(courierWaiting('Worker', { dir, owned, ttlMs: 3_000, now: t0 + 3_500 })).toBe(true);
    clearCargoCache();
    expect(courierWaiting('Worker', { dir, owned, ttlMs: 3_000, now: t0 + 100 })).toBe(true);
});

test('recordShopShelfAsync persists merged shelf rows without blocking', async () => {
    const base = tempDir('shelf-async-');
    const now = 1_795_771_260_000;
    await recordShopShelfAsync('rs-sdk-demo.fly.dev', 'bowshop', [{ id: 882, count: 10 }], now - 1000, base);
    await recordShopShelfAsync('rs-sdk-demo.fly.dev', 'bowshop', [{ id: 884, count: 5 }], now, base);
    expect(readShopShelves('rs-sdk-demo.fly.dev', now, base)).toEqual({
        [shelfKey(882, 'bowshop')]: { count: 10, at: now - 1000 },
        [shelfKey(884, 'bowshop')]: { count: 5, at: now },
    });
});

test('processStartTimesAsync handles empty PID lists and pidStartedAfterAsync detects PID reuse', async () => {
    const empty = await processStartTimesAsync([]);
    expect(empty).toBeInstanceOf(Map);
    expect(empty?.size).toBe(0);

    const reused = await pidStartedAfterAsync(1234, 10_000, async () => new Map([[1234, 20_000]]));
    expect(reused).toBe(true);
    const same = await pidStartedAfterAsync(1234, 10_000, async () => new Map([[1234, 9_000]]));
    expect(same).toBe(false);
});

test('cachedReleaseForAsync and assertWorkerReleaseAsync offload cold compute without blocking the event loop and detect edits', async () => {
    const root = tempDir('release-async-');
    for (const dir of [...runtimeTrees, 'scripts', 'packages/practice/src', 'packages/core/src']) {
        mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'bun.lock'), '');
    writeFileSync(join(root, 'tsconfig.json'), '{}');
    writeFileSync(join(root, 'scripts/worker.ts'), 'export const v = 1;\n');
    writeFileSync(join(root, 'packages/practice/src/supervise.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/practice/src/supervise-host.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/core/src/host.ts'), 'export {};\n');

    forgetReleaseMemory();
    let ticks = 0;
    let maxGapMs = 0;
    let lastTick = performance.now();
    const iv = setInterval(() => {
        const now = performance.now();
        maxGapMs = Math.max(maxGapMs, now - lastTick);
        lastTick = now;
        ticks++;
    }, 10);
    try {
        // Concurrent cold calls single-flight through the off-thread worker and match sync capabilityRevision.
        const [a, b] = await Promise.all([
            cachedReleaseForAsync(['scripts/worker.ts'], root, { ttlMs: 3_000, now: 100_000 }),
            cachedReleaseForAsync(['scripts/worker.ts'], root, { ttlMs: 3_000, now: 100_000 }),
        ]);
        const expected = capabilityRevision(['scripts/worker.ts'], root);
        expect(a).toBe(expected);
        expect(b).toBe(expected);
        expect(ticks).toBeGreaterThanOrEqual(1);
        expect(maxGapMs).toBeLessThan(250);

        // assertWorkerReleaseAsync accepts matching pin and rejects mismatched or changed source after TTL.
        const env = { WORKER_ENTRY: 'scripts/worker.ts', WORKER_RELEASE: expected };
        expect(await assertWorkerReleaseAsync(env, root, undefined, { ttlMs: 3_000, now: 101_000 })).toBe(expected);

        writeFileSync(join(root, 'scripts/worker.ts'), 'export const v = 2;\n');
        // Within TTL: memoized.
        expect(await assertWorkerReleaseAsync(env, root, undefined, { ttlMs: 3_000, now: 102_000 })).toBe(expected);
        // After TTL: detects modified source off-thread and rejects.
        await expect(assertWorkerReleaseAsync(env, root, undefined, { ttlMs: 3_000, now: 105_000 })).rejects.toThrow('release source changed');
    } finally {
        clearInterval(iv);
    }
});

test('cachedReleaseForAsync clears single-flight entry on rejection without emitting unhandledRejection and retries cleanly', async () => {
    const root = tempDir('release-reject-');
    for (const dir of [...runtimeTrees, 'scripts', 'packages/practice/src', 'packages/core/src']) {
        mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'bun.lock'), '');
    writeFileSync(join(root, 'tsconfig.json'), '{}');
    writeFileSync(join(root, 'scripts/worker.ts'), 'export const v = 1;\n');
    writeFileSync(join(root, 'packages/practice/src/supervise.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/practice/src/supervise-host.ts'), 'export {};\n');
    writeFileSync(join(root, 'packages/core/src/host.ts'), 'export {};\n');

    forgetReleaseMemory();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
        let attempts = 0;
        await expect(cachedReleaseForAsync(['scripts/worker.ts'], root, {
            computeOffThread: async () => {
                attempts++;
                throw Error('transient worker failure');
            },
        })).rejects.toThrow('transient worker failure');
        // Yield a macrotask so any unhandled derived rejection from the cleanup hook would surface.
        await Bun.sleep(20);
        expect(unhandled).toEqual([]);
        expect(attempts).toBe(1);

        // Subsequent retry must not see a stale in-flight entry and must succeed.
        const rev = await cachedReleaseForAsync(['scripts/worker.ts'], root);
        expect(rev).toBe(capabilityRevision(['scripts/worker.ts'], root));
        expect(unhandled).toEqual([]);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

test('recentCommandLine caches PID lookups within PROCESS_MATCH_CACHE_MS and launchObservations memoizes source/capability/processStarts', () => {
    clearRecentCommandLines();
    let reads = 0;
    const reader = (pid: number) => {
        reads++;
        return `bun session-recovery.ts --pid=${pid}`;
    };
    const t0 = 500_000;
    expect(recentCommandLine(42424, t0, reader)).toBe('bun session-recovery.ts --pid=42424');
    expect(recentCommandLine(42424, t0 + 1_000, reader)).toBe('bun session-recovery.ts --pid=42424');
    expect(recentCommandLine(42424, t0 + PROCESS_MATCH_CACHE_MS - 1, reader)).toBe('bun session-recovery.ts --pid=42424');
    expect(reads).toBe(1);
    expect(recentCommandLine(42424, t0 + PROCESS_MATCH_CACHE_MS, reader)).toBe('bun session-recovery.ts --pid=42424');
    expect(reads).toBe(2);
    clearRecentCommandLines();

    let sourceCalls = 0;
    let capCalls = 0;
    const obs = launchObservations({
        source: () => { sourceCalls++; return 'a'.repeat(64); },
        capability: cap => { capCalls++; return `rev:${String(cap)}`; },
    });
    expect(obs.source!()).toBe('a'.repeat(64));
    expect(obs.source!()).toBe('a'.repeat(64));
    expect(sourceCalls).toBe(1);
    expect(obs.capability!('skiller')).toBe('rev:skiller');
    expect(obs.capability!('skiller')).toBe('rev:skiller');
    expect(capCalls).toBe(1);
    expect(typeof obs.processStarts).toBe('function');
});

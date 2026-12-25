import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireAsyncFleetLease, FLEET_LEASE_GIT_BUDGET_MS, writeFence } from '../../core/src/fleet-lease';
import { DRAIN_STOP_MS } from '../../core/src/live-update-pending';
import {
    createTickProfiler,
    FLEET_LEASE_RETRY_MAX_MS,
    hostPoolEnv,
    leaseRetryDelayMs,
    MAX_RECOVERY_DISPATCHES_PER_TICK,
    needsReleaseCheck,
    POOL_MAX_BOTS,
    RELEASE_PAUSE_BASE_MS,
    RELEASE_PAUSE_MAX_MS,
    releasePauseBackoffMs,
    releasePauseWaitMs,
    requestLeaseStops,
    startable,
} from '../src/swarm';
import { dedupeEnded, setEndedCaseInsensitive, type EndRecord } from '../src/swarm-stop';

const never = () => Infinity;

test('lease loss cancels offline pooled workers and requests logout for every owned account', () => {
    const stopped: string[] = [], canceled: string[] = [];
    const runs = [{ accounts: ['Scout', 'Miner'], poolId: 'pool-1' }, { accounts: ['Runner'] }];
    const count = requestLeaseStops(runs, ['Recovery', 'Runner'], account => stopped.push(account),
        (run, account) => canceled.push(run.poolId + ':' + account));
    expect(stopped.sort()).toEqual(['Miner', 'Recovery', 'Runner', 'Scout']);
    expect(canceled).toEqual(['pool-1:Scout', 'pool-1:Miner']);
    expect(count).toBe(4);
    expect(requestLeaseStops([], [], () => {}, () => {})).toBe(0);
});

test('a held non-death end runs once more after the job release changes', () => {
    for (const reason of ['refused after 1 runs', 'blocked after 2 runs', 'gave-up after 3 runs', 'stopped after 1 runs', 'exit 1']) {
        const ended = new Map([['Rod', { at: 1, reason, revision: 'sig', release: 'rel-a' }]]);
        // Same mission, same release: still held.
        expect(startable(['Rod'], true, ended, never, undefined, 'sig', () => false, () => true, 'rel-a').blocked.Rod).toBe(`ended: ${reason}`);
        // A new release of the job's entries: one more start.
        expect(startable(['Rod'], true, ended, never, undefined, 'sig', () => false, () => true, 'rel-b').start).toEqual(['Rod']);
    }
});

test('a death, an end with no release, or a stop file stays held on a new release', () => {
    const died = new Map([['Rod', { at: 1, reason: 'died after 1 runs', revision: 'sig', release: 'rel-a' }]]);
    expect(startable(['Rod'], true, died, never, undefined, 'sig', () => false, () => true, 'rel-b').start).toEqual([]);
    const old = new Map([['Rod', { at: 1, reason: 'refused after 1 runs', revision: 'sig' }]]);
    expect(startable(['Rod'], true, old, never, undefined, 'sig', () => false, () => true, 'rel-b').start).toEqual([]);
    const blocked = new Map([['Rod', { at: 1, reason: 'blocked after 2 runs', revision: 'sig', release: 'rel-a' }]]);
    expect(startable(['Rod'], true, blocked, never, undefined, 'sig', () => true, () => true, 'rel-b').blocked.Rod).toBe('paused: stop file');
    // No current release (entries unresolved): held.
    expect(startable(['Rod'], true, blocked, never, undefined, 'sig', () => false, () => true, undefined).start).toEqual([]);
});

test('a completed job that does not repeat stays ended on a new release', () => {
    const done = new Map([['Rod', { at: 1, reason: 'done after 1 runs', revision: 'sig', release: 'rel-a' }]]);
    expect(startable(['Rod'], false, done, never, undefined, 'sig', () => false, () => true, 'rel-b').start).toEqual([]);
});

test('release-paused applies 15s->60s exponential backoff in startable before retrying', () => {
    expect(RELEASE_PAUSE_BASE_MS).toBe(15_000);
    expect(RELEASE_PAUSE_MAX_MS).toBe(60_000);
    expect(releasePauseBackoffMs(1)).toBe(15_000);
    expect(releasePauseBackoffMs(2)).toBe(30_000);
    expect(releasePauseBackoffMs(3)).toBe(60_000);
    expect(releasePauseBackoffMs(5)).toBe(60_000);

    const end = { at: 100_000, reason: 'release-paused after 1 runs', revision: 'sig', release: 'rel-a' };
    expect(releasePauseWaitMs(end, 1, 105_000)).toBe(10_000);
    expect(releasePauseWaitMs(end, 2, 120_000)).toBe(10_000);
    expect(releasePauseWaitMs(end, 1, 115_000)).toBe(0);

    const ended = new Map([['Rod', end]]);
    const blocked = startable(['Rod'], true, ended, never, undefined, 'sig', () => false, () => true, 'rel-a', () => 10_000);
    expect(blocked.start).toEqual([]);
    expect(blocked.blocked.Rod).toBe('paused: worker release backoff (10s)');

    const ready = startable(['Rod'], true, ended, never, undefined, 'sig', () => false, () => true, 'rel-a', () => 0);
    expect(ready.start).toEqual(['Rod']);
});

test('swarm host pool env delegates to hostPoolBunEnv with bounded RAM cap, caps POOL_MAX_BOTS at 4, and bounds DRAIN_STOP_MS to 5 min', () => {
    expect(POOL_MAX_BOTS).toBe(4);
    expect(DRAIN_STOP_MS).toBe(5 * 60_000);
    expect(MAX_RECOVERY_DISPATCHES_PER_TICK).toBe(1);
    expect(FLEET_LEASE_GIT_BUDGET_MS).toBe(60_000);
    const env = hostPoolEnv({
        BUN_JSC_forceRAMSize: '268435456',
        BUN_JSC_numberOfGCMarkers: '1',
        BUN_JSC_useConcurrentGC: '0',
        BUN_JSC_useDFGJIT: '0',
        BUN_JSC_forceMiniVMMode: '1',
        BUN_JSC_jitMemoryReservationSize: '8388608',
        UV_THREADPOOL_SIZE: '2',
        DEMO_OK: '1',
    });
    expect(env.BUN_JSC_forceRAMSize).toBe(String((256 + 4 * 128) * 1024 * 1024));
    expect(env.BUN_JSC_numberOfGCMarkers).toBe('2');
    expect(env.BUN_JSC_useConcurrentGC).toBe('1');
    expect(env.BUN_JSC_useDFGJIT).toBe('1');
    expect(env.BUN_JSC_forceMiniVMMode).toBe('0');
    expect(env.BUN_JSC_jitMemoryReservationSize).toBe('16777216');
    expect(env.UV_THREADPOOL_SIZE).toBe('4');
    expect(env.DEMO_OK).toBe('1');
});

test('needsReleaseCheck skips expensive release hashing unless a non-death/non-done end holds a matching release', () => {
    const map = (rows: [string, { at: number; reason: string; revision?: string; release?: string }][]) =>
        new Map(rows.map(([k, v]) => [k.toLowerCase(), [k, v] as [string, typeof v]]));
    expect(needsReleaseCheck(['Rod'], map([]), 'sig-1', () => true)).toBe(false);
    expect(needsReleaseCheck(['Rod'], map([['Rod', { at: 1, reason: 'stopped', revision: 'sig-1' }]]), 'sig-1', () => true)).toBe(false);
    expect(needsReleaseCheck(['Rod'], map([['Rod', { at: 1, reason: 'died after 1 runs', revision: 'sig-1', release: 'r1' }]]), 'sig-1', () => true)).toBe(false);
    expect(needsReleaseCheck(['Rod'], map([['Rod', { at: 1, reason: 'done after 1 runs', revision: 'sig-1', release: 'r1' }]]), 'sig-1', () => true)).toBe(false);
    expect(needsReleaseCheck(['Rod'], map([['Rod', { at: 1, reason: 'stopped', revision: 'sig-old', release: 'r1' }]]), 'sig-new', () => true)).toBe(false);
    expect(needsReleaseCheck(['Rod'], map([['Rod', { at: 1, reason: 'stopped', revision: 'sig-1', release: 'r1' }]]), 'sig-1', () => true)).toBe(true);
});

test('tick profiler tracks p50/p95/max and flags ticks over 2000ms; lease retry delay applies bounded jittered backoff', () => {
    const prof = createTickProfiler(10);
    const fast = prof.record({ totalMs: 40, brainMs: 10, scanMs: 15, startMs: 5, writeMs: 10 });
    expect(fast.slow).toBe(false);
    const slow = prof.record({ totalMs: 2500, brainMs: 2200, scanMs: 200, startMs: 50, writeMs: 50 });
    expect(slow.slow).toBe(true);
    const summary = prof.summary();
    expect(summary.count).toBe(2);
    expect(summary.slowCount).toBe(1);
    expect(summary.maxMs).toBe(2500);
    expect(summary.p95Ms).toBe(2500);

    const d1 = leaseRetryDelayMs(1, () => 0);
    const d2 = leaseRetryDelayMs(2, () => 0);
    const dMax = leaseRetryDelayMs(10, () => 1);
    expect(d2).toBeGreaterThan(d1);
    expect(dMax).toBeLessThanOrEqual(FLEET_LEASE_RETRY_MAX_MS);
});

test('the lease start and each renewal get the long Git budget, the ref is read before and after a renewal that does not land, and its error names the Git error', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lease-budget-'));
    try {
        const at = Date.now(), budgets: number[] = [];
        let startWindow: unknown;
        const holder = 'local:' + randomUUID(), sha = 'a'.repeat(40);
        writeFence(root, holder, at + 8 * 60_000);
        const lease = await acquireAsyncFleetLease(root, 'local', {
            now: () => at,
            acquireInitial: ((_root: string, _side: string, _now: unknown, start: unknown) => {
                startWindow = start;
                return { holder, at, commit: sha, allows: () => true };
            }) as never,
            window: ((_root: string, _authority?: string, budgetMs?: number) => {
                budgets.push(budgetMs!);
                return async (args: string[]) => {
                    if (args[0] === 'ls-remote') return sha + '\trefs/heads/fleet-lease/local';
                    if (args.includes('push')) throw Error('fleet controller lease authority timed out');
                    return args.includes('commit-tree') || args[0] === 'hash-object' ? 'b'.repeat(40) : sha;
                };
            }) as never,
        });
        for (let i = 0; i < 4; i++) await expect(lease.renewAsync()).rejects.toThrow(/did not land; .*: fleet controller lease authority timed out/);
        // The first window is the tree of the records. A look at the ref has 30 s.
        const [tree, renewal, look] = [60_000, 60_000, 30_000];
        expect(budgets).toEqual([tree, renewal, look, look, renewal, look, look, renewal, look, look, renewal, look]);
        expect(startWindow).toBeFunction();
        expect(lease.consecutiveFailures).toBe(4);
        expect(lease.allows()).toBe(true);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('setEndedCaseInsensitive and dedupeEnded prevent duplicate-case account keys in ended maps', () => {
    const ended = new Map<string, EndRecord>([['Spitroaster', { at: 100, reason: 'blocked' }]]);
    setEndedCaseInsensitive(ended, 'spitroaster', { at: 200, reason: 'done' });
    expect([...ended.entries()]).toEqual([['spitroaster', { at: 200, reason: 'done' }]]);

    const legacy = new Map<string, EndRecord>([
        ['Spitroaster', { at: 300, reason: 'died' }],
        ['spitroaster', { at: 200, reason: 'done' }],
        ['Other', { at: 150, reason: 'stopped' }],
    ]);
    expect([...dedupeEnded(legacy).entries()]).toEqual([
        ['Spitroaster', { at: 300, reason: 'died' }],
        ['Other', { at: 150, reason: 'stopped' }],
    ]);
});

test('a controller start tries its lease claim again after a network fault, and ends at once for another holder', async () => {
    const { claimLeaseAtStart } = await import('../src/swarm');
    const fault = Error("fleet controller lease authority unavailable or changed: fatal: unable to access 'https://github.com/': Recv failure: Connection was reset");
    let calls = 0, waited = 0;
    const pause = async (ms: number) => { waited += ms; };
    expect(await claimLeaseAtStart(async () => { if (++calls < 3) throw fault; return 'held'; }, pause)).toBe('held');
    expect([calls, waited]).toEqual([3, 20_000]);
    calls = 0;
    await expect(claimLeaseAtStart(async () => { calls++; throw Error('fleet controller lease held by another checkout'); }, pause)).rejects.toThrow('held by another');
    expect(calls).toBe(1);
    calls = 0; waited = 0;
    await expect(claimLeaseAtStart(async () => { calls++; throw fault; }, pause)).rejects.toThrow('Connection was reset');
    expect([calls, waited]).toEqual([13, 120_000]);
});

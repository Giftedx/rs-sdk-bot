import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify, keptHostLine, lastResults } from '../../practice/src/supervise-host';

const dir = mkdtempSync(join(tmpdir(), 'loop-watchdog-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const child = join(import.meta.dir, 'fixtures', 'loop-stall-child.ts');

type RunResult = { out: string; code: number; ms: number; status: any };
const run = async (name: string, env: Record<string, string>): Promise<RunResult> => {
    const file = join(dir, `${name}.json`), t0 = performance.now();
    const p = Bun.spawn([process.execPath, 'run', child, file], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { out, code, ms: performance.now() - t0, status: JSON.parse(readFileSync(file, 'utf8')) };
};

// Launch the 4 independent child-process watchdog scenarios in parallel to overlap startup and stall waits.
const pending = new Map<string, Promise<RunResult>>();
const CHILD_SCENARIOS: Record<string, Record<string, string>> = {
    Blocked: { STALL_MS: '550', BLOCK_MS: '30000', DELAY_MS: '200' },
    Hosted: { STALL_MS: '550', BLOCK_MS: '30000', DELAY_MS: '200', HOSTED: '1' },
    Short: { STALL_MS: '2500', BLOCK_MS: '200', DELAY_MS: '200' },
    WorkerFallback: { STALL_MS: '550', BLOCK_MS: '30000', DELAY_MS: '200', LOOP_WATCHDOG_MODE: 'worker' },
};
beforeAll(() => {
    for (const [name, env] of Object.entries(CHILD_SCENARIOS)) {
        pending.set(name, run(name, env));
    }
});
const getRun = (name: string) => pending.get(name) ?? run(name, CHILD_SCENARIOS[name]!);

test('a blocked event loop is reported with its last log line, marked stalled in the status file, and ends the process', async () => {
    // The loop blocks for 30 s; the watchdog ends it after 0.7 s with no beat.
    const r = await getRun('Blocked');
    expect(r.out).toContain('READY');
    expect(r.out).not.toContain('UNBLOCKED');
    expect(r.out).toMatch(/^RESULT fail stalled: event loop blocked for \d+ s; last log line: WALK fixture phase before the block$/m);
    expect(r.code).not.toBe(0);
    expect(r.ms).toBeLessThan(20_000);
    expect(r.status.result).toStartWith('fail stalled');
    expect(r.status.stalled.phase).toBe('WALK fixture phase before the block');
}, 60_000);

test('a hosted session names its own last line, and the host supervisor ends the account as blocked', async () => {
    const r = await getRun('Hosted');
    expect(r.out).toContain('last log line: [Fixture] WALK fixture phase before the block');
    // supervise-host.ts keeps only `[account] RESULT` lines and stops the account on a stall instead of a retry.
    const kept = r.out.split(/\r?\n/).filter(l => keptHostLine(l)).join('\n'), res = lastResults(kept).get('Hosted');
    expect(res).toStartWith('RESULT fail stalled');
    expect(classify(res, false)).toBe('blocked');
}, 60_000);

test('a loop that blocks for less than the stall bound is left alone', async () => {
    const r = await getRun('Short');
    expect(r.out).toContain('UNBLOCKED');
    expect(r.out).not.toContain('RESULT fail stalled');
    expect(r.code).toBe(0);
    expect(r.status.result).toBe('');
}, 60_000);

test('worker fallback mode reports a blocked loop identically to the native watchdog', async () => {
    const r = await getRun('WorkerFallback');
    expect(r.out).toContain('READY');
    expect(r.out).not.toContain('UNBLOCKED');
    expect(r.out).toMatch(/^RESULT fail stalled: event loop blocked for \d+ s; last log line: WALK fixture phase before the block$/m);
    expect(r.code).not.toBe(0);
    expect(r.status.result).toStartWith('fail stalled');
}, 60_000);

test('startLoopWatchdog and stopLoopWatchdog start, watch, and stop cleanly without lingering', async () => {
    const { startLoopWatchdog, stopLoopWatchdog, watchStatusFile, noteLoopPhase } = await import('../src/loop-watchdog');
    startLoopWatchdog({ stallMs: 60_000, beatMs: 50, exit: false });
    noteLoopPhase('phase-1');
    const unwatch = watchStatusFile(join(dir, 'noop.json'));
    await Bun.sleep(40);
    unwatch();
    stopLoopWatchdog();
    // Restarting after stop must also succeed cleanly.
    startLoopWatchdog({ stallMs: 60_000, beatMs: 50, exit: false });
    await Bun.sleep(30);
    stopLoopWatchdog();
});

test('loop lag sampler emits LOOP_LAG reports with breadcrumbs on main-thread blocks >500ms', async () => {
    const {
        startLoopWatchdog,
        stopLoopWatchdog,
        recordLoopPhase,
        recentLoopBreadcrumbs,
        resetLoopBreadcrumbs,
        noteLoopPhase,
    } = await import('../src/loop-watchdog');
    resetLoopBreadcrumbs();
    const reports: any[] = [];
    startLoopWatchdog({
        stallMs: 60_000,
        beatMs: 500,
        lagSampleMs: 50,
        exit: false,
        onLag: r => reports.push(r),
    });
    try {
        for (let i = 0; i < 20; i++) recordLoopPhase(`step-${i}`);
        // Consecutive identical entries deduplicate and ring buffer caps at 16.
        recordLoopPhase('step-19');
        expect(recentLoopBreadcrumbs(20)).toHaveLength(16);
        expect(recentLoopBreadcrumbs(3)).toEqual(['step-17', 'step-18', 'step-19']);
        noteLoopPhase('phase-before-block');
        await Bun.sleep(55);
        // Synchronous block of ~570ms triggers the >=500ms warn tier without hitting 60s stall.
        const end = performance.now() + 570;
        while (performance.now() < end) { /* intentional sync block */ }
        await Bun.sleep(60);
        expect(reports.length).toBeGreaterThanOrEqual(1);
        const hit = reports.find(r => r.lagMs >= 500);
        expect(hit).toBeDefined();
        expect(hit.tier).toBe('warn');
        expect(hit.lastPhase).toBe('phase-before-block');
        expect(hit.breadcrumbs).toContain('phase-before-block');
        expect(hit.rssMb).toBeGreaterThan(0);
        expect(hit.heapMb).toBeGreaterThanOrEqual(0);
    } finally {
        stopLoopWatchdog();
        resetLoopBreadcrumbs();
    }
});

test('parseStallPhase extracts phase and breadcrumbs without altering RESULT phase text', async () => {
    const { parseStallPhase } = await import('../src/loop-watchdog-worker');
    const { BREADCRUMB_SEPARATOR } = await import('../src/loop-watchdog');
    const parsed = parseStallPhase(`WALK target${BREADCRUMB_SEPARATOR}${JSON.stringify(['pool:start:bot', 'WALK target'])}`);
    expect(parsed.phase).toBe('WALK target');
    expect(parsed.breadcrumbs).toEqual(['pool:start:bot', 'WALK target']);
    const plain = parseStallPhase('plain phase');
    expect(plain).toEqual({ phase: 'plain phase', breadcrumbs: [] });
});

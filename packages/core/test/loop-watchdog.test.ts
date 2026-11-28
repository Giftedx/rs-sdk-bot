import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify, keptHostLine, lastResults } from '../../practice/src/supervise-host';

const dir = mkdtempSync(join(tmpdir(), 'loop-watchdog-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const child = join(import.meta.dir, 'fixtures', 'loop-stall-child.ts');

const run = async (name: string, env: Record<string, string>) => {
    const file = join(dir, `${name}.json`), t0 = performance.now();
    const p = Bun.spawn([process.execPath, 'run', child, file], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { out, code, ms: performance.now() - t0, status: JSON.parse(readFileSync(file, 'utf8')) };
};

test('a blocked event loop is reported with its last log line, marked stalled in the status file, and ends the process', async () => {
    // The loop blocks for 30 s; the watchdog ends it after 1.5 s with no beat.
    const r = await run('Blocked', { STALL_MS: '1500', BLOCK_MS: '30000' });
    expect(r.out).toContain('READY');
    expect(r.out).not.toContain('UNBLOCKED');
    expect(r.out).toMatch(/^RESULT fail stalled: event loop blocked for \d+ s; last log line: WALK fixture phase before the block$/m);
    expect(r.code).not.toBe(0);
    expect(r.ms).toBeLessThan(20_000);
    expect(r.status.result).toStartWith('fail stalled');
    expect(r.status.stalled.phase).toBe('WALK fixture phase before the block');
}, 60_000);

test('a hosted session names its own last line, and the host supervisor ends the account as blocked', async () => {
    const r = await run('Hosted', { STALL_MS: '1500', BLOCK_MS: '30000', HOSTED: '1' });
    expect(r.out).toContain('last log line: [Fixture] WALK fixture phase before the block');
    // supervise-host.ts keeps only `[account] RESULT` lines and stops the account on a stall instead of a retry.
    const kept = r.out.split(/\r?\n/).filter(l => keptHostLine(l)).join('\n'), res = lastResults(kept).get('Hosted');
    expect(res).toStartWith('RESULT fail stalled');
    expect(classify(res, false)).toBe('blocked');
}, 60_000);

test('a loop that blocks for less than the stall bound is left alone', async () => {
    const r = await run('Short', { STALL_MS: '5000', BLOCK_MS: '1000' });
    expect(r.out).toContain('UNBLOCKED');
    expect(r.out).not.toContain('RESULT fail stalled');
    expect(r.code).toBe(0);
    expect(r.status.result).toBe('');
}, 60_000);

test('worker fallback mode reports a blocked loop identically to the native watchdog', async () => {
    const r = await run('WorkerFallback', { STALL_MS: '1500', BLOCK_MS: '30000', LOOP_WATCHDOG_MODE: 'worker' });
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
    await Bun.sleep(80);
    unwatch();
    stopLoopWatchdog();
    // Restarting after stop must also succeed cleanly.
    startLoopWatchdog({ stallMs: 60_000, beatMs: 50, exit: false });
    await Bun.sleep(60);
    stopLoopWatchdog();
});

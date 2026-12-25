// What the PC does to a live run: a disk that takes no write, and memory that other programs hold.
import { expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyLiveEnd } from '../../packages/fleet/src/live-repair';
import { freeMemoryForStage, runInProcessStage, saveState, waitForChildOutput, writeReceipt } from './live-runner';
import { stateFileFor, type StageReceipt } from './stage-receipt';

/** Runs `stage` with a stage log that refuses every write: its path is a folder. */
async function withLostLog(stage: (log: string, dir: string) => Promise<void>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), 'stage-log-lost-')), log = join(dir, 'stage.log'), guard = process.env.OWN_KILL_LOOT_GUARD;
    mkdirSync(log);
    process.env.OWN_KILL_LOOT_GUARD = '0';
    try { await stage(log, dir); }
    finally {
        if (guard === undefined) delete process.env.OWN_KILL_LOOT_GUARD;
        else process.env.OWN_KILL_LOOT_GUARD = guard;
        rmSync(dir, { recursive: true, force: true });
    }
}

test('a child stage keeps its result when its log takes no line', () => withLostLog(async log => {
    const child = Bun.spawn(['bun', '-e', "console.log('RESULT ok stage'); console.error('WARN two'); process.exitCode = 3;"], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const { code, text } = await waitForChildOutput(child, log);
    expect(code).toBe(3);
    expect(text).toContain('RESULT ok stage');
    expect(text).toContain('WARN two');
}));

test('an in-process stage keeps its result when its log takes no line, and a stage fault still fails it', () => withLostLog(async (log, dir) => {
    const run = (body: string) => {
        const script = join(dir, `stage-${body.length}.ts`);
        writeFileSync(script, `export async function run() { ${body} }`);
        return runInProcessStage({ id: 'plan-00-x', kind: 'module', script, outputs: {} }, `LostLog${Date.now().toString(36).slice(-5)}`, '', {}, log, null, true);
    };
    expect(await run('console.log(1);')).toMatchObject({ code: 0, session: null });
    const failed = await run("throw new TypeError('script fault');");
    expect(failed.code).toBe(1);
    expect(failed.text).toContain('script fault');
}));

test('a disk that takes no state file and no receipt does not end the run; the next good write holds the state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'live-state-lost-')), refused = join(dir, 'refused');
    // No file can go under a path that is itself a file.
    writeFileSync(refused, '');
    try {
        const state = { account: 'Runner', alt: '', stages: { 'plan-00-x': { status: 'passed' as const } } };
        const receipt = { account: 'Runner', stage: 'plan-00-x', finishedAt: '2026-12-25T00:00:00.000Z' } as StageReceipt;
        saveState(state, refused);
        saveState(state, dir);
        expect(JSON.parse(readFileSync(stateFileFor(dir, 'Runner', ''), 'utf8')).stages).toEqual(state.stages);
        expect(writeReceipt(receipt, refused)).toContain('plan-00-x-2026-12-25T00-00-00-000Z.json');
        expect(JSON.parse(readFileSync(writeReceipt(receipt, dir), 'utf8'))).toEqual(receipt);
        expect(readFileSync(join(dir, 'receipts.jsonl'), 'utf8')).toBe(JSON.stringify(receipt) + '\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

/** The free memory before a stage whose readings are `gib` (the last one repeats), with the lines it printed. */
async function memoryGate(gib: number[], held: () => string | null = () => null) {
    const out = { logouts: 0, waitedMs: 0, lines: [] as string[], free: null as number | null, error: '' };
    const spy = spyOn(console, 'log').mockImplementation((line: string) => { out.lines.push(line); });
    try {
        out.free = await freeMemoryForStage('plan-21-x', async () => { out.logouts++; }, held,
            () => gib.length > 1 ? gib.shift()! : gib[0]!, async ms => { out.waitedMs += ms; });
    } catch (e) { out.error = (e as Error).message; }
    finally { spy.mockRestore(); }
    return out;
}

test('a short dip of the free memory before a stage: the account logs out once and the same process goes on', async () => {
    expect(await memoryGate([4.5])).toEqual({ logouts: 0, waitedMs: 0, lines: [], free: 4.5, error: '' });
    const dip = await memoryGate([3.27, 3.3, 3.9, 4.4, 5.1]);
    expect(dip).toMatchObject({ logouts: 1, waitedMs: 15_000, free: 5.1, error: '' });
    expect(dip.lines.map(l => l.split(' {')[0])).toEqual(['[live-runner] LOW_MEMORY_WAIT', '[live-runner] LOW_MEMORY_WAIT_END']);
});

test('memory that stays low ends the run after ten minutes, and the controller starts it again', async () => {
    const low = await memoryGate([3.27]);
    expect(low).toMatchObject({ logouts: 1, waitedMs: 600_000, free: null, error: 'Aborted before plan-21-x: free RAM 3.27 GiB < 4.50 GiB' });
    expect(classifyLiveEnd({ reason: 'gave-up after 1 runs', runnerLine: `[live-runner] ${low.error}` })).toMatchObject({ kind: 'low-ram', retry: true });
});

test('a stop file ends the wait for memory at once', async () => {
    let reads = 0;
    const held = await memoryGate([3.27], () => ++reads > 2 ? 'stop file present at x/.practice/stop-HaggisNew' : null);
    expect(held).toMatchObject({ logouts: 1, waitedMs: 10_000, free: null, error: 'Aborted before plan-21-x: stop file present at x/.practice/stop-HaggisNew' });
});

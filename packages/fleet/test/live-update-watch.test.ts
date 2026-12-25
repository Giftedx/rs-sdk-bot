import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CPU_PRIORITY_HIGH } from '../../core/src/process-priority';
import { runAgentSubprocess } from '../src/fleet-agent';
import { fetchMaster, LS_MASTER, type Git } from '../src/git';
import { bringMaster, LIVE_UPDATE_LOCK, runLiveUpdateCli } from '../src/live-update/reload';
import { MASTER_POLL_MS, REPEAT_LINE_MS, UPDATE_PASS_MS, updateDue, updateOutcome, WAIT_RETRY_MS, watchMaster } from '../src/master-watch';

const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const CURRENT = 'RESULT ok live-update none: current', MOVED = 'RESULT ok live-update moved a..b files=1';
const WAIT = 'RESULT ok live-update wait: the live run of IrnBru loads x.ts (behind 1)', FAIL = 'RESULT fail live-update fetch: git timed out after 30000ms';

// A watch with a clock and a GitHub of its own. `answers` holds the result lines of the next passes; without one a pass is current.
function world() {
    const w = { now: 1_000_000, head: A as string | Error, held: false, answers: [] as string[], passes: [] as (string | null)[], lines: [] as string[] };
    const watch = watchMaster({
        now: () => w.now,
        held: () => w.held,
        head: async () => { if (w.head instanceof Error) throw w.head; return w.head; },
        update: async head => { w.passes.push(head); return w.answers.shift() ?? CURRENT; },
        log: line => w.lines.push(line),
    });
    const poll = async (after = MASTER_POLL_MS) => { w.now += after; await watch.poll(); };
    return { w, watch, poll };
}

describe('the agent answers a new head of master', () => {
    test('a new head starts a pass at the next poll, and a known head does not', async () => {
        const { w, poll } = world();
        await poll();
        expect(w.passes).toEqual([A]);
        await poll();
        await poll();
        expect(w.passes).toEqual([A]);
        w.head = B;
        w.answers = [MOVED];
        await poll();
        expect(w.passes).toEqual([A, B]);
        expect(w.lines).toEqual([MOVED]);
        await poll(UPDATE_PASS_MS);
        expect(w.passes).toEqual([A, B, B]);
    });

    test('a failed pass runs again at the next poll, with one line for the same failure and one for its end', async () => {
        const { w, poll } = world();
        w.answers = [FAIL, FAIL, CURRENT, CURRENT];
        await poll();
        await poll();
        await poll();
        await poll();
        expect(w.passes).toHaveLength(3);
        expect(w.lines).toEqual([FAIL, CURRENT]);
    });

    test('a pass that waits runs again after a minute, and slower while the wait lasts', async () => {
        const { w, poll } = world();
        w.answers = Array(500).fill(WAIT);
        await poll();
        await poll(WAIT_RETRY_MS - 1);
        expect(w.passes).toHaveLength(1);
        await poll(1);
        expect(w.passes).toHaveLength(2);
        for (let i = 0; i < 2 * 60 * 5; i++) await poll();
        // Five hours of the same wait: the pause has grown to the time between two passes without news.
        expect(w.passes.length).toBeLessThan(70);
        expect(w.lines).toHaveLength(5 * 60 * 60_000 / REPEAT_LINE_MS);
        const before = w.passes.length;
        w.head = B;
        await poll();
        expect(w.passes.slice(before)).toEqual([B]);
    });

    test('GitHub without an answer is one line, and starts no pass before the usual time', async () => {
        const { w, poll } = world();
        w.answers = [FAIL];
        await poll();
        w.head = Error('git ls-remote unavailable or changed: Could not resolve host');
        await poll();
        await poll();
        expect(w.passes).toEqual([A]);
        expect(w.lines).toEqual([FAIL, 'RESULT fail live-update poll: git ls-remote unavailable or changed: Could not resolve host']);
        await poll(UPDATE_PASS_MS);
        expect(w.passes).toEqual([A, null]);
        w.head = A;
        await poll();
        expect(w.passes).toEqual([A, null, A]);
    });

    test('nothing starts while the agent is held, and one pass runs at a time', async () => {
        const { w, watch, poll } = world();
        w.held = true;
        await poll();
        expect(w.passes).toEqual([]);
        let end = (_line: string) => {};
        const slow = watchMaster({ head: async () => A, update: () => new Promise(done => { end = done; }), log: () => {} });
        const running = slow.poll();
        await Bun.sleep(0);
        expect(slow.busy()).toBe(true);
        await slow.poll();
        end(CURRENT);
        await running;
        expect(slow.busy()).toBe(false);
        expect(watch.busy()).toBe(false);
    });

    test('the result line says if a pass is done, waits or failed', () => {
        const last = (line: string) => ({ at: 0, head: A, outcome: updateOutcome(line), since: 0 });
        for (const line of [CURRENT, MOVED, 'RESULT ok live-update vendor: applied the SDK patch to vendor/rs-sdk']) expect(updateDue(last(line), A, WAIT_RETRY_MS)).toBe(false);
        for (const line of [WAIT, 'RESULT ok live-update paused by stop file', 'RESULT ok live-update vendor: the SDK patch waits for the live run of X']) {
            expect(updateDue(last(line), A, MASTER_POLL_MS)).toBe(false);
            expect(updateDue(last(line), A, WAIT_RETRY_MS)).toBe(true);
        }
        for (const line of [FAIL, 'RESULT fail live-update exit 1: error: x', '']) expect(updateDue(last(line), A, MASTER_POLL_MS)).toBe(true);
    });
});

describe('a pass fetches only a head that is new here', () => {
    // A git that knows origin/master as `here` and GitHub's master as `there`. A fetch moves `here`, or fails.
    const fake = (here: string | null, there: string | null, fetched: { ok: boolean; out: string; here?: string } = { ok: true, out: '' }) => {
        const calls: string[] = [];
        const git: Git = (...args) => {
            const verb = args.find(a => ['rev-parse', 'ls-remote', 'fetch'].includes(a))!;
            calls.push(verb);
            if (verb === 'rev-parse') return here ? { ok: true, out: here } : { ok: false, out: 'git ended with exit code 1 and no message' };
            if (verb === 'ls-remote') { expect(args).toEqual([...LS_MASTER]); return there ? { ok: true, out: `${there}\trefs/heads/master` } : { ok: false, out: 'git timed out after 30000ms' }; }
            expect(args).toEqual(fetchMaster(here !== null));
            here = fetched.here ?? (fetched.ok ? there ?? B : here);
            return fetched;
        };
        return { git, calls };
    };

    test('it asks first, and a head that is here needs no fetch', () => {
        const same = fake(A, A);
        expect(bringMaster(same.git, null)).toEqual({ ok: true, seconds: null });
        expect(same.calls).toEqual(['ls-remote', 'rev-parse']);
        const fresh = fake(A, B);
        expect(bringMaster(fresh.git, null)).toMatchObject({ ok: true, seconds: expect.any(Number) });
        expect(fresh.calls).toEqual(['ls-remote', 'rev-parse', 'fetch']);
        expect(bringMaster(fake(null, B).git, null).ok).toBe(true);
        expect(bringMaster(fake(A, null).git, null)).toEqual({ ok: false, line: 'RESULT fail live-update ls-remote: git timed out after 30000ms' });
    });

    test('a caller that has just read the head saves the question', () => {
        const told = fake(A, null);
        expect(bringMaster(told.git, B).ok).toBe(true);
        expect(told.calls).toEqual(['rev-parse', 'fetch']);
    });

    test('a fetch that a different one overtook goes on; any other failure gives its reason', () => {
        const lock = "error: cannot lock ref 'refs/remotes/origin/master'";
        expect(bringMaster(fake(A, B, { ok: false, out: lock, here: B }).git, null).ok).toBe(true);
        expect(bringMaster(fake(A, B, { ok: false, out: lock }).git, null)).toEqual({ ok: false, line: `RESULT fail live-update fetch: ${lock}` });
    });
});

test('one update of a checkout runs at a time, and a pass frees its lock', async () => {
    const root = mkdtempSync(join(tmpdir(), 'live-update-lock-')), lock = join(root, LIVE_UPDATE_LOCK);
    roots.push(root);
    mkdirSync(join(root, '.practice'));
    const pass = async () => {
        const lines: string[] = [];
        const code = await runLiveUpdateCli(root, [], {}, line => lines.push(line), {
            lockWaitMs: 0,
            spawnSync: ((cmd: string[]) => cmd.includes('rev-parse')
                ? { exitCode: 0, stdout: Buffer.from('master\n'), stderr: Buffer.alloc(0) }
                : { exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('no answer') }) as any,
        });
        return { code, lines };
    };
    writeFileSync(lock, String(process.ppid));
    expect(await pass()).toEqual({ code: 1, lines: [`RESULT fail live-update lock: process ${process.ppid} updates this checkout`] });
    rmSync(lock);
    expect(await pass()).toEqual({ code: 1, lines: ['RESULT fail live-update ls-remote: no answer'] });
    expect(existsSync(lock)).toBe(false);
});

test.if(process.platform === 'win32')('the agent holds the tree of its subprocesses at the priority of the fleet\'s git', async () => {
    const child = 'const { spawnSync } = require("node:child_process"); await Bun.sleep(400);'
        + ' const p = spawnSync(process.execPath, ["-e", "setTimeout(() => console.log(require(\'node:os\').getPriority()), 400)"], { windowsHide: true });'
        + ' console.log(require("node:os").getPriority(), p.stdout.toString().trim());';
    const r = await runAgentSubprocess([process.execPath, '-e', child], '.', { ...process.env }, 20_000);
    expect(r.stdout.trim()).toBe(`${CPU_PRIORITY_HIGH} ${CPU_PRIORITY_HIGH}`);
});

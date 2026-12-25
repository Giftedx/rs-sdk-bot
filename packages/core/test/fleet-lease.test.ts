import { afterAll, beforeAll, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { acquireAsyncFleetLease, acquireFleetLease, fleetGitRetryable, fleetPushRetryable, fleetGitWindow, fleetGitWindowAsync, fleetLeaseAllowsWorker, gitErrorDetail, writeFence, FLEET_LEASE_RENEW_MS, FLEET_LEASE_TTL_MS } from '../src/fleet-lease';
import { rejection } from './fixtures/rejection';

const git = (cwd: string, ...args: string[]) => fleetGitWindow(cwd, 'fleet lease fixture', 5000)([
    '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'init.templateDir=', ...args,
]);

function disableLeaseMaintenance(bare: string, ...repos: string[]) {
    appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
    for (const repo of repos) appendFileSync(join(repo, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
}

const LEASE_TEMPLATE_ENV = 'FLEET_LEASE_TEMPLATE';
type LeaseTemplate = { root: string; bare: string; repo: string };
let ownedLeaseTemplate: LeaseTemplate | undefined;

function leaseTemplate(): LeaseTemplate {
    const fromEnv = process.env[LEASE_TEMPLATE_ENV];
    if (fromEnv) return JSON.parse(fromEnv) as LeaseTemplate;
    if (!ownedLeaseTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-lease-tpl-'));
        const bare = join(root, 'origin.git');
        const repo = join(root, 'repo');
        git(root, 'init', '--bare', bare);
        mkdirSync(repo);
        git(repo, 'init');
        disableLeaseMaintenance(bare, repo);
        ownedLeaseTemplate = { root, bare, repo };
    }
    return ownedLeaseTemplate;
}

function cleanupLeaseTemplate() {
    if (!ownedLeaseTemplate) return;
    const { root } = ownedLeaseTemplate;
    ownedLeaseTemplate = undefined;
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

function seedLeaseCheckout(dest: string, remote?: string) {
    const tpl = leaseTemplate();
    if (existsSync(dest)) cpSync(join(tpl.repo, '.git'), join(dest, '.git'), { recursive: true });
    else cpSync(tpl.repo, dest, { recursive: true });
    if (remote) {
        appendFileSync(
            join(dest, '.git', 'config'),
            `\n[remote "origin"]\n\turl = ${remote.replace(/\\/g, '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
        );
    }
}

function seedLeaseWorkspace(base: string, checkouts: readonly string[], withRemote = true): { remote: string } {
    const tpl = leaseTemplate();
    const remote = join(base, 'origin.git');
    if (withRemote) cpSync(tpl.bare, remote, { recursive: true });
    if (checkouts.length === 0) seedLeaseCheckout(base, withRemote ? remote : undefined);
    else for (const name of checkouts) seedLeaseCheckout(join(base, name), withRemote ? remote : undefined);
    return { remote };
}

const leaseChildCase = process.env.FLEET_LEASE_CASE;

if (!leaseChildCase) {
test('a network fault is tried again inside the budget; a rejected push fails at once with Git\'s text', () => {
    const fail = (stderr: string) => Object.assign(Error('Command failed'), { stderr });
    let calls = 0;
    const flaky = fleetGitWindow('.', 'fleet swarm claim authority', 5000, () => { if (++calls === 1) throw fail('fatal: unable to access \'https://github.com/x/y.git/\': Could not resolve host: github.com'); return 'ok\n'; });
    expect(flaky(['ls-remote'])).toBe('ok');
    expect(calls).toBe(2);
    let pushes = 0;
    const rejected = fleetGitWindow('.', 'fleet swarm claim authority', 5000, () => { pushes++; throw fail(' ! [rejected]        HEAD -> fleet-trade-claim/a (fetch first)\nerror: failed to push some refs'); });
    expect(() => rejected(['push'])).toThrow('fleet swarm claim authority unavailable or changed: ! [rejected] HEAD -> fleet-trade-claim/a (fetch first) error: failed to push some refs');
    expect(pushes).toBe(1);
    // A network fault that lasts ends after the retries with its text.
    let down = 0;
    const offline = fleetGitWindow('.', 'fleet swarm claim authority', 5000, () => { down++; throw fail('fatal: unable to access: Failed to connect to github.com port 443'); });
    expect(() => offline(['ls-remote'])).toThrow(/unavailable or changed: fatal: unable to access: Failed to connect/);
    expect(down).toBe(3);
    expect(gitErrorDetail('fatal: unable to access \'https://user:token123@github.com/x.git\'')).toBe('fatal: unable to access \'https://github.com/x.git\'');
});

test('a long push failure retains its transport prefix for the existing bounded retry', () => {
    const tail=" ! [remote failure] HEAD -> fleet-trade-claim/a (failed)\nerror: failed to push some refs to 'https://github.com/x/y.git'";
    const stderr='error: RPC failed; HTTP 503 curl 22 The requested URL returned error: 503\n'+'remote progress '.repeat(40)+'\n'+tail;
    let calls=0;
    const flaky=fleetGitWindow('.', 'fleet swarm claim authority',5000,()=>{if(++calls===1)throw Object.assign(Error('push failed'),{stderr});return'landed';});
    expect(flaky(['push'])).toBe('landed');expect(calls).toBe(2);
    expect(gitErrorDetail(stderr)).toContain('error: RPC failed; HTTP 503');
    expect(gitErrorDetail(stderr)).toContain('failed to push some refs');expect(gitErrorDetail(stderr).length).toBeLessThanOrEqual(320);
});

test('a long ref rejection never retries even beside a transport diagnostic', () => {
    const stderr=' ! [rejected] HEAD -> fleet-trade-claim/a (fetch first)\n'+'remote progress '.repeat(40)+'\nerror: RPC failed; failed to push some refs';
    let calls=0;
    const rejected=fleetGitWindow('.', 'fleet swarm claim authority',5000,()=>{calls++;throw Object.assign(Error('push failed'),{stderr});});
    expect(()=>rejected(['push'])).toThrow('fetch first');expect(calls).toBe(1);
});

test('long Git diagnostics redact URL credentials before display and retry classification', () => {
    const stderr="fatal: authentication failed for 'https://first:TLS@github.com/x.git'\n"+'remote progress '.repeat(40)+"\nerror: failed to push some refs to 'https://last:tail-secret@github.com/x.git'";
    const detail=gitErrorDetail(stderr);
    expect(detail).toContain('fatal: authentication failed');expect(detail).toContain('https://github.com/x.git');
    expect(detail).not.toContain('first:TLS');expect(detail).not.toContain('tail-secret');expect(detail.length).toBeLessThanOrEqual(320);
    let calls=0;
    const auth=fleetGitWindow('.', 'fleet swarm claim authority',5000,()=>{calls++;throw Object.assign(Error('push failed'),{stderr});});
    expect(()=>auth(['push'])).toThrow('authentication failed');expect(calls).toBe(1);
});
}

const LEASE_REF = 'refs/heads/fleet-lease/local';

const LEASE_GIT_CASES: ReadonlyArray<{ id: string; name: string; fn: () => void | Promise<void> }> = [
    {
        id: 'remote-lease',
        name: 'the remote lease excludes another checkout, fences old workers, and permits expired takeover',
        fn: async () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                seedLeaseWorkspace(base, ['a', 'b']);
                const a = join(base, 'a'), b = join(base, 'b');
                let clock = Date.now();
                const now = () => clock;
                const first = await acquireAsyncFleetLease(a, 'local', { now });
                expect(fleetLeaseAllowsWorker(a, first.holder, clock)).toBe(true);
                expect(() => acquireFleetLease(a, 'local', now)).toThrow('held');
                expect(() => acquireFleetLease(b, 'local', now)).toThrow('held');

                clock += FLEET_LEASE_RENEW_MS;
                await first.renewAsync();
                expect(fleetLeaseAllowsWorker(a, first.holder, clock)).toBe(true);
                const takeover = clock + FLEET_LEASE_TTL_MS;
                const second = acquireFleetLease(b, 'local', () => takeover);
                expect(fleetLeaseAllowsWorker(b, second.holder, takeover)).toBe(true);
                expect(fleetLeaseAllowsWorker(a, first.holder, takeover)).toBe(false);
                // Simulate a stale local clock to reach the Git compare-and-swap. The old controller
                // still thinks it can renew, but its commit is a sibling of the new remote head.
                expect((await rejection(first.renewAsync())).message).toContain('a record of another controller');
                expect(fleetLeaseAllowsWorker(a, first.holder, clock)).toBe(false);

                const returnedAt = takeover + FLEET_LEASE_TTL_MS;
                const returned = acquireFleetLease(a, 'local', () => returnedAt);
                expect(returned.holder).not.toBe(first.holder);
                expect(fleetLeaseAllowsWorker(a, first.holder, returnedAt)).toBe(false);
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    },
    {
        id: 'renewal-offline',
        name: 'a renewal that does not land leaves the lease standing until its deadline, and the next one lands',
        fn: async () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                const { remote } = seedLeaseWorkspace(base, ['a']);
                const off = join(base, 'origin.off'), a = join(base, 'a');
                let clock = Date.now();
                const lease = await acquireAsyncFleetLease(a, 'local', { now: () => clock });
                const head = () => git(remote, 'rev-parse', LEASE_REF);
                const first = head();

                // The remote cannot be reached: nothing landed and nobody else can hold the lease yet.
                clock += FLEET_LEASE_RENEW_MS;
                renameSync(remote, off);
                expect((await rejection(lease.renewAsync())).message).toContain('did not land');
                expect(lease.allows()).toBe(true);
                expect(fleetLeaseAllowsWorker(a, lease.holder, clock)).toBe(true);
                renameSync(off, remote);
                expect(head()).toBe(first);

                // The remote is back: the retry lands as a child of the same head.
                clock += 20_000;
                await lease.renewAsync();
                expect(head()).not.toBe(first);
                expect(git(remote, 'rev-parse', LEASE_REF + '^')).toBe(first);
                expect(lease.allows()).toBe(true);

                // Past the deadline with no confirmed record the lease is gone, and the workers are fenced.
                renameSync(remote, off);
                clock += FLEET_LEASE_TTL_MS;
                expect((await rejection(lease.renewAsync())).message).toContain('expired');
                expect(lease.allows()).toBe(false);
                expect(fleetLeaseAllowsWorker(a, lease.holder, clock)).toBe(false);
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    },
    {
        id: 'renewal-lost-reply',
        name: 'a renewal whose push landed but whose answer was lost is taken as landed',
        fn: async () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                const { remote } = seedLeaseWorkspace(base, ['a']);
                const a = join(base, 'a');
                let clock = Date.now(), drop = false;
                // The push runs, then its caller hears a failure, as when the answer times out.
                const window: typeof fleetGitWindowAsync = (root, authority, budget) => {
                    const run = fleetGitWindowAsync(root, authority, budget);
                    return async (args, input) => { const out = await run(args, input); if (drop && args.includes('push')) { drop = false; throw Error('fleet controller lease authority unavailable or changed'); } return out; };
                };
                const lease = await acquireAsyncFleetLease(a, 'local', { now: () => clock, window });
                const head = () => git(remote, 'rev-parse', LEASE_REF);
                const first = head();
                clock += FLEET_LEASE_RENEW_MS; drop = true;
                await lease.renewAsync();
                const second = head();
                expect(second).not.toBe(first);
                expect(lease.allows()).toBe(true);
                expect(fleetLeaseAllowsWorker(a, lease.holder, clock)).toBe(true);
                // The controller holds the new head: its next record is a child of it, not a rejected sibling.
                clock += FLEET_LEASE_RENEW_MS;
                await lease.renewAsync();
                expect(git(remote, 'rev-parse', LEASE_REF + '^')).toBe(second);
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    },
    ...([true, false] as const).map(landed => ({
        id: `initial-push-${landed}`,
        name: `an uncertain initial lease push requires exact remote confirmation: landed=${landed}`,
        fn: async () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                const { remote } = seedLeaseWorkspace(base, ['checkout']);
                const root = join(base, 'checkout');
                let clock = Date.now(), drop = true;
                const window: typeof fleetGitWindow = (directory, authority, budget) => {
                    const run = fleetGitWindow(directory, authority, budget);
                    return (args, input) => {
                        if (drop && args.includes('push')) {
                            drop = false;
                            if (landed) run(args, input);
                            throw Error('initial lease push reply lost');
                        }
                        return run(args, input);
                    };
                };
                if (!landed) {
                    expect(() => acquireFleetLease(root, 'local', () => clock, window)).toThrow('initial lease push reply lost');
                    expect(existsSync(join(root, '.practice/fleet-controller-fence.json'))).toBe(false);
                    expect(acquireFleetLease(root, 'local', () => clock).allows()).toBe(true);
                } else {
                    const lease = await acquireAsyncFleetLease(root, 'local', { now: () => clock, acquireInitial: (dir, side, now) => acquireFleetLease(dir, side, now, window) });
                    const first = git(remote, 'rev-parse', LEASE_REF);
                    expect(lease.allows()).toBe(true);
                    expect(fleetLeaseAllowsWorker(root, lease.holder, clock)).toBe(true);
                    clock += FLEET_LEASE_RENEW_MS;
                    await lease.renewAsync();
                    expect(git(remote, 'rev-parse', LEASE_REF + '^')).toBe(first);
                }
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    })),
    {
        id: 'replacement-adopt',
        name: 'a replacement in the same checkout can adopt workers after the previous controller exits',
        fn: async () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                seedLeaseWorkspace(base, []);
                const modulePath = JSON.stringify(resolve(import.meta.dir, '../src/fleet-lease.ts'));
                const child = Bun.spawn([process.execPath, '-e',
                    `import { acquireFleetLease } from ${modulePath}; console.log(acquireFleetLease(process.cwd(), 'local').holder)`],
                { cwd: base, stdout: 'pipe', stderr: 'pipe', timeout: 15_000, windowsHide: true });
                const [exit, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
                expect(exit).toBe(0);
                const oldHolder = output.trim();
                const replacement = acquireFleetLease(base, 'local');
                expect(replacement.holder).toBe(oldHolder);
                expect(fleetLeaseAllowsWorker(base, oldHolder)).toBe(true);
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    },
    {
        id: 'unreadable-authority',
        name: 'an unreadable authority fails closed',
        fn: () => {
            const base = mkdtempSync(join(tmpdir(), 'fleet-lease-'));
            try {
                seedLeaseWorkspace(base, [], false);
                expect(() => acquireFleetLease(base, 'local')).toThrow('authority');
                expect(fleetLeaseAllowsWorker(base, 'unconfirmed')).toBe(false);
            } finally {
                if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
            }
        },
    },
];

const LEASE_CASE_LAUNCH_ORDER = [
    'remote-lease',
    'replacement-adopt',
    'renewal-offline',
    'late-record',
    'initial-push-false',
    'initial-push-true',
    'renewal-lost-reply',
    'unreadable-authority',
] as const;

type ChildRunResult = { code: number; combined: string };
const winFiltered = process.argv.some(a => a === '-t' || a === '--test-name-pattern' || a.startsWith('-t=') || a.startsWith('--test-name-pattern='));
let winStartLeaseChild: ((id: string) => Promise<ChildRunResult>) | undefined;
const winActiveChildren = new Set<ReturnType<typeof Bun.spawn>>();

if (leaseChildCase) {
    const entry = LEASE_GIT_CASES.find(c => c.id === leaseChildCase);
    if (!entry) throw new Error(`Unknown FLEET_LEASE_CASE=${leaseChildCase}`);
    afterAll(() => { cleanupLeaseTemplate(); });
    test(entry.name, entry.fn, 30_000);
} else if (process.platform === 'win32') {
    let active = 0;
    const waiting: Array<() => void> = [];
    const childRuns = new Map<string, Promise<ChildRunResult>>();
    const runBounded = async (id: string): Promise<ChildRunResult> => {
        while (active >= 4) await new Promise<void>(r => waiting.push(r));
        active++;
        const tpl = leaseTemplate();
        let child: ReturnType<typeof Bun.spawn> | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const spawned = Bun.spawn([process.execPath, 'test', '--timeout', '30000', import.meta.path], {
                cwd: resolve(import.meta.dir, '../../..'),
                env: { ...process.env, FLEET_LEASE_CASE: id, [LEASE_TEMPLATE_ENV]: JSON.stringify(tpl) },
                stdout: 'pipe', stderr: 'pipe', windowsHide: true,
            });
            child = spawned;
            winActiveChildren.add(spawned);
            timer = setTimeout(() => spawned.kill(), 30_000);
            const [code, out, err] = await Promise.all([spawned.exited, new Response(spawned.stdout).text(), new Response(spawned.stderr).text()]);
            return { code, combined: out + err };
        } catch (error) {
            return { code: -1, combined: String(error) };
        } finally {
            if (timer) clearTimeout(timer);
            if (child) winActiveChildren.delete(child);
            active--;
            waiting.shift()?.();
        }
    };
    winStartLeaseChild = (id: string) => {
        let pending = childRuns.get(id);
        if (!pending) {
            pending = runBounded(id);
            childRuns.set(id, pending);
        }
        return pending;
    };
    for (const entry of LEASE_GIT_CASES) {
        test.concurrent(entry.name, async () => {
            const { code, combined } = await winStartLeaseChild!(entry.id);
            expect({ code, output: code ? combined : '' }).toEqual({ code: 0, output: '' });
            expect(combined).toMatch(/\b1 pass\b/);
            expect(combined).toMatch(/\b0 fail\b/);
        }, 60_000);
    }
} else {
    afterAll(() => { cleanupLeaseTemplate(); });
    for (const entry of LEASE_GIT_CASES) test(entry.name, entry.fn, 30_000);
}

if (!leaseChildCase) {
/** A lease on a remote in memory. As on GitHub, a push lands only as a child of the record that the ref shows. */
async function memoryLease() {
    const root = mkdtempSync(join(tmpdir(), 'fleet-lease-memory-')), holder = 'local:' + randomUUID(), first = 'f'.repeat(40);
    const parents = new Map<string, string>(), clock = { at: Date.now() };
    const land = (commit: string): void => {
        if (parents.get(commit) !== remote.ref) throw Error('fleet controller lease authority unavailable or changed: ! [rejected] (non-fast-forward)');
        remote.ref = commit;
    };
    const remote = { ref: first, full: false, push: land };
    const window: typeof fleetGitWindowAsync = () => async args => {
        if (args[0] === 'ls-remote') return remote.ref + '\t' + LEASE_REF;
        if (args.includes('push')) { remote.push(args.at(-1)!.split(':')[0]!); return ''; }
        const commit = (parents.size + 1).toString(16).padStart(40, '0');
        if (args.includes('commit-tree')) parents.set(commit, args[args.indexOf('-p') + 1]!);
        return commit;
    };
    const fence: typeof writeFence = (...args) => {
        if (remote.full) throw Object.assign(Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
        writeFence(...args);
    };
    writeFence(root, holder, clock.at + 8 * 60_000);
    const lease = await acquireAsyncFleetLease(root, 'local', {
        now: () => clock.at, window, fence, acquireInitial: () => ({ holder, at: clock.at, commit: first, allows: () => true }),
    });
    return {
        remote, clock, land, lease, parentOf: (commit: string) => parents.get(commit),
        worker: () => fleetLeaseAllowsWorker(root, holder, clock.at), close: () => rmSync(root, { recursive: true, force: true }),
    };
}
const giveUp = (): never => { throw Error('fleet controller lease authority unavailable or changed: spawn git ETIMEDOUT'); };

test('a record that lands after its push was given up keeps the lease past the old deadline', async () => {
    const { remote, clock, land, lease, parentOf, worker, close } = await memoryLease();
    try {
        const start = clock.at;
        let held = '';
        remote.push = commit => { held = commit; giveUp(); };
        clock.at = start + 5 * 60_000;
        expect((await rejection(lease.renewAsync())).message).toContain('did not land; the lease stands until its deadline: fleet controller lease authority unavailable or changed: spawn git ETIMEDOUT');
        // The remote applies the push after the look at the ref. The next renewal reads the ref first: its record is a
        // child of the late one, and no sibling that the remote rejects.
        land(held);
        const late = held;
        remote.push = land;
        clock.at = start + 7 * 60_000;
        await lease.renewAsync();
        expect(parentOf(remote.ref)).toBe(late);

        // The same with no renewal left before the deadline: the last look finds the record.
        const second = clock.at;
        remote.push = commit => { held = commit; giveUp(); };
        clock.at = second + 6 * 60_000;
        expect((await rejection(lease.renewAsync())).message).toContain('did not land');
        land(held);
        expect(lease.lastLook()).toBeNull();
        clock.at = second + 7.5 * 60_000;
        expect(await lease.lastLook()).toBe(true);
        clock.at = second + 8 * 60_000 + 1;
        expect([lease.allows(), worker()]).toEqual([true, true]);
        clock.at = second + 14 * 60_000 + 1;
        expect([lease.allows(), worker(), lease.lastLook()]).toEqual([false, false, null]);
    } finally { close(); }
});

test('a record of another controller ends the lease at the next look; an older record of this one says nothing', async () => {
    const { remote, clock, lease, worker, close } = await memoryLease();
    try {
        const start = clock.at, first = remote.ref;
        clock.at = start + 3 * 60_000;
        await lease.renewAsync();
        // A replica that lags still shows the record before.
        remote.ref = first;
        remote.push = giveUp;
        clock.at = start + 6 * 60_000;
        expect((await rejection(lease.renewAsync())).message).toContain('did not land');
        expect([lease.allows(), worker()]).toEqual([true, true]);
        remote.ref = 'b'.repeat(40);
        clock.at = start + 10.5 * 60_000;
        expect((await rejection(lease.lastLook()!)).message).toContain('a record of another controller');
        expect([lease.allows(), worker()]).toEqual([false, false]);
        expect((await rejection(lease.renewAsync())).message).toContain('expired');
    } finally { close(); }
});

test('a fence that a full disk refuses leaves the lease standing until its deadline, and its record counts later', async () => {
    const { remote, clock, lease, parentOf, worker, close } = await memoryLease();
    try {
        const start = clock.at;
        remote.full = true;
        clock.at = start + 3 * 60_000;
        expect((await rejection(lease.renewAsync())).message).toContain('did not land; the lease stands until its deadline: ENOSPC');
        expect([lease.allows(), worker()]).toEqual([true, true]);
        const landed = remote.ref;
        remote.full = false;
        clock.at = start + 4 * 60_000;
        await lease.renewAsync();
        expect(parentOf(remote.ref)).toBe(landed);
        clock.at = start + 11 * 60_000;
        expect([lease.allows(), worker()]).toEqual([true, true]);
    } finally { close(); }
});

test('a caller may try again after a timeout or a network fault, never after a rejected push', () => {
    for (const text of ['fleet swarm claim authority unavailable or changed: spawnSync git ETIMEDOUT', 'fleet swarm claim authority timed out',
        'fleet swarm claim authority unavailable or changed: fatal: unable to access: Could not resolve host: github.com'])
        expect(fleetGitRetryable(Error(text)), text).toBe(true);
    for (const text of ['fleet swarm claim authority unavailable or changed: ! [rejected] abc -> refs/heads/fleet-trade-claim/x (fetch first)',
        'fleet swarm claim authority unavailable or changed: error: failed to push some refs (non-fast-forward) after Connection timed out',
        'fleet account claim held by swarm', 'fleet swarm claim authority unavailable or changed: fatal: Authentication failed'])
        expect(fleetGitRetryable(Error(text)), text).toBe(false);
});

test('the same commit is pushed again after a remote that was busy, never after a final rejection', () => {
    // Live, Sausagefest: the push after a timed-out push of the same account.
    const busy = 'fleet swarm claim authority unavailable or changed: To https://github.com/Giftedx/rs-sdk-bot.git ! [remote rejected] ea11789128b8337ca211d92c0c94a1c4b8682222 -> fleet-trade-claim/sausagefest (failed)';
    expect(fleetGitRetryable(Error(busy))).toBe(false);
    expect(fleetPushRetryable(Error(busy))).toBe(true);
    // Live, YewGotWood: GitHub answered one claim push with a server error and the run ended stopped.
    for (const reason of ['failed to lock', 'failed to update ref', 'missing necessary objects', 'Internal Server Error']) {
        const msg = `x unavailable or changed: ! [remote rejected] abc -> fleet-trade-claim/x (${reason})`;
        expect(fleetGitRetryable(Error(msg)), reason).toBe(false);
        expect(fleetPushRetryable(Error(msg)), reason).toBe(true);
    }
    expect(fleetPushRetryable(Error('fleet swarm claim authority unavailable or changed: spawnSync git ETIMEDOUT'))).toBe(true);
    for (const text of ['x unavailable or changed: ! [rejected] abc -> fleet-trade-claim/x (fetch first)', 'x unavailable or changed: ! [rejected] abc -> fleet-trade-claim/x (non-fast-forward)',
        'x unavailable or changed: ! [remote rejected] abc -> fleet-trade-claim/x (pre-receive hook declined)', 'x unavailable or changed: ! [remote rejected] abc -> x (protected branch hook declined)',
        'fleet account claim held by swarm'])
        expect(fleetPushRetryable(Error(text)), text).toBe(false);
});

test('writeFence retries transient EPERM/EBUSY renames and removes temp files on permanent error', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-fence-'));
    try {
        let attempts = 0;
        writeFence(base, 'local:00000000-0000-4000-8000-000000000001', 123456, (from, to) => {
            attempts++;
            if (attempts <= 2) throw Object.assign(Error('locked'), { code: attempts === 1 ? 'EPERM' : 'EBUSY' });
            renameSync(from, to);
        });
        expect(attempts).toBe(3);
        const fence = JSON.parse(readFileSync(join(base, '.practice', 'fleet-controller-fence.json'), 'utf8'));
        expect(fence).toEqual({ holder: 'local:00000000-0000-4000-8000-000000000001', until: 123456 });
        expect(readdirSync(join(base, '.practice')).filter(f => f.endsWith('.tmp'))).toEqual([]);

        expect(() => writeFence(base, 'local:00000000-0000-4000-8000-000000000001', 999, () => {
            throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
        })).toThrow('disk full');
        expect(readdirSync(join(base, '.practice')).filter(f => f.endsWith('.tmp'))).toEqual([]);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
});

test('fleetGitWindowAsync preserves retry, ref-rejection, and credential redaction without blocking the event loop', async () => {
    const fail = (stderr: string) => Object.assign(Error('Command failed'), { stderr });
    let ticks = 0;
    const interval = setInterval(() => { ticks++; }, 25);
    try {
        let calls = 0;
        const flaky = fleetGitWindowAsync('.', 'fleet swarm claim authority', 5000, async () => {
            await Bun.sleep(60);
            if (++calls === 1) throw fail("fatal: unable to access 'https://user:secret@github.com/x/y.git/': Could not resolve host: github.com");
            return 'ok\n';
        });
        expect(await flaky(['ls-remote'])).toBe('ok');
        expect(calls).toBe(2);
        // The 25 ms timer fires repeatedly across the 60 ms async run + 300 ms async retry pause.
        expect(ticks).toBeGreaterThanOrEqual(8);
    } finally {
        clearInterval(interval);
    }

    let pushes = 0;
    const rejected = fleetGitWindowAsync('.', 'fleet swarm claim authority', 5000, async () => {
        pushes++;
        throw fail(" ! [rejected] HEAD -> fleet-trade-claim/a (fetch first)\nerror: failed to push to 'https://tok:pw@github.com/x/y.git'");
    });
    const err = await rejected(['push']).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    if (!(err instanceof Error)) throw Error('expected Error');
    expect(err.message).toContain('fetch first');
    expect(err.message).not.toContain('tok:pw');
    expect(pushes).toBe(1);
}, 15_000);

test('fleetGitWindowAsync executes real git commands concurrently while keeping a 25 ms timer responsive and kills timed-out git', async () => {
    let ticks = 0;
    let maxGapMs = 0;
    let last = performance.now();
    const interval = setInterval(() => {
        const now = performance.now();
        maxGapMs = Math.max(maxGapMs, now - last);
        last = now;
        ticks++;
    }, 25);
    const tag = `fleet-git-timeout-${randomUUID()}`;
    try {
        const results = await Promise.all(Array.from({ length: 6 }, (_, i) =>
            fleetGitWindowAsync(process.cwd(), 'async-git-test', 10_000)(['hash-object', '--stdin'], `payload-${i}`)));
        expect(results).toHaveLength(6);
        for (const sha of results) expect(sha).toMatch(/^[0-9a-f]{40}$/);

        // Timeout enforcement on a real git subprocess with nested shell+bun descendants:
        // must abort near budgetMs, keep the 25 ms timer ticking throughout, and leave zero surviving descendants.
        const t0 = performance.now();
        const slow = fleetGitWindowAsync(process.cwd(), 'timeout-test', 1200);
        expect((await rejection(slow(['-c', `alias.hang=!bun -e "await Bun.sleep(20000)" -- ${tag}`, 'hang']))).message).toMatch(/ETIMEDOUT|timed out|unavailable or changed/);
        const elapsed = performance.now() - t0;
        expect(elapsed).toBeLessThan(6000);
        expect(ticks).toBeGreaterThanOrEqual(10);
        expect(maxGapMs).toBeLessThan(1000);
    } finally {
        clearInterval(interval);
    }

    if (process.platform === 'win32') {
        const probe = Bun.spawn(
            ['powershell', '-NoProfile', '-NonInteractive', '-Command', `([wmisearcher]"SELECT ProcessId FROM Win32_Process WHERE ProcessId <> $PID AND CommandLine LIKE '%${tag}%'").Get().Count`],
            { stdout: 'pipe', stderr: 'pipe', windowsHide: true },
        );
        const [code, stdout] = await Promise.all([probe.exited, new Response(probe.stdout).text()]);
        expect(code).toBe(0);
        expect(Number(stdout.trim())).toBe(0);
    } else {
        const probe = Bun.spawn(['ps', '-ax', '-o', 'args='], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [code, stdout] = await Promise.all([probe.exited, new Response(probe.stdout).text()]);
        expect(code).toBe(0);
        expect(stdout).not.toContain(tag);
    }
}, 25_000);

test('fleetLeaseAllowsWorker caches parsed fence by stat metadata and invalidates on update or removal', () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-fence-cache-'));
    try {
        const h1 = 'local:00000000-0000-4000-8000-000000000001';
        const h2 = 'local:00000000-0000-4000-8000-000000000002';
        writeFence(base, h1, 10_000);
        expect(fleetLeaseAllowsWorker(base, h1, 5_000)).toBe(true);
        expect(fleetLeaseAllowsWorker(base, h2, 5_000)).toBe(false);
        expect(fleetLeaseAllowsWorker(base, h1, 15_000)).toBe(false);

        // Updating via writeFence invalidates cache immediately even within the same millisecond.
        writeFence(base, h2, 20_000);
        expect(fleetLeaseAllowsWorker(base, h1, 5_000)).toBe(false);
        expect(fleetLeaseAllowsWorker(base, h2, 15_000)).toBe(true);

        // Removing the fence file invalidates cache and fails closed.
        rmSync(join(base, '.practice', 'fleet-controller-fence.json'), { force: true });
        expect(fleetLeaseAllowsWorker(base, h2, 15_000)).toBe(false);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
});

// The Bun process must sit idle for longer than the Git deadline. Isolate
// that wait so the other lease fixtures can run during the full gap.
function startIdleGitProbe() {
    const modulePath = JSON.stringify(resolve(import.meta.dir, '../src/fleet-lease.ts'));
    return Bun.spawn([process.execPath, '-e', `
        import { fleetGitWindow } from ${modulePath};
        const hash = () => fleetGitWindow(process.cwd())(['hash-object', '--stdin'], 'lease payload');
        const first = hash();
        await Bun.sleep(12_500);
        console.log(JSON.stringify([first, hash()]));
    `], { stdout: 'pipe', stderr: 'inherit', timeout: 25_000, windowsHide: true });
}

let probe: ReturnType<typeof startIdleGitProbe> | undefined;
beforeAll(() => {
    if (process.platform === 'win32') {
        probe = startIdleGitProbe();
        if (!winFiltered && winStartLeaseChild) {
            leaseTemplate();
            for (const id of LEASE_CASE_LAUNCH_ORDER) winStartLeaseChild(id);
        }
    }
});
afterAll(async () => {
    const pending: Promise<unknown>[] = [];
    if (probe && probe.exitCode === null) {
        probe.kill();
        pending.push(probe.exited);
    }
    for (const child of winActiveChildren) {
        if (child.exitCode === null) child.kill();
        pending.push(child.exited);
    }
    if (pending.length) await Promise.all(pending);
    cleanupLeaseTemplate();
});

test.skipIf(process.platform !== 'win32')('a fresh Git deadline works in a long-running process', async () => {
    if (!probe) throw new Error('missing idle Git probe');
    const [exit, output] = await Promise.all([probe.exited, new Response(probe.stdout).text()]);
    expect(exit).toBe(0);
    const [first, second] = JSON.parse(output);
    expect(first).toMatch(/^[a-f0-9]{40,64}$/);
    expect(second).toBe(first);
}, 25_000);
}

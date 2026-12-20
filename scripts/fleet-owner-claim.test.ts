import {afterAll, beforeAll, expect, test} from 'bun:test';
import {execFileSync} from 'node:child_process';
import {appendFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, relative, resolve} from 'node:path';
import {loadOwners} from '../packages/core/src/fleet';
import {hasUnresolvedWorktreeStatus, reserveFleetOwner, transferFleetOwnersLocked, withFleetDataWrite} from '../packages/core/src/fleet-owner-claim';
import {recoverConcurrentPlanWrite} from '../packages/core/src/plan-lock';

// A git call has 20 s: beside the 11 other processes of the local gate one call passed the 5 s it had (ETIMEDOUT).
function git(cwd: string, ...args: string[]) {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'init.templateDir=', '-c', 'commit.gpgsign=false', ...args], {cwd, timeout: 20_000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
}

function disableGitMaintenance(bare: string, ...repos: string[]) {
    appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
    const url = bare.replaceAll('\\', '/');
    for (const repo of repos) {
        appendFileSync(
            join(repo, '.git', 'config'),
            `\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
        );
    }
}

const childCaseId = process.env.FLEET_OWNER_CLAIM_CASE;

const lockDir = (root: string) => join(root, '.practice', 'fleet-data-write');
const lockFile = (root: string) => join(lockDir(root), 'plan-write-lock.json');
const ownerNonce = '00000000-0000-4000-8000-000000000001';
function deadIntent(root: string, pid: number) {
    const dir = lockDir(root), intent = join(dir, `plan-write-${ownerNonce}.intent.json`);
    mkdirSync(dir, {recursive: true});
    writeFileSync(intent, JSON.stringify({pid, nonce: ownerNonce, at: 1}));
    linkSync(intent, lockFile(root));
    return intent;
}

if (!childCaseId) {
test('fleet-data writer recovers a killed process but waits for a live writer', async () => {
    const parent = resolve(tmpdir()), root = mkdtempSync(join(parent, 'rsbot-fleet-lock-'));
    try {
        const marker = join(root, 'ready'), worker = join(root, 'writer.ts');
        const module = resolve(import.meta.dir, 'fleet-owner-claim.ts').replaceAll('\\', '/');
        writeFileSync(worker, `import {withFleetDataWrite} from ${JSON.stringify(module)};
import {writeFileSync} from 'node:fs';
const [root, marker] = process.argv.slice(2);
await withFleetDataWrite(root!, async () => { writeFileSync(marker!, 'ready'); await Bun.sleep(60_000); });`);
        const child = Bun.spawn([process.execPath, worker, root, marker], {windowsHide: true, stdout: 'ignore', stderr: 'pipe'});
        try {
            const deadline = Date.now() + 3000;
            while (!existsSync(marker) && Date.now() < deadline) await Bun.sleep(10);
            expect(existsSync(marker)).toBe(true);
            const before = readFileSync(lockFile(root), 'utf8');
            await expect(withFleetDataWrite(root, () => 0, 60)).rejects.toThrow('existing owner');
            expect(readFileSync(lockFile(root), 'utf8')).toBe(before);
            child.kill('SIGKILL');
            await child.exited;
            await expect(withFleetDataWrite(root, () => 42, 1000)).resolves.toBe(42);
            expect(existsSync(lockFile(root))).toBe(false);
            const archive = join(lockDir(root), 'plan-lock-recovery');
            const records = readdirSync(archive);
            expect(records).toHaveLength(1);
            expect(readFileSync(join(archive, records[0]!), 'utf8')).toBe(before);
        } finally { if (child.exitCode === null) child.kill('SIGKILL'); await child.exited; }
    } finally {
        if (/^rsbot-fleet-lock-[^/\\]+$/.test(relative(parent, root))) rmSync(root, {recursive: true, force: true});
    }
}, 6000);

test('a delayed recovery cannot remove the live replacement acquired by another recoverer', async () => {
    const parent = resolve(tmpdir()), root = mkdtempSync(join(parent, 'rsbot-fleet-lock-'));
    let release: (() => void) | undefined, active: Promise<void> | undefined;
    try {
        deadIntent(root, 123);
        const first = recoverConcurrentPlanWrite(lockDir(root), () => {
            expect(recoverConcurrentPlanWrite(lockDir(root), () => false)).toBe(true);
            active = withFleetDataWrite(root, () => new Promise<void>(done => { release = done; }), 100);
            return false;
        });
        expect(first).toBe(false);
        const newOwner = JSON.parse(readFileSync(lockFile(root), 'utf8'));
        expect(newOwner.pid).toBe(process.pid);
        expect(newOwner.nonce).not.toBe(ownerNonce);
        release?.();
        await active;
        expect(existsSync(lockFile(root))).toBe(false);
    } finally {
        release?.();
        await active;
        if (/^rsbot-fleet-lock-[^/\\]+$/.test(relative(parent, root))) rmSync(root, {recursive: true, force: true});
    }
});

test('a waiting fleet-data writer recovers a lock whose owner id a later process holds', async () => {
    const parent = resolve(tmpdir()), root = mkdtempSync(join(parent, 'rsbot-fleet-lock-'));
    try {
        const dir = lockDir(root);
        deadIntent(root, 123);
        // The id answers a signal. A failed read proves nothing, and so does a process that started before the record.
        expect(recoverConcurrentPlanWrite(dir, () => true, () => null, 100_000)).toBe(false);
        expect(recoverConcurrentPlanWrite(dir, () => true, () => new Map([[123, 0]]), 200_000)).toBe(false);
        expect(existsSync(lockFile(root))).toBe(true);
        // Its process started after the owner wrote the record: a different process. The 25 ms loop reads the result
        // that is kept, not the process table.
        let reads = 0;
        expect(recoverConcurrentPlanWrite(dir, () => true, () => { reads++; return new Map([[123, 60_000]]); }, 300_000)).toBe(true);
        expect(reads).toBe(1);
        expect(existsSync(lockFile(root))).toBe(false);
        expect(readdirSync(dir)).toEqual(['plan-lock-recovery']);
        await expect(withFleetDataWrite(root, () => 42, 1000)).resolves.toBe(42);
    } finally {
        if (/^rsbot-fleet-lock-[^/\\]+$/.test(relative(parent, root))) rmSync(root, {recursive: true, force: true});
    }
});

test('a killed recoverer leaves a ticket that another process can take over', () => {
    const parent = resolve(tmpdir()), root = mkdtempSync(join(parent, 'rsbot-fleet-lock-'));
    try {
        const dir = lockDir(root), intent = deadIntent(root, 123);
        renameSync(intent, join(dir, `plan-recover-${ownerNonce}-456-00000000-0000-4000-8000-000000000002.intent.json`));
        expect(recoverConcurrentPlanWrite(dir, pid => pid === 456)).toBe(false);
        expect(recoverConcurrentPlanWrite(dir, () => false)).toBe(true);
        expect(existsSync(lockFile(root))).toBe(false);
        expect(readdirSync(dir)).toEqual(['plan-lock-recovery']);
    } finally {
        if (/^rsbot-fleet-lock-[^/\\]+$/.test(relative(parent, root))) rmSync(root, {recursive: true, force: true});
    }
});

test('hasUnresolvedWorktreeStatus flags staged changes and owners.json edits while allowing unrelated unstaged or untracked files', () => {
    expect(hasUnresolvedWorktreeStatus('')).toBe(false);
    expect(hasUnresolvedWorktreeStatus(' M fleet/unrelated.json\0?? fleet/unrelated-order.json\0')).toBe(false);
    expect(hasUnresolvedWorktreeStatus('?? fleet\0')).toBe(false);
    expect(hasUnresolvedWorktreeStatus(' M fleet/owners.json\0')).toBe(true);
    expect(hasUnresolvedWorktreeStatus('A  fleet/other.json\0')).toBe(true);
    expect(hasUnresolvedWorktreeStatus('R  fleet/new.json\0fleet/old.json\0')).toBe(true);
    expect(hasUnresolvedWorktreeStatus('?? fleet/\0')).toBe(true);
});
}

function transferRepos(scratch: string) {
    const remote = join(scratch, 'remote.git'), root = join(scratch, 'root'), worktree = join(scratch, 'data');
    git(scratch, 'init', '--bare', remote);
    git(scratch, 'init', root);
    disableGitMaintenance(remote, root);
    mkdirSync(join(root, 'fleet'));
    writeFileSync(join(root, 'fleet', 'owners.json'), JSON.stringify({accounts: {Alpha: {side: 'local', server: 'rs-sdk-demo.fly.dev'}}}));
    git(root, 'add', 'fleet/owners.json');
    git(root, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'seed registry');
    git(root, 'push', 'origin', 'HEAD:refs/heads/fleet-data');
    git(root, 'worktree', 'add', '-b', 'fleet-data', worktree, 'origin/fleet-data');
    return {remote, root, worktree};
}
const ownerMove = {account: 'Alpha', from: 'local', to: 'cloud', home: 'local'};

const OWNER_CLAIM_GIT_CASES: ReadonlyArray<{id: string; name: string; fn: () => void | Promise<void>}> = [
    {
        id: 'competing',
        name: 'competing fleet sides reserve one name and retry only their own durable claim',
        fn: async () => {
            const parent = resolve(tmpdir()), scratch = mkdtempSync(join(parent, 'rsbot-owner-claim-'));
            try {
                const remote = join(scratch, 'remote.git'), first = join(scratch, 'first'), second = join(scratch, 'second');
                git(scratch, 'init', '--bare', remote);
                git(scratch, 'init', first);
                disableGitMaintenance(remote, first);
                mkdirSync(join(first, 'fleet'));
                writeFileSync(join(first, 'fleet', 'owners.json'), JSON.stringify({accounts: {Legacy: {side: 'local', server: 'rs-sdk-demo.fly.dev'}}}));
                git(first, 'add', 'fleet/owners.json');
                git(first, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'seed registry');
                git(first, 'push', 'origin', 'HEAD:refs/heads/fleet-data');
                git(scratch, 'clone', '--branch', 'fleet-data', remote, second);
                appendFileSync(join(second, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
                const firstFleet = join(first, 'data');
                git(first, 'worktree', 'add', '-b', 'fleet-data', firstFleet, 'origin/fleet-data');
                const orderFile = join(firstFleet, 'fleet', 'unrelated-order.json');
                writeFileSync(orderFile, 'local pending order\n');
                const firstClaim = {account: 'Quiver_Full', side: 'cloud', server: 'rs-sdk-demo.fly.dev', reservation: 'task-00000000-0000-4000-8000-000000000001'};
                const secondClaim = {...firstClaim, account: 'quiver_full', side: 'claude-cloud', reservation: 'task-00000000-0000-4000-8000-000000000002'};
                const a = () => reserveFleetOwner(first, firstClaim, firstFleet, join(firstFleet, 'fleet'));
                const b = () => reserveFleetOwner(second, secondClaim, second, join(second, 'fleet'));
                const results = await Promise.all([a(), b()]);
                expect(results.filter(Boolean)).toHaveLength(1);
                expect(await (results[0] ? a() : b())).toBe(true);
                expect(await (results[0] ? b() : a())).toBe(false);
                const owners = loadOwners(join(results[0] ? firstFleet : second, 'fleet', 'owners.json'));
                expect(owners.get('quiver_full')?.side).toBe(results[0] ? firstClaim.side : secondClaim.side);
                expect(owners.get('legacy')?.side).toBe('local');
                expect(git(first, '--git-dir=' + remote, 'diff-tree', '--no-commit-id', '--name-only', '-r', 'fleet-data')).toBe('fleet/owners.json');
                expect(readFileSync(orderFile, 'utf8')).toBe('local pending order\n');
            } finally {
                if (/^rsbot-owner-claim-[^/\\]+$/.test(relative(parent, scratch))) rmSync(scratch, {recursive: true, force: true});
            }
        },
    },
    {
        id: 'two-sides',
        name: 'two sides adopting the same account: one move lands, the other finds the row moved and writes nothing',
        fn: () => {
            const parent = resolve(tmpdir()), scratch = mkdtempSync(join(parent, 'rsbot-owner-claim-'));
            try {
                const remote = join(scratch, 'remote.git'), first = join(scratch, 'first'), second = join(scratch, 'second');
                git(scratch, 'init', '--bare', remote);
                git(scratch, 'init', first);
                disableGitMaintenance(remote, first);
                mkdirSync(join(first, 'fleet'));
                writeFileSync(join(first, 'fleet', 'owners.json'), JSON.stringify({accounts: {Alpha: {side: 'local', server: 'rs-sdk-demo.fly.dev'},
                    Bravo: {side: 'local', server: 'rs-sdk-demo.fly.dev'}, Haggis: {side: 'local', server: 'rs-sdk-demo.fly.dev'}}}));
                git(first, 'add', 'fleet/owners.json');
                git(first, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'seed registry');
                git(first, 'push', 'origin', 'HEAD:refs/heads/fleet-data');
                git(scratch, 'clone', '--branch', 'fleet-data', remote, second);
                appendFileSync(join(second, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
                const firstFleet = join(first, 'data');
                git(first, 'worktree', 'add', '-b', 'fleet-data', firstFleet, 'origin/fleet-data');
                const won = transferFleetOwnersLocked(first, [{account: 'alpha', from: 'local', to: 'claude-cloud', home: 'local'}], firstFleet);
                expect(won).toEqual([{account: 'Alpha', from: 'local', to: 'claude-cloud', home: 'local'}]);
                // The worktree fast-forwards to the published registry, home kept.
                expect(JSON.parse(readFileSync(join(firstFleet, 'fleet', 'owners.json'), 'utf8')).accounts.Alpha).toEqual({side: 'claude-cloud', server: 'rs-sdk-demo.fly.dev', home: 'local'});
                // The other side planned from the old registry: Alpha no longer names local, so only Bravo moves.
                const late = transferFleetOwnersLocked(second, [{account: 'Alpha', from: 'local', to: 'cloud', home: 'local'}, {account: 'Bravo', from: 'local', to: 'cloud', home: 'local'}], second);
                expect(late.map(m => m.account)).toEqual(['Bravo']);
                const registry = JSON.parse(git(first, '--git-dir=' + remote, 'show', 'fleet-data:fleet/owners.json')).accounts;
                expect(registry.Alpha.side).toBe('claude-cloud');
                expect(registry.Bravo).toEqual({side: 'cloud', server: 'rs-sdk-demo.fly.dev', home: 'local'});
                // A move whose row is already elsewhere makes no commit at all; returning home drops the mark.
                const tip = git(first, '--git-dir=' + remote, 'rev-parse', 'fleet-data');
                expect(transferFleetOwnersLocked(second, [{account: 'Bravo', from: 'local', to: 'cloud', home: null}], second)).toEqual([]);
                expect(git(first, '--git-dir=' + remote, 'rev-parse', 'fleet-data')).toBe(tip);
                expect(transferFleetOwnersLocked(first, [{account: 'Alpha', from: 'claude-cloud', to: 'local', home: null}], firstFleet).length).toBe(1);
                expect(JSON.parse(git(first, '--git-dir=' + remote, 'show', 'fleet-data:fleet/owners.json')).accounts.Alpha).toEqual({side: 'local', server: 'rs-sdk-demo.fly.dev'});
            } finally {
                if (/^rsbot-owner-claim-[^/\\]+$/.test(relative(parent, scratch))) rmSync(scratch, {recursive: true, force: true});
            }
        },
    },
    {
        id: 'local-refresh',
        name: 'a published owner move cannot report success before the local registry catches up',
        fn: () => {
            const parent = resolve(tmpdir()), scratch = mkdtempSync(join(parent, 'rsbot-owner-cache-'));
            try {
                const {remote, root, worktree} = transferRepos(scratch);
                const lock = resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'index.lock'));
                const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
                const hook = join(remote, 'hooks', 'post-receive');
                mkdirSync(join(remote, 'hooks'), {recursive: true});
                writeFileSync(hook, '#!/bin/sh\ntouch -- ' + quote(lock.replaceAll('\\', '/')) + '\n', {mode: 0o755});
                expect(() => transferFleetOwnersLocked(root, [ownerMove], worktree)).toThrow('published but local registry refresh failed');
                expect(JSON.parse(git(root, '--git-dir=' + remote, 'show', 'fleet-data:fleet/owners.json')).accounts.Alpha.side).toBe('cloud');
                expect(loadOwners(join(worktree, 'fleet', 'owners.json')).get('alpha')?.side).toBe('local');
                unlinkSync(lock);
                unlinkSync(hook);
                const tip = git(root, '--git-dir=' + remote, 'rev-parse', 'fleet-data');
                expect(transferFleetOwnersLocked(root, [ownerMove], worktree)).toEqual([]);
                expect(loadOwners(join(worktree, 'fleet', 'owners.json')).get('alpha')?.side).toBe('cloud');
                expect(git(worktree, 'rev-parse', 'HEAD')).toBe(tip);
                expect(git(root, '--git-dir=' + remote, 'rev-parse', 'fleet-data')).toBe(tip);
            } finally {
                if (/^rsbot-owner-cache-[^/\\]+$/.test(relative(parent, scratch))) rmSync(scratch, {recursive: true, force: true});
            }
        },
    },
    {
        id: 'refuse-dirty',
        name: 'owner transfers refuse a dirty or unpublished local registry before publishing any move',
        fn: () => {
            const parent = resolve(tmpdir()), scratch = mkdtempSync(join(parent, 'rsbot-owner-cache-'));
            try {
                const {remote, root, worktree} = transferRepos(scratch);
                const before = git(root, '--git-dir=' + remote, 'rev-parse', 'fleet-data');
                const owners = join(worktree, 'fleet', 'owners.json'), original = readFileSync(owners, 'utf8');
                writeFileSync(owners, original + '\n');
                expect(() => transferFleetOwnersLocked(root, [ownerMove], worktree)).toThrow('unresolved local edit');
                expect(git(root, '--git-dir=' + remote, 'rev-parse', 'fleet-data')).toBe(before);
                expect(readFileSync(owners, 'utf8')).toBe(original + '\n');
                writeFileSync(owners, original);
                writeFileSync(join(worktree, 'private.txt'), 'preserve local work');
                git(worktree, 'add', 'private.txt');
                git(worktree, '-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'unpublished work');
                expect(() => transferFleetOwnersLocked(root, [ownerMove], worktree)).toThrow('unpublished commits');
                expect(git(root, '--git-dir=' + remote, 'rev-parse', 'fleet-data')).toBe(before);
                expect(readFileSync(join(worktree, 'private.txt'), 'utf8')).toBe('preserve local work');
            } finally {
                if (/^rsbot-owner-cache-[^/\\]+$/.test(relative(parent, scratch))) rmSync(scratch, {recursive: true, force: true});
            }
        },
    },
];

if (childCaseId) {
    const entry = OWNER_CLAIM_GIT_CASES.find(c => c.id === childCaseId);
    if (!entry) throw new Error(`Unknown FLEET_OWNER_CLAIM_CASE=${childCaseId}`);
    test(entry.name, entry.fn, 60_000);
} else if (process.platform === 'win32') {
    const activeChildren = new Set<ReturnType<typeof Bun.spawn>>();
    const prelaunched = new Map<string, Promise<{code: number; combined: string}>>();
    const hasNameFilter = process.argv.some(a => a === '-t' || a === '--test-name-pattern' || a.startsWith('-t=') || a.startsWith('--test-name-pattern='));

    const spawnCase = async (id: string): Promise<{code: number; combined: string}> => {
        const child = Bun.spawn([process.execPath, 'test', '--timeout', '60000', import.meta.path], {
            cwd: resolve(import.meta.dir, '..'),
            env: {...process.env, FLEET_OWNER_CLAIM_CASE: id},
            stdout: 'pipe', stderr: 'pipe', windowsHide: true,
        });
        activeChildren.add(child);
        const timer = setTimeout(() => { try { child.kill(); } catch {} }, 60_000);
        try {
            const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
            return {code, combined: out + err};
        } finally {
            clearTimeout(timer);
            activeChildren.delete(child);
        }
    };

    const launchCase = (id: string) => {
        let p = prelaunched.get(id);
        if (!p) {
            p = spawnCase(id);
            prelaunched.set(id, p);
        }
        return p;
    };

    // Start the 4 isolated Git child cases before the parent lock tests so startup overlaps completely.
    beforeAll(() => {
        if (hasNameFilter) return;
        for (const id of ['two-sides', 'competing', 'local-refresh', 'refuse-dirty']) {
            launchCase(id);
        }
    });

    afterAll(() => {
        for (const child of activeChildren) {
            try { child.kill(); } catch {}
        }
        activeChildren.clear();
    });

    for (const entry of OWNER_CLAIM_GIT_CASES) {
        test.concurrent(entry.name, async () => {
            const {code, combined} = await launchCase(entry.id);
            expect({code, output: code ? combined : ''}).toEqual({code: 0, output: ''});
            expect(combined).toMatch(/\b1 pass\b/);
            expect(combined).toMatch(/\b0 fail\b/);
        }, 60_000);
    }
} else {
    for (const entry of OWNER_CLAIM_GIT_CASES) test(entry.name, entry.fn, 60_000);
}

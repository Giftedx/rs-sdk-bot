import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pullFleetData, restoreAutostashes } from '../packages/fleet/src/fleet-worktree';

const syncChildCase = process.env.FLEET_SYNC_AS_CASE;

const syncGit = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
    '-c', 'init.templateDir=', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000, windowsHide: true }).trim();

const disableBareAutoGc = (bare: string) =>
    appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
const disableRepoAutoGc = (...repos: string[]) => {
    for (const repo of repos) appendFileSync(join(repo, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
};

const SYNC_TEMPLATE_ENV = 'FLEET_SYNC_AS_TEMPLATE';
type SyncTemplate = { root: string; bare: string; repo: string };
let ownedSyncTemplate: SyncTemplate | undefined;

function syncTemplate(): SyncTemplate {
    const fromEnv = process.env[SYNC_TEMPLATE_ENV];
    if (fromEnv) return JSON.parse(fromEnv) as SyncTemplate;
    if (!ownedSyncTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-sync-as-tpl-'));
        const bare = join(root, 'remote.git');
        const repo = join(root, 'here');
        syncGit(root, 'init', '--bare', '-q', '-b', 'fleet-data', bare);
        disableBareAutoGc(bare);
        syncGit(root, 'init', '-q', '-b', 'fleet-data', repo);
        disableRepoAutoGc(repo);
        ownedSyncTemplate = { root, bare, repo };
    }
    return ownedSyncTemplate;
}

function cleanupSyncTemplate() {
    if (!ownedSyncTemplate) return;
    const { root } = ownedSyncTemplate;
    ownedSyncTemplate = undefined;
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

const seedBare = (dest: string) => cpSync(syncTemplate().bare, dest, { recursive: true });
const seedRepo = (dest: string, remote?: string, branch?: string) => {
    cpSync(syncTemplate().repo, dest, { recursive: true });
    if (branch && branch !== 'fleet-data') writeFileSync(join(dest, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
    if (remote) {
        appendFileSync(
            join(dest, '.git', 'config'),
            `\n[remote "origin"]\n\turl = ${remote.replace(/\\/g, '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
        );
    }
};

const AUTOSTASH_SETTLED = {
    id: 'autostash-settled',
    name: 'a settled receipt left in an autostash entry by a failed pull comes back, and newer content wins',
    fn: () => {
        // .practice/fleet-data: the pull at 22:28:26 logged 'pull: Created autostash: 35c5645fda' and failed. The settled
        // receipts of order xfer-1795731762768-1 stayed in stash@{0}, the worktree and HEAD kept 'prepared', and the
        // trade claims of both parties stayed held.
        const g = syncGit;
        const base = mkdtempSync(join(tmpdir(), 'fleet-autostash-'));
        const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
        Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
        try {
            const remote = join(base, 'remote.git'), here = join(base, 'here');
            seedBare(remote);
            seedRepo(here, remote);
            mkdirSync(join(here, 'fleet', 'receipts'), { recursive: true });
            const settled = join(here, 'fleet', 'receipts', 'xfer-1795731762768-1.from.json'), newer = join(here, 'fleet', 'receipts', 'xfer-1795731766838-1.from.json');
            const gone = join(here, 'fleet', 'orders', 'xfer-withdrawn.json');
            mkdirSync(dirname(gone), { recursive: true });
            for (const f of [settled, newer]) writeFileSync(f, '{"state":"prepared"}\n');
            writeFileSync(gone, '{}\n');
            g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync'); g(here, 'push', '-q', 'origin', 'fleet-data');
            // Another repository's stash entry shares the list: it stays.
            writeFileSync(join(here, 'code.txt'), 'code\n'); g(here, 'stash', 'push', '-q', '-u', '-m', 'regenerated item-sources pre-launch');
            for (const f of [settled, newer]) writeFileSync(f, '{"state":"settled"}\n');
            rmSync(gone);
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create'));
            g(here, 'reset', '-q', '--hard');
            // A later sync commits a newer receipt of the second order.
            writeFileSync(newer, '{"state":"failed"}\n'); g(here, 'commit', '-qam', 'sync 2'); g(here, 'push', '-q', 'origin', 'fleet-data');
            expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"prepared"}\n');
            expect(pullFleetData(here).sort()).toEqual(['fleet/orders/xfer-withdrawn.json', 'fleet/receipts/xfer-1795731762768-1.from.json']);
            expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"failed"}\n');
            expect(existsSync(gone)).toBe(false);
            expect(g(here, 'stash', 'list', '--format=%gs')).toBe('On fleet-data: regenerated item-sources pre-launch');
            // Nothing is left to put back.
            expect(restoreAutostashes(here)).toEqual([]);
            // Another side rewrites a fleet/ path that this side changed too: the autostash apply conflicts. The newer
            // commit keeps the path, the entry goes, and no conflict is left to stop the later syncs.
            g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync 3'); g(here, 'push', '-q', 'origin', 'fleet-data');
            const other = join(base, 'other');
            cpSync(here, other, { recursive: true });
            rmSync(join(other, '.git', 'refs', 'stash'), { force: true });
            rmSync(join(other, '.git', 'logs', 'refs', 'stash'), { force: true });
            writeFileSync(join(other, 'fleet', 'receipts', 'xfer-1795731766838-1.from.json'), '{"state":"settled"}\n');
            g(other, 'commit', '-qam', 'other side'); g(other, 'push', '-q', 'origin', 'fleet-data');
            writeFileSync(newer, '{"state":"reconcile"}\n');
            expect(pullFleetData(here)).toEqual([]);
            expect(g(here, 'log', '--format=%s', '-1')).toBe('other side');
            expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(g(here, 'diff', '--name-only', '--diff-filter=U')).toBe('');
            expect(g(here, 'stash', 'list', '--format=%gs')).toBe('On fleet-data: regenerated item-sources pre-launch');
        } finally {
            for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
            rmSync(base, { recursive: true, force: true });
        }
    },
};

const AUTOSTASH_TWO = {
    id: 'autostash-two',
    name: 'of two autostash entries that change one receipt, the newer one wins and both entries go',
    fn: () => {
        const g = syncGit;
        const base = mkdtempSync(join(tmpdir(), 'fleet-autostash2-'));
        const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
        Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
        try {
            const here = join(base, 'here');
            seedRepo(here);
            const receipt = join(here, 'fleet', 'receipts', 'xfer-1-1.from.json'), other = join(here, 'fleet', 'receipts', 'xfer-2-1.from.json');
            mkdirSync(dirname(receipt), { recursive: true });
            for (const f of [receipt, other]) writeFileSync(f, '{"state":"prepared"}\n');
            g(here, 'add', '.'); g(here, 'commit', '-qm', 'sync');
            // The older entry holds 'reconcile' and a second receipt; the newer entry holds 'settled'.
            writeFileSync(receipt, '{"state":"reconcile"}\n'); writeFileSync(other, '{"state":"settled"}\n');
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create')); g(here, 'reset', '-q', '--hard');
            writeFileSync(receipt, '{"state":"settled"}\n');
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create')); g(here, 'reset', '-q', '--hard');
            expect(restoreAutostashes(here).sort()).toEqual(['fleet/receipts/xfer-1-1.from.json', 'fleet/receipts/xfer-2-1.from.json']);
            expect(readFileSync(receipt, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(readFileSync(other, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(g(here, 'stash', 'list', '--format=%gs')).toBe('');
        } finally {
            for (const [k, v] of [['GIT_AUTHOR_NAME', saved.name], ['GIT_AUTHOR_EMAIL', saved.email], ['GIT_COMMITTER_NAME', saved.cname], ['GIT_COMMITTER_EMAIL', saved.cemail]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
            rmSync(base, { recursive: true, force: true });
        }
    },
};

if (syncChildCase === AUTOSTASH_TWO.id) {
    afterAll(() => { cleanupSyncTemplate(); });
    test(AUTOSTASH_TWO.name, AUTOSTASH_TWO.fn, 30_000);
} else if (process.platform === 'win32') {
    const activeChildren = new Set<ReturnType<typeof Bun.spawn>>();
    let prelaunched: Promise<{ code: number; combined: string }> | undefined;
    const hasNameFilter = process.argv.some(a => a === '-t' || a === '--test-name-pattern' || a.startsWith('-t=') || a.startsWith('--test-name-pattern='));

    const spawnAutostashTwo = async (): Promise<{ code: number; combined: string }> => {
        const tpl = syncTemplate();
        const spawned = Bun.spawn([process.execPath, 'test', '--timeout', '30000', import.meta.path], {
            cwd: resolve(import.meta.dir, '..'),
            env: { ...process.env, FLEET_SYNC_AS_CASE: AUTOSTASH_TWO.id, [SYNC_TEMPLATE_ENV]: JSON.stringify(tpl) },
            stdout: 'pipe', stderr: 'pipe', windowsHide: true,
        });
        activeChildren.add(spawned);
        const timer = setTimeout(() => { try { spawned.kill(); } catch {} }, 30_000);
        try {
            const [code, out, err] = await Promise.all([spawned.exited, new Response(spawned.stdout).text(), new Response(spawned.stderr).text()]);
            return { code, combined: out + err };
        } finally {
            clearTimeout(timer);
            activeChildren.delete(spawned);
        }
    };

    beforeAll(() => {
        if (hasNameFilter) return;
        syncTemplate();
        prelaunched = spawnAutostashTwo();
    });

    afterAll(async () => {
        const pending: Promise<unknown>[] = [];
        for (const child of activeChildren) {
            if (child.exitCode === null) {
                try { child.kill(); } catch {}
            }
            pending.push(child.exited);
        }
        activeChildren.clear();
        if (pending.length) await Promise.all(pending);
        cleanupSyncTemplate();
    });

    test.concurrent(AUTOSTASH_SETTLED.name, AUTOSTASH_SETTLED.fn, 30_000);
    test.concurrent(AUTOSTASH_TWO.name, async () => {
        const { code, combined } = await (prelaunched ?? spawnAutostashTwo());
        expect({ code, output: code ? combined : '' }).toEqual({ code: 0, output: '' });
        expect(combined).toMatch(/\b1 pass\b/);
        expect(combined).toMatch(/\b0 fail\b/);
    }, 60_000);
} else {
    afterAll(() => { cleanupSyncTemplate(); });
    test(AUTOSTASH_SETTLED.name, AUTOSTASH_SETTLED.fn, 30_000);
    test(AUTOSTASH_TWO.name, AUTOSTASH_TWO.fn, 30_000);
}

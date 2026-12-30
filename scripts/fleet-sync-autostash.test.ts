import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pullFleetData, restoreAutostashes } from '../packages/fleet/src/fleet-worktree';

const syncChildCase = process.env.FLEET_SYNC_AS_CASE;

const syncGit = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
    '-c', 'init.templateDir=', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000, windowsHide: true }).trim();

const SYNC_TEMPLATE_ENV = 'FLEET_SYNC_AS_TEMPLATE';
const RECEIPT = 'fleet/receipts/xfer-1795731762768-1.from.json', OTHER_RECEIPT = 'fleet/receipts/xfer-1795731766838-1.from.json';
const WITHDRAWN = 'fleet/orders/xfer-withdrawn.json';
const CONFIG = (bare: boolean) => `[core]\n\trepositoryformatversion = 0\n\tbare = ${bare}\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n`;
/** A repository on fleet-data whose commit "sync" holds two prepared receipts and an order. */
type SyncTemplate = { root: string; repo: string };
let ownedSyncTemplate: SyncTemplate | undefined;

function syncTemplate(): SyncTemplate {
    const fromEnv = process.env[SYNC_TEMPLATE_ENV];
    if (fromEnv) return JSON.parse(fromEnv) as SyncTemplate;
    if (!ownedSyncTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-sync-as-tpl-')), repo = join(root, 'here');
        syncGit(root, 'init', '-q', '-b', 'fleet-data', repo);
        writeFileSync(join(repo, '.git', 'config'), CONFIG(false));
        for (const dir of ['receipts', 'orders']) mkdirSync(join(repo, 'fleet', dir), { recursive: true });
        for (const path of [RECEIPT, OTHER_RECEIPT]) writeFileSync(join(repo, path), '{"state":"prepared"}\n');
        writeFileSync(join(repo, WITHDRAWN), '{}\n');
        syncGit(repo, 'add', '.'); syncGit(repo, 'commit', '-qm', 'sync');
        ownedSyncTemplate = { root, repo };
    }
    return ownedSyncTemplate;
}

function cleanupSyncTemplate() {
    if (!ownedSyncTemplate) return;
    const { root } = ownedSyncTemplate;
    ownedSyncTemplate = undefined;
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

const seedRepo = (dest: string, remote?: string) => {
    cpSync(syncTemplate().repo, dest, { recursive: true });
    if (!remote) return;
    cpSync(join(dest, '.git'), remote, { recursive: true });
    rmSync(join(remote, 'index'), { force: true });
    writeFileSync(join(remote, 'config'), CONFIG(true));
    writeFileSync(join(dest, '.git', 'config'), `${CONFIG(false)}[remote "origin"]\n\turl = ${remote.replace(/\\/g, '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
};
// These do the work of a git command without a process. On Windows the processes of the setup take most of the time.
const BRANCH = join('refs', 'heads', 'fleet-data');
const headOf = (repo: string) => readFileSync(join(repo, '.git', 'HEAD'), 'utf8').trim() === 'ref: refs/heads/fleet-data'
    ? readFileSync(join(repo, '.git', BRANCH), 'utf8').trim() : 'not on fleet-data';
/** `git push` of fleet-data: the objects that the remote lacks, then its branch. */
const publish = (repo: string, remote: string) => {
    cpSync(join(repo, '.git', 'objects'), join(remote, 'objects'), { recursive: true, force: false });
    cpSync(join(repo, '.git', BRANCH), join(remote, BRANCH));
};
/** `git stash list --format=%gs`: the subjects of the stash reflog, the newest first. */
const stashSubjects = (repo: string) => {
    const log = join(repo, '.git', 'logs', 'refs', 'stash');
    return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').reverse().map(line => line.slice(line.indexOf('\t') + 1)) : [];
};

const AUTOSTASH_SETTLED = {
    id: 'autostash-settled',
    name: 'a settled receipt left in an autostash entry by a failed pull comes back, and newer content wins',
    fn: () => {
        // A pull that fails after `Created autostash` leaves the settled receipts in stash@{0}. The worktree and HEAD keep
        // 'prepared', and the trade claims of both parties stay held.
        const g = syncGit;
        const base = mkdtempSync(join(tmpdir(), 'fleet-autostash-'));
        const saved = { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL, cname: process.env.GIT_COMMITTER_NAME, cemail: process.env.GIT_COMMITTER_EMAIL };
        Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' });
        try {
            const remote = join(base, 'remote.git'), here = join(base, 'here');
            seedRepo(here, remote);
            const settled = join(here, RECEIPT), newer = join(here, OTHER_RECEIPT), gone = join(here, WITHDRAWN);
            // Another repository's stash entry shares the list: it stays, also when it holds a fleet/ path.
            const foreign = 'On fleet-data: regenerated item-sources pre-launch';
            writeFileSync(settled, '{"state":"foreign"}\n');
            g(here, 'stash', 'store', '-m', foreign, g(here, 'stash', 'create'));
            for (const f of [settled, newer]) writeFileSync(f, '{"state":"settled"}\n');
            rmSync(gone);
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create'));
            writeFileSync(settled, '{"state":"prepared"}\n'); writeFileSync(gone, '{}\n');
            // A later sync commits a newer receipt of the second order.
            writeFileSync(newer, '{"state":"failed"}\n'); g(here, 'commit', '-qam', 'sync 2'); publish(here, remote);
            expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"prepared"}\n');
            expect(pullFleetData(here).sort()).toEqual([WITHDRAWN, RECEIPT]);
            expect(readFileSync(settled, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"failed"}\n');
            expect(existsSync(gone)).toBe(false);
            expect(stashSubjects(here)).toEqual([foreign]);
            // Nothing is left to put back.
            expect(restoreAutostashes(here)).toEqual([]);
            // Another side rewrites a fleet/ path that this side changed too: the autostash apply conflicts. The newer
            // commit keeps the path, the entry goes, and no conflict is left to stop the later syncs.
            g(here, 'commit', '-qam', 'sync 3'); publish(here, remote);
            const other = join(base, 'other');
            cpSync(here, other, { recursive: true });
            rmSync(join(other, '.git', 'refs', 'stash'), { force: true });
            rmSync(join(other, '.git', 'logs', 'refs', 'stash'), { force: true });
            writeFileSync(join(other, OTHER_RECEIPT), '{"state":"settled"}\n');
            g(other, 'commit', '-qam', 'other side'); publish(other, remote);
            writeFileSync(newer, '{"state":"reconcile"}\n');
            expect(pullFleetData(here)).toEqual([]);
            expect(headOf(here)).toBe(headOf(other));
            expect(readFileSync(newer, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(g(here, 'diff', '--name-only', '--diff-filter=U')).toBe('');
            expect(stashSubjects(here)).toEqual([foreign]);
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
            const receipt = join(here, RECEIPT), other = join(here, OTHER_RECEIPT);
            // The older entry holds 'reconcile' and a second receipt; the newer entry holds 'settled'.
            writeFileSync(receipt, '{"state":"reconcile"}\n'); writeFileSync(other, '{"state":"settled"}\n');
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create'));
            writeFileSync(receipt, '{"state":"settled"}\n'); writeFileSync(other, '{"state":"prepared"}\n');
            g(here, 'stash', 'store', '-m', 'autostash', g(here, 'stash', 'create'));
            writeFileSync(receipt, '{"state":"prepared"}\n');
            expect(restoreAutostashes(here).sort()).toEqual([RECEIPT, OTHER_RECEIPT]);
            expect(readFileSync(receipt, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(readFileSync(other, 'utf8').replace(/\r/g, '')).toBe('{"state":"settled"}\n');
            expect(stashSubjects(here)).toEqual([]);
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

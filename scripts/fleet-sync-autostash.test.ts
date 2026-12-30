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

const SYNC_TEMPLATE_ENV = 'FLEET_SYNC_AS_TEMPLATE';
const RECEIPT = 'fleet/receipts/xfer-1795731762768-1.from.json', OTHER_RECEIPT = 'fleet/receipts/xfer-1795731766838-1.from.json';
const WITHDRAWN = 'fleet/orders/xfer-withdrawn.json';
const CONFIG = (bare: boolean) => `[core]\n\trepositoryformatversion = 0\n\tbare = ${bare}\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n`;
// The stash list is shared with the code checkout: the entry of another repository stays, also when it holds a fleet/ path.
const FOREIGN = 'On fleet-data: regenerated item-sources pre-launch';
const BRANCH = join('refs', 'heads', 'fleet-data');
const write = (repo: string, path: string, state: string) => writeFileSync(join(repo, path), `{"state":"${state}"}\n`);
const read = (repo: string, path: string) => readFileSync(join(repo, path), 'utf8').replace(/\r/g, '');
/** A repository on fleet-data. Its commit "sync" holds two prepared receipts and an order, its stash list the foreign entry. */
type SyncTemplate = { root: string; repo: string };
let ownedSyncTemplate: SyncTemplate | undefined;

function syncTemplate(): SyncTemplate {
    const fromEnv = process.env[SYNC_TEMPLATE_ENV];
    if (fromEnv) return JSON.parse(fromEnv) as SyncTemplate;
    if (!ownedSyncTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-sync-as-tpl-')), repo = join(root, 'here');
        for (const dir of ['objects', 'refs/heads', 'logs/refs']) mkdirSync(join(repo, '.git', dir), { recursive: true });
        writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/fleet-data\n');
        writeFileSync(join(repo, '.git', 'config'), CONFIG(false));
        for (const dir of ['receipts', 'orders']) mkdirSync(join(repo, 'fleet', dir), { recursive: true });
        for (const path of [RECEIPT, OTHER_RECEIPT]) write(repo, path, 'prepared');
        writeFileSync(join(repo, WITHDRAWN), '{}\n');
        syncGit(repo, 'add', '.'); syncGit(repo, 'commit', '-qm', 'sync');
        write(repo, RECEIPT, 'foreign');
        stashStore(repo, FOREIGN);
        write(repo, RECEIPT, 'prepared');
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
const headOf = (repo: string) => readFileSync(join(repo, '.git', 'HEAD'), 'utf8').trim() === 'ref: refs/heads/fleet-data'
    ? readFileSync(join(repo, '.git', BRANCH), 'utf8').trim() : 'not on fleet-data';
/** `git push` of fleet-data: the objects that the remote lacks, then its branch. */
const publish = (repo: string, remote: string) => {
    cpSync(join(repo, '.git', 'objects'), join(remote, 'objects'), { recursive: true, force: false });
    cpSync(join(repo, '.git', BRANCH), join(remote, BRANCH));
};
/** `git stash store -m <subject>` of a new stash commit with the changes of the worktree. The worktree keeps them. */
const stashStore = (repo: string, subject: string) => {
    const made = syncGit(repo, 'stash', 'create'), ref = join(repo, '.git', 'refs', 'stash');
    const before = existsSync(ref) ? readFileSync(ref, 'utf8').trim() : '0'.repeat(40);
    writeFileSync(ref, `${made}\n`);
    appendFileSync(join(repo, '.git', 'logs', 'refs', 'stash'), `${before} ${made} t <t@localhost> 1700000000 +0000\t${subject}\n`);
};
/** `git stash list --format=%gs`: the subjects of the stash reflog, the newest first. */
const stashSubjects = (repo: string) => {
    const log = join(repo, '.git', 'logs', 'refs', 'stash');
    return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').reverse().map(line => line.slice(line.indexOf('\t') + 1)) : [];
};

/** Runs a case in an empty folder, with the author that the git calls of fleet-worktree.ts take from the environment. */
const inFolder = (play: (base: string) => void) => () => {
    const base = mkdtempSync(join(tmpdir(), 'fleet-autostash-'));
    const author = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@localhost', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@localhost' };
    const saved = Object.keys(author).map(key => [key, process.env[key]] as const);
    Object.assign(process.env, author);
    try {
        play(base);
    } finally {
        for (const [key, value] of saved) if (value === undefined) delete process.env[key]; else process.env[key] = value;
        rmSync(base, { recursive: true, force: true });
    }
};

const AUTOSTASH_SETTLED = {
    id: 'autostash-settled',
    name: 'a settled receipt left in an autostash entry by a failed pull comes back, and newer content wins',
    // A pull that fails after `Created autostash` leaves the settled receipts in stash@{0}. The worktree and HEAD keep
    // 'prepared', and the trade claims of both parties stay held.
    fn: inFolder(base => {
        const remote = join(base, 'remote.git'), here = join(base, 'here');
        seedRepo(here, remote);
        for (const path of [RECEIPT, OTHER_RECEIPT]) write(here, path, 'settled');
        rmSync(join(here, WITHDRAWN));
        stashStore(here, 'autostash');
        write(here, RECEIPT, 'prepared'); writeFileSync(join(here, WITHDRAWN), '{}\n');
        // A later sync commits a newer receipt of the second order.
        write(here, OTHER_RECEIPT, 'failed'); syncGit(here, 'commit', '-qam', 'sync 2'); publish(here, remote);
        expect(pullFleetData(here).sort()).toEqual([WITHDRAWN, RECEIPT]);
        expect(read(here, RECEIPT)).toBe('{"state":"settled"}\n');
        expect(read(here, OTHER_RECEIPT)).toBe('{"state":"failed"}\n');
        expect(existsSync(join(here, WITHDRAWN))).toBe(false);
        expect(stashSubjects(here)).toEqual([FOREIGN]);
        // Nothing is left to put back.
        expect(restoreAutostashes(here)).toEqual([]);
    }),
};

const AUTOSTASH_CONFLICT = {
    id: 'autostash-conflict',
    name: 'a path that another side rewrites too keeps the newer commit, and the autostash entry goes',
    // The autostash apply conflicts. No conflict is left to stop the later syncs.
    fn: inFolder(base => {
        const remote = join(base, 'remote.git'), here = join(base, 'here'), other = join(base, 'other');
        seedRepo(here, remote);
        seedRepo(other);
        write(other, OTHER_RECEIPT, 'settled'); syncGit(other, 'commit', '-qam', 'other side'); publish(other, remote);
        write(here, OTHER_RECEIPT, 'reconcile');
        expect(pullFleetData(here)).toEqual([]);
        expect(headOf(here)).toBe(headOf(other));
        expect(read(here, OTHER_RECEIPT)).toBe('{"state":"settled"}\n');
        expect(syncGit(here, 'diff', '--name-only', '--diff-filter=U')).toBe('');
        expect(stashSubjects(here)).toEqual([FOREIGN]);
    }),
};

const AUTOSTASH_TWO = {
    id: 'autostash-two',
    name: 'of two autostash entries that change one receipt, the newer one wins and both entries go',
    fn: inFolder(base => {
        const here = join(base, 'here');
        seedRepo(here);
        // The older entry holds 'reconcile' and a second receipt; the newer entry holds 'settled'.
        write(here, RECEIPT, 'reconcile'); write(here, OTHER_RECEIPT, 'settled');
        stashStore(here, 'autostash');
        write(here, RECEIPT, 'settled'); write(here, OTHER_RECEIPT, 'prepared');
        stashStore(here, 'autostash');
        write(here, RECEIPT, 'prepared');
        expect(restoreAutostashes(here).sort()).toEqual([RECEIPT, OTHER_RECEIPT]);
        for (const path of [RECEIPT, OTHER_RECEIPT]) expect(read(here, path)).toBe('{"state":"settled"}\n');
        expect(stashSubjects(here)).toEqual([FOREIGN]);
    }),
};

// The git calls block their process, so on Windows two of the cases run in processes of their own beside the first.
const CHILD_CASES = [AUTOSTASH_CONFLICT, AUTOSTASH_TWO];
const childCase = CHILD_CASES.find(c => c.id === syncChildCase);

if (childCase) {
    afterAll(() => { cleanupSyncTemplate(); });
    test(childCase.name, childCase.fn, 30_000);
} else if (process.platform === 'win32') {
    const activeChildren = new Set<ReturnType<typeof Bun.spawn>>();
    const prelaunched = new Map<string, Promise<{ code: number; combined: string }>>();
    const hasNameFilter = process.argv.some(a => a === '-t' || a === '--test-name-pattern' || a.startsWith('-t=') || a.startsWith('--test-name-pattern='));

    const spawnCase = async (id: string): Promise<{ code: number; combined: string }> => {
        const tpl = syncTemplate();
        const spawned = Bun.spawn([process.execPath, 'test', '--timeout', '30000', import.meta.path], {
            cwd: resolve(import.meta.dir, '..'),
            env: { ...process.env, FLEET_SYNC_AS_CASE: id, [SYNC_TEMPLATE_ENV]: JSON.stringify(tpl) },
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
        for (const { id } of CHILD_CASES) prelaunched.set(id, spawnCase(id));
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
    for (const { id, name } of CHILD_CASES) {
        test.concurrent(name, async () => {
            const { code, combined } = await (prelaunched.get(id) ?? spawnCase(id));
            expect({ code, output: code ? combined : '' }).toEqual({ code: 0, output: '' });
            expect(combined).toMatch(/\b1 pass\b/);
            expect(combined).toMatch(/\b0 fail\b/);
        }, 60_000);
    }
} else {
    afterAll(() => { cleanupSyncTemplate(); });
    for (const { name, fn } of [AUTOSTASH_SETTLED, ...CHILD_CASES]) test(name, fn, 30_000);
}

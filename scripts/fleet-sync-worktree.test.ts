import { afterAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureFleetWorktree as ensureWorktree, pullFleetData, worktreeProblem } from '../packages/fleet/src/fleet-worktree';

const syncGit = (cwd: string, ...args: string[]) => execFileSync('git', [
    '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
    '-c', 'init.templateDir=', '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000, windowsHide: true }).trim();

const disableBareAutoGc = (bare: string) =>
    appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
const disableRepoAutoGc = (...repos: string[]) => {
    for (const repo of repos) appendFileSync(join(repo, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
};

type SyncTemplate = { root: string; bare: string; repo: string };
let ownedSyncTemplate: SyncTemplate | undefined;

function syncTemplate(): SyncTemplate {
    if (!ownedSyncTemplate) {
        const root = mkdtempSync(join(tmpdir(), 'fleet-sync-wt-tpl-'));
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

afterAll(() => {
    if (!ownedSyncTemplate) return;
    const { root } = ownedSyncTemplate;
    ownedSyncTemplate = undefined;
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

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

test('a clone of master alone gets the published fleet-data branch, never one made from the code', () => {
    const g = syncGit;
    const base = mkdtempSync(join(tmpdir(), 'fleet-wt-'));
    try {
        const remote = join(base, 'remote.git'), seed = join(base, 'seed'), clone = join(base, 'clone');
        seedBare(remote);
        seedRepo(seed, remote, 'master');
        appendFileSync(join(seed, '.git', 'config'), '[core]\n\tlongpaths = true\n');
        writeFileSync(join(seed, 'code.ts'), 'code\n'); g(seed, 'add', '.'); g(seed, 'commit', '-qm', 'code');
        g(seed, 'checkout', '-q', '--orphan', 'fleet-data'); g(seed, 'rm', '-rq', '--cached', '.');
        const proof = join('fleet', 'evidence', 'cloud-controller-live', 'a'.repeat(40), 'recovery-20261116t101433z', 'controller',
            'session-recovery', 'accounts', 'fullload', '0f16b62e-3898-4909-82d5-81d6c3dcef5f', 'retained-producer',
            'attempts', '1794807014059-0000010716-0000000001', 'receipt.json');
        expect(proof.length).toBeGreaterThan(260);
        mkdirSync(dirname(join(seed, proof)), { recursive: true }); writeFileSync(join(seed, proof), 'retained proof\n');
        writeFileSync(join(seed, 'owners.json'), '{}\n'); g(seed, 'add', 'owners.json', proof); g(seed, 'commit', '-qm', 'fleet data');
        g(seed, 'push', '-q', 'origin', 'master', 'fleet-data');
        // A Codex checkout: master only, so `git fetch origin fleet-data` alone leaves origin/fleet-data missing.
        g(base, 'clone', '-q', '--single-branch', '--branch', 'master', remote, clone); disableRepoAutoGc(clone);
        g(clone, 'config', '--local', 'core.longpaths', 'false');
        const wt = ensureWorktree(join(clone, 'fleet'), clone);
        expect(readFileSync(join(wt, proof), 'utf8').replace(/\r/g, '')).toBe('retained proof\n');
        expect(g(clone, 'config', '--local', '--get', 'core.longpaths')).toBe(process.platform === 'win32' ? 'true' : 'false');
        expect(g(wt, 'log', '--format=%s', '-1')).toBe('fleet data');
        expect(worktreeProblem(wt, 0)).toBeNull();
        // The existing-worktree path must repair the setting without touching local files or HEAD.
        g(clone, 'config', '--local', 'core.longpaths', 'false');
        writeFileSync(join(wt, 'collision.json'), 'local proof\n');
        const head = g(wt, 'rev-parse', 'HEAD');
        expect(ensureWorktree(wt, clone)).toBe(wt);
        expect(g(wt, 'config', '--local', '--get', 'core.longpaths')).toBe(process.platform === 'win32' ? 'true' : 'false');
        expect(g(wt, 'rev-parse', 'HEAD')).toBe(head);
        expect(readFileSync(join(wt, 'collision.json'), 'utf8')).toBe('local proof\n');
        // Long-path support does not waive an independent untracked-file collision during a later pull.
        writeFileSync(join(seed, 'collision.json'), 'remote proof\n'); g(seed, 'add', 'collision.json');
        g(seed, 'commit', '-qm', 'remote proof'); g(seed, 'push', '-q', 'origin', 'fleet-data');
        expect(() => pullFleetData(wt)).toThrow('untracked working tree files');
        expect(readFileSync(join(wt, 'collision.json'), 'utf8')).toBe('local proof\n');
        expect(g(wt, 'rev-parse', 'HEAD')).toBe(head);
        rmSync(join(wt, 'collision.json')); pullFleetData(wt);
        // The worktree the old fetch made: fleet-data from the code. It holds commits the published branch lacks.
        const bogus = join(clone, 'bogus');
        g(clone, 'worktree', 'add', '-q', '-b', 'stray', bogus, 'master');
        expect(worktreeProblem(bogus, 0)).toContain('not the fleet-data branch');
        // Unpublished fleet data (pushes refused, say) is never taken for the code, however many commits.
        for (const n of [1, 2, 3]) { writeFileSync(join(wt, `receipt-${n}.json`), '{}\n'); g(wt, 'add', '.'); g(wt, 'commit', '-qm', `receipt ${n}`); }
        expect(worktreeProblem(wt, 0)).toBeNull();
    } finally { rmSync(base, { recursive: true, force: true }); }
}, 30_000);

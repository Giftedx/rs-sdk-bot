// Zero-brain fleet-data git worktree checks shared by cloud-side and fleet-sync.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const FLEET_DATA_BRANCH = 'fleet-data';
export const FETCH_FLEET_DATA = ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${FLEET_DATA_BRANCH}:refs/remotes/origin/${FLEET_DATA_BRANCH}`] as const;
export const STRAY_COMMITS = 200;

function git(cwd: string, ...args: string[]) {
    const p = Bun.spawnSync(['git', ...args], {
        cwd, stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 15_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: p.exitCode === 0, out: `${p.stdout.toString()}${p.stderr.toString()}`.trim() };
}

export function worktreeProblem(dir: string, stray = STRAY_COMMITS): string | null {
    if (existsSync(join(dir, '.git', 'rebase-merge')) || existsSync(join(dir, '.git', 'rebase-apply'))) return 'it has a stopped rebase';
    if (existsSync(join(dir, '.git', 'MERGE_HEAD'))) return 'it has an unfinished merge';
    const r = git(dir, 'rev-parse', '--git-dir');
    if (r.ok && ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'].some(m => existsSync(join(resolve(dir, r.out), m)))) return 'it has an unfinished rebase or merge';
    if (git(dir, 'diff', '--name-only', '--diff-filter=U').out) return 'it has unmerged files';
    const count = (...not: string[]) => { const r2 = git(dir, 'rev-list', '--count', 'HEAD', '--not', ...not); return r2.ok ? Number(r2.out) : NaN; };
    const fromCode = git(dir, 'rev-parse', '--verify', '-q', 'origin/master').ok ? count(`origin/${FLEET_DATA_BRANCH}`) - count(`origin/${FLEET_DATA_BRANCH}`, 'origin/master') : NaN;
    if (Number.isFinite(fromCode) && fromCode > stray) return `HEAD holds ${fromCode} commits of origin/master that origin/${FLEET_DATA_BRANCH} lacks: it is not the fleet-data branch`;
    return null;
}

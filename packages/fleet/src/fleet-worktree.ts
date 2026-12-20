// Zero-brain fleet-data git worktree checks shared by cloud-side and fleet-sync.
import { existsSync, readFileSync, statSync } from 'node:fs';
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

export function gitDirOf(dir: string): string | null {
    const dotGit = join(dir, '.git');
    try {
        const st = statSync(dotGit);
        if (st.isDirectory()) return resolve(dotGit);
        if (st.isFile()) {
            const firstLine = readFileSync(dotGit, 'utf8').split(/\r?\n/, 1)[0]?.trim() ?? '';
            if (firstLine.startsWith('gitdir:')) {
                const target = firstLine.slice(7).trim();
                if (target) {
                    const resolved = resolve(dir, target);
                    if (existsSync(resolved)) return resolved;
                }
            }
        }
    } catch { /* fall back to git rev-parse */ }
    const r = git(dir, 'rev-parse', '--absolute-git-dir');
    return r.ok && r.out ? resolve(dir, r.out) : null;
}

export function worktreeProblem(dir: string, stray = STRAY_COMMITS): string | null {
    if (existsSync(join(dir, '.git', 'rebase-merge')) || existsSync(join(dir, '.git', 'rebase-apply'))) return 'it has a stopped rebase';
    if (existsSync(join(dir, '.git', 'MERGE_HEAD'))) return 'it has an unfinished merge';
    const gitDir = gitDirOf(dir);
    if (gitDir && ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'].some(m => existsSync(join(gitDir, m)))) return 'it has an unfinished rebase or merge';
    if (git(dir, 'diff', '--name-only', '--diff-filter=U').out) return 'it has unmerged files';
    const count = (...not: string[]) => { const r2 = git(dir, 'rev-list', '--count', 'HEAD', '--not', ...not); return r2.ok ? Number(r2.out) : NaN; };
    const ahead = count(`origin/${FLEET_DATA_BRANCH}`);
    if (!Number.isFinite(ahead) || ahead <= stray) return null;
    const exclusive = count(`origin/${FLEET_DATA_BRANCH}`, 'origin/master');
    const fromCode = Number.isFinite(exclusive) ? ahead - exclusive : NaN;
    if (Number.isFinite(fromCode) && fromCode > stray) return `HEAD holds ${fromCode} commits of origin/master that origin/${FLEET_DATA_BRANCH} lacks: it is not the fleet-data branch`;
    return null;
}

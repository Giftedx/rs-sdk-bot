// Zero-brain fleet-data git worktree checks and pull/stash helpers shared by cloud-side and fleet-sync.
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gitIn, LEAN_FETCH } from './git';

export const FLEET_DATA_BRANCH = 'fleet-data';
export const FETCH_FLEET_DATA = [...LEAN_FETCH, 'origin', `+refs/heads/${FLEET_DATA_BRANCH}:refs/remotes/origin/${FLEET_DATA_BRANCH}`] as const;
export const STRAY_COMMITS = 200;

const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

const git = (cwd: string, ...args: string[]) => gitIn(cwd)(...args);

const unmergedFiles = (dir: string) => git(dir, 'diff', '--name-only', '--diff-filter=U');
// The start of a worktree problem that says nothing about the worktree itself: git gave no answer.
export const UNREADABLE = 'git cannot read its state';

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

function commonGitDirOf(gitDir: string): string {
    const commonFile = join(gitDir, 'commondir');
    try {
        if (existsSync(commonFile)) {
            const rel = readFileSync(commonFile, 'utf8').trim();
            if (rel) return resolve(gitDir, rel);
        }
    } catch { /* use gitDir */ }
    return gitDir;
}

function readHeadTarget(gitDir: string, commonDir = commonGitDirOf(gitDir)): { kind: 'symbolic'; ref: string } | { kind: 'detached'; sha: string } | null {
    if (existsSync(join(commonDir, 'reftable'))) return null;
    try {
        const raw = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
        if (raw.startsWith('ref:')) {
            const ref = raw.slice(4).trim();
            return ref && ref !== 'refs/heads/.invalid' ? { kind: 'symbolic', ref } : null;
        }
        return SHA_RE.test(raw) ? { kind: 'detached', sha: raw } : null;
    } catch {
        return null;
    }
}

function readRefSha(gitDir: string, commonDir: string, ref: string, depth = 0): string | null {
    if (depth > 4) return null;
    for (const base of gitDir === commonDir ? [gitDir] : [gitDir, commonDir]) {
        const file = join(base, ref);
        try {
            if (existsSync(file)) {
                const raw = readFileSync(file, 'utf8').trim();
                if (raw.startsWith('ref:')) return readRefSha(gitDir, commonDir, raw.slice(4).trim(), depth + 1);
                if (SHA_RE.test(raw)) return raw;
            }
        } catch { /* try next */ }
    }
    const packed = join(commonDir, 'packed-refs');
    try {
        if (existsSync(packed)) {
            for (const line of readFileSync(packed, 'utf8').split(/\r?\n/)) {
                if (!line || line[0] === '#' || line[0] === '^') continue;
                const sp = line.indexOf(' ');
                if (sp > 0 && line.slice(sp + 1).trim() === ref) {
                    const sha = line.slice(0, sp).trim();
                    if (SHA_RE.test(sha)) return sha;
                }
            }
        }
    } catch { /* fallback to git */ }
    return null;
}

function hasStashRef(commonDir: string): boolean {
    if (existsSync(join(commonDir, 'reftable')) || existsSync(join(commonDir, 'refs', 'stash'))) return true;
    const packed = join(commonDir, 'packed-refs');
    try {
        if (existsSync(packed)) {
            for (const line of readFileSync(packed, 'utf8').split(/\r?\n/)) {
                if (!line || line[0] === '#' || line[0] === '^') continue;
                const sp = line.indexOf(' ');
                if (sp > 0 && line.slice(sp + 1).trim() === 'refs/stash') return true;
            }
        }
    } catch {
        return true;
    }
    return false;
}

function readHeadSha(gitDir: string, commonDir = commonGitDirOf(gitDir)): string | null {
    const head = readHeadTarget(gitDir, commonDir);
    if (!head) return null;
    return head.kind === 'detached' ? head.sha : readRefSha(gitDir, commonDir, head.ref);
}

function readFetchHeadSha(gitDir: string): string | null {
    try {
        const lines = readFileSync(join(gitDir, 'FETCH_HEAD'), 'utf8').split(/\r?\n/).filter(Boolean);
        if (lines.length !== 1) return null;
        const line = lines[0]!;
        if (line.includes('\tnot-for-merge\t')) return null;
        const sha = line.split(/\s+/, 1)[0]?.trim() ?? '';
        return SHA_RE.test(sha) ? sha : null;
    } catch {
        return null;
    }
}

export function worktreeProblem(dir: string, stray = STRAY_COMMITS): string | null {
    if (existsSync(join(dir, '.git', 'rebase-merge')) || existsSync(join(dir, '.git', 'rebase-apply'))) return 'it has a stopped rebase';
    if (existsSync(join(dir, '.git', 'MERGE_HEAD'))) return 'it has an unfinished merge';
    const gitDir = gitDirOf(dir);
    if (gitDir && ['rebase-merge', 'rebase-apply', 'MERGE_HEAD'].some(m => existsSync(join(gitDir, m)))) return 'it has an unfinished rebase or merge';
    const unmerged = unmergedFiles(dir);
    if (!unmerged.ok) return `${UNREADABLE}: ${unmerged.out}`;
    if (unmerged.out) return 'it has unmerged files';
    if (gitDir && stray >= 0) {
        const commonDir = commonGitDirOf(gitDir);
        const headSha = readHeadSha(gitDir, commonDir);
        const remoteSha = headSha ? readRefSha(gitDir, commonDir, `refs/remotes/origin/${FLEET_DATA_BRANCH}`) : null;
        if (headSha && remoteSha && headSha === remoteSha) return null;
    }
    const count = (...not: string[]) => { const r2 = git(dir, 'rev-list', '--count', 'HEAD', '--not', ...not); return r2.ok ? Number(r2.out) : NaN; };
    const ahead = count(`origin/${FLEET_DATA_BRANCH}`);
    if (!Number.isFinite(ahead) || ahead <= stray) return null;
    const exclusive = count(`origin/${FLEET_DATA_BRANCH}`, 'origin/master');
    const fromCode = Number.isFinite(exclusive) ? ahead - exclusive : NaN;
    if (Number.isFinite(fromCode) && fromCode > stray) return `HEAD holds ${fromCode} commits of origin/master that origin/${FLEET_DATA_BRANCH} lacks: it is not the fleet-data branch`;
    return null;
}

function refExists(dir: string, gitDir: string | null, commonDir: string | null, fullRef: string, revName: string): boolean {
    if (gitDir && commonDir && !existsSync(join(commonDir, 'reftable'))) {
        return readRefSha(gitDir, commonDir, fullRef) !== null;
    }
    return git(dir, 'rev-parse', '--verify', revName).ok;
}

// True when origin holds the fleet-data branch. It throws when origin gives no answer: a caller that then went on as if
// there were no branch would make a new one from the code, or push without the pull.
export function originHasFleetData(dir: string): boolean {
    const heads = git(dir, 'ls-remote', '--heads', 'origin', FLEET_DATA_BRANCH);
    if (!heads.ok) throw Error(`ls-remote: ${heads.out}`);
    return heads.out !== '';
}

export function ensureFleetWorktree(dir: string, base: string): string {
    if (process.platform === 'win32') {
        const config = git(base, 'config', '--local', 'core.longpaths', 'true');
        if (!config.ok) throw Error(`fleet worktree: cannot enable core.longpaths for Windows: ${config.out}`);
    }
    if (existsSync(join(dir, '.git'))) return dir;
    const fetched = git(base, ...FETCH_FLEET_DATA);
    const gitDir = gitDirOf(base);
    const commonDir = gitDir ? commonGitDirOf(gitDir) : null;
    const remote = refExists(base, gitDir, commonDir, `refs/remotes/origin/${FLEET_DATA_BRANCH}`, `origin/${FLEET_DATA_BRANCH}`);
    if (!remote && originHasFleetData(base)) throw Error(`fleet worktree: origin has ${FLEET_DATA_BRANCH} but it could not be fetched${fetched.ok ? '' : `: ${fetched.out}`}`);
    const local = refExists(base, gitDir, commonDir, `refs/heads/${FLEET_DATA_BRANCH}`, FLEET_DATA_BRANCH);
    const add = local
        ? git(base, 'worktree', 'add', dir, FLEET_DATA_BRANCH)
        : remote
            ? git(base, 'worktree', 'add', '-b', FLEET_DATA_BRANCH, dir, `origin/${FLEET_DATA_BRANCH}`)
            : git(base, 'worktree', 'add', '-b', FLEET_DATA_BRANCH, dir, 'HEAD');
    if (!add.ok) throw Error(`fleet worktree: ${add.out}`);
    git(dir, 'branch', '--set-upstream-to', `origin/${FLEET_DATA_BRANCH}`);
    return dir;
}

export function reattach(dir: string, branch = FLEET_DATA_BRANCH): boolean {
    const gitDir = gitDirOf(dir);
    const head = gitDir ? readHeadTarget(gitDir) : null;
    if (head?.kind === 'symbolic') return false;
    if (!head && git(dir, 'symbolic-ref', '-q', 'HEAD').ok) return false;
    if (gitDir && (existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply')))) return false;
    if (git(dir, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).ok && !git(dir, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, 'HEAD').ok) {
        throw Error(`reattach: HEAD is detached and ${branch} holds commits that HEAD lacks`);
    }
    const moved = git(dir, 'checkout', '-B', branch);
    if (!moved.ok) throw Error(`reattach: ${moved.out}`);
    return true;
}

const rebaseStopped = (dir: string) => {
    const gitDir = gitDirOf(dir);
    return !gitDir || ['rebase-merge', 'rebase-apply'].some(m => existsSync(join(gitDir, m)));
};

// A rebase that fails, or whose autostash does not apply cleanly, keeps the local changes in a stash entry named
// "autostash" and leaves those paths at HEAD or in conflict. The local changes are this side's receipts, and a settled
// receipt kept there holds its trade claim for good: releasePublishedTradeClaims reads the committed receipt. Each
// autostash entry made on this branch puts back each of its fleet/ paths that HEAD still holds as the entry's base had
// it. The newest entry goes first, so of two entries that change one receipt the newer content wins. A path with a
// newer commit since the base, or a newer local write (a newer entry put back first included), keeps the newer
// content. A path in conflict goes back to HEAD first. An entry is dropped only when each of its paths was put back or
// has newer content; an entry with a path that could not be put back stays for a later sync. Returns the paths put back.
export function restoreAutostashes(dir: string): string[] {
    const gitDir = gitDirOf(dir);
    if (gitDir && !hasStashRef(commonGitDirOf(gitDir))) return [];
    const stashList = () => {
        const list = git(dir, 'stash', 'list', '--format=%gd%x00%H%x00%P%x00%gs');
        return list.ok && list.out ? list.out.split(/\r?\n/).map(line => line.split('\0')) : [];
    };
    // `git stash list` gives the newest entry first (stash@{0}).
    const entries = stashList().filter(([ref, hash, parents, subject]) =>
        /^stash@\{\d+\}$/.test(ref ?? '') && /^[0-9a-f]{40}$/.test(hash ?? '') && !!parents && subject === 'autostash');
    if (!entries.length) return [];
    const commonDir = gitDir ? commonGitDirOf(gitDir) : null;
    const headSha = gitDir && commonDir ? readHeadSha(gitDir, commonDir) : null;
    const conflicts = unmergedFiles(dir);
    // Without this list a path in conflict looks like a newer local write, and its entry is dropped.
    if (!conflicts.ok) throw Error(`restore autostash: ${conflicts.out}`);
    const unmerged = new Set(conflicts.out.split(/\r?\n/).map(l => l.trim()).filter(Boolean));
    const restored: string[] = [];
    let dropped = 0;
    for (const [initialRef, hash, parents] of entries) {
        const base = parents!.split(' ')[0]!;
        const atBase = headSha !== null && base === headSha;
        if (!atBase && !git(dir, 'merge-base', '--is-ancestor', base, 'HEAD').ok) continue;
        const diff = git(dir, 'diff', '--name-status', '--no-renames', '-z', base, hash!);
        if (!diff.ok) continue;
        const fields = diff.out.split('\0').filter(Boolean), changes: [string, string][] = [];
        for (let i = 0; i + 1 < fields.length; i += 2) changes.push([fields[i]!, fields[i + 1]!]);
        if (!changes.length || !changes.every(([, path]) => path.startsWith('fleet/'))) continue;
        const paths = changes.map(([, path]) => path);
        const unmergedPaths = paths.filter(path => unmerged.has(path));
        if (unmergedPaths.length) {
            if (git(dir, 'checkout', 'HEAD', '--', ...unmergedPaths).ok) {
                for (const path of unmergedPaths) unmerged.delete(path);
            } else {
                for (const path of unmergedPaths) if (git(dir, 'checkout', 'HEAD', '--', path).ok) unmerged.delete(path);
            }
        }
        const committedChanged = atBase
            ? new Set<string>()
            : (() => {
                const committedDiff = git(dir, 'diff', '--name-only', '-z', base, 'HEAD', '--', ...paths);
                return committedDiff.ok ? new Set(committedDiff.out.split('\0').filter(Boolean)) : null;
            })();
        const worktreeDiff = git(dir, 'diff', '--name-only', '-z', 'HEAD', '--', ...paths);
        const worktreeChanged = worktreeDiff.ok ? new Set(worktreeDiff.out.split('\0').filter(Boolean)) : null;
        let kept = false;
        const eligible: [string, string][] = [];
        const toCheckout: string[] = [];
        for (const [status, path] of changes) {
            if (unmerged.has(path)) { kept = true; continue; }
            const hasCommittedDiff = committedChanged ? committedChanged.has(path) : !git(dir, 'diff', '--quiet', base, 'HEAD', '--', path).ok;
            if (hasCommittedDiff) continue;
            const hasWorktreeDiff = worktreeChanged ? worktreeChanged.has(path) : !git(dir, 'diff', '--quiet', 'HEAD', '--', path).ok;
            if (hasWorktreeDiff || (status === 'A' && existsSync(join(dir, path)))) continue;
            eligible.push([status, path]);
            if (status !== 'D') toCheckout.push(path);
        }
        const failedCheckout = new Set<string>();
        if (toCheckout.length && !git(dir, 'checkout', hash!, '--', ...toCheckout).ok) {
            for (const path of toCheckout) {
                if (!git(dir, 'checkout', hash!, '--', path).ok) { failedCheckout.add(path); kept = true; }
            }
        }
        for (const [status, path] of eligible) {
            if (failedCheckout.has(path)) continue;
            if (status === 'D') rmSync(join(dir, path), { force: true });
            restored.push(path);
        }
        if (kept) continue;
        // The stash list is shared with the code checkout, and each drop renumbers the entries after it: reuse the
        // initial ref before the first drop, and re-read only after an earlier drop shifts indices.
        const ref = dropped === 0 ? initialRef : stashList().find(([, h]) => h === hash)?.[0];
        if (ref && /^stash@\{\d+\}$/.test(ref) && git(dir, 'stash', 'drop', '-q', ref).ok) dropped++;
    }
    return restored;
}

// The fetch fills FETCH_HEAD alone (an empty --refmap): refs/remotes/origin/fleet-data is shared with the code checkout,
// and runSync updates it with FETCH_FLEET_DATA. Returns the paths put back from autostash entries.
export function pullFleetData(dir: string): string[] {
    const fetched = git(dir, ...LEAN_FETCH, '--refmap=', 'origin', FLEET_DATA_BRANCH);
    if (!fetched.ok) throw Error(`pull: fetch: ${fetched.out}`);
    const gitDir = gitDirOf(dir);
    const alreadyUpToDate = gitDir !== null
        && !['rebase-merge', 'rebase-apply'].some(m => existsSync(join(gitDir, m)))
        && (() => {
            const headSha = readHeadSha(gitDir);
            const fetchSha = headSha ? readFetchHeadSha(gitDir) : null;
            return headSha !== null && fetchSha !== null && headSha === fetchSha;
        })();
    const rebase = alreadyUpToDate ? { ok: true, out: '' } : git(dir, 'rebase', '--autostash', 'FETCH_HEAD');
    // A rebase that stops (a conflict, or git killed mid-rebase) is aborted: HEAD goes back to the local commits and
    // the autostash back to the worktree, or to a stash entry that restoreAutostashes reads. A stopped rebase left in
    // place would make runSync refuse every later sync.
    const aborted = !rebase.ok && rebaseStopped(dir) ? git(dir, 'rebase', '--abort') : null;
    const restored = rebaseStopped(dir) ? [] : restoreAutostashes(dir);
    if (!rebase.ok) throw Error(`pull: ${rebase.out}${aborted && !aborted.ok ? `; rebase --abort: ${aborted.out}` : ''}`);
    const unmerged = unmergedFiles(dir);
    if (!unmerged.ok) throw Error(`pull: cannot check for conflicts: ${unmerged.out}`);
    if (unmerged.out) throw Error(`pull: local changes conflict with the fetched fleet data in ${unmerged.out}; git keeps them in the stash`);
    return restored;
}

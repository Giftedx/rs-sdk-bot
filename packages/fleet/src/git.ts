// Git for the synchronous fleet code: the live update, the fleet-data worktree and the fleet sync. One time limit, no
// prompt, no window, and a reason for each failure.
// A synchronous call cannot raise the priority of the processes that its git starts. The fleet agent does that for the
// whole tree of each subprocess that runs this code (fleet-agent.ts runAgentSubprocess).
import { spawnSyncTimed } from '../../core/src/proc';

export const GIT_TIMEOUT_MS = 30_000;

export type Git = (...args: string[]) => { ok: boolean; out: string };

export const nonInteractiveGitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' });

// `out` is stdout when git succeeds. When git fails, `out` is the reason and is never empty: test `ok` before you read it.
export const gitIn = (
    root: string,
    timeoutMs = GIT_TIMEOUT_MS,
    spawnSync: typeof spawnSyncTimed = spawnSyncTimed,
): Git => (...args) => {
    // Git's own maintenance runs inside the command that starts it on Windows. A time limit that stops it leaves
    // objects/maintenance.lock, and git then packs nothing until a person deletes that file.
    const p = spawnSync(['git', '-c', 'core.quotepath=off', '-c', 'maintenance.auto=false', ...args], {
        cwd: root,
        env: nonInteractiveGitEnv(),
        windowsHide: true,
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: timeoutMs,
    });
    if (p.exitCode === 0) return { ok: true, out: p.stdout.toString().trimEnd() };
    const text = `${p.stdout.toString()}${p.stderr.toString()}`.trim();
    const why = p.exitCode !== null ? (text ? '' : `git ended with exit code ${p.exitCode} and no message`)
        : p.exitedDueToTimeout === false ? `git was stopped by ${p.signalCode ?? 'a signal'}` : `git timed out after ${timeoutMs}ms`;
    return { ok: false, out: [why, text].filter(Boolean).join(': ') };
};

// A fetch of one branch without the work that this repository does not need: a fetch in the SDK submodule (vendor.ts
// fetches a new pin itself) and git's own maintenance run.
export const LEAN_FETCH = ['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance'] as const;

export const ORIGIN_MASTER = 'refs/remotes/origin/master';
// Git compares fetched commits with each branch name that a repository holds, and this one holds more than 4,000. When
// ORIGIN_MASTER is there, git compares with that one name. The new commits of master extend it, so the check is complete.
export const fetchMaster = (hasOriginMaster: boolean): string[] => hasOriginMaster
    ? ['-c', 'fetch.hideRefs=refs/', '-c', `fetch.hideRefs=!${ORIGIN_MASTER}`, ...LEAN_FETCH, `--negotiation-tip=${ORIGIN_MASTER}`, 'origin', 'master']
    : [...LEAN_FETCH, 'origin', 'master'];

// The commit of master on GitHub: ask for it, then read it from the answer.
export const LS_MASTER = ['ls-remote', 'origin', 'refs/heads/master'] as const;
export const masterCommit = (answer: string): string | null => /^([0-9a-f]{40}|[0-9a-f]{64})\trefs\/heads\/master$/m.exec(answer)?.[1] ?? null;

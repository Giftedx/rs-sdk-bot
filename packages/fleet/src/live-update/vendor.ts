import { runtimeTrees } from '../../../core/src/worker-release';
import { sdkEdits } from '../../../core/src/worktree-setup';
import type { Git } from '../git';

export const SDK = 'vendor/rs-sdk';

// The SDK commit that `rev` pins (the vendor/rs-sdk gitlink), or null.
export function gitlinkAt(git: Git, rev: string): string | null {
    const ls = git('ls-tree', rev, '--', SDK);
    const m = ls.ok ? /^160000 commit ([a-f0-9]{40})\t/.exec(ls.out) : null;
    return m ? m[1]! : null;
}

export type SdkMove = { ok: true; to: string; release: string[] } | { ok: false; reason: string };

// The move (moveSdk) that brings vendor/rs-sdk to the pinned commit `to`, which is fetched when it is not here. Null: the
// SDK is that commit with no edit. `release` is the files of a worker release tree that the move changes on the disk, as
// paths in this repository: a live run loads each of them, so it must end first.
export function planSdkMove(sdkGit: Git, to: string | null, trees: readonly string[] = runtimeTrees): SdkMove | null {
    if (!to) return { ok: false, reason: `the target pins no ${SDK} commit` };
    const held = () => sdkGit('cat-file', '-e', `${to}^{commit}`).ok;
    if (!held() && !(sdkGit('fetch', '--quiet', '--no-tags', 'origin', to).ok && held())) return { ok: false, reason: `cannot fetch ${SDK} commit ${to.slice(0, 9)}` };
    const edits = sdkEdits(sdkGit, to);
    if (edits) return { ok: false, reason: edits };
    if (sdkGit('rev-parse', 'HEAD').out === to) return null;
    const diff = sdkGit('diff', '--name-only', '-z', to);
    if (!diff.ok) return { ok: false, reason: `git cannot compare ${SDK} with commit ${to.slice(0, 9)}: ${diff.out.slice(0, 160)}` };
    return { ok: true, to, release: diff.out.split('\0').filter(Boolean).map(f => `${SDK}/${f}`).filter(p => trees.some(t => p.startsWith(t + '/'))) };
}

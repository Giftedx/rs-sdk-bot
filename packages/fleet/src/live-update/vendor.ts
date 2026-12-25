import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSyncTimed } from '../../../core/src/proc';
import { runtimeTrees } from '../../../core/src/worker-release';
import { patchNewFiles, patchState, type PatchState } from '../../../core/src/worktree-setup';
import { GIT_TIMEOUT_MS, gitIn } from '../git';

export const SDK = 'vendor/rs-sdk', SDK_PATCH = 'patches/rs-sdk-working.patch';

// The part of a patch for each file that it changes, by the file's path in the SDK.
export function patchSections(text: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of text.replace(/\r\n/g, '\n').trimEnd().split(/^(?=diff --git )/m)) {
        const m = /^diff --git a\/(\S+) b\//.exec(part);
        if (m) out.set(m[1]!, part.trimEnd());
    }
    return out;
}

// The SDK files whose part differs between two versions of the patch: changed, added to the patch or left out of it.
export function patchChangedFiles(before: string, after: string): string[] {
    const a = patchSections(before), b = patchSections(after);
    return [...new Set([...a.keys(), ...b.keys()])].filter(file => a.get(file) !== b.get(file)).sort();
}

// Those of them that are in a worker release tree, as paths in this repository.
export function vendorReleaseFiles(before: string, after: string, trees: readonly string[] = runtimeTrees): string[] {
    return patchChangedFiles(before, after).map(file => `${SDK}/${file}`).filter(path => trees.some(tree => path.startsWith(tree + '/')));
}

// What vendor/rs-sdk holds against the patch file of this checkout: `applied`, `clean` (no patch) or `other` (edits
// that are not this patch). Null on a checkout without the SDK or without the patch file.
export function vendorState(root: string): PatchState | null {
    const vendor = join(root, SDK), patch = join(root, SDK_PATCH);
    if (!existsSync(join(vendor, 'package.json')) || !existsSync(patch)) return null;
    const git = gitIn(vendor);
    return patchState(git('apply', '--check', '-R', patch).ok, git('apply', '--check', patch).ok);
}

// The exact form of vendorState, for a restore: `applied` or `clean` only when the tracked files of vendor/rs-sdk, and
// the files that the patch creates, are the pinned commit with this patch or with no patch, and nothing else.
// Each index starts as a copy of the real one, so git reads only the files whose time or size changed. From an empty
// index it reads every file of the SDK, and on a busy PC that takes longer than the time limit of one git call.
export function vendorExact(root: string): PatchState | null {
    const vendor = join(root, SDK), patch = join(root, SDK_PATCH);
    if (!existsSync(join(vendor, 'package.json'))) return null;
    const text = existsSync(patch) ? readFileSync(patch, 'utf8') : '', dir = mkdtempSync(join(tmpdir(), 'live-update-index-'));
    try {
        const real = gitIn(vendor)('rev-parse', '--git-path', 'index');
        const tree = (index: string, steps: string[][]): string | null => {
            if (real.ok && existsSync(resolve(vendor, real.out))) copyFileSync(resolve(vendor, real.out), join(dir, index));
            const run = gitIn(vendor, GIT_TIMEOUT_MS, (cmd, o) => spawnSyncTimed(cmd, { ...o, windowsHide: true, env: { ...o.env, GIT_INDEX_FILE: join(dir, index) } }));
            for (const step of [['read-tree', '--reset', 'HEAD'], ...steps]) if (!run(...step).ok) return null;
            const written = run('write-tree');
            return written.ok ? written.out : null;
        };
        const created = patchNewFiles(text).filter(file => existsSync(join(vendor, file)));
        const actual = tree('actual', [['add', '-u'], ...(created.length ? [['add', '-f', '--', ...created]] : [])]);
        if (!actual) return 'other';
        if (text && actual === tree('patched', [['apply', '--cached', patch]])) return 'applied';
        return actual === tree('pinned', []) ? 'clean' : 'other';
    } finally { rmSync(dir, { recursive: true, force: true }); }
}

// The files that `newPatch` creates and `oldPatch` does not, and that are in vendor/rs-sdk now. Each one is a local
// file that the SDK does not track.
export function patchCollisions(root: string, oldPatch: string, newPatch: string): string[] {
    const had = new Set(patchNewFiles(oldPatch));
    return patchNewFiles(newPatch).filter(file => !had.has(file) && existsSync(join(root, SDK, file)));
}

// Puts the patch file of this checkout on vendor/rs-sdk: takes `oldPatch` off and applies the patch.
export function resetVendor(root: string, oldPatch: string): { ok: boolean; detail: string } {
    const vendor = join(root, SDK), patch = join(root, SDK_PATCH), git = gitIn(vendor);
    const created = new Set(patchNewFiles(oldPatch)), changed = [...patchSections(oldPatch).keys()].filter(file => !created.has(file));
    const restore = changed.length ? git('restore', '--source=HEAD', '--worktree', '--', ...changed) : { ok: true, out: '' };
    if (!restore.ok) return { ok: false, detail: `restore of ${SDK}: ${restore.out.slice(0, 160)}` };
    const newPatch = existsSync(patch) ? readFileSync(patch, 'utf8') : '';
    for (const file of created) rmSync(join(vendor, file), { force: true });
    if (!newPatch) return { ok: true, detail: '' };
    const apply = git('apply', patch);
    return apply.ok ? { ok: true, detail: '' } : { ok: false, detail: `apply of ${SDK_PATCH}: ${apply.out.slice(0, 160)}` };
}

// The SDK commit that `rev` pins (the vendor/rs-sdk gitlink), or null.
export function gitlinkAt(git: (...args: string[]) => { ok: boolean; out: string }, rev: string): string | null {
    const ls = git('ls-tree', rev, '--', SDK);
    const m = ls.ok ? /^160000 commit ([a-f0-9]{40})\t/.exec(ls.out) : null;
    return m ? m[1]! : null;
}

export type GitlinkMove = { ok: true; to: string; release: string[] } | { ok: false; reason: string };

// A pin change in the incoming commits: vendor/rs-sdk must hold the old pin with the SDK patch or with no patch, and
// the new commit must be in the SDK repository (fetched if not). `release` is the SDK files that differ between the two
// commits in a worker release tree, as paths in this repository: a live run that loads one of them must end first.
export function planGitlinkMove(
    sdkGit: (...args: string[]) => { ok: boolean; out: string },
    from: string | null,
    to: string | null,
    state: PatchState | null,
    trees: readonly string[] = runtimeTrees,
): GitlinkMove {
    if (!to) return { ok: false, reason: `the target pins no ${SDK} commit` };
    const head = sdkGit('rev-parse', 'HEAD');
    if (!head.ok || head.out !== from) return { ok: false, reason: `${SDK} is not at the pinned commit ${from?.slice(0, 9) ?? 'none'}` };
    if (state !== 'applied' && state !== 'clean') return { ok: false, reason: `${SDK} has edits that are not the SDK patch` };
    if (!sdkGit('cat-file', '-e', `${to}^{commit}`).ok) {
        const fetch = sdkGit('fetch', '--quiet', '--no-tags', 'origin', to);
        if (!fetch.ok || !sdkGit('cat-file', '-e', `${to}^{commit}`).ok) return { ok: false, reason: `cannot fetch ${SDK} commit ${to.slice(0, 9)}` };
    }
    const diff = sdkGit('diff', '--name-only', from, to);
    if (!diff.ok) return { ok: false, reason: `cannot diff ${SDK} ${from.slice(0, 9)}..${to.slice(0, 9)}` };
    const release = diff.out.split('\n').filter(Boolean).map(f => `${SDK}/${f}`).filter(p => trees.some(t => p.startsWith(t + '/')));
    return { ok: true, to, release };
}

// Moves vendor/rs-sdk to `to`: takes `oldPatch` off, checks out the commit, and applies the patch file of this checkout.
// When git refuses the commit, the files of the old patch come back: no worker can log in on an SDK without the patch.
export function moveVendor(root: string, oldPatch: string, to: string): { ok: boolean; detail: string } {
    const git = gitIn(join(root, SDK));
    const kept = [...patchSections(oldPatch).keys()].map(file => join(root, SDK, file)).filter(file => existsSync(file)).map(file => [file, readFileSync(file)] as const);
    const created = new Set(patchNewFiles(oldPatch)), changed = [...patchSections(oldPatch).keys()].filter(file => !created.has(file));
    const restore = changed.length ? git('restore', '--source=HEAD', '--worktree', '--', ...changed) : { ok: true, out: '' };
    if (!restore.ok) return { ok: false, detail: `restore of ${SDK}: ${restore.out.slice(0, 160)}` };
    for (const file of created) rmSync(join(root, SDK, file), { force: true });
    const checkout = git('checkout', '--quiet', to);
    if (!checkout.ok) {
        for (const [file, bytes] of kept) writeFileSync(file, bytes);
        return { ok: false, detail: `${SDK} keeps its commit and its patch, because git refuses ${to.slice(0, 9)}: ${checkout.out.slice(0, 160)}` };
    }
    const reset = resetVendor(root, '');
    return reset.ok ? { ok: true, detail: `moved to ${to.slice(0, 9)}` } : reset;
}

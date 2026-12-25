// Developer tool: checks that vendor/rs-sdk is the commit of rs-sdk.pin with no local edit, and that the gitlink of this
// repository names the same commit.
// Usage: bun tools/check-pin.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface PinCheckResult {
    ok: boolean;
    expected: string;
    actual: string;
    /** The files of the SDK commit that are different on the disk, or the reason why git cannot compare them. */
    edits: string[];
    gitlink?: string;
}

/** Reads the superproject gitlink commit SHA for `submodulePath` from `git ls-tree HEAD`. */
export function readGitlinkSha(repoRoot: string, submodulePath = 'vendor/rs-sdk'): string {
    const out = Bun.spawnSync(['git', '-C', repoRoot, 'ls-tree', 'HEAD', submodulePath], {
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    if (out.exitCode !== 0) return '';
    return /\b([0-9a-f]{40})\b/.exec(out.stdout.toString())?.[1] ?? '';
}

export function checkPin(vendorDir: string, pinFile: string, repoRoot?: string): PinCheckResult {
    const git = (...args: string[]) => Bun.spawnSync(['git', '-C', vendorDir, ...args], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const expected = readFileSync(pinFile, 'utf8').trim();
    const actual = git('rev-parse', 'HEAD').stdout.toString().trim();
    const diff = git('diff', '--name-only', '-z', 'HEAD');
    const edits = diff.exitCode === 0 ? diff.stdout.toString().split('\0').filter(Boolean) : [diff.stderr.toString().trim() || 'git diff failed'];
    const ok = actual === expected && !edits.length;
    if (!repoRoot) return { ok, expected, actual, edits };
    const gitlink = readGitlinkSha(repoRoot);
    return { ok: ok && gitlink === expected, expected, actual, edits, gitlink };
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-pin.ts');
        process.exit(0);
    }
    const root = join(import.meta.dir, '..');
    const r = checkPin(join(root, 'vendor', 'rs-sdk'), join(root, 'rs-sdk.pin'), root);
    if (r.ok) {
        console.log(`ok rs-sdk ${r.actual.slice(0, 8)} (the gitlink matches, no local edit)`);
    } else {
        if (r.actual !== r.expected) console.error(`rs-sdk pin mismatch: expected ${r.expected}, vendor HEAD ${r.actual || '(no repo)'}`);
        if (r.gitlink !== r.expected) console.error(`rs-sdk gitlink mismatch: expected ${r.expected}, git ls-tree HEAD vendor/rs-sdk ${r.gitlink || '(none)'}`);
        if (r.edits.length) console.error(`rs-sdk local edits: ${r.edits.slice(0, 5).join(', ')}${r.edits.length > 5 ? ` and ${r.edits.length - 5} more` : ''}`);
        if (r.gitlink === r.expected) console.error('Run bun tools/worktree-setup.ts. It moves vendor/rs-sdk to the pinned commit, or names the edits that stop it.');
        process.exit(1);
    }
}

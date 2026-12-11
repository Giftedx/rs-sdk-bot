// Developer tool: checks that the vendor/rs-sdk submodule HEAD and superproject gitlink match rs-sdk.pin,
// and verifies that patches/rs-sdk-working.patch carries the session observer hunks (OBSERVER_HUNKS) unchanged.
// Usage: bun tools/check-pin.ts
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface PinCheckResult {
    ok: boolean;
    expected: string;
    actual: string;
    gitlink?: string;
    observerParity?: { ok: boolean; reason?: string };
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

function parsePatchHunks(patchText: string): { file: string; lines: string[] }[] {
    const hunks: { file: string; lines: string[] }[] = [];
    let currentFile = '';
    let currentHunk: string[] | null = null;
    const flush = () => {
        if (currentFile && currentHunk && currentHunk.length > 0) {
            hunks.push({ file: currentFile, lines: currentHunk });
        }
        currentHunk = null;
    };
    for (const raw of patchText.split(/\r?\n/)) {
        if (raw.startsWith('diff --git ')) {
            flush();
            continue;
        }
        if (raw.startsWith('--- ')) continue;
        if (raw.startsWith('+++ ')) {
            flush();
            currentFile = raw.slice(4).trim().replace(/^b\//, '');
            continue;
        }
        if (raw.startsWith('@@ ')) {
            flush();
            currentHunk = [];
            continue;
        }
        if (currentHunk !== null) {
            if (raw === '' && currentHunk.length === 0) continue;
            if (/^[ +\-\\]/.test(raw) || raw === '') currentHunk.push(raw);
        }
    }
    flush();
    return hunks;
}

function filePatchLines(workingPatchText: string, targetFile: string): string[] {
    const lines = workingPatchText.split(/\r?\n/);
    const out: string[] = [];
    let active = false;
    for (const raw of lines) {
        if (raw.startsWith('diff --git ')) {
            active = raw.endsWith(` b/${targetFile}`);
            continue;
        }
        if (raw.startsWith('+++ ')) {
            active = raw.slice(4).trim().replace(/^b\//, '') === targetFile;
            continue;
        }
        if (active) out.push(raw);
    }
    return out;
}

// The session observer hunks against the pinned server/webclient/src/lite/session.ts (patches/rs-sdk.md item 5):
// packages/core/src/inprocess.ts installs its packet observer through `onClient` before the first packet pump.
export const OBSERVER_HUNKS = [
    "--- a/server/webclient/src/lite/session.ts",
    "+++ b/server/webclient/src/lite/session.ts",
    "@@ -51,6 +51,8 @@",
    "      */",
    "     profanityFilter?: boolean;",
    "     quiet?: boolean;",
    "+    /** Install connection observers before the first incoming packet is handled. */",
    "+    onClient?(client: LiteClient): void;",
    "     /**",
    "      * Called exactly once when the packet loop ends, whatever the cause. Fires",
    "      * before `stopped` resolves, so a supervisor can re-login straight away.",
    "@@ -160,6 +162,7 @@",
    "         password: opts.password,",
    "         maxMessageLength: opts.maxMessageLength",
    "     });",
    "+    try { opts.onClient?.(client); } catch (error) { connection.close(); throw error; }",
    " ",
    "     let running = true;",
    "     let cycles = 0;",
].join('\n') + '\n';

/** Verifies every observer hunk matches the corresponding file section in rs-sdk-working.patch. */
export function checkObserverPatchParity(workingPatchFile: string, observerHunks: string = OBSERVER_HUNKS): { ok: boolean; reason?: string } {
    if (!existsSync(workingPatchFile)) return { ok: false, reason: `missing ${workingPatchFile}` };
    const hunks = parsePatchHunks(observerHunks);
    if (hunks.length === 0) return { ok: false, reason: 'observer patch has no hunks' };
    const workingText = readFileSync(workingPatchFile, 'utf8');
    for (const hunk of hunks) {
        const targetLines = filePatchLines(workingText, hunk.file);
        if (targetLines.length === 0) return { ok: false, reason: `${hunk.file} missing from working patch` };
        // Trim trailing empty split artifact if any
        const needle = [...hunk.lines];
        while (needle.length > 0 && needle.at(-1) === '') needle.pop();
        let matched = false;
        for (let i = 0; i <= targetLines.length - needle.length; i++) {
            if (needle.every((line, j) => targetLines[i + j] === line)) {
                matched = true;
                break;
            }
        }
        if (!matched) {
            return { ok: false, reason: `observer hunk in ${hunk.file} diverges from rs-sdk-working.patch` };
        }
    }
    return { ok: true };
}

export function checkPin(vendorDir: string, pinFile: string, repoRoot?: string): PinCheckResult {
    const expected = readFileSync(pinFile, 'utf8').trim();
    const out = Bun.spawnSync(['git', '-C', vendorDir, 'rev-parse', 'HEAD'], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const actual = out.stdout.toString().trim();
    if (!repoRoot) {
        return { ok: actual === expected, expected, actual };
    }
    const gitlink = readGitlinkSha(repoRoot);
    const observerParity = checkObserverPatchParity(join(repoRoot, 'patches', 'rs-sdk-working.patch'));
    const ok = actual === expected && gitlink === expected && observerParity.ok;
    return { ok, expected, actual, gitlink, observerParity };
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-pin.ts');
        process.exit(0);
    }
    const root = join(import.meta.dir, '..');
    const r = checkPin(join(root, 'vendor', 'rs-sdk'), join(root, 'rs-sdk.pin'), root);
    if (r.ok) {
        console.log(`ok rs-sdk ${r.actual.slice(0, 8)} (gitlink + observer hunks match)`);
    } else {
        if (r.actual !== r.expected) console.error(`rs-sdk pin mismatch: expected ${r.expected}, vendor HEAD ${r.actual || '(no repo)'}`);
        if (r.gitlink !== r.expected) console.error(`rs-sdk gitlink mismatch: expected ${r.expected}, git ls-tree HEAD vendor/rs-sdk ${r.gitlink || '(none)'}`);
        if (r.observerParity && !r.observerParity.ok) console.error(`rs-sdk observer hunks parity failed: ${r.observerParity.reason}`);
        process.exit(1);
    }
}

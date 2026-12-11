import { test, expect } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkObserverPatchParity, checkPin, OBSERVER_HUNKS, readGitlinkSha } from './check-pin';

function tempRepo(): { dir: string; sha: string } {
    const dir = mkdtempSync(join(tmpdir(), 'pin-'));
    const run = (...args: string[]) => Bun.spawnSync(['git', '-C', dir, ...args], { stdout: 'pipe' });
    run('init', '-q');
    run('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
    const sha = run('rev-parse', 'HEAD').stdout.toString().trim();
    return { dir, sha };
}

test('checkPin reports mismatch', () => {
    const { dir, sha } = tempRepo();
    try {
        const pin = join(dir, 'pin.txt');
        writeFileSync(pin, 'b565f2d920bf6f5ec427bc6f66dc6fd64a2e15c1\n');
        const r = checkPin(dir, pin);
        expect(r.ok).toBe(false);
        expect(r.expected).toBe('b565f2d920bf6f5ec427bc6f66dc6fd64a2e15c1');
        expect(r.actual).toBe(sha);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkPin reports match', () => {
    const { dir, sha } = tempRepo();
    try {
        const pin = join(dir, 'pin.txt');
        writeFileSync(pin, `${sha}\n`);
        expect(checkPin(dir, pin).ok).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkPin verifies gitlink and observer patch parity on the repo', () => {
    const root = resolve(import.meta.dir, '..');
    const result = checkPin(join(root, 'vendor', 'rs-sdk'), join(root, 'rs-sdk.pin'), root);
    expect(result.ok).toBe(true);
    expect(result.gitlink).toBe(result.expected);
    expect(readGitlinkSha(root)).toBe(result.expected);
    expect(result.observerParity).toEqual({ ok: true });
});

test('checkObserverPatchParity rejects missing or diverged hunks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'obs-patch-'));
    try {
        const work = join(dir, 'work.patch');
        mkdirSync(dir, { recursive: true });
        const obs = '--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,3 @@\n line1\n+added\n line2\n';
        writeFileSync(work, 'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,3 @@\n line1\n+added\n line2\n');
        expect(checkObserverPatchParity(work, obs)).toEqual({ ok: true });
        writeFileSync(work, 'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,2 +1,3 @@\n line1\n+changed\n line2\n');
        expect(checkObserverPatchParity(work, obs).ok).toBe(false);
        expect(checkObserverPatchParity(join(dir, 'missing.patch'), obs).ok).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the embedded observer hunks add onClient to the lite session', () => {
    expect(OBSERVER_HUNKS).toContain('+++ b/server/webclient/src/lite/session.ts');
    expect(OBSERVER_HUNKS).toContain('+    onClient?(client: LiteClient): void;');
    expect(OBSERVER_HUNKS).toContain('+    try { opts.onClient?.(client); } catch (error) { connection.close(); throw error; }');
});

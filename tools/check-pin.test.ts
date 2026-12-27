import { test, expect } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkPin, readGitlinkSha } from './check-pin';

test('checkPin names another commit and each local edit', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pin-'));
    const run = (...args: string[]) => Bun.spawnSync(['git', '-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { stdout: 'pipe', windowsHide: true }).stdout.toString().trim();
    try {
        const pin = join(dir, 'pin.txt'), sdk = join(dir, 'sdk.ts'), other = 'b565f2d920bf6f5ec427bc6f66dc6fd64a2e15c1';
        run('init', '-q');
        writeFileSync(sdk, 'one\n');
        run('add', 'sdk.ts');
        run('commit', '-q', '-m', 'x');
        const sha = run('rev-parse', 'HEAD');
        // The pin file is not in the commit: a file that git does not track is no edit.
        writeFileSync(pin, `${sha}\n`);
        expect(checkPin(dir, pin)).toEqual({ ok: true, expected: sha, actual: sha, edits: [] });
        writeFileSync(sdk, 'two\n');
        expect(checkPin(dir, pin)).toEqual({ ok: false, expected: sha, actual: sha, edits: ['sdk.ts'] });
        // A staged edit is an edit too.
        run('add', 'sdk.ts');
        expect(checkPin(dir, pin).edits).toEqual(['sdk.ts']);
        run('reset', '-q', '--hard');
        writeFileSync(pin, `${other}\n`);
        expect(checkPin(dir, pin)).toEqual({ ok: false, expected: other, actual: sha, edits: [] });
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

test('this repository has the pinned SDK with no local edit, and its gitlink names the same commit', () => {
    const root = resolve(import.meta.dir, '..');
    const result = checkPin(join(root, 'vendor', 'rs-sdk'), join(root, 'rs-sdk.pin'), root);
    expect(result).toEqual({ ok: true, expected: result.expected, actual: result.expected, edits: [], gitlink: result.expected });
    expect(readGitlinkSha(root)).toBe(result.expected);
}, 20_000);

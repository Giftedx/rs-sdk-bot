import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitIn } from '../src/git';
import { moveVendor, planGitlinkMove, SDK, SDK_PATCH, vendorExact } from '../src/live-update/vendor';

const roots: string[] = [];
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

// A checkout with vendor/rs-sdk at commit A (x.ts = 1, p.ts = a), a commit B (x.ts = 2), and the SDK patch (p.ts = b).
function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'live-update-gitlink-'));
    roots.push(root);
    const sdk = join(root, SDK);
    mkdirSync(sdk, { recursive: true });
    const git = gitIn(sdk);
    const run = (...a: string[]) => { const r = git(...a); if (!r.ok) throw Error(a.join(' ') + ': ' + r.out); return r.out; };
    run('init', '-q');
    run('config', 'user.email', 't@t');
    run('config', 'user.name', 't');
    run('config', 'core.autocrlf', 'false');
    writeFileSync(join(sdk, 'x.ts'), '1\n');
    writeFileSync(join(sdk, 'p.ts'), 'a\n');
    writeFileSync(join(sdk, 'package.json'), '{}\n');
    run('add', '.');
    run('commit', '-q', '-m', 'A');
    const a = run('rev-parse', 'HEAD');
    writeFileSync(join(sdk, 'x.ts'), '2\n');
    run('commit', '-q', '-am', 'B');
    const b = run('rev-parse', 'HEAD');
    run('checkout', '-q', a);
    writeFileSync(join(sdk, 'p.ts'), 'b\n');
    const patch = run('diff', '--', 'p.ts') + '\n';
    mkdirSync(join(root, 'patches'), { recursive: true });
    writeFileSync(join(root, SDK_PATCH), patch);
    return { root, sdk, git, a, b, patch };
}

describe('a pin change moves vendor/rs-sdk and keeps the SDK patch', () => {
    test('the move is planned only from the old pin with the patch or with none', () => {
        const { git, a, b } = fixture();
        expect(planGitlinkMove(git, a, b, 'applied', [SDK])).toEqual({ ok: true, to: b, release: [`${SDK}/x.ts`] });
        expect(planGitlinkMove(git, a, b, 'clean', [])).toEqual({ ok: true, to: b, release: [] });
        expect(planGitlinkMove(git, a, b, 'other').ok).toBe(false);
        expect(planGitlinkMove(git, b, a, 'applied').ok).toBe(false);
        expect(planGitlinkMove(git, a, null, 'applied').ok).toBe(false);
        expect(planGitlinkMove(git, a, 'f'.repeat(40), 'applied').ok).toBe(false);
    });

    test('the move checks out the new commit and puts the patch back on it', () => {
        const { root, sdk, git, b, patch } = fixture();
        expect(moveVendor(root, patch, b)).toEqual({ ok: true, detail: `moved to ${b.slice(0, 9)}` });
        expect(git('rev-parse', 'HEAD').out).toBe(b);
        expect(readFileSync(join(sdk, 'x.ts'), 'utf8')).toBe('2\n');
        expect(readFileSync(join(sdk, 'p.ts'), 'utf8')).toBe('b\n');
    });

    test('a commit that git refuses leaves the old commit with its patch', () => {
        const { root, sdk, git, a, b, patch } = fixture();
        writeFileSync(join(sdk, 'x.ts'), 'local\n');
        const moved = moveVendor(root, patch, b);
        expect(moved.ok).toBe(false);
        expect(moved.detail).toStartWith(`${SDK} keeps its commit and its patch, because git refuses ${b.slice(0, 9)}: `);
        expect(git('rev-parse', 'HEAD').out).toBe(a);
        expect(readFileSync(join(sdk, 'p.ts'), 'utf8')).toBe('b\n');
        expect(readFileSync(join(sdk, 'x.ts'), 'utf8')).toBe('local\n');
    });

    test('the exact state names the patch, no patch and any other edit, and leaves the index of the SDK alone', () => {
        const { root, sdk, git } = fixture();
        const index = readFileSync(join(sdk, '.git', 'index'));
        expect(vendorExact(root)).toBe('applied');
        writeFileSync(join(sdk, 'p.ts'), 'a\n');
        expect(vendorExact(root)).toBe('clean');
        writeFileSync(join(sdk, 'x.ts'), 'local\n');
        expect(vendorExact(root)).toBe('other');
        expect(readFileSync(join(sdk, '.git', 'index')).equals(index)).toBe(true);
        expect(git('diff', '--name-only').out).toBe('x.ts');
    });
});

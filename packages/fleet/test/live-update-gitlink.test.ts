import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitIn } from '../src/git';
import { gitlinkAt, planSdkMove, SDK } from '../src/live-update/vendor';

// An SDK at commit A. Commit B changes sdk/x.ts, sdk/p.ts and engine.ts. Commit C is only in the repository `origin`.
let base = '', sdk = '', a = '', b = '', c = '';
const run = (cwd: string, ...args: string[]) => { const r = gitIn(cwd)('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args); if (!r.ok) throw Error(`${args.join(' ')}: ${r.out}`); return r.out; };
const write = (dir: string, files: Record<string, string>) => { for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text); };
beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'live-update-gitlink-'));
    const origin = join(base, 'origin');
    sdk = join(base, 'sdk');
    mkdirSync(join(origin, 'sdk'), { recursive: true });
    run(origin, 'init', '-q');
    run(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    write(origin, { 'sdk/x.ts': '1\n', 'sdk/p.ts': '1\n', 'engine.ts': '1\n' });
    run(origin, 'add', '.');
    run(origin, 'commit', '-q', '-m', 'A');
    a = run(origin, 'rev-parse', 'HEAD');
    write(origin, { 'sdk/x.ts': '2\n', 'sdk/p.ts': '2\n', 'engine.ts': '2\n' });
    run(origin, 'commit', '-q', '-am', 'B');
    b = run(origin, 'rev-parse', 'HEAD');
    run(base, 'clone', '-q', '-c', 'core.autocrlf=false', origin, sdk);
    write(origin, { 'engine.ts': '3\n' });
    run(origin, 'commit', '-q', '-am', 'C');
    c = run(origin, 'rev-parse', 'HEAD');
    run(sdk, 'checkout', '-q', '--detach', a);
}, 30_000);
afterAll(() => rmSync(base, { recursive: true, force: true }));
const plan = (to: string | null) => planSdkMove(gitIn(sdk), to, [`${SDK}/sdk`]);

describe('the plan of a move of vendor/rs-sdk to its pin', () => {
    test('it names the worker release files whose text on the disk changes', () => {
        expect(plan(b)).toEqual({ ok: true, to: b, release: [`${SDK}/sdk/p.ts`, `${SDK}/sdk/x.ts`] });
        // This file already has the text of the new commit.
        write(sdk, { 'sdk/p.ts': '2\n' });
        expect(plan(b)).toEqual({ ok: true, to: b, release: [`${SDK}/sdk/x.ts`] });
        write(sdk, { 'sdk/p.ts': '1\n' });
        expect(plan(a)).toBeNull();
    }, 20_000);

    test('it fetches a commit that is not here, and gives the reason when a move is not possible', () => {
        expect(plan(c)).toEqual({ ok: true, to: c, release: [`${SDK}/sdk/p.ts`, `${SDK}/sdk/x.ts`] });
        expect(plan(null)).toEqual({ ok: false, reason: `the target pins no ${SDK} commit` });
        expect(plan('f'.repeat(40))).toEqual({ ok: false, reason: `cannot fetch ${SDK} commit fffffffff` });
        write(sdk, { 'engine.ts': 'edit\n' });
        expect(plan(b)).toEqual({ ok: false, reason: expect.stringContaining(`${SDK} differs from commit ${b.slice(0, 9)} in engine.ts. `) });
        expect(plan(a)).toEqual({ ok: false, reason: expect.stringContaining(`${SDK} differs from commit ${a.slice(0, 9)} in engine.ts. `) });
    }, 20_000);

    test('gitlinkAt reads the pin of a commit', () => {
        const git = (out: string) => () => ({ ok: true, out });
        expect(gitlinkAt(git(`160000 commit ${a}\t${SDK}`), 'HEAD')).toBe(a);
        expect(gitlinkAt(git(''), 'HEAD')).toBeNull();
    });
});

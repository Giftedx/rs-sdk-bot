import { afterAll, beforeAll, expect, test } from 'bun:test';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { spawnSyncTimed } from '../../core/src/proc';
import { originHasFleetData, UNREADABLE, worktreeProblem } from '../src/fleet-worktree';
import { fetchMaster, GIT_TIMEOUT_MS, gitIn, LS_MASTER, masterCommit, ORIGIN_MASTER } from '../src/git';

// A git process needs 0.1 s on an idle PC and more than 1 s on a full one.
const SLOW_PC_MS = 60_000;
const base = mkdtempSync(join(tmpdir(), 'fleet-git-')), remote = join(base, 'remote.git'), seed = join(base, 'seed'), clone = join(base, 'clone');
const run = (cwd: string, ...args: string[]) => {
    const r = gitIn(cwd)('-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', '-c', 'init.templateDir=', '-c', 'maintenance.auto=false', ...args);
    if (!r.ok) throw Error(`${args.join(' ')}: ${r.out}`);
    return r.out;
};
beforeAll(() => {
    run(base, 'init', '-q', '--bare', '-b', 'master', remote);
    run(base, 'init', '-q', '-b', 'master', seed);
    writeFileSync(join(seed, 'a.txt'), '1\n');
    run(seed, 'add', '.');
    run(seed, 'commit', '-qm', 'one');
    run(seed, 'push', '-q', remote, 'master');
    run(base, 'clone', '-q', remote, clone);
    appendFileSync(join(seed, 'a.txt'), '2\n');
    run(seed, 'commit', '-qam', 'two');
    run(seed, 'tag', 'v2');
    run(seed, 'push', '-q', remote, 'master', 'master:other', 'v2');
}, SLOW_PC_MS);
afterAll(() => rmSync(base, { recursive: true, force: true }));

test('git gives stdout when it succeeds, and always a reason when it fails', () => {
    const answers = (p: Record<string, unknown>) => gitIn('.', GIT_TIMEOUT_MS, (() => ({ stdout: Buffer.from(''), stderr: Buffer.from(''), ...p })) as unknown as typeof spawnSyncTimed)('status');
    expect(answers({ exitCode: 0, stdout: Buffer.from(' M a.ts\n'), stderr: Buffer.from('warning: LF\n') })).toEqual({ ok: true, out: ' M a.ts' });
    expect(answers({ exitCode: 128, stderr: Buffer.from('fatal: no such ref\n') })).toEqual({ ok: false, out: 'fatal: no such ref' });
    expect(answers({ exitCode: 1 })).toEqual({ ok: false, out: 'git ended with exit code 1 and no message' });
    expect(answers({ exitCode: null, exitedDueToTimeout: true })).toEqual({ ok: false, out: 'git timed out after 30000ms' });
    expect(answers({ exitCode: null, exitedDueToTimeout: true, stderr: Buffer.from('Fetching submodule\n') }).out).toBe('git timed out after 30000ms: Fetching submodule');
    expect(answers({ exitCode: null, exitedDueToTimeout: false, signalCode: 'SIGKILL' }).out).toBe('git was stopped by SIGKILL');
});

test('the lean fetch brings master alone, with or without a known origin/master', () => {
    const git = gitIn(clone), head = masterCommit(run(clone, ...LS_MASTER));
    expect(head).toBe(run(seed, 'rev-parse', 'HEAD'));
    expect(run(clone, 'rev-parse', ORIGIN_MASTER)).not.toBe(head!);
    expect(git(...fetchMaster(true))).toEqual({ ok: true, out: '' });
    expect(run(clone, 'rev-parse', ORIGIN_MASTER)).toBe(head!);
    // Each object of the new commit is here, and no other name came with it.
    expect(run(clone, 'cat-file', '-p', `${ORIGIN_MASTER}:a.txt`).replace(/\r/g, '')).toBe('1\n2');
    expect(run(clone, 'for-each-ref', '--format=%(refname)', 'refs/tags', 'refs/remotes/origin/other')).toBe('');
    run(clone, 'update-ref', '-d', ORIGIN_MASTER);
    expect(git(...fetchMaster(false)).ok).toBe(true);
    expect(run(clone, 'rev-parse', ORIGIN_MASTER)).toBe(head!);
}, SLOW_PC_MS);

test('an answer of git ls-remote names the commit of master, and no other branch', () => {
    const sha = 'a'.repeat(40);
    expect(masterCommit(`${sha}\trefs/heads/master`)).toBe(sha);
    expect(masterCommit(`${sha}\trefs/heads/master-old`)).toBeNull();
    expect(masterCommit('')).toBeNull();
});

test('a git that gives no answer is not taken for a state of the fleet data', () => {
    // A folder that is no repository: git cannot say that the files are unmerged, or that they are not.
    expect(worktreeProblem(base)).toStartWith(UNREADABLE);
    expect(originHasFleetData(clone)).toBe(false);
    run(seed, 'push', '-q', remote, 'master:fleet-data');
    expect(originHasFleetData(clone)).toBe(true);
    run(clone, 'remote', 'set-url', 'origin', join(base, 'gone.git'));
    expect(() => originHasFleetData(clone)).toThrow(/^ls-remote: .*gone\.git/s);
}, SLOW_PC_MS);

import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { affectedTests, failedFiles, hangLimitMs, nearestTests, parsePorcelainPaths, runLimited, runShard, runWindowsPoolPart, scansRepoFiles, shard, shardCount, staggerWindowsStarts, shardFailure, partFiles, parsePart, windowsDedicatedChecksPart, windowsDirectGitEnv, windowsPoolPart, testParts } from './test-shards';
import { killTree } from '../packages/core/src/proc';
import { WINDOWS_BATCH, auditedBatch, completeBatch, groupWindowsBatch } from './windows-test-batch';

test('only the complete audited group moves together across Windows parts and worker queues', () => {
    const files = ['packages/core/test/fleet-trade-claim.test.ts', ...WINDOWS_BATCH, ...Array.from({ length: 40 }, (_, i) => `${i}.test.ts`)];
    const parts = Array.from({ length: 12 }, (_, i) => partFiles(files, { index: i + 1, count: 12 }, {}, 'win32'));
    expect(parts.flat().sort()).toEqual([...files].sort());
    expect(parts[0]).toEqual([files[0]!]);
    const part = parts.find(p => p.includes(WINDOWS_BATCH[0]!))!;
    const queues = groupWindowsBatch(shard(part, 4));
    expect(queues.some(q => WINDOWS_BATCH.every(f => q.includes(f)))).toBe(true);
    expect(queues.flat().sort()).toEqual([...part].sort());
    const partial = shard(WINDOWS_BATCH.slice(1), 3);
    expect(groupWindowsBatch(partial)).toEqual(partial);
    expect(auditedBatch(tmpdir())).toBe(false);
});

test.skipIf(process.platform !== 'win32')('the Windows pure batch requires all standalone cases and assertions', async () => {
    const root = resolve(import.meta.dir, '..');
    const dir = mkdtempSync(join(tmpdir(), 'isolated-tests-'));
    const junit = process.env.TEST_SHARDS_JUNIT, headless = process.env.WINDOWS_HEADLESS_TESTS;
    try {
        process.env.TEST_SHARDS_JUNIT = join(dir, 'report');
        process.env.WINDOWS_HEADLESS_TESTS = 'true';
        const result = await runShard(WINDOWS_BATCH);
        expect(result.code).toBe(0);
        const reports = readdirSync(dir).filter(f => f.endsWith('.xml'));
        if (!auditedBatch(root)) {
            expect(reports).toHaveLength(WINDOWS_BATCH.length);
            return;
        }
        expect(reports).toHaveLength(1);
        const xml = readFileSync(join(dir, reports[0]!), 'utf8');
        expect(completeBatch(xml)).toBe(true);
        expect(completeBatch(xml.replace(/<testcase\b[^>]*>/, ''))).toBe(false);
        expect(completeBatch(xml.replace(/(<testcase\b[^>]*assertions=")\d+/, '$1999'))).toBe(false);
    } finally {
        if (junit === undefined) delete process.env.TEST_SHARDS_JUNIT; else process.env.TEST_SHARDS_JUNIT = junit;
        if (headless === undefined) delete process.env.WINDOWS_HEADLESS_TESTS; else process.env.WINDOWS_HEADLESS_TESTS = headless;
        rmSync(dir, { recursive: true, force: true });
    }
});

test('Windows isolates each Git worker pool without losing or duplicating ordinary test files', () => {
    const claims = ['packages/core/test/fleet-trade-claim.test.ts', 'packages/core/test/fleet-trade-claim-2.test.ts'];
    const files = [...claims, ...Array.from({ length: 56 }, (_, i) => `file-${i}.test.ts`)];
    const parts = (list: string[], count: number, os = 'win32') => Array.from({ length: count },
        (_, i) => partFiles(list, { index: i + 1, count }, {}, os));
    const win = parts(files, 12);
    expect(win.slice(0, 2)).toEqual(claims.map(f => [f]));
    expect(win.flat().sort()).toEqual([...files].sort());
    expect(parts([...files].reverse(), 12)).toEqual(win);
    expect(parts(files.slice(1), 12).flat().sort()).toEqual(files.slice(1).sort());
    expect(parts(files, 2)).toEqual(shard(files, 2));
    expect(parts(files, 12, 'linux')).toEqual(shard(files, 12));
});

test('Windows runs each claim pool alone and gives compiler and nested Git checks their own concurrent part', () => {
    const pools = ['packages/core/test/fleet-trade-claim.test.ts', 'packages/core/test/fleet-trade-claim-2.test.ts'];
    const checks = ['tools/typecheck-narrow.test.ts', 'tools/fast-tsc.test.ts', 'packages/core/test/fleet-swarm-claim-refusal.test.ts'];
    const files = [...checks, ...pools, ...Array.from({ length: 56 }, (_, i) => `case-${i}.test.ts`)];
    const parts = testParts(files, 12, {}, 'win32');
    expect(parts.flat().sort()).toEqual([...files].sort());
    expect(parts.slice(0, 2)).toEqual(pools.map(p => [p]));
    expect([...parts[2]!].sort()).toEqual([...checks].sort());
    expect(parts.filter(windowsPoolPart)).toEqual(parts.slice(0, 2));
    expect(windowsPoolPart(parts[2]!)).toBe(false);
    expect(windowsDedicatedChecksPart(parts[2]!)).toBe(true);
    expect(windowsDedicatedChecksPart([checks[0]!])).toBe(false);
    expect(windowsDedicatedChecksPart([...checks, 'unrelated.test.ts'])).toBe(false);
    expect(windowsPoolPart([pools[0]!, 'unrelated.test.ts'])).toBe(false);
    expect(testParts([...files].reverse(), 12, {}, 'win32')).toEqual(parts);
    expect(testParts(files, 12, {}, 'linux')).toEqual(shard(files, 12));
    for (const available of [files.slice(1), files.filter(f => f !== pools[0]), files.slice(0, 13)]) {
        const partial = testParts(available, 12, {}, 'win32');
        expect(partial).toHaveLength(12);
        expect(partial.flat().sort()).toEqual([...available].sort());
    }
});

test('runWindowsPoolPart isolates the pool head alone and runs tail checks concurrently once it exits', async () => {
    const events: string[] = [];
    let headDone = false;
    let tailInFlight = 0;
    let maxTailConcurrent = 0;
    const out = await runWindowsPoolPart(['pool.test.ts', 'tail-a.test.ts', 'tail-b.test.ts'], async batch => {
        events.push(`start:${batch.join(',')}`);
        if (batch[0] === 'pool.test.ts') {
            await Bun.sleep(10);
            headDone = true;
            events.push('end:pool.test.ts');
            return 'head';
        }
        expect(headDone).toBe(true);
        tailInFlight++;
        maxTailConcurrent = Math.max(maxTailConcurrent, tailInFlight);
        await Bun.sleep(15);
        tailInFlight--;
        return batch.join(',');
    }, 4);
    expect(out).toEqual(['head', 'tail-a.test.ts', 'tail-b.test.ts']);
    expect(events[0]).toBe('start:pool.test.ts');
    expect(events[1]).toBe('end:pool.test.ts');
    expect(maxTailConcurrent).toBe(2);

    const serialBatches: string[][] = [];
    await runWindowsPoolPart(['pool.test.ts', 'tail-a.test.ts', 'tail-b.test.ts'], async batch => {
        serialBatches.push(batch);
        return batch;
    }, 1);
    expect(serialBatches).toEqual([['pool.test.ts'], ['tail-a.test.ts', 'tail-b.test.ts']]);
});

test('Windows starts heavy files at different times without changing shard membership or cost', () => {
    const work = [['a','b','c','d'], ['e','f','g','h'], ['i','j','k','l']];
    const seconds = { a: 10, b: 4, c: 2, d: 1, e: 10, f: 4, g: 2, h: 1, i: 10, j: 4, k: 2, l: 1 };
    const order = staggerWindowsStarts(work, seconds);
    expect(order[0]).toEqual(['a','b','c','d']);
    expect(order[1]).toEqual(['g','h','e','f']);
    expect(order[2]).toEqual(['j','k','l','i']);
    expect(order.map(part => [...part].sort())).toEqual(work);
    expect(staggerWindowsStarts([['a'], ['b']], seconds)).toEqual([['a'], ['b']]);
    expect(staggerWindowsStarts([['a','b','c']], seconds)).toEqual([['a','b','c']]);
    expect(staggerWindowsStarts([[]], {})).toEqual([[]]);
});

test.skipIf(process.platform !== 'win32')('Windows shards run every file in a fresh process before any retry', async () => {
    const root = resolve(import.meta.dir, '..'), scratch = join(root, '.practice');
    mkdirSync(scratch, { recursive: true });
    const base = mkdtempSync(join(scratch, 'shard-context-'));
    const junit = process.env.TEST_SHARDS_JUNIT;
    // Under an AI agent (CLAUDECODE set) bun test prints no (pass) lines, and the checks below read them.
    const agent = process.env.CLAUDECODE;
    const headless = process.env.WINDOWS_HEADLESS_TESTS;
    try {
        delete process.env.CLAUDECODE;
        process.env.WINDOWS_HEADLESS_TESTS = 'true';
        process.env.TEST_SHARDS_JUNIT = join(base, 'fixture-junit');
        const files = ['first', 'second'].map(name => {
            const file = join(base, `${name}.test.ts`);
            writeFileSync(file, `import {expect,test} from 'bun:test';test('${name} context is fresh',()=>{
                expect(process.execArgv).toContain('--no-install');
                expect((globalThis as any).__shardFixture).toBeUndefined();
                (globalThis as any).__shardFixture=true;
            });`);
            return relative(root, file).replaceAll('\\', '/');
        });
        const result = await runShard(files);
        if (result.code !== 0) console.error(result.output);
        expect(result.code).toBe(0);
        expect(result.unknownFailure).toBe(false);
        for (const name of ['first', 'second']) expect(result.output).toContain(`(pass) ${name} context is fresh`);
        writeFileSync(join(base, 'first.test.ts'), "import {test} from 'bun:test';test('first reports failure',()=>{throw Error('fixture refusal');});");
        const failed = await runShard(files);
        expect(failed.code).not.toBe(0);
        expect(failed.unknownFailure).toBe(false);
        expect(failed.output).toContain('(fail) first reports failure');
        expect(failed.output).toContain('(pass) second context is fresh');
        writeFileSync(join(base, 'first.test.ts'), "import './missing-fixture.ts';");
        writeFileSync(join(base, 'second.test.ts'), "import {test} from 'bun:test';test('second reports failure',()=>{throw Error('fixture refusal');});");
        const third = join(base, 'third.test.ts');
        writeFileSync(third, "import {test} from 'bun:test';test('third still runs',()=>{});");
        const mixed = await runShard([...files, relative(root, third).replaceAll('\\', '/')]);
        expect(mixed.code).not.toBe(0);
        expect(mixed.unknownFailure).toBe(true);
        expect(mixed.unknownFailedFiles).toEqual([relative(root, join(base, 'first.test.ts')).replaceAll('\\', '/')]);
        expect(mixed.output).toContain('(fail) second reports failure');
        expect(mixed.output).toContain('(pass) third still runs');
    } finally {
        if (agent !== undefined) process.env.CLAUDECODE = agent;
        if (headless === undefined) delete process.env.WINDOWS_HEADLESS_TESTS;
        else process.env.WINDOWS_HEADLESS_TESTS = headless;
        if (junit === undefined) delete process.env.TEST_SHARDS_JUNIT;
        else process.env.TEST_SHARDS_JUNIT = junit;
        expect(dirname(base)).toBe(scratch);
        rmSync(base, { recursive: true, force: true });
    }
}, 15000);

test('shards fit the requested cap, CPU capacity and memory floor independently', () => {
    expect(shardCount(12, 16, 1, 4)).toBe(4);
    expect(shardCount(2, 16, 1, 4)).toBe(2);
    expect(shardCount(12, 6, 4, 8)).toBe(2);
    expect(shardCount(12, 0.5, 1, 4)).toBe(1);
    expect(shardCount(12, NaN, 1, 4)).toBe(1);
    expect(shardCount(12, 64, 1, 1)).toBe(1);
    expect(shardCount(4, 64, 1, 16)).toBe(4);
    expect(shardCount(12, 64, 1, NaN)).toBe(1);
});

test('the slow files go to separate shards, zero-second files spread evenly, and every file runs once', () => {
    const files = ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts', 'e.test.ts'];
    const shards = shard(files, 2, { 'a.test.ts': 60, 'b.test.ts': 50 });
    expect(shards.flat().sort()).toEqual(files);
    expect(shards.find(s => s.includes('a.test.ts'))).not.toContain('b.test.ts');
    expect(shard([], 4)).toEqual([[]]);

    const zeros = Array.from({ length: 24 }, (_, i) => `z${String(i).padStart(2, '0')}.test.ts`);
    const times = Object.fromEntries(zeros.map(f => [f, 0]));
    const balanced = shard(zeros, 4, times);
    expect(balanced.map(b => b.length)).toEqual([6, 6, 6, 6]);
});

test('the parts of n runners hold every file once, and a bad part is refused', () => {
    const files = Array.from({ length: 11 }, (_, i) => `f${i}.test.ts`), seconds = { 'f3.test.ts': 40, 'f7.test.ts': 30 };
    const parts = [1, 2, 3].map(index => partFiles(files, { index, count: 3 }, seconds));
    expect(parts.flat().sort()).toEqual([...files].sort());
    expect(parts.find(p => p.includes('f3.test.ts'))).not.toContain('f7.test.ts');
    expect(partFiles(files, { index: 2, count: 3 }, seconds)).toEqual(parts[1]!);
    expect(parsePart('2/4')).toEqual({ index: 2, count: 4 });
    for (const bad of ['0/4', '5/4', '1/0', 'x', undefined]) expect(() => parsePart(bad)).toThrow();
});

test('a failed test names its file and a passing file is not named', () => {
    const output = ['scripts\\one.test.ts:', '(pass) fine', '', 'packages\\core\\test\\two.test.ts:', '(fail) broken [5.00ms]', '(fail) broken again'].join('\n');
    expect(failedFiles(output)).toEqual(['packages/core/test/two.test.ts']);
});

test('a load error in one file of a shard is retried alone even when another file names a (fail)', () => {
    const output = [
        'a.test.ts:', 'error: expect(received).toBe(expected)', '(fail) flaky [3.53ms]', '',
        'b.test.ts:', '', '# Unhandled error between tests', '-------------------------------',
        "error: Cannot find module './does-not-exist' from 'b.test.ts'", '-------------------------------', '',
        ' 0 pass', ' 2 fail', ' 1 error', 'Ran 2 tests across 2 files. [9.00ms]',
    ].join('\n');
    expect(shardFailure(['a.test.ts', 'b.test.ts', 'c.test.ts'], 1, output)).toEqual({ unknownFailure: true, unknownFailedFiles: ['b.test.ts'] });
});

test('an error that bun names under no file reruns every file of the shard alone', () => {
    const before = ['# Unhandled error between tests', 'error: boom', 'a.test.ts:', '(fail) flaky', ' 1 fail', ' 1 error'].join('\n');
    expect(shardFailure(['a.test.ts', 'b.test.ts'], 1, before)).toEqual({ unknownFailure: true, unknownFailedFiles: ['a.test.ts', 'b.test.ts'] });
    const counted = ['a.test.ts:', '(fail) flaky', ' 1 fail', ' 2 errors'].join('\n');
    expect(shardFailure(['a.test.ts', 'b.test.ts'], 1, counted)).toEqual({ unknownFailure: true, unknownFailedFiles: ['a.test.ts', 'b.test.ts'] });
});

test('a shard whose only failures are (fail) lines is not an unknown failure, and a silent exit names its single file', () => {
    expect(shardFailure(['a.test.ts', 'b.test.ts'], 1, ['a.test.ts:', '(fail) broken', ' 1 fail', ' 0 error'].join('\n'))).toEqual({ unknownFailure: false, unknownFailedFiles: [] });
    expect(shardFailure(['a.test.ts', 'b.test.ts'], 1, 'Segmentation fault')).toEqual({ unknownFailure: true, unknownFailedFiles: [] });
    expect(shardFailure(['a.test.ts'], 1, 'Segmentation fault')).toEqual({ unknownFailure: true, unknownFailedFiles: ['a.test.ts'] });
    expect(shardFailure(['a.test.ts', 'b.test.ts'], 0, ' 2 pass')).toEqual({ unknownFailure: false, unknownFailedFiles: [] });
});

test('GitHub Actions groups retain the failed filename without their command prefix', () => {
    const output = [
        '  ::group::scripts\\passing.test.ts:  ', '(pass) fine', '::endgroup::',
        '::group::packages\\practice\\test\\ge-bulk-order-proof.test.ts:', '(fail) proof [5.00ms]', '(fail) another proof', '::endgroup::',
        '::group::packages/dashboard/panel.test.tsx:', '(fail) panel [5.00ms]', '::endgroup::',
        'scripts/plain.test.ts:', '(fail) plain [5.00ms]',
    ].join('\r\n');
    expect(failedFiles(output)).toEqual([
        'packages/practice/test/ge-bulk-order-proof.test.ts', 'packages/dashboard/panel.test.tsx', 'scripts/plain.test.ts',
    ]);
});

test('a header quoted in a nested child test diff does not replace the file that holds the failure', () => {
    // Windows CI shape: a test spawns `bun test` on its own file and its expect diff echoes the child's output
    // behind a `+ ` prefix, including the child's own group header.
    const output = [
        '::group::packages\\core\\test\\session-recovery-permit.test.ts:',
        'error: expect(received).toEqual(expected)',
        '+ ::group::packages\\core\\test\\session-recovery-permit.test.ts:',
        '+ (fail) qualified cross-host fixture body [5404.64ms]',
        '+  1 fail',
        '(fail) qualified cross-host recovery interrupted [5695.90ms]',
        '::endgroup::',
    ].join('\r\n');
    expect(failedFiles(output)).toEqual(['packages/core/test/session-recovery-permit.test.ts']);
    expect(shardFailure(['packages/core/test/session-recovery-permit.test.ts', 'b.test.ts'], 1, output + '\n+ # Unhandled error between tests'))
        .toEqual({ unknownFailure: false, unknownFailedFiles: [] });
});

test('a change selects the tests that reach it by import, by a quoted path, or by a scan', () => {
    const base = mkdtempSync(join(tmpdir(), 'test-shards-'));
    const write = (path: string, text: string) => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), text); };
    try {
        write('scripts/worker.ts', 'export const worker = 1;');
        write('scripts/helper.ts', "import { worker } from './worker';\nexport const helper = worker;");
        write('scripts/other.ts', 'export const other = 1;');
        write('scripts/data.json', '{}');
        write('knowledge/gear.json', '[]');
        write('scripts/imports.test.ts', "import { helper } from './helper';");
        write('scripts/spawns.test.ts', "const cmd = ['bun', 'scripts/worker.ts'];");
        write('scripts/reads.test.ts', "const file = 'scripts/data.json';");
        write('scripts/reads-knowledge.test.ts', "const gear = 'knowledge/gear.json';");
        write('scripts/scans.test.ts', "import { readdirSync } from 'node:fs';\nreaddirSync('scripts');");
        write('scripts/apart.test.ts', "import { other } from './other';");
        write('packages/dashboard/panel.js', 'export const panel = 1;');
        write('packages/dashboard/index.html', '<html></html>');
        write('packages/dashboard/panel.test.ts', "import { readFileSync } from 'node:fs';\nconst js = readFileSync(new URL('./panel.js', import.meta.url), 'utf8');\nconst html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');");
        const tests = ['scripts/imports.test.ts', 'scripts/spawns.test.ts', 'scripts/reads.test.ts', 'scripts/reads-knowledge.test.ts', 'scripts/scans.test.ts', 'scripts/apart.test.ts', 'packages/dashboard/panel.test.ts'];
        expect(affectedTests(tests, ['scripts/worker.ts'], base)).toEqual(['scripts/imports.test.ts', 'scripts/spawns.test.ts', 'scripts/scans.test.ts']);
        expect(affectedTests(tests, ['scripts/data.json'], base)).toEqual(['scripts/reads.test.ts', 'scripts/scans.test.ts']);
        expect(affectedTests(tests, ['knowledge/gear.json'], base)).toEqual(['scripts/reads-knowledge.test.ts', 'scripts/scans.test.ts']);
        expect(affectedTests(tests, ['scripts/apart.test.ts'], base)).toEqual(['scripts/scans.test.ts', 'scripts/apart.test.ts']);
        expect(affectedTests(tests, ['research/note.md'], base)).toEqual(['scripts/scans.test.ts']);
        expect(affectedTests(tests, ['packages/dashboard/panel.js'], base)).toEqual(['scripts/scans.test.ts', 'packages/dashboard/panel.test.ts']);
        expect(affectedTests(tests, ['packages/dashboard/index.html'], base)).toEqual(['scripts/scans.test.ts', 'packages/dashboard/panel.test.ts']);
        // The list for a first local check: the file itself, a test that names it, else a test one file further away.
        // A test that only scans the folder stays out.
        expect([...nearestTests(tests, ['scripts/helper.ts', 'scripts/worker.ts', 'scripts/apart.test.ts', 'research/note.md'], base)]).toEqual([
            ['scripts/helper.ts', ['scripts/imports.test.ts']],
            ['scripts/worker.ts', ['scripts/spawns.test.ts']],
            ['scripts/apart.test.ts', ['scripts/apart.test.ts']],
            ['research/note.md', []],
        ]);
        expect(nearestTests(['scripts/imports.test.ts'], ['scripts/worker.ts'], base).get('scripts/worker.ts')).toEqual(['scripts/imports.test.ts']);
        expect(affectedTests(tests, ['package.json'], base)).toBeNull();
        expect(affectedTests(tests, ['patches/rs-sdk-working.patch'], base)).toBeNull();
        // Per-call caches do not leak across calls when a file's imports change on disk.
        write('scripts/apart.test.ts', "import { worker } from './worker';");
        expect(affectedTests(tests, ['scripts/worker.ts'], base)).toEqual(['scripts/imports.test.ts', 'scripts/spawns.test.ts', 'scripts/scans.test.ts', 'scripts/apart.test.ts']);
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('an import cycle does not hide a test that reaches the change through the cycle', () => {
    const base = mkdtempSync(join(tmpdir(), 'test-shards-cycle-'));
    const write = (path: string, text: string) => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), text); };
    try {
        write('scripts/a.ts', "import { b } from './b';\nimport { c } from './c';\nexport const a = 1;");
        write('scripts/b.ts', "import { a } from './a';\nexport const b = 1;");
        write('scripts/c.ts', 'export const c = 1;');
        write('scripts/a.test.ts', "import { a } from './a';");
        write('scripts/b.test.ts', "import { b } from './b';");
        expect(affectedTests(['scripts/a.test.ts', 'scripts/b.test.ts'], ['scripts/c.ts'], base)).toEqual(['scripts/a.test.ts', 'scripts/b.test.ts']);
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('parsePorcelainPaths preserves leading spaces on unstaged modified lines and keeps both old and new rename paths', () => {
    const raw = [
        ' M tools/now.ts',
        'M  packages/dashboard/server.ts',
        'R  tools/old-name.ts -> tools/new-name.ts',
        '?? "packages/practice/test/new file.test.ts"',
    ].join('\n');
    expect(parsePorcelainPaths(raw)).toEqual([
        'tools/now.ts',
        'packages/dashboard/server.ts',
        'tools/old-name.ts',
        'tools/new-name.ts',
        'packages/practice/test/new file.test.ts',
    ]);
});

test('BUG-T1..T6: deleted modules, .mjs/.yml, bunfig preloads, require/join/root paths, transitive helper scans, and WIDE tools', () => {
    const base = mkdtempSync(join(tmpdir(), 'test-shards-sound-'));
    const write = (path: string, text: string) => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), text); };
    try {
        write('bunfig.toml', 'preload = ["./packages/core/src/collision-lazy.ts"]\n');
        write('packages/core/src/preload-dep.ts', 'export const dep = 1;\n');
        write('packages/core/src/collision-lazy.ts', "import { dep } from './preload-dep';\nexport const lazy = dep;\n");
        write('tools/helper.mjs', 'export const h = 1;\n');
        write('scripts/sub/index.ts', 'export const s = 1;\n');
        write('scripts/sub/uses-dot.test.ts', "import { s } from '.';\nexport const u = s;\n");
        write('scripts/imports-deleted.test.ts', "import { gone } from './gone';\nexport const x = gone;\n");
        write('scripts/uses-mjs.test.ts', "import { h } from '../tools/helper.mjs';\nexport const m = h;\n");
        write('scripts/uses-req.test.ts', "const r = require('./sub');\nexport const q = r;\n");
        write('scripts/uses-join.test.ts', "import { join } from 'node:path';\nconst p = join(root, 'research', 'hiscores-live.json');\n");
        write('scripts/uses-root.test.ts', "const doc = 'AGENTS.md';\n");
        write('scripts/scan-helper.ts', "import { readdirSync } from 'node:fs';\nimport { join } from 'node:path';\nconst dir = join(import.meta.dir, 'x');\nexport const list = () => readdirSync(dir);\n");
        write('scripts/uses-scan-helper.test.ts', "import { list } from './scan-helper';\nexport const l = list;\n");
        write('scripts/unrelated.test.ts', 'export const u = 1;\n');
        write('research/hiscores-live.json', '{}');
        write('AGENTS.md', '# guide\n');

        const tests = [
            'scripts/sub/uses-dot.test.ts',
            'scripts/imports-deleted.test.ts',
            'scripts/uses-mjs.test.ts',
            'scripts/uses-req.test.ts',
            'scripts/uses-join.test.ts',
            'scripts/uses-root.test.ts',
            'scripts/uses-scan-helper.test.ts',
            'scripts/unrelated.test.ts',
        ];
        expect(affectedTests(tests, ['scripts/gone.ts'], base)).toEqual(['scripts/imports-deleted.test.ts', 'scripts/uses-scan-helper.test.ts']);
        expect(affectedTests(tests, ['tools/helper.mjs'], base)).toEqual(['scripts/uses-mjs.test.ts', 'scripts/uses-scan-helper.test.ts']);
        expect(affectedTests(tests, ['packages/core/src/collision-lazy.ts'], base)).toBeNull();
        // RT7: transitive dependency of a bunfig.toml preload also triggers full run (null).
        expect(affectedTests(tests, ['packages/core/src/preload-dep.ts'], base)).toBeNull();
        expect(affectedTests(tests, ['scripts/sub/index.ts'], base)).toEqual(['scripts/sub/uses-dot.test.ts', 'scripts/uses-req.test.ts', 'scripts/uses-scan-helper.test.ts']);
        expect(affectedTests(tests, ['research/hiscores-live.json'], base)).toEqual(['scripts/uses-join.test.ts', 'scripts/uses-scan-helper.test.ts']);
        expect(affectedTests(tests, ['AGENTS.md'], base)).toEqual(['scripts/uses-root.test.ts', 'scripts/uses-scan-helper.test.ts']);
        expect(affectedTests(tests, ['docs/anything.md'], base)).toEqual(['scripts/uses-scan-helper.test.ts']);
        for (const wide of ['tools/test-budget.ts', 'tools/test-budget.json', 'tools/test-times.ts', 'tools/heavy-admission.ts', 'tools/fast-tsc.mjs', 'rs-sdk.pin']) {
            expect(affectedTests(tests, [wide], base)).toBeNull();
        }
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('scansRepoFiles excludes temp-dir and string-literal fixtures while keeping repo-anchored scanners', () => {
    expect(scansRepoFiles('a.test.ts', "const s = 'readdirSync(\"scripts\")'; const g = 'ls-files';")).toBe(false);
    expect(scansRepoFiles('b.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nconst d = mkdtempSync(tmpdir());\nreaddirSync(d);")).toBe(false);
    expect(scansRepoFiles('c.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nconst root = resolve(import.meta.dir, '..');\nreaddirSync(join(root, 'scripts'));")).toBe(true);
    expect(scansRepoFiles('c2.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nconst root = resolve(import.meta.dir, '..');\nconst sub = join(root, 'scripts');\nreaddirSync(sub);")).toBe(true);
    // RT4: mkdtempSync + relative repo directory literal or __dirname
    expect(scansRepoFiles('rt4a.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nmkdtempSync('/tmp/x');\nreaddirSync('scripts');")).toBe(true);
    expect(scansRepoFiles('rt4b.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nmkdtempSync('/tmp/x');\nreaddirSync(join(__dirname, '..'));")).toBe(true);
    // RT5: async fs/promises readdir()
    expect(scansRepoFiles('rt5.test.ts', "import { mkdtempSync } from 'node:fs';\nimport { readdir } from 'node:fs/promises';\nconst root = resolve(import.meta.dir, '..');\nmkdtempSync('/tmp/x');\nawait readdir(root);")).toBe(true);
    expect(scansRepoFiles('d.test.ts', "import { readdirSync } from 'node:fs';\nreaddirSync('scripts');")).toBe(true);
    expect(scansRepoFiles('e.test.ts', "import { benchCoverage } from './measure/aio-bench-cases';\nexpect(benchCoverage()).toBeDefined();")).toBe(true);
    expect(scansRepoFiles('f.test.ts', "import { mkdtempSync, readdirSync } from 'node:fs';\nconst root = resolve(import.meta.dir, '..');\nconst tree = (d: string) => readdirSync(d);\ntree(g.root);\ngit('ls-files');")).toBe(false);
});

test('timesFor reads the map of the platform, or one flat map for all', async () => {
    const { timesFor } = await import('./test-shards');
    const split = { linux: { 'a.test.ts': 4 }, windows: { 'a.test.ts': 9 } };
    expect(timesFor(split, 'linux')).toEqual({ 'a.test.ts': 4 });
    expect(timesFor(split, 'win32')).toEqual({ 'a.test.ts': 9 });
    expect(timesFor({ linux: { 'a.test.ts': 4 } }, 'win32')).toEqual({});
    expect(timesFor({ 'a.test.ts': 3 }, 'win32')).toEqual({ 'a.test.ts': 3 });
    expect(timesFor(null, 'linux')).toEqual({});
});

test('windowsDirectGitEnv prefers installed mingw64 git only for Git for Windows launchers and stays idempotent', () => {
    const env = { Path: 'C:\\Tools;C:\\Program Files\\Git\\cmd', HOME: 'C:\\Users\\tester' };
    const hosted = 'C:\\Program Files\\Git';
    const has = (p: string) => p === hosted + '\\mingw64\\bin\\git.exe';
    const promoted = windowsDirectGitEnv(env, hosted + '\\cmd\\git.exe', has);
    expect(promoted).toEqual({ ...env, Path: hosted + '\\mingw64\\bin;' + env.Path });
    expect(env.Path).toBe('C:\\Tools;C:\\Program Files\\Git\\cmd');
    expect(windowsDirectGitEnv(promoted, hosted + '\\cmd\\git.exe', has)).toBe(promoted);
    expect(windowsDirectGitEnv({ PATH: 'old' }, hosted + '\\bin\\git.exe', has)).toEqual({ PATH: hosted + '\\mingw64\\bin;old' });
    expect(windowsDirectGitEnv(env, hosted + '\\mingw64\\bin\\git.exe', () => true)).toBe(env);
    expect(windowsDirectGitEnv(env, hosted + '\\cmd\\git.exe', () => false)).toBe(env);
    expect(windowsDirectGitEnv(env, 'C:\\Shims\\git.exe', () => true)).toBe(env);
    expect(windowsDirectGitEnv(env, null, has)).toBe(env);
});

test('a test process that hangs ends at its limit, and its output so far stays', async () => {
    const t0 = performance.now();
    const r = await runLimited([process.execPath, '-e', "console.log('first test passed'); setInterval(() => {}, 1000);"], { cwd: tmpdir(), env: process.env, limitMs: 2_500, graceMs: 1_000 });
    expect(r).toMatchObject({ hung: true, held: false });
    expect(r.code).not.toBe(0);
    expect(r.output).toContain('first test passed');
    expect(performance.now() - t0).toBeLessThan(10_000);
    // The longest file has a cap of 140 s.
    expect(hangLimitMs(1)).toBeGreaterThan(200_000);
}, 15_000);

test('a program that a test left behind with the output pipe open does not hold the gate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'test-shards-held-'));
    const pid = join(dir, 'pid');
    writeFileSync(join(dir, 'holder.js'), "require('node:fs').writeFileSync('pid', String(process.pid)); setTimeout(() => {}, 12000);");
    // Bun ends its own children with itself on Windows, so the shell of git starts the program, as git does with its helpers.
    const git = Bun.spawnSync(['git', '--exec-path'], { stdout: 'pipe', windowsHide: true }).stdout.toString().trim();
    const cmd = [process.platform === 'win32' ? resolve(git, '../../../usr/bin/sh.exe') : 'sh', '-c', '"$0" holder.js & echo tests passed', process.execPath];
    try {
        const t0 = performance.now();
        const r = await runLimited(cmd, { cwd: dir, env: process.env, limitMs: 10_000, graceMs: 1_000 });
        expect(r).toMatchObject({ code: 0, hung: false, held: true });
        expect(r.output).toContain('tests passed');
        expect(performance.now() - t0).toBeLessThan(8_000);
    } finally {
        for (let i = 0; i < 20 && !existsSync(pid); i++) await Bun.sleep(100);
        if (existsSync(pid)) await killTree(Number(readFileSync(pid, 'utf8')));
        for (let i = 0; i < 20; i++) { try { rmSync(dir, { recursive: true, force: true }); break; } catch { await Bun.sleep(100); } }
    }
}, 15_000);

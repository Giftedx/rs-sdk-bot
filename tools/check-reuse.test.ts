// tools/check-reuse.ts: a new module joins the registry or the PR body names why it is new.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repoReader, sourceFiles } from './capabilities';
import { inReuseScope, judge, nearestModules, parseBody } from './check-reuse';

test('the scope is new non-test modules under packages/*/src, scripts/route, scripts/ironman-live-run and tools', () => {
    expect(inReuseScope('packages/core/src/x.ts')).toBe(true);
    expect(inReuseScope('packages/core/src/deep/x.ts')).toBe(true);
    expect(inReuseScope('scripts/route/x.ts')).toBe(true);
    expect(inReuseScope('scripts/ironman-live-run/x.ts')).toBe(true);
    expect(inReuseScope('tools/x.ts')).toBe(true);
    expect(inReuseScope('tools/x.test.ts')).toBe(false);
    expect(inReuseScope('packages/core/test/x.ts')).toBe(false);
    expect(inReuseScope('scripts/x.ts')).toBe(false);
    expect(inReuseScope('docs/x.md')).toBe(false);
});

test('parseBody reads reuse and new lines in lists, quotes and backticks', () => {
    const body = [
        '## Reuse',
        '- reuse: packages/core/src/site-census.ts extended',
        '`reuse: packages/core/src/a.ts`',
        '> new: tools/b.ts differs from tools/c.ts: it reads the hosted runs, not the swarm logs',
        'reuse: tools/x.ts extended by more',
    ].join('\n');
    expect(parseBody(body)).toEqual({
        reuse: ['packages/core/src/site-census.ts', 'tools/x.ts'],
        news: ['tools/b.ts differs from tools/c.ts: it reads the hosted runs, not the swarm logs'],
    });
});

test('judge passes a registry file, a reuse line that the new file imports, and a new line with a reason', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-reuse-'));
    try {
        mkdirSync(join(dir, 'packages/core/src'), { recursive: true });
        mkdirSync(join(dir, 'tools'), { recursive: true });
        writeFileSync(join(dir, 'packages/core/src/old.ts'), '// The old module.\nexport const old = 1;\n');
        writeFileSync(join(dir, 'packages/core/src/part.ts'), "import { old } from './old';\nexport const part = old;\n");
        writeFileSync(join(dir, 'packages/core/src/known.ts'), 'export const k = 1;\n');
        writeFileSync(join(dir, 'tools/report.ts'), 'export const r = 1;\n');
        writeFileSync(join(dir, 'tools/other.ts'), 'export const o = 1;\n');
        writeFileSync(join(dir, 'tools/lonely.ts'), 'export const l = 1;\n');
        writeFileSync(join(dir, 'tools/terse.ts'), 'export const t = 1;\n');
        const read = repoReader(dir);
        const added = ['packages/core/src/part.ts', 'packages/core/src/known.ts', 'tools/report.ts', 'tools/lonely.ts', 'tools/terse.ts', 'tools/report.test.ts', 'docs/a.md'];
        const claims = parseBody([
            'reuse: packages/core/src/old.ts extended',
            'reuse: tools/other.ts extended',
            'new: tools/report.ts differs from tools/other.ts: it sums hosted route ledgers per seed',
            'new: tools/terse.ts differs from tools/other.ts: faster',
        ].join('\n'));
        const v = judge(added, new Set(['packages/core/src/known.ts']), claims, read);
        expect(v).toEqual([
            { file: 'packages/core/src/part.ts', ok: true, by: 'reuse: packages/core/src/old.ts' },
            { file: 'packages/core/src/known.ts', ok: true, by: 'registry' },
            { file: 'tools/report.ts', ok: true, by: 'new: differs from tools/other.ts' },
            { file: 'tools/lonely.ts', ok: false, by: '' },
            { file: 'tools/terse.ts', ok: false, by: '' },
        ]);
        // A new line that names only other new files proves nothing.
        expect(judge(['tools/a.ts', 'tools/b.ts'], new Set(), parseBody('new: tools/a.ts differs from tools/b.ts: reads the other ledger'), read)[0]!.ok).toBe(false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a PR that adds no module in scope has nothing to judge', () => {
    expect(judge(['docs/a.md', 'tools/a.test.ts', 'scripts/measure/x.ts'], new Set(), { reuse: [], news: [] }, repoReader())).toEqual([]);
});

test('nearestModules ranks a would-be fourth spotter next to the spotters that exist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-reuse-near-'));
    try {
        mkdirSync(join(dir, 'packages/workers/src/gather'), { recursive: true });
        writeFileSync(join(dir, 'packages/workers/src/gather/tree-spotter.ts'), '// A spotter account watches the yew trees and records each respawn for the Iron Man.\nexport function treeSpotter() {}\n');
        const realRead = repoReader();
        const read = (rel: string) => rel === 'packages/workers/src/gather/tree-spotter.ts' ? repoReader(dir)(rel) : realRead(rel);
        const near = nearestModules('packages/workers/src/gather/tree-spotter.ts', read, sourceFiles(), new Set()).map(n => n.path);
        expect(near).toHaveLength(5);
        expect(near.some(p => /runite-spot|npc-spot|respawn-race|runite-spotter/.test(p))).toBe(true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

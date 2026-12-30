import { expect, test } from 'bun:test';
import { liveRow, openPrs, overlapLines, rowFilesOf, type OpenPr } from './branch-overlap';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pr = (number: number, ...files: string[]): OpenPr => ({ number, branch: `claude/b${number}`, title: 't', files });
const rowFiles = ['packages/workers/src/combat/slayer-training.ts', 'packages/core/src/walk.ts'];

test('a conflict has its own line, before clean overlaps and other changes of the row', () => {
    const conflicts = (p: OpenPr) => (p.number === 4 ? ['tools/a.ts'] : []);
    const lines = overlapLines({ branch: 'claude/b1', own: ['tools/a.ts'], conflicts, row: 'slayer-99', rowFiles, prs: [pr(1, 'tools/a.ts'), pr(2, ...rowFiles), pr(3, 'tools/a.ts'), pr(4, 'tools/a.ts'), pr(5, 'packages/core/src/walk.ts')] });
    expect(lines).toEqual([
        'OVERLAP #4 claude/b4 conflicts with this branch in tools/a.ts',
        'OVERLAP the same files, no conflict: #3 (a.ts)',
        'OVERLAP files of slayer-99: #2 (slayer-training.ts)',
    ]);
});

test('documents and tests of another branch are no overlap', () => {
    expect(overlapLines({ branch: 'x', own: ['docs/a.md', 'tools/a.test.ts'], prs: [pr(2, 'docs/a.md', 'tools/a.test.ts')] })).toEqual([]);
});

test('a long list ends with a count', () => {
    const prs = Array.from({ length: 11 }, (_, i) => pr(i + 1, 'tools/a.ts'));
    expect(overlapLines({ branch: 'x', own: ['tools/a.ts'], prs })[0]).toEndWith('#8 (a.ts) and 3 more');
});

test('the GitHub answer gives the files of each pull request', () => {
    expect(openPrs({ data: { repository: { pullRequests: { nodes: [{ number: 5, title: 't', headRefName: 'b', files: { nodes: [{ path: 'a.ts' }] } }] } } } })).toEqual([{ number: 5, branch: 'b', title: 't', files: ['a.ts'] }]);
    expect(openPrs({ message: 'rate limit' })).toEqual([]);
});

test('the files of a row hold its script and its worker', async () => {
    const files = await rowFilesOf('slayer-99');
    expect(files).toContain('scripts/route/slayer-training.ts');
    expect(files).toContain('packages/workers/src/combat/slayer-training.ts');
    expect(await rowFilesOf('no-such-row')).toEqual([]);
});

test('the live row is the newest row log that still grows', () => {
    const main = mkdtempSync(join(tmpdir(), 'overlap-')), dir = join(main, '.practice/ironman-live-run/logs/A');
    try {
        mkdirSync(dir, { recursive: true });
        for (const [name, at] of [['plan-01-dig-site.log', 1000], ['plan-02-rune-axe.log', 2000], ['plan-02-rune-axe.partner-prestage.log', 2050]] as const) { writeFileSync(join(dir, name), ''); utimesSync(join(dir, name), at, at); }
        expect(liveRow(main, 2_100_000)).toBe('rune-axe');
        expect(liveRow(main, 9_000_000)).toBeUndefined();
        expect(liveRow(join(main, 'none'))).toBeUndefined();
    } finally { rmSync(main, { recursive: true, force: true }); }
});

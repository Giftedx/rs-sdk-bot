import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkDocLinks, headingAnchors } from './check-doc-links';

test('headingAnchors computes GitHub-style slugs including ampersands and duplicates', () => {
    const md = [
        '# Title',
        '## Fleet Brain & runtime orchestration',
        '### Repeated Heading',
        '### Repeated Heading',
        '```md',
        '## Ignored Code Heading',
        '```',
    ].join('\n');
    const anchors = headingAnchors(md);
    expect(anchors.has('title')).toBe(true);
    expect(anchors.has('fleet-brain--runtime-orchestration')).toBe(true);
    expect(anchors.has('repeated-heading')).toBe(true);
    expect(anchors.has('repeated-heading-1')).toBe(true);
    expect(anchors.has('ignored-code-heading')).toBe(false);
});

test('checkDocLinks catches broken files, broken anchors, and .practice links while ignoring code and external URLs', () => {
    const root = mkdtempSync(join(tmpdir(), 'doc-links-'));
    try {
        mkdirSync(join(root, 'docs'), { recursive: true });
        mkdirSync(join(root, '.practice'), { recursive: true });
        writeFileSync(join(root, '.practice', 'ignored.json'), '{}');
        writeFileSync(join(root, 'docs', 'target.md'), '# Target\n\n## Valid Section\n');
        writeFileSync(
            join(root, 'docs', 'guide.md'),
            [
                '# Guide',
                'See [valid](target.md#valid-section), [self](#guide), [ext](https://example.com/a#b).',
                'Bad [missing](missing.md), [anchor](target.md#nope), [self-bad](#missing-self), [prac](../.practice/ignored.json).',
                'Inline `[ignored](bad.md)` stays ignored.',
                '```md',
                '[also ignored](../.practice/ignored.json)',
                '```',
            ].join('\n'),
        );
        const issues = checkDocLinks(root);
        expect(issues.map((i) => [i.line, i.kind, i.target])).toEqual([
            [3, 'broken-link', 'missing.md'],
            [3, 'broken-anchor', 'target.md#nope'],
            [3, 'broken-anchor', '#missing-self'],
            [3, 'practice-link', '../.practice/ignored.json'],
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('the repository docs and research hold zero broken links, broken anchors, or .practice links', () => {
    expect(checkDocLinks(resolve(import.meta.dir, '..'))).toEqual([]);
});

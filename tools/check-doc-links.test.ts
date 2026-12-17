import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkDocLinks, checkDocPaths, checkGlossary, extractPathTokens, headingAnchors } from './check-doc-links';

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

test('extractPathTokens reads repo paths from code spans and strips line, anchor and symbol suffixes', () => {
    const md = [
        'Run `bun tools/now.ts --json` and read `packages/core/src/a.ts:12`, `docs/x.md#part` and `packages/core/src/deposit.ts::depositObserved`.',
        'Skipped: `.practice/live/x.json`, `scripts/*.ts`, `scripts/<name>.ts`, `rs2b0t/docs/notes.md`, plain scripts/gone.ts and [link](scripts/gone.ts).',
        '```sh',
        'bun scripts/fenced.ts',
        '```',
    ].join('\n');
    expect(extractPathTokens(md)).toEqual([
        { line: 1, token: 'tools/now.ts' },
        { line: 1, token: 'packages/core/src/a.ts' },
        { line: 1, token: 'docs/x.md' },
        { line: 1, token: 'packages/core/src/deposit.ts' },
    ]);
});

test('checkDocPaths flags missing backticked paths, allows fleet-data branch paths and applies the research baseline', () => {
    const root = mkdtempSync(join(tmpdir(), 'doc-paths-'));
    try {
        mkdirSync(join(root, 'tools'), { recursive: true });
        mkdirSync(join(root, 'research'), { recursive: true });
        writeFileSync(join(root, 'tools', 'real.ts'), '');
        const core = join(root, 'core.md');
        writeFileSync(core, '`tools/real.ts` `tools/gone.ts` `fleet/vault/x.enc` `fleet/snapshots/`\n');
        const topic = join(root, 'research', 'topic.md');
        writeFileSync(topic, '`scripts/a.ts`\n`scripts/b.ts`\n');
        expect(checkDocPaths(root, [core]).map((i) => [i.file, i.line, i.kind, i.target])).toEqual([
            ['core.md', 1, 'missing-path', 'tools/gone.ts'],
        ]);
        expect(checkDocPaths(root, [topic], { 'research/topic.md': 2 })).toEqual([]);
        expect(checkDocPaths(root, [topic], { 'research/topic.md': 1 }).map((i) => i.kind)).toEqual(['missing-path', 'missing-path']);
        expect(checkDocPaths(root, [topic], { 'research/topic.md': 3 }).map((i) => i.kind)).toEqual(['stale-path-baseline']);
        expect(checkDocPaths(root, [topic], { 'research/topic.md': 2, 'research/gone.md': 1 }).map((i) => [i.file, i.kind])).toEqual([
            ['research/gone.md', 'stale-path-baseline'],
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('checkDocPaths counts a vendor/rs-sdk file that patches/rs-sdk-working.patch adds, as on a checkout without the patch applied', () => {
    const root = mkdtempSync(join(tmpdir(), 'doc-paths-patch-'));
    try {
        mkdirSync(join(root, 'patches'), { recursive: true });
        writeFileSync(join(root, 'patches', 'rs-sdk-working.patch'),
            'diff --git a/server/engine/src/simseed.ts b/server/engine/src/simseed.ts\nnew file mode 100644\n--- /dev/null\n+++ b/server/engine/src/simseed.ts\n@@ -0,0 +1 @@\n+export {};\n'
            + 'diff --git a/server/engine/src/gone.ts b/server/engine/src/gone.ts\ndeleted file mode 100644\n--- a/server/engine/src/gone.ts\n+++ /dev/null\n');
        const doc = join(root, 'doc.md');
        writeFileSync(doc, '`vendor/rs-sdk/server/engine/src/simseed.ts` `vendor/rs-sdk/server/engine/src/gone.ts` `vendor/rs-sdk/server/engine/src/other.ts`\n');
        expect(checkDocPaths(root, [doc]).map((i) => i.target)).toEqual([
            'vendor/rs-sdk/server/engine/src/gone.ts',
            'vendor/rs-sdk/server/engine/src/other.ts',
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('checkGlossary needs a _Source_ line with a resolving path or link on every entry', () => {
    const root = mkdtempSync(join(tmpdir(), 'glossary-'));
    try {
        mkdirSync(join(root, 'tools'), { recursive: true });
        mkdirSync(join(root, 'docs'), { recursive: true });
        writeFileSync(join(root, 'tools', 'real.ts'), '');
        writeFileSync(join(root, 'docs', 'guide.md'), '# Guide\n');
        writeFileSync(join(root, 'docs', 'run(25x)guide.md'), '# Run guide\n');
        writeFileSync(join(root, 'GLOSSARY.md'), [
            '# Glossary', '',
            '**Good path**:', 'Text.', '_Source_: `tools/real.ts` (`symbol`)', '',
            '**Good link**:', 'Text.', '_Source_: [guide](docs/guide.md#guide)', '',
            '**Encoded link**:', 'Text.', '_Source_: [run guide](docs/run%2825x%29guide.md)', '',
            '**No source**:', 'Text.', '',
            '## Section', '',
            '**Dead source**:', 'Text.', '_Source_: `tools/gone.ts`',
        ].join('\n'));
        expect(checkGlossary(root).map((i) => [i.line, i.target, i.detail])).toEqual([
            [15, 'No source', 'entry has no _Source_ line'],
            [22, 'Dead source', 'no _Source_ path or link resolves'],
        ]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

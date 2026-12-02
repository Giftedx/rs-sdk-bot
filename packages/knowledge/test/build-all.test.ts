import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { knowledgeMismatches } from '../src/build-all';

test('the knowledge check names stale, missing and orphaned outputs and skips the hand-kept files', () => {
    const base = mkdtempSync(join(tmpdir(), 'knowledge-check-test-'));
    try {
        const committed = join(base, 'knowledge'), built = join(base, 'built');
        for (const dir of [committed, built]) mkdirSync(join(dir, 'ubermouse'), { recursive: true });
        const put = (dir: string, name: string, text: string) => writeFileSync(join(dir, name), text);
        put(committed, 'items.json', '[1]'); put(built, 'items.json', '[1]');
        put(committed, 'shops.json', '[1]'); put(built, 'shops.json', '[2]');
        put(built, 'ladders.json', '[]');
        put(committed, 'orphan.json', '{}');
        put(committed, 'gone-gaps.md', '# gaps');
        put(committed, 'notes.txt', 'not a build output kind');
        put(committed, 'rates.json', '{"hand":1}'); put(built, 'rates.json', '{"hand":2}');
        put(committed, 'special-crossings.json', '[]');
        put(committed, join('ubermouse', 'world.json'), '{}');
        expect(knowledgeMismatches(committed, built)).toEqual([
            'missing in knowledge/: ladders.json',
            'stale in knowledge/: shops.json (expected 3B, got 3B)',
            'orphaned in knowledge/ (no build step writes it): gone-gaps.md',
            'orphaned in knowledge/ (no build step writes it): orphan.json',
        ]);
        rmSync(join(committed, 'orphan.json')); rmSync(join(committed, 'gone-gaps.md'));
        put(committed, 'ladders.json', '[]'); put(committed, 'shops.json', '[2]');
        expect(knowledgeMismatches(committed, built)).toEqual([]);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

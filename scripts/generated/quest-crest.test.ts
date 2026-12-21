import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

describe('Family Crest quest script', () => {
    test('wild gate checks both halves at z=9944 and requires crossing north to z>=9945', () => {
        // quest-crest.ts runs top-level openQuest(), so verify the source contract directly.
        const source = readFileSync('scripts/generated/quest-crest.ts', 'utf8');
        expect(source).toContain('const shutWildGate = () => q.findLoc((l: any) => (l.x === 3105 || l.x === 3106) && l.z === 9944');
        expect(source).toContain('/^open$/i');
        expect(source).toContain("await q.step('past wild gate', async () => {");
        expect(source).toContain('() => (q.pos()?.worldZ ?? 0) >= 9945, 8, 5');
        expect(source).not.toContain('(q.pos()?.worldZ ?? 0) >= 9944 || !q.shutAt(3105, 9944)');
    });
});

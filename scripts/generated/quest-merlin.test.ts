import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

test('block 8 takes the spirit-tree legs only when the bot is far from the Thrantax symbol', () => {
    const source = readFileSync('scripts/generated/quest-merlin.ts', 'utf8');
    expect(source).toContain('const SYMBOL = { x: 2780, z: 3515 };');
    expect(source).toContain('const SYMBOL_WALK_RADIUS = 60;');
    expect(source).toContain('if (treeUnlocked && !q.near(SYMBOL.x, SYMBOL.z, SYMBOL_WALK_RADIUS)) {');
    // The staged resume tile (2762,3512) is 18 tiles from the symbol, inside the walk radius.
    expect(Math.max(Math.abs(2762 - 2780), Math.abs(3512 - 3515))).toBeLessThanOrEqual(60);
    // The Grand Exchange tree (3184,3508) is not.
    expect(Math.max(Math.abs(3184 - 2780), Math.abs(3508 - 3515))).toBeGreaterThan(60);
});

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

test('the no-rune return from the village lands on the walkable side of the Stronghold fence', async () => {
    const source = readFileSync('scripts/generated/quest-merlin.ts', 'utf8');
    const { teleports } = JSON.parse(readFileSync('knowledge/teleports.json', 'utf8'));
    const tree = teleports.find((edge: { id: string }) => edge.id === 'spirit_tree:stronghold_ent');
    const choice = source.match(/\/where can i go\/i, \/([^/]+)\/i/)![1]!;
    const landing = tree.to.find((dest: { option: string }) => new RegExp(choice, 'i').test(dest.option)).candidates[0];
    const pf = await import('../../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding();
    const waypoints = pf.findLongPath(landing.level, landing.x, landing.z, 2780, 3515, 500);
    expect(waypoints.at(-1)).toMatchObject({ x: 2780, z: 3515 });
    expect(source).toContain('const atKhazard = () => q.near(' + landing.x + ', ' + landing.z + ', 2);');
    expect(source).toContain('if (!atKhazard()) await q.travel(\'to symbol travel\'');
});

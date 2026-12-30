import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { PRAYER_ALTARS } from '../../packages/core/src/altar-catalog';
import { sweepPlanShortcut } from '../../packages/workers/src/quest/sweep-travel';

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
    expect(source).toContain('if (!fromKhazard) await q.travel(\'to symbol travel\'');
    const khazardMid = pf.findLongPath(landing.level, landing.x, landing.z, 2681, 3418, 500);
    expect(khazardMid.at(-1)).toMatchObject({ x: 2681, z: 3418 });
    const midToSymbol = pf.findLongPath(0, 2681, 3418, 2780, 3515, 500);
    expect(midToSymbol.at(-1)).toMatchObject({ x: 2780, z: 3515 });
});

test('block 4 walks to the Catherby crate via a walkable midpoint so it does not spend a quest law rune', async () => {
    const source = readFileSync('scripts/generated/quest-merlin.ts', 'utf8');
    expect(source).toContain('const CATHERBY_CRATE_MID = { x: 2776, z: 3471 };');
    expect(source).toContain("await q.walk('to catherby crate', [{ x: CATHERBY_CRATE_MID.x, z: CATHERBY_CRATE_MID.z, tol: 4 }, { x: CATHERBY_CRATE.x, z: CATHERBY_CRATE.z - 1, tol: 1 }]);");
    const pf = await import('../../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding();
    expect(pf.findLongPath(0, 2750, 3509, 2776, 3471, 200).at(-1)).toMatchObject({ x: 2776, z: 3471 });
    expect(pf.findLongPath(0, 2776, 3471, 2801, 3441, 200).at(-1)).toMatchObject({ x: 2801, z: 3441 });
});

test('sweepPlanShortcut skips short spell teleports whose plan cost does not beat straight ground distance', () => {
    const spellLeg = {
        kind: 'travel' as const,
        at: { x: 2807, z: 3451, level: 0 },
        to: { x: 2757, z: 3478, level: 0 },
        travel: { id: 'spell:camelot', kind: 'spell', name: 'Camelot teleport', run: { how: 'spell' as const } } as any,
    };
    const locLeg = {
        kind: 'travel' as const,
        at: { x: 2763, z: 3440, level: 0 },
        to: { x: 2752, z: 3409, level: 0 },
        travel: { id: 'loc:stile', kind: 'loc', name: 'fullstyle op1', run: { how: 'loc' as const } } as any,
    };
    // Catherby -> Beehive (45 tiles straight): Camelot Teleport (cost 47 >= 45) must not burn a quest Law rune.
    expect(sweepPlanShortcut(
        { cost: 47, legs: [spellLeg] },
        { x: 2807, z: 3451, level: 0 },
        { x: 2762, z: 3440, level: 0 },
        [],
    )).toBe(false);
    // Giant Bat -> King Arthur (109 tiles straight): Camelot Teleport (cost 40 < 109) still fires.
    expect(sweepPlanShortcut(
        { cost: 40, legs: [spellLeg] },
        { x: 2755, z: 3404, level: 0 },
        { x: 2763, z: 3513, level: 0 },
        [],
    )).toBe(true);
    // Non-spell travel edges (stiles/boats/trees) are never suppressed even when cost >= straight distance.
    expect(sweepPlanShortcut(
        { cost: 35, legs: [locLeg] },
        { x: 2763, z: 3440, level: 0 },
        { x: 2752, z: 3409, level: 0 },
        [],
    )).toBe(true);
    // Multi-hop legs still take spell teleports.
    expect(sweepPlanShortcut(
        { cost: 47, legs: [spellLeg] },
        { x: 2807, z: 3451, level: 0 },
        { x: 2762, z: 3440, level: 0 },
        [{ x: 2780, z: 3450, level: 0 }],
    )).toBe(true);
    expect(sweepPlanShortcut(null, { x: 2807, z: 3451, level: 0 }, { x: 2762, z: 3440, level: 0 }, [])).toBe(false);
});

test('inline Merlin dialog burst plans match RS2 page and choice counts with entry guards', () => {
    const source = readFileSync('scripts/generated/quest-merlin.ts', 'utf8');
    const parsePlan = (name: string): (string | number)[] => {
        const m = source.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const;`));
        expect(m).toBeTruthy();
        return m![1]!.split(',').map(s => s.trim()).filter(Boolean).map(t => t === "'R'" ? 'R' : Number(t));
    };
    const catherby = parsePlan('MERLIN_CATHERBY_CRATE_PLAN');
    expect(catherby).toHaveLength(24);
    expect(catherby.filter(t => t === 'R')).toHaveLength(22);
    expect(catherby.filter(t => t === 2461)).toHaveLength(2);

    const keep = parsePlan('MERLIN_KEEP_CRATE_PLAN');
    expect(keep).toHaveLength(22);
    expect(keep.filter(t => t === 'R')).toHaveLength(20);
    expect(keep.filter(t => t === 2461)).toHaveLength(2);

    const morgan = parsePlan('MERLIN_MORGAN_PLAN');
    expect(morgan).toHaveLength(14);
    expect(morgan.filter(t => t === 'R')).toHaveLength(12);
    expect(morgan[1]).toBe(2471);
    expect(morgan[11]).toBe(2472);

    const beggar = parsePlan('MERLIN_BEGGAR_PLAN');
    expect(beggar).toHaveLength(9);
    expect(beggar.filter(t => t === 'R')).toHaveLength(8);
    expect(beggar[2]).toBe(2461);

    expect(parsePlan('MERLIN_THRANTAX_PRE_PLAN')).toEqual(['R', 'R']);
    expect(parsePlan('MERLIN_THRANTAX_POST_PLAN')).toEqual(['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R']);

    expect(source).toContain('/crate is empty/i.test(dlgText())');
    expect(source).toContain('/spare my son/i.test(dlgText())');
    expect(source).toContain('/my family and i are starving/i.test(dlgText())');
    expect(source).toContain('/mighty spirit appears/i.test(dlgText())');
});

test('block 7 takes the words from the one altar of the map that gives them', async () => {
    const source = readFileSync('scripts/generated/quest-merlin.ts', 'utf8');
    // [oploc2,thrantaxaltar] gives the words. The other Chaos altars (411) have no Check option.
    expect(source).toContain('const ALTAR = PRAYER_ALTARS.find(a => a.id === 61)!;');
    const maps = 'vendor/rs-sdk/server/content/maps', placed: { x: number; z: number; level: number }[] = [];
    for (const file of readdirSync(maps)) {
        const square = /^m(\d+)_(\d+)\.jm2$/.exec(file);
        if (!square) continue;
        for (const m of readFileSync(`${maps}/${file}`, 'utf8').matchAll(/^(\d) (\d+) (\d+): 61 10(?: \d)?\r?$/gm))
            placed.push({ x: Number(square[1]) * 64 + Number(m[2]), z: Number(square[2]) * 64 + Number(m[3]), level: Number(m[1]) });
    }
    const altar = PRAYER_ALTARS.find(a => a.id === 61)!;
    expect(placed).toEqual([{ x: altar.x, z: altar.z, level: altar.level }]);
    const pf = await import('../../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding();
    expect(pf.findLongPath(0, 3213, 3424, altar.stand.x, altar.stand.z, 500).at(-1)).toMatchObject({ x: altar.stand.x, z: altar.stand.z });
});

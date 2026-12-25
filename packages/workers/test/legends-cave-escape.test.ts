import { expect, test } from 'bun:test';
import { inLegendsJungle, inLegendsLowerCaves, legendsCaveDepth, legendsCaveEscapeStep } from '../src/quest/legends-helpers';

const pf: any = await import('../../../vendor/rs-sdk/sdk/pathfinding');
pf.initPathfinding();
// The static map that the walker routes on: a tile counts as walkable when the long path ends on it.
const from = (x: number, z: number) => (tx: number, tz: number) => {
    const last = pf.findLongPath(0, x, z, tx, tz, 400)?.at?.(-1);
    return Boolean(last && last.x === tx && last.z === tz);
};
const step = (x: number, z: number) => legendsCaveEscapeStep({ x, z, level: 0 }, from(x, z));

// Live HaggisIron plan-61 (.practice/swarm-logs/HaggisIron.log): the run stopped at the rune door 2780,9305 with no law
// rune ("RESULT fail rune 563"). The next three runs logged in there, walked to 2788,9296 and found no route out.
test('the cave escape leaves the rune side of the Legends trial cave by the jagged wall', () => {
    expect(step(2780, 9305)).toBe('jagged');
    expect(step(2788, 9296)).toBe('jagged');
    expect(from(2788, 9296)(2773, 9341)).toBe(false);
});

test('each part of the trial cave gets the next step of the return path', () => {
    expect(step(2770, 9300)).toBe('gemWall');
    expect(step(2790, 9295)).toBe('trials'); // south of the jagged wall
    expect(step(2809, 9314)).toBe('trials'); // above the strength gate
    expect(step(2809, 9330)).toBe('trials'); // above the boulders, below the lock gate
    expect(step(2809, 9333)).toBe('crevice'); // past the lock gate, inside the bookcase
    expect(step(2795, 9338)).toBe('exit');
    expect(step(2787, 9326)).toBe('exit'); // Ungadulu's fire wall
    expect(step(2816, 2936)).toBe('none'); // the Kharazi jungle belt
});

test('the way out covers the rooms behind the rune wall and the ring of flames', () => {
    expect(step(2762, 9313)).toBe('gemWall'); // the south side of the magic gate
    expect(step(2762, 9320)).toBe('winch');
    expect(step(2760, 9328)).toBe('winch');
    expect(step(2792, 9328)).toBe('octagram');
    expect(step(2787, 9326)).toBe('exit'); // in front of the flames
});

test('a stopped run starts at the first trial that is not behind it', () => {
    const depth = (x: number, z: number) => legendsCaveDepth({ z }, step(x, z));
    expect([depth(2795, 9338), depth(2809, 9333), depth(2809, 9330), depth(2809, 9322)]).toEqual([0, 1, 2, 2]);
    expect([depth(2809, 9312), depth(2790, 9295), depth(2789, 9296), depth(2780, 9305)]).toEqual([3, 3, 4, 4]);
    expect([depth(2774, 9301), depth(2762, 9313), depth(2760, 9328)]).toEqual([5, 5, 6]);
});

test('the jungle ends north of its tree belt, and the lower caves are apart from it', () => {
    expect([inLegendsJungle({ x: 2816, z: 2936 }), inLegendsJungle({ x: 2816, z: 2938 }), inLegendsJungle({ x: 2816, z: 2940 })]).toEqual([true, true, false]);
    expect([inLegendsJungle({ x: 2388, z: 4690 }), inLegendsLowerCaves({ x: 2388, z: 4690 }), inLegendsLowerCaves({ x: 2816, z: 2936 })]).toEqual([false, true, false]);
});

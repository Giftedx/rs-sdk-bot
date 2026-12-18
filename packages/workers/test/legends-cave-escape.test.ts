import { expect, test } from 'bun:test';
import { legendsCaveEscapeStep, legendsWallResume } from '../src/quest/legends-helpers';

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

test('a run resumes at the rune wall only inside the trials, with the pure water bowl and no book', () => {
    const p = { x: 2788, z: 9296, level: 0 };
    expect(legendsWallResume(p, 'jagged', true, false)).toBe(true);
    expect(legendsWallResume(p, 'jagged', true, true)).toBe(false);
    expect(legendsWallResume(p, 'jagged', false, false)).toBe(false);
    expect(legendsWallResume({ x: 2795, z: 9338, level: 0 }, 'exit', true, false)).toBe(false);
    expect(legendsWallResume({ x: 2816, z: 2936, level: 0 }, 'none', true, false)).toBe(false);
});

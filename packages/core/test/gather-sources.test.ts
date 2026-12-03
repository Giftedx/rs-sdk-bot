import { expect, test } from 'bun:test';
import { gatherSources } from '../src/gather/execute';

const LUMBRIDGE = { x: 3248, z: 3193, level: 0 };
const near = (t: { x: number; z: number }, x: number, z: number, r: number) => Math.abs(t.x - x) <= r && Math.abs(t.z - z) <= r;

test('kill sources reach past the nearest cluster: imp beads from Lumbridge fall back from Karamja to Ardougne', () => {
    const tiles = gatherSources({ id: 1470, count: 1, how: 'kill' }, LUMBRIDGE);
    // The nearest six dense imp tiles all lie on Karamja (no route from Lumbridge without the boat fare).
    expect(tiles.slice(0, 6).every(t => near(t, 2845, 3175, 20))).toBe(true);
    // A tile of the imp cluster west of Ardougne follows them.
    expect(tiles.slice(6).some(t => near(t, 2632, 3222, 25))).toBe(true);
});

test('non-kill sources keep the nearest six', () => {
    expect(gatherSources({ id: 1957, count: 1, how: 'pick' }, LUMBRIDGE).length).toBeLessThanOrEqual(6);
});

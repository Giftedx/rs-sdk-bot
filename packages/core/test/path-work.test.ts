import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { pathWork, rsPathLength } from '../src/world';

test('pathWork counts a leg that the pathfinder measures, and not a leg that the leg cache holds', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'path-work-'));
    try {
        await loadPathfinding();
        const measure = await rsPathLength({ legs: legCache(join(dir, 'legs.sqlite'), 'path-work-test') });
        const from = { x: 3222, z: 3218, level: 0 }, to = { x: 3235, z: 3220, level: 0 };
        const before = { ...pathWork };
        const length = measure(from, to, [], 0);
        expect(length).toBeGreaterThan(0);
        expect(pathWork.measured - before.measured).toBe(1);
        expect(pathWork.measureMs).toBeGreaterThanOrEqual(before.measureMs);
        const cached = { ...pathWork };
        expect(measure(from, to, [], 0)).toBe(length);
        expect(pathWork.measured).toBe(cached.measured);
        expect(pathWork.labelBuilds).toBe(before.labelBuilds);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

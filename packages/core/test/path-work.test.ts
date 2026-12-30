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

// A slow live plan logs its process CPU time and page faults (route-service.ts ROUTE_PLAN_SLOW): CPU time far below the
// search time means the worker waited for the CPU or for memory pages.
test('a plan reports the CPU time and page faults of its search, and a worker logs the scope labels it preloads', async () => {
    const { cpuMark, cpuSince, preloadScopeLabels } = await import('../src/route-worker');
    const mark = cpuMark();
    // The loop ends on the CPU time that the process used, so a busy host makes it longer and not smaller.
    const own = process.cpuUsage();
    const ownMs = () => { const { user, system } = process.cpuUsage(own); return (user + system) / 1000; };
    let x = 0;
    while (ownMs() < 60) x++;
    const used = cpuSince(mark);
    expect(x).toBeGreaterThan(0);
    expect(used.cpuMs).toBeGreaterThanOrEqual(60);
    expect(used.faults).toBeGreaterThanOrEqual(0);
    const lines: string[] = [], log = console.log;
    console.log = (line: string) => { lines.push(line); };
    try {
        expect(preloadScopeLabels({ preloadScopeLabels: () => 2 })).toBe(2);
        expect(preloadScopeLabels({ preloadScopeLabels: () => 0 })).toBe(0);
        expect(preloadScopeLabels({})).toBe(0);
    } finally { console.log = log; }
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/^ROUTE_WORKER_SCOPE_LABELS \{"loaded":2,"ms":\d+\}$/);
});

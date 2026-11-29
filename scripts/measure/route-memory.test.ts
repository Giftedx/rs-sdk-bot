import { describe, expect, test } from 'bun:test';
import { evaluateRouteMemory, parseRouteMemoryArgs, type RouteMemoryStep } from './route-memory';

describe('route-memory thresholds and CLI', () => {
    const sample: RouteMemoryStep[] = [
        { step: 'base', rssMb: 120, heapMb: 40, extMb: 10, abMb: 2, ms: 5 },
        { step: 'route Ardougne-Varrock', rssMb: 1400, heapMb: 600, extMb: 100, abMb: 10, ms: 3200 },
        { step: 'route worker plan', rssMb: 1350, heapMb: 580, extMb: 90, abMb: 10, ms: 4100 },
    ];

    test('parses --json and threshold flags', () => {
        expect(parseRouteMemoryArgs(['--json', '--max-rss-mb', '1500', '--max-route-ms=5000'])).toEqual({
            json: true,
            maxRssMb: 1500,
            maxRouteMs: 5000,
        });
    });

    test('passes within thresholds and fails when RSS or route latency exceeds budgets', () => {
        const pass = evaluateRouteMemory(sample, { maxRssMb: 1500, maxRouteMs: 5000 });
        expect(pass.ok).toBe(true);
        expect(pass.maxRssMb).toBe(1400);
        expect(pass.maxRouteMs).toBe(4100);
        expect(pass.failures).toEqual([]);

        const fail = evaluateRouteMemory(sample, { maxRssMb: 1200, maxRouteMs: 3000 });
        expect(fail.ok).toBe(false);
        expect(fail.failures).toEqual(['maxRssMb 1400 > 1200', 'maxRouteMs 4100 > 3000']);
    });
});

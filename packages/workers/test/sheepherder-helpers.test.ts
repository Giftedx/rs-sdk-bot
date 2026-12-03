import { describe, expect, test } from 'bun:test';
import {
    computePushPath,
    pickNextSheepNumber,
    planHerdingStep,
    selectBestSheepCopy,
    SHEEP_BATCH_ORDER,
    shouldFlushPen,
    tileKey,
} from '../src/quest/sheepherder-helpers';

const alwaysCan = () => true;
const alwaysOpen = () => true;
const emptyOcc = new Set<number>();

describe('sheepherder-helpers', () => {
    test('computePushPath finds shortest path into gate zone avoiding pen tiles and roof/blocked tiles', () => {
        const roof = new Set([tileKey(2596, 3365)]);
        const path = computePushPath(
            2598,
            3365,
            alwaysCan,
            (x, z) => !roof.has(tileKey(x, z)),
            emptyOcc,
            true,
        );
        expect(path).not.toBeNull();
        expect(path![0]).toEqual({ x: 2598, z: 3365 });
        const last = path![path!.length - 1]!;
        expect(last.x).toBeGreaterThanOrEqual(2592);
        expect(last.x).toBeLessThanOrEqual(2594);
        expect(last.z).toBeGreaterThanOrEqual(3360);
        expect(last.z).toBeLessThanOrEqual(3363);
        expect(path!.some(p => roof.has(tileKey(p.x, p.z)))).toBe(false);
    });

    test('computePushPath avoids occupied tiles in strict mode and supports relaxed fallback', () => {
        const occ = new Set([tileKey(2592, 3359)]);
        const roofBlocked = new Set([tileKey(2592, 3359)]);
        const pStrict = computePushPath(2592, 3358, alwaysCan, (x, z) => !roofBlocked.has(tileKey(x, z)), occ, true);
        expect(pStrict).not.toBeNull();
        expect(pStrict!.some(p => p.x === 2592 && p.z === 3359)).toBe(false);
        const pRelaxed = computePushPath(2592, 3358, alwaysCan, (x, z) => !roofBlocked.has(tileKey(x, z)), emptyOcc, false);
        expect(pRelaxed).not.toBeNull();
        expect(pRelaxed!.some(p => p.x === 2592 && p.z === 3359)).toBe(true);
    });

    test('computePushPath returns null when boxed in strict mode without valid push behind', () => {
        const walled = computePushPath(
            2590,
            3361,
            (x, z) => !(x === 2590 && z === 3361),
            alwaysOpen,
            emptyOcc,
            true,
        );
        expect(walled).toBeNull();
    });

    test('selectBestSheepCopy prefers shortest push path over closest copy and skips banned copies', () => {
        const copies = [
            { index: 1, x: 2580, z: 3361 },
            { index: 2, x: 2590, z: 3361 },
            { index: 3, x: 2591, z: 3361 },
        ];
        const banned = new Set([3]);
        const chosen = selectBestSheepCopy(copies, { x: 2579, z: 3361 }, alwaysCan, alwaysOpen, emptyOcc, banned);
        expect(chosen).not.toBeNull();
        expect(chosen!.copy.index).toBe(2);
        expect(chosen!.path[chosen!.path.length - 1]).toEqual({ x: 2592, z: 3361 });

        const none = selectBestSheepCopy(copies, { x: 2580, z: 3361 }, alwaysCan, alwaysOpen, emptyOcc, new Set([1, 2, 3]));
        expect(none).toBeNull();
    });

    test('planHerdingStep handles straight line, 90-degree corner, and gate zone entry', () => {
        const straight = planHerdingStep([
            { x: 2590, z: 3361 },
            { x: 2591, z: 3361 },
            { x: 2592, z: 3361 },
        ]);
        expect(straight).toEqual({
            s0: { x: 2590, z: 3361 },
            s1: { x: 2591, z: 3361 },
            pushTile: { x: 2589, z: 3361 },
            nextPushTile: { x: 2590, z: 3361 },
        });

        const corner = planHerdingStep([
            { x: 2595, z: 3365 },
            { x: 2594, z: 3365 },
            { x: 2594, z: 3364 },
        ]);
        expect(corner).toEqual({
            s0: { x: 2595, z: 3365 },
            s1: { x: 2594, z: 3365 },
            pushTile: { x: 2596, z: 3365 },
            nextPushTile: { x: 2594, z: 3366 },
        });
        expect(
            Math.max(Math.abs(corner.nextPushTile.x - corner.pushTile.x), Math.abs(corner.nextPushTile.z - corner.pushTile.z)),
        ).toBeLessThanOrEqual(2);

        const gateEntry = planHerdingStep([
            { x: 2594, z: 3364 },
            { x: 2594, z: 3363 },
        ]);
        expect(gateEntry.nextPushTile).toEqual({ x: 2594, z: 3364 });
    });

    test('shouldFlushPen and pickNextSheepNumber enforce batching and expiry margin', () => {
        expect([...SHEEP_BATCH_ORDER]).toEqual([3, 2, 1, 4]);
        expect(pickNextSheepNumber(new Set([1, 2, 3, 4]))).toBe(3);
        expect(pickNextSheepNumber(new Set([1, 4]))).toBe(1);
        expect(pickNextSheepNumber(new Set())).toBeUndefined();

        expect(shouldFlushPen(new Map(), 4, 100)).toBe(false);
        expect(shouldFlushPen(new Map([[3, 250]]), 3, 120)).toBe(false);
        expect(shouldFlushPen(new Map([[3, 250]]), 3, 220)).toBe(true);
        expect(shouldFlushPen(new Map([[3, 250], [2, 290]]), 2, 150)).toBe(true);
        expect(shouldFlushPen(new Map([[4, 300]]), 0, 150)).toBe(true);
    });
});

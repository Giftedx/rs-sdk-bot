import { describe, expect, test } from 'bun:test';
import {
    bridgeStagingWaypoints,
    canPickJailDoor,
    planTempleEscape,
    templeGuardToClear,
} from '../src/quest/mm-helpers';

describe('Monkey Madness pure helpers', () => {
    test('bridgeStagingWaypoints stages at walkable (2791,2747) >=11 tiles west of Dugopul', () => {
        const dug = { x: 2802, z: 2746 };
        const fromWh = bridgeStagingWaypoints({ x: 2764, z: 2763 });
        expect(fromWh).toEqual([
            { x: 2786, z: 2758, tol: 1 },
            { x: 2791, z: 2747, tol: 1 },
        ]);
        for (const p of fromWh) {
            expect(Math.max(Math.abs(p.x - dug.x), Math.abs(p.z - dug.z))).toBeGreaterThanOrEqual(11);
        }

        const fromJail = bridgeStagingWaypoints({ x: 2771, z: 2796 });
        expect(fromJail[fromJail.length - 1]).toEqual({ x: 2791, z: 2747, tol: 1 });

        const fromGarden = bridgeStagingWaypoints({ x: 2746, z: 2800 });
        expect(fromGarden[0]).toEqual({ x: 2749, z: 2800, tol: 1 });
        expect(fromGarden[fromGarden.length - 1]).toEqual({ x: 2791, z: 2747, tol: 1 });
        expect(bridgeStagingWaypoints({ x: 2791, z: 2747 })).toEqual([]);
    });

    test('planTempleEscape handles Seed 9 landing, ladder-only exits, diagonal blocks, boxed trapdoor, and wait', () => {
        // Seed 9 landing (2805,2784) with guard at (2806,2783) walks directly west out to the temple floor.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2806, z: 2783 }, { x: 2803, z: 2785 }])).toEqual({
            kind: 'floor',
            target: { x: 2801, z: 2784 },
        });

        // West & south blocked, only (2806,2785) reachable -> ladder (never walking onto ladder 2805,2785).
        expect(planTempleEscape(
            { x: 2805, z: 2784 },
            [{ x: 2803, z: 2784 }, { x: 2804, z: 2782 }, { x: 2805, z: 2782 }, { x: 2805, z: 2786 }],
        )).toEqual({ kind: 'ladder' });

        // Diagonal corner-cut prevention: (2805,2784) cannot clip NE past ladder (2805,2785) and guard (2806,2784) to reach (2806,2785).
        expect(planTempleEscape(
            { x: 2805, z: 2784 },
            [{ x: 2803, z: 2782 }, { x: 2803, z: 2784 }, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }],
        )).toEqual({ kind: 'wait' });

        // At (2806,2785) hemmed in north/south -> climb ladder immediately.
        expect(planTempleEscape({ x: 2806, z: 2785 }, [{ x: 2805, z: 2783 }, { x: 2805, z: 2786 }])).toEqual({
            kind: 'ladder',
        });

        // Completely boxed at (2806,2784) with neither floor nor (2806,2785) reachable -> trapdoor retry.
        expect(planTempleEscape({ x: 2806, z: 2784 }, [{ x: 2804, z: 2783 }, { x: 2805, z: 2785 }, { x: 2806, z: 2782 }])).toEqual({
            kind: 'trapdoor',
        });

        // Boxed away from trapdoor -> wait for a guard to shift.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2803, z: 2784 }, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }, { x: 2806, z: 2785 }])).toEqual({
            kind: 'wait',
        });
    });

    test('templeGuardToClear names the guard whose death opens the floor, else the ladder', () => {
        // A way out already: no guard to kill.
        expect(templeGuardToClear({ x: 2805, z: 2784 }, [{ x: 2806, z: 2783 }, { x: 2803, z: 2785 }])).toBeNull();
        // Boxed at (2805,2784): the west guard (2803,2784) holds the floor way; with it dead the floor opens.
        const west = { x: 2803, z: 2784 };
        const box = [west, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }, { x: 2806, z: 2785 }];
        expect(planTempleEscape({ x: 2805, z: 2784 }, box).kind).toBe('wait');
        expect(templeGuardToClear({ x: 2805, z: 2784 }, box)).toBe(west);
        // The floor and the ladder held, the east corridor open: walk to its top (2808,2781) by 2807,2782, kill nothing.
        const eastOpen = [{ x: 2803, z: 2781 }, { x: 2803, z: 2783 }, { x: 2803, z: 2785 }, { x: 2803, z: 2787 }, { x: 2805, z: 2785 }];
        expect(planTempleEscape({ x: 2806, z: 2783 }, eastOpen)).toEqual({ kind: 'floor', target: { x: 2808, z: 2781 } });
        expect(templeGuardToClear({ x: 2806, z: 2783 }, eastOpen)).toBeNull();
        expect(planTempleEscape({ x: 2808, z: 2782 }, [])).toEqual({ kind: 'floor', target: { x: 2808, z: 2781 } });
        // Boxed at (2806,2784): only the ladder guard's death opens a way (the ladder tile 2806,2785).
        const ladderGuard = { x: 2806, z: 2785 };
        const corner = [{ x: 2803, z: 2783 }, { x: 2804, z: 2782 }, { x: 2805, z: 2782 }, ladderGuard, { x: 2804, z: 2784 }, { x: 2807, z: 2782 }];
        expect(planTempleEscape({ x: 2806, z: 2784 }, corner).kind).not.toBe('floor');
        const pick = templeGuardToClear({ x: 2806, z: 2784 }, corner);
        expect(pick).not.toBeNull();
        expect(planTempleEscape({ x: 2806, z: 2784 }, corner.filter(g => g !== pick)).kind).not.toBe('wait');
    });

    test('canPickJailDoor enforces lane safety and allows early pick when guard exits west', () => {
        expect(canPickJailDoor([{ x: 2773, z: 2796 }], 0)).toBe(false);
        expect(canPickJailDoor([{ x: 2770, z: 2798, prevX: 2770, prevZ: 2799 }], 0)).toBe(false);
        expect(canPickJailDoor([{ x: 2770, z: 2798, prevX: 2771, prevZ: 2798 }], 0)).toBe(true);
        expect(canPickJailDoor([{ x: 2769, z: 2798 }], 0)).toBe(true);
        expect(canPickJailDoor([{ x: 2773, z: 2801 }], 180)).toBe(true);
    });
});

import { expect, test } from 'bun:test';
import { ENTRANA_VIAL_STEP, PLAN_ROWS, type RowStep } from '../ironman-live-run/plan-stages';
import { vialTrip } from './entrana-vial';

const DRAYNOR = { x: 3092, z: 3245, level: 0 };

test('an account at the Draynor bank with no vial goes to Entrana, and one with a vial or far from the dock does not', () => {
    expect(vialTrip(DRAYNOR, 0)).toBe('trip');
    expect(vialTrip(DRAYNOR, 1)).toBe('skip');
    expect(vialTrip({ x: 3269, z: 3167, level: 0 }, 0)).toBe('skip');
    expect(vialTrip({ x: 2655, z: 3283, level: 0 }, 0)).toBe('skip');
});

test('a stopped trip leaves the island by the boat, with the vial or without it', () => {
    for (const vials of [0, 1]) {
        expect(vialTrip({ x: 2808, z: 3342, level: 0 }, vials)).toBe('leave');
        expect(vialTrip({ x: 2834, z: 3331, level: 1 }, vials)).toBe('leave');
    }
});

test('the dig-site row fetches the vial before its sweep, and no more once the quest runs', () => {
    const steps = (PLAN_ROWS['dig-site'] as { steps: RowStep[] }).steps;
    expect(steps.at(-2)).toBe(ENTRANA_VIAL_STEP);
    expect(steps.at(-1)!.text).toContain('sweep dig');
    expect(ENTRANA_VIAL_STEP.skipIfStarted).toBe('Digsite Quest');
});

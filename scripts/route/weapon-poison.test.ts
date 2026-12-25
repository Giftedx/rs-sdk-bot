// The parts plan of the weapon poison step. The practice case is extra:weapon-poison-scale.
import { expect, test } from 'bun:test';
import { PLAN_ROWS, WEAPON_POISON_STEP } from '../ironman-live-run/plan-stages';
import { poisonPlan } from './weapon-poison';

const stock = (o: Record<number, number>) => (id: number) => o[id] ?? 0;
const kit = { 213: 1, 229: 1, 233: 1, 1540: 1, 1590: 1, 333: 20 };

test('the owned parts and the scale kit are taken', () => {
    expect(poisonPlan(stock(kit), 87)).toEqual({ scale: true, take: [
        { id: 213, amount: 1 }, { id: 229, amount: 1 }, { id: 233, amount: 1 }, { id: 1540, amount: 1 }, { id: 1590, amount: 1 }, { id: 333, amount: 5 }] });
});

test('a clean herb, a filled vial and an owned scale need no dungeon', () => {
    expect(poisonPlan(stock({ ...kit, 263: 1, 227: 1, 243: 1 }), 87)).toEqual({ scale: false, take: [
        { id: 263, amount: 1 }, { id: 227, amount: 1 }, { id: 233, amount: 1 }, { id: 243, amount: 1 }] });
});

test('a missing part or an owned poison skips the step', () => {
    for (const id of Object.keys(kit)) expect(poisonPlan(stock({ ...kit, [id]: 0 }), 87)).toHaveProperty('skip');
    expect(poisonPlan(stock({ ...kit, 187: 1 }), 87)).toEqual({ skip: 'poison owned' });
    expect(poisonPlan(stock({ ...kit, 1231: 1 }), 87)).toEqual({ skip: 'poison owned' });
    expect(poisonPlan(stock(kit), 59)).toEqual({ skip: 'Herblore 60' });
});

test('the pickaxe row and the Slayer row hold the step', () => {
    for (const row of ['rune-pickaxe', 'slayer-99']) expect((PLAN_ROWS[row] as { steps: unknown[] }).steps).toContain(WEAPON_POISON_STEP);
});

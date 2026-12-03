import { expect, test } from 'bun:test';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { ROUTES } from './route-cases';

test('Duke route checks that the starter save earns just one carried talisman', () => {
    const route = ROUTES['ironman-duke-start']!;
    expect(route.segments.map(step => step.id)).toEqual(['start', 'duke']);
    const check = route.segments[1]!.checkSaves!;
    const before: PracticeSave = {
        version: 10,
        position: { x: 3222, z: 3222, level: 0 },
        skills: [{ index: 3, rawExperience: 11540, xp: 1154, level: 10 }],
        vars: { 101: 0 },
        inventories: { 93: [{ slot: 0, id: 315, count: 1 }], 95: [{ slot: 0, id: 995, count: 25 }] },
    };
    const after = structuredClone(before);
    after.position = { x: 3205, z: 3209, level: 0 };
    after.vars[63] = 1;
    after.inventories[93]!.push({ slot: 1, id: 1438, count: 1 });
    const log = 'RESULT ok ironman-duke\nLOGOUT logged-out\n';
    expect(() => check(before, after, log)).not.toThrow();
    const staged = structuredClone(before);
    staged.inventories[95]!.push({ slot: 1, id: 1438, count: 1 });
    expect(() => check(staged, after, log)).toThrow('entry quest items');
    expect(() => check(before, after, '')).toThrow('confirmed logout');
    after.vars[172] = 1;
    expect(() => check(before, after, log)).toThrow('unrelated varps');
    delete after.vars[172];
    after.inventories[93]!.shift();
    expect(() => check(before, after, log)).toThrow('inherited assets');
});

import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { NPC_SOURCES, gatherPlan } from '../src/gather';

const GHOSTSPEAK = 552;
const content = new URL('../../../vendor/rs-sdk/server/content/', import.meta.url);

test('a lost amulet of ghostspeak comes again from Father Urhney', () => {
    const plan = gatherPlan([{ id: GHOSTSPEAK, count: 1 }], { x: 2809, z: 3441, level: 0 }, () => [], () => Infinity);
    expect(plan.gathers).toEqual([{ id: GHOSTSPEAK, count: 1, how: 'npc' }]);
    expect(plan.still).toEqual([]);
    expect(plan.coins).toBe(0);
});

test('the choice of the amulet is the one that the server offers to an account without it', () => {
    const urhney = readFileSync(new URL('scripts/areas/area_lumbridge/scripts/father_urhney.rs2', content), 'utf8');
    const offer = urhney.split('\n').find((l) => l.includes('father_urhney_priest_lost_amulet') && l.includes('@multi3'))!;
    const options = [...offer.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(options).toHaveLength(3);
    const { choices, npc } = NPC_SOURCES[GHOSTSPEAK]!;
    expect(choices).toHaveLength(1);
    expect(options.filter((o) => choices[0]!.test(o))).toEqual(["I've lost the amulet."]);
    expect(readFileSync(new URL('pack/npc.pack', content), 'utf8')).toContain(`\n${npc}=father_urhney\n`);
});

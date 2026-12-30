import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { NPC_SOURCES, gatherPlan } from '../src/gather';

const GHOSTSPEAK = 552, EXCALIBUR = 35, LAW_TALISMAN = 1458;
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

test('a lost Excalibur comes again from the Lady of the Lake for the coins that the server takes', () => {
    const plan = gatherPlan([{ id: EXCALIBUR, count: 1 }], { x: 2757, z: 3478, level: 0 }, () => [], () => Infinity);
    expect(plan.gathers).toEqual([{ id: EXCALIBUR, count: 1, how: 'npc' }]);
    const lady = readFileSync(new URL('scripts/areas/area_taverly/scripts/lady_of_the_lake.rs2', content), 'utf8');
    expect(plan.coins).toBe(Number(/inv_del\(inv, coins, (\d+)\)/.exec(lady)![1]));
    const options = [...lady.split('\n').find((l) => l.includes('~p_choice3'))!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    const { choices, npc } = NPC_SOURCES[EXCALIBUR]!;
    expect(options.filter((o) => choices[0]!.test(o))).toEqual(['I seek the sword Excalibur.']);
    expect(readFileSync(new URL('pack/npc.pack', content), 'utf8')).toContain(`\n${npc}=ladyofthelake\n`);
});

test('a lost law talisman comes again from Dunstan, for free', () => {
    const plan = gatherPlan([{ id: LAW_TALISMAN, count: 1 }], { x: 2965, z: 3378, level: 0 }, () => [], () => Infinity);
    expect(plan.gathers).toEqual([{ id: LAW_TALISMAN, count: 1, how: 'npc' }]);
    expect(plan.coins).toBe(0);
    // The menu of an account that finished Death Plateau and Troll Stronghold and holds no talisman.
    const dunstan = readFileSync(new URL('scripts/quests/quest_death/scripts/death_smithy.rs2', content), 'utf8');
    const menu = dunstan.split('\n').find((l) => l.includes('dunstan_lawtali') && l.includes('dunstan_son'))!;
    const { choices, npc } = NPC_SOURCES[LAW_TALISMAN]!;
    const options = [...menu.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(options.filter((o) => choices[0]!.test(o))).toEqual(['Can I have another law talisman?']);
    expect(readFileSync(new URL('pack/npc.pack', content), 'utf8')).toContain(`\n${npc}=death_smithy\n`);
});

test('soft leather, which no shop sells, comes from a cow and the tanner of Al Kharid', () => {
    const LEATHER = 1741, HIDE = 1739;
    const plan = gatherPlan([{ id: LEATHER, count: 1 }], { x: 3222, z: 3218, level: 0 }, () => [], () => Infinity);
    expect(plan.gathers).toEqual([{ id: HIDE, count: 1, how: 'kill' }, { id: LEATHER, count: 1, how: 'npc' }]);
    expect(plan.still).toEqual([]);
    expect(plan.coins).toBe(1);
    const tanner = readFileSync(new URL('scripts/areas/area_alkharid/scripts/tanner.rs2', content), 'utf8');
    const { choices, npc, button } = NPC_SOURCES[LEATHER]!;
    const options = [...tanner.split('\n').find((l) => l.includes('~p_choice2_header("Yes please."'))!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(options.filter((o) => choices[0]!.test(o))).toEqual(['Yes please.']);
    expect(tanner).toContain(`[if_button,${button}] @tan_soft_leather(1);`);
    expect(tanner).toContain('Soft leather: 1 gp"');
    expect(readFileSync(new URL('scripts/drop tables/scripts/cow.rs2', content), 'utf8')).toMatch(/^obj_add\(npc_coord, cow_hide, 1/m);
    const pack = (file: string) => readFileSync(new URL(`pack/${file}.pack`, content), 'utf8');
    expect(pack('npc')).toContain(`\n${npc}=tanner\n`);
    expect(pack('obj')).toContain(`\n${HIDE}=cow_hide\n`);
});

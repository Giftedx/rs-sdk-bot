import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { isFreeQuestEdge } from '../../knowledge/src/free-quest';
import { loadTravel, npcTravel, PATERDOMUS_TRAPDOOR_TRAVEL, ROLLED_QUEST_PASSAGES, shortcutTravel, SKIP_SHORTCUT_TRAPS, travelAllowed, UNGATED_QUEST_PASSAGES } from '../src/travel';
import { createWorld, rsPathLength, type Account } from '../src/world';

const npcRecords = JSON.parse(readFileSync('knowledge/npc-travel.json', 'utf8')).records as any[];
const cutRows = JSON.parse(readFileSync('knowledge/shortcuts.json', 'utf8')).edges as any[];
const account = (over: Partial<Account> = {}): Account => ({ skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10, ranged: 1, magic: 1, prayer: 1 }, varps: {}, items: [], ...over });

test('a consumed pass or ticket is the whole fare: the edge needs no coins', () => {
    // shantay_pass.rs2 takes only the pass; captain_shanks.rs2 takes only the ticket once one is held.
    for (const id of ['shantay_guard_still:kharidian-desert-south-of-shantay-pass', 'captain_shanks:port-khazard', 'captain_shanks:port-sarim']) {
        const row = npcRecords.find(r => r.id === id);
        expect(row?.fare?.coins).toBeNull();
        for (const edge of npcTravel([row])) expect(edge.coins).toBe(0);
    }
    const shantay = npcTravel([npcRecords.find(r => r.id === 'shantay_guard_still:kharidian-desert-south-of-shantay-pass')])[0]!;
    expect(shantay.needs).toContainEqual({ held: 'shantay_pass', count: 1 });
    expect(travelAllowed(shantay, account({ coins: 0, items: ['shantay_pass'] }))).toBe(true);
    expect(travelAllowed(shantay, account({ coins: 500 }))).toBe(false);
    // A fare given only as a rule, with no consumed item, still asks for 200 coins.
    const ruleOnly = { ...npcRecords.find(r => r.id === 'shantay_guard_still:kharidian-desert-south-of-shantay-pass'), items: [] };
    expect(npcTravel([ruleOnly])[0]!.coins).toBe(200);
});

test('the lumber yard fence is a walker edge, and quest-kind trap rows stay out', () => {
    const fence = cutRows.filter(e => e.locName === 'gertrudefence');
    expect(fence.length).toBeGreaterThan(0);
    const edges = shortcutTravel(fence);
    expect(edges.some(e => e.from?.x === 3305 && e.from?.z === 3494 && e.to.x === 3305 && e.to.z === 3492 && e.to.level === 0)).toBe(true);
    // The pocket exits listed in travel.ts and the quest locs with no check (knowledge/src/free-quest.ts) are the
    // other quest rows that go in (pocket-exits.test.ts).
    const others = cutRows.filter(e => e.kind === 'quest' && !UNGATED_QUEST_PASSAGES.has(e.locName) && !ROLLED_QUEST_PASSAGES[e.locName] && !isFreeQuestEdge(e));
    expect(shortcutTravel(others)).toEqual([]);
    // A quest stage need goes into the edge's needs. A quest row with an item need, a fee, a dialog choice or a world
    // condition stays out even when its loc is in shortcuts.json.
    const free = cutRows.find(e => e.locName === 'hazeelcultstairs')!;
    expect(shortcutTravel([free]).length).toBeGreaterThan(0);
    const staged = shortcutTravel([{ ...free, requires: { varps: [{ varp: 'hazeelcult', op: '>=', value: 1, quest: true }] } }]);
    expect(staged.length).toBeGreaterThan(0);
    for (const t of staged) expect(t.needs).toContainEqual({ varp: 'hazeelcult', op: '>=', value: 1 });
    for (const gate of [{ requires: { items: [{ item: 'rope', op: '>', count: 0 }] } }, { fee: 10 }, { choices: ['Yes'] }, { conditions: ['npc_find'] }, { exact: false }]) {
        expect(shortcutTravel([{ ...free, ...gate }])).toEqual([]);
    }
    // Damaging quest traps (upass_swampbubbles1 15% HP crevasse trap, ikov_traplever 20 dmg) never become travel edges,
    // including the 14 decorative Morytania swamp placements of upass_swampbubbles1.
    for (const trap of SKIP_SHORTCUT_TRAPS) {
        expect(shortcutTravel(cutRows.filter(e => e.locName === trap))).toEqual([]);
    }
    expect(shortcutTravel(cutRows.filter(e => e.locName === 'overhanging_tree1_waterfall_quest'))).toEqual([]);
    expect(shortcutTravel([{ ...free, damage: ['20'] }])).toEqual([]);
});

test('a route out of the lumber yard crosses the fence', async () => {
    const travel = shortcutTravel(cutRows.filter(e => e.locName === 'gertrudefence'));
    const world = createWorld({ travel, pathLength: await rsPathLength() });
    const route = world.route({ x: 3313, z: 3509, level: 0 }, { x: 3182, z: 3440, level: 0 }, account());
    expect(route.ok).toBe(true);
    if (route.ok) expect(route.legs.some(l => l.kind === 'travel' && l.travel.run.how === 'loc' && l.travel.run.loc === 'gertrudefence')).toBe(true);
}, 60_000);

test('a route from Fenkenstrain castle to Varrock exits Morytania via Paterdomus trapdoor, never swamp bubbles', async () => {
    const travel = loadTravel('');
    expect(travel.some(t => t.id.includes('upass_swampbubbles1'))).toBe(false);
    expect(PATERDOMUS_TRAPDOOR_TRAVEL.length).toBeGreaterThan(0);
    const world = createWorld({ travel, pathLength: await rsPathLength() });
    const route = world.route(
        { x: 3552, z: 3548, level: 0 },
        { x: 3254, z: 3420, level: 0 },
        account({ unlocks: ['complete:priestperil'] }),
    );
    expect(route.ok).toBe(true);
    if (route.ok) {
        expect(route.legs.some(l => l.kind === 'travel' && l.travel.run.how === 'loc' && l.travel.run.loc === 'pipeastsidetrapdoor_open')).toBe(true);
        expect(route.legs.some(l => l.kind === 'transport' && l.loc === 'ladder_from_cellar')).toBe(true);
        expect(route.legs.some(l => l.kind === 'travel' && l.travel.id.includes('upass_swampbubbles1'))).toBe(false);
    }
}, 60_000);

test('Brimhaven to Shilo Bank at 0 coins uses Mosol Rei instead of raw brimhavencart/shilocart loc shortcuts', async () => {
    const travel = loadTravel('');
    expect(travel.some(t => t.run.how === 'loc' && (t.run.loc === 'brimhavencart' || t.run.loc === 'shilocart'))).toBe(false);
    expect(travel.some(t => t.run.how === 'npc' && t.id.startsWith('npc:brimhavencartdriver:'))).toBe(true);
    expect(travel.some(t => t.run.how === 'npc' && t.id.startsWith('npc:shilocartdriver:'))).toBe(true);
    const world = createWorld({ travel, pathLength: await rsPathLength() });
    const highSkills = { attack: 99, strength: 99, defence: 99, hitpoints: 99, ranged: 99, magic: 99, prayer: 99 };
    for (const acc of [
        account({ skills: highSkills, coins: 0, varps: { junglepotion: 12, zombiequeen: 15 } }),
        account({ skills: highSkills, coins: 0, unlocks: ['complete:junglepotion', 'complete:zombiequeen'] }),
    ]) {
        const route = world.route({ x: 2792, z: 3183, level: 0 }, { x: 2852, z: 2955, level: 0 }, acc);
        expect(route.ok).toBe(true);
        if (route.ok) {
            expect(route.legs.some(l => l.kind === 'travel' && l.travel.id.startsWith('npc:mosol_rei:'))).toBe(true);
            expect(route.legs.some(l => l.kind === 'travel' && l.travel.run.how === 'loc' && l.travel.run.loc === 'brimhavencart')).toBe(false);
        }
    }
}, 60_000);

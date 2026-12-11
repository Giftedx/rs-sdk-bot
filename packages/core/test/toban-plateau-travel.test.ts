import { expect, test } from 'bun:test';
import { TOBAN_PLATEAU_TRAVEL } from '../src/travel';
import { createWorld, rsPathLength, type Account } from '../src/world';

// quest_itwatchtower.rs2:238-240: tobanladderdown teleports to 0_39_46_4_44 = 2500,2988.
test('the Toban plateau exit ops the ladder by id and tile and lands beside the cave', () => {
    expect(TOBAN_PLATEAU_TRAVEL).toHaveLength(1);
    expect(TOBAN_PLATEAU_TRAVEL[0]).toMatchObject({ kind: 'passage', from: { x: 2576, z: 3029, level: 0 }, to: { x: 2500, z: 2988, level: 0 },
        needs: [], coins: 0, run: { how: 'loc', loc: 'tobanladderdown', op: 1, id: 2812, at: { x: 2575, z: 3029, level: 0 } } });
});

// A Watch Tower run that stops beside Toban stands at 2576,3029: every route off the plateau starts with the ladder.
test('the walker plans off Toban\'s plateau to the Falador west bank', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const acct: Account = { skills: { attack: 99, strength: 99, defence: 99, hitpoints: 99, ranged: 99, prayer: 99 }, varps: {}, items: [], counts: {}, coins: 250 };
    const r = world.route({ x: 2576, z: 3029, level: 0 }, { x: 2946, z: 3368, level: 0 }, acct);
    expect(r.ok).toBe(true);
    const travel = (r.ok ? r.legs : []).flatMap(l => l.kind === 'travel' ? [l.travel.id.split('@')[0]] : []);
    expect(travel[0]).toBe('loc:tobanladderdown');
}, 120_000);

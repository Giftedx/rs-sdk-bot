import { expect, test } from 'bun:test';
import { createWorld, rsPathLength, type Account, type Tile } from '../src/world';

// The Fremennik Trials puts the player on Thorvald's balcony after the Koschei fight (viking_thorvald.rs2:419,
// 2667,3692,1). Live HaggisIron stopped there and the next row had no route out: WALK_NO_ROUTE from 2667,3692,1 to
// 2654,3283,0 (travel to Ardougne). The balcony's way down is viking_warrior_ladder_down (viking_thorvald.rs2:441-442)
// and the arena's way out is viking_warrior_ladder_up (viking_thorvald.rs2:164-174); neither has a check.
const BALCONY: Tile = { x: 2667, z: 3692, level: 1 };
const ARENA: Tile = { x: 2671, z: 10098, level: 2 };
const ARDOUGNE_KNIGHTS: Tile = { x: 2654, z: 3283, level: 0 };
const SEERS_BANK: Tile = { x: 2727, z: 3492, level: 0 };

test('the walker routes off Thorvald\'s balcony and out of his arena', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const account: Account = { skills: { attack: 99, strength: 99, defence: 99, hitpoints: 99 }, varps: {}, items: [], counts: {}, coins: 0 };
    const exits = (r: ReturnType<typeof world.route>) => (r.ok ? r.legs : []).flatMap(l => l.kind === 'travel' ? [l.travel.id.split('@')[0]] : l.kind === 'transport' ? [l.loc] : []);
    for (const to of [ARDOUGNE_KNIGHTS, SEERS_BANK]) {
        const balcony = world.route(BALCONY, to, account);
        expect(balcony.ok).toBe(true);
        expect(exits(balcony)[0]).toBe('loc:viking_warrior_ladder_down');
        const arena = world.route(ARENA, to, account);
        expect(arena.ok).toBe(true);
        expect(exits(arena)[0]).toBe('viking_warrior_ladder_up');
    }
    // The arena's way in needs the quest (viking_thorvald.rs2:133-160): no route from the ground floor goes there.
    expect(world.route({ x: 2666, z: 3693, level: 0 }, ARENA, account).ok).toBe(false);
}, 120_000);

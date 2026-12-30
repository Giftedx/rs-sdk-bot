import { expect, test } from 'bun:test';
import { createWorld, rsPathLength, type Account } from '../src/world';

const burthorpe = { x: 2895, z: 3560, level: 0 }, plateau = { x: 2817, z: 3566, level: 0 }, inside = { x: 2820, z: 3555, level: 0 };
const acct = (unlocks: string[]): Account => ({ skills: { agility: 99, hitpoints: 99, attack: 99, strength: 99, defence: 99, ranged: 99, magic: 99, prayer: 99 }, varps: {}, items: [], counts: {}, coins: 0, unlocks });

// quest_death.rs2:46-79: Tenzing refuses a stranger at his front door, and a visitor at his back door. The stile to Death
// Plateau (death_fullstyle, 2817,3562) lies behind his garden, so the only way to it from Burthorpe is through his house.
test('the way through Tenzing\'s house is open after Death Plateau and shut before it', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const after = world.route(burthorpe, plateau, acct(['complete:death_equiproom']));
    expect(after.ok && after.legs.some(l => l.kind === 'travel' && l.travel.id.startsWith('loc:death_fullstyle'))).toBe(true);
    const before = world.route(burthorpe, plateau, acct([]));
    expect(before.ok && before.legs.some(l => l.kind === 'travel' && l.travel.id.startsWith('loc:death_fullstyle'))).toBe(false);
    expect(world.route(burthorpe, inside, acct([])).ok).toBe(false);
    // The front door opens for a player inside, so a visitor of the quest walks out.
    expect(world.route(inside, burthorpe, acct([])).ok).toBe(true);
}, 120_000);

// magic_door.rs2:2-28: a player in the chest room of Dragon Slayer has opened the door, and it opens from inside for ever.
// From the west it asks for the four items again after each talk with the Oracle, and the client does not get that state.
test('a route leaves the chest room behind the magic door and does not go in', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const chest = { x: 3056, z: 9841, level: 0 }, mine = { x: 3050, z: 9840, level: 0 }, seers = { x: 2727, z: 3493, level: 0 };
    expect(world.route(chest, mine, acct([])).ok).toBe(true);
    expect(world.route(chest, seers, acct([])).ok).toBe(true);
    expect(world.route(mine, chest, acct([])).ok).toBe(false);
}, 120_000);

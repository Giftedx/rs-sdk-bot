import { expect, test } from 'bun:test';
import { loadTravel } from '../src/travel';

// Troll Romance ends on floor 1 of the Troll Stronghold. Without these edges the next row had no route out
// (route-chain 50032824594 s7 and s8: WALK_NO_ROUTE from 2840,10049,1 to the Lumbridge castle).
// quest_troll.rs2:116-118 (exit), :201-202 (top exits), :203-220 (stairs by loc angle); maps/m44_157.jm2.
test('the Troll Stronghold stairs and exits are route edges with no need', () => {
    // No cache file: the travel cache keys on the knowledge files, not on this module's passage lists.
    const edges = loadTravel('').filter(t => t.id.startsWith('loc:troll_stronghold_'));
    const has = (name: string, from: { x: number; z: number; level: number }, to: { x: number; z: number; level: number }) =>
        expect(edges.some(e => e.run.how === 'loc' && e.run.loc === name && e.from?.x === from.x && e.from?.z === from.z && e.from?.level === from.level
            && e.to.x === to.x && e.to.z === to.z && e.to.level === to.level && e.needs.length === 0 && e.coins === 0)).toBe(true);
    // Floor 1 by the Troll Romance end (2840,10049) up to floor 2, and out by a top exit to Trollheim.
    has('troll_stronghold_stairs', { x: 2841, z: 10051, level: 1 }, { x: 2845, z: 10051, level: 2 });
    has('troll_stronghold_top_exit_right', { x: 2837, z: 10089, level: 2 }, { x: 2840, z: 3690, level: 0 });
    // Floor 1 down to the ground floor, and out by the back exit to Death Plateau.
    has('troll_stronghold_stairstop', { x: 2852, z: 10060, level: 1 }, { x: 2852, z: 10064, level: 0 });
    has('troll_stronghold_exit', { x: 2824, z: 10050, level: 0 }, { x: 2827, z: 3646, level: 0 });
});

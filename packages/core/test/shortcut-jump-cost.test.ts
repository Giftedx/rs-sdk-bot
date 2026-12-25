import { describe, expect, test } from 'bun:test';
import { MAP_JUMP_TILES, shortcutTravel, SLOW_MAP_JUMPS } from '../src/travel';

const rows = (await Bun.file('knowledge/shortcuts.json').json() as { edges: Parameters<typeof shortcutTravel>[0] }).edges;
const edges = shortcutTravel(rows);
const named = (loc: string) => edges.filter(t => t.run.how === 'loc' && t.run.loc === loc);
const tiles = (t: (typeof edges)[number]) => Math.max(Math.abs(t.from!.x - t.to.x), Math.abs(t.from!.z - t.to.z));

describe('shortcut cost of a map jump', () => {
    test('watchladderdown from the Watchtower top costs a teleport, not its 1,600 tiles', () => {
        // The same loc inside the Watchtower (2549,3111,2) is a 1-tile ladder.
        const down = named('watchladderdown').filter(t => t.run.how === 'loc' && t.run.at?.x === 2933);
        expect(down.length).toBe(2);
        for (const t of down) expect(t.cost).toBe(5);
    });

    test('every jump outside the Wilderness and the slow list costs 5', () => {
        const jumps = edges.filter(t => tiles(t) > MAP_JUMP_TILES && t.run.how === 'loc' && !SLOW_MAP_JUMPS.has(t.run.loc));
        const cheap = jumps.filter(t => t.cost === 5).map(t => t.run.how === 'loc' ? t.run.loc : '');
        for (const loc of ['airtemple_exit_portal', 'crandor_rock_opening', 'troll_pass_entrance', 'enclavecave', 'trapdoor_open']) expect(cheap).toContain(loc);
    });

    test('a walked shortcut keeps its tiles plus 3', () => {
        const walked = edges.filter(t => tiles(t) <= MAP_JUMP_TILES);
        expect(walked.length).toBeGreaterThan(100);
        for (const t of walked) expect(t.cost).toBe(tiles(t) + 3);
    });

    test('a Wilderness lever keeps its walked price', () => {
        for (const loc of ['wildinlever', 'wildoutlever', 'dragonkinginlever', 'dragonkingoutlever']) {
            const lever = named(loc);
            expect(lever.length).toBe(1);
            expect(lever[0]!.cost).toBe(tiles(lever[0]!) + 3);
        }
    });

    test('a jump whose op needs a dialog or a fare keeps its walked price', () => {
        for (const loc of SLOW_MAP_JUMPS) for (const t of named(loc)) expect(t.cost).toBe(tiles(t) + 3);
    });

    // The walk with the real guard: bench case extra:walk-zanaris-ladder-out.
    test('the ladder out of Zanaris carries the answer that climbs it, and no other shortcut carries one', () => {
        // ladder_fairy.rs2:11-16: the first option stays in Zanaris.
        const out = named('zanarisladderout');
        expect(out.length).toBeGreaterThan(0);
        for (const t of out) expect(t.run.how === 'loc' && t.run.option).toBe("Yes, I'm ready to leave.");
        expect(edges.filter(t => t.run.how === 'loc' && t.run.option !== null && t.run.loc !== 'zanarisladderout')).toEqual([]);
    });
});

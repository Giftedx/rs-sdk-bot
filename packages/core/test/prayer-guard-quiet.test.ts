import { describe, expect, test } from 'bun:test';
import { assessThreat, QUIET_MARGIN, QuietHunters, type Hunter } from '../src/prayer-guard';

// The Monkey Madness jail: a monkey archer (huntrange 6) at 2777,2790 and the bot in the cell at 2771,2794, with a
// bamboo wall between them that the state does not show (hosted run 50295358473: 0 targets in 724 cell ticks).
const ARCHER = 1458;
const hunters = new Map<number, Hunter>([[ARCHER, { range: 6, wander: 2, level: 86, tooStrong: false, rate: 1 }]]);
const missiles = () => 13;
const player = (x = 2771, z = 2794) => ({ worldX: x, worldZ: z, level: 0, combatLevel: 60 });
const archer = (o: Record<string, unknown> = {}) => ({
    index: 7, id: ARCHER, name: 'Monkey Archer', x: 2777, z: 2790, distance: 6, targetIndex: -1, hp: 50,
    optionsWithIndex: [{ opIndex: 2, text: 'Attack' }], ...o,
});
const state = (p: ReturnType<typeof player>, npcs: unknown[]) => ({ player: p, nearbyNpcs: npcs });

function run(ticks: number, p = player(), npc = archer()) {
    const quiet = new QuietHunters();
    const opts = { protect: missiles, hunters, quiet: (n: any) => quiet.quiet(n, hunters) };
    const seen: boolean[] = [];
    for (let t = 0; t < ticks; t++) {
        const st = state(p, [npc]);
        quiet.update(st, p, hunters, 100 + t);
        seen.push(assessThreat(st, p, 0, opts, false).threatNow);
    }
    return { quiet, opts, seen };
}

describe('prayer guard quiet hunters', () => {
    test('a hunter in range that never targets is a threat for its rate plus the margin, then not', () => {
        const { seen } = run(10);
        const wait = 1 + QUIET_MARGIN;
        expect(seen.slice(0, wait)).toEqual(Array(wait).fill(true));
        expect(seen.slice(wait)).toEqual(Array(10 - wait).fill(false));
    });

    test('a slower hunt rate waits longer', () => {
        const slow = new Map<number, Hunter>([[ARCHER, { ...hunters.get(ARCHER)!, rate: 5 }]]);
        const quiet = new QuietHunters();
        const p = player();
        const wait = 5 + QUIET_MARGIN;
        for (let t = 0; t < wait; t++) quiet.update(state(p, [archer()]), p, slow, t);
        expect(quiet.quiet(archer(), slow)).toBe(false);
        quiet.update(state(p, [archer()]), p, slow, wait);
        expect(quiet.quiet(archer(), slow)).toBe(true);
    });

    test('the player or the hunter moving makes it a threat again', () => {
        const { quiet, opts } = run(10);
        const moved = player(2772, 2794);
        quiet.update(state(moved, [archer()]), moved, hunters, 110);
        expect(assessThreat(state(moved, [archer()]), moved, 0, opts, false).threatNow).toBe(true);
        const stepped = archer({ x: 2776 });
        quiet.update(state(moved, [stepped]), moved, hunters, 111);
        expect(quiet.quiet(stepped, hunters)).toBe(false);
    });

    test('a hunter that targets the player is a threat at once', () => {
        const { quiet, opts } = run(10);
        const aiming = archer({ targetIndex: 32768 });
        const p = player();
        quiet.update(state(p, [aiming]), p, hunters, 110);
        expect(quiet.quiet(aiming, hunters)).toBe(false);
        expect(assessThreat(state(p, [aiming]), p, 0, opts, false).threatNow).toBe(true);
    });

    test('a hunter outside its hunt range that stays on its tile goes quiet too', () => {
        // Practice chain 50307881209 seed 9: the second archer at 2774,2787, 7 tiles from the cell (range 6 + wander 2).
        const far = archer({ index: 8, x: 2774, z: 2787, distance: 7 });
        const { seen } = run(10, player(), far);
        expect(seen.slice(0, 1 + QUIET_MARGIN).every(Boolean)).toBe(true);
        expect(seen.slice(1 + QUIET_MARGIN).some(Boolean)).toBe(false);
    });

    test('an NPC beyond the guard view is not tracked', () => {
        const away = archer({ x: 2790, distance: 19 });
        const quiet = new QuietHunters();
        const p = player();
        for (let t = 0; t < 10; t++) quiet.update(state(p, [away]), p, hunters, t);
        expect(quiet.quiet(away, hunters)).toBe(false);
    });
});

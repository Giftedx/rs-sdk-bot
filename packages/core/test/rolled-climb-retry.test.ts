import { expect, test } from 'bun:test';
import { loadTravel } from '../src/travel';
import { travelLeg } from '../src/walk';

// troll_climbingrocks_bottom (quest_troll.rs2:44-66) moves the player 2 tiles, then a failed roll moves the player
// back 2 to the start. Bench extra:walk-out-of-troll-stronghold-legends-guild s8 took the far side seen for a tick as
// the landing and walked on from the start: "No path to (2834, 3627) from (2861, 3627)".
for (const falls of [1, 9]) test(`a rolled climb that falls back to its start climbs again (${falls} falls)`, async () => {
    const edge = loadTravel('').find(t => t.id.startsWith('loc:troll_climbingrocks_bottom@2860,3627,0>2858,3627'))!;
    expect(edge).toBeDefined();
    expect(edge.from).toEqual({ x: 2861, z: 3627, level: 0 });
    const run = edge.run as Extract<typeof edge.run, { how: 'loc' }>;
    let tick = 0, pos = { worldX: 2861, worldZ: 3627, level: 0 }, clicks = 0;
    const plan: { at: number; x: number }[] = [];
    const listeners = new Set<() => void>();
    const walker: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            if (a.type === 'interactLoc') {
                clicks++;
                // The forcemove 2 tiles west, then back to the start on a fall, or 1 more tile west.
                plan.push({ at: tick + 1, x: 2859 }, { at: tick + 3, x: clicks <= falls ? 2861 : 2858 });
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({ inGame: true, player: pos, inventory: [], equipment: [], skills: [{ name: 'Hitpoints', level: 99 }],
                nearbyLocs: [{ id: run.id, x: run.at!.x, z: run.at!.z, level: 0, name: 'Rocks', distance: 1 }] }),
            getDialog: () => null,
        },
        bot: {},
    };
    const timer = setInterval(() => {
        tick++;
        for (const p of plan.filter(p => p.at === tick)) pos = { ...pos, worldX: p.x };
        for (const l of [...listeners]) l();
    }, 2);
    try {
        const res = await travelLeg(walker, { kind: 'travel', travel: edge, at: edge.from!, to: edge.to }, {});
        if (falls === 1) {
            expect(res.ok).toBe(true);
            expect(clicks).toBe(2);
            expect(pos.worldX).toBe(2858);
        } else {
            // Bounded: after ROLLED_CLIMB_TRIES falls the leg fails on the start tile, so the walk plans again from there.
            expect(res.ok).toBe(false);
            expect(clicks).toBe(4);
            expect(pos.worldX).toBe(2861);
        }
    } finally {
        clearInterval(timer);
    }
});

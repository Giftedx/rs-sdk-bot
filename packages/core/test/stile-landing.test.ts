import { expect, test } from 'bun:test';
import { loadTravel } from '../src/travel';
import { travelLeg } from '../src/walk';

// shortcuts.rs2 [oploc1,fullstyle] holds the player one tile short during the climb.
// Westbound that's the loc tile. Eastbound it's loc.x + 1 (Witch's Potion, 50644537463 s7/s8).
test.each([[3045, 3044, 3043, 3042], [3042, 3043, 3044, 3045]])(
    'stile from x=%i via %i and %i ends on x=%i', async (from, approach, climb, landing) => {
    const edge = loadTravel('').find(t => t.id.startsWith(`loc:fullstyle@3043,3305,0>${landing},3305`) && t.from?.x === from && t.from.z === 3305)!;
    expect(edge).toBeDefined();
    const run = edge.run as Extract<typeof edge.run, { how: 'loc' }>;
    let tick = 0, pos = { worldX: from, worldZ: 3305, level: 0, animId: -1 };
    const plan: { at: number; p: Partial<typeof pos> }[] = [];
    const listeners = new Set<() => void>();
    const walker: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            // The approach step, the teleport onto the stile with the climb, then the landing (trace t8001-t8006).
            if (a.type === 'interactLoc') plan.push({ at: tick + 1, p: { worldX: approach } }, { at: tick + 2, p: { worldX: climb, animId: 839 } },
                { at: tick + 3, p: { animId: -1 } }, { at: tick + 5, p: { worldX: landing } });
            return { success: true };
        },
        sdk: {
            getState: () => ({ inGame: true, player: pos, inventory: [], equipment: [], skills: [{ name: 'Hitpoints', level: 99 }],
                nearbyLocs: [{ id: run.id, x: run.at!.x, z: run.at!.z, level: 0, name: 'Stile', distance: 1 }] }),
            getDialog: () => null,
        },
        bot: {},
    };
    const timer = setInterval(() => {
        tick++;
        for (const p of plan.filter(p => p.at === tick)) pos = { ...pos, ...p.p };
        for (const l of [...listeners]) l();
    }, 2);
    try {
        const res = await travelLeg(walker, { kind: 'travel', travel: edge, at: edge.from!, to: edge.to }, {});
        expect(res.ok).toBe(true);
        expect(pos.worldX).toBe(landing);
        expect(res.ticks).toBe(5);
    } finally {
        clearInterval(timer);
    }
});

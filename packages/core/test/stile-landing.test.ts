import { expect, test } from 'bun:test';
import { loadTravel } from '../src/travel';
import { travelLeg } from '../src/walk';

// The Falador stile (loc 993 fullstyle at 3043,3305, shortcuts.rs2 [oploc1,fullstyle]) teleports the player onto the
// stile tile, plays the climb (anim 839), moves the player across and teleports them onto 3042,3305. The edge from
// 3045,3305 took the stile tile, one tile from the landing, as landed: the walk then clicked gate 1553 while the
// server still held the player (OpLocHandler drops a click while delayed), and clicked again 9 ticks later
// (route chain 50247987017 seed 7, witchs-house).
test('a stile climb ends on its landing tile, not on the stile tile one tile from it', async () => {
    const edge = loadTravel('').find(t => t.id.startsWith('loc:fullstyle@3043,3305,0>3042,3305') && t.from?.x === 3045)!;
    expect(edge).toBeDefined();
    const run = edge.run as Extract<typeof edge.run, { how: 'loc' }>;
    let tick = 0, pos = { worldX: 3045, worldZ: 3305, level: 0, animId: -1 };
    const plan: { at: number; p: Partial<typeof pos> }[] = [];
    const listeners = new Set<() => void>();
    const walker: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            // The approach step, the teleport onto the stile with the climb, then the landing (trace t8001-t8006).
            if (a.type === 'interactLoc') plan.push({ at: tick + 1, p: { worldX: 3044 } }, { at: tick + 2, p: { worldX: 3043, animId: 839 } },
                { at: tick + 3, p: { animId: -1 } }, { at: tick + 5, p: { worldX: 3042 } });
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
        expect(pos.worldX).toBe(3042);
        expect(res.ticks).toBe(5);
    } finally {
        clearInterval(timer);
    }
});

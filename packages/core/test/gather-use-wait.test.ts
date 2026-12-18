import { expect, test } from 'bun:test';
import { gatherItems } from '../src/gather';
import type { Session } from '../src/inprocess';

const BUCKET = 1925, WATER = 1929;

// The palace kitchen sink (sink2, 3224,3494). The server fills the bucket on the tick after the use, with a game message
// and no message box (water_sources.rs2 fill_container_water).
function sinkSession() {
    let tick = 0;
    const sink = { id: 874, name: 'Sink', x: 3224, z: 3494, optionsWithIndex: [] as unknown[] };
    const inv = [{ id: BUCKET, count: 1, slot: 0 }, { id: BUCKET, count: 1, slot: 1 }];
    const uses: number[] = [];
    const pending: number[] = [];
    const session = {
        sdk: {
            getState: () => ({ inventory: inv, player: { worldX: 3223, worldZ: 3494, level: 0 }, groundItems: [], nearbyLocs: [sink] }),
            getEquipment: () => [],
            getSkill: () => ({ level: 1 }),
            getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
        },
        tick: () => tick,
        onTick: (fn: () => void) => {
            const timer = setInterval(() => {
                tick++;
                for (const slot of pending.splice(0)) { const item = inv.find(i => i.slot === slot); if (item) item.id = WATER; }
                fn();
            }, 1);
            return () => clearInterval(timer);
        },
        bot: {
            useItemOnLoc: async (item: { slot: number }) => { uses.push(tick); pending.push(item.slot); return { success: true }; },
        },
    } as unknown as Session;
    return { session, inv, uses };
}

test('a use whose product is in the pack and opens no box goes on at once', async () => {
    const { session, inv, uses } = sinkSession();
    const why = await gatherItems(session, {} as Parameters<typeof gatherItems>[1], [{ id: WATER, count: 2, how: 'use' }],
        async () => ({ ok: true }));
    expect(why).toBeNull();
    expect(inv.map(i => i.id)).toEqual([WATER, WATER]);
    expect(uses).toHaveLength(2);
    // Route chain 50237482484 seed 7, knights-sword: fills at ticks 9862 and 9869, 7 ticks apart for a 1-tick fill.
    expect(uses[1]! - uses[0]!).toBeLessThanOrEqual(2);
});

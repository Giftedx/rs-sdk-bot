// The knife reset in the essence mine: the stand tile beside the rock and the cut sent in the tick after each essence.
import { expect, test } from 'bun:test';
import { essenceKnifeStand, essenceRockFootprintDist, mineEssenceBatch } from '../src/gather/mining';

test('essenceKnifeStand picks a side tile beside the 5x5 footprint, never a corner', () => {
    const rock = { x: 2891, z: 4847 };
    for (const p of [
        { x: 2880, z: 4849 },
        { x: 2900, z: 4849 },
        { x: 2893, z: 4840 },
        { x: 2893, z: 4860 },
        { x: 2880, z: 4835 },
        { x: 2905, z: 4860 },
        { x: 2890, z: 4846 },
    ]) {
        const t = essenceKnifeStand(rock, p);
        expect(essenceRockFootprintDist(rock, t)).toBe(1);
        const sideX = t.x >= rock.x && t.x <= rock.x + 4;
        const sideZ = t.z >= rock.z && t.z <= rock.z + 4;
        expect(sideX || sideZ).toBe(true);
    }
    expect(essenceKnifeStand(rock, { x: 2880, z: 4849 })).toEqual({ x: 2890, z: 4849 });
    expect(essenceKnifeStand(rock, { x: 2893, z: 4860 })).toEqual({ x: 2893, z: 4852 });
    // Diagonal: the longer axis decides the side.
    expect(essenceKnifeStand(rock, { x: 2880, z: 4835 })).toEqual({ x: 2891, z: 4846 });
});

// A server stand-in for the 3-tick knife cycle: an essence comes 3 ticks after each click, so a click must follow each essence.
async function knifeRun() {
    let tick = 0;
    let held = 0;
    let rollAt = Infinity;
    const clicks: number[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        sdk: { getState: () => ({ player: { worldX: 2890, worldZ: 4849, level: 0 }, dialog: { isOpen: false }, modalOpen: false }) },
    };
    const timer = setInterval(() => {
        tick++;
        if (tick === rollAt) {
            held++;
            rollAt = Infinity;
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    try {
        await mineEssenceBatch(s, {
            count: () => held,
            full: () => held >= 5,
            stop: () => tick > 200,
            busy: () => false,
            click: async () => {
                clicks.push(tick);
                rollAt = tick + 3;
            },
            gain: () => {},
            knife: true,
        });
    } finally {
        clearInterval(timer);
    }
    return { clicks, tick };
}

test('mineEssenceBatch knife mode sends the cut and click in the tick of each essence', async () => {
    const { clicks, tick } = await knifeRun();
    expect(clicks.length).toBe(5);
    for (let i = 1; i < clicks.length; i++) expect(clicks[i]! - clicks[i - 1]!).toBe(3);
    expect(tick - clicks[0]!).toBe(15);
});

test('mineEssenceBatch knife mode re-sends after 5 ticks with no essence', async () => {
    let tick = 0;
    const clicks: number[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        sdk: { getState: () => ({ player: { worldX: 2890, worldZ: 4849, level: 0 }, dialog: { isOpen: false }, modalOpen: false }) },
    };
    const timer = setInterval(() => {
        tick++;
        for (const cb of [...listeners]) cb();
    }, 1);
    try {
        await mineEssenceBatch(s, {
            count: () => 0,
            full: () => false,
            stop: () => tick >= 12,
            busy: () => false,
            click: async () => {
                clicks.push(tick);
            },
            gain: () => {},
            knife: true,
        });
    } finally {
        clearInterval(timer);
    }
    expect(clicks).toEqual([0, 5, 10]);
});

import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../../packages/core/src/loot';
import { impExit, nextBead, takeBead } from './strict-imp-beads';

test('the Ardougne Attack finish heads for the ship only with both fares', () => {
    const east = { x: 2625, z: 3217 };
    expect(impExit(east, 99, 60)).toEqual({ x: 2679, z: 3275, level: 0 });
    expect(impExit(east, 99, 1125, 'bank')).toEqual({ x: 2655, z: 3283, level: 0 });
    expect(impExit(east, 99, 59)).toEqual({ x: 2655, z: 3283, level: 0 });
    expect(impExit(east, 0, 60)).toBeUndefined();
    expect(impExit({ x: 3009, z: 3307 }, 99, 60)).toBeUndefined();
});

const red = { id: 1470, x: 2625, z: 3217, name: 'Red bead', distance: 1, count: 1, reachable: true };
function scene(piles = [red], gainAt = Infinity) {
    let tick = 0;
    const inventory: { id: number; count: number }[] = [];
    const groundItems = [...piles];
    const state = { player: { worldX: 2624, worldZ: 3217, level: 0 }, groundItems, inventory };
    const s = {
        sdk: { getState: () => state, getInventory: () => inventory },
        tick: () => tick,
        direct: async () => ({ success: true }),
        onTick(cb: () => void) {
            let running = true;
            const advance = () => {
                if (!running) return;
                if (++tick === gainAt) inventory.push({ id: red.id, count: 1 });
                cb();
                queueMicrotask(advance);
            };
            queueMicrotask(advance);
            return () => { running = false; };
        },
    } as unknown as Session;
    return { s, state, advance: (n: number) => { tick += n; }, skipped: new Map<string, number>() };
}

test('nearest needed bead only, within reach and with room', () => {
    const { s, state, skipped } = scene([{ ...red, distance: 4, x: 2628 }, { ...red, id: 1472, distance: 0 },
        { ...red, distance: 0, reachable: false }, red]);
    expect(nextBead(s, [red.id], skipped)).toBe(red);
    state.inventory.push(...Array(28).fill({ id: 1, count: 1 }));
    expect(nextBead(s, [red.id], skipped)).toBeUndefined();
});

test('strict account ignores an unowned bead before changing course', () => {
    const { s, skipped } = scene();
    const { stop } = attachOwnKillLootGuard(s);
    try {
        expect(nextBead(s, [red.id], skipped)).toBeUndefined();
    } finally { stop(); }
});

test('a failed single pile stays on cooldown, other tiles remain eligible', async () => {
    const { s, state, skipped, advance } = scene();
    await takeBead(s, nextBead(s, [red.id], skipped)!, skipped, 20);
    expect(s.tick()).toBe(4);
    expect(nextBead(s, [red.id], skipped)).toBeUndefined();
    const other = { ...red, x: 2627, distance: 3 };
    state.groundItems.push(other);
    advance(11);
    expect(nextBead(s, [red.id], skipped)).toBe(other);
    advance(1);
    expect(nextBead(s, [red.id], skipped)).toBe(red);
});

test('inventory receipt ends the wait, missing receipt respects the stage deadline', async () => {
    for (const gain of [1, Infinity]) {
        const { s, skipped } = scene([red], gain);
        await takeBead(s, nextBead(s, [red.id], skipped)!, skipped, 2);
        expect(s.tick()).toBe(Math.min(gain, 2));
        expect(skipped.size).toBe(gain === 1 ? 0 : 1);
    }
});

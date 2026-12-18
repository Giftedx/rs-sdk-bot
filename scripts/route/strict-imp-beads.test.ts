import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../../packages/core/src/loot';
import { IMP_EMPTY_WALKS, IMP_RESPAWN_TICKS, impExit, impOfflineAsk, nextBead, takeBead } from './strict-imp-beads';
import { RESPAWN_MARGIN_TICKS } from '../../packages/core/src/wait-offline';

test('an empty imp camp waits logged out for its last respawn while the runner has reruns', () => {
    const base = { tick: 1000, spawns: 7, emptyWalks: 0, rerunsLeft: 5, alive: 0 };
    const all = [930, 940, 950, 960, 970, 980, 990];
    // Every spawn has a kill not back yet: wait for the last kill's imp.
    expect(impOfflineAsk({ ...base, deaths: all })).toBe(`wait_offline=${990 + IMP_RESPAWN_TICKS + RESPAWN_MARGIN_TICKS - 1000}`);
    // An imp of the camp lives: hunt on until the walks find no imp.
    expect(impOfflineAsk({ ...base, deaths: all.slice(1) })).toBeNull();
    expect(impOfflineAsk({ ...base, deaths: all.slice(1), emptyWalks: IMP_EMPTY_WALKS })).toBe('wait_offline=92');
    // Two imps may still live out of sight: five kills not back yet empty the camp.
    expect(impOfflineAsk({ ...base, deaths: all.slice(2), alive: 2 })).toBe('wait_offline=92');
    expect(impOfflineAsk({ ...base, deaths: all.slice(3), alive: 2 })).toBeNull();
    // A kill older than the respawn is back: it does not count.
    expect(impOfflineAsk({ ...base, deaths: [800, ...all.slice(1)] })).toBeNull();
    // The first imp is due back within a rerun's cost: wait logged in.
    expect(impOfflineAsk({ ...base, deaths: [905, ...all.slice(1)] })).toBeNull();
    // No kill this run (a rerun that found no imp yet), no reruns left, or no runner: hunt on logged in.
    expect(impOfflineAsk({ ...base, deaths: [], emptyWalks: 9 })).toBeNull();
    expect(impOfflineAsk({ ...base, deaths: all, rerunsLeft: 0 })).toBeNull();
    // The combat logout lock holds: a logout now would stand idle, so the hunt goes on.
    expect(impOfflineAsk({ ...base, deaths: all, locked: true })).toBeNull();
});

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

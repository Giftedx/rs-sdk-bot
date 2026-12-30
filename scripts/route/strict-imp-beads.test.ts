import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../../packages/core/src/loot';
import { closerImp, IMP_DEATH_TICKS, ImpWatch, impAttackAction, impDown, impExit, nextBead, settleDeaths, takeBead } from './strict-imp-beads';

test('the hunt attacks an imp with one interaction, so the server follows it when it moves or teleports', () => {
    const imp = { index: 41, optionsWithIndex: [{ text: 'Examine', opIndex: 5 }, { text: 'Attack', opIndex: 2 }] };
    expect(impAttackAction(imp)).toEqual({ type: 'interactNpc', npcIndex: 41, optionIndex: 2, reason: 'SDK' });
    expect(impAttackAction({ index: 41, optionsWithIndex: [{ text: 'Examine', opIndex: 5 }] })).toBeUndefined();
});

test('an imp at 0 hitpoints is dead before the server removes it', () => {
    expect(impDown({ hp: 0, maxHp: 8 })).toBe(true);
    expect(impDown({ hp: 3, maxHp: 8 })).toBe(false);
    // Hitpoints the server has not revealed yet are no death.
    expect(impDown({ hp: null, maxHp: null })).toBe(false);
    expect(impDown({ hp: 0, maxHp: null })).toBe(false);
});

test('a dead imp counts as a kill when it leaves the scene, or after its death animation at most', () => {
    const dying = new Map([[7, 100], [9, 100]]);
    expect(settleDeaths(dying, new Set([7, 9]), 103)).toBe(0);
    expect(settleDeaths(dying, new Set([9]), 103)).toBe(1);
    expect([...dying.keys()]).toEqual([9]);
    expect(settleDeaths(dying, new Set([9]), 100 + IMP_DEATH_TICKS)).toBe(1);
    expect(dying.size).toBe(0);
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

test('the hunt goes to the tile where a dead imp comes back, for each imp after the first respawn in view', () => {
    // East Ardougne: the server numbers the imps in the order of the spawns (live WeeHaggis 3537 to 3545, 71 ticks).
    const spawns = [[2625, 3203], [2625, 3217], [2629, 3233], [2630, 3210]].map(([x, z]) => ({ x: x!, z: z! }));
    const watch = new ImpWatch(spawns), here = { x: 2622, z: 3212 };
    const imp = (index: number, x: number, z: number, hp: number | null = null) => ({ index, x, z, hp, maxHp: hp === null ? null : 8 });
    watch.observe([imp(3538, 2620, 3212, 0)], here, 100);
    watch.observe([imp(3540, 2621, 3213, 0)], here, 120);
    expect(watch.next(here, 125)).toBeUndefined(); // No spawn tile is known yet.
    watch.observe([imp(3538, 2625, 3217)], here, 171);
    expect(watch.home(3540)).toEqual(spawns[3]);
    // 3538 stands in the view and comes first; without it, 3540 comes back at 120 + 71.
    watch.observe([], here, 172);
    expect(watch.next(here, 173)).toEqual({ ...spawns[3]!, index: 3540, ready: 191 });
    // An imp that left the view alive is worth a walk for a short time.
    watch.observe([imp(3539, 2636, 3212)], here, 174);
    watch.observe([], here, 175);
    expect(watch.next(here, 175)).toEqual({ x: 2636, z: 3212, index: 3539, ready: 175 });
    watch.skip(3539, 175);
    expect(watch.next(here, 176)?.index).toBe(3540);
    watch.observe([], here, 240);
    expect(watch.next(here, 240)).toEqual({ ...spawns[3]!, index: 3540, ready: 191 });
});

test('a chase changes to a clearly closer imp, but never leaves a fight', () => {
    expect(closerImp({ distance: 12 }, { distance: 3 })).toBe(true);
    expect(closerImp({ distance: 5 }, { distance: 3 })).toBe(false);
    expect(closerImp({ distance: 12, inCombat: true }, { distance: 3 })).toBe(false);
    expect(closerImp({ distance: 12 }, undefined)).toBe(false);
});

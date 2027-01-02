import { expect, test } from 'bun:test';
import { guardDodge, guardNearTrapdoor, ATOLL_GUARD_CAMP } from './atoll-guards';

test('even a roaming guard can draw a melee attack into the trapdoor room', () => {
    expect(guardNearTrapdoor(2802, 2787)).toBe(true);
    expect(guardNearTrapdoor(2800, 2787)).toBe(true);
    expect(guardNearTrapdoor(2799, 2787)).toBe(false);
    expect(guardNearTrapdoor(2798, 2787)).toBe(false);
    expect(guardNearTrapdoor(2802, 2790)).toBe(false);
});

test('players can cross a roaming guard or spider to pray, but cannot cross a trapdoor guard', () => {
    const player = { worldX: 2798, worldZ: 2792 };
    const npc = { index: 1, id: 1459, x: 2798, z: 2793, size: 2 };
    const dodge = guardDodge({
        client: { mapBuildBaseX: 2750, mapBuildBaseZ: 2750, collision: [{ flags: new Int32Array(104 * 104) }] },
        sdk: { getState: () => ({ player, nearbyNpcs: [npc] }) },
    } as unknown as Parameters<typeof guardDodge>[0]);
    expect(dodge.toStatue()).toEqual({ x: 2798, z: 2793 });
    npc.id = 1473;
    expect(dodge.toStatue()).toEqual({ x: 2798, z: 2793 });
    npc.id = 1460;
    expect(dodge.toStatue()).not.toEqual({ x: 2798, z: 2793 });
    expect(ATOLL_GUARD_CAMP.ids).not.toContain(1460);
});
import { ATOLL_MIN_TASK, ATOLL_STATUE, atollGuardsPay, GREEGREE, inAtollVillage, MSPEAK_AMULET, prayAtAtollStatue, statueDue, statueStep, type AtollGuardsInput } from './atoll-guards';

test('prefer the statue between kills and never loop at the lowest full Prayer level', () => {
    expect(statueDue(40, 81, false)).toBe(true);
    expect(statueDue(60, 81, false)).toBe(true);
    expect(statueDue(78, 81, false)).toBe(false);
    expect(statueDue(40, 81, true)).toBe(false);
    expect(statueDue(20, 81, true)).toBe(true);
    expect(statueDue(43, 43, false)).toBe(false);
});

const ready: AtollGuardsInput = { trip: true, questDone: true, owns: id => id === GREEGREE || id === MSPEAK_AMULET, level: () => 99, casts: 20, left: 30 };

test('the guards need the trip, the quest, both items, the levels, the runes and a task that pays', () => {
    expect(atollGuardsPay(ready)).toBe(true);
    // A long assignment still pays on paper after a stall. Finish it on Karamja before considering the guards again.
    expect(atollGuardsPay({ ...ready, left: 16, stalled: true })).toBe(false);
    expect(atollGuardsPay({ ...ready, left: 16, stalled: false })).toBe(true);
    const short: Partial<AtollGuardsInput>[] = [{ trip: false }, { questDone: false }, { owns: id => id === MSPEAK_AMULET }, { casts: 3 }, { left: ATOLL_MIN_TASK - 1 },
        { level: skill => skill === 'Prayer' ? 42 : 99 }, { level: skill => skill === 'Hitpoints' ? 89 : 99 }, { level: skill => skill === 'Magic' ? 30 : 99 }];
    for (const change of short) expect(atollGuardsPay({ ...ready, ...change })).toBe(false);
});

test('the village holds the temple and not the landing', () => {
    expect(inAtollVillage({ worldX: 2797, worldZ: 2793, level: 0 })).toBe(true);
    expect(inAtollVillage({ worldX: 2801, worldZ: 2707, level: 0 })).toBe(false);
    expect(inAtollVillage(undefined)).toBe(false);
});

test('a blocked tile south of the statue does not delay the prayer request', async () => {
    let prayerPoints = 14;
    const requests: number[][] = [];
    const s = {
        tick: () => 997,
        sdk: {
            getState: () => ({ prayers: { prayerPoints } }),
            sendInteractLoc: async (...args: number[]) => { requests.push(args); prayerPoints = 81; },
        },
    } as unknown as Parameters<typeof prayAtAtollStatue>[0];
    await prayAtAtollStatue(s, () => false, () => undefined);
    expect(requests).toEqual([[ATOLL_STATUE.x, ATOLL_STATUE.z, ATOLL_STATUE.id, 1]]);
});

test('two guards across the south side leave a path to the east side of the statue', () => {
    const free = (x: number, z: number, dx: number, dz: number) =>
        !(x + dx >= 2795 && x + dx <= 2798 && z + dz >= 2792 && z + dz <= 2795);
    let me = { x: 2800, z: 2783 };
    for (let i = 0; i < 12; i++) {
        const step = statueStep(me, free)!;
        expect(Math.max(Math.abs(step.x - me.x), Math.abs(step.z - me.z))).toBeLessThanOrEqual(1);
        expect(free(step.x, step.z, 0, 0)).toBe(true);
        me = step;
    }
    expect(me).toEqual({ x: 2799, z: 2794 });
});

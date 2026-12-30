import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../../packages/core/src/loot';
import { BEAD_REACH, beadFirst, chooseImp, fightStalled, IMP_BACK_TICKS, IMP_DEATH_TICKS, IMP_KILL_XP, ImpMemory, spawnRun, impAttackAction, impDown, impExit, nextBead, rankImps, settleDeaths, SWITCH_TICKS, takeBead } from './strict-imp-beads';

test('the hunt attacks an imp with one interaction, so the server follows it when it moves or teleports', () => {
    const imp = { index: 41, optionsWithIndex: [{ text: 'Examine', opIndex: 5 }, { text: 'Attack', opIndex: 2 }] };
    expect(impAttackAction(imp)).toEqual({ type: 'interactNpc', npcIndex: 41, optionIndex: 2, reason: 'SDK' });
    expect(impAttackAction({ index: 41, optionsWithIndex: [{ text: 'Examine', opIndex: 5 }] })).toBeUndefined();
});

// The nine imps of the Ardougne camp in the order of maps/m41_50.jm2, whose indices follow that order (tick records of
// hosted run 52682246344: 3639 to 3647, live Haggisnt: 3537 to 3545).
const CAMP = [[2625, 3203], [2625, 3217], [2629, 3233], [2630, 3210], [2632, 3202], [2633, 3222], [2633, 3243], [2639, 3206], [2639, 3230]]
    .map(([x, z], i) => ({ x: x!, z: z!, src: `maps/m41_50.jm2:${5331 + i}` }));

test('the hunt goes on with the imp that a hit teleported away, and leaves the imps of other players', () => {
    const own = { index: 3, distance: 13, inCombat: true }, free = { index: 5, distance: 6, inCombat: false }, other = { index: 7, distance: 1, inCombat: true };
    expect(chooseImp([own, free, other], { own: 3 })).toBe(own);
    expect(chooseImp([own, free, other])).toBe(free);
    expect(chooseImp([other])).toBeUndefined();
    // Eight hitpoints at 4 XP each and the server's rate: each kill in the records gives 800.
    expect(IMP_KILL_XP).toBe(800);
});

test('a standing account clicks again after a teleport at once, and beside an imp only when no swing comes', () => {
    expect(fightStalled(12, 1, 1)).toBe(true);
    expect(fightStalled(12, 0, 0)).toBe(false);
    expect(fightStalled(1, 4, 9)).toBe(false);
    expect(fightStalled(1, 6, 9)).toBe(true);
});

test('an imp that got no blow on the arrival gets a new click each tick, because the server refused the attack', () => {
    // Hosted run 52704165973 seed 122: the account stood ticks 76 to 83 beside a free imp. The imp that it had hit in tick 72
    // had teleported away, and the server refuses a new fight for 8 ticks.
    expect(fightStalled(1, 1, 3, false)).toBe(true);
    expect(fightStalled(1, 0, 3, false)).toBe(false);
});

test('the hunt takes the imp with the shortest walk round the walls, and of two alike the one beside another imp', () => {
    const fenced = { index: 1, distance: 6, x: 2631, z: 3217 }, open = { index: 2, distance: 9, x: 2616, z: 3217 };
    const walk = (to: { x: number }) => (to.x === 2631 ? 30 : 9);
    expect(chooseImp([fenced, open])).toBe(fenced);
    expect(chooseImp([fenced, open], { steps: walk })).toBe(open);
    const lone = { index: 3, distance: 8, x: 2617, z: 3225 }, first = { index: 4, distance: 8, x: 2633, z: 3217 }, second = { index: 5, distance: 11, x: 2636, z: 3217 };
    expect(chooseImp([lone, first, second])).toBe(first);
});

test('while the last fight holds the account, a near free imp is worth no more than the end of that', () => {
    const own = { index: 3, distance: 12, x: 2637, z: 3217, inCombat: true }, near = { index: 5, distance: 4, x: 2621, z: 3217 };
    expect(chooseImp([own, near], { own: 3 })).toBe(own);
    const ranked = rankImps([near], { lock: 7 });
    expect(ranked[0]!.ticks - rankImps([near])[0]!.ticks).toBe(5);
    expect(SWITCH_TICKS).toBeGreaterThan(0);
});

test('a needed bead that falls while the account walks to its next imp is in reach', () => {
    // Hosted probe 52691292303 seed 17: a red bead fell 9 tiles behind the account, which went on to an imp and came back
    // when its own kill was too old for the loot guard.
    const behind = { ...red, x: 2608, distance: 16 }, far = { ...red, x: 2603, distance: BEAD_REACH + 1 };
    expect(nextBead(scene([behind]).s, [red.id], new Map())).toBe(behind);
    expect(nextBead(scene([far]).s, [red.id], new Map())).toBeUndefined();
});

test('the spawns of a camp are the lines that follow each other in its map file', () => {
    const far = { x: 2606, z: 3126, src: 'maps/m40_48.jm2:77' }, gap = { x: 2640, z: 3240, src: 'maps/m41_50.jm2:5341' };
    expect(spawnRun([far, gap, ...CAMP].reverse(), CAMP[1]!, 30)).toEqual(CAMP);
    expect(spawnRun([{ x: 2625, z: 3217 }], { x: 2625, z: 3217 }, 30)).toEqual([]);
});

test('the memory sends the account to the next life of a dead imp, and learns the delay of the server', () => {
    const memory = new ImpMemory(CAMP), at = (i: number, dead = false) => ({ index: 3537 + i, x: CAMP[i]!.x, z: CAMP[i]!.z, dead });
    const south = { x: 2628, z: 3204 };
    memory.look(10, south, [at(0), at(4)]);
    expect(memory.spawnOf(3537)).toBeUndefined();
    memory.look(20, { x: 2636, z: 3232 }, [at(8)]);
    expect(memory.spawnOf(3539)).toEqual(CAMP[2]!);
    memory.look(30, south, [at(0, true)]);
    memory.look(99, south, [at(0)]);
    expect(memory.backTicks).toBe(69);
    expect(IMP_BACK_TICKS).toBe(99);
    // All die again, and all spawns were just looked at: the account waits for the one beside it.
    for (const n of CAMP.map((_, i) => at(i, true))) memory.look(200, n, [n]);
    memory.look(260, south, []);
    expect(memory.next(260, south)).toMatchObject({ x: 2625, z: 3203 });
});

test('the memory walks to an imp that left the view, until its last tile is seen empty', () => {
    const memory = new ImpMemory(CAMP), me = { x: 2625, z: 3217 };
    CAMP.forEach((s, i) => memory.look(5, s, [{ index: 40 + i, x: s.x, z: s.z, dead: true }]));
    memory.look(10, me, [{ index: 46, x: 2612, z: 3230, dead: false }]);
    expect(memory.next(11, me)).toMatchObject({ x: 2612, z: 3230 });
    memory.look(16, { x: 2616, z: 3226 }, []);
    expect(memory.next(16, { x: 2616, z: 3226 })).not.toMatchObject({ x: 2612, z: 3230 });
    // An imp behind a fence is no target.
    memory.look(17, me, [{ index: 46, x: 2612, z: 3212, dead: false, shut: true }]);
    expect(memory.next(18, me)).not.toMatchObject({ x: 2612, z: 3212 });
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

test('a needed bead comes before a walk to an imp, and ends a fight only before the bead leaves the view', () => {
    expect(beadFirst(undefined, 12)).toBe(false);
    expect(beadFirst({ distance: 9 }, 6)).toBe(true);
    // Hosted run 52691955905, seed 15: the red bead lay 9 tiles away, the imp fled to the west, and at 16 tiles the bead
    // left the list. The account passed it later at 2 tiles and took none for 490 ticks more.
    expect(beadFirst({ distance: 9 }, 1)).toBe(false);
    expect(beadFirst({ distance: 12 }, 2)).toBe(true);
});

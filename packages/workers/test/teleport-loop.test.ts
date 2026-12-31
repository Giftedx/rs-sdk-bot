import { describe, expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { packReady } from '../../../scripts/route/rc-body-loop';
import { lawTalismanSource, airBatchEssence, airTalismanSpent, bodyBatchEssence, laterBatchEssence, lawBatchEssence, lawTopUp, loopAltar, loopLaws, lowBatchEssence, runTeleportLoop, tripRunes } from '../src/runecraft/teleport-loop';

const goal = xpForLevel(99);

describe('Runecraft teleport loop', () => {
    test('the trips are Air below 20 and Body from 20', () => {
        expect([1, 19, 20, 99].map(l => loopAltar(l).name)).toEqual(['air', 'air', 'body', 'body']);
    });
    test('three laws pay a trip of 4,500 XP', () => {
        expect(loopLaws(goal - 4_500, goal)).toBe(3);
        expect(loopLaws(goal - 4_501, goal)).toBe(6);
        expect(loopLaws(goal, goal)).toBe(0);
    });
    test('a staff of water pays the water runes', () => {
        expect(tripRunes(false)).toEqual({ 563: 3, 556: 3, 555: 3 });
        expect(tripRunes(true)).toEqual({ 563: 3, 556: 3 });
    });
    test('an air batch gives the air runes of every trip that is left', () => {
        // Level 87 crafts 8 air runes from one essence. 117 trips take 351.
        expect(airBatchEssence(goal - 115 * 4_500, 87, 2)).toBe(Math.ceil((351 - 2) / 8));
        expect(airBatchEssence(goal - 4_500, 98, 9)).toBe(0);
    });
    test('the air talisman stays while the air runes do not cover the trips that are left', () => {
        const xp = goal - 100 * 4_500;
        expect(airTalismanSpent(xp, 80, 306)).toBe(true);
        expect(airTalismanSpent(xp, 80, 300)).toBe(false);
        expect(airTalismanSpent(xp, 19, 9_999)).toBe(false);
    });
    test('with no laws a bank batch reaches the next altar', () => {
        for (const [from, to, xp] of [[1, 20, 125], [20, 54, 187.5]] as const) {
            const n = lowBatchEssence(xpForLevel(from));
            expect(xpForLevel(from) + n * xp).toBeGreaterThanOrEqual(xpForLevel(to));
            expect(xpForLevel(from) + (n - 1) * xp).toBeLessThan(xpForLevel(to));
        }
    });
    test('with no Law altar one body batch reaches the goal, and it ends below the XP of the lamps', () => {
        const early = goal - 500_000, xp = 121_000, n = bodyBatchEssence(xp, early);
        expect(xp + n * 187.5).toBeGreaterThanOrEqual(early);
        expect(xp + (n - 1) * 187.5).toBeLessThan(early);
        expect(bodyBatchEssence(early, early)).toBe(0);
        expect(bodyBatchEssence(0, early)).toBe(lowBatchEssence(0) + bodyBatchEssence(xpForLevel(20), early));
    });
    test('one stay at the essence bank mines for the body batch and the law batch', () => {
        const low = lowBatchEssence(xpForLevel(20)), law = lawBatchEssence(xpForLevel(54), 0, goal, 100);
        expect(laterBatchEssence(2_875, 100)).toBe(low + law);
        expect(laterBatchEssence(xpForLevel(20), 100)).toBe(law);
        expect(laterBatchEssence(xpForLevel(54), 100)).toBe(0);
    });
    test('a loop with laws for its own trips makes the kept laws only when a batch pays its way', () => {
        const xp = 193_500, own = loopLaws(xp, goal);
        expect(lawTopUp(xp, own, 100)).toBe(true);
        expect(lawTopUp(xp, own + 100, 100)).toBe(false);
        expect(lawTopUp(xp, own + 60, 100)).toBe(false);
        expect(lawTopUp(xp, own, 0)).toBe(false);
        expect(lawTopUp(goal, 0, 100)).toBe(false);
        expect(lawTopUp(xpForLevel(54) - 1, 0, 100)).toBe(false);
    });
    test('a law batch pays every later trip, and none runs below 54 or with enough laws', () => {
        expect(lawBatchEssence(xpForLevel(54) - 1, 0)).toBe(0);
        expect(lawBatchEssence(goal - 9_000, 6)).toBe(0);
        for (const xp of [xpForLevel(54), 400_000, 900_000, goal - 9_000]) for (const laws of [0, 2, 40]) {
            const essence = lawBatchEssence(xp, laws);
            if (laws >= loopLaws(xp, goal)) { expect(essence).toBe(0); continue; }
            expect(essence % 25).toBe(0);
            expect(laws + essence * 24 / 25).toBeGreaterThanOrEqual(loopLaws(xp + essence * 237.5, goal));
        }
        expect(lawBatchEssence(xpForLevel(54), 0)).toBe(575);
        expect(lawBatchEssence(xpForLevel(54), 0, goal, 100)).toBe(675);
        // XP that lamps give after the loop needs no trip and no law.
        const early = goal - 500_000;
        expect(lawBatchEssence(xpForLevel(54), 0, early, 100)).toBeLessThan(675 - 250);
        expect(laterBatchEssence(xpForLevel(20), 100, early)).toBe(lawBatchEssence(xpForLevel(54), 0, early, 100));
        expect(lawBatchEssence(early, 0, early)).toBe(0);
        expect(lawTopUp(early, 0, 100, early)).toBe(false);
        // At the goal the XP is worth nothing: 64 laws and the six of the way take 75 essence at 24 laws a trip of 25.
        expect(lawBatchEssence(goal, 40, goal, 104)).toBe(75);
        expect(lawBatchEssence(goal + 500_000, 40, goal, 104)).toBe(75);
        expect(lawBatchEssence(goal, 104, goal, 104)).toBe(0);
        // A stock at Runecraft 54 has its own XP as the goal, so it holds nothing for the training.
        expect(lawBatchEssence(xpForLevel(54), 40, xpForLevel(54), 104)).toBe(75);
        expect(lawBatchEssence(xpForLevel(54), 40, undefined, 104)).toBeGreaterThan(600);
        // The laws that a row buys to reach the Law altar.
        expect(loopLaws(0, xpForLevel(54))).toBe(30);
    });
});

const play = async (laws: number, maxTrips?: number, goalXp?: number, from?: { xp: number; airs: number }) => {
    let tick = 0, essence = 24, xp = from?.xp ?? 0;
    const casts: string[] = [], drops: number[] = [];
    const session = {
        name: 'loop-test', ended: new Promise(() => {}), tick: () => tick,
        onTick(callback: () => void) {
            let active = true;
            const step = () => { if (active) { tick++; callback(); queueMicrotask(step); } };
            queueMicrotask(step);
            return () => { active = false; };
        },
        sdk: {
            getState: () => ({ player: { worldX: 2843, worldZ: 4832, level: 0 } }),
            getInventory: () => [{ id: 563, count: laws, slot: 0 }, { id: 556, count: from?.airs ?? 640, slot: 1 }, ...Array.from({ length: essence }, (_, i) => ({ id: 1436, count: 1, slot: 2 + i })), ...(from ? [{ id: 1438, count: 1, slot: 27 }] : [])],
            getEquipment: () => [{ id: 1383 }],
            getSkill: () => (xp >= xpForLevel(20) ? { baseLevel: 20, level: 20 } : { baseLevel: 1, level: 1 }), getSkillXp: () => xp,
            findNearbyLoc: () => ({ id: 2478, x: 2843, z: 4833, optionsWithIndex: [{ text: 'Craft-rune', opIndex: 1 }] }),
            sendInteractLoc: async () => { xp += essence * 125; essence = 0; return { success: true }; },
            sendDropItem: async (slot: number) => { drops.push(slot); return { success: true }; },
        },
        direct: async (a: { type: string }) => { casts.push(a.type); return { success: true }; },
    } as any;
    return { result: await runTeleportLoop(session, 99, { cap: 500, maxTrips, goalXp }), casts, drops };
};

test('a trip that spends the last laws ends with no teleport runes and casts nothing', async () => {
    for (const laws of [0, 2]) {
        const { result, casts } = await play(laws);
        expect(result).toMatchObject({ ok: false, trips: 1, xp: 3_000, failure: 'no teleport runes' });
        expect(casts).toHaveLength(0);
    }
    expect((await play(3)).casts.length).toBeGreaterThan(0);
    // The last trip of a limit needs no runes for another one. It still goes back to Ardougne when it can.
    expect(await play(0, 1)).toMatchObject({ result: { ok: true, trips: 1 }, casts: [] });
    expect((await play(2, 1)).casts.length).toBeGreaterThan(0);
    // An XP goal below the level ends the loop at the altar, with laws for more trips in the pack.
    expect(await play(9, undefined, 3_000)).toMatchObject({ result: { ok: true, trips: 1, xp: 3_000 }, casts: [] });
});

test('the air talisman stays for an air batch when lamps shorten the loop, because the lamps can fail', async () => {
    const early = goal - 500_000, from = xpForLevel(20) - 100;
    // 380 air runes cover the trips up to the lamps, but not those up to 99.
    expect((await play(9, undefined, early, { xp: from, airs: 380 })).drops).not.toContain(27);
    expect((await play(9, undefined, early, { xp: from, airs: 700 })).drops).toContain(27);
});

test('a cast that the server drops goes out again after 5 ticks, and a paid one goes out once', async () => {
    const { castUntilLanded } = await import('../../core/src/teleport-cast');
    const play = async (drops: number) => {
        let tick = 0, laws = 3, landing = Infinity;
        const casts: number[] = [];
        const session = {
            tick: () => tick,
            onTick(callback: () => void) {
                let active = true;
                const step = () => { if (active) { tick++; callback(); queueMicrotask(step); } };
                queueMicrotask(step);
                return () => { active = false; };
            },
            sdk: { getState: () => ({}), getInventory: () => [{ id: 563, count: laws, slot: 0 }] },
            direct: async () => {
                casts.push(tick);
                if (casts.length > drops) { laws--; landing = tick + 4; }
                return { success: true };
            },
        } as any;
        return { landed: await castUntilLanded(session, 'magic:varrock_teleport', () => tick >= landing), casts, laws };
    };
    const once = await play(0), again = await play(1), never = await play(9);
    expect(once).toMatchObject({ landed: true, laws: 2 });
    expect(once.casts).toHaveLength(1);
    expect(again).toMatchObject({ landed: true, laws: 2 });
    expect(again.casts).toHaveLength(2);
    expect(again.casts[1]! - again.casts[0]!).toBeLessThan(8);
    expect(never).toMatchObject({ landed: false, laws: 3 });
    expect(never.casts).toHaveLength(3);
});

test('a law batch without its talisman asks Dunstan for another after Troll Stronghold', () => {
    expect(lawTalismanSource(1, false)).toBe('bank');
    expect(lawTalismanSource(0, true)).toBe('dunstan');
    // Before the quest Dunstan has none to give (death_smithy.rs2:108), so the batch still stops with its reason.
    expect(lawTalismanSource(0, false)).toBe('none');
});

describe('a start of the loop in the essence mine', () => {
    const at = (pack: [number, number][], worn: number[] = [], [x, z] = [2890, 4847]) => packReady({ sdk: {
        getState: () => ({ player: { worldX: x, worldZ: z, level: 0 } }),
        getInventory: () => pack.map(([id, count], slot) => ({ id, count, slot })), getEquipment: () => worn.map(id => ({ id })),
        getSkill: () => ({ baseLevel: 70, level: 70 }),
    } } as any);
    const RUNES: [number, number][] = [[563, 27], [556, 300], [1446, 1]];
    test('a death in a batch from the bank leaves a pickaxe and essence, and the run goes to the bank', () => {
        expect(at([[1275, 1], [1436, 1], [1436, 1]])).toBe(false);
        expect(at([...RUNES, [1436, 1]], [1383])).toBe(false);
        expect(at([[1275, 1], [563, 2], [556, 300], [1446, 1]], [1383])).toBe(false);
    });
    test('a trip of the loop goes on in the mine, also with other items in the pack', () => {
        expect(at([...RUNES, [1275, 1], [882, 25]], [1383])).toBe(true);
        expect(at([...RUNES, [555, 9]], [1275])).toBe(true);
    });
});

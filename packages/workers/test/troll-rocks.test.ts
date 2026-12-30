import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { initPathfinding } from '../../../vendor/rs-sdk/sdk/pathfinding';
import * as rsmod from '../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';
import { trollAttackDelay } from '../src/quest/helpers';
import { ARRG_LEAVE_HP, arrgPlan, TROLL_BERRY_STAND, TROLL_DAD_ARENA, TROLL_TWIG_STAND, trollLocationStep, trollMeleeWeaponId, trollMissingTargetAction, trollPickpocketOp, trollPickpocketStandTile, unlockTrollCell } from '../src/quest/troll-rocks';
import { wornKitPlan } from '../src/quest/sweep-plan';

test('Godric unlock cannot finish Eadgar while the second key is still in the pack', async () => {
    const keys = new Set([3136, 3137]);
    const q = { has: (key: number) => keys.has(key), st: () => ({ gameMessages: [{ type: 0, tick: 710, text: 'You unlock the cell door.' }] }) };
    const clicked: number[] = [];
    const op: ReturnType<typeof trollLocationStep> = async (_, door, done) => {
        if (done()) return;
        clicked.push(door.id);
        keys.delete(door.id === 3767 ? 3136 : 3137);
        expect(done()).toBe(true);
    };
    const eadgar = { id: 3765, x: 2832, z: 10082 };
    await unlockTrollCell(op, q, 'godric cell', { id: 3767, x: 2832, z: 10078 }, 3136);
    await unlockTrollCell(op, q, 'eadgar cell', eadgar, 3137);
    expect(clicked).toEqual([3767, 3765]);
    await expect(unlockTrollCell(op, q, 'eadgar cell', eadgar, 3137)).rejects.toThrow('Missing key');
});

test('attack on the first free tick after Dad throws the player without doubling a guard attack', () => {
    const combat = { inCombat: true, targetType: 'npc', targetIndex: 12 };
    expect(trollAttackDelay(true, { animId: 1157 }, 12, false)).toBe(2);
    expect(trollAttackDelay(true, { animId: -1 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { animId: 1157 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { combat }, 12, false)).toBe(1);
    expect(trollAttackDelay(true, { combat }, 13, false)).toBe(0);
    expect(trollAttackDelay(true, {}, 12, true)).toBe(1);
});

async function crossing(id: number, arrival: number, sends = [10], option = 1) {
    const waits: number[] = [];
    let tick = 0;
    const op = trollLocationStep({
        T: () => tick,
        step: async (_label, send) => {
            for (tick of sends) await send();
            tick = arrival;
        },
        opLoc: () => {},
        waitTicks: async n => { waits.push(n); },
    }, l => l, async () => {});
    await op('cross', { id, x: 2856, z: 3612 }, () => true, 15, 5, option);
    return waits;
}

test('rock landing leaves only the remaining locked ticks before the next input', async () => {
    for (const id of [3748, 3790, 3722]) {
        expect(await crossing(id, 12)).toEqual([3]);
        expect(await crossing(id, 14)).toEqual([1]);
        expect(await crossing(id, 15)).toEqual([]);
        expect(await crossing(id, 17)).toEqual([]);
    }
    expect(await crossing(3791, 14)).toEqual([1]);
});

test('use the latest actual send and never wait on resume, another option or an unrelated door', async () => {
    expect(await crossing(3748, 22, [10, 20])).toEqual([3]);
    expect(await crossing(3748, 12, [])).toEqual([]);
    expect(await crossing(3748, 12, [10], 2)).toEqual([]);
    expect(await crossing(3723, 12)).toEqual([]);
    expect(await crossing(3789, 12)).toEqual([]);
});

test('trollMeleeWeaponId and wornKitPlan equip best owned melee weapon for Troll Stronghold and Troll Romance', () => {
    expect(trollMeleeWeaponId((id) => (id === 1329 || id === 35 || id === 1287 ? 1 : 0), 99)).toBe(1329);
    expect(trollMeleeWeaponId((id) => (id === 1333 || id === 1329 ? 1 : 0), 30)).toBe(1329);
    expect(trollMeleeWeaponId((id) => (id === 1287 ? 1 : 0), 30)).toBe(1287);
    expect(trollMeleeWeaponId((id) => (id === 1329 ? 1 : 0), 10)).toBeUndefined();

    const bank = [{ id: 3105, count: 1 }, { id: 1329, count: 1 }, { id: 35, count: 1 }];
    for (const quest of ['troll', 'trolllove']) {
        const plan = wornKitPlan(quest, new Map([[3105, 1]]), [], bank, []);
        expect(plan.wear).toEqual([{ id: 3105, required: true }, { id: 1329, required: false }]);
        expect(plan.need.get(1329)).toBe(1);
    }
    const bare = wornKitPlan('troll', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }], []);
    expect(bare.wear).toEqual([{ id: 3105, required: true }]);

    // Attack-gated: Attack 30 picks Mithril scimitar (1329) over banked Rune scimitar (1333); Attack 10 adds no weapon.
    const atk30 = wornKitPlan('troll', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }, { id: 1333, count: 1 }, { id: 1329, count: 1 }], [], undefined, 30);
    expect(atk30.wear).toEqual([{ id: 3105, required: true }, { id: 1329, required: false }]);
    expect(atk30.need.get(1329)).toBe(1);
    expect(atk30.need.has(1333)).toBe(false);

    const atk10 = wornKitPlan('trolllove', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }, { id: 1333, count: 1 }, { id: 1329, count: 1 }], [], undefined, 10);
    expect(atk10.wear).toEqual([{ id: 3105, required: true }]);
    expect(atk10.need.has(1333)).toBe(false);
    expect(atk10.need.has(1329)).toBe(false);
});

test('trollMissingTargetAction walks into Dad arena from ARENA_IN when Dad wanders out of 15-tile viewport, and waits once at home', async () => {
    // At ARENA_IN (2897,3618), Dad's spawn (2912,3613) is 15 tiles away (viewport edge); stepping 1 tile east hides him.
    expect(trollMissingTargetAction({ worldX: 2897, worldZ: 3618 }, TROLL_DAD_ARENA)).toBe('walk');
    // Already within tol=4 of TROLL_DAD_ARENA: wait a tick instead of 0-tick spin.
    expect(trollMissingTargetAction({ worldX: 2909, worldZ: 3615 }, TROLL_DAD_ARENA)).toBe('wait');
    expect(trollMissingTargetAction({ worldX: 2897, worldZ: 3618 }, undefined)).toBe('wait');

    const src = await Bun.file(new URL('../../../scripts/generated/quest-troll.ts', import.meta.url)).text();
    expect(src).toContain("fight('dad', dad, () => q.sawText(/stop! you win/i), 400, TROLL_DAD_ARENA)");
});

test('trollPickpocketStandTile steps onto a cardinally reachable tile outside Twig/Berry 2x2 footprints and trollPickpocketOp skips awake guards', async () => {
    initPathfinding();
    // Authoritative SW tile (tileX/tileZ) differs from interpolated render center (x/z) by +1 on 2x2 NPCs.
    const twig = { x: 2833, z: 10080, tileX: 2832, tileZ: 10079, size: 2 };
    const berry = { x: 2833, z: 10084, tileX: 2832, tileZ: 10083, size: 2 };

    // West of x=2832 is behind the cell bars wall (unreached), so trollPickpocketStandTile must never pick x=2831.
    expect(rsmod.reached(0, 2831, 10079, twig.tileX, twig.tileZ, 2, 2, 1, 0, -2, 0)).toBe(false);

    // Exact s9 failure positions (50747247778): diagonal NE (2834,10081) and all 4 interior tiles of Twig's 2x2 footprint.
    for (const bad of [
        { worldX: 2834, worldZ: 10081 },
        { worldX: 2832, worldZ: 10080 },
        { worldX: 2833, worldZ: 10080 },
        { worldX: 2832, worldZ: 10079 },
        { worldX: 2833, worldZ: 10079 },
    ]) {
        expect(rsmod.reached(0, bad.worldX, bad.worldZ, twig.tileX, twig.tileZ, 2, 2, 1, 0, -2, 0)).toBe(false);
        const stand = trollPickpocketStandTile(bad, twig);
        expect(stand).toBeDefined();
        expect(stand!.x).toBeGreaterThanOrEqual(2832); // never across the west cell wall (x=2831)
        expect(rsmod.isFlagged(stand!.x, stand!.z, 0, 0x100 | 0x200000)).toBe(false);
        expect(rsmod.reached(0, stand!.x, stand!.z, twig.tileX, twig.tileZ, 2, 2, 1, 0, -2, 0)).toBe(true);
    }

    // Canonical stand tiles are already cardinally adjacent (0 extra steps) and Berry is 1 step north of Twig's stand.
    expect(trollPickpocketStandTile({ worldX: TROLL_TWIG_STAND.x, worldZ: TROLL_TWIG_STAND.z }, twig)).toBeUndefined();
    expect(trollPickpocketStandTile({ worldX: TROLL_BERRY_STAND.x, worldZ: TROLL_BERRY_STAND.z }, berry)).toBeUndefined();
    expect(trollPickpocketStandTile({ worldX: TROLL_TWIG_STAND.x, worldZ: TROLL_TWIG_STAND.z }, berry)).toEqual(TROLL_BERRY_STAND);
    expect(rsmod.reached(0, TROLL_TWIG_STAND.x, TROLL_TWIG_STAND.z, twig.tileX, twig.tileZ, 2, 2, 1, 0, -2, 0)).toBe(true);
    expect(rsmod.reached(0, TROLL_BERRY_STAND.x, TROLL_BERRY_STAND.z, berry.tileX, berry.tileZ, 2, 2, 1, 0, -2, 0)).toBe(true);

    // Sleeping guard exposes Pickpocket (op 3); awake guard (`troll_prison_guard*_awake`) exposes only Attack -> undefined.
    expect(trollPickpocketOp({ optionsWithIndex: [{ text: 'Attack', opIndex: 2 }, { text: 'Pickpocket', opIndex: 3 }] })).toBe(3);
    expect(trollPickpocketOp({ optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] })).toBeUndefined();
    expect(trollPickpocketOp(undefined)).toBeUndefined();

    const src = await Bun.file(new URL('../../../scripts/generated/quest-troll.ts', import.meta.url)).text();
    expect(src).toContain('TROLL_TWIG_STAND : TROLL_BERRY_STAND');
    expect(src).toContain('trollPickpocketStandTile(q.pos(), n)');
    expect(src).toContain('trollPickpocketOp(cur)');
    expect(src).not.toContain("{ x: 2833, z: 10080, tol: 2 }");
});

test('withExitRunes stages optional Camelot exit runes (+1 Law, +5 Air) for troll and eadgar at Magic >= 45 without making them required', async () => {
    const { QUEST_EXIT_RUNES, withExitRunes, mealPlan } = await import('../src/quest/sweep-plan');
    const { reservedUpcomingExitLaws } = await import('../src/quest/sweep');

    expect(QUEST_EXIT_RUNES.troll).toEqual({ magic: 45, items: [{ id: 563, count: 2 }, { id: 556, count: 5 }, { id: 555, count: 2 }], optional: true });
    expect(QUEST_EXIT_RUNES.eadgar).toEqual({ magic: 45, items: [{ id: 563, count: 1 }, { id: 556, count: 5 }], optional: true });
    expect(reservedUpcomingExitLaws(['troll', 'eadgar', 'trolllove'], 44)).toBe(0);
    expect(reservedUpcomingExitLaws(['troll', 'eadgar', 'trolllove'], 45)).toBe(4);

    // troll: base unchanged (never blocks low-Law accounts); optional food adds 2 Law, 5 Air and 2 Water (Camelot or Ardougne Teleport).
    const trollBase = new Map([[3105, 1]]);
    const trollFood = new Map([[385, 6]]);
    const trollHigh = withExitRunes(trollBase, trollFood, 'troll', 45);
    expect(trollHigh.base.has(563)).toBe(false);
    expect(trollHigh.base.has(556)).toBe(false);
    expect(trollHigh.food.get(563)).toBe(2);
    expect(trollHigh.food.get(556)).toBe(5);
    expect(mealPlan(trollHigh.food, [], [{ id: 563, count: 10 }, { id: 556, count: 20 }], [], trollHigh.base)).toEqual(
        expect.arrayContaining([{ id: 563, count: 2 }, { id: 556, count: 5 }]),
    );
    expect(mealPlan(trollHigh.food, [], [], [], trollHigh.base).some((i) => i.id === 563 || i.id === 556)).toBe(false);
    const trollLow = withExitRunes(trollBase, trollFood, 'troll', 44);
    expect(trollLow.food.has(563)).toBe(false);

    // eadgar: stacks +1 Law and +5 Air onto existing Falador Teleport food runes (3->4 Law, 9->14 Air) without touching base.
    const eadgarBase = new Map([[2116, 1], [2015, 1]]);
    const eadgarFood = new Map([[563, 3], [556, 9], [555, 3], [385, 3]]);
    const eadgarHigh = withExitRunes(eadgarBase, eadgarFood, 'eadgar', 45);
    expect(eadgarHigh.base.has(563)).toBe(false);
    expect(eadgarHigh.base.has(556)).toBe(false);
    expect(eadgarHigh.food.get(563)).toBe(4);
    expect(eadgarHigh.food.get(556)).toBe(14);
    expect(eadgarHigh.food.get(555)).toBe(3);
    const eadgarLow = withExitRunes(eadgarBase, eadgarFood, 'eadgar', 44);
    expect(eadgarLow.food.get(563)).toBe(3);
    expect(eadgarLow.food.get(556)).toBe(9);

    const trollSrc = await Bun.file(new URL('../../../scripts/generated/quest-troll.ts', import.meta.url)).text();
    const eadgarSrc = await Bun.file(new URL('../../../scripts/generated/quest-eadgar.ts', import.meta.url)).text();
    expect(trollSrc).toContain("q.teleport('troll camelot exit', 'magic:camelot_teleport', 2757, 3477, { noWalkFallback: true })");
    expect(eadgarSrc).toContain("q.teleport('eadgar camelot exit', 'magic:camelot_teleport', 2757, 3477, { noWalkFallback: true })");
});

test('Death Plateau takes a second pair of climbing boots from Tenzing only for Troll Stronghold and with none owned', async () => {
    const { nextSweep, takesSpareBoots, castsFaladorExit } = await import('../src/quest/troll-rocks');
    const { withExitRunes } = await import('../src/quest/sweep-plan');
    expect(nextSweep({ QUEST_CHAIN_NEXT: 'troll,eadgar,trolllove' })).toBe('troll');
    expect(nextSweep({})).toBeUndefined();
    const has = (...ids: number[]) => (id: number) => ids.filter((i) => i === id).length;
    expect(takesSpareBoots('troll', has(3107), has(2351), [])).toBe(true);
    // No banked iron bar for new spikes, or another player's spiked boots in view: the boots stay in the pack.
    expect(takesSpareBoots('troll', has(3107), has(), [])).toBe(false);
    expect(takesSpareBoots('troll', has(3107), has(2351), [{ id: 3107 }])).toBe(false);
    // Tenzing gives a pair only while the account owns neither, and a second talk with the same pair costs ticks.
    expect(takesSpareBoots('troll', has(3107, 3105), has(2351), [])).toBe(false);
    expect(takesSpareBoots('troll', has(3107), has(3105, 2351), [])).toBe(false);
    expect(takesSpareBoots('troll', has(3107), null, [])).toBe(false);
    expect(takesSpareBoots('troll', has(), has(2351), [])).toBe(false);
    expect(takesSpareBoots('eadgar', has(3107), has(2351), [])).toBe(false);
    // Lost spiked boots: a rerun resumes at the certificate stage with the spare pair, and stages the iron bar again.
    const { deathHeld, deathSpent } = await import('../src/quest/resume');
    expect(deathHeld(705)).toContain(3105);
    expect(deathSpent(705)).not.toContain(2351);
    // One pile, still private: take it. A second pair on the tile, seen at once or turned public during the talk, leaves
    // both on the floor at every age, and so does a pair old enough to be public.
    const { spareBootsPickup, SPARE_BOOTS_TICKS } = await import('../src/quest/troll-rocks');
    expect(spareBootsPickup(1, 9)).toBe('take');
    expect(spareBootsPickup(0, 1)).toBe('wait');
    for (const age of [0, 9, SPARE_BOOTS_TICKS - 1, SPARE_BOOTS_TICKS]) expect(spareBootsPickup(2, age)).toBe('leave');
    expect(spareBootsPickup(1, SPARE_BOOTS_TICKS)).toBe('leave');
    expect(spareBootsPickup(0, SPARE_BOOTS_TICKS)).toBe('leave');
    expect(SPARE_BOOTS_TICKS).toBeLessThan(100);
    // The exit runes are optional: a bank without laws walks to Falador as before.
    const exit = withExitRunes(new Map([[2351, 1]]), new Map(), 'death', 37);
    expect([...exit.base]).toEqual([[2351, 1]]);
    expect(Object.fromEntries(exit.food)).toEqual({ 563: 1, 556: 3, 555: 1 });
    expect(castsFaladorExit(37, (id) => exit.food.get(id) ?? 0)).toBe(true);
    expect(castsFaladorExit(36, (id) => exit.food.get(id) ?? 0)).toBe(false);
    expect(castsFaladorExit(37, has(556, 556, 556, 555))).toBe(false);
});

test('without a meal the account fights Arrg under the prayer, and teleports at the end of its points or hitpoints', () => {
    // Hosted run 52664401271, seed 8: 65 of 99 with no meal. The flee guard walked for 47 ticks and ended the quest.
    expect(arrgPlan({ feeds: false, points: 78, hp: 65 })).toBe('fight');
    expect(arrgPlan({ feeds: true, points: 78, hp: 65 })).toBe('guards');
    expect(arrgPlan({ feeds: false, points: 0, hp: 65 })).toBe('leave');
    expect(arrgPlan({ feeds: false, points: 40, hp: ARRG_LEAVE_HP })).toBe('leave');
    // The plan stands before the option that starts the fight, because Arrg attacks at the arrival.
    const script = readFileSync(new URL('../../../scripts/generated/quest-trolllove.ts', import.meta.url), 'utf8');
    const plan = script.indexOf("q.planLowHp(arrg() === 'fight');");
    expect(plan).toBeGreaterThan(0);
    expect(plan).toBeLessThan(script.indexOf('q.converse([/i am here to kill you/i]'));
});

// Death plays of qp-troll-chain at ticks 638 and 865, seed 7.
test('a stone ball that lies on its place of the mechanism is not brought again', async () => {
    const { ballsToBring } = await import('../src/quest/troll-rocks');
    const blue = { id: 3110, to: { x: 2894, z: 3562 } }, yellow = { id: 3111, to: { x: 2895, z: 3562 } };
    const spawns = [{ id: 3110, x: 2893, z: 3564 }, { id: 3111, x: 2893, z: 3561 }];
    expect(ballsToBring([blue, yellow], spawns)).toEqual([blue, yellow]);
    expect(ballsToBring([blue, yellow], [...spawns, { id: 3110, x: 2894, z: 3562 }])).toEqual([yellow]);
    // Another ball on the place of the blue one does not count.
    expect(ballsToBring([blue], [{ id: 3111, x: 2894, z: 3562 }])).toEqual([blue]);
});

test('Dunstan gets the certificate before Tenzing replaces lost climbing boots', async () => {
    const { climbingBootsAgain } = await import('../src/quest/troll-rocks');
    expect([2, 3, 4].map((map) => climbingBootsAgain(map, false))).toEqual([['certificate', 'tenzing'], ['certificate', 'tenzing'], ['certificate', 'tenzing']]);
    expect(climbingBootsAgain(5, false)).toEqual(['tenzing']);
    expect([0, 4, 5].map((map) => climbingBootsAgain(map, true))).toEqual([[], [], []]);
});

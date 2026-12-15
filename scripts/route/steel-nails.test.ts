import { expect, test } from 'bun:test';
import { OVERWORLD_BANKS, findNearestBank } from '../../packages/core/src/bank-trip';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { MINE_SOURCES } from '../../packages/core/src/gather';
import { MITHRIL_AXE, MITHRIL_ORE, nailsSpent, pickInitialBank, steelBarsFor, tripDone, wantsMithrilAxe } from './steel-nails';
import { QUEST_RESUME } from '../../packages/workers/src/quest/resume';
import { FALADOR_WEST_BANK } from './smith-unlock';
import { DWARVEN_MINE_IRON, guildApproach, makeSteelSpace, steelMineTarget, steelPackSpace } from './steel-nails';

test('Dragon Slayer keeps both sapphires and frees one slot for the final mithril ore', async () => {
    const pack = [2347, 1265, 946, 1511, ...Array(6).fill(440), ...Array(7).fill(453), 1623, ...Array(9).fill(453), 1623]
        .map((id: number, slot) => ({ id, slot, count: 1 }));
    expect(pack).toHaveLength(28);
    expect(steelPackSpace(pack, 1, false).kind).toBe('bank');
    expect(steelPackSpace(pack, 2, true).kind).toBe('bank');
    expect(steelPackSpace(pack, 0, true).kind).toBe('ready');
    const sent: number[] = [];
    const session = {
        sdk: { getInventory: () => pack, getState: () => ({ inventory: pack }) },
        direct: async ({ slot }: { slot: number }) => { sent.push(slot); pack.splice(slot, 1); },
    } as unknown as Parameters<typeof makeSteelSpace>[0];
    await makeSteelSpace(session, 1, true, DWARVEN_MINE_IRON);
    expect(sent).toEqual([3]);
    expect(pack.filter(i => i.id === 1623)).toHaveLength(2);
    expect(steelPackSpace(pack, 1, true).kind).toBe('ready');
    pack.push({ id: 1619, count: 1, slot: 3 });
    expect(steelPackSpace(pack, 1, true).kind).toBe('bank');
    expect(steelPackSpace(pack.map(i => ({ ...i, id: 453 })), 1, true).kind).toBe('blocked');
    const trips: typeof DWARVEN_MINE_IRON[] = [];
    const back = async (_: typeof session, tile: typeof DWARVEN_MINE_IRON) => { trips.push(tile); };
    await expect(makeSteelSpace(session, 1, true, DWARVEN_MINE_IRON, async () => {}, back))
        .rejects.toThrow('no free slot');
    expect(trips).toEqual([]);
    await makeSteelSpace(session, 1, true, DWARVEN_MINE_IRON, async () => { pack.pop(); }, back);
    expect(trips).toEqual([DWARVEN_MINE_IRON]);
    expect(sent).toEqual([3]);
});

test('only unlocked coal-only trips stay inside the Mining Guild', () => {
    expect(steelMineTarget(59, true)).toEqual(DWARVEN_MINE_IRON);
    expect(steelMineTarget(99, false)).toEqual(DWARVEN_MINE_IRON);
    expect(steelMineTarget(60, true)).toEqual({ x: 3032, z: 9737, level: 0 });
});

test('Seers to the dwarven mine splits at the guild only for eligible walkers', () => {
    expect(guildApproach(2727,3493,0,99,0)).toEqual({x:3019,z:3341,level:0});
    expect(guildApproach(2727,3493,0,59,0)).toBeUndefined();
    expect(guildApproach(2727,3493,0,99,1)).toBeUndefined();
    expect(guildApproach(2946,3368,0,99,0)).toBeUndefined();
});

test('pickInitialBank prefers nearest bank when far from Falador and Falador near Falador', () => {
    const bridge = { x: 2599, z: 3608, level: 0 };
    const banks = nearestBanks(bridge);
    const chosen = pickInitialBank(bridge, banks);
    expect(chosen).not.toEqual(FALADOR_WEST_BANK);
    expect(chosen).toEqual({ x: banks[0]!.x, z: banks[0]!.z, level: banks[0]!.level });

    expect(pickInitialBank({ x: 2960, z: 3380, level: 0 }, banks)).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(undefined, banks)).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(bridge, [])).toEqual(FALADOR_WEST_BANK);
    expect(pickInitialBank(bridge, [{ x: 2947, z: 3368, level: 0 }])).toEqual(FALADOR_WEST_BANK);
    expect(OVERWORLD_BANKS.length).toBeGreaterThan(10);
    expect(findNearestBank({ x: 2610, z: 3090, level: 0 }).name).toBe('Yanille');
    expect(findNearestBank({ x: 2610, z: 3090, level: 0 }, { exclude: ['Yanille'] }).name).toBe('Castle Wars');
});

test('steelBarsFor accounts for nails already held', () => {
    expect(steelBarsFor(8, 8)).toBe(0);
    expect(steelBarsFor(8, 3)).toBe(3);
});

test('a started Horror from the Deep or Dragon Slayer whose journal stage spent the nails needs no nail trip', () => {
    // plan-45: QUEST_SWEEP_RESUME {"quest":"horror","stage":5,"spent":[960,1539,...]} after a steel-nails rerun.
    expect(nailsSpent(QUEST_RESUME.horror!.spent!(5))).toBe(true);
    expect(nailsSpent(QUEST_RESUME.horror!.spent!(2))).toBe(true);
    expect(nailsSpent(QUEST_RESUME.horror!.spent!(1))).toBe(false);
    expect(nailsSpent(QUEST_RESUME.dragon!.spent!(80))).toBe(true);
    expect(nailsSpent(QUEST_RESUME.dragon!.spent!(90))).toBe(false);
    expect(nailsSpent(undefined)).toBe(false);
});

test('the nail trip makes a mithril axe only when asked, none of mithril or better is owned, and the levels allow', () => {
    const steelAxe = 1353;
    expect(wantsMithrilAxe(true, [steelAxe], 56, 82)).toBe(true);
    expect(wantsMithrilAxe(false, [steelAxe], 56, 82)).toBe(false);
    expect(wantsMithrilAxe(true, [MITHRIL_AXE], 56, 82)).toBe(false);
    expect(wantsMithrilAxe(true, [1359], 99, 99)).toBe(false);
    expect(wantsMithrilAxe(true, [], 54, 82)).toBe(false);
    expect(wantsMithrilAxe(true, [], 56, 50)).toBe(false);
});

test('nails already held or banked end the trip only when no mithril axe is still wanted', () => {
    // MITHRIL_AXE=1 with the nails held (or a retry after the nails were smithed, before the axe): an axe-only trip.
    expect(tripDone(steelBarsFor(12, 12), true)).toBe(false);
    expect(tripDone(steelBarsFor(12, 12), false)).toBe(true);
    expect(tripDone(steelBarsFor(12, 0), false)).toBe(false);
    // Spent nails run steelNails with 0 nails: only the axe is left.
    expect(steelBarsFor(0, 0)).toBe(0);
    expect(tripDone(steelBarsFor(0, 0), wantsMithrilAxe(true, [], 56, 82))).toBe(false);
    expect(tripDone(steelBarsFor(0, 0), wantsMithrilAxe(true, [MITHRIL_AXE], 56, 82))).toBe(true);
});

test('the gather planner knows the mithril rocks beside the nail trip iron rock, outside the Mining Guild', () => {
    const rock = MINE_SOURCES[MITHRIL_ORE]!;
    expect(rock.level).toBe(55);
    expect(rock.tiles).toContainEqual({ x: 3035, z: 9771, level: 0 });
    expect(rock.tiles).toContainEqual({ x: 3037, z: 9773, level: 0 });
    expect(rock.tiles.some(t => t.x >= 3046 && t.x <= 3053 && t.z >= 9733 && t.z <= 9739)).toBe(false);
});

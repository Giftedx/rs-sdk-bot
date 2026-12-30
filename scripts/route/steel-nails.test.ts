import { expect, test } from 'bun:test';
import { initPathfinding, isTileWalkable } from '../../vendor/rs-sdk/sdk/pathfinding';
import { OVERWORLD_BANKS, findNearestBank } from '../../packages/core/src/bank-trip';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { MINE_SOURCES } from '../../packages/core/src/gather';
import { nearest, openTiles } from '../../packages/core/src/gather/sources';
import { ORE_AREAS } from '../../packages/workers/src/gather/mining';
import {
    COAL,
    DWARVEN_MINE_IRON,
    MINING_GUILD_DOOR,
    MITHRIL_AXE,
    MITHRIL_BAR,
    MITHRIL_ORE,
    STEEL_BAR,
    STEEL_NAILS,
    clearMiningGuildDoorBlock,
    guildApproach,
    makeSteelSpace,
    nailsSpent,
    spentAt,
    pickInitialBank,
    smithAxe,
    smithNails,
    steelBarsFor,
    steelMineGoals,
    steelMineTarget,
    steelPackSpace,
    needsHammer,
    tripDone,
    wantsMithrilAxe,
    wantedAxe,
    trainMiningOnIron,
    ADAMANTITE_ORE,
    goesOnInMine,
    takeAdamantite,
    ADAMANT_BAR,
    GUILD_FIELD,
    minesInGuild,
    steelTripGoals,
    tripRunes,
    nailGoal,
    TELEPORT_CASTS,
} from './steel-nails';
import {
    SMITHING_INTERFACE,
    SMITH_ITEM_CYCLE_TICKS,
    SMITH_POST_DELAY_TICKS,
    smithBatchTimeoutTicks,
} from '../../packages/workers/src/bank-artisan/smithing';
import { QUEST_RESUME } from '../../packages/workers/src/quest/resume';
import { FALADOR_WEST_BANK, IRON_ORE } from './smith-unlock';

test('a full pack drops its arrow shafts, or the knife that has no log, before the trip stops', () => {
    const pack = (...first: number[]) => [...first, ...Array(28 - first.length).fill(453)].map((id: number, slot) => ({ id, slot }));
    expect(steelPackSpace(pack(2347, 946, 52), 1, true)).toEqual({ kind: 'spent', slot: 2 });
    expect(steelPackSpace(pack(2347, 946), 1, true)).toEqual({ kind: 'spent', slot: 1 });
    expect(steelPackSpace(pack(2347, 946, 1511), 2, true).kind).toBe('blocked');
});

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

test('GUILD_COAL=1 takes the coal of the guild as soon as the iron of the axe gave Mining 60', () => {
    expect(minesInGuild(true, COAL, 59)).toBe(false);
    expect(minesInGuild(true, COAL, 70)).toBe(true);
    expect(minesInGuild(undefined, COAL, 70)).toBe(false);
    expect(minesInGuild(true, IRON_ORE, 70)).toBe(false);
    const inField = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - GUILD_FIELD.x), Math.abs(t.z - GUILD_FIELD.z)) <= GUILD_FIELD.tiles;
    const mine = MINE_SOURCES[COAL]!.tiles.filter(t => t.x >= 3005 && t.x <= 3065 && t.z >= 9730 && t.z <= 9785);
    const guild = mine.filter(t => t.z < MINING_GUILD_DOOR.z);
    expect([guild.length, mine.length]).toEqual([37, 45]);
    expect(mine.filter(inField)).toEqual(guild);
    // The gather starts in the guild, so its nearest rocks are guild rocks. From the north chamber the nearest 8 are not.
    const nearestFrom = (from: { x: number; z: number; level: number }) => openTiles(nearest(MINE_SOURCES[COAL]!.tiles, from), () => 70);
    expect(nearestFrom({ ...ORE_AREAS['coal-guild'].mine }).slice(0, 24).every(inField)).toBe(true);
    expect(nearestFrom(DWARVEN_MINE_IRON).slice(0, 8).some(inField)).toBe(false);
});

test('a stopped nail trip goes to the furnace with the ores or the bars that it holds', () => {
    const pack = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
    const missing = (items: Record<number, number>, axe: 'adamant' | 'mithril' | null = 'adamant', bars = 6) =>
        steelTripGoals(pack(items), bars, axe).filter(([id, goal]) => (items[id] ?? 0) < goal).map(([id]) => id);
    expect(missing({})).toEqual([IRON_ORE, ADAMANTITE_ORE, COAL]);
    expect(missing({ [IRON_ORE]: 6, [ADAMANTITE_ORE]: 1, [COAL]: 17 })).toEqual([COAL]);
    expect(missing({ [IRON_ORE]: 6, [ADAMANTITE_ORE]: 1, [COAL]: 18 })).toEqual([]);
    // The adamant bar is made first, then the steel bars.
    expect(missing({ [ADAMANT_BAR]: 1, [IRON_ORE]: 4, [COAL]: 8, [STEEL_BAR]: 2 })).toEqual([]);
    expect(missing({ [ADAMANT_BAR]: 1, [STEEL_BAR]: 6 })).toEqual([]);
    expect(missing({ [ADAMANT_BAR]: 1 }, 'adamant', 0)).toEqual([]);
    expect(missing({ [STEEL_BAR]: 6 })).toEqual([ADAMANTITE_ORE, COAL]);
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
    // The key of the lighthouse without a plank is a lost kit, which needs nails again. The nail trip banks the key, and the
    // sweep takes it back (extra:sweep-horror-bridge-banked). Only a journal with the repaired bridge ends the need.
    const pack = (...ids: number[]) => ({ sdk: { getInventory: () => ids.map((id, slot) => ({ id, slot, count: 1 })) } }) as unknown as Parameters<typeof spentAt>[0];
    expect([[], [3848, 960, 960], [3848, 960], [3848]].map((ids) => nailsSpent(spentAt(pack(...ids), QUEST_RESUME.horror!, 1)))).toEqual([false, false, true, false]);
    const repaired = QUEST_RESUME.horror!.stage('@dbl@Larrissa is very worried about her boyfriend Jossik.|@str@@bla@I need to repair the bridge leading to Rellekka.|')!;
    expect(nailsSpent(spentAt(pack(3848), QUEST_RESUME.horror!, repaired))).toBe(true);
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

test('the nail trip buys a hammer only when the pack, the worn kit and the bank hold none', () => {
    expect(needsHammer([1265, 946, 995])).toBe(true);
    expect(needsHammer([1265, 2347])).toBe(false);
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

function createAnvilSession(initialItems: { id: number; count: number }[]) {
    let tick = 0;
    let delayedUntil = -1;
    let ifaceOpen = false;
    const listeners = new Set<() => void>();
    const inv = initialItems.map((it, slot) => ({ ...it, slot }));
    const refusedUses: number[] = [];
    const clicks: number[] = [];
    let pending: { barId: number; productId: number; amount: number; left: number; nextDelTick: number } | null = null;

    const advance = () => {
        tick++;
        if (pending && tick === pending.nextDelTick) {
            const idx = inv.findIndex(i => i.id === pending!.barId);
            if (idx >= 0) inv.splice(idx, 1);
            const existing = pending.productId === STEEL_NAILS ? inv.find(i => i.id === STEEL_NAILS) : undefined;
            if (existing) existing.count += pending.amount;
            else inv.push({ id: pending.productId, count: pending.amount, slot: inv.length });
            // smithing.rs2:286 p_delay(2) holds ticks T+1, T+2, T+3 -> client free on T+4 (after T+3 finishes).
            delayedUntil = tick + SMITH_POST_DELAY_TICKS;
            pending.left--;
            if (pending.left > 0) pending.nextDelTick = tick + SMITH_ITEM_CYCLE_TICKS;
            else pending = null;
        }
        for (const cb of [...listeners]) cb();
    };

    const session = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => { listeners.delete(cb); };
        },
        sdk: {
            getInventory: () => inv,
            getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
            getState: () => ({
                inventory: inv,
                interface: { isOpen: ifaceOpen, interfaceId: ifaceOpen ? SMITHING_INTERFACE : -1 },
            }),
            findNearbyLoc: () => ({ id: 2782, x: 2950, z: 3451 }),
            sendUseItemOnLoc: async () => {
                // Client packet sent after tick `tick` executes on `tick + 1`.
                if (tick < delayedUntil) {
                    refusedUses.push(tick + 1);
                    return { success: true };
                }
                ifaceOpen = true;
                return { success: true };
            },
            sendClickComponentWithOption: async (_comp: number, option: number) => {
                clicks.push(option);
                ifaceOpen = false;
                const count = option === 3 ? 10 : option === 2 ? 5 : 1;
                const isAxe = inv.some(i => i.id === MITHRIL_BAR) && !inv.some(i => i.id === STEEL_BAR);
                // smithing.rs2:272 p_delay(1) fires inv_del/inv_add 2 ticks after click tick (tick+1)+2 = tick+3.
                pending = {
                    barId: isAxe ? MITHRIL_BAR : STEEL_BAR,
                    productId: isAxe ? MITHRIL_AXE : STEEL_NAILS,
                    amount: isAxe ? 1 : 2,
                    left: count,
                    nextDelTick: tick + 3,
                };
                delayedUntil = tick + 3;
                return { success: true };
            },
        },
    } as unknown as Parameters<typeof smithNails>[0];

    const drive = async <T>(p: Promise<T>): Promise<T> => {
        let settled = false;
        let out!: T;
        let err: unknown;
        let hasErr = false;
        p.then(v => { settled = true; out = v; }, e => { settled = true; err = e; hasErr = true; });
        for (let step = 0; step < 200 && !settled; step++) {
            await Promise.resolve();
            await Promise.resolve();
            if (settled) break;
            advance();
        }
        if (!settled) throw Error('anvil test stalled');
        if (hasErr) throw err;
        return out;
    };

    return { session, drive, refusedUses, clicks, tick: () => tick, delayedUntil: () => delayedUntil };
}

test('smithBatchTimeoutTicks covers full 5-tick smithing_anvil cycles for Make 5 and Make 10', () => {
    expect(SMITH_ITEM_CYCLE_TICKS).toBe(5);
    expect(SMITH_POST_DELAY_TICKS).toBe(3);
    expect(smithBatchTimeoutTicks(5)).toBeGreaterThanOrEqual(4 * SMITH_ITEM_CYCLE_TICKS + 4);
    expect(smithBatchTimeoutTicks(10)).toBeGreaterThanOrEqual(9 * SMITH_ITEM_CYCLE_TICKS + 4);
});

test('smithNails finishes Make 5 + Make 1 without timing out early into p_delay(2)', async () => {
    const sim = createAnvilSession(Array.from({ length: 6 }, () => ({ id: STEEL_BAR, count: 1 })));
    const made = await sim.drive(smithNails(sim.session, 6));
    expect(made).toBe(12);
    expect(sim.clicks).toEqual([2, 1]);
    expect(sim.refusedUses).toEqual([]);
    expect(sim.tick()).toBeGreaterThanOrEqual(sim.delayedUntil());
});

test('smithAxe waits out trailing p_delay(2) before returning so follow-up walks are not refused', async () => {
    const sim = createAnvilSession([{ id: MITHRIL_BAR, count: 1 }]);
    await sim.drive(smithAxe(sim.session));
    expect(sim.clicks).toEqual([1]);
    expect(sim.refusedUses).toEqual([]);
    expect(sim.tick()).toBeGreaterThanOrEqual(sim.delayedUntil());
});

test('DWARVEN_MINE_IRON is walkable beside the (3044,9769) iron rock and northern ores mine before coal', () => {
    initPathfinding();
    expect(isTileWalkable(0, 3044, 9769)).toBe(false);
    expect(isTileWalkable(DWARVEN_MINE_IRON.level, DWARVEN_MINE_IRON.x, DWARVEN_MINE_IRON.z)).toBe(true);
    expect(Math.max(Math.abs(DWARVEN_MINE_IRON.x - 3044), Math.abs(DWARVEN_MINE_IRON.z - 9769))).toBe(1);

    // Northern-chamber iron & mithril must precede coal so guild coal never forces backtracking north through 3046,9756.
    expect(steelMineGoals(6, 'mithril')).toEqual([[IRON_ORE, 6], [MITHRIL_ORE, 1], [COAL, 16]]);
    expect(steelMineGoals(6, 'adamant')).toEqual([[IRON_ORE, 6], [449, 1], [COAL, 18]]);
    expect(steelMineGoals(6, null)).toEqual([[IRON_ORE, 6], [COAL, 12]]);

    const cleared: Array<[number, number, number, number | undefined]> = [];
    const sdk = { blockDoorTemporarily: (l: number, x: number, z: number, ttl?: number) => { cleared.push([l, x, z, ttl]); return true; } };
    clearMiningGuildDoorBlock(sdk, 59);
    expect(cleared).toEqual([]);
    clearMiningGuildDoorBlock(sdk, 60);
    expect(cleared).toEqual([[MINING_GUILD_DOOR.level, MINING_GUILD_DOOR.x, MINING_GUILD_DOOR.z, 0]]);
});

test('an adamant axe needs Smithing 71 and chopping left to do; an owned mithril axe ends the wish', () => {
    const fresh = { mining: 62, smithing: 83, woodcutting: 12 }, asked = { mithrilAxe: true, adamantAxe: true };
    expect(wantedAxe(asked, [1353], fresh)).toBe('adamant');
    expect(wantedAxe({ mithrilAxe: true }, [1353], fresh)).toBe('mithril');
    expect(wantedAxe(asked, [1353], { ...fresh, smithing: 70 })).toBe('mithril');
    expect(wantedAxe(asked, [1353], { ...fresh, woodcutting: 99 })).toBe('mithril');
    for (const axe of [1355, 1357, 1359]) expect(wantedAxe(asked, [axe], fresh)).toBeNull();
    expect(wantedAxe({}, [1353], fresh)).toBeNull();
});

test('the iron pass for Mining 70 keeps the nail ore, drops the rest with the gems, and gives up on empty rocks', async () => {
    for (const [perCall, done] of [[Infinity, true], [0, false]] as const) {
        let tick = 0, xp = 130_000;
        let pack = [...Array(6).fill(IRON_ORE), 946, 1511].map((id: number) => id);
        const asked: number[] = [];
        const s = {
            tick: () => tick,
            onTick: (fn: () => void) => { const t = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(t); },
            direct: async (a: { slot: number }) => { pack = pack.map((id, i) => i === a.slot ? 0 : id); return { success: true }; },
            sdk: {
                getState: () => ({ tick }),
                getSkill: () => ({ baseLevel: xp >= 133_230 ? 70 : 69, experience: xp }),
                getInventory: () => pack.flatMap((id, slot) => id ? [{ id, slot, count: 1 }] : []),
            },
        } as unknown as Parameters<typeof trainMiningOnIron>[0];
        const dig = async (_s: unknown, gathers: { count: number }[]) => {
            asked.push(gathers[0]!.count);
            const n = Math.min(perCall, gathers[0]!.count);
            for (let i = 0; i < n; i++) { xp += 875; pack.push(IRON_ORE); }
            if (n) pack.push(1623);
            if (!n) throw Error('mining: gathered 0');
        };
        expect(await trainMiningOnIron(s, 70, 6, dig as never)).toBe(done);
        expect(asked).toEqual(done ? [4] : [4, 4]);
        expect(pack.filter(id => id === IRON_ORE)).toHaveLength(6);
        expect(pack).not.toContain(1623);
    }
});

test('a pack that holds the coal keeps only the last ores of the iron pass', async () => {
    let tick = 0, xp = 133_230 - 10 * 875;
    let pack: number[] = [...Array(18).fill(COAL), 946, 1511, 995];
    const asked: number[] = [];
    const s = {
        tick: () => tick,
        onTick: (fn: () => void) => { const t = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(t); },
        direct: async (a: { slot: number }) => { pack = pack.map((id, i) => i === a.slot ? 0 : id); return { success: true }; },
        sdk: {
            getState: () => ({ tick }),
            getSkill: () => ({ baseLevel: xp >= 133_230 ? 70 : 69, experience: xp }),
            getInventory: () => pack.flatMap((id, slot) => id ? [{ id, slot, count: 1 }] : []),
        },
    } as unknown as Parameters<typeof trainMiningOnIron>[0];
    const dig = async (_s: unknown, gathers: { count: number }[]) => {
        asked.push(gathers[0]!.count);
        for (let i = 0; i < gathers[0]!.count; i++) { xp += 875; pack.push(IRON_ORE); }
    };
    expect(await trainMiningOnIron(s, 70, 6, dig as never, 900, true)).toBe(true);
    // 7 free slots, 4 ores dropped, then the 3 ores that lift the level: the 6 of the bars and a slot for the adamantite.
    expect(asked).toEqual([7, 3]);
    expect(pack.filter(id => id === IRON_ORE)).toHaveLength(6);
    expect(pack.filter(Boolean)).toHaveLength(27);
});

test('the iron pass stops early by the XP of the coal that comes after it', async () => {
    let xp = 133_230 - 30 * 875;
    const asked: number[] = [];
    const s = { tick: () => 0, sdk: { getState: () => ({ tick: 0 }), getSkill: () => ({ baseLevel: 66, experience: xp }), getInventory: () => [] } } as unknown as Parameters<typeof trainMiningOnIron>[0];
    const dig = async (_s: unknown, gathers: { count: number }[]) => { asked.push(gathers[0]!.count); xp += gathers[0]!.count * 875; };
    // 18 coal give 22,500 XP: 26 of the 30 ores, less the part of an ore.
    expect(await trainMiningOnIron(s, 70, 6, dig as never, 900, true, 18 * 1_250)).toBe(true);
    expect(asked).toEqual([5]);
});

/** A bot at Mining 70 in the north chamber, whose three adamantite rocks are bare until `back`. */
function chamber(back: number, pack: number[]) {
    let tick = 0;
    const subs = new Set<() => void>();
    const step = (n: number) => { for (let i = 0; i < n; i++) { tick++; for (const f of subs) f(); } };
    const s = {
        name: 'Miner',
        tick: () => tick,
        onTick: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
        direct: async (a: { slot: number }) => { pack.splice(a.slot, 1); setTimeout(() => step(1), 1); return { success: true }; },
        sdk: {
            getState: () => ({
                tick,
                nearbyLocs: [[3035, 9764], [3042, 9772], [3042, 9774]].map(([x, z]) => ({
                    id: tick >= back ? 2104 : 450, x, z, level: 0, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }],
                })),
            }),
            getSkill: () => ({ baseLevel: 70, experience: 737_627 }),
            getInventory: () => pack.map((id, slot) => ({ id, slot, count: 1 })),
        },
    };
    const asked: number[] = [];
    const dig = async (_s: unknown, [g]: { id: number; count: number }[]) => {
        asked.push(g!.id);
        if (g!.id === ADAMANTITE_ORE) {
            if (tick < back) throw Error('mining: gathered 0 of 1 item 449 (mine)');
            if (pack.length >= 28) throw Error('mining: inventory full mining adamantite rock');
            step(40);
            pack.push(g!.id);
            return;
        }
        for (let i = 0; i < g!.count; i++) { step(12); pack.push(g!.id); }
    };
    const count = (id: number) => pack.filter(i => i === id).length;
    return { s: s as unknown as Parameters<typeof takeAdamantite>[0], dig: dig as never, asked, count, tick: () => tick, pack };
}

test('bare adamantite rocks: the trip mines its other ore, asks to wait logged out until a rock is due, and takes mithril after three waits', async () => {
    const c = chamber(Infinity, [1265, 946, 1511, 995]);
    const run = () => takeAdamantite(c.s, { need: 6, coal: 18 }, c.dig, () => 540);
    await expect(run()).rejects.toThrow(/^adamantite rocks bare, wait 1 of 3 wait_offline=\d+$/);
    // One slot stays free for the ore.
    expect(c.count(IRON_ORE)).toBe(6);
    expect(c.count(COAL)).toBe(17);
    expect(c.pack).toHaveLength(27);
    // No swing at rocks that are seen bare.
    expect(c.asked).not.toContain(ADAMANTITE_ORE);
    await expect(run()).rejects.toThrow(/wait 2 of 3 wait_offline=542$/);
    await expect(run()).rejects.toThrow(/wait 3 of 3 wait_offline=542$/);
    expect(await run()).toBe(false);
    await expect(run()).rejects.toThrow(/wait 1 of 3/);
});

test('the first wait counts from the first look at the bare rocks, so the ore mined meanwhile shortens it', async () => {
    const c = chamber(Infinity, [1265, 946, 1511, 995]);
    c.s = Object.assign(c.s, { name: 'Counter' });
    const error = await takeAdamantite(c.s, { need: 6, coal: 18 }, c.dig, () => 540).then(() => '', String);
    expect(Number(/wait_offline=(\d+)/.exec(error)![1])).toBe(540 - 23 * 12 + 2);
});

test('a rock that comes back during the coal is taken at once', async () => {
    const c = chamber(100, [1265, 946, 1511, 995]);
    expect(await takeAdamantite(c.s, { need: 6, coal: 18 }, c.dig, () => 540)).toBe(true);
    expect(c.count(ADAMANTITE_ORE)).toBe(1);
    expect(c.count(COAL)).toBeLessThan(6);
    expect(c.tick()).toBeLessThan(200);
});

test('a gem that fills the slot kept for the ore is dropped before the swing', async () => {
    const c = chamber(0, [1265, 946, 1511, 995, ...Array(6).fill(IRON_ORE), ...Array(17).fill(COAL), 1623]);
    expect(c.pack).toHaveLength(28);
    expect(await takeAdamantite(c.s, { need: 6, coal: 18 }, c.dig, () => 540)).toBe(true);
    expect(c.count(1623)).toBe(0);
    expect(c.pack).toHaveLength(28);
});

test('a full pack with the coal drops the reset log for the adamantite', async () => {
    const c = chamber(0, [1265, 946, 1511, 995, ...Array(6).fill(IRON_ORE), ...Array(18).fill(COAL)]);
    expect(c.pack).toHaveLength(28);
    expect(await takeAdamantite(c.s, { need: 6, coal: 18, late: true }, c.dig, () => 540)).toBe(true);
    expect(c.count(1511)).toBe(0);
    expect(c.count(COAL)).toBe(18);
    expect(c.count(ADAMANTITE_ORE)).toBe(1);
});

test('the trip takes the runes of its casts and of the teleport, or none', () => {
    const bank: Record<number, number> = { 561: 7, 554: 28, 563: 1, 556: 3, 555: 1 };
    const owned = (stock: Record<number, number>) => (id: number) => stock[id] ?? 0;
    expect(tripRunes(7, 47, owned(bank)).map(r => [r.id, r.amount])).toEqual([[561, 7], [554, 28], [563, 1], [556, 3], [555, 1]]);
    expect(tripRunes(7, 47, owned({ ...bank, 563: 0 })).map(r => r.id)).toEqual([561, 554]);
    expect(tripRunes(7, 47, owned({ ...bank, 561: 6 }))).toEqual([]);
    expect(tripRunes(7, 42, owned(bank))).toEqual([]);
    // More bars than the pack holds beside the teleport runes: the trip walks out of the mine.
    const full = { 561: 30, 554: 200, 563: 5, 556: 20, 555: 5 };
    expect(tripRunes(TELEPORT_CASTS, 99, owned(full))).toHaveLength(5);
    expect(tripRunes(TELEPORT_CASTS + 1, 99, owned(full)).map(r => [r.id, r.amount])).toEqual([[561, 19], [554, 76]]);
    expect(tripRunes(0, 47, owned(bank))).toEqual([]);
});

test('a trip without the runes of its bars makes the nails of the next quest only', () => {
    expect([nailGoal(38, 8, true), nailGoal(38, 8, false), nailGoal(12, undefined, false), nailGoal(4, 8, false)]).toEqual([38, 8, 12, 4]);
});

test('a rock due back within the price of a relog is waited for in game', async () => {
    const c = chamber(290, [1265, 946, 1511, 995]);
    expect(await takeAdamantite(c.s, { need: 6, coal: 18 }, c.dig, () => 288)).toBe(true);
    expect(c.count(ADAMANTITE_ORE)).toBe(1);
});

test('a trip that stopped in the mine goes on there when the pack holds its tools', () => {
    const mine = { x: 3041, z: 9761 }, falador = { x: 2946, z: 3368 };
    expect(goesOnInMine(mine, [1265, 995], [])).toBe(true);
    expect(goesOnInMine(mine, [1265, 2347], [1511])).toBe(true);
    // No pickaxe, no hammer and no coin for one, nails in the bank, another place.
    expect(goesOnInMine(mine, [995], [])).toBe(false);
    expect(goesOnInMine(mine, [1265], [])).toBe(false);
    expect(goesOnInMine(mine, [1265, 995], [1539])).toBe(false);
    expect(goesOnInMine(falador, [1265, 995], [])).toBe(false);
    // The guild is a part of the mine only for a trip that mines its coal there.
    const guild = { x: 3032, z: 9737 };
    expect(goesOnInMine(guild, [1265, 995], [])).toBe(false);
    expect(goesOnInMine(guild, [1265, 995], [], true)).toBe(true);
    expect(goesOnInMine(falador, [1265, 995], [], true)).toBe(false);
});

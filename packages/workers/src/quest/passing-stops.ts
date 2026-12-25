// Passing stops: a quest script takes an item that a later quest row needs where it passes the source, because no plan
// step can reach the place (Entrana lets no weapon in, Crandor has no way back, and the outpost walk ends in the quest's
// own teleport). errand-stack.ts stacks the errands that a step of their own can run.
//
// Live runs staged the later quests like this (plan-32 and plan-34 logs of MoreHaggis, NotHaggis and DeadHaggis):
// - Dragon Slayer: Falador to the 4 plank spawns by the Barbarian Outpost and back to Rimmington, about 650 of 1127 to
//   1289 ticks.
// - Observatory Quest: seaweed, the same planks, a range and a furnace, 855 to 1047 ticks for a 382-tick quest.
// Holy Grail runs before both. It walks 40 tiles from Entrana's range, sandpit and furnace, and Sir Galahad's house is
// the last walk before a Falador teleport, so the walk to the outpost has no way back. Dragon Slayer lands on Crandor
// beside five planks.
//
// Goblin Diplomacy staged 607 to 1018 ticks: three redberry buys at Wydin with two relogs, then Wyson, the onions, Aggie
// and the Port Sarim bartender, all far from the goblins. Digsite Quest ends 106 tiles from three redberry spawns on the
// way to Varrock, Holy Grail teleports to Falador and passes the bartender, and Dragon Slayer passes the Rimmington
// onions and then banks at Draynor, 16 tiles from Aggie. Each stop of this chain runs only when the account owns what
// the stop before gives, so a missing item costs no walk.
//
// The four kills of Druidic Ritual take 481 to 866 ticks before a quest of 190: a cow, a giant rat, a bear and a chicken,
// each at its own place. The Knight's Sword opens Wydin's shop, whose shelf holds raw beef, raw chicken and cheese, and
// passes the rats north of Thurgo. The bears by the Ice Mountain take 188 tiles more on the way from Doric to Kaqemeex.
// The bear west of the gnome maze stands on the walk from Fight Arena to the log spawns of Tree Gnome Village, which it
// makes 1 tile longer.
// Practice cases: the stops and the ritual after them in extra:ritual-squire and extra:ritual-bear, extra:ritual-door-four-meats
// against extra:ritual-grand-tree-no-meats, and the orders of the rows in extra:ritual-order.
//
// A stop never fails its quest: it logs QUEST_PASSING_STOP and the quest goes on. It does nothing without PASSING_ENV
// (the plan rows set it), when the consumer quest has started, or when the account owns the items (pack, bank or worn).
import { accountOf, getWorld } from '../../../core/src/bot';
import { gatherItems, raceObjTake, type Gather } from '../../../core/src/gather';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { isAnyWindowOpen } from '../../../core/src/windows';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { questFlags } from '../../../core/src/quest-status';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world-types';
import type { QuestPrepHandle } from './prep-utils';
import { BARCRAWL_FULL_COST } from './barcrawl';

export const PASSING_ENV = 'QUEST_PASSING_STOPS';
export const passingStopsOn = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => env[PASSING_ENV] === '1';

const PLANK = 960, GLASS = 1775, BUCKET = 1925, SAND = 1783, SEAWEED = 401, ASH = 1781;
type Use = { quest: string; count: number };
/** Units that each later quest takes (sweep-needs.ts needs() of its preset). */
const DRAGON_PLANKS: Use = { quest: 'Dragon Slayer', count: 3 };
const OBSERVATORY_PLANKS: Use = { quest: 'Observatory Quest', count: 3 };
const OBSERVATORY_GLASS: Use = { quest: 'Observatory Quest', count: 1 };

type Flags = readonly { name: string; state: string }[] | null | undefined;
/** The units of `uses` that quests not yet started need and the account does not own. An unread quest list needs none. */
export function passingShort(flags: Flags, owned: number, uses: readonly Use[]): number {
    const need = sumCounts(uses.filter(u => flags?.find(f => f.name === u.quest)?.state === 'not started'));
    return Math.max(0, need - owned);
}

/** Planks to take at the outpost: Dragon Slayer's, and the fourth spawn for the Observatory only when it is on hand. */
export function outpostPlankPlan(flags: Flags, owned: number): { count: number; spare: number } | null {
    const dragon = passingShort(flags, owned, [DRAGON_PLANKS]);
    if (!dragon) return null;
    const count = Math.min(OUTPOST_PLANKS.length, passingShort(flags, owned, [DRAGON_PLANKS, OBSERVATORY_PLANKS]));
    return { count, spare: count - dragon };
}

const REDBERRY = 1951, WOAD = 1793, ONION = 1957, RED = 1763, YELLOW = 1765, BLUE_DYE = 1767, ORANGE_DYE = 1769, COINS = 995;
const WOAD_COINS = 20, DYE_COINS = 15;
/** Holy Grail's two Karamja boats (sailors.rs2). */
const GRAIL_COINS = 60;
/** True when Goblin Diplomacy still needs both dyes. The bartender stop starts the quest, so a started quest counts. */
export function gobdipDyesOwed(flags: Flags, owned: (id: number) => number): boolean {
    const state = flags?.find(f => f.name === 'Goblin Diplomacy')?.state;
    return (state === 'not started' || state === 'started') && ![RED, YELLOW, ORANGE_DYE, BLUE_DYE, 286, 287].some(id => owned(id) > 0);
}
export type DyeStop = 'redberries' | 'woad' | 'onions';
/** The units that a stop of the dye chain takes, 0 when it does not run: the account owns what the stop before gave. */
export function dyeStopCount(stop: DyeStop, flags: Flags, owned: (id: number) => number, coins: number): number {
    if (!gobdipDyesOwed(flags, owned)) return 0;
    if (stop === 'redberries') return Math.max(0, 3 - owned(REDBERRY));
    if (owned(REDBERRY) < 3) return 0;
    if (stop === 'woad') return coins >= WOAD_COINS + GRAIL_COINS ? Math.max(0, 2 - owned(WOAD)) : 0;
    return owned(WOAD) >= 2 ? Math.max(0, 2 - owned(ONION)) : 0;
}
/** What the pack lacks of Aggie's price for a red, a yellow and a blue dye; null when the account cannot pay it. */
export function dyeWithdraw(flags: Flags, owned: (id: number) => number, pack: (id: number) => number): { id: number; amount: number }[] | null {
    const price = [[REDBERRY, 3], [WOAD, 2], [ONION, 2], [COINS, DYE_COINS]] as const;
    if (!gobdipDyesOwed(flags, owned) || price.some(([id, n]) => owned(id) < n)) return null;
    return price.map(([id, n]) => ({ id, amount: n - pack(id) })).filter(r => r.amount > 0);
}

type Rows = readonly { id: number; count: number }[];
const KNIFE = 946, LOGS = 1511;
/** The pickaxe, the log, four coal and the two keys of Scorpion Catcher. */
const COAL_KIT_SLOTS = 8;
/** The bank items that Holy Grail withdraws for its stops: the bucket that Entrana's sandpit fills and Wyson's coins. */
export function passingWithdraw(quest: string, flags: Flags, o: { pack: Rows; bank: Rows; free: number }, env: Readonly<Record<string, string | undefined>> = process.env): { id: number; count: number }[] {
    if (!passingStopsOn(env)) return [];
    const owned = (id: number) => countById(o.pack, id) + countById(o.bank, id);
    if (quest === 'scorpion') {
        // The bank must hold the coins of the Barcrawl too, so a poor account skips the stop and keeps its bars.
        const seasonings = hudoShort(flags, owned).length && countById(o.bank, COINS) >= BARCRAWL_FULL_COST + HUDO_COINS ? [{ id: COINS, count: HUDO_COINS }] : [];
        // The coal stop mines with the best pickaxe owned, and Elemental Workshop mines its ore with it next.
        const coal = coalShort(flags, owned(COAL)) > 0;
        const pickaxe = coal && !MINING_PICKAXES_DESC.some(id => countById(o.pack, id) > 0) ? MINING_PICKAXES_DESC.find(id => countById(o.bank, id) > 0) : undefined;
        // A knife and a log give a swing each 3 ticks (gather/execute.ts stepMine) where a bronze pickaxe alone swings
        // each 8. The sweep takes the knife for the spider webs, so the log is the missing half.
        const log = coal && owned(KNIFE) > 0 && !countById(o.pack, LOGS) && countById(o.bank, LOGS) > 0 && o.free >= COAL_KIT_SLOTS;
        return [...seasonings, ...(pickaxe === undefined ? [] : [{ id: pickaxe, count: 1 }]), ...(log ? [{ id: LOGS, count: 1 }] : [])];
    }
    if (quest !== 'grail') return [];
    const glass = glassWithdraw(flags, o);
    const woad = dyeStopCount('woad', flags, owned, countById(o.bank, COINS)) > 0;
    return woad ? [...glass, { id: COINS, count: WOAD_COINS }] : glass;
}
function glassWithdraw(flags: Flags, o: { pack: Rows; bank: Rows; free: number }): { id: number; count: number }[] {
    const owned = countById(o.pack, GLASS) + countById(o.bank, GLASS);
    // Slots: the bucket and the seaweed, then the glass and the four planks of the outpost stop.
    if (!passingShort(flags, owned, [OBSERVATORY_GLASS]) || o.free < 6) return [];
    if (countById(o.pack, BUCKET) + countById(o.pack, SAND) > 0) return [];
    const id = [SAND, BUCKET].find(x => countById(o.bank, x) > 0);
    return id === undefined ? [] : [{ id, count: 1 }];
}

type Handle = Pick<QuestPrepHandle, 's' | 'st' | 'cnt' | 'inv' | 'useOnLoc'> & {
    T: () => number;
    waitUntil: (done: () => boolean, ticks: number) => Promise<unknown>;
};
const flagsOf = (q: Handle): Flags => questFlags((q.s as any).client);
const bankOf = (q: Handle): readonly { id: number; count: number }[] => q.s.bankView?.() ?? [];
const owned = (q: Handle, id: number): number =>
    q.cnt(id) + countById(bankOf(q), id) + countById(((q.st()?.equipment ?? []) as { id: number; count?: number }[]).map(e => ({ id: e.id, count: e.count ?? 1 })), id);
const freeSlots = (q: Handle): number => 28 - q.inv().length;

async function logged(stop: string, q: Handle, item: number, run: () => Promise<string | null>): Promise<void> {
    const t0 = q.T(), had = q.cnt(item);
    const why = await run().catch(e => String(e));
    console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop, item, took: q.cnt(item) - had, owned: owned(q, item), ticks: q.T() - t0, ...(why ? { why } : {}) })}`);
}

/**
 * Takes up to `count` of the item from these spawn tiles: it walks to the first tile and takes the ones in view. gatherItems
 * does not serve this: it leaves out the spawns of Entrana and Crandor (gather/sources.ts openTiles), and with a dry spawn
 * it goes on to the item's next place. The first `needed` units wait for a respawn (`wait` ticks), the others do not.
 */
async function takeSpawns(q: Handle, item: number, tiles: readonly Tile[], o: { count: number; needed: number; wait: number }): Promise<string | null> {
    const at = tiles[0]!, had = q.cnt(item), got = () => q.cnt(item) - had;
    const walked = await goTo(q.s, await getWorld(), at, accountOf(q.s), { legTimeoutTicks: 200 });
    if (!walked.ok) return `no walk to ${at.x},${at.z}`;
    const refused = new Set<string>();
    for (let tries = 0; got() < o.count && tries < o.count + 3; tries++) {
        const raced = await raceObjTake(q.s, {
            items: state => ((state?.groundItems ?? []) as { id: number; x: number; z: number; distance?: number; reachable?: boolean }[]).filter(i => i.id === item && i.reachable !== false
                && tiles.some(t => t.x === i.x && t.z === i.z) && !refused.has(`${i.x},${i.z}`) && canSessionLootGroundItem(q.s, i)),
            held: () => q.cnt(item),
            sendable: (_, state) => !isAnyWindowOpen(state),
            timeoutTicks: got() < o.needed ? o.wait : 2,
            settleTicks: 5,
        });
        if (raced.kind === 'timeout') return got() < o.needed ? `spawn dry at ${at.x},${at.z}` : null;
        if (raced.kind === 'fallback') await q.s.bot.dismissBlockingUI();
        if (raced.kind === 'refused' || raced.kind === 'stuck') refused.add(`${raced.item.x},${raced.item.z}`);
    }
    return got() < o.needed ? `took ${got()} of ${o.needed}` : null;
}

const ENTRANA_WEED: readonly Tile[] = ([[2807, 3384], [2805, 3384], [2807, 3386], [2809, 3385], [2804, 3385], [2810, 3387], [2809, 3388], [2803, 3382], [2805, 3381], [2804, 3380]] as const).map(([x, z]) => ({ x, z, level: 0 }));
/**
 * On Entrana, one molten glass for the Observatory Quest: seaweed (unless the pack holds it), soda ash at the range, sand
 * at the pit and the glass at the furnace (glass.rs2 smelt_glass, Crafting 1), which ends beside the monks. `until` is
 * the last tick for the next leg: the weapons left on the Port Sarim dock go after 300 ticks (drop.rs2).
 */
export async function entranaGlassStop(q: Handle, until: number): Promise<void> {
    if (!passingStopsOn() || !passingShort(flagsOf(q), owned(q, GLASS), [OBSERVATORY_GLASS])) return;
    if (!q.cnt(BUCKET) && !q.cnt(SAND)) return console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop: 'entrana-glass', item: GLASS, why: 'no bucket' })}`);
    const { ENTRANA_RANGE_STAND, ENTRANA_RANGE_LOC, ENTRANA_SANDPIT_STAND, ENTRANA_SANDPIT_LOC, ENTRANA_FURNACE_STAND, ENTRANA_FURNACE_LOC } = await import('../bank-artisan/crafting');
    await logged('entrana-glass', q, GLASS, async () => {
        const world = await getWorld();
        const late = () => q.T() > until;
        const make = async (from: number, to: number, stand: { x: number; z: number }, loc: { id: number; x: number; z: number }): Promise<string | null> => {
            if (q.cnt(to)) return null;
            if (late()) return `no time for item ${to}`;
            const r = await goTo(q.s, world, { ...stand, level: 0 }, accountOf(q.s), { legTimeoutTicks: 100 });
            if (!r.ok) return `no walk to ${stand.x},${stand.z}`;
            for (let tries = 0; tries < 3 && !q.cnt(to) && q.cnt(from); tries++) {
                await q.useOnLoc(from, loc);
                await q.waitUntil(() => q.cnt(to) > 0, 6);
            }
            return q.cnt(to) ? null : `no item ${to}`;
        };
        if (!q.cnt(SEAWEED) && !q.cnt(ASH)) {
            const why = await takeSpawns(q, SEAWEED, ENTRANA_WEED, { count: 1, needed: 1, wait: 60 });
            if (why) return why;
        }
        return await make(SEAWEED, ASH, ENTRANA_RANGE_STAND, ENTRANA_RANGE_LOC)
            ?? await make(BUCKET, SAND, ENTRANA_SANDPIT_STAND, ENTRANA_SANDPIT_LOC)
            ?? await make(SAND, GLASS, ENTRANA_FURNACE_STAND, ENTRANA_FURNACE_LOC);
    });
}

export const OUTPOST_PLANKS: readonly Tile[] = [{ x: 2556, z: 3573, level: 0 }, { x: 2554, z: 3574, level: 0 }, { x: 2553, z: 3575, level: 0 }, { x: 2552, z: 3574, level: 0 }];
/** The planks by the Barbarian Outpost, for a caller that leaves by a teleport. */
export async function outpostPlankStop(q: Handle): Promise<void> {
    if (!passingStopsOn()) return;
    const plan = outpostPlankPlan(flagsOf(q), owned(q, PLANK));
    if (!plan || freeSlots(q) < plan.count) return;
    await logged('outpost-planks', q, PLANK, () => takeSpawns(q, PLANK, OUTPOST_PLANKS, { count: plan.count, needed: plan.count - plan.spare, wait: 100 }));
}

/** The planks of the wreck with a route from the crash tile (quest_dragon.constant crandor_tele_coord), 4 and 5 tiles away. */
const CRANDOR_PLANKS: readonly Tile[] = [{ x: 2851, z: 3239, level: 0 }, { x: 2847, z: 3238, level: 0 }];
/** Planks to take on Crandor for the Observatory Quest: no more than lie there, since a respawn wait costs more ticks. */
export const crandorPlankPlan = (flags: Flags, owned: number): number => Math.min(CRANDOR_PLANKS.length, passingShort(flags, owned, [OBSERVATORY_PLANKS]));
export async function crandorPlankStop(q: Handle): Promise<void> {
    if (!passingStopsOn()) return;
    const count = Math.min(crandorPlankPlan(flagsOf(q), owned(q, PLANK)), freeSlots(q));
    if (count > 0) await logged('crandor-planks', q, PLANK, () => takeSpawns(q, PLANK, CRANDOR_PLANKS, { count, needed: count, wait: 5 }));
}

/** The three redberry spawns between the Digsite and the east gate of Varrock. */
const REDBERRY_SPAWNS: readonly Tile[] = [{ x: 3271, z: 3366, level: 0 }, { x: 3267, z: 3371, level: 0 }, { x: 3278, z: 3374, level: 0 }];
const dyeStop = (q: Handle, stop: DyeStop): number => passingStopsOn() ? dyeStopCount(stop, flagsOf(q), id => owned(q, id), q.cnt(COINS)) : 0;
/** At the end of Digsite Quest: the redberries of Aggie's red dye. */
export async function redberryStop(q: Handle): Promise<void> {
    const count = dyeStop(q, 'redberries');
    if (count > 0 && freeSlots(q) >= count) await logged('redberries', q, REDBERRY, () => takeSpawns(q, REDBERRY, REDBERRY_SPAWNS, { count, needed: 0, wait: 0 }));
}

/** One gather walk of the dye chain, to sources at most `reach` tiles from `at`. */
async function gatherNear(q: Handle, gathers: readonly Gather[], at: Tile, reach: number): Promise<string | null> {
    const world = await getWorld();
    return gatherItems(q.s, world, gathers, async to => Math.max(Math.abs(to.x - at.x), Math.abs(to.z - at.z)) > reach
        ? { ok: false, detail: 'outside the passing stop' }
        : goTo(q.s, world, to, accountOf(q.s), { legTimeoutTicks: 150 }), { near: at, passing: true });
}

const WYSON: Tile = { x: 3027, z: 3379, level: 0 };
/** After Holy Grail's Falador teleport: the woad leaves of Aggie's blue dye from Wyson (20 coins). */
export async function woadStop(q: Handle): Promise<void> {
    const count = dyeStop(q, 'woad');
    if (count > 0 && freeSlots(q) > 0) await logged('woad', q, WOAD, () => gatherNear(q, [{ id: WOAD, count, how: 'npc' }], WYSON, 4));
}

/** On Holy Grail's walk to the Port Sarim dock: the talk that starts Goblin Diplomacy (bartender.rs2). */
export async function bartenderStop(q: Handle): Promise<void> {
    if (!passingStopsOn() || flagsOf(q)?.find(f => f.name === 'Goblin Diplomacy')?.state !== 'not started') return;
    const { talkOpener } = await import('./sweep-travel');
    const t0 = q.T();
    const why = await talkOpener(q.s, await getWorld(), { npc: /^bartender$/i, tile: { x: 3045, z: 3256, level: 0 }, choices: [/not very busy/i] }, 'Goblin Diplomacy').catch(e => String(e));
    console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop: 'bartender', ticks: q.T() - t0, ...(why ? { why } : {}) })}`);
}

const HUDO: Tile = { x: 2448, z: 3509, level: 1 };
/** The price of the three seasonings with room for a low shelf (gnome.inv). */
export const HUDO_COINS = 20;
/**
 * The seasonings of Big Chompy Bird Hunting. Rantz, Bugs and Fycie each draw theirs with random(1), which is 0 in this
 * engine (NumberOps.ts RANDOM truncates), so they always ask for the onion, the equa leaves and the tomato.
 */
export const CHOMPY_SEASONINGS: readonly { id: number; name: RegExp }[] = [{ id: 2128, name: /^equa leaves$/i }, { id: ONION, name: /^onion$/i }, { id: 1982, name: /^tomato$/i }];
/** The seasonings that Big Chompy Bird Hunting still needs and the account does not own. */
export const hudoShort = (flags: Flags, owned: (id: number) => number): readonly { id: number; name: RegExp }[] =>
    CHOMPY_SEASONINGS.filter(i => passingShort(flags, owned(i.id), [{ quest: 'Big Chompy Bird Hunting', count: 1 }]) > 0);
/** On the Barcrawl, after Blurberry: Hudo on the same floor of the Grand Tree. `keep` is what the bars left still cost. */
export async function hudoStop(q: Handle, keep: number): Promise<void> {
    if (!passingStopsOn()) return;
    const short = hudoShort(flagsOf(q), id => owned(q, id));
    if (!short.length || freeSlots(q) < short.length || q.cnt(COINS) < keep + HUDO_COINS) return;
    await logged('hudo', q, short[0]!.id, async () => {
        const walked = await goTo(q.s, await getWorld(), HUDO, accountOf(q.s), { legTimeoutTicks: 150 });
        if (!walked.ok) return 'no walk to Hudo';
        const opened = await q.s.bot.openShop(/^hudo$/i);
        if (!opened.success) return 'shop closed';
        for (const { id, name } of short) {
            await q.s.bot.buyFromShop(name, 1);
            await q.waitUntil(() => q.cnt(id) > 0, 4);
        }
        await q.s.bot.closeShop();
        const missing = short.filter(i => !q.cnt(i.id)).map(i => i.id);
        return missing.length ? `not bought ${missing.join(',')}` : null;
    });
}

const RITUAL: Use = { quest: 'Druidic Ritual', count: 1 };
export const RAW_RAT = 2134;
/** What the later quests take from Wydin's shelf (port_sarim.inv wydinstore: raw beef 1, raw chicken 1, cheese 3). */
export const WYDIN_ERRANDS: readonly { id: number; name: RegExp; use: Use }[] = [
    { id: 2132, name: /^raw beef$/i, use: RITUAL },
    { id: 2138, name: /^raw chicken$/i, use: RITUAL },
    { id: 1985, name: /^cheese$/i, use: { quest: "Witch's House", count: 1 } },
];
/** The most that the errands cost, and what a pie that burns still needs from the same shop. */
const WYDIN_ERRAND_COINS = 12, PIE_REMAKE_COINS = 20;
/** The slots that The Knight's Sword fills after the shop: the blurite, the portrait, the rat meat and a spare. */
const SQUIRE_PICKUP_SLOTS = 4;
/** The errands that a quest not yet started needs and the account does not own. */
export const wydinShort = (flags: Flags, owned: (id: number) => number): typeof WYDIN_ERRANDS =>
    WYDIN_ERRANDS.filter(i => passingShort(flags, owned(i.id), [i.use]) > 0);
/** In The Knight's Sword, with Wydin's shop open. An empty shelf is left: the sweep of the later quest kills the animal. */
export async function wydinStop(q: Handle): Promise<void> {
    if (!passingStopsOn()) return;
    const short = wydinShort(flagsOf(q), id => owned(q, id));
    if (!short.length || freeSlots(q) < short.length + SQUIRE_PICKUP_SLOTS || q.cnt(COINS) < WYDIN_ERRAND_COINS + PIE_REMAKE_COINS) return;
    await logged('wydin', q, short[0]!.id, async () => {
        const stock = (id: number): number => ((q.st()?.shop?.shopItems ?? []) as { id: number; count: number }[]).find(i => i.id === id)?.count ?? 0;
        for (const { id, name } of short) {
            if (stock(id) === 0) continue;
            await q.s.bot.buyFromShop(name, 1);
            await q.waitUntil(() => q.cnt(id) > 0, 4);
        }
        const missing = short.filter(i => !q.cnt(i.id)).map(i => i.id);
        return missing.length ? `not bought ${missing.join(',')}` : null;
    });
}

/** Giant rats beside the road from Port Sarim to Thurgo (maps/m46_49.jm2). */
const THURGO_RATS: Tile = { x: 2999, z: 3194, level: 0 };
/** On the walk to Thurgo: the rat meat of Druidic Ritual. */
export async function ratStop(q: Handle): Promise<void> {
    if (!passingStopsOn() || !passingShort(flagsOf(q), owned(q, RAW_RAT), [RITUAL]) || freeSlots(q) < SQUIRE_PICKUP_SLOTS) return;
    await logged('thurgo-rat', q, RAW_RAT, () => gatherNear(q, [{ id: RAW_RAT, count: 1, how: 'kill' }], THURGO_RATS, 8));
}

export const RAW_BEAR = 2136;
const GNOME_BEAR: Tile = { x: 2478, z: 3200, level: 0 };
/** The logs that Commander Montai takes, which the next sweep picks up 14 tiles from the bear. */
const MONTAI_LOGS = 6;
/** Whether the bear stop runs: the ritual lacks the meat, Tree Gnome Village comes next, and each log keeps its slot. */
export const bearDue = (flags: Flags, owned: (id: number) => number, o: { free: number; logs: number }): boolean =>
    passingShort(flags, owned(RAW_BEAR), [RITUAL]) > 0 && flags?.find(f => f.name === 'Tree Gnome Village')?.state !== 'complete'
    && o.free > Math.max(0, MONTAI_LOGS - o.logs);
/** At the end of Fight Arena: the bear meat of Druidic Ritual. */
export async function bearStop(q: Handle): Promise<void> {
    if (!passingStopsOn() || !bearDue(flagsOf(q), id => owned(q, id), { free: freeSlots(q), logs: q.cnt(LOGS) })) return;
    await logged('gnome-bear', q, RAW_BEAR, () => gatherNear(q, [{ id: RAW_BEAR, count: 1, how: 'kill' }], GNOME_BEAR, 8));
}

const COAL = 453;
const COAL_TRUCKS: Tile = { x: 2590, z: 3476, level: 0 };
/** The dungeon of Scorpion Catcher gives the jail key and the dusty key after the coal stop. */
const SCORPION_KEY_SLOTS = 2;
/** The coal that Elemental Workshop still needs. */
export const coalShort = (flags: Flags, owned: number): number => passingShort(flags, owned, [{ quest: 'Elemental Workshop', count: 4 }]);
/**
 * On the Barcrawl's last walk, Seers to the Barbarian Outpost: the 18 coal rocks of the Coal Trucks. The Elemental
 * Workshop sweep staged in 496 ticks (live FastHaggis) when three other coal sites were bare.
 */
export async function coalStop(q: Handle): Promise<void> {
    if (!passingStopsOn() || !MINING_PICKAXES_DESC.some(id => q.cnt(id) > 0)) return;
    const count = coalShort(flagsOf(q), owned(q, COAL));
    if (count === 0 || freeSlots(q) < count + SCORPION_KEY_SLOTS) return;
    await logged('coal-trucks', q, COAL, () => gatherNear(q, [{ id: COAL, count, how: 'mine' }], COAL_TRUCKS, 18));
}

const RIMMINGTON_ONIONS: Tile = { x: 2950, z: 3251, level: 0 };
/** What Dragon Slayer picks up between the onions and the Draynor bank: a maze key, a map part and the Duke's shield. */
const DRAGON_PICKUP_SLOTS = 3;
/** Before Melzar's Maze: the onions of Aggie's yellow dye, 10 tiles from its door. */
export async function onionStop(q: Handle): Promise<void> {
    const count = dyeStop(q, 'onions');
    if (count === 0) return;
    if (freeSlots(q) < count + DRAGON_PICKUP_SLOTS) {
        console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop: 'onions', item: ONION, took: 0, why: `${freeSlots(q)} free slots` })}`);
        return;
    }
    await logged('onions', q, ONION, () => gatherNear(q, [{ id: ONION, count, how: 'pick' }], RIMMINGTON_ONIONS, 8));
}

/** The rows that `dyeMakingStop` needs from the open Draynor bank, null when the stop does not run. */
export const dyeRows = (q: Handle): { id: number; amount: number }[] | null =>
    passingStopsOn() ? dyeWithdraw(flagsOf(q), id => owned(q, id), q.cnt) : null;

const AGGIE: Tile = { x: 3086, z: 3259, level: 0 };
/** From the Draynor bank, before Dragon Slayer sails: the orange and the blue dye of Goblin Diplomacy from Aggie. */
export async function dyeMakingStop(q: Handle): Promise<void> {
    await logged('dyes', q, ORANGE_DYE, () => gatherNear(q, [
        { id: RED, count: 1, how: 'npc' }, { id: YELLOW, count: 1, how: 'npc' }, { id: ORANGE_DYE, count: 1, how: 'combine' }, { id: BLUE_DYE, count: 1, how: 'npc' },
    ], AGGIE, 6));
}
/** What the dye chain can leave in the pack: Dragon Slayer banks it before it sails. */
export const DYE_CHAIN_ITEMS: readonly number[] = [REDBERRY, WOAD, ONION, RED, YELLOW, BLUE_DYE, ORANGE_DYE];

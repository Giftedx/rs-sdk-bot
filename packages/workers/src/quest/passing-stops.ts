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
// The bears north of Witchaven stand 31 tiles north of Caroline, a 30-tile detour on the walk from Sea Slug to the
// Ardougne bank, and the bear west of the gnome maze stands on the walk from Fight Arena to the log spawns of Tree
// Gnome Village.
// Practice cases: the stops and the ritual after them in extra:ritual-squire, extra:ritual-bear,
// extra:ritual-seaslug-bear-stop against extra:ritual-seaslug-bear-plain, extra:ritual-door-four-meats against
// extra:ritual-grand-tree-no-meats, and the orders of the rows in extra:ritual-order.
//
// A stop never fails its quest: it logs QUEST_PASSING_STOP and the quest goes on. It does nothing without PASSING_ENV
// (the plan rows set it), when the consumer quest has started, or when the account owns the items (pack, bank or worn).
import { accountOf, getWorld } from '../../../core/src/bot';
import { mealHeal, mealIds } from '../../../core/src/meals';
import { foodTotalHeal } from '../../../core/src/sustain';
import { gatherItems, killStyle, raceObjTake, type Gather } from '../../../core/src/gather';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { isAnyWindowOpen } from '../../../core/src/windows';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import type { Session } from '../../../core/src/inprocess';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { questFlags } from '../../../core/src/quest-status';
import { tickPackets } from '../../../core/src/shop-open';
import { waitShelfBuying } from '../../../core/src/shop-stock-wait';
import { waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world-types';
import { shopUnitPrice } from '../market/shop-price';
import type { QuestPrepHandle } from './prep-utils';
import { BARCRAWL_FULL_COST } from './barcrawl';

export const PASSING_ENV = 'QUEST_PASSING_STOPS';
/** Set by the order cut sarim-shops: the bar tour of Scorpion Catcher also buys for the quests after it. */
export const SARIM_SHOPS_ENV = 'QUEST_SARIM_SHOPS';
/** Set by the order cut toad-legs-pass: the bar tour of Scorpion Catcher also takes the toad's legs of the Agility potion. */
export const TOAD_LEGS_ENV = 'QUEST_TOAD_LEGS';
/** Set by the order cut monk-robes: Scorpion Catcher also takes the monk's robes beside the scorpion of the monastery. */
export const MONK_ROBES_ENV = 'QUEST_MONK_ROBES';
export const passingStopsOn = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => env[PASSING_ENV] === '1';

const PLANK = 960, GLASS = 1775, BUCKET = 1925, SAND = 1783, SEAWEED = 401, ASH = 1781, VIAL = 229, VIAL_OF_WATER = 227;
type Use = { quest: string; count: number };
/** Units that each later quest takes (sweep-needs.ts needs() of its preset). */
const DRAGON_PLANKS: Use = { quest: 'Dragon Slayer', count: 3 };
const OBSERVATORY_PLANKS: Use = { quest: 'Observatory Quest', count: 3 };
const OBSERVATORY_GLASS: Use = { quest: 'Observatory Quest', count: 1 };

type CountOf = (id: number) => number;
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
        const meals = mealSlots(flags, o) > 0 ? HORROR_MEAL_COINS : 0;
        const purse = meals + sarimPurse(flags, o, env).coins + (hudoShort(flags, owned, env).length && countById(o.bank, COINS) >= BARCRAWL_FULL_COST + HUDO_COINS ? HUDO_COINS : 0);
        // The coal stop mines with the best pickaxe owned, and Elemental Workshop mines its ore with it next.
        const coal = coalShort(flags, owned(COAL)) > 0;
        const pickaxe = coal && !MINING_PICKAXES_DESC.some(id => countById(o.pack, id) > 0) ? MINING_PICKAXES_DESC.find(id => countById(o.bank, id) > 0) : undefined;
        // A knife and a log give a swing each 3 ticks (gather/execute.ts stepMine) where a bronze pickaxe alone swings
        // each 8. The sweep takes the knife for the spider webs, so the log is the missing half.
        const log = coal && owned(KNIFE) > 0 && !countById(o.pack, LOGS) && countById(o.bank, LOGS) > 0 && o.free >= COAL_KIT_SLOTS;
        return [...(purse ? [{ id: COINS, count: purse }] : []), ...(pickaxe === undefined ? [] : [{ id: pickaxe, count: 1 }]), ...(log ? [{ id: LOGS, count: 1 }] : [])];
    }
    if (quest !== 'grail') return [];
    const glass = glassWithdraw(flags, o);
    const woad = dyeStopCount('woad', flags, owned, countById(o.bank, COINS)) > 0;
    return woad ? [...glass, { id: COINS, count: WOAD_COINS }] : glass;
}
/** The pack slots that the stops of a quest fill, which its bank visit leaves free of the next quests' kit. */
export function passingSlots(quest: string, flags: Flags, o: { pack: Rows; bank: Rows }, env: Readonly<Record<string, string | undefined>> = process.env): number {
    if (quest !== 'scorpion' || !passingStopsOn(env)) return 0;
    return sarimPurse(flags, o, env).slots + mealSlots(flags, o);
}
/** The slots of the meals that the bar tour buys for Horror from the Deep, 0 when the bank cannot pay them and the bars. */
const mealSlots = (flags: Flags, o: { pack: Rows; bank: Rows }): number => countById(o.bank, COINS) < BARCRAWL_FULL_COST + HUDO_COINS + HORROR_MEAL_COINS ? 0
    : sumCounts(horrorMealsShort(flags, id => countById(o.pack, id) + countById(o.bank, id)));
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
/** What a stop that only takes or buys needs. A route script has a session and no quest handle: routeHandle. */
export type StopHandle = Omit<Handle, 'useOnLoc'>;
export const routeHandle = (s: Session): StopHandle => ({
    s, st: () => s.sdk.getState(), cnt: id => countById(s.sdk.getInventory(), id), inv: () => s.sdk.getInventory(), T: () => s.tick(),
    waitUntil: (done, ticks) => waitUntil(s, done, { timeoutTicks: ticks }),
});
const flagsOf = (q: StopHandle): Flags => questFlags((q.s as any).client);
const bankOf = (q: StopHandle): readonly { id: number; count: number }[] => q.s.bankView?.() ?? [];
export const owned = (q: StopHandle, id: number): number =>
    q.cnt(id) + countById(bankOf(q), id) + countById(((q.st()?.equipment ?? []) as { id: number; count?: number }[]).map(e => ({ id: e.id, count: e.count ?? 1 })), id);
const freeSlots = (q: StopHandle): number => 28 - q.inv().length;

const skipped = (stop: string, item: number, why: string): void => console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop, item, took: 0, why })}`);
async function logged(stop: string, q: StopHandle, item: number, run: () => Promise<string | null>): Promise<void> {
    const t0 = q.T(), had = q.cnt(item);
    const why = await run().catch(e => String(e));
    console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop, item, took: q.cnt(item) - had, owned: owned(q, item), ticks: q.T() - t0, ...(why ? { why } : {}) })}`);
}

/**
 * Takes up to `count` of the item from these spawn tiles: it walks to the first tile and takes the ones in view. gatherItems
 * does not serve this: it leaves out the spawns of Entrana and Crandor (gather/sources.ts openTiles), and with a dry spawn
 * it goes on to the item's next place. The first `needed` units wait for a respawn (`wait` ticks), the others do not.
 * For items on a table, `table` is the floor tile beside them.
 */
async function takeSpawns(q: StopHandle, item: number, tiles: readonly Tile[], o: { count: number; needed: number; wait: number; table?: Tile }): Promise<string | null> {
    const at = o.table ?? tiles[0]!;
    const walked = await goTo(q.s, await getWorld(), at, accountOf(q.s), { legTimeoutTicks: 200 });
    if (!walked.ok) return `no walk to ${at.x},${at.z}`;
    return takeInView(q, item, tiles, { ...o, table: !!o.table });
}

/** The pickups of takeSpawns, one a tick, for a caller that has the tiles in view: the take itself walks there. An item on a
 *  table never has a route of its own, and the take reaches it from the next tile: `table`, for a caller that stands there. */
async function takeInView(q: StopHandle, item: number, tiles: readonly Tile[], o: { count: number; needed: number; wait: number; table?: boolean }): Promise<string | null> {
    const at = tiles[0]!, had = q.cnt(item), got = () => q.cnt(item) - had;
    const refused = new Set<string>();
    for (let tries = 0; got() < o.count && tries < o.count + 3; tries++) {
        const raced = await raceObjTake(q.s, {
            items: state => ((state?.groundItems ?? []) as { id: number; x: number; z: number; distance?: number; reachable?: boolean }[]).filter(i => i.id === item && (o.table || i.reachable !== false)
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
/** The two spawns of an empty vial on the tables of the Entrana herb shop (m43_52.jm2), 8 tiles from the sandpit. Other players keep the
 *  vial shelves of the mainland low: Jatix had one on 19 of 69 live opens, and a Digsite Quest
 *  without it goes to other shops and to Yanille. */
export const ENTRANA_VIALS: readonly Tile[] = [{ x: 2809, z: 3342, level: 0 }, { x: 2808, z: 3343, level: 0 }];
/** The floor tile beside both. */
export const ENTRANA_VIAL_STAND: Tile = { x: 2808, z: 3342, level: 0 };
const VIAL_USES: readonly Use[] = [{ quest: 'Digsite Quest', count: 1 }, { quest: "Hero's Quest", count: 1 }];
/** The vials to take there: one for the Digsite Quest and one for Heroes' Quest, less those that the account owns, full or empty. */
export const entranaVialsShort = (flags: Flags, owned: number): number => passingShort(flags, owned, VIAL_USES);
export async function entranaVialStop(q: StopHandle): Promise<void> {
    const count = Math.min(entranaVialsShort(flagsOf(q), owned(q, VIAL) + owned(q, VIAL_OF_WATER)), freeSlots(q));
    if (count > 0) await logged('entrana-vial', q, VIAL, () => takeSpawns(q, VIAL, ENTRANA_VIALS, { count, needed: 1, wait: 3, table: ENTRANA_VIAL_STAND }));
}

/**
 * On Entrana, one molten glass for the Observatory Quest: seaweed (unless the pack holds it), soda ash at the range, sand
 * at the pit and the glass at the furnace (glass.rs2 smelt_glass, Crafting 1), which ends beside the monks. The
 * vials lie beside the sandpit, so they come between the sand and the furnace. `until` is the last tick for the next leg:
 * the weapons left on the Port Sarim dock go after 300 ticks (drop.rs2).
 */
export async function entranaGlassStop(q: Handle, until: number): Promise<void> {
    if (!passingStopsOn()) return;
    if (!passingShort(flagsOf(q), owned(q, GLASS), [OBSERVATORY_GLASS])) return entranaVialStop(q);
    if (!q.cnt(BUCKET) && !q.cnt(SAND)) {
        console.log(`QUEST_PASSING_STOP ${JSON.stringify({ stop: 'entrana-glass', item: GLASS, why: 'no bucket' })}`);
        return entranaVialStop(q);
    }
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
        const short = await make(SEAWEED, ASH, ENTRANA_RANGE_STAND, ENTRANA_RANGE_LOC)
            ?? await make(BUCKET, SAND, ENTRANA_SANDPIT_STAND, ENTRANA_SANDPIT_LOC);
        if (!late()) await entranaVialStop(q);
        return short ?? await make(SAND, GLASS, ENTRANA_FURNACE_STAND, ENTRANA_FURNACE_LOC);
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
async function gatherNear(q: StopHandle, gathers: readonly Gather[], at: Tile, reach: number): Promise<string | null> {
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

type ShopItems = readonly { id: number; name: RegExp; count: number }[];
/** A shop on the way: walks to it, trades while it is open and closes it. */
async function atShop(q: StopHandle, stop: string, item: number, at: Tile, keeper: RegExp, trade: () => Promise<string | null>): Promise<void> {
    await logged(stop, q, item, async () => {
        const walked = await goTo(q.s, await getWorld(), at, accountOf(q.s), { legTimeoutTicks: 150 });
        if (!walked.ok) return `no walk to ${at.x},${at.z}`;
        if (!(await q.s.bot.openShop(keeper)).success) return 'shop closed';
        try { return await trade(); } finally { await q.s.bot.closeShop(); }
    });
}
/** Buys the items in the open shop, all clicks in one tick. The server reads five clicks a tick: `ticks` is the wait. */
async function buyAll(q: StopHandle, items: ShopItems, ticks: number): Promise<string | null> {
    const want = items.map(i => ({ id: i.id, count: q.cnt(i.id) + i.count })), missing = () => want.filter(i => q.cnt(i.id) < i.count).map(i => i.id);
    await Promise.all(items.map(i => q.s.bot.buyFromShop(i.name, i.count)));
    await q.waitUntil(() => missing().length === 0, ticks);
    return missing().length ? `not bought ${missing().join(',')}` : null;
}
/** The same for large counts: Buy 10 clicks for all items together (bettyTrade), so 300 runes take about seven ticks. */
async function clickAll(q: StopHandle, items: ShopItems): Promise<string | null> {
    const want = items.map(i => ({ id: i.id, count: q.cnt(i.id) + i.count })), missing = () => want.filter(i => q.cnt(i.id) < i.count).map(i => i.id);
    const slot = (id: number) => ((q.st()?.shop?.shopItems ?? []) as { id: number; slot: number }[]).find(i => i.id === id)?.slot;
    await Promise.all(items.flatMap(i => slot(i.id) === undefined ? [] : tickPackets(i.count, i.count).map(amount => q.s.direct({ type: 'shopBuy', slot: slot(i.id)!, amount, reason: 'SDK' }))));
    await q.waitUntil(() => missing().length === 0, 15);
    return missing().length ? `not bought ${missing().join(',')}` : null;
}
/** Buys the items at a shop on the way. */
const shopStop = (q: StopHandle, stop: string, at: Tile, keeper: RegExp, items: ShopItems, ticks = 4): Promise<void> => atShop(q, stop, items[0]!.id, at, keeper, () => buyAll(q, items, ticks));

const HUDO: Tile = { x: 2448, z: 3509, level: 1 };
/** The price of the three seasonings with room for a low shelf (gnome.inv). */
export const HUDO_COINS = 20;
/**
 * The seasonings of Big Chompy Bird Hunting. Rantz, Bugs and Fycie each draw theirs with random(1), which is 0 in this
 * engine (NumberOps.ts RANDOM truncates), so they always ask for the onion, the equa leaves and the tomato.
 */
export const CHOMPY_SEASONINGS: readonly { id: number; name: RegExp }[] = [{ id: 2128, name: /^equa leaves$/i }, { id: ONION, name: /^onion$/i }, { id: 1982, name: /^tomato$/i }];
/**
 * The seasonings that Big Chompy Bird Hunting still needs and the account does not own. With the Port Sarim shops the row
 * passes no onion field after The Fremennik Trials, whose stew takes an onion too: then Hudo sells two.
 */
export function hudoShort(flags: Flags, owned: CountOf, env: Readonly<Record<string, string | undefined>> = process.env): ShopItems {
    const chompy: Use = { quest: 'Big Chompy Bird Hunting', count: 1 }, stew: Use = { quest: 'The Fremennik Trials', count: 1 };
    if (!passingShort(flags, 0, [chompy])) return [];
    return CHOMPY_SEASONINGS.map(i => ({ ...i, count: passingShort(flags, owned(i.id), i.id === ONION && env[SARIM_SHOPS_ENV] === '1' ? [chompy, stew] : [chompy]) })).filter(i => i.count > 0);
}
/** On the Barcrawl, after Blurberry: Hudo on the same floor of the Grand Tree. `keep` is what the bars left still cost. */
export async function hudoStop(q: Handle, keep: number): Promise<void> {
    if (!passingStopsOn()) return;
    const short = hudoShort(flagsOf(q), id => owned(q, id));
    if (!short.length || freeSlots(q) < sumCounts(short) || q.cnt(COINS) < keep + HUDO_COINS) return;
    await shopStop(q, 'hudo', HUDO, /^hudo$/i, short);
}

const SWAMP_TOAD = 2150, TOADS_LEGS = 2152, AGILITY_POTION = 3032;
/** The toad spawns of the Gnome Stronghold swamp (m37_54.jm2), from the side of the Grand Tree. */
const SWAMP_TOADS: readonly Tile[] = ([[2428, 3510], [2424, 3514], [2424, 3517], [2421, 3509], [2421, 3519], [2418, 3511], [2418, 3517], [2417, 3508]] as const).map(([x, z]) => ({ x, z, level: 0 }));
/** The toad's legs that the Agility potion of Tai Bwo Wannai Trio still needs (tbwt-agility-potion.ts takes 2). */
export const toadLegsShort = (flags: Flags, owned: CountOf): number =>
    owned(AGILITY_POTION) > 0 ? 0 : passingShort(flags, owned(TOADS_LEGS), [{ quest: 'Tai Bwo Wannai Trio', count: 2 }]);
/**
 * On the bar tour, between the Grand Tree and the Stronghold spirit tree: two toads of the swamp, 37 tiles west of the tree's
 * door. The potion's own trip to the swamp takes 213 to 216 ticks (hosted run 52670623080). True when the account left the tree.
 */
export async function toadLegsStop(q: Handle): Promise<boolean> {
    if (!passingStopsOn() || process.env[TOAD_LEGS_ENV] !== '1') return false;
    const count = toadLegsShort(flagsOf(q), id => owned(q, id));
    if (!count) return false;
    if (freeSlots(q) < count) { skipped('toad-legs', TOADS_LEGS, `${freeSlots(q)} free slots`); return false; }
    await logged('toad-legs', q, TOADS_LEGS, async () => {
        const why = await takeSpawns(q, SWAMP_TOAD, SWAMP_TOADS, { count, needed: count, wait: 30 });
        for (let tries = 0; tries < count + 2 && q.cnt(SWAMP_TOAD) > 0; tries++) {
            const toad = q.inv().find(i => i.id === SWAMP_TOAD)!, had = q.cnt(SWAMP_TOAD);
            await q.s.direct({ type: 'useInventoryItem', slot: toad.slot, optionIndex: 1, reason: 'SDK' });
            await q.waitUntil(() => q.cnt(SWAMP_TOAD) < had, 4);
        }
        return why;
    });
    return true;
}

/** The monk's robes on the table in the bedroom of the scorpion (m47_54.jm2), taken from the tile west of each: 11 Prayer bonus together, against 6 of the priest gown. */
export const MONK_ROBES: readonly { id: number; at: Tile }[] = [{ id: 544, at: { x: 3059, z: 3487, level: 1 } }, { id: 542, at: { x: 3059, z: 3488, level: 1 } }];
export const monkRobesShort = (owned: CountOf, env: Readonly<Record<string, string | undefined>> = process.env): typeof MONK_ROBES =>
    passingStopsOn(env) && env[MONK_ROBES_ENV] === '1' ? MONK_ROBES.filter(r => owned(r.id) < 1) : [];
/** In the monastery bedroom of Scorpion Catcher, one tile from the scorpion: the robes that Slayer wears for its prayer. */
export async function monkRobesStop(q: Handle): Promise<void> {
    for (const { id, at } of monkRobesShort(id => owned(q, id))) {
        if (freeSlots(q) < 1) { skipped('monk-robes', id, '0 free slots'); continue; }
        await logged('monk-robes', q, id, () => takeSpawns(q, id, [at], { count: 1, needed: 1, wait: 6, table: { ...at, x: at.x - 1 } }));
    }
}

const ALFONSE: Tile = { x: 2793, z: 3188, level: 0 };
/** Two swordfish, three lobsters and four tuna at Alfonse's prices with room for a low shelf (brimhaven.inv karamja_fishrestaurant). */
export const HORROR_MEAL_COINS = 1_900;
/** The Hitpoints in meals for the poison of the Taverley dungeon (87 from one spider) and the fight with the Dagannoth Mother. */
export const HORROR_MEAL_HP = 100;
const HORROR_MEALS: ShopItems = [{ id: 373, name: /^swordfish$/i, count: 2 }, { id: 379, name: /^lobster$/i, count: 3 }, { id: 361, name: /^tuna$/i, count: 4 }];
/**
 * The meals to buy for Horror from the Deep until the account owns HORROR_MEAL_HP. Its bank held no meal at the sweep of the
 * quest in 6 of 33 practice routes, and the one that came poisoned from the Taverley dungeon lost the fight with the
 * Dagannoth Mother (hosted run 52306197517 seed 7). Five meals went into that poison in hosted run 52670623080 seed 14, and
 * the account died at her with none.
 */
export function horrorMealsShort(flags: Flags, owned: (id: number) => number): ShopItems {
    if (!passingShort(flags, 0, [{ quest: 'Horror from the Deep', count: 1 }])) return [];
    let lack = HORROR_MEAL_HP - mealHeal(mealIds().map(id => ({ id, count: owned(id) })));
    return HORROR_MEALS.map(i => {
        const count = Math.max(0, Math.min(i.count, Math.ceil(lack / foodTotalHeal(i.id)!)));
        lack -= count * foodTotalHeal(i.id)!;
        return { ...i, count };
    }).filter(i => i.count > 0);
}
/** The first `room` meals of a purchase, for a pack with few free slots. */
export function mealsThatFit(items: ShopItems, room: number): ShopItems {
    let left = Math.max(0, room);
    return items.map(i => { const count = Math.min(i.count, left); left -= count; return { ...i, count }; }).filter(i => i.count > 0);
}
/** On the Barcrawl, after the Dead Man's Chest: Alfonse, 32 tiles north. `keep` is what the bars left still cost. */
export async function horrorMealStop(q: Handle, keep: number): Promise<void> {
    if (!passingStopsOn()) return;
    const lack = horrorMealsShort(flagsOf(q), id => owned(q, id));
    if (!lack.length) return;
    const short = mealsThatFit(lack, freeSlots(q) - SCORPION_KEY_SLOTS);
    if (!short.length || q.cnt(COINS) < keep + HORROR_MEAL_COINS) return skipped('horror-meals', lack[0]!.id, `${freeSlots(q)} free slots, ${q.cnt(COINS)} coins`);
    await shopStop(q, 'horror-meals', ALFONSE, /^alfonse the waiter$/i, short);
}

/**
 * The runes of Horror from the Deep that Betty sells: what sweep.ts resolveHorrorCastRunes stages for 50 chaos casts, with
 * the elements of the teleports between Port Sarim and the lighthouse on top. Without them the quest's preparation went from
 * Thormac to Falador and Port Sarim and back north: 539 to 545 ticks in five practice runs.
 */
export const HORROR_RUNES: ShopItems = [{ id: 562, name: /^chaos rune$/i, count: 50 }, { id: 557, name: /^earth rune$/i, count: 105 }, { id: 555, name: /^water rune$/i, count: 105 }, { id: 556, name: /^air rune$/i, count: 230 }];
/** The blood or death runes that make the chaos runes needless (presets-long.ts HD_ITEMS). */
const HORROR_BETTER_CASTS = 40;
/** The runes that the account lacks for the fight with the Dagannoth Mother, none when the quest is no longer to be started. */
export const horrorRunesShort = (flags: Flags, owned: CountOf): ShopItems =>
    !passingShort(flags, 0, [{ quest: 'Horror from the Deep', count: 1 }]) || [565, 560].some(id => owned(id) >= HORROR_BETTER_CASTS) ? []
        : HORROR_RUNES.map(i => ({ ...i, count: i.count - owned(i.id) })).filter(i => i.count > 0);
/** What Betty asks for these runes with `shelf` in stock. */
export const horrorRuneCoins = (short: ShopItems, shelf: CountOf = () => BETTY_SHOP.base): number =>
    sumCounts(short.map(i => ({ count: Array.from({ length: i.count }, (_, k) => bettyAsks(i.id, shelf(i.id) - k)).reduce((a, b) => a + b, 0) })));
const FEATHER = 314, GERRANT: Tile = { x: 3013, z: 3225, level: 0 };
/** The feathers of the ogre arrows (presets-rest.ts quest_chompybird), and their price with room for a low shelf. */
const CHOMPY_FEATHERS: Use = { quest: 'Big Chompy Bird Hunting', count: 68 }, FEATHER_COINS = 250;
const feathersShort = (flags: Flags, owned: CountOf): number => passingShort(flags, owned(FEATHER), [CHOMPY_FEATHERS]);
/** The coins and the new pack slots of the two shops, both 0 when the bank cannot also pay the bars and the meals. The purse
 *  holds a quarter more than Betty asks at a full shelf: the tour spends runes on its way, and other players buy there. */
export function sarimPurse(flags: Flags, o: { pack: Rows; bank: Rows }, env: Readonly<Record<string, string | undefined>> = process.env): { coins: number; slots: number } {
    const owned: CountOf = id => countById(o.pack, id) + countById(o.bank, id), runes = horrorRunesShort(flags, owned), feathers = feathersShort(flags, owned);
    const coins = Math.ceil(1.25 * horrorRuneCoins(runes)) + (feathers ? FEATHER_COINS : 0);
    if (env[SARIM_SHOPS_ENV] !== '1' || countById(o.bank, COINS) < coins + BARCRAWL_FULL_COST + HUDO_COINS + HORROR_MEAL_COINS) return { coins: 0, slots: 0 };
    return { coins, slots: [...runes.map(i => i.id), ...(feathers ? [FEATHER] : [])].filter(id => !countById(o.pack, id)).length };
}
/** On the Barcrawl, from the Rusty Anchor to the ship: Betty, 38 tiles west, and Gerrant between her and the dock. `keep` is
 *  what the bars left still cost. */
export async function sarimShopsStop(q: Handle, keep: number): Promise<void> {
    if (!passingStopsOn() || process.env[SARIM_SHOPS_ENV] !== '1') return;
    const short = horrorRunesShort(flagsOf(q), id => owned(q, id)), purse = () => q.cnt(COINS) - keep;
    if (short.length && (freeSlots(q) < short.filter(i => !q.cnt(i.id)).length || purse() < horrorRuneCoins(short))) skipped('horror-runes', short[0]!.id, `${freeSlots(q)} free slots, ${purse()} coins`);
    else if (short.length) await atShop(q, 'horror-runes', short[0]!.id, BETTY, /^betty$/i, async () => {
        const cost = horrorRuneCoins(short, id => countById((q.st()?.shop?.shopItems ?? []) as { id: number; count: number }[], id));
        return purse() < cost ? `the shelf asks ${cost} of ${purse()} coins` : clickAll(q, short);
    });
    const feathers = feathersShort(flagsOf(q), id => owned(q, id));
    if (!feathers) return;
    if (purse() < FEATHER_COINS || !freeSlots(q)) return skipped('feathers', FEATHER, `${freeSlots(q)} free slots, ${purse()} coins`);
    await shopStop(q, 'feathers', GERRANT, /^gerrant$/i, [{ id: FEATHER, name: /^feather$/i, count: feathers }], 8);
}

const ROPE = 954, AEMAD: Tile = { x: 2613, z: 3293, level: 0 };
/** The price of three ropes and a ball of wool with room for a low shelf (adventurershop.inv). */
export const AEMAD_COINS = 100;
const AEMAD_STOCK: readonly { id: number; name: RegExp; uses: readonly Use[] }[] = [
    { id: 1759, name: /^ball of wool$/i, uses: [{ quest: 'Monkey Madness', count: 1 }] },
    { id: ROPE, name: /^rope$/i, uses: [{ quest: 'Digsite Quest', count: 2 }, { quest: 'Shilo Village', count: 1 }] },
];
/** What Aemad sells of the things that later quests need and the account does not own. */
export const aemadShort = (flags: Flags, owned: (id: number) => number): ShopItems =>
    AEMAD_STOCK.map(i => ({ id: i.id, name: i.name, count: passingShort(flags, owned(i.id), i.uses) })).filter(i => i.count > 0);
/**
 * From the imps south of Ardougne to its bank (route/strict-imp-beads.ts STRICT_IMP_AEMAD): the ropes and the ball of wool
 * at Aemad's, 55 tiles off that way (extra:imp-exit-aemad beside extra:imp-exit-plain). It saves the rope trip of
 * thieve-knights (extra:knights-to-imp-owned beside extra:knights-to-imp-ropes) and the walk for shears, a sheep and a
 * wheel (extra:fletch-10-row-fold beside extra:fletch-10-row-live). A row without the stop's items still runs its own step.
 */
export async function aemadStop(q: StopHandle): Promise<void> {
    const short = aemadShort(flagsOf(q), id => owned(q, id));
    if (!short.length) return;
    if (freeSlots(q) < sumCounts(short) || q.cnt(COINS) < AEMAD_COINS) return skipped('aemad', short[0]!.id, `${freeSlots(q)} free slots, ${q.cnt(COINS)} coins`);
    await shopStop(q, 'aemad', AEMAD, /^(aemad|kortan)$/i, short);
}

const DRESS_SHOP: Tile = { x: 3281, z: 3398, level: 0 }, DIG_KIT_COINS = 20;
/** The worn kit of the Dig Site's level-1 digs (area_digsite.rs2 dig_level_1_site), 7 coins each here (varrock.inv fancyclothesstore). */
const DIG_KIT: readonly { id: number; name: RegExp }[] = [{ id: 1059, name: /^leather gloves$/i }, { id: 1061, name: /^leather boots$/i }];
export const digKitShort = (onHand: (id: number) => number): ShopItems => DIG_KIT.filter(i => onHand(i.id) === 0).map(i => ({ ...i, count: 1 }));
const digKitOrder = (q: StopHandle): ShopItems => !passingStopsOn() ? []
    : digKitShort(id => q.cnt(id) + ((q.st()?.equipment ?? []) as { id: number }[]).filter(e => e.id === id).length);
/** Whether the walk from the museum to the exam centre goes into the shop beside it. */
export const digKitDue = (q: StopHandle): boolean => { const n = digKitOrder(q).length; return n > 0 && freeSlots(q) >= n && q.cnt(COINS) >= DIG_KIT_COINS; };
/**
 * In the Digsite Quest, on the walk back from the museum: the leather gloves and boots with which the trowel finds the opal
 * at the level-1 site (1 dig in 12, 8 ticks each) in place of the tray (3 pans in 40, 9 ticks each, and a cut can crush it).
 * Practice: extra:dig-sweep-kharid-opal-shop against extra:dig-sweep-kharid-opal-pan.
 */
export async function digKitStop(q: StopHandle): Promise<void> {
    if (digKitDue(q)) await shopStop(q, 'dig-kit', DRESS_SHOP, /^fancy dress shop owner$/i, digKitOrder(q));
}

const RITUAL: Use = { quest: 'Druidic Ritual', count: 1 };
const CHEESE = 1985, WITCH_CHEESE: Use = { quest: "Witch's House", count: 1 };
export const RAW_RAT = 2134;
/** What the later quests take from Wydin's shelf (port_sarim.inv wydinstore: raw beef 1, raw chicken 1, cheese 3). */
export const WYDIN_ERRANDS: readonly { id: number; name: RegExp; use: Use }[] = [
    { id: 2132, name: /^raw beef$/i, use: RITUAL },
    { id: 2138, name: /^raw chicken$/i, use: RITUAL },
    { id: CHEESE, name: /^cheese$/i, use: WITCH_CHEESE },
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
/** The logs that Commander Montai of Tree Gnome Village takes (area_gnome). Its sweep picks them up 14 tiles from the bear. */
const MONTAI_LOGS: Use = { quest: 'Tree Gnome Village', count: 6 };
/** Whether the bear stop runs: the ritual lacks the meat, Tree Gnome Village comes next, and each log keeps its slot. */
export const bearDue = (flags: Flags, owned: (id: number) => number, o: { free: number; logs: number }): boolean =>
    passingShort(flags, owned(RAW_BEAR), [RITUAL]) > 0 && flags?.find(f => f.name === MONTAI_LOGS.quest)?.state !== 'complete'
    && o.free > Math.max(0, MONTAI_LOGS.count - o.logs);
/** At the end of Fight Arena: the bear meat of Druidic Ritual. */
export async function bearStop(q: Handle): Promise<void> {
    if (!passingStopsOn() || !bearDue(flagsOf(q), id => owned(q, id), { free: freeSlots(q), logs: q.cnt(LOGS) })) return;
    await logged('gnome-bear', q, RAW_BEAR, () => gatherNear(q, [{ id: RAW_BEAR, count: 1, how: 'kill' }], GNOME_BEAR, 8));
}

const WITCHAVEN_BEAR: Tile = { x: 2706, z: 3330, level: 0 };
/** Whether the Witchaven bear stop runs: the ritual lacks the meat, the pack has room, and melee beats a level-21 bear. */
export const seaslugBearDue = (flags: Flags, owned: (id: number) => number, o: { free: number; attack: number; strength: number }): boolean =>
    passingShort(flags, owned(RAW_BEAR), [RITUAL]) > 0 && o.free > 0 && killStyle(RAW_BEAR, o.attack, 1, 1, o.strength) === 'melee';
/** At the end of Sea Slug: the bear meat of Druidic Ritual from the bears north of Witchaven. */
export async function seaslugBearStop(q: StopHandle): Promise<void> {
    const skills = (q.st()?.skills ?? []) as { name: string; baseLevel?: number; level?: number }[];
    const base = (name: string) => { const s = skills.find(k => k.name === name); return s?.baseLevel ?? s?.level ?? 1; };
    if (!passingStopsOn() || !seaslugBearDue(flagsOf(q), id => owned(q, id), { free: freeSlots(q), attack: base('Attack'), strength: base('Strength') })) return;
    await logged('witchaven-bear', q, RAW_BEAR, () => gatherNear(q, [{ id: RAW_BEAR, count: 1, how: 'kill' }], WITCHAVEN_BEAR, 16));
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
    if (freeSlots(q) < count + DRAGON_PICKUP_SLOTS) return skipped('onions', ONION, `${freeSlots(q)} free slots`);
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

// The first rows of a strict account. Witch's House and Tree Gnome Village gather far from these spawns: live HaggisNew
// staged Witch's House for 280 ticks with the gloves at Edgeville, and waited 102 ticks logged out for the logs of Tree
// Gnome Village. The caller decides whether a stop runs. A stop takes what lies in view and waits for no respawn, so a
// spawn that another player holds costs 2 ticks, and the later quest gathers the item itself.
const GLOVES = 1059;
const WITCH_GLOVES: Use = { quest: "Witch's House", count: 1 };
const URHNEY_GLOVES: readonly Tile[] = [{ x: 3234, z: 3151, level: 0 }];
/**
 * In Father Urhney's hut, 6 tiles from its door: the gloves of the gate in Witch's House, worn, so they take no slot.
 * Cost: extra:ghost-fresh-gloves beside extra:ghost-fresh-knife. Gain: extra:sweep-ball-draynor-worn and
 * extra:sweep-ball-draynor-worn-cheese beside extra:sweep-ball-draynor-gather.
 */
export async function urhneyGlovesStop(q: StopHandle): Promise<void> {
    if (freeSlots(q) < 1 || !passingShort(flagsOf(q), owned(q, GLOVES), [WITCH_GLOVES])) return;
    await logged('urhney-gloves', q, GLOVES, () => takeInView(q, GLOVES, URHNEY_GLOVES, { count: 1, needed: 0, wait: 0 }));
    const slot = q.s.sdk.getInventory().find(i => i.id === GLOVES)?.slot;
    if (slot !== undefined) await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 2, reason: 'SDK' });
}

/** The nook south of the ladder in the Wizards' Tower. */
const TOWER_LOGS: readonly Tile[] = [{ x: 3106, z: 3160, level: 0 }, { x: 3106, z: 3159, level: 0 }, { x: 3105, z: 3159, level: 0 }];
/** On The Restless Ghost's way to the tower's ladder: three of Montai's six logs (extra:ghost-fresh-logs). The three spawns near
 *  him respawn too slowly for one visit, so a row that comes with fewer stops and goes on after a relog
 *  (extra:sweep-tree-arena-rest beside extra:sweep-tree-arena-logs). One slot stays free for the skull. */
export async function towerLogsStop(q: StopHandle): Promise<void> {
    const count = Math.min(TOWER_LOGS.length, passingShort(flagsOf(q), owned(q, LOGS), [MONTAI_LOGS]), freeSlots(q) - 1);
    if (count > 0) await logged('tower-logs', q, LOGS, () => takeInView(q, LOGS, TOWER_LOGS, { count, needed: 0, wait: 0 }));
}

/** False once Montai has his logs. An unread quest list counts as open. */
export const montaiWantsLogs = (q: StopHandle): boolean => flagsOf(q)?.find(f => f.name === MONTAI_LOGS.quest)?.state !== 'complete';

const CHEESE_STAND: Tile = { x: 3084, z: 3260, level: 0 }, AGGIE_CHEESE: readonly Tile[] = [{ x: 3083, z: 3260, level: 0 }];
/**
 * From Ned to Betty: the cheese on Aggie's table for the mouse of Witch's House, 38 tiles more than the plain way
 * (extra:kitchen-to-waterfall-cheese beside extra:kitchen-to-waterfall-walk). The sweep of Witch's House walks 62 ticks for it
 * (extra:sweep-ball-draynor-worn-cheese beside extra:sweep-ball-draynor-worn). The other cheese lies in the Wilderness.
 */
export async function aggieCheeseStop(q: StopHandle, walk = async (to: Tile): Promise<{ ok: boolean }> =>
    goTo(q.s, await getWorld(), to, accountOf(q.s), { legTimeoutTicks: 100 })): Promise<void> {
    if (freeSlots(q) < 1 || !passingShort(flagsOf(q), owned(q, CHEESE), [WITCH_CHEESE])) return;
    await logged('aggie-cheese', q, CHEESE, async () => (await walk(CHEESE_STAND)).ok
        ? takeInView(q, CHEESE, AGGIE_CHEESE, { count: 1, needed: 0, wait: 0, table: true })
        : `no walk to ${CHEESE_STAND.x},${CHEESE_STAND.z}`);
}

const NED: Tile = { x: 3100, z: 3258, level: 0 }, BETTY: Tile = { x: 3012, z: 3259, level: 0 };
/** Ned's price for a rope (ned.rs2). A new account owns 25 coins. */
const NED_COINS = 15;
const AIR_RUNE = 556, EARTH_RUNE = 557, MIND_RUNE = 558, BODY_RUNE = 559;
/** The rope and the six runes of each element that Waterfall Quest takes. The starter pack holds four of the earth runes. */
const WATERFALL_ROPE: Use = { quest: 'Waterfall Quest', count: 1 }, WATERFALL_RUNES: Use = { quest: 'Waterfall Quest', count: 6 };
/** Betty's shop (port_sarim.npc betty, port_sarim.inv magicshop): her multipliers, the default stock and the cost of each rune
 *  traded here. passing-stops.test.ts holds it equal to the content. */
export const BETTY_SHOP: Readonly<{ sell: number; buy: number; delta: number; base: number; cost: Readonly<Record<number, number>> }> =
    { sell: 1000, buy: 600, delta: 10, base: 1000, cost: { 555: 4, 562: 15, [AIR_RUNE]: 4, [EARTH_RUNE]: 4, [MIND_RUNE]: 3, [BODY_RUNE]: 3 } };
/** What Betty asks for one rune with `stock` on the shelf: an earth rune costs 4 coins at 1,000, 8 at 876 and 24 at 500 or less. */
export const bettyAsks = (id: number, stock: number): number => shopUnitPrice(BETTY_SHOP.cost[id]!, BETTY_SHOP.sell, BETTY_SHOP.delta, stock, BETTY_SHOP.base);
/** What she pays for one (shop.rs2 adjusted_item_cost_selling). A low shelf pays no more, and a full one can pay 0. */
const bettyPays = (id: number, stock: number): number =>
    Math.floor(Math.max(100, BETTY_SHOP.buy - Math.max(0, stock - BETTY_SHOP.base) * BETTY_SHOP.delta) * BETTY_SHOP.cost[id]! / 1000);

/** The starter runes that pay a dear earth rune. The rows up to Legends' Quest take no mind and no body rune, and that quest
 *  takes one mind rune, so the bank keeps `leave` of them. */
const BETTY_PURSE: readonly { id: number; leave: number }[] = [{ id: MIND_RUNE, leave: 1 }, { id: BODY_RUNE, leave: 0 }];
/** What the pack brings to Betty beside its coins: nothing when Waterfall Quest lacks no earth rune. */
export const bettyPurse = (q: StopHandle): typeof BETTY_PURSE =>
    passingShort(flagsOf(q), owned(q, EARTH_RUNE), [WATERFALL_RUNES]) > 0 ? BETTY_PURSE : [];

/**
 * What to sell for `earth` earth runes: the mind and body runes in any case, because the ores of Doric's Quest need their
 * slots, then the fewest air runes over the six of Waterfall Quest. `coins` is what the pack holds after the sale: less than
 * `cost` when even the air runes do not reach, and then they stay.
 */
export function bettySale(earth: number, coins: number, shelf: CountOf, pack: CountOf): { cost: number; coins: number; sell: { id: number; count: number }[] } {
    let cost = 0;
    for (let k = 0; k < earth; k++) cost += bettyAsks(EARTH_RUNE, shelf(EARTH_RUNE) - k);
    const sell = BETTY_PURSE.map(p => ({ id: p.id, count: pack(p.id) })).filter(i => i.count > 0);
    for (const { id, count } of sell) for (let k = 0; k < count; k++) coins += bettyPays(id, shelf(id) + k);
    const spare = pack(AIR_RUNE) - WATERFALL_RUNES.count;
    let airs = 0, more = 0;
    while (coins + more < cost && airs < spare) more += bettyPays(AIR_RUNE, shelf(AIR_RUNE) + airs++);
    if (airs === 0 || coins + more < cost) return { cost, coins, sell };
    return { cost, coins: coins + more, sell: [...sell, { id: AIR_RUNE, count: airs }] };
}
/** Sell 10 and Sell 5 for a whole stack: a click sells what is left when the stack is smaller. */
const stackClicks = (count: number): number[] => [...Array<number>(Math.floor(count / 10)).fill(10), ...(count % 10 > 5 ? [10] : count % 10 > 1 ? [5] : count % 10 ? [1] : [])];

/** How long the account stands at a shelf with too few earth runes. One comes back each 10 ticks, so two come within this time,
 *  and the later walk from Doric to Betty and back is longer. */
const BETTY_WAIT_TICKS = 25;
/** With Betty's shop open: sells what bettySale names and buys `count` earth runes, all clicks in one tick. The server reads five
 *  clicks a tick, so a full shelf takes one tick and a low one two. */
export async function bettyTrade(q: StopHandle, count: number): Promise<string | null> {
    const rows = () => (q.st()?.shop?.shopItems ?? []) as { id: number; slot: number; count: number }[], shelf: CountOf = id => countById(rows(), id);
    const goal = q.cnt(EARTH_RUNE) + count, end = q.T() + BETTY_WAIT_TICKS;
    for (let refused = 0; q.cnt(EARTH_RUNE) < goal;) {
        const short = goal - q.cnt(EARTH_RUNE), row = rows().find(i => i.id === EARTH_RUNE);
        if (!row || refused === 2 || q.T() >= end) return `not bought ${EARTH_RUNE}`;
        const sale = bettySale(short, q.cnt(COINS), shelf, q.cnt), pays = sale.coins >= sale.cost;
        const buy = pays ? Math.min(short, row.count) : 0, after = q.cnt(EARTH_RUNE) + buy, left = sale.sell.map(i => ({ id: i.id, count: q.cnt(i.id) - i.count }));
        const slot = (id: number) => q.s.sdk.getInventory().find(i => i.id === id)!.slot;
        if (sale.sell.length || buy) console.log(`QUEST_BETTY_TRADE ${JSON.stringify({ shelf: row.count, buy, cost: sale.cost, coins: q.cnt(COINS), sell: sale.sell })}`);
        await Promise.all([
            ...sale.sell.flatMap(i => (i.id === AIR_RUNE ? tickPackets(i.count, i.count) : stackClicks(i.count)).map(amount => ({ type: 'shopSell' as const, slot: slot(i.id), amount }))),
            ...tickPackets(buy).map(amount => ({ type: 'shopBuy' as const, slot: row.slot, amount })),
        ].map(click => q.s.direct({ ...click, reason: 'SDK' })));
        await q.waitUntil(() => q.cnt(EARTH_RUNE) >= after && left.every(i => q.cnt(i.id) <= i.count), 4);
        if (!pays) return `${short} earth runes cost ${sale.cost} coins and the pack holds ${q.cnt(COINS)}`;
        if (q.cnt(EARTH_RUNE) < after) refused++;
        else if (q.cnt(EARTH_RUNE) < goal) await waitShelfBuying(q.s, { itemId: EARTH_RUNE, held: () => q.cnt(EARTH_RUNE), timeoutTicks: Math.max(1, end - q.T()) });
    }
    return null;
}

/** What a new account still lacks for Waterfall Quest and can pay, with Betty's shelf full. No earth runes without a way to the
 *  rope: six of them in the pack then stand for the whole kit. */
export function waterfallKitShort(flags: Flags, owned: CountOf, pack: CountOf): { rope: boolean; earth: number } {
    const lacks = passingShort(flags, owned(ROPE), [WATERFALL_ROPE]) > 0, rope = lacks && pack(COINS) >= NED_COINS;
    const earth = passingShort(flags, owned(EARTH_RUNE), [WATERFALL_RUNES]);
    const sale = bettySale(earth, pack(COINS) - (rope ? NED_COINS : 0), () => BETTY_SHOP.base, pack);
    return { rope, earth: rope === lacks && sale.coins >= sale.cost ? earth : 0 };
}
/** The most that the pack holds at the start of Doric's Quest: with one item more its sweep banks the rope of Waterfall Quest
 *  (hosted run 51767230945). So runes that Betty did not take are dropped. */
const DORIC_PACK = 14;
/**
 * From the Draynor bank to the clay of Doric's Quest at Rimmington: Ned's rope and Betty's two earth runes, 46 tiles more
 * than the plain way. Waterfall Quest then needs no shop, and the account can go on from Doric straight to Almera
 * (extra:kitchen-to-waterfall-kit beside extra:kitchen-to-waterfall-live). Without them its sweep buys them as before.
 * From Doric the walk over White Wolf Mountain is shorter than the two boats (extra:kitchen-to-waterfall-walk), and with
 * Prayer 43 the prayer guard blocks each wolf (extra:walk-wolf-mountain-prayer-47).
 *
 * Ned leaves 10 of the 25 coins, and other players buy Betty's earth runes: seven live runs found 16, 21, 58, 876 and three
 * times 1,000 of them, so two cost 8 to 48 coins. The starter runes pay the rest (extra:kitchen-to-waterfall-walk-low and
 * extra:kitchen-to-waterfall-walk-dear beside extra:kitchen-to-waterfall-live-low).
 */
export async function waterfallKitStop(q: StopHandle, cheese = false, visit = {
    ned: () => logged('ned', q, ROPE, () => gatherNear(q, [{ id: ROPE, count: 1, how: 'npc' }], NED, 4)),
    betty: (earth: number) => atShop(q, 'betty', EARTH_RUNE, BETTY, /^betty$/i, () => bettyTrade(q, earth)),
}): Promise<void> {
    const short = () => waterfallKitShort(flagsOf(q), id => owned(q, id), q.cnt), purse = bettyPurse(q);
    if (short().rope && freeSlots(q) > 0) await visit.ned();
    if (cheese) await aggieCheeseStop(q);
    const { rope, earth } = short();
    if (earth > 0 && !rope) await visit.betty(earth);
    else if (purse.length) skipped('betty', EARTH_RUNE, `${owned(q, ROPE)} ropes, ${q.cnt(COINS)} coins`);
    const unsold = q.s.sdk.getInventory().filter(i => purse.some(p => p.id === i.id));
    if (!unsold.length || q.inv().length <= DORIC_PACK) return;
    await Promise.all(unsold.map(i => q.s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
    console.log(`QUEST_BETTY_DROP ${JSON.stringify(unsold.map(i => ({ id: i.id, count: i.count })))}`);
}

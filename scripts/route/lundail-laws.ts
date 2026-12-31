// Law runes from Lundail (Mage Arena cellar, mage_arena.inv stock9=lawrune,250,300) banked for the teleports of later
// quest sweeps. The trip is legends-prep.ts acquireCosmicRunes through the Ardougne lever; regicide-prep.ts
// lundailLawTrip sizes the buy (the laws short, with a slash item and coins in the bank). A sweep with no law rune walks
// each teleport: Family Crest walked its 6 (IronHaggis plan-47 log:170-210, about 1,300 ticks) and Biohazard took a
// spirit tree for its Ardougne Teleport leg (plan-49 log:115-122).
// Usage: bun scripts/route/lundail-laws.ts <account> <laws to hold in the bank> [RUNES_HELD=<rune id>:<bank count>,...]
//   The trip buys the elemental, cosmic and nature runes of RUNES_HELD before the laws: a dear law shelf costs laws only.
//   [MAGIC_PENDING_XP=quests: NATURES_TO_LEVEL counts the Magic XP that open quests still pay]
//   [RUNES_IF_FUNDED=<rune id>:<bank count>,...: bought only when the self-fund alchs leave the coins for them]
//   [NATURES_TOTAL=<natures the Superheat row needs> NATURES_LEAVE=<natures to leave on the shelf for the alch row>]
//   [LAPS_TO_AGILITY=<level>: laps of the Wilderness Agility course on the way out, less the Agility XP of open quests]
//   [LAPS_OFF=1: no laps, also when LAPS_TO_AGILITY names a level. A hunter who comes at each login leaves no time for a lap]
//   ["LATE_QUESTS=<journal name>,...": quests whose Magic and Agility XP come too late to count]
//   [LAWS_MIN=<laws>: a shelf that leaves fewer gets one logged-out wait in the cellar, one law for each 300 ticks]
//   [LOOK=1 with 0 laws: walk in, record the shelf (SHOP_SEEN, LUNDAIL_LOOK), buy nothing and leave]
//   [NATURE_WAIT=<ticks>: the most ticks logged out in the cellar for the natures that the shelf lacks, one hour at a time,
//    and then for the laws of LAWS_MIN, before the trip buys them]
//   [LAW_FLOOR=<laws>: the laws to own at any price; the rest only as cheap as from a full shelf, because a later shop sells them]
//   [THIN_WAIT=<ticks>: the most ticks of one logged-out wait in the cellar for a cheaper law shelf]
//   [HELD_WAIT=<ticks>: the most ticks logged out in the cellar for the natures of RUNES_HELD that the purchase left short]
//   A player who can attack ends the walk between the levers with a logout before his first hit (site-census.ts wild-course),
//   and the next login goes on from the same tile. PRACTICE_FEED=1 reads the feed of a practice world (extra:lundail-hunted-*).
//   [PACK_KEEP=<item id>:<count>,...: what the pack holds at the end, for a later row that casts before it sees a bank]
// Practice: extra:early-order-lundail-first plays the trip before Imp Catcher and extra:early-order-live leaves it out;
// extra:lundail-laws-after-slug is the same trip after Sea Slug; extra:lundail-pack-keep has the stops;
// extra:early-order-dear-laws finds 95 laws on the shelf; extra:lundail-laws-cellar-teleport leaves the cellar by a cast;
// extra:lundail-look only reads the shelf; extra:lundail-laps-off walks out from the gap between the webs with LAPS_OFF=1.
import { shelfClock } from '../../packages/core/src/shop-memory';
import { parsePackKeep, withdrawPackKeep } from '../../packages/core/src/bank-fast';
import {
    bankCounts,
    depositAllExcept,
    openBankChecked,
    unequipAll,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { canSlashLundail, acquireCosmicRunes, cellarTeleportKnown, inLundailCellar, lundailExitLaws, lundailStartBank, lundailMayGoOn, lundailMayStart, lundailTravelLaws, onLundailWay, onWildLapsWay, wildHunterError, type LundailGuard } from '../../packages/workers/src/quest/legends-prep';
import { pendingQuestAgilityXp, wildernessLapsTo } from '../../packages/workers/src/agility/courses';
import { questFlags } from '../../packages/core/src/quest-status';
import { accountServer } from '../../packages/core/src/quest-complete';
import { censusExclude, LUNDAIL_WAY_WORD, playersIn, playersInView, SITE_CLEARED_ENV, siteBox, SiteQuiet, siteQuietTicks, throughLever, type Mover, type RosterRow } from '../../packages/core/src/site-census';
import { ownedAccounts } from '../../packages/core/src/tradeguard';
import { inWilderness } from '../../packages/core/src/danger';
import type { Session } from '../../packages/core/src/inprocess';
import { waitUntil } from '../../packages/core/src/ticks';
import { connectRadar, planWildernessEscape, Radar, slashWebThrough } from '../../packages/workers/src/pvp/wild-rules';
import { isLiveWorld, LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { parseLateQuests, pendingQuestMagicXp, LUNDAIL_FOR_PRESETS, LUNDAIL_SHELF, LUNDAIL_TOPUP_MIN, NATURE_RUNE as NATURE, SELF_FUND_ALCH_ITEMS, SELF_FUND_FIRE_STAVES, lundailAlchCasts, lundailPresetRunes, lundailSelfFundPlan, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { shelfShortSinceSeen } from '../../packages/workers/src/quest/sweep-plan';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { openQuest } from '../generated/quest-lib';
import { mealIds } from '../../packages/core/src/meals';
import { lundailLawCoins, lundailLawTrip } from './regicide-prep';
import { LUNDAIL_RUNES, lundailHeldShort, parseRunesHeld, type LundailLine } from '../../packages/workers/src/quest/lundail-runes';

export { LUNDAIL_RUNES, lundailHeldShort, parseRunesHeld };

const LAW = 563;
/** Air, water, earth, fire and mind: the runes that the rune shops of the towns restock. */
const TOWN_RUNES: ReadonlySet<number> = new Set([556, 555, 557, 554, 558]);
const ARDOUGNE_NORTH_BANK = { x: 2618, z: 3332, level: 0 };

export { LUNDAIL_FOR_PRESETS, LUNDAIL_TOPUP_MIN };

/** Law shortfall ignoring pre-trip bank coins (used when cellar self-fund High Alch pays for the buy). */
export function lundailRawLawShort(bank: Readonly<Record<number, number>>, want: number): number {
    if (!canSlashLundail(bank)) return 0;
    return Math.max(0, want - (bank[LAW] ?? 0));
}

/** After a death the pack holds the kept weapon, and it can be the only one that cuts the webs. The trip plans from the bank, so it banks the weapon first. */
export const onlySlashInPack = (bank: Readonly<Record<number, number>>, worn: readonly { id: number }[], pack: readonly { id: number }[]): boolean =>
    !canSlashLundail(bank) && !worn.some((i) => canSlashLundail({ [i.id]: 1 })) && pack.some((i) => canSlashLundail({ [i.id]: 1 }));

/** Law runes to buy on a Lundail trip: full shortfall when cellar self-fund pays, else coin-gated lundailLawTrip. */
export function lundailTripLawShort(bank: Readonly<Record<number, number>>, want: number, selfFundEligible: boolean): number {
    return selfFundEligible ? lundailRawLawShort(bank, want) : lundailLawTrip(bank, want);
}

/** The end text of a trip that bought no laws for lack of coins: what the bank holds, and what the trip needs. */
export function lundailCoinsShort(bank: Readonly<Record<number, number>>, want: number, selfFundEligible: boolean): string {
    const short = lundailRawLawShort(bank, want);
    return short > 0 && !lundailTripLawShort(bank, want, selfFundEligible) ? ` coins=${bank[995] ?? 0} need=${lundailLawCoins(bank, short)}` : '';
}

/** The runes other than laws that the presets need beyond the bank, each a Lundail stock line; none without a slash item. */
export function lundailRunesShort(
    bank: Readonly<Record<number, number>>,
    presets: Readonly<Record<string, { inventory: readonly { id: number; count: number }[] }>>,
    keys: readonly string[] = LUNDAIL_FOR_PRESETS,
): { id: number; pattern: RegExp; short: number }[] {
    if (!canSlashLundail(bank)) return [];
    return [...lundailPresetRunes(presets, keys)].map(([id, n]) => ({ id, pattern: LUNDAIL_RUNES[id]!, short: n - (bank[id] ?? 0) })).filter((r) => r.short > 0);
}

/** The nature runes short of High Alchemy casts from `magicXp` to `toLevel`, as a Lundail stock line; none without a
 *  slash item or a level (env NATURES_TO_LEVEL of the magic-alch-lundail stage), and at most one for each of `items`. */
export function lundailNaturesShort(
    bank: Readonly<Record<number, number>>,
    magicXp: number,
    toLevel: number | undefined,
    items = Infinity,
): { id: number; pattern: RegExp; short: number }[] {
    if (toLevel === undefined || !canSlashLundail(bank)) return [];
    const short = Math.min(items, lundailAlchCasts(magicXp, toLevel)) - (bank[NATURE] ?? 0);
    return short > 0 ? [{ id: NATURE, pattern: LUNDAIL_RUNES[NATURE]!, short }] : [];
}

/** One stock line for each rune: the largest shortfall that any list gives it. */
export function mergeRuneShort(...lists: LundailLine[][]): LundailLine[] {
    const byId = new Map<number, LundailLine>();
    for (const r of lists.flat()) if ((byId.get(r.id)?.short ?? 0) < r.short) byId.set(r.id, r);
    return [...byId.values()];
}

/**
 * The rune lines one Lundail trip buys. RUNES_HELD names the whole rune list: the preset runes of a later row (Family
 * Crest's 24 deaths) stay that row's buy, so their coins are not spent before the alch row's natures. The hosted probe
 * run 50004404135 bought them with the float: 3,541 coins against the float's 2,047.
 */
export function lundailTripRunes(
    bank: Readonly<Record<number, number>>,
    presets: Parameters<typeof lundailRunesShort>[1],
    magicXp: number,
    naturesTo: number | undefined,
    held: Readonly<Record<number, number>>,
    items?: number,
): LundailLine[] {
    return mergeRuneShort(
        Object.keys(held).length ? [] : lundailRunesShort(bank, presets),
        lundailNaturesShort(bank, magicXp, naturesTo, items),
        lundailHeldShort(bank, held),
    );
}

/** The laps that pay for a trip with no runes to buy: a death on the course leaves the laws of the trip in the bank. */
const LAPS_ALONE_MIN = 3;

/** Mage_arena.inv restocks one nature in this many ticks. */
const NATURE_RESTOCK_TICKS = 300;
/** The natures that pay for a trip of 286 ticks alone, also when more are short. */
const NATURES_ALONE = 100;

/**
 * Whether Lundail's shelf cannot have restocked `natures` (at most NATURES_ALONE) since the account last saw it. Live
 * Haggisnt went back for 35 natures 59 minutes after it had bought the shelf empty: 286 ticks, and the shelf held 5.
 */
export const lundailNatureShelfShort = (account: string, natures: number, now = shelfClock(), base?: string): boolean =>
    shelfShortSinceSeen(account, "Lundail's Arena-side Rune Shop", NATURE, Math.min(natures, NATURES_ALONE), NATURE_RESTOCK_TICKS, now, base);

/** The laws of a trip, from the bank before and after it: the ones that came, and the ones still short of `want`. */
export function lundailLawsBought(before: number, after: number, want: number): { bought: number; short: number } {
    const short = Math.max(0, want - after);
    return { bought: Math.max(0, want - before - short), short };
}
/** The other runes of a trip. `asked`: what it went for (`short` at its start). `stock`: the account at that time. */
export const lundailRuneReport = (asked: readonly { id: number; short: number }[], stock: Readonly<Record<number, number>>, bank: Readonly<Record<number, number>>) =>
    asked.map(r => ({ id: r.id, want: r.short, ...lundailLawsBought(stock[r.id] ?? 0, bank[r.id] ?? 0, (stock[r.id] ?? 0) + r.short), banked: bank[r.id] ?? 0 }));

/**
 * Whether a bank outside the cellar starts a trip for these runes. Fewer than LUNDAIL_TOPUP_MIN natures alone do not pay for
 * one: 16 natures are 26,000 Magic XP, the trip is about 430 ticks from Lumbridge, and the teleports of the quest rows
 * (875 to 1,525 XP each) train the same XP. An element or mind rune starts a trip only when the step names it in
 * `ordered` (RUNES_HELD, RUNES_IF_FUNDED): Aubury and Betty sell them, and the sweep of the preset buys them there. The
 * trip takes 284 to 351 ticks. `lapsDue` laps of the Wilderness course start one from LAPS_ALONE_MIN: a lap takes 62 ticks
 * live, and the gnome course takes about 226 for its XP. `shelfShort` says that the shelf cannot hold so many natures yet
 * (lundailNatureShelfShort).
 */
export function lundailTripPays(lawShort: number, runes: readonly { id: number; short: number }[], ordered: Readonly<Record<number, number>> = {}, lapsDue = 0, shelfShort: (natures: number) => boolean = () => false): boolean {
    return lawShort > 0 || lapsDue >= LAPS_ALONE_MIN || runes.some((r) => r.id === NATURE ? r.short >= LUNDAIL_TOPUP_MIN && !shelfShort(r.short) : !TOWN_RUNES.has(r.id) || (ordered[r.id] ?? 0) > 0);
}

/**
 * The RUNES_IF_FUNDED lines, when the coins that the self-fund alchs leave (`endCoins`) pay for the runes they add to
 * `lines`; else none. No knight farm pays for them: without them the later row buys its runes at Betty.
 */
export function lundailFundedRunes(
    lines: readonly { id: number; short: number }[],
    funded: readonly { id: number; pattern: RegExp; short: number }[],
    endCoins: number,
): { id: number; pattern: RegExp; short: number }[] {
    const already = (id: number) => lines.find((l) => l.id === id)?.short ?? 0;
    const added = funded.reduce((sum, r) => sum + Math.max(0, lundailShelfCost(r.id, r.short) - lundailShelfCost(r.id, already(r.id))), 0);
    return added <= endCoins ? [...funded] : [];
}

/** The Superheat row's Lundail natures: the bars still short of natures (NATURES_TOTAL less the bank). The shop buy
 *  leaves NATURES_LEAVE on the shelf it finds, the natures the alch row needs beyond its restock (plan-row-live.ts
 *  superheatLundailLeave). None below LUNDAIL_TOPUP_MIN. */
export function lundailSuperheatShort(
    bank: Readonly<Record<number, number>>,
    total: number,
    leave: number,
): { id: number; pattern: RegExp; short: number; leave: number }[] {
    if (!canSlashLundail(bank)) return [];
    const short = total - (bank[NATURE] ?? 0);
    return short >= LUNDAIL_TOPUP_MIN ? [{ id: NATURE, pattern: LUNDAIL_RUNES[NATURE]!, short, leave }] : [];
}

/** Whether a full Lundail nature shelf less `leave` still pays for the trip. */
export function lundailTopUpRoom(leave: number): boolean {
    return LUNDAIL_SHELF[NATURE]!.base - leave >= LUNDAIL_TOPUP_MIN;
}

const KNIFE = 946;
/** True when a knife is all that the trip lacks: each list above is empty with nothing that cuts the webs, so a row would end well with no rune. */
export function lundailBladeMissing(
    stock: Readonly<Record<number, number>>,
    want: number,
    held: Readonly<Record<number, number>>,
    natures: { magicXp: number; topUp?: { total: number; leave: number }; toLevel?: number },
): boolean {
    if (canSlashLundail(stock)) return false;
    const armed = { ...stock, [KNIFE]: 1 };
    return lundailRawLawShort(armed, want) > 0 || lundailHeldShort(armed, held).length > 0
        || (natures.topUp ? lundailSuperheatShort(armed, natures.topUp.total, natures.topUp.leave) : lundailNaturesShort(armed, natures.magicXp, natures.toLevel)).length > 0;
}

/** NATURES_TOTAL and NATURES_LEAVE, or undefined when the step is not a Superheat top-up. */
export function parseSuperheatTopUp(env: Readonly<Record<string, string | undefined>>): { total: number; leave: number } | undefined {
    if (env.NATURES_TOTAL === undefined && env.NATURES_LEAVE === undefined) return undefined;
    const total = Number(env.NATURES_TOTAL), leave = Number(env.NATURES_LEAVE);
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(leave) || leave < 0) {
        throw Error(`NATURES_TOTAL=${env.NATURES_TOTAL} NATURES_LEAVE=${env.NATURES_LEAVE}: expected two counts of 0 or more`);
    }
    return { total, leave };
}

export function parseNaturesToLevel(v: string | undefined): number | undefined {
    if (v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 56 || n > 99) throw Error(`NATURES_TO_LEVEL=${v}: expected 56..99 (High Alchemy needs Magic 55)`);
    return n;
}

/** LAPS_TO_AGILITY, or undefined when the trip runs no laps. The ridge of the course needs Agility 52. `off` is LAPS_OFF. */
export function parseLapsToAgility(v: string | undefined, off?: string): number | undefined {
    if (off === '1') return undefined;
    if (v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 53 || n > 99) throw Error(`LAPS_TO_AGILITY=${v}: expected 53..99 (the course needs Agility 52)`);
    return n;
}

/** LAWS_MIN, or undefined when the trip takes what the shelf holds. */
export function parseLawsMin(v: string | undefined, name: 'LAWS_MIN' | 'LAW_FLOOR' = 'LAWS_MIN'): number | undefined {
    if (v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 0 || n > 250) throw Error(`${name}=${v}: expected 0..250`);
    return n;
}

/** NATURE_WAIT, or 0 when the trip casts what the shelf holds. */
export function parseNatureWait(v: string | undefined, name: 'NATURE_WAIT' | 'HELD_WAIT' | 'THIN_WAIT' = 'NATURE_WAIT'): number {
    const n = Number(v || 0);
    if (!Number.isSafeInteger(n) || n < 0) throw Error(`${name}=${v}: expected ticks`);
    return n;
}

export function parseLundailLawArgs(args: readonly string[]): { account: string; want: number } {
    const [account, want] = args;
    const n = Number(want);
    if (!account || !Number.isSafeInteger(n) || n < 0 || n > 250) throw Error('usage: lundail-laws.ts <account> <laws 0..250>');
    return { account, want: n };
}

/**
 * The way out for an account that a player attacks on the trip: the lever within 35 tiles, whose far side is safe. An attack
 * holds the logout for 16 ticks. With no lever near, the quest guard walks away from the attacker.
 */
export async function lundailEscape(s: Session): Promise<{ handled: boolean; how: string }> {
    const at = () => { const p = s.sdk.getState()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0 }; };
    const safe = () => !inWilderness(at().x, at().z);
    const from = at(), plan = planWildernessEscape(from, { glory: false, teleport: false });
    if (plan.kind !== 'lever' || !plan.loc) return { handled: false, how: '' };
    const lever = plan.loc;
    const webs = lever.x > 3150 ? (from.z > 3951 ? [{ x: 3158, z: 3951 }] : []) : [{ x: 3095, z: 3957 }, { x: 3093, z: 3957 }].filter((w) => w.x < from.x);
    for (const web of webs) await slashWebThrough(s, { id: 733, option: 'Slash', ...web }, safe);
    for (let i = 0; i < 6 && !safe() && !s.sdk.getState()?.player?.isDead; i++) {
        await s.direct({ type: 'interactLoc', x: lever.x, z: lever.z, locId: lever.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, safe, { timeoutTicks: 12 });
    }
    return { handled: safe(), how: safe() ? `pulled the ${lever.name}` : `no pull of the ${lever.name}` };
}

if (import.meta.main) {
    let parsed: ReturnType<typeof parseLundailLawArgs>;
    let naturesTo: number | undefined;
    let held: Record<number, number>;
    let funded: Record<number, number>;
    let topUp: ReturnType<typeof parseSuperheatTopUp>;
    let lapsTo: number | undefined;
    const late = parseLateQuests(process.env.LATE_QUESTS);
    let packKeep: ReturnType<typeof parsePackKeep>;
    let minLaws: number | undefined;
    let natureWait: number, heldWait: number, thinWait: number, lawFloor: number | undefined;
    try {
        parsed = parseLundailLawArgs(process.argv.slice(2));
        naturesTo = parseNaturesToLevel(process.env.NATURES_TO_LEVEL);
        held = parseRunesHeld(process.env.RUNES_HELD);
        funded = parseRunesHeld(process.env.RUNES_IF_FUNDED);
        topUp = parseSuperheatTopUp(process.env);
        lapsTo = parseLapsToAgility(process.env.LAPS_TO_AGILITY, process.env.LAPS_OFF);
        packKeep = parsePackKeep(process.env.PACK_KEEP);
        minLaws = parseLawsMin(process.env.LAWS_MIN);
        natureWait = parseNatureWait(process.env.NATURE_WAIT);
        heldWait = parseNatureWait(process.env.HELD_WAIT, 'HELD_WAIT');
        thinWait = parseNatureWait(process.env.THIN_WAIT, 'THIN_WAIT');
        lawFloor = parseLawsMin(process.env.LAW_FLOOR, 'LAW_FLOOR');
    } catch (e) { console.error(`RESULT fail ${String(e)}`); process.exit(2); }
    // A top-up the alch row leaves no room for, even on a full shelf, buys nothing: end before the bank walk.
    if (topUp && !lundailTopUpRoom(topUp.leave) && parsed.want === 0 && !Object.keys(held).length) {
        console.log(`LUNDAIL_LAWS ${JSON.stringify({ want: 0, bought: 0, topUp, skipped: 'the alch row needs the shelf' })}`);
        console.log('RESULT ok lundail-laws top-up skipped');
        process.exit(0);
    }
    // The trip's food (acquireCosmicRunes takes 4 and tops HP up before the lever) is eaten at HP 50 in the Wilderness.
    const server = accountServer(parsed.account), live = isLiveWorld(server);
    const exclude = live ? censusExclude({ site: 'wild-course', account: parsed.account, owned: ownedAccounts(server!) }) : new Set([parsed.account.toLowerCase()]);
    // PRACTICE_FEED=1: the practice world of the bench serves the world feed too.
    const radar = new Radar(), quiet = new SiteQuiet(siteQuietTicks('wild-laps'), process.env[SITE_CLEARED_ENV] === 'wild-laps');
    radar.onRoster = () => quiet.see(radar.tick, lapHunters().length);
    const closeRadar = server && (live || process.env.PRACTICE_FEED === '1') ? connectRadar(server, radar) : undefined;
    let q: Awaited<ReturnType<typeof openQuest>> | undefined;
    const me = () => q?.st()?.player as { worldX: number; worldZ: number; level: number; combatLevel: number; combat?: { inCombat?: boolean } } | undefined;
    /** The players near the way who can attack the account: the feed sees them all, the game only the nearest 15 tiles. */
    const hunters = (tile: (name: string, h: Mover) => Mover = (_name, h) => h, site: 'wild-course' | 'wild-laps' = 'wild-course'): RosterRow[] => {
        const rows: RosterRow[] = [...playersInView(q?.st() as any), ...(radar.fresh() ? [...radar.tracks.values()].map((t): RosterRow => [0, t.name, t.x, t.z, 0, t.combatLevel]) : [])];
        const box = siteBox(site, me()?.combatLevel), seen = new Set<string>();
        return rows.map(([slot, name, x, z, level, combat]): RosterRow => {
            const at = tile(name, { x, z });
            return [slot, name, at.x, at.z, level, combat];
        }).filter((r) => !seen.has(r[1]) && seen.add(r[1]) && playersIn([r], box, exclude).length > 0);
    };
    const lapHunters = (): string[] => hunters(undefined, 'wild-laps').map((r) => r[1]);
    /** The ticks since the last roster of the feed. The laps ask on each tick, so its tick is the one that it came on. */
    let roster = { k: -1, tick: 0 };
    const rosterAge = (): number | undefined => {
        if (!q || !radar.fresh()) return undefined;
        if (radar.tick !== roster.k) roster = { k: radar.tick, tick: q.s.tick() };
        return q.s.tick() - roster.tick;
    };
    /** Each hunter with his heading, and the age of his tile in ticks. One in view is on his tile now. The lever of Ardougne
     *  brings a hunter to the way, but not to the course, so the laps do not count him there. */
    const movers = () => {
        const view = new Set(playersInView(q?.st() as any).map((r) => r[1])), age = Math.ceil((Date.now() - radar.at) / LIVE_TICK_MS);
        return hunters(throughLever).map(([, name, x, z]): Mover & { name: string; age: number } => {
            const t = radar.tracks.get(name.toLowerCase()), run = t && radar.fresh() ? throughLever(name, { x: t.x, z: t.z, vx: t.vx, vz: t.vz }) : undefined;
            return { name, x, z, ...(run ? { vx: run.vx, vz: run.vz } : {}), age: view.has(name) ? 0 : age };
        });
    };
    /** The error that names the hunters who close the way for `may`, with a line of their tiles, headings and ages. */
    const closedBy = (at: { x: number; z: number }, may: typeof lundailMayGoOn): string | undefined => {
        const near = movers().filter((h) => !may(at, guard.inward, [h]));
        if (!near.length) return undefined;
        console.log(`LUNDAIL_HUNTERS ${JSON.stringify({ at, inward: guard.inward, near })}`);
        return `${wildHunterError(near.map((h) => h.name), me()?.combatLevel)}${lapsTo !== undefined ? '' : ` ${LUNDAIL_WAY_WORD}`}`;
    };
    const guard: LundailGuard = { inward: true, blocked: (at) => closedBy(at, lundailMayStart) };
    // On the way the trip logs out before the first hit. An attack holds the logout, and then lundailEscape takes over.
    const leave = (): string | boolean => {
        const p = me();
        return !!p && onLundailWay(p) && !p.combat?.inCombat && (closedBy({ x: p.worldX, z: p.worldZ }, lundailMayGoOn) ?? false);
    };
    q = await openQuest({ cap: Number(process.env.CAP ?? 3000), eatAt: 50, food: [...mealIds()], strictFood: true, name: parsed.account, stop: leave, wildernessThreat: true,
        escapeThreat: async (_threat, s) => {
            const away = await lundailEscape(s);
            return away.handled ? { handled: true, how: `${away.how} ${wildHunterError(hunters().map((r) => r[1]), me()?.combatLevel)}` } : away;
        } });
    try {
        const handle: QuestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        const questDone = () => {
            const flags = questFlags(q.s.client);
            return (name: string) => !!flags?.some((f) => f.name === name && f.state === 'complete');
        };
        const laps = lapsTo !== undefined && (q.s.sdk.getSkill('Agility')?.baseLevel ?? 0) >= 52
            ? { left: (crossings: number) => wildernessLapsTo(q.s.sdk.getSkillXp('Agility') ?? 0, lapsTo!, pendingQuestAgilityXp(questDone(), late), crossings), hunters: () => { rosterAge(); return lapHunters(); }, rosterAge,
                blocked: () => (radar.fresh() && !quiet.open() ? wildHunterError([lapHunters().join(',') || `no ${siteQuietTicks('wild-laps')} quiet ticks yet`], me()?.combatLevel, 'wild-laps') : undefined), combat: () => me()?.combatLevel }
            : undefined;
        const resumed = inLundailCellar(q.pos()) || onLundailWay(q.pos()) || (!!laps && onWildLapsWay(q.pos()));
        let bank = await lundailStartBank(handle, laps, guard);
        const inCellar = inLundailCellar(q.pos());
        const worn = (): { id: number }[] => (q.st()?.equipment ?? []).filter((e: any) => typeof e?.id === 'number');
        const addCounts = (to: Readonly<Record<number, number>>, items: readonly { id: number; count?: number }[]) => {
            const out: Record<number, number> = { ...to };
            for (const i of items) out[i.id] = (out[i.id] ?? 0) + (i.count ?? 1);
            return out;
        };
        // Read before the deposit, which turns the notes of a trip that stopped into items.
        const owned = addCounts(bank, [...q.inv(), ...worn()]);
        // A knight farm or Staff-of-fire buy just before this step can leave coins, the fire staff, or alchables in
        // pack/equipment, and lundailLawTrip / lundailSelfFundPlan size from bank counts (route chain 50026144190 s7).
        const hasHeldSelfFund = !topUp && naturesTo !== undefined && (
            SELF_FUND_FIRE_STAVES.some((id) => q.cnt(id) > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id === id))
            || SELF_FUND_ALCH_ITEMS.some((it) => q.cnt(it.id) > 0)
        );
        if (inCellar) {
            await depositAllExcept(handle, new Set());
            // The trip goes on with what is worn: the staff of its casts, or the weapon that cut the webs.
            bank = addCounts(bankCounts(q.s), worn());
        } else if (q.cnt(995) > 0 || hasHeldSelfFund || packKeep.some((k) => q.cnt(k.id) > 0) || onlySlashInPack(bank, worn(), q.inv())) {
            if (hasHeldSelfFund && SELF_FUND_FIRE_STAVES.some((id) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id))) {
                await unequipAll(handle);
            }
            await depositAllExcept(handle, new Set());
            bank = bankCounts(q.s);
        }
        // A weapon in the hand cuts the webs too (legends-prep.ts lundailSlashSource), so the trip counts it with the bank.
        const stock = addCounts(bank, worn().filter((i) => canSlashLundail({ [i.id]: 1 })));
        const rawLawShort = lundailRawLawShort(stock, parsed.want);
        const flags = process.env.MAGIC_PENDING_XP === 'quests' ? questFlags(q.s.client) : null;
        const magicXp = (q.s.sdk.getSkillXp('Magic') ?? 0) + (flags ? pendingQuestMagicXp(questDone(), late) : 0);
        // The row runner reads the knife in this text, gets one and plays the step again (gather/start-tools.ts).
        if (!inCellar && !resumed && process.env.LOOK !== '1' && lundailBladeMissing(stock, parsed.want, held, { magicXp, topUp, toLevel: naturesTo })) {
            await q.fail('no slash weapon or knife in the bank or worn');
        }
        // A Superheat top-up names its whole buy: no preset runes of later rows.
        let runes = topUp
            ? [...lundailHeldShort(stock, held), ...lundailSuperheatShort(stock, topUp.total, topUp.leave)]
            : lundailTripRunes(stock, PRESETS as any, magicXp, naturesTo, held, flags ? SELF_FUND_ALCH_ITEMS.reduce((n, i) => n + (bank[i.id] ?? 0), 0) : undefined);
        const lawLine = rawLawShort + lundailExitLaws(cellarTeleportKnown(handle), !!laps);
        const selfFundOtherCost = (lawLine > 0 ? lundailShelfCost(LAW, lawLine + lundailTravelLaws(bank)) : 0)
            + runes.filter((r) => r.id !== NATURE).reduce((sum, r) => sum + lundailShelfCost(r.id, r.short), 0);
        const selfFund = !topUp && naturesTo !== undefined
            ? lundailSelfFundPlan({ magicXp, toLevel: naturesTo, bank: owned, otherRunesCost: selfFundOtherCost })
            : undefined;
        if (selfFund?.eligible) runes = mergeRuneShort(runes, lundailFundedRunes(runes, lundailHeldShort(stock, funded), selfFund.endCoins));
        const lawShort = lundailTripLawShort(stock, parsed.want, Boolean(selfFund?.eligible));
        // The runner leaves its alch steps out after this line (plan-row-live.ts): the stop came after the casts of the trip.
        if (resumed && !selfFund?.eligible) console.log(`LUNDAIL_SELF_FUND_ALCH ${JSON.stringify({ naturesBought: 0, alchCasts: 0 })}`);
        const look = process.env.LOOK === '1';
        if (look) runes = [];
        // A stopped trip that came out has bought what its coins paid for. It starts no second one.
        if (inCellar || (!resumed && (look || lundailTripPays(lawShort, runes, { ...held, ...funded }, laps?.left(2), (natures) => lundailNatureShelfShort(parsed.account, natures))))) {
            // A look before the walk to the lever. The laps get theirs in the cellar.
            const why = inCellar ? undefined : guard.blocked({ x: 3154, z: 3924 });
            if (why) await q.fail(why);
            let gundaiBank: Record<number, number> | undefined;
            await acquireCosmicRunes(
                handle,
                bank,
                0,
                lawShort,
                runes,
                {
                    ...(selfFund?.eligible ? {
                        selfFundAlch: {
                            toLevel: naturesTo!,
                            totalNatures: selfFund.naturesNeeded,
                            heldNatures: selfFund.naturesHeld,
                            seedCoins: selfFund.seedCoins,
                            alchPlan: selfFund.alchPlan,
                        },
                    } : {}),
                    onGundaiBanked: (info) => {
                        gundaiBank = info.bank;
                    },
                    ...(laps ? { laps } : {}),
                    guard,
                    minLaws,
                    natureWait,
                    heldWait,
                    thinWait,
                    lawFloor,
                    ...(look ? { look: (shelf) => console.log(`LUNDAIL_LOOK ${JSON.stringify(Object.fromEntries(shelf.map((i) => [i.id, i.count])))}`) } : {}),
                },
            );
            if (gundaiBank) {
                bank = gundaiBank;
            } else {
                bank = await openBankChecked(handle, 'lundail laws return', ARDOUGNE_NORTH_BANK);
                await unequipAll(handle);
                await depositAllExcept(handle, new Set());
                bank = bankCounts(q.s);
            }
        }
        const laws = lundailLawsBought(parsed.want - rawLawShort, bank[LAW] ?? 0, parsed.want);
        console.log(`LUNDAIL_LAWS ${JSON.stringify({ want: parsed.want, bought: laws.bought, laws: bank[LAW] ?? 0, short: laws.short, runes: lundailRuneReport(runes, stock, bank) })}`);
        // A trip that went on after a stop can bank at Gundai, and then no bank is open here.
        if (!q.st()?.bank?.isOpen && !inLundailCellar(q.pos()) && packKeep.some((k) => q.cnt(k.id) < Math.min(k.amount, bank[k.id] ?? 0))) {
            await openBankChecked(handle, 'lundail laws pack', ARDOUGNE_NORTH_BANK);
        }
        await withdrawPackKeep(q.s as any, packKeep);
        await q.end(true, `lundail-laws laws=${bank[LAW] ?? 0}${laws.short ? ` short=${laws.short}${lundailCoinsShort(stock, parsed.want, Boolean(selfFund?.eligible))}` : ''}`);
    } catch (e) { await q.fail(String(e)); }
    finally { closeRadar?.(); }
}

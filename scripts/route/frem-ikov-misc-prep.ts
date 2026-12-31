// Strict prep for the qp-frem-ikov-misc row: raw shark (The Fremennik Trials), gold ring fallback (Throne of
// Miscellania), and 20 limpwurt roots + Fletching 65 Yew shortbow (Temple of Ikov).
// `exit` only leaves the lighthouse, where Horror from the Deep ends: no walk of another worker starts there.
// Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov|exit> [CAP=<ticks>]
import { accountOf, finish, getWorld, openBot, sessionDied, settle } from '../../packages/core/src/bot';
import { isMeal, mealIds } from '../../packages/core/src/meals';
import { bankOpenNow, bankShut, ensureBankOpen, leaveBank, walkFromBank, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ownKillLootGuardOf } from '../../packages/core/src/loot';
import { componentId } from '../../packages/core/src/logout';
import { isGameText } from '../../packages/core/src/game-messages';
import { castUntilLanded } from '../../packages/core/src/teleport-cast';
import { accountServer } from '../../packages/core/src/quest-complete';
import { questFlags } from '../../packages/core/src/quest-status';
import { cheapestSite, siteCrowd, type RosterRow, type SiteBox } from '../../packages/core/src/site-census';
import { defaultEatAt, foodTotalHeal } from '../../packages/core/src/sustain';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo, sessionWalker, walkPath, withoutSpells } from '../../packages/core/src/walk';
import { dismissDialogs } from '../../packages/workers/src/bank-artisan/burst';
import { classifyDruidRefusal, COMBAT_WINDOW_TICKS, druidRefusalStep, messageCursor, type DruidRefusalStep } from '../../packages/workers/src/bank-artisan/druid-loop-steps';
import { herbReserveShort, reservedHerbLoot } from '../../packages/workers/src/bank-artisan/herblore-recipes';
import { fletchLogMenuOption } from '../../packages/workers/src/bank-artisan/fletching';
import { AL_KHARID_FURNACE, AMULET_MOULD, amuletSpec, BALL_OF_WOOL, buyFromDommik, DOMMIK_SHOP, FAMILY_CREST_EARTH_RESERVE, GOLD_BAR, GOLD_ORE, makeAmuletAtFurnace, mineGoldOre, openShopNpc, planAmulet, SHEARS, smeltGoldOre, spinOneWool, WOOL, type AmuletWalk } from '../../packages/workers/src/bank-artisan/amulet-trip';
import { jewelleryMenu, jewelleryRecipes } from '../../packages/workers/src/bank-artisan/crafting';
import { readSkillLevels, reconcileCombatLoadout } from '../../packages/workers/src/combat/gear';
import { ikovInPlace, ikovSpent, vikingSeerHouse } from '../../packages/workers/src/quest/resume';
import { applyOpenBoardKitStyle, openBoardLoadoutOptions, openBoardLoadoutStyle, rangedAmmoLeft } from '../../packages/workers/src/combat/open-board-kit';
import { combatTargetFinished, runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { createEdgevilleTravel } from '../../packages/workers/src/combat/survivability';
import { attackNpcNonBlocking, equipBatchFastOrBot, isNpcTargetingMe, isNpcTargetingOtherPlayer, noTargetReason, pickupFastOrBot, resolveSelfSlot, type NoTargetReason } from '../../packages/workers/src/combat/tick-combat';
import { catchSharks } from '../../packages/workers/src/gather/fishing';
import { dropSlotsBurst, knifeCut } from '../../packages/workers/src/gather/knife-reset';
import { lastUnitPrice } from '../../packages/workers/src/market/shop-price';
import { nearestBanks, TBWT_SPEARS } from '../../packages/workers/src/quest/sweep-plan';
import { WATCHTOWER_PREP_ITEMS } from '../../packages/workers/src/quest/watchtower-prep';
import { coinsMissing, questPrepStage } from '../../packages/workers/src/quest/prep-utils';
import { leaveKoscheiArena, leaveLighthouse, recoverLowHpInRellekka } from '../../packages/workers/src/quest/sweep-travel';
import { countById } from '../../packages/core/src/inventory-count';
import { shelfStop } from '../../packages/core/src/shop-seen';
import { MSB_SPECIAL_COST } from '../../packages/workers/src/combat/cannon';

const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 };
const ARHEIN_SHOP = { x: 2804, z: 3430, level: 0 };
const HARRY_SHOP = { x: 2834, z: 3445, level: 0 };
const CATHERBY_SHARKS = { x: 2837, z: 3431, level: 0 };
const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 };
const EDGEVILLE_GIANT_SPOT = { x: 3108, z: 9836, level: 0 };
/** Picking up the last bones can leave the player just south of the mapped exit route. */
export function ikovSouthWall(p: { worldX: number; worldZ: number; level: number } | undefined | null): boolean {
    return !!p && p.level === 0 && p.worldX >= 3094 && p.worldX <= 3126 && p.worldZ >= 9826 && p.worldZ < 9830;
}
const VARROCK_WEST_BANK = { x: 3185, z: 3436, level: 0 };
const VARROCK_SWORDSHOP = { x: 3204, z: 3400, level: 0 };
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 };
/** The hobgoblin spawns of the Crafting Guild peninsula (map square m45_51.jm2: 9 unarmed, 1 armed; respawnrate 100). */
export const PENINSULA_HOBGOBLIN_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 2905, z: 3295 }, { x: 2906, z: 3288 }, { x: 2908, z: 3291 }, { x: 2909, z: 3282 }, { x: 2909, z: 3285 },
    { x: 2909, z: 3294 }, { x: 2912, z: 3279 }, { x: 2915, z: 3273 }, { x: 2917, z: 3269 }, { x: 2920, z: 3266 },
];
/** The middle of the peninsula spawns: every spawn is at most 15 tiles away, inside the NPC view. */
const CRAFTING_PENINSULA_HOBGOBLINS = { x: 2911, z: 3281, level: 0 };
/** Every peninsula spawn plus room to wander (an unarmed hobgoblin has wanderrange 15). */
export function peninsulaHobgoblinInBounds(n: { x: number; z: number }): boolean {
    return hobgoblinInBounds('peninsula', n);
}
export function hobgoblinInBounds(site: HobgoblinSite, n: { x: number; z: number }): boolean {
    const { box } = HOBGOBLIN_SITES[site];
    return n.x >= box.minX && n.x <= box.maxX && n.z >= box.minZ && n.z <= box.maxZ;
}
/** The hobgoblin spawns of the Asgarnian Ice Dungeon, west of the pirates (map square m47_149.jm2: 6 unarmed, 1 armed). */
export const ICE_HOBGOBLIN_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 3010, z: 9578 }, { x: 3010, z: 9593 }, { x: 3010, z: 9595 }, { x: 3011, z: 9579 }, { x: 3016, z: 9578 },
    { x: 3016, z: 9594 }, { x: 3019, z: 9591 },
];
export type HobgoblinSite = 'peninsula' | 'ice-dungeon';
/**
 * Each site: the tile that sees every spawn, the spawn area with room to wander, the ticks from Falador west bank, and the
 * ticks for one own kill beside 0, 1, 2 and 3 or more other players. Peninsula: the live DeadHaggis farm (137 kills in 4,161
 * ticks: 18, 24, 26 and 38; extra:ikov-limps-melee-peninsula has no crowd). Ice dungeon: alone 25 (extra:ikov-limps-melee-ice-dungeon), because a wall parts its
 * rooms; with company it has no measurement, so it counts as the worst.
 */
export const HOBGOBLIN_SITES: Readonly<Record<HobgoblinSite, {
    spot: { x: number; z: number; level: number }; box: SiteBox; walkTicks: number; killTicks: readonly number[];
}>> = {
    peninsula: { spot: CRAFTING_PENINSULA_HOBGOBLINS, box: { minX: 2896, maxX: 2930, minZ: 3256, maxZ: 3304, level: 0 }, walkTicks: 102, killTicks: [18, 24, 26, 38] },
    'ice-dungeon': { spot: { x: 3021, z: 9585, level: 0 }, box: { minX: 3000, maxX: 3032, minZ: 9570, maxZ: 9600, level: 0 }, walkTicks: 165, killTicks: [25, 38] },
};
/** Kills for one limpwurt root: 22 of 128 (drop tables/hobgoblin.rs2). */
const HOBGOBLIN_KILLS_PER_LIMP = 128 / 22;
/** Longest wait for a feed read that started at the Seers bank and has no answer at the farm. */
const HOBGOBLIN_CENSUS_WAIT_TICKS = 10;

/**
 * The site for `limps` roots: the players of a site share its respawns. The ice dungeon must be 10% cheaper, because
 * one look counts the players and the rates come from few kills.
 */
export function pickHobgoblinSite(others: Readonly<Record<HobgoblinSite, number>>, limps: number): HobgoblinSite {
    const ticks = (site: HobgoblinSite) => {
        const { walkTicks, killTicks } = HOBGOBLIN_SITES[site];
        return walkTicks + limps * HOBGOBLIN_KILLS_PER_LIMP * killTicks[Math.min(others[site], killTicks.length - 1)]!;
    };
    return cheapestSite<HobgoblinSite>({ peninsula: ticks('peninsula'), 'ice-dungeon': ticks('ice-dungeon') }, 'peninsula');
}

/** The other players at each site from one read of the public world feed, or null on a practice server or a feed fault. */
export async function hobgoblinCrowd(account: string, server: string | undefined, read?: () => Promise<RosterRow[]>): Promise<Record<HobgoblinSite, number> | null> {
    return siteCrowd({ peninsula: HOBGOBLIN_SITES.peninsula.box, 'ice-dungeon': HOBGOBLIN_SITES['ice-dungeon'].box }, account, server, read);
}

/** With no target in view, the tile to go back to: the spot when the player is more than `radius` tiles away. */
export function idleRecenterTile(
    p: { worldX: number; worldZ: number } | undefined | null,
    spot: { x: number; z: number },
    radius: number,
): { x: number; z: number } | undefined {
    if (!p) return undefined;
    return Math.max(Math.abs(p.worldX - spot.x), Math.abs(p.worldZ - spot.z)) > radius ? { x: spot.x, z: spot.z } : undefined;
}
const SEERS_BANK = { x: 2727, z: 3492, level: 0 };
const SEERS_WILLOWS = { x: 2708, z: 3509, level: 0 };
const SEERS_YEWS = { x: 2712, z: 3462, level: 0 };
const SEERS_FLAX = { x: 2744, z: 3445, level: 0 };
const SEERS_WHEEL_HOUSE = { x: 2711, z: 3471, level: 1 };
const CANDLE_MAKER = { x: 2800, z: 3439, level: 0 };
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 };
// The furnace's jewellery menu (crafting_jewelry:rings_inv; the rev 289 pack has no crafting_gold interface): Make 1
// on the gold ring slot.
export function goldRingMenu() {
    const ring = jewelleryRecipes().find(r => r.name === 'gold_ring');
    if (!ring) throw Error('no gold_ring jewellery recipe');
    return jewelleryMenu(ring, {}, true);
}
const LUMBRIDGE_TELE_MAGIC = 31;
const LUMBRIDGE_TELE_DEST = { x: 3222, z: 3218 } as const;

const LIT_CANDLE = 33;
const FIRE_RUNE = 554;
const WATER_RUNE = 555;
const AIR_RUNE = 556;
const EARTH_RUNE = 557;
const LAW_RUNE = 563;
const COSMIC_RUNE = 564;
const UNLIT_CANDLE = 36;
const TINDERBOX = 590;
const COINS = 995;
const HARPOON = 311;
const RAW_SHARK = 383;
const GOLD_RING = 1635;
const RING_MOULD = 1592;
const DIAMOND = 1601;
const AMULET_OF_POWER = 1731;
const AMULET_OF_POWER_EARTHS = amuletSpec('amulet_of_power').runes;
const AMULET_OF_GLORY_IDS: readonly number[] = [1712, 1710, 1708, 1706, 1704];
const PREP_MISC_TELE_DISTANCE = 150;
const PREP_MISC_MIN_COINS = 100;
const LIMPWURT = 225;
const BIG_BONES = 532;
const MIN_BIG_BONES = 35;
// Rev 289 (25x XP) Prayer & Ranged constants used to decide whether Edgeville Hill Giants are still needed for Prayer 99:
// quest_ikov.rs2 (10,500 * 25), priestperil.rs2:9 (1,406 * 25), Legends 3x Prayer picks (3 * 7,650 * 25),
// Blue Dragon (105 HP * 4 * 25 Ranged XP, buried dragon bone 72 * 25 Prayer XP in ranged-dragons.ts), Big bone (15 * 25).
const IKOV_RANGED_XP = 10_500 * 25;
const PRIEST_IN_PERIL_PRAYER_XP = 1_406 * 25;
const LEGENDS_3_PRAYER_XP = 3 * 7_650 * 25;
const BLUE_DRAGON_RANGED_XP = 105 * 4 * 25;
const DRAGON_BONE_PRAYER_XP = 72 * 25;
const BIG_BONE_PRAYER_XP = 15 * 25;
// Reserve 1 dragon bone for Watch Tower plus a 2-kill margin so minor Ranged XP variance never under-buries Prayer 99.
const BLUE_DRAGON_BONE_MARGIN = 3;
const VARROCK_TELE_MAGIC = 25;
const FALADOR_TELE_MAGIC = 37;
const FALADOR_TELE_DEST = { x: 2965, z: 3378 } as const;
const VARROCK_TELE_RUNES: readonly [number, number][] = [[AIR_RUNE, 3], [FIRE_RUNE, 1], [LAW_RUNE, 1]];
const FALADOR_TELE_RUNES: readonly [number, number][] = [[AIR_RUNE, 3], [WATER_RUNE, 1], [LAW_RUNE, 1]];
const VARROCK_AND_FALADOR_TELE_RUNES: readonly [number, number][] = [[AIR_RUNE, 6], [FIRE_RUNE, 1], [WATER_RUNE, 1], [LAW_RUNE, 2]];
const HOBGOBLIN_RETURN_MIN_RESERVE_LAWS = 10;
const KNIFE = 946;
const FLAX = 1779;
const BOW_STRING = 1777;
const WILLOW_LOGS = 1519;
const YEW_LOGS = 1515;
const UNSTRUNG_YEW_SHORTBOW = 68;
const YEW_SHORTBOW = 857;
const MAGIC_SHORTBOW = 861;
const UNSTRUNG_MAGIC_SHORTBOW = 72;
const MAGIC_LOGS = 1513;
/** Cutting and stringing a Magic shortbow both need Fletching 80 (cut_logs.dbrow, bows.dbrow). */
const MAGIC_SHORTBOW_FLETCH = 80;
const IKOV_BOWS = [MAGIC_SHORTBOW, 859, YEW_SHORTBOW, 855] as const;
const IRON_PLATEBODY = 1115;
// 5,300 viking + 90 misc + 20 candle + 2,080 adamant sword = 7,490 gp (+ safety buffer), satisfied in 1 Arhein trip.
const VIKING_MIN_COINS = 8000;
const ADAMANT_SWORD = 1287;
const RUNE_AXE = 1359;
const FAST_MELEE_WEAPONS = [4587, 1305, 1333, 1331, 1289, ADAMANT_SWORD] as const;
const HOBGOBLIN_UNARMED = 122;
const HOBGOBLIN_ARMED = 123;
/**
 * The meals of one hunt. The hobgoblins take 67 to 114 Hitpoints before the twentieth root (hosted runs 52671045118 and 52673951464),
 * and the bank does not heal: with one meal the hunt went back to Falador up to six times, about 150 ticks each. Four meals, 20 roots and
 * the three runes of the teleport leave one slot for an item of a later quest.
 */
export const HUNT_MEALS = 4;
/** The slot of a meal that heals in full, for a tick in which the game refuses the attack anyway. */
export function mealWhileWaiting(o: { hp: number; maxHp: number; items: readonly { id: number; slot: number }[] }): number | undefined {
    return o.items.find(i => isMeal(i.id) && o.maxHp - o.hp >= (foodTotalHeal(i.id) ?? Infinity))?.slot;
}
const AXES = [RUNE_AXE, 1357, 1355, 1361, 1353, 1349, 1351] as const;
const PICKAXES = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const UNSTRUNG_DROPS = new Set([58, 60, 62, 64]);

const inv = (s: Session) => s.sdk.getInventory();
const held = (s: Session, id: number) => countById(inv(s), id);
const banked = (s: Session, id: number) =>
    countById((s.sdk.getState()?.bank?.items ?? []), id);
const equipped = (s: Session, id: number) => s.sdk.getEquipment().some(e => e.id === id && e.count > 0);
const fletchingLevel = (s: Session) => s.sdk.getSkill('Fletching')?.baseLevel ?? s.sdk.getSkill('Fletching')?.level ?? 1;
const fletchingXp = (s: Session) => s.sdk.getSkill('Fletching')?.experience ?? 0;
const magicLevel = (s: Session) => s.sdk.getSkill('Magic')?.level ?? 1;
const FLETCH_65_XP = xpForLevel(65);
const WILLOW_LONGBOW_XP = 41.5 * 25;

/**
 * Number of Big bones (0..35) to bank at Edgeville Hill Giants for downstream Prayer 99.
 * Returns 0 when existing Prayer XP plus guaranteed downstream Prayer XP (blue dragon bones buried during
 * ranged-dragons + Priest in Peril + Legends Quest 3x Prayer picks) already covers xpForLevel(99).
 */
export function ikovBigBonesTarget(o: {
    prayerXp: number;
    rangedXp: number;
    ikovComplete: boolean;
    priestInPerilComplete: boolean;
    legendsComplete: boolean;
}): number {
    const target99 = xpForLevel(99);
    const projectedRangedXp = o.rangedXp + (o.ikovComplete ? 0 : IKOV_RANGED_XP);
    const dragonKills = projectedRangedXp < target99 ? Math.ceil((target99 - projectedRangedXp) / BLUE_DRAGON_RANGED_XP) : 0;
    const buriedDragons = Math.max(0, dragonKills - BLUE_DRAGON_BONE_MARGIN);
    const futurePrayerXp =
        buriedDragons * DRAGON_BONE_PRAYER_XP
        + (o.priestInPerilComplete ? 0 : PRIEST_IN_PERIL_PRAYER_XP)
        + (o.legendsComplete ? 0 : LEGENDS_3_PRAYER_XP);
    const shortfall = target99 - (o.prayerXp + futurePrayerXp);
    if (shortfall <= 0) return 0;
    return Math.min(MIN_BIG_BONES, Math.ceil(shortfall / BIG_BONE_PRAYER_XP));
}

async function walk(s: Session, to: { x: number; z: number; level: number }, label: string) {
    // Keep goTo off banked Law runes so reserved Ikov teleports are never drained mid-prep.
    const noBankSession = s.bot && typeof (s.bot as any).openBank === 'function'
        ? Object.create(s, {
              bot: { value: Object.create(s.bot, { openBank: { value: undefined, configurable: true } }), configurable: true },
          })
        : s;
    const r = await goTo(noBankSession as Session, await getWorld(), to, withoutSpells(accountOf(s)), { legTimeoutTicks: 180, noSpells: true });
    if (!r.ok) throw Error(`${label} walk: ${r.detail ?? r.reason}`);
}

const RESERVED_IKOV_LAWS = 2;

async function withdrawExactRunes(s: Session, reqs: readonly [number, number][], reserveLaws = RESERVED_IKOV_LAWS): Promise<boolean> {
    const totalHeldAndBanked = (id: number) => held(s, id) + banked(s, id);
    const needLaw = reqs.find(([id]) => id === LAW_RUNE)?.[1] ?? 0;
    if (totalHeldAndBanked(LAW_RUNE) < reserveLaws + needLaw) return false;
    for (const [id, need] of reqs) {
        if (totalHeldAndBanked(id) < need) return false;
    }
    const missing = reqs.map(([id, need]) => ({ id, amount: need - held(s, id) })).filter(r => r.amount > 0);
    if (missing.length > 0) await withdrawBatchFast(s as any, missing);
    return reqs.every(([id, need]) => held(s, id) >= need);
}

export async function castTeleportTo(s: Session, comp: string, dest: { x: number; z: number }) {
    if (typeof s.direct !== 'function') return false;
    // CloseModalHandler defers modal close to processQueues() after IfButtonHandler runs, so sending
    // IfButton(teleport) in the same tick as leaveBank() is rejected with modal=5 (isComponentVisible).
    if (bankOpenNow(s)) await leaveBank(s);
    await bankShut(s);
    return castUntilLanded(s, comp, () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - dest.x), Math.abs(p.worldZ - dest.z)) <= 12;
    });
}

async function openBankAt(s: Session, tile: { x: number; z: number; level: number }, label: string) {
    await walk(s, tile, label);
    const r = await ensureBankOpen(s as any, { targetBank: tile, boundsRadius: 5 });
    if (!r.ok) throw Error(`${label} bank open failed: ${r.message ?? 'unknown'}`);
}

async function clearDialog(s: Session, deadlineTick?: number) {
    await dismissDialogs(s, deadlineTick ? () => s.tick() >= deadlineTick : undefined, 64, { waitForClose: true });
}

async function withdrawOneOf(s: Session, ids: readonly number[], what: string): Promise<number> {
    const wornOrHeld = ids.find(id => equipped(s, id) || held(s, id) > 0);
    if (wornOrHeld !== undefined) return wornOrHeld;
    const bankItems = s.sdk.getState()?.bank?.items ?? [];
    for (const id of ids) {
        const row = bankItems.find((i: any) => i.id === id && i.count > 0);
        if (!row) continue;
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`${what} withdraw refused`);
        await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
        return id;
    }
    throw Error(`no ${what} in bank or pack`);
}

/** Whether the Seers visit can make the Magic shortbow from what the account holds and banks. */
export function magicShortbowMakeable(o: { fletching: number; owned: number; unstrung: number; logs: number; strings: number; knife: number }): boolean {
    if (o.owned > 0 || o.fletching < MAGIC_SHORTBOW_FLETCH || o.strings < 1) return false;
    return o.unstrung > 0 || (o.logs > 0 && o.knife > 0);
}

/** Knife on one log, then the first make option (the shortbow) of the two-bow menu. */
async function cutShortbow(s: Session, logId: number, unstrungId: number, deadlineTick: number) {
    await clearDialog(s, deadlineTick);
    const knife = inv(s).find(i => i.id === KNIFE)!;
    const log = inv(s).find(i => i.id === logId)!;
    const openTick = s.tick();
    const hadDialog = Boolean(s.sdk.getState()?.dialog?.isOpen);
    await s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' });
    await waitUntil(
        s,
        () =>
            Boolean(
                (s.sdk.getState()?.dialog?.isOpen && (!hadDialog || s.tick() > openTick))
                || (!s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.interface?.isOpen),
            ),
        { timeoutTicks: 6 },
    );
    await s.direct({ type: 'clickComponent', componentId: componentId('skill_multi2:make1_a'), reason: 'SDK' });
    await waitUntil(s, () => held(s, unstrungId) > 0, { timeoutTicks: 8 });
}

/** Bow string on an unstrung bow. */
async function stringBow(s: Session, unstrungId: number, bowId: number) {
    await clearDialog(s);
    const u = inv(s).find(i => i.id === unstrungId)!;
    const str = inv(s).find(i => i.id === BOW_STRING)!;
    await s.direct({ type: 'useItemOnItem', sourceSlot: u.slot, targetSlot: str.slot, reason: 'SDK' });
    await waitUntil(s, () => held(s, bowId) > 0, { timeoutTicks: 8 });
}

// The Magic shortbow from the route's own magic log (MAGIC_LOG_STEP runs just before this step) and a banked bow
// string, made while the Seers bank is open. Its rangeattack 69 against the yew shortbow's 47 cut the peninsula
// hobgoblin kills from 25.8 to 22.7 ticks (extra:ikov-limps-hobgoblins, seeds 7/8/9), and it is an Ikov bow, so the
// yew shortbow is not needed. Returns with the Seers bank open and the bow banked.
async function makeMagicShortbow(s: Session, deadlineTick: number): Promise<boolean> {
    await depositPack(s, i => i.id === KNIFE || i.id === MAGIC_LOGS || i.id === UNSTRUNG_MAGIC_SHORTBOW || i.id === BOW_STRING);
    if (held(s, UNSTRUNG_MAGIC_SHORTBOW) === 0) {
        if (banked(s, UNSTRUNG_MAGIC_SHORTBOW) > 0) await withdrawOneOf(s, [UNSTRUNG_MAGIC_SHORTBOW], 'unstrung magic shortbow');
        else {
            await withdrawOneOf(s, [KNIFE], 'knife');
            await withdrawOneOf(s, [MAGIC_LOGS], 'magic logs');
        }
    }
    await withdrawOneOf(s, [BOW_STRING], 'bow string');
    await s.bot.closeBank();
    if (held(s, UNSTRUNG_MAGIC_SHORTBOW) === 0) await cutShortbow(s, MAGIC_LOGS, UNSTRUNG_MAGIC_SHORTBOW, deadlineTick);
    if (held(s, UNSTRUNG_MAGIC_SHORTBOW) > 0) await stringBow(s, UNSTRUNG_MAGIC_SHORTBOW, MAGIC_SHORTBOW);
    const made = held(s, MAGIC_SHORTBOW) > 0;
    console.log(`NOTE ikov-magic-shortbow made=${made}`);
    await openBankAt(s, SEERS_BANK, 'Seers bank deposit magic shortbow');
    await depositPack(s, () => false);
    return made;
}

async function buyFromShopNpc(s: Session, npcRe: RegExp, itemId: number, count: number, what: string) {
    await openShopNpc(s, npcRe, what);
    const item = s.sdk.getState()?.shop?.shopItems?.find((i: any) => i.id === itemId && i.count > 0);
    if (!item) throw Error(shelfStop(s.name, itemId, count, `${what} out of stock`));
    const before = held(s, itemId);
    const r = await s.bot.buyFromShop(item, count);
    if (!r.success) throw Error(`${what} buy refused: ${r.message}`);
    await waitUntil(s, () => held(s, itemId) >= before + count, { timeoutTicks: 6 });
    await s.bot.closeInterface();
}

export async function prepSharks(s: Session, deadlineTick: number) {
    // Peer banks everything before his trial, and his house has no way to a bank: the quest goes on there.
    const at = s.sdk.getState()?.player;
    if (at && vikingSeerHouse({ x: at.worldX, z: at.worldZ, level: at.level })) return;
    await waitUntil(s, () => (questFlags((s as { client?: unknown }).client) ?? []).some(q => q.state !== 'unknown'), { timeoutTicks: 10 });
    const vikingState = questFlags((s as { client?: unknown }).client)?.find(q => q.name === 'The Fremennik Trials')?.state;
    const pNow = s.sdk.getState()?.player;
    const startBank = vikingState === 'started' && pNow
        ? (nearestBanks({ x: pNow.worldX, z: pNow.worldZ, level: pNow.level }, accountOf(s))[0] ?? CATHERBY_BANK)
        : CATHERBY_BANK;
    await openBankAt(s, startBank, vikingState === 'started' ? 'viking resume bank' : 'Catherby bank');
    if (vikingState === 'started') {
        await depositPack(s, () => false);
        const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 99;
        if (curHp < 75) {
            const foodIds = mealIds();
            const toTake = Math.min(10, Math.max(1, Math.ceil((85 - curHp) / 7)));
            const reqs: Array<{ id: number; amount: number }> = [];
            let left = toTake;
            for (const fid of foodIds) {
                if (left <= 0) break;
                const row = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === fid && i.count > 0);
                if (!row) continue;
                const take = Math.min(left, row.count);
                reqs.push({ id: fid, amount: take });
                left -= take;
            }
            if (reqs.length > 0) await withdrawBatchFast(s as any, reqs);
            await s.bot.closeBank();
            for (let i = 0; i < 12 && (s.sdk.getSkill('Hitpoints')?.level ?? 99) < 75 && s.tick() < deadlineTick; i++) {
                const foodItem = foodIds.map(id => inv(s).find(x => x.id === id)).find(Boolean);
                if (!foodItem) break;
                const beforeCount = held(s, foodItem.id);
                const op = foodItem.optionsWithIndex?.find(o => /eat/i.test(o.text))?.opIndex ?? 1;
                await s.direct({ type: 'useInventoryItem', slot: foodItem.slot, optionIndex: op, reason: 'viking resume heal' });
                await waitUntil(s, () => held(s, foodItem.id) < beforeCount || s.tick() >= deadlineTick, { timeoutTicks: 5 });
                await waitTicks(s, 2);
            }
            if (inv(s).length > 0) {
                await openBankAt(s, startBank, 'viking resume bank deposit');
                await depositPack(s, () => false);
                await s.bot.closeBank();
            }
            return;
        }
        await s.bot.closeBank();
        return;
    }
    let hasShark = held(s, RAW_SHARK) + banked(s, RAW_SHARK) >= 1;
    let bankedCoins = banked(s, COINS);
    const needCoins = () => held(s, COINS) + bankedCoins < VIKING_MIN_COINS;
    const needCandle = held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) === 0
        && !(banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0);
    if (hasShark && (!needCoins() || banked(s, IRON_PLATEBODY) <= 10) && !needCandle) {
        await s.bot.closeBank();
        return;
    }
    await depositPack(s, i => i.id === COINS || i.id === HARPOON || i.id === TINDERBOX || i.id === LIT_CANDLE);
    bankedCoins = banked(s, COINS);
    if (!hasShark) {
        const hasHarpoon = held(s, HARPOON) > 0 || banked(s, HARPOON) > 0;
        if (hasHarpoon && held(s, HARPOON) === 0) await withdrawOneOf(s, [HARPOON], 'harpoon');
        else if (!hasHarpoon && !needCoins() && held(s, COINS) < 50) {
            const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
            if (!coinRow || coinRow.count < 50 - held(s, COINS)) throw Error(coinsMissing('The harpoon', held(s, COINS) + bankedCoins, 50));
            if (!(await s.bot.withdrawItem(coinRow, 50 - held(s, COINS))).success) throw Error('coins withdraw refused');
            await waitUntil(s, () => held(s, COINS) >= 50, { timeoutTicks: 4 });
        }
    }
    if (needCandle) {
        if (held(s, TINDERBOX) === 0 && banked(s, TINDERBOX) > 0) await withdrawOneOf(s, [TINDERBOX], 'tinderbox');
        if (!needCoins() && held(s, COINS) < 20) {
            const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
            if (coinRow && coinRow.count > 0) {
                await s.bot.withdrawItem(coinRow, Math.min(coinRow.count, 50));
                await waitUntil(s, () => held(s, COINS) >= 20, { timeoutTicks: 4 });
            }
        }
    }

    for (let trip = 0; trip < 3 && needCoins() && banked(s, IRON_PLATEBODY) > 10 && s.tick() < deadlineTick; trip++) {
        const platesBeforeSell = banked(s, IRON_PLATEBODY);
        const freeSlots = Math.max(1, 24 - inv(s).length);
        const sellCount = Math.min(freeSlots, platesBeforeSell - 10);
        const plateRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === IRON_PLATEBODY);
        if (!plateRow || sellCount <= 0) break;
        const w = await s.bot.withdrawItem(plateRow, sellCount);
        if (!w.success) break;
        await waitUntil(s, () => held(s, IRON_PLATEBODY) > 0, { timeoutTicks: 4 });
        await walkFromBank(s, () => walk(s, ARHEIN_SHOP, 'Arhein store'));
        await openShopNpc(s, /^arhein$/i, 'Arhein');
        while (held(s, IRON_PLATEBODY) > 0 && needCoins()) {
            const plate = inv(s).find(i => i.id === IRON_PLATEBODY);
            if (!plate) break;
            const gap = VIKING_MIN_COINS - (held(s, COINS) + bankedCoins);
            const qty = held(s, IRON_PLATEBODY) >= 10 && gap > 2500 ? 10 : held(s, IRON_PLATEBODY) >= 5 && gap > 1200 ? 5 : 1;
            const r = await s.bot.sellToShop(plate, qty);
            if (!r.success) break;
        }
        await s.bot.closeInterface();
        console.log(`NOTE sharks-topup-coins trip=${trip + 1} coinsNow=${held(s, COINS) + bankedCoins} platesLeft=${held(s, IRON_PLATEBODY)}`);
        if (!needCoins() || platesBeforeSell - sellCount <= 10) break;
        await openBankAt(s, CATHERBY_BANK, 'Catherby bank restock');
        await depositPack(s, i => i.id === COINS || i.id === HARPOON || i.id === TINDERBOX || i.id === LIT_CANDLE);
        bankedCoins = banked(s, COINS);
    }
    await leaveBank(s);

    // Candle Maker is 10 tiles from Arhein; light candle here to skip a later Seers <-> Catherby trip in prepIkov.
    if (needCandle && held(s, LIT_CANDLE) === 0 && held(s, COINS) >= 10) {
        await walk(s, CANDLE_MAKER, 'Catherby candle maker');
        await buyFromShopNpc(s, /^candle maker$/i, UNLIT_CANDLE, 1, 'unlit candle');
        if (held(s, TINDERBOX) > 0 && held(s, UNLIT_CANDLE) > 0) {
            const tbox = inv(s).find(i => i.id === TINDERBOX)!;
            const candle = inv(s).find(i => i.id === UNLIT_CANDLE)!;
            await s.direct({ type: 'useItemOnItem', sourceSlot: tbox.slot, targetSlot: candle.slot, reason: 'SDK' });
            await waitUntil(s, () => held(s, LIT_CANDLE) > 0, { timeoutTicks: 6 });
        }
    }
    await bankShut(s);

    if (!hasShark) {
        if (held(s, HARPOON) === 0) {
            await walk(s, HARRY_SHOP, 'Harry fishing shop');
            await buyFromShopNpc(s, /^harry$/i, HARPOON, 1, 'harpoon');
        }
        await walk(s, CATHERBY_SHARKS, 'Catherby sharks');
        await clearDialog(s, deadlineTick);
        await catchSharks(s, 1, () => s.tick() >= deadlineTick || s.sdk.getState()?.player?.isDead === true);
        if (held(s, RAW_SHARK) < 1) throw Error('failed to catch raw shark');
        hasShark = true;
    }
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank return');
    await depositPack(s, () => false);
    await s.bot.closeBank();
}

/** Whether prepMisc should Lumbridge Teleport from a distant bank (e.g. Seers) instead of walking to the WWM glider. */
export function canPrepMiscLumbridgeTele(o: {
    pos: { worldX: number; worldZ: number; level: number } | undefined | null;
    magicLevel: number;
    coins: number;
    laws: number;
    airs: number;
    earths: number;
    reservedEarths: number;
}): boolean {
    if (!o.pos || o.pos.level !== 0) return false;
    if (Math.max(Math.abs(o.pos.worldX - DOMMIK_SHOP.x), Math.abs(o.pos.worldZ - DOMMIK_SHOP.z)) <= PREP_MISC_TELE_DISTANCE) return false;
    return o.magicLevel >= LUMBRIDGE_TELE_MAGIC
        && o.coins >= 30
        && o.laws >= HOBGOBLIN_RETURN_MIN_RESERVE_LAWS + 1
        && o.airs >= 3
        && o.earths >= o.reservedEarths + 1;
}

async function prepMisc(s: Session, deadlineTick: number) {
    const to: AmuletWalk = (tile, label) => walk(s, tile, label);
    await waitUntil(s, () => (questFlags((s as { client?: unknown }).client) ?? []).some(q => q.state !== 'unknown'), { timeoutTicks: 10 });
    const flags = questFlags((s as { client?: unknown }).client) ?? [];
    const questDone = (name: string) => flags.some(q => q.name === name && q.state === 'complete');
    const p = s.sdk.getState()?.player;
    const nearBank = p ? nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, accountOf(s))[0] ?? CATHERBY_BANK : CATHERBY_BANK;
    await openBankAt(s, nearBank, 'nearest bank');

    const totalOf = (id: number) => held(s, id) + banked(s, id) + (equipped(s, id) ? 1 : 0);
    const needRing = totalOf(GOLD_RING) < 1;
    const ownedPowerOrGlory = totalOf(AMULET_OF_POWER) + AMULET_OF_GLORY_IDS.reduce((sum, id) => sum + totalOf(id), 0);
    const pickId = PICKAXES.find(id => held(s, id) > 0 || banked(s, id) > 0 || equipped(s, id));
    const legendsDone = questDone('Legends Quest');
    const watchtowerDone = questDone('Watch Tower');
    const familyCrestDone = questDone('Family Crest');
    const amuletPlan = planAmulet('amulet_of_power', {
        needGoldRing: needRing,
        ownedAsGood: ownedPowerOrGlory,
        craftingLevel: s.sdk.getSkill('Crafting')?.baseLevel ?? 1,
        magicLevel: magicLevel(s),
        runecraftLevel: s.sdk.getSkill('Runecraft')?.baseLevel ?? 1,
        gems: totalOf(DIAMOND),
        cosmics: totalOf(COSMIC_RUNE),
        runes: totalOf(EARTH_RUNE),
        goldBars: totalOf(GOLD_BAR),
        amuletMoulds: totalOf(AMULET_MOULD),
        ballsOfWool: totalOf(BALL_OF_WOOL),
        shears: totalOf(SHEARS),
        hasPickaxe: pickId !== undefined,
        legendsDone,
        watchtowerDone,
        familyCrestDone,
    });
    if (!needRing && !amuletPlan.craft) {
        await s.bot.closeBank();
        return;
    }

    const reservedEarths = (familyCrestDone ? 0 : FAMILY_CREST_EARTH_RESERVE) + (amuletPlan.craft ? AMULET_OF_POWER_EARTHS : 0);
    const useLumbyTele = canPrepMiscLumbridgeTele({
        pos: s.sdk.getState()?.player,
        magicLevel: magicLevel(s),
        coins: totalOf(COINS),
        laws: totalOf(LAW_RUNE),
        airs: totalOf(AIR_RUNE),
        earths: totalOf(EARTH_RUNE),
        reservedEarths,
    });

    const keepIds = new Set<number>([COINS, RING_MOULD, GOLD_ORE, GOLD_BAR]);
    if (pickId !== undefined && amuletPlan.goldOresToMine > 0) keepIds.add(pickId);
    if (amuletPlan.craft) {
        keepIds.add(AMULET_MOULD);
        keepIds.add(DIAMOND);
        keepIds.add(COSMIC_RUNE);
        keepIds.add(EARTH_RUNE);
        keepIds.add(BALL_OF_WOOL);
        keepIds.add(WOOL);
        if (amuletPlan.needShearWool) keepIds.add(SHEARS);
    }
    if (useLumbyTele) {
        keepIds.add(LAW_RUNE);
        keepIds.add(AIR_RUNE);
        keepIds.add(EARTH_RUNE);
    }
    await depositPack(s, i => keepIds.has(i.id));

    const wantCounts = new Map<number, number>();
    const needItem = (id: number, amount: number) => {
        if (amount > 0) wantCounts.set(id, (wantCounts.get(id) ?? 0) + amount);
    };
    if (pickId !== undefined && amuletPlan.goldOresToMine > 0 && !equipped(s, pickId)) needItem(pickId, 1);
    needItem(COINS, Math.min(totalOf(COINS), PREP_MISC_MIN_COINS));
    if (needRing && banked(s, RING_MOULD) > 0) needItem(RING_MOULD, 1);
    if (amuletPlan.goldBarsToWithdraw > 0) needItem(GOLD_BAR, amuletPlan.goldBarsToWithdraw);
    if (amuletPlan.craft) {
        if (!amuletPlan.needAmuletMould) needItem(AMULET_MOULD, 1);
        needItem(DIAMOND, 1);
        if (amuletPlan.needShearWool) needItem(SHEARS, 1);
        else needItem(BALL_OF_WOOL, 1);
        needItem(COSMIC_RUNE, 1);
        needItem(EARTH_RUNE, AMULET_OF_POWER_EARTHS);
    }
    if (useLumbyTele) {
        needItem(LAW_RUNE, 1);
        needItem(AIR_RUNE, 3);
        needItem(EARTH_RUNE, 1);
    }
    const reqs: Array<{ id: number; amount: number }> = [];
    for (const [id, want] of wantCounts) {
        const deficit = want - held(s, id);
        if (deficit > 0 && banked(s, id) > 0) reqs.push({ id, amount: Math.min(deficit, banked(s, id)) });
    }
    if (reqs.length > 0) await withdrawBatchFast(s as any, reqs);
    await leaveBank(s);

    if (useLumbyTele && held(s, LAW_RUNE) >= 1 && held(s, AIR_RUNE) >= 3 && held(s, EARTH_RUNE) >= 1) {
        await castTeleportTo(s, 'magic:lumbridge_teleport', LUMBRIDGE_TELE_DEST);
    }
    if (amuletPlan.craft && held(s, BALL_OF_WOOL) === 0) {
        await spinOneWool(s, to, deadlineTick);
    }
    await bankShut(s);

    const barsTarget = (needRing ? 1 : 0) + (amuletPlan.craft ? 1 : 0);
    const oresNeeded = Math.max(0, barsTarget - held(s, GOLD_BAR));
    await mineGoldOre(s, to, oresNeeded, deadlineTick);

    const dommikBuys: Array<{ id: number; label: string }> = [];
    if (needRing && held(s, RING_MOULD) === 0) dommikBuys.push({ id: RING_MOULD, label: 'ring mould' });
    if (amuletPlan.craft && held(s, AMULET_MOULD) === 0) dommikBuys.push({ id: AMULET_MOULD, label: 'amulet mould' });
    if (dommikBuys.length > 0) {
        await walk(s, DOMMIK_SHOP, 'Dommik crafting shop');
        await buyFromDommik(s, dommikBuys);
    }

    if (held(s, GOLD_ORE) > 0 || (needRing && held(s, GOLD_RING) === 0) || (amuletPlan.craft && held(s, AMULET_OF_POWER) === 0)) {
        await walk(s, AL_KHARID_FURNACE, 'Al Kharid furnace');
    }
    await smeltGoldOre(s, deadlineTick);
    if (needRing && held(s, GOLD_RING) === 0 && held(s, GOLD_BAR) > 0) {
        const bar = inv(s).find(i => i.id === GOLD_BAR)!;
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!furnace) throw Error('Al Kharid furnace not found');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
        const menu = goldRingMenu();
        await s.sdk.sendClickComponentWithOption(componentId(menu.component), menu.option!, menu.slot!);
        await waitUntil(s, () => held(s, GOLD_RING) > 0, { timeoutTicks: 8 });
    }
    if (needRing && held(s, GOLD_RING) < 1) throw Error('failed to obtain gold ring');

    if (amuletPlan.craft && held(s, AMULET_OF_POWER) === 0) {
        console.log(`NOTE misc-amulet-of-power crafted=${await makeAmuletAtFurnace(s, 'amulet_of_power', deadlineTick)}`);
    }

    await openBankAt(s, AL_KHARID_BANK, 'Al Kharid bank return');
    await depositPack(s, () => false);
    await s.bot.closeBank();
}

async function chopUntilLogs(s: Session, spot: { x: number; z: number; level: number }, treeName: RegExp, logId: number, wantLogs: number, deadlineTick: number) {
    await walk(s, spot, `chop ${treeName.source}`);
    let activeLoc: { id: number; x: number; z: number } | null = null;
    const make1Willow = componentId('skill_multi2:make1_a');
    while (held(s, logId) < wantLogs && inv(s).length < 28 && s.tick() < deadlineTick) {
        await clearDialog(s, deadlineTick);
        const locs = s.sdk.getState()?.nearbyLocs ?? [];
        const activeTarget: { id: number; x: number; z: number } | null = activeLoc;
        const stillThere: boolean = Boolean(activeTarget && locs.some(l => l.id === activeTarget.id && l.x === activeTarget.x && l.z === activeTarget.z && treeName.test(l.name ?? '')));
        const tree: any = stillThere
            ? locs.find(l => l.id === activeTarget!.id && l.x === activeTarget!.x && l.z === activeTarget!.z)
            : locs
                  .filter(l => treeName.test(l.name ?? '') && (l.optionsWithIndex ?? []).some(o => /^chop down$/i.test(o.text)))
                  .sort((a, b) => a.distance - b.distance)[0];
        if (!tree) {
            activeLoc = null;
            await waitTicks(s, 1);
            continue;
        }
        // 3-tick knife-on-willow-log woodcutting once >=1 willow log is held (cut_logs.rs2 sets %action_delay = clock+2).
        if (logId === WILLOW_LOGS && fletchingLevel(s) >= 35 && typeof s.direct === 'function') {
            const cut = knifeCut(inv(s), make1Willow, WILLOW_LOGS);
            if (cut) {
                activeLoc = { id: tree.id, x: tree.x, z: tree.z };
                const logs0 = held(s, logId);
                await Promise.all([
                    ...cut.map(a => s.direct!({ ...a, reason: 'SDK' })),
                    s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: 1, reason: 'SDK' }),
                ]);
                await waitTicks(s, 1);
                const stMid = s.sdk.getState();
                if (stMid?.dialog?.isOpen || stMid?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
                await waitUntil(
                    s,
                    () => held(s, logId) > logs0 || s.tick() >= deadlineTick,
                    { timeoutTicks: 2 },
                );
                continue;
            }
        }
        if (!stillThere) {
            activeLoc = { id: tree.id, x: tree.x, z: tree.z };
            await s.bot.interactLoc(tree, 1);
            await waitTicks(s, 2);
        } else {
            const logs0 = held(s, logId);
            await waitUntil(s, () => held(s, logId) > logs0 || !locs.some(l => l.id === activeLoc!.id && l.x === activeLoc!.x && l.z === activeLoc!.z), { timeoutTicks: 8 });
            if (held(s, logId) === logs0 && (s.sdk.getState()?.player?.animId ?? -1) === -1) activeLoc = null;
        }
    }
}

async function fletchAllLogs(s: Session, logId: number, slot: 'a' | 'b', deadlineTick: number, stopAtXp?: number) {
    let misses = 0;
    while (held(s, logId) > 0 && s.tick() < deadlineTick && (stopAtXp === undefined || fletchingXp(s) < stopAtXp)) {
        await clearDialog(s, deadlineTick);
        const knife = inv(s).find(i => i.id === KNIFE);
        const log = inv(s).find(i => i.id === logId);
        if (!knife || !log) break;
        const n = held(s, logId);
        const st0 = s.sdk.getState();
        const hadDialogBefore = Boolean(st0?.dialog?.isOpen);
        const openTick = s.tick();
        await s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' });
        const opened = await waitUntil(
            s,
            () =>
                s.tick() >= deadlineTick
                || Boolean(
                    (s.sdk.getState()?.dialog?.isOpen && (!hadDialogBefore || s.tick() > openTick))
                    || (!s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.interface?.isOpen),
                ),
            { timeoutTicks: 6 },
        );
        if (!opened) {
            if (++misses >= 5) throw Error(`fletch menu did not open for log ${logId}`);
            continue;
        }
        const opt = fletchLogMenuOption('skill_multi2', slot, n, n);
        await s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
        if (opt.makeX) {
            const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
            if (typeof c?.isChatBackInputOpen === 'function') {
                await waitUntil(s, () => Boolean(c.isChatBackInputOpen?.()) || s.tick() >= deadlineTick, { timeoutTicks: 4 });
            }
            await s.sdk.sendCountDialog(opt.count);
        }
        let prevLogs = n;
        let made = 0;
        let idle = 0;
        for (let t = 0; t < n * 3 + 8 && held(s, logId) > 0 && s.tick() < deadlineTick; t++) {
            await waitTicks(s, 1);
            const nowLogs = held(s, logId);
            if (stopAtXp !== undefined && fletchingXp(s) >= stopAtXp) break;
            if (nowLogs < prevLogs) {
                made += prevLogs - nowLogs;
                prevLogs = nowLogs;
                idle = 0;
                continue;
            }
            idle++;
            const st = s.sdk.getState();
            if (st?.modalOpen || st?.dialog?.isOpen) {
                await clearDialog(s, deadlineTick);
                break;
            }
            if (idle >= 5) break;
        }
        if (made === 0) {
            if (++misses >= 5) throw Error(`fletching made no progress on log ${logId} at level ${fletchingLevel(s)}`);
        } else {
            misses = 0;
        }
    }
    const dropSlots = inv(s).filter(item => UNSTRUNG_DROPS.has(item.id)).map(item => item.slot);
    if (dropSlots.length > 0 && typeof s.direct === 'function') {
        await dropSlotsBurst(a => s.direct!(a), dropSlots, { step: () => waitTicks(s, 1) });
    }
}

/** The price of the last candle on the shelf of the Candle Shop (catherby.inv candleshop: 10 candles at 130%, 3% for each one sold). */
export const CANDLE_PRICE = lastUnitPrice(3, { sell: 1300, delta: 30 }, 10);

/** The failure for too few coins, in the words that the row repairs with a coin farm (plan-row-live.ts coinRepairStep). */
export const candleLack = (coins: number): string => coinsMissing('The candle for the Temple of Ikov', coins, CANDLE_PRICE);

/** The coins to take from the bank for the candle: 20, or all of a smaller purse that still pays for it. Undefined: too few coins. */
export function candleCoins(heldCoins: number, bankCoins: number): number | undefined {
    if (heldCoins + bankCoins < CANDLE_PRICE) return undefined;
    return Math.min(bankCoins, Math.max(0, 20 - heldCoins));
}

async function ensureLitCandle(s: Session): Promise<number> {
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank candle check');
    if (held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) > 0 || (banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0)) {
        const laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        return laws;
    }
    await depositPack(s, i => i.id === COINS || i.id === TINDERBOX);
    const take = candleCoins(held(s, COINS), banked(s, COINS));
    if (take === undefined) throw Error(candleLack(held(s, COINS) + banked(s, COINS)));
    if (take > 0) {
        const want = held(s, COINS) + take;
        const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
        if (!(await s.bot.withdrawItem(coinRow!, take)).success) throw Error('coins withdraw refused');
        await waitUntil(s, () => held(s, COINS) >= want, { timeoutTicks: 4 });
    }
    if (held(s, TINDERBOX) === 0 && banked(s, TINDERBOX) > 0) {
        await withdrawOneOf(s, [TINDERBOX], 'tinderbox');
    }
    await walkFromBank(s, () => walk(s, CANDLE_MAKER, 'Catherby candle maker'));
    await buyFromShopNpc(s, /^candle maker$/i, UNLIT_CANDLE, 1, 'unlit candle');
    if (held(s, TINDERBOX) > 0) {
        const tbox = inv(s).find(i => i.id === TINDERBOX)!;
        const candle = inv(s).find(i => i.id === UNLIT_CANDLE)!;
        await s.direct({ type: 'useItemOnItem', sourceSlot: tbox.slot, targetSlot: candle.slot, reason: 'SDK' });
        await waitUntil(s, () => held(s, LIT_CANDLE) > 0, { timeoutTicks: 6 });
    }
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank candle deposit');
    await depositPack(s, () => false);
    const laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
    await s.bot.closeBank();
    return laws;
}

function totalCombatXp(s: Session): number {
    let total = 0;
    for (const name of ['Hitpoints', 'Attack', 'Strength', 'Defence', 'Ranged']) {
        total += s.sdk.getSkill(name)?.experience ?? 0;
    }
    return total;
}

const MSB_SPEC_MIN_TARGET_HP = 12;

/** True when Magic shortbow Snapshot spec (MSB_SPECIAL_COST energy, 2 arrows with +10 Ranged & +43% accuracy) should fire. */
export function shouldFireMsbSpec(o: {
    weaponId: number | undefined;
    ammoCount: number;
    energy: number;
    enabled: number;
    targetHp: number | null | undefined;
    now: number;
    lastSpecAt: number;
}): boolean {
    if (o.weaponId !== MAGIC_SHORTBOW || o.ammoCount < 2) return false;
    if (o.energy < MSB_SPECIAL_COST || o.enabled !== 0) return false;
    if (o.now - o.lastSpecAt < 3) return false;
    return o.targetHp === undefined || o.targetHp === null || o.targetHp >= MSB_SPEC_MIN_TARGET_HP;
}

/** Hitpoints of the hobgoblins (hobgoblin_unarmed and hobgoblin_armed, all.npc). */
export const HOBGOBLIN_HITPOINTS: Readonly<Record<number, number>> = { [HOBGOBLIN_UNARMED]: 29, [HOBGOBLIN_ARMED]: 49 };
/** Ranged XP for one hitpoint of damage: 4 on Accurate and Rapid (combat.rs2 give_combat_experience) at 25x. */
const RANGED_XP_PER_DAMAGE = 4 * 25;
/**
 * True when the arrows already fired kill the target. The XP of a hit comes at the shot and the damage lands one to
 * three ticks later (player_ranged.rs2: npc_queue), so the walk to the next target can start in the bow's cooldown.
 */
export function firedArrowsKill(o: { hitpoints: number | undefined; rangedXpGained: number }): boolean {
    return o.hitpoints !== undefined && o.hitpoints > 0 && o.rangedXpGained >= o.hitpoints * RANGED_XP_PER_DAMAGE;
}
/**
 * The step after an attack that the game refused, or null when no refusal came after `cursor`. In a single-combat area an NPC that
 * hit the player blocks an attack on another one for 8 ticks, also after its death. The fight then never starts.
 */
export function huntRefusalStep(o: {
    messages: readonly { type?: number; text?: string; sender?: string; observationId?: number; tick?: number }[];
    cursor: number; attackerIndex?: number; stateTick: number; lastDamageTick: number;
}): DruidRefusalStep | null {
    for (const m of o.messages) {
        const refusal = (m.observationId ?? m.tick ?? -1) > o.cursor && isGameText(m as any) ? classifyDruidRefusal(m.text) : null;
        if (refusal) return druidRefusalStep(refusal, o);
    }
    return null;
}
/**
 * The ticks that the refused target stays out of the choice. With two targets next to the player, both of which face it, the choice took the
 * refused one again each turn, and the one that hit the player got no answer.
 */
export const refusedTargetTicks = (step: DruidRefusalStep): number =>
    step.kind === 'block' ? step.ticks : step.kind === 'fight-attacker' ? COMBAT_WINDOW_TICKS : 0;
/**
 * Whether the hunt still stands after a refused attack. The death of the NPC that fought the player ends the 8 ticks at once
 * (npc_death.rs2 sets %lastcombat to null), so the wait ends when `fallen` is gone or at 0 Hitpoints.
 */
export function waitsForAttack(o: { now: number; until: number; fallen?: number; npcs: readonly { index: number; hp?: number | null }[] }): boolean {
    if (o.now >= o.until) return false;
    if (o.fallen === undefined) return true;
    const npc = o.npcs.find(n => n.index === o.fallen);
    return npc !== undefined && npc.hp !== 0;
}
/** A hunt takes all its arrows: 20 roots cost about 800, and each return to the bank for more costs about 200 ticks. */
export const HUNT_ARROW_CARRY = 2_000;
/** A bow hunt picks up its own piles of this many arrows. The game holds the next attack back after a kill, so the walk costs no
 *  Ranged XP: 1,500 ticks of hobgoblins take 180 arrows and give 122 XP a tick, against 369 and 124 without it (hosted run
 *  52727865003, seeds 7, 8 and 9). */
export const HUNT_ARROW_PILE = 4;
const HUNT_ARROW_REACH = 8, HUNT_QUIVER_LOW = 20;
export const wantsArrowPile = (g: { id: number; count?: number; distance: number }, o: { arrow: number | undefined; least: number; room: boolean }): boolean =>
    o.arrow !== undefined && g.id === o.arrow && o.least > 0 && o.room && (g.count ?? 0) >= o.least && g.distance <= HUNT_ARROW_REACH;
/** The picked arrows go from the pack to the quiver before it is empty, and also when they take the last slot of the pack. */
export const wearsPickedArrows = (o: { quiver: number; pack: number; freeSlots: number }): boolean =>
    o.pack > 0 && (o.quiver < HUNT_QUIVER_LOW || o.freeSlots === 0);
/** Longest walk to a drop. The way between the two rooms of the ice dungeon is about 26 tiles round the wall. */
const LOOT_WALK_TICKS = 30;

/** Only pause for death-animation drop spawn on the final drop or when the pack is about to fill for banking. */
export function shouldWaitForKillDrop(o: {
    expectsDropOnKill: boolean;
    nearFinalDrop: boolean;
    invLength: number;
}): boolean {
    return o.nearFinalDrop || (o.expectsDropOnKill && o.invLength >= 27);
}

/** A target this near to a fresh drop is killed first: the drop is then a step away. */
const DROP_NEAR_TARGET = 3;
/**
 * A drop shows 3 ticks after the last hitpoint, when the walk to the next target has begun. The walk turns back for it while
 * the target is unhurt and farther from the drop than the player. After a fight in the other room the drop is out of view:
 * live HaggisNew left 2 of 10 roots of the ice dungeon that way, and each root is 6 kills.
 */
export function turnsBackForDrop(o: { targetHurt: boolean; playerToDrop: number; targetToDrop: number }): boolean {
    return !o.targetHurt && o.targetToDrop > DROP_NEAR_TARGET && o.playerToDrop < o.targetToDrop;
}

/** A session that starts at a hobgoblin site with a fast melee weapon in hand and room for the missing roots hunts on without a bank visit. */
export function huntsOnInPlace(o: { site: HobgoblinSite | undefined; weapon: number | undefined; freeSlots: number; limps: number }): boolean {
    return o.site !== undefined && (FAST_MELEE_WEAPONS as readonly (number | undefined)[]).includes(o.weapon) && o.limps < 20 && o.freeSlots >= 20 - o.limps;
}

export type IkovCombatJob = {
    /** The first trip starts at the spot with the kit worn: no bank visit and no walk before it. */
    inPlace?: boolean;
    /** The kit worn at a start in place, melee without a value. */
    inPlaceStyle?: 'melee' | 'ranged';
    /** The hunt ends at the spot: no walk to the bank after the goal. */
    stayAtEnd?: boolean;
    bankTile: { x: number; z: number; level: number };
    spotTile: { x: number; z: number; level: number };
    label: string;
    /** Meals to take on a trip, 1 without a value. */
    meals?: number;
    bankLabel: string;
    isTargetNpc: (n: any) => boolean;
    inBounds?: (n: any) => boolean;
    preferNpc?: (a: any, b: any) => number;
    /** Full hitpoints of a target: a bow hunt leaves a target that its fired arrows kill. */
    npcHitpoints?: (id: number) => number | undefined;
    wantLootId: (id: number) => boolean;
    /** Bones that the hunt buries: in the wait after a kill, and the rest at its end. */
    bury?: number;
    /** Below this health the hunt eats, and leaves with no food. defaultEatAt without a value. */
    eatAt?: number;
    /** The least arrows of an own pile that a bow hunt picks up again, HUNT_ARROW_PILE without a value, 0 for none. */
    arrowPile?: number;
    /** Told of each meal that the hunt drops for room, for a caller that counts its food. */
    onMealDropped?: (id: number) => void;
    expectsDropOnKill?: boolean;
    nearFinalDrop: () => boolean;
    goalMet: () => boolean;
    useEdgevilleTravel?: boolean;
    /** With no target, walk back to the spot when farther than this many tiles, so every spawn stays in view. */
    idleRecenterRadius?: number;
    /** Keep the home bank open after the final deposit so the caller avoids closing and reopening it. */
    leaveBankOpen?: boolean;
    /** Optional return teleport cast from the combat spot back toward `bankTile` when spare runes are available. */
    returnTeleport?: {
        comp: string;
        dest: { x: number; z: number };
        runes: readonly [number, number][];
        minMagic: number;
        minReserveLaws: number;
    };
};

function ownedFastMeleeWeapon(s: Session): number | undefined {
    return FAST_MELEE_WEAPONS.find(id => equipped(s, id) || held(s, id) > 0 || banked(s, id) > 0);
}

/** The kit of the giant and hobgoblin hunts. Read it with the bank open. */
function gatherStyle(s: Session): 'melee' | 'ranged' {
    const stock = [...(s.sdk.getState()?.bank?.items ?? []), ...inv(s), ...s.sdk.getEquipment()].map(i => ({ id: i.id, count: i.count }));
    return openBoardLoadoutStyle(stock, readSkillLevels(n => s.sdk.getSkill(n)), questFlags(s.client), n => s.sdk.getSkill(n)?.experience);
}

/** The Varrock trip for the adamant sword: only for a melee hunt of an account with no fast melee weapon and the coins. */
export const hunterBuysSword = (o: { style: 'melee' | 'ranged'; ownsFastMelee: boolean; coins: number }) =>
    o.style === 'melee' && !o.ownsFastMelee && o.coins >= 2150;

export async function runIkovGatherCombat(s: Session, job: IkovCombatJob, deadlineTick: number): Promise<number> {
    let inPlace = job.inPlace === true;
    if (!inPlace) await openBankAt(s, job.bankTile, `${job.bankLabel} init`);
    let kills = 0, trips = 0, buried = 0, missedLoot = 0, turnedBack = 0, refusals = 0;
    const noTarget: Partial<Record<NoTargetReason, number>> = {};
    const startTick = s.tick();
    while (!job.goalMet() && s.tick() < deadlineTick) {
        const atSpot = inPlace;
        inPlace = false;
        if (!atSpot) await depositPack(s, () => false);
        if (job.goalMet()) {
            if (!job.leaveBankOpen) await s.bot.closeBank();
            break;
        }
        // A bow once every melee board is complete and Ranged is open (open-board-kit.ts); the fast melee weapon otherwise.
        const loadoutStyle = atSpot ? job.inPlaceStyle ?? 'melee' : gatherStyle(s);
        if (!atSpot) {
            const weaponPin = loadoutStyle === 'ranged' ? undefined : ownedFastMeleeWeapon(s);
            const kit = await reconcileCombatLoadout(s, {
                ...openBoardLoadoutOptions(loadoutStyle, 'strength'),
                ...(loadoutStyle === 'ranged' ? { ammo: HUNT_ARROW_CARRY } : {}),
                bankOpen: true,
                leaveBankOpen: true,
                strict: false,
                ...(weaponPin === undefined ? {} : { pin: { weapon: weaponPin } }),
                label: `${job.label} loadout`,
            });
            if (weaponPin !== undefined && !equipped(s, weaponPin) && held(s, weaponPin) > 0) {
                const wield = await equipBatchFastOrBot(s as any, [weaponPin], { timeoutTicks: 6 });
                if (!wield.ok) console.log(`EQUIP_REFUSED ${JSON.stringify({ id: weaponPin, label: job.label })}`);
            }
            const meals = job.meals ?? 1;
            let foodPicked = 0;
            for (const fid of mealIds()) {
                if (foodPicked >= meals) break;
                const row = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === fid && i.count > 0);
                if (!row) continue;
                const take = Math.min(meals - foodPicked, row.count);
                if ((await s.bot.withdrawItem(row, take)).success) foodPicked += take;
            }
            if (job.returnTeleport && magicLevel(s) >= job.returnTeleport.minMagic) {
                await withdrawExactRunes(s, job.returnTeleport.runes, job.returnTeleport.minReserveLaws);
            }
            await s.bot.closeBank();
            if (kit.weaponChanged || loadoutStyle === 'ranged') await applyOpenBoardKitStyle(s, job.label);
        }

        const p0 = s.sdk.getState()?.player;
        const born = p0 ? { lifeId: p0.lifeId, respawnCount: p0.respawnCount } : undefined;
        const died = () => (born ? sessionDied(born, s.sdk.getState()?.player) : s.sdk.getState()?.player?.isDead === true);
        const buryOne = async (): Promise<boolean> => {
            const bone = job.bury === undefined ? undefined : inv(s).find(i => i.id === job.bury);
            if (!bone) return false;
            const before = held(s, bone.id);
            await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
            const gone = await waitUntil(s, () => died() || held(s, bone.id) < before, { timeoutTicks: 4 });
            if (gone && !died()) buried++;
            return gone;
        };
        const freeFoodSlot = async (): Promise<boolean> => {
            if (await buryOne()) return inv(s).length < 28;
            const food = inv(s).find(i => isMeal(i.id));
            if (!food) return false;
            const before = held(s, food.id);
            await s.direct({ type: 'dropItem', slot: food.slot, reason: 'SDK' });
            if (await waitUntil(s, () => died() || held(s, food.id) < before, { timeoutTicks: 4 }) && !died()) job.onMealDropped?.(food.id);
            return inv(s).length < 28;
        };

        const enterAndExit = async (toSpot: boolean) => {
            if (!job.useEdgevilleTravel) {
                const target = toSpot ? job.spotTile : job.bankTile;
                if (!toSpot && job.returnTeleport && magicLevel(s) >= job.returnTeleport.minMagic
                    && job.returnTeleport.runes.every(([id, need]) => held(s, id) >= need)) {
                    await castTeleportTo(s, job.returnTeleport.comp, job.returnTeleport.dest);
                }
                const p = s.sdk.getState()?.player;
                if (job.label === 'ikov-hobgoblins' && target.z < 6400 && p?.level === 0 && p.worldX >= 2890 && p.worldX <= 2975 && p.worldZ >= 3260 && p.worldZ <= 3390) {
                    const local = await walkPath(await sessionWalker(s), [{ x: target.x, z: target.z, tol: 2 }], {
                        stop: () => s.tick() >= deadlineTick || died(),
                    });
                    if (local.ok) return;
                    if (died() || s.tick() >= deadlineTick) throw Error('ikov peninsula walk stopped');
                }
                await walk(s, target, `${job.label} walk`);
                return;
            }
            const travel = createEdgevilleTravel(s as any);
            try {
                const walker = await sessionWalker(s);
                const ground = async (x: number, z: number, tol = 2) => {
                    const r = await walkPath(walker, [{ x, z, tol }]);
                    return r.ok;
                };
                if (!toSpot && ikovSouthWall(s.sdk.getState()?.player)) {
                    const r = await walkPath(walker, [{ x: job.spotTile.x, z: job.spotTile.z, tol: 2 }], {
                        stop: () => s.tick() >= deadlineTick || died(),
                    });
                    if (!r.ok || ikovSouthWall(s.sdk.getState()?.player)) throw Error('ikov-giants could not return from south wall');
                }
                const ok = await travel.walk(s as any, 'giant', toSpot ? job.spotTile : job.bankTile, ground, () => s.tick() >= deadlineTick || died(), 2);
                if (!ok) throw Error(`${job.label} dungeon transit failed`);
            } finally {
                travel.close();
            }
        };

        if (!atSpot) await enterAndExit(true);
        trips++;
        const guard = ownKillLootGuardOf(s);
        const failedLootUntil = new Map<string, number>();
        const failedNpcUntil = new Map<number, number>();
        let attackAgainAt = 0;
        /** The last target that the fired arrows killed: it can still stand for some ticks. */
        let fallen: number | undefined, fallenAt = 0;
        let tripKills = 0;
        let lastSpecAt = -99;
        const arrow = loadoutStyle === 'ranged' ? s.sdk.getEquipment().find(e => e.slot === 13)?.id : undefined;
        let wearAgainAt = 0;
        const wantedDrop = (g: { id: number; x: number; z: number; distance: number; count?: number; reachable?: boolean }, st: unknown, now: number) =>
            (job.wantLootId(g.id) || wantsArrowPile(g, { arrow, least: job.arrowPile ?? HUNT_ARROW_PILE, room: inv(s).length < 28 || held(s, arrow ?? -1) > 0 }))
            && g.reachable !== false && g.distance <= 16
            && (failedLootUntil.get(`${g.x},${g.z},${g.id}`) ?? 0) <= now
            && (!guard || guard.canLoot(st, g, now));
        const tryMsbSnapshotSpec = (targetHp: number | null | undefined) => {
            if (loadoutStyle !== 'ranged' || typeof s.sdk.sendClickComponent !== 'function') return;
            const eq = s.sdk.getEquipment();
            const weaponId = eq.find(e => e.slot === 3)?.id;
            const client = s.client as { var?: Record<number, number>; varServ?: Record<number, number> } | undefined;
            const energy = client?.var?.[300] ?? client?.varServ?.[300] ?? 0;
            const enabled = client?.var?.[301] ?? client?.varServ?.[301] ?? 0;
            if (shouldFireMsbSpec({ weaponId, ammoCount: rangedAmmoLeft(eq), energy, enabled, targetHp, now: s.tick(), lastSpecAt })) {
                lastSpecAt = s.tick();
                void s.sdk.sendClickComponent(componentId('combat_bow:specbar'));
            }
        };

        while (!job.goalMet() && !died() && s.tick() < deadlineTick) {
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
            if (hp <= (job.eatAt ?? defaultEatAt(maxHp))) {
                const food = inv(s).find(i => isMeal(i.id));
                if (!food) break;
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 2);
                continue;
            }
            if (arrow !== undefined && s.tick() >= wearAgainAt
                && wearsPickedArrows({ quiver: rangedAmmoLeft(s.sdk.getEquipment()), pack: held(s, arrow), freeSlots: 28 - inv(s).length })) {
                const worn = await equipBatchFastOrBot(s as any, [arrow], { timeoutTicks: 6, stackIds: new Set([arrow]) });
                wearAgainAt = s.tick() + 10;
                console.log(`HUNT_ARROWS_WORN ${JSON.stringify({ ok: worn.ok, quiver: rangedAmmoLeft(s.sdk.getEquipment()) })}`);
                continue;
            }
            const st = s.sdk.getState();
            const now = s.tick();
            if (st?.groundItems?.length) {
                const lootCand = st.groundItems
                    .filter(g => wantedDrop(g, st, now))
                    .sort((a, b) => a.distance - b.distance)[0];
                if (lootCand) {
                    const stacks = (lootCand.id === LAW_RUNE || lootCand.id === arrow) && held(s, lootCand.id) > 0;
                    if (inv(s).length >= 28 && !stacks) {
                        if (!(await freeFoodSlot())) break;
                    }
                    const from = `${st.player?.worldX},${st.player?.worldZ}`;
                    const r = await pickupFastOrBot(s as any, lootCand, {
                        timeoutTicks: 6,
                        walkTicks: LOOT_WALK_TICKS,
                        stop: () => s.tick() >= deadlineTick || died() || job.goalMet(),
                    });
                    if (!r.success) {
                        missedLoot++;
                        const p = s.sdk.getState()?.player;
                        console.log(`LOOT_MISSED ${JSON.stringify({ id: lootCand.id, at: `${lootCand.x},${lootCand.z}`, from, to: `${p?.worldX},${p?.worldZ}`, ticks: s.tick() - now, blockedOwn: !!r.blockedOwn, pack: inv(s).length })}`);
                        failedLootUntil.set(`${lootCand.x},${lootCand.z},${lootCand.id}`, s.tick() + (r.blockedOwn ? 300 : 60));
                    }
                    continue;
                }
            }
            if (inv(s).length >= 28 && !(await freeFoodSlot())) break;
            // An empty quiver ends the trip; the bank refills it or goes back to melee.
            if (loadoutStyle === 'ranged' && rangedAmmoLeft(s.sdk.getEquipment()) < 1) break;

            const p = st?.player;
            if (p && Math.max(Math.abs(p.worldX - job.spotTile.x), Math.abs(p.worldZ - job.spotTile.z)) > 20) {
                // The drop of the last kill shows when this walk has begun: it ends the walk, and the loop takes the drop.
                const wantedInView = () => {
                    const cur = s.sdk.getState();
                    return (cur?.groundItems ?? []).some(g => wantedDrop(g, cur, s.tick()));
                };
                const back = await walkPath(await sessionWalker(s), [{ x: job.spotTile.x, z: job.spotTile.z, tol: 2 }], {
                    stop: () => s.tick() >= deadlineTick || died() || wantedInView(),
                });
                if (!back.ok && !wantedInView() && !died() && s.tick() < deadlineTick) await walk(s, job.spotTile, `${job.label} recenter`);
                continue;
            }

            if (waitsForAttack({ now, until: attackAgainAt, fallen, npcs: st?.nearbyNpcs ?? [] })) {
                const slot = mealWhileWaiting({ hp, maxHp, items: inv(s) });
                if (slot !== undefined) await s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
                else if (await buryOne()) continue;
                await waitTicks(s, 1);
                continue;
            }
            const selfSlot = resolveSelfSlot(st, s.client);
            const monster = (st?.nearbyNpcs ?? [])
                .filter(
                    n =>
                        job.isTargetNpc(n)
                        && (!job.inBounds || job.inBounds(n))
                        && (failedNpcUntil.get(n.index) ?? 0) <= now
                        && n.reachable !== false
                        && n.hp !== 0
                        && !isNpcTargetingOtherPlayer(st, n, selfSlot)
                        && n.distance <= 15
                        && Math.max(Math.abs(n.x - job.spotTile.x), Math.abs(n.z - job.spotTile.z)) <= 22,
                )
                .sort(
                    (a, b) =>
                        Number(isNpcTargetingMe(st, b, selfSlot)) - Number(isNpcTargetingMe(st, a, selfSlot))
                        || (job.preferNpc ? job.preferNpc(a, b) : 0)
                        || a.distance - b.distance,
                )[0];
            if (!monster) {
                const why = noTargetReason((st?.nearbyNpcs ?? [])
                    .filter(n => job.isTargetNpc(n) && (!job.inBounds || job.inBounds(n)))
                    .map(n => ({ hp: n.hp, reachable: n.reachable, distance: n.distance, taken: isNpcTargetingOtherPlayer(st, n, selfSlot), failed: (failedNpcUntil.get(n.index) ?? 0) > now })));
                noTarget[why] = (noTarget[why] ?? 0) + 1;
                const back = job.idleRecenterRadius === undefined ? undefined : idleRecenterTile(p, job.spotTile, job.idleRecenterRadius);
                if (back) await s.direct({ type: 'walkTo', x: back.x, z: back.z, running: true, reason: 'SDK' });
                await waitTicks(s, 1);
                continue;
            }

            tryMsbSnapshotSpec(monster.hp);
            // Read before the attack: its wait can already hold the first shot.
            const rangedXp = () => s.sdk.getSkill('Ranged')?.experience ?? 0;
            const rangedXpBefore = rangedXp();
            const refusalCursor = messageCursor(st?.gameMessages ?? []);
            const targetHp = loadoutStyle === 'ranged' ? monster.hp ?? job.npcHitpoints?.(monster.id) : undefined;
            const atk = await attackNpcNonBlocking(s as any, monster, {
                xp: () => totalCombatXp(s),
                stop: () => s.tick() >= deadlineTick || died() || job.goalMet(),
            });
            if (!atk.success) {
                failedNpcUntil.set(monster.index, s.tick() + 30);
                await waitTicks(s, 1);
                continue;
            }
            const began = s.tick(), xpBefore = totalCombatXp(s);
            let engaged = atk.engaged;
            let idleTicks = 0;
            let lastNpcX = monster.x;
            let lastNpcZ = monster.z;
            const waitKillDrop = async () => {
                // A rare last drop is taken from inside the next fight, not waited for.
                if (!shouldWaitForKillDrop({ expectsDropOnKill: !!job.expectsDropOnKill, nearFinalDrop: !!job.expectsDropOnKill && job.nearFinalDrop(), invLength: inv(s).length })) return;
                const dropT0 = s.tick();
                await waitUntil(
                    s,
                    () => {
                        if (s.tick() >= deadlineTick || died() || job.goalMet()) return true;
                        const cur = s.sdk.getState();
                        const tickNow = s.tick();
                        return (cur?.groundItems ?? []).some(
                            g =>
                                job.wantLootId(g.id)
                                && g.reachable !== false
                                && Math.max(Math.abs(g.x - lastNpcX), Math.abs(g.z - lastNpcZ)) <= 3
                                && (!guard || guard.canLoot(cur, g, tickNow)),
                        );
                    },
                    { timeoutTicks: 4 },
                );
                if (s.tick() === dropT0 && job.nearFinalDrop()) await waitTicks(s, 2);
            };
            while (!job.goalMet() && !died() && s.tick() < deadlineTick && s.tick() - began < 60) {
                const cst = s.sdk.getState();
                const npc = cst?.nearbyNpcs?.find(n => n.index === monster.index);
                if (npc) {
                    lastNpcX = npc.x;
                    lastNpcZ = npc.z;
                }
                const refused = huntRefusalStep({
                    messages: cst?.gameMessages ?? [], cursor: refusalCursor, stateTick: cst?.tick ?? 0,
                    // The target that the fired arrows killed still faces the player until it falls: it is no new fight.
                    attackerIndex: cst?.nearbyNpcs?.find(n => n.index !== monster.index && n.hp !== 0 && (failedNpcUntil.get(n.index) ?? 0) <= s.tick() && isNpcTargetingMe(cst, n, selfSlot))?.index,
                    lastDamageTick: cst?.player?.combat?.lastDamageTick ?? -1,
                });
                if (refused) {
                    refusals++;
                    const out = refusedTargetTicks(refused);
                    if (out > 0) failedNpcUntil.set(monster.index, s.tick() + out);
                    if (refused.kind === 'wait') {
                        attackAgainAt = s.tick() + refused.ticks;
                        // An older kill is not the fight that the game still counts.
                        if (s.tick() - fallenAt > COMBAT_WINDOW_TICKS) fallen = undefined;
                    }
                    break;
                }
                if (npc && npc.hp !== 0 && firedArrowsKill({ hitpoints: targetHp, rangedXpGained: rangedXp() - rangedXpBefore })) {
                    kills++;
                    tripKills++;
                    fallen = monster.index;
                    fallenAt = s.tick();
                    failedNpcUntil.set(monster.index, s.tick() + 8);
                    break;
                }
                if (!job.expectsDropOnKill && job.nearFinalDrop() && (cst?.groundItems ?? []).some(g => wantedDrop(g, cst, s.tick()))) break;
                const me = cst?.player;
                if (!job.expectsDropOnKill && me && (cst?.groundItems ?? []).some(g => wantedDrop(g, cst, s.tick()) && turnsBackForDrop({
                    targetHurt: totalCombatXp(s) !== xpBefore,
                    playerToDrop: Math.max(Math.abs(g.x - me.worldX), Math.abs(g.z - me.worldZ)),
                    targetToDrop: Math.max(Math.abs(g.x - lastNpcX), Math.abs(g.z - lastNpcZ)),
                }))) {
                    turnedBack++;
                    break;
                }
                if (npc && npc.hp !== 0) tryMsbSnapshotSpec(npc.hp);
                // Another player hit it before our first hit: its fight is not ours, and the kill gives us no drop.
                if (npc && npc.hp !== 0 && isNpcTargetingOtherPlayer(cst, npc, selfSlot) && totalCombatXp(s) === xpBefore) break;
                if (npc && ((cst?.player?.combat?.targetType === 'npc' && cst.player.combat.targetIndex === monster.index) || npc.inCombat)) {
                    engaged = true;
                }
                if (!npc || npc.hp === 0) {
                    if (npc?.hp === 0) { kills++; tripKills++; }
                    await waitKillDrop();
                    break;
                }
                const outcome = combatTargetFinished(cst, monster.index, selfSlot, idleTicks, 3);
                if (outcome.done) {
                    if (outcome.dead) { kills++; tripKills++; }
                    await waitKillDrop();
                    break;
                }
                const active = !!cst?.player?.combat?.inCombat || !!npc?.inCombat;
                if (active) idleTicks = 0;
                else if (engaged || ((npc?.distance ?? 99) <= 2 && s.tick() - began >= 2)) idleTicks++;
                else if (s.tick() - began >= 6) {
                    failedNpcUntil.set(monster.index, s.tick() + 30);
                    break;
                }
                const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
                if (curHp <= defaultEatAt(maxHp)) {
                    const food = inv(s).find(i => isMeal(i.id));
                    if (!food) break;
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                }
                await waitTicks(s, 1);
            }
        }

        while (!died() && s.tick() < deadlineTick && await buryOne()) { /* one bone a turn */ }
        if (job.stayAtEnd) break;
        await enterAndExit(false);
        await ensureBankOpen(s as any, { targetBank: job.bankTile, boundsRadius: 5 });
        await depositPack(s, () => false);
        if (job.goalMet()) {
            if (!job.leaveBankOpen) await s.bot.closeBank();
            break;
        }
        if (tripKills === 0 && !job.goalMet()) break;
    }
    if (!job.leaveBankOpen && s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    console.log(`NOTE ${job.label} kills=${kills} ticks=${s.tick() - startTick} trips=${trips} missedLoot=${missedLoot}${job.bury === undefined ? '' : ` buried=${buried}`} turnedBack=${turnedBack} refusals=${refusals} noTarget=${JSON.stringify(noTarget)}`);
    return kills;
}

async function maybeBuyAdamantSword(s: Session, canTeleportFromCurrentBank = false) {
    if (!canTeleportFromCurrentBank) {
        await openBankAt(s, VARROCK_WEST_BANK, 'Varrock west bank for sword');
        if (ownedFastMeleeWeapon(s) !== undefined || held(s, COINS) + banked(s, COINS) < 2150) {
            await s.bot.closeBank();
            return;
        }
        await depositPack(s, i => i.id === COINS);
        if (held(s, COINS) < 2150) {
            const coinRow = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === COINS);
            if (!coinRow || coinRow.count < 2150 - held(s, COINS)) {
                await s.bot.closeBank();
                return;
            }
            await s.bot.withdrawItem(coinRow, 2150 - held(s, COINS));
            await waitUntil(s, () => held(s, COINS) >= 2150, { timeoutTicks: 4 });
        }
    }
    await walkFromBank(s, () => walk(s, VARROCK_SWORDSHOP, 'Varrock sword shop'));
    await buyFromShopNpc(s, /^shop/i, ADAMANT_SWORD, 1, 'adamant sword');
    if (held(s, ADAMANT_SWORD) > 0 && !equipped(s, ADAMANT_SWORD)) {
        await equipBatchFastOrBot(s as any, [ADAMANT_SWORD], { timeoutTicks: 6 });
    }
}

/** Iron and steel spears dropped by Hobgoblins (hobgoblin.rs2:23,29) and accepted by Tai Bwo Wannai Trio. */
export const HOBGOBLIN_TBWT_SPEARS: readonly number[] = [1239, 1241];

/**
 * Pre-loot the items of later quests while killing Hobgoblins for Temple of Ikov's 20 limpwurt roots: the iron or steel
 * spear of Tai Bwo Wannai Trio, the unidentified guam of Watch Tower, and one unidentified ranarr for each open quest of
 * RANARR_QUESTS. The quest is open and fewer than `want` (1) are owned. Only loots
 * while free pack slots strictly exceed remaining required drop slots, so the item never forces an extra bank trip.
 */
export function shouldPrelootForQuest(o: {
    questComplete: boolean;
    owned: number;
    want?: number;
    freeSlots: number;
    remainingRequiredSlots: number;
}): boolean {
    return !o.questComplete && o.owned < (o.want ?? 1) && o.freeSlots > Math.max(0, o.remainingRequiredSlots);
}

/** hobgoblin.rs2 drops 1 of its herbs in 7 of 128 kills, and 32 of 128 herbs are guam: 130 kills give one in 83 of 100
 *  hunts. Without it watchtower-prep picks the lock of the Chaos Druid tower for one, about 400 ticks. */
const GUAMS = [WATCHTOWER_PREP_ITEMS.grimyGuam, WATCHTOWER_PREP_ITEMS.guam];

/** The quests that each hunt druids for one ranarr: 27 kills for the troll potion and 28 for the prayer potion of the
 *  caves on average. 11 of 128 herbs are ranarr (shared_droptables.rs2), so 116 hobgoblins drop one in 42 of 100 hunts. */
const RANARR_QUESTS = ["Eadgar's Ruse", "Legends' Quest"] as const;
const UNIDENTIFIED_RANARR = 207;
const RANARRS = [UNIDENTIFIED_RANARR, 257];
/** The ranarrs that the open quests of `complete` still take. */
export const questRanarrs = (complete: (quest: string) => boolean): number => RANARR_QUESTS.filter(q => !complete(q)).length;

async function gatherIkovHobgoblins(
    s: Session, deadlineTick: number, crowd: Promise<Record<HobgoblinSite, number> | null>, forced?: HobgoblinSite, inPlace = false,
): Promise<{ limps: number; laws: number; bowReady: boolean }> {
    let others: Record<HobgoblinSite, number> | null = null, read = false;
    void crowd.then(c => { others = c; read = true; });
    if (!inPlace) await waitUntil(s, () => read, { timeoutTicks: HOBGOBLIN_CENSUS_WAIT_TICKS });
    const p0 = s.sdk.getState()?.player;
    // A resumed farm goes on at the site that it stands in.
    const here = p0?.level === 0 ? (Object.keys(HOBGOBLIN_SITES) as HobgoblinSite[]).find(k => hobgoblinInBounds(k, { x: p0.worldX, z: p0.worldZ })) : undefined;
    const site = forced ?? (others ? pickHobgoblinSite(others, 20) : here ?? 'peninsula');
    console.log(`NOTE ikov-hobgoblin-site site=${site} others=${JSON.stringify(others)}`);
    let bankedLimps = 0;
    // The bank is not read before a hunt in place. The laws, the spear and the guam count as owned: the bank visit after it reads them.
    let bankedLaws = inPlace ? 2 : 0;
    let bankedSpears = inPlace ? 1 : 0;
    let bankedGuams = inPlace ? 1 : 0;
    let bankedRanarrs = 0;
    let bankItems: readonly { id: number; count: number }[] = [];
    const questComplete = (name: string) => questFlags(s.client)?.some(f => f.name === name && f.state === 'complete') === true;
    const totalLimps = () => bankedLimps + held(s, LIMPWURT);
    const totalLaws = () => bankedLaws + held(s, LAW_RUNE);
    const totalSpears = () => bankedSpears + countById(inv(s), TBWT_SPEARS) + countById(s.sdk.getEquipment(), TBWT_SPEARS);
    const spareSlots = () => ({
        freeSlots: 28 - inv(s).length,
        remainingRequiredSlots: Math.max(0, 20 - totalLimps()) + (totalLaws() < 2 && held(s, LAW_RUNE) === 0 ? 1 : 0),
    });
    await runIkovGatherCombat(
        s,
        {
            bankTile: FALADOR_WEST_BANK,
            spotTile: HOBGOBLIN_SITES[site].spot,
            inPlace,
            label: 'ikov-hobgoblins',
            meals: HUNT_MEALS,
            bankLabel: 'Falador west bank',
            isTargetNpc: n => n.id === HOBGOBLIN_UNARMED || n.id === HOBGOBLIN_ARMED,
            inBounds: n => hobgoblinInBounds(site, n),
            npcHitpoints: id => HOBGOBLIN_HITPOINTS[id],
            idleRecenterRadius: 2,
            preferNpc: (a, b) => Number(a.id !== HOBGOBLIN_UNARMED) - Number(b.id !== HOBGOBLIN_UNARMED),
            wantLootId: id =>
                (id === LIMPWURT && totalLimps() < 20)
                || (id === LAW_RUNE && totalLaws() < 2)
                || (
                    HOBGOBLIN_TBWT_SPEARS.includes(id)
                    && shouldPrelootForQuest({ questComplete: questComplete('Tai Bwo Wannai Trio'), owned: totalSpears(), ...spareSlots() })
                )
                || (
                    id === WATCHTOWER_PREP_ITEMS.grimyGuam
                    && shouldPrelootForQuest({ questComplete: questComplete('Watch Tower'), owned: bankedGuams + countById(inv(s), GUAMS), ...spareSlots() })
                )
                || (
                    id === UNIDENTIFIED_RANARR
                    && shouldPrelootForQuest({ questComplete: false, owned: bankedRanarrs + countById(inv(s), RANARRS), want: questRanarrs(questComplete), ...spareSlots() })
                )
                // The herbs of all later quests, from the order (HERB_RESERVE), under the same slot rule.
                || (
                    reservedHerbLoot(herb => countById(bankItems, herb) + countById(inv(s), herb)).includes(id)
                    && shouldPrelootForQuest({ questComplete: false, owned: 0, ...spareSlots() })
                ),
            nearFinalDrop: () => totalLimps() >= 19,
            goalMet: () => {
                if (s.sdk.getState()?.bank?.isOpen) {
                    bankedLimps = banked(s, LIMPWURT);
                    bankedLaws = banked(s, LAW_RUNE);
                    bankedSpears = countById(s.sdk.getState()?.bank?.items ?? [], TBWT_SPEARS);
                    bankedGuams = countById(s.sdk.getState()?.bank?.items ?? [], GUAMS);
                    bankedRanarrs = countById(s.sdk.getState()?.bank?.items ?? [], RANARRS);
                    bankItems = s.sdk.getState()?.bank?.items ?? [];
                }
                return totalLimps() >= 20 && totalLaws() >= 2;
            },
            leaveBankOpen: true,
            returnTeleport: {
                comp: 'magic:falador_teleport',
                dest: FALADOR_TELE_DEST,
                runes: FALADOR_TELE_RUNES,
                minMagic: FALADOR_TELE_MAGIC,
                minReserveLaws: HOBGOBLIN_RETURN_MIN_RESERVE_LAWS,
            },
        },
        deadlineTick,
    );
    if (!s.sdk.getState()?.bank?.isOpen) {
        await openBankAt(s, FALADOR_WEST_BANK, 'Falador west bank state');
        await depositPack(s, () => false);
    }
    const limps = banked(s, LIMPWURT);
    const laws = banked(s, LAW_RUNE);
    const spears = countById(s.sdk.getState()?.bank?.items ?? [], TBWT_SPEARS);
    const guams = countById(s.sdk.getState()?.bank?.items ?? [], GUAMS);
    const ranarrs = countById(s.sdk.getState()?.bank?.items ?? [], RANARRS);
    const herbsShort = JSON.stringify(Object.fromEntries(herbReserveShort(id => banked(s, id))));
    const bowReady = IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id));
    await s.bot.closeBank();
    console.log(`NOTE ikov-hobgoblins-done limps=${limps} laws=${laws} spears=${spears} guams=${guams} ranarrs=${ranarrs} herbsShort=${herbsShort}`);
    return { limps, laws, bowReady };
}

/** Reserves 1 Bow string in bank when Magic shortbow (861) is not yet owned (for downstream ranged-dragons). */
export function ikovBowStringReserve(magicShortbowOwned: number): number {
    return magicShortbowOwned === 0 ? 1 : 0;
}

/** The teleport tile and the walk from it to either hobgoblin site lie within this many tiles of Falador West bank. */
const FALADOR_RESUME_RADIUS = 60;
/**
 * The bank of a resumed Ikov step: the bank the player stands at, or Falador West for a player at a hobgoblin
 * site (a session that ended during the kills), or in Falador with roots in the pack (a hunt that a stop file ends
 * teleports there first: live HaggisNew then walked from (2965,3380) to Seers). Undefined for a fresh arrival, which
 * goes to Seers.
 */
export function ikovResumeBank(p: { worldX: number; worldZ: number; level: number } | null | undefined, heldLimps = 0): { x: number; z: number; level: number } | undefined {
    if (!p || p.level !== 0) return undefined;
    const at = [FALADOR_WEST_BANK, EDGEVILLE_BANK, VARROCK_WEST_BANK].find(
        b => Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ)) <= 6);
    if (at) return at;
    if (heldLimps > 0 && Math.max(Math.abs(FALADOR_WEST_BANK.x - p.worldX), Math.abs(FALADOR_WEST_BANK.z - p.worldZ)) <= FALADOR_RESUME_RADIUS) return FALADOR_WEST_BANK;
    return (Object.keys(HOBGOBLIN_SITES) as HobgoblinSite[]).some(k => hobgoblinInBounds(k, { x: p.worldX, z: p.worldZ })) ? FALADOR_WEST_BANK : undefined;
}

export const ikovPrepDone = (p: { worldX: number; worldZ: number; level: number } | null | undefined, has: (id: number) => number): boolean =>
    !!p && ikovInPlace(10, { x: p.worldX, z: p.worldZ, level: p.level }, has) !== undefined;

/** Winelda has the roots, and the quest used the candle before her: a later visit supplies only the bow and the law runes.
 *  Bench extra:ikov-prep-roots-spent. */
export const ikovRootsSpent = (stage: number): boolean => ikovSpent(stage).includes(LIMPWURT);

async function prepIkov(s: Session, deadlineTick: number, forcedSite?: HobgoblinSite) {
    const rootsSpent = ikovRootsSpent(await questPrepStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks ?? 20 }) }, 'ikov'));
    if (rootsSpent) {
        const p = s.sdk.getState()!.player!;
        await openBankAt(s, nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level })[0]!, 'Ikov bank after the roots');
        const ready = IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id)) && held(s, LAW_RUNE) + banked(s, LAW_RUNE) >= 2;
        console.log(`NOTE ikov-roots-spent ready=${ready}`);
        if (ready) return;
    }
    // The feed read takes about 4 seconds. It starts here, so the farm does not wait for it.
    const crowd = forcedSite ? Promise.resolve(null) : hobgoblinCrowd(s.name, accountServer(s.name));
    // 0. Arrive from Miscellania via Rellekka straight to Seers Bank first: fletch banked Willows -> 65 & Yew shortbow,
    // then Varrock Teleport (saving ~350t vs walking Miscellania -> Varrock -> Seers -> Varrock).
    const p0 = s.sdk.getState()?.player;
    const site = p0?.level === 0 ? (Object.keys(HOBGOBLIN_SITES) as HobgoblinSite[]).find(k => hobgoblinInBounds(k, { x: p0.worldX, z: p0.worldZ })) : undefined;
    if (huntsOnInPlace({ site, weapon: s.sdk.getEquipment().find(i => i.slot === 3)?.id, freeSlots: 28 - inv(s).length, limps: held(s, LIMPWURT) })) {
        console.log(`NOTE ikov-hunt-in-place site=${site} limps=${held(s, LIMPWURT)}`);
        await gatherIkovHobgoblins(s, deadlineTick, Promise.resolve(null), site, true);
    }
    const resumed = ikovResumeBank(s.sdk.getState()?.player, held(s, LIMPWURT));
    // A session that ended inside the temple holds the whole kit: the quest goes on where it stands (resume.ts ikovInPlace).
    if (ikovPrepDone(s.sdk.getState()?.player, id => held(s, id) + (equipped(s, id) ? 1 : 0))) {
        console.log('NOTE ikov-prep-done inside the temple with the kit');
        return;
    }
    await openBankAt(s, resumed || SEERS_BANK, resumed ? 'Ikov resume bank' : 'Seers bank');
    let bowReady = IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id));
    const owned = (id: number) => held(s, id) + banked(s, id);
    if (!resumed && magicShortbowMakeable({
        fletching: fletchingLevel(s),
        owned: owned(MAGIC_SHORTBOW) + (equipped(s, MAGIC_SHORTBOW) ? 1 : 0),
        unstrung: owned(UNSTRUNG_MAGIC_SHORTBOW),
        logs: owned(MAGIC_LOGS),
        strings: owned(BOW_STRING),
        knife: owned(KNIFE),
    })) {
        if (await makeMagicShortbow(s, deadlineTick)) bowReady = true;
    }
    let hasCandle = held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) > 0 || (banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0);
    let laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
    await waitUntil(s, () => (questFlags((s as { client?: unknown }).client) ?? []).some(q => q.state !== 'unknown'), { timeoutTicks: 10 });
    const qFlags = questFlags((s as { client?: unknown }).client) ?? [];
    const questKnown = qFlags.some(q => q.state !== 'unknown');
    // IKOV_BIG_BONES=0: the bone yard of a later row gives the Prayer XP, also when the hunt has raised Ranged before a stop.
    const bigBonesTarget = process.env.IKOV_BIG_BONES === '0' ? 0 : questKnown
        ? ikovBigBonesTarget({
              prayerXp: s.sdk.getSkill('Prayer')?.experience ?? 0,
              rangedXp: s.sdk.getSkill('Ranged')?.experience ?? 0,
              ikovComplete: qFlags.some(q => q.name === 'Temple of Ikov' && q.state === 'complete'),
              priestInPerilComplete: qFlags.some(q => q.name === 'Priest in Peril' && q.state === 'complete'),
              legendsComplete: qFlags.some(q => q.name === 'Legends Quest' && q.state === 'complete'),
          })
        : MIN_BIG_BONES;
    // Skip Edgeville Hill Giants when already holding enough Big bones or downstream Prayer XP already covers 99.
    const bigBonesDone = held(s, BIG_BONES) + banked(s, BIG_BONES) >= bigBonesTarget;
    console.log(`NOTE ikov-big-bones-target target=${bigBonesTarget} owned=${held(s, BIG_BONES) + banked(s, BIG_BONES)} skip=${bigBonesDone}`);
    if (!bowReady) {
        await depositPack(s, i => i.id === KNIFE || AXES.includes(i.id as any) || i.id === YEW_LOGS || i.id === UNSTRUNG_YEW_SHORTBOW || i.id === FLAX || i.id === BOW_STRING);
        const axeId = await withdrawOneOf(s, AXES, 'axe');
        // Withdraw knife & bowstring before closing bank/equipping axe (equipBatchFastOrBot closes the bank modal).
        await withdrawOneOf(s, [KNIFE], 'knife');
        const bowStringReserve = ikovBowStringReserve(held(s, MAGIC_SHORTBOW) + banked(s, MAGIC_SHORTBOW) + (equipped(s, MAGIC_SHORTBOW) ? 1 : 0));
        const bankBowStr = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === BOW_STRING && i.count > bowStringReserve);
        if (bankBowStr && held(s, BOW_STRING) === 0) {
            await s.bot.withdrawItem(bankBowStr, 1);
            await waitUntil(s, () => held(s, BOW_STRING) > 0, { timeoutTicks: 4 });
        }
        while (fletchingLevel(s) < 65 && banked(s, WILLOW_LOGS) > 0 && s.tick() < deadlineTick) {
            const needLogs = Math.max(1, Math.ceil((FLETCH_65_XP - fletchingXp(s)) / WILLOW_LONGBOW_XP));
            const logRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === WILLOW_LOGS && i.count > 0);
            const free = Math.max(0, 28 - inv(s).length);
            const take = logRow ? Math.min(free, logRow.count, needLogs) : 0;
            if (!logRow || take <= 0) break;
            await s.bot.withdrawItem(logRow, take);
            await waitUntil(s, () => held(s, WILLOW_LOGS) > 0, { timeoutTicks: 4 });
            await s.bot.closeBank();
            if (!equipped(s, axeId) && held(s, axeId) > 0) {
                await equipBatchFastOrBot(s as any, [axeId], { timeoutTicks: 6 });
            }
            await fletchAllLogs(s, WILLOW_LOGS, 'b', deadlineTick, FLETCH_65_XP);
            if (fletchingLevel(s) >= 65) break;
            await openBankAt(s, SEERS_BANK, 'Seers bank refill willows');
            await depositPack(s, i => i.id === KNIFE || i.id === BOW_STRING);
        }
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        if (!equipped(s, axeId) && held(s, axeId) > 0) {
            await equipBatchFastOrBot(s as any, [axeId], { timeoutTicks: 6 });
        }

        while (fletchingLevel(s) < 65 && s.tick() < deadlineTick) {
            const flv = fletchingLevel(s);
            const xpLeft = Math.max(1, FLETCH_65_XP - fletchingXp(s));
            const logsPerXp = flv < 40 ? 33.3 * 25 : WILLOW_LONGBOW_XP;
            const needLogs = Math.ceil(xpLeft / logsPerXp);
            const free = Math.max(1, 28 - inv(s).length);
            const batch = Math.min(free, Math.max(1, needLogs));
            const slot: 'a' | 'b' = flv < 40 ? 'a' : 'b';
            await chopUntilLogs(s, SEERS_WILLOWS, /^willow$/i, WILLOW_LOGS, batch, deadlineTick);
            await fletchAllLogs(s, WILLOW_LOGS, slot, deadlineTick, flv >= 40 ? FLETCH_65_XP : undefined);
        }
        if (fletchingLevel(s) < 65) throw Error(`fletching reached ${fletchingLevel(s)}, expected >= 65`);

        if (held(s, UNSTRUNG_YEW_SHORTBOW) === 0 && held(s, YEW_SHORTBOW) === 0) {
            await chopUntilLogs(s, SEERS_YEWS, /^yew$/i, YEW_LOGS, 1, deadlineTick);
            await cutShortbow(s, YEW_LOGS, UNSTRUNG_YEW_SHORTBOW, deadlineTick);
        }

        if (held(s, BOW_STRING) === 0 && held(s, YEW_SHORTBOW) === 0) {
            if (held(s, FLAX) === 0) {
                await walk(s, SEERS_FLAX, 'Seers flax');
                for (let i = 0; i < 6 && held(s, FLAX) === 0; i++) {
                    const flaxLoc = (s.sdk.getState()?.nearbyLocs ?? [])
                        .filter((l: any) => /^flax$/i.test(l.name) && l.reachable !== false)
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (flaxLoc) await s.bot.interactLoc(flaxLoc, 'Pick');
                    await waitUntil(s, () => held(s, FLAX) > 0, { timeoutTicks: 8 });
                }
                if (held(s, FLAX) === 0) throw Error('failed to pick flax at Seers');
            }
            await walk(s, SEERS_WHEEL_HOUSE, 'Seers spinning wheel');
            const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
            if (!wheel) throw Error('Seers spinning wheel not found');
            await s.bot.interactLoc(wheel, 'Spin');
            await waitUntil(s, () => !!s.sdk.getDialog()?.options?.some(o => o.componentId === 8875), { timeoutTicks: 8 });
            const makeX = s.sdk.getDialog()?.options?.find(o => o.componentId === 8875);
            if (!makeX) throw Error('Seers spinning wheel Make-X option not found');
            await s.sdk.sendClickDialog(makeX.index);
            const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
            if (typeof c?.isChatBackInputOpen === 'function') {
                await waitUntil(s, () => Boolean(c.isChatBackInputOpen?.()) || s.tick() >= deadlineTick, { timeoutTicks: 4 });
            }
            await s.sdk.sendCountDialog(1);
            await waitUntil(s, () => held(s, BOW_STRING) > 0, { timeoutTicks: 10 });
            if (held(s, BOW_STRING) === 0) throw Error('failed to spin bow string');
        }

        if (held(s, YEW_SHORTBOW) === 0) await stringBow(s, UNSTRUNG_YEW_SHORTBOW, YEW_SHORTBOW);

        await openBankAt(s, SEERS_BANK, 'Seers bank deposit bow');
        await depositPack(s, () => false);
        hasCandle = held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) > 0 || (banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0);
        laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
    }

    let teleToVarrock = false;
    if (!s.sdk.getState()?.bank?.isOpen) await openBankAt(s, resumed || SEERS_BANK, 'Ikov kit bank');
    const style = gatherStyle(s);
    const needSword = hunterBuysSword({ style, ownsFastMelee: ownedFastMeleeWeapon(s) !== undefined, coins: held(s, COINS) + banked(s, COINS) });
    console.log(`NOTE ikov-hunt-kit style=${style} sword=${needSword}`);
    if (needSword && magicLevel(s) >= VARROCK_TELE_MAGIC) {
        // When Edgeville giants are skipped, pull Falador teleport runes alongside Varrock runes so we teleport directly
        // from Varrock Swordshop to Falador instead of walking west across Varrock/Barbarian Village.
        const pulledRunes = (bigBonesDone && magicLevel(s) >= FALADOR_TELE_MAGIC && await withdrawExactRunes(s, VARROCK_AND_FALADOR_TELE_RUNES))
            || await withdrawExactRunes(s, VARROCK_TELE_RUNES);
        if (pulledRunes) {
            if (held(s, COINS) < 2150) {
                const coinRow = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === COINS);
                if (coinRow && coinRow.count >= 2150 - held(s, COINS)) {
                    await s.bot.withdrawItem(coinRow, 2150 - held(s, COINS));
                    await waitUntil(s, () => held(s, COINS) >= 2150, { timeoutTicks: 4 });
                }
            }
            await s.bot.closeBank();
            if (held(s, COINS) >= 2150) {
                teleToVarrock = await castTeleportTo(s, 'magic:varrock_teleport', { x: 3213, z: 3424 });
            }
        }
    } else if (!needSword && bigBonesDone && !resumed && magicLevel(s) >= FALADOR_TELE_MAGIC && await withdrawExactRunes(s, FALADOR_TELE_RUNES)) {
        await s.bot.closeBank();
        await castTeleportTo(s, 'magic:falador_teleport', FALADOR_TELE_DEST);
    }
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    if (needSword) {
        await maybeBuyAdamantSword(s, teleToVarrock);
        if (bigBonesDone && magicLevel(s) >= FALADOR_TELE_MAGIC && FALADOR_TELE_RUNES.every(([id, need]) => held(s, id) >= need)) {
            await castTeleportTo(s, 'magic:falador_teleport', FALADOR_TELE_DEST);
        }
    }

    // 1. Bank >= bigBonesTarget Big bones (532) from Edgeville Dungeon Hill Giants if downstream Prayer 99 still needs them.
    if (!bigBonesDone) {
        let bankedBigBones = 0;
        let bankedLimps = 0;
        let bankedLaws = 0;
        const totalBig = () => bankedBigBones + held(s, BIG_BONES);
        const totalLimps = () => bankedLimps + held(s, LIMPWURT);
        const totalLaws = () => bankedLaws + held(s, LAW_RUNE);
        const giantKills = await runIkovGatherCombat(
            s,
            {
                bankTile: EDGEVILLE_BANK,
                spotTile: EDGEVILLE_GIANT_SPOT,
                label: 'ikov-giants',
                bankLabel: 'Edgeville bank for giants',
                isTargetNpc: n => /^(?:hill )?giant$/i.test(n.name ?? ''),
                inBounds: n => n.x >= 3096 && n.x <= 3124 && n.z >= 9831 && n.z <= 9852,
                wantLootId: id => (id === BIG_BONES && totalBig() < bigBonesTarget) || (id === LIMPWURT && totalLimps() < 20) || (id === LAW_RUNE && totalLaws() < 2),
                expectsDropOnKill: true,
                nearFinalDrop: () => totalBig() >= bigBonesTarget - 1,
                goalMet: () => {
                    if (s.sdk.getState()?.bank?.isOpen) {
                        bankedBigBones = banked(s, BIG_BONES);
                        bankedLimps = banked(s, LIMPWURT);
                        bankedLaws = banked(s, LAW_RUNE);
                    }
                    return totalBig() >= bigBonesTarget;
                },
                useEdgevilleTravel: true,
                leaveBankOpen: true,
            },
            deadlineTick,
        );
        if (!s.sdk.getState()?.bank?.isOpen) {
            await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank giants check');
        }
        const bigBankNow = banked(s, BIG_BONES);
        const limpBankNow = banked(s, LIMPWURT);
        if (magicLevel(s) >= FALADOR_TELE_MAGIC && await withdrawExactRunes(s, FALADOR_TELE_RUNES)) {
            await s.bot.closeBank();
            await castTeleportTo(s, 'magic:falador_teleport', FALADOR_TELE_DEST);
        } else {
            await s.bot.closeBank();
        }
        console.log(`NOTE ikov-giants-done kills=${giantKills} bigBonesBank=${bigBankNow} limpsBank=${limpBankNow}`);
    }

    // 2. Finish 20 limpwurt roots (+ >= 2 law runes) from Crafting Guild peninsula hobgoblins.
    let limps = 20;
    if (!rootsSpent) ({ limps, laws } = await gatherIkovHobgoblins(s, deadlineTick, crowd, forcedSite));
    while (limps < 20 && s.tick() < deadlineTick) {
        const rem = Math.max(250, deadlineTick - s.tick());
        const res = await runGenericCombatSession(s as any, {
            target: 'giant',
            cap: rem,
            maximum: Math.max(100, (20 - limps) * 20),
            env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () => held(s, LIMPWURT) + banked(s, LIMPWURT) >= 20,
        });
        await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank check');
        limps = held(s, LIMPWURT) + banked(s, LIMPWURT);
        laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && limps < 20) throw Error(`giant limpwurt gather failed: ${res.detail}`);
    }
    if (limps < 20) throw Error(`only ${limps}/20 limpwurt roots gathered`);

    if (!hasCandle && !rootsSpent) laws = await ensureLitCandle(s);
    while (laws < 2 && s.tick() < deadlineTick) {
        const rem = Math.max(250, deadlineTick - s.tick());
        const res = await runGenericCombatSession(s as any, {
            target: 'druid',
            cap: rem,
            maximum: 60,
            env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () => held(s, LAW_RUNE) + banked(s, LAW_RUNE) >= 2,
        });
        await openBankAt(s, FALADOR_WEST_BANK, 'Falador west bank law rune check');
        await depositPack(s, () => false);
        laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && laws < 2) throw Error(`druid law rune gather failed: ${res.detail}`);
    }
    if (laws < 2) throw Error(`failed to gather 2 law runes for ikov (got ${laws})`);
}

if (import.meta.main) {
    const account = process.argv[2];
    const mode = process.argv[3];
    const capArg = process.argv.find(a => /^CAP=\d+$/.test(a));
    const siteArg = (Object.keys(HOBGOBLIN_SITES) as HobgoblinSite[]).find(k => process.argv.includes(`HOB_SITE=${k}`));
    const cap = capArg ? Number(capArg.split('=')[1]) : mode === 'ikov' ? 30000 : 12000;
    if (!account || (mode !== 'sharks' && mode !== 'misc' && mode !== 'ikov' && mode !== 'exit')) {
        throw Error('Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov|exit> [CAP=<ticks>] [HOB_SITE=peninsula|ice-dungeon]');
    }
    let s: Session | undefined;
    try {
        s = await openBot(account);
        const deadlineTick = s.tick() + cap;
        const lh = await leaveLighthouse(s);
        if (!lh.ok) throw Error(lh.detail ?? 'Lighthouse exit failed');
        const ka = await leaveKoscheiArena(s);
        if (!ka.ok) throw Error(ka.detail ?? 'Koschei arena exit failed');
        const rh = await recoverLowHpInRellekka(s);
        if (!rh.ok) throw Error(rh.detail ?? 'Rellekka low-hp recovery failed');
        if (mode === 'sharks') await prepSharks(s, deadlineTick);
        else if (mode === 'misc') await prepMisc(s, deadlineTick);
        else if (mode === 'ikov') await prepIkov(s, deadlineTick, siteArg);
        await finish([s], true, `frem-ikov-misc-prep ${mode} ok`);
    } catch (e) {
        if (s) await settle([s], false, String(e));
        else console.error(String(e));
        process.exitCode = 1;
    }
}

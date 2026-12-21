// Strict prep for the qp-frem-ikov-misc row: raw shark (The Fremennik Trials), gold ring fallback (Throne of
// Miscellania), and 20 limpwurt roots + Fletching 65 Yew shortbow (Temple of Ikov).
// Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov> [CAP=<ticks>]
import { accountOf, finish, getWorld, openBot, sessionDied, settle } from '../../packages/core/src/bot';
import { bankShut, ensureBankOpen, leaveBank, walkFromBank, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ownKillLootGuardOf } from '../../packages/core/src/loot';
import { componentId } from '../../packages/core/src/logout';
import {
    canUseMeleeProtectFlick,
    holdSessionPrayer,
    MELEE_PROTECT_PRAYER,
    meleeFlickDue,
    meleeProtectPrayerOps,
} from '../../packages/core/src/prayer-guard';
import { questFlags } from '../../packages/core/src/quest-status';
import { defaultEatAt } from '../../packages/core/src/sustain';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo, sessionWalker, walkPath, withoutSpells } from '../../packages/core/src/walk';
import { dismissDialogs } from '../../packages/workers/src/bank-artisan/burst';
import { fletchLogMenuOption } from '../../packages/workers/src/bank-artisan/fletching';
import { jewelleryMenu, jewelleryRecipes } from '../../packages/workers/src/bank-artisan/crafting';
import { readSkillLevels, reconcileCombatLoadout } from '../../packages/workers/src/combat/gear';
import { applyOpenBoardKitStyle, openBoardLoadoutOptions, openBoardLoadoutStyle, rangedAmmoLeft } from '../../packages/workers/src/combat/open-board-kit';
import { combatTargetFinished, runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { createEdgevilleTravel } from '../../packages/workers/src/combat/survivability';
import { attackNpcNonBlocking, equipBatchFastOrBot, findAttackOp, isNpcTargetingMe, isNpcTargetingOtherPlayer, pickupFastOrBot, resolveSelfSlot } from '../../packages/workers/src/combat/tick-combat';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { catchSharks } from '../../packages/workers/src/gather/fishing';
import { dropSlotsBurst, knifeCut } from '../../packages/workers/src/gather/knife-reset';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { leaveKoscheiArena, leaveLighthouse, recoverLowHpInRellekka } from '../../packages/workers/src/quest/sweep-travel';
import { countById } from '../../packages/core/src/inventory-count';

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
    return n.x >= 2896 && n.x <= 2930 && n.z >= 3256 && n.z <= 3304;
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
// Dommik's crafting shop in Al Kharid: his spawn is 3322,3194 (maps/m51_49.jm2 npc 545 at 58 58).
export const DOMMIK_SHOP = { x: 3322, z: 3193, level: 0 };
const AL_KHARID_GOLD = { x: 3294, z: 3287, level: 0 };
const AL_KHARID_FURNACE = { x: 3274, z: 3186, level: 0 };

const LIT_CANDLE = 33;
const FIRE_RUNE = 554;
const WATER_RUNE = 555;
const AIR_RUNE = 556;
const LAW_RUNE = 563;
const UNLIT_CANDLE = 36;
const TINDERBOX = 590;
const COINS = 995;
const HARPOON = 311;
const RAW_SHARK = 383;
const GOLD_RING = 1635;
const GOLD_ORE = 444;
const GOLD_BAR = 2357;
const RING_MOULD = 1592;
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
const HOBGOBLIN_FOOD_IDS = [385, 373, 379, 329, 333] as const;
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
    const bankItems = s.sdk.getState()?.bank?.items ?? [];
    const totalHeldAndBanked = (id: number) => held(s, id) + banked(s, id);
    const needLaw = reqs.find(([id]) => id === LAW_RUNE)?.[1] ?? 0;
    if (totalHeldAndBanked(LAW_RUNE) < reserveLaws + needLaw) return false;
    for (const [id, need] of reqs) {
        if (totalHeldAndBanked(id) < need) return false;
    }
    for (const [id, need] of reqs) {
        const deficit = need - held(s, id);
        if (deficit <= 0) continue;
        const row = bankItems.find((i: any) => i.id === id && i.count >= deficit);
        if (!row) return false;
        if (!(await s.bot.withdrawItem(row, deficit)).success) return false;
        const target = held(s, id) + deficit;
        await waitUntil(s, () => held(s, id) >= target, { timeoutTicks: 4 });
    }
    return true;
}

async function castTeleportTo(s: Session, comp: string, dest: { x: number; z: number }) {
    if (typeof s.direct !== 'function') return false;
    await s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' });
    return waitUntil(
        s,
        () => {
            const p = s.sdk.getState()?.player;
            return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - dest.x), Math.abs(p.worldZ - dest.z)) <= 12;
        },
        { timeoutTicks: 8 },
    );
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

async function openShopNpc(s: Session, npcRe: RegExp, what: string) {
    for (let i = 0; i < 6 && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.findNearbyNpc(npcRe);
        if (!npc) {
            await waitTicks(s, 1);
            continue;
        }
        const op = npc.optionsWithIndex?.find(o => /trade/i.test(o.text))?.opIndex ?? 2;
        await s.sdk.sendInteractNpc(npc.index, op);
        await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 8 });
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error(`${what} shop did not open`);
}

async function buyFromShopNpc(s: Session, npcRe: RegExp, itemId: number, count: number, what: string) {
    await openShopNpc(s, npcRe, what);
    const item = s.sdk.getState()?.shop?.shopItems?.find((i: any) => i.id === itemId && i.count > 0);
    if (!item) throw Error(`${what} out of stock`);
    const before = held(s, itemId);
    const r = await s.bot.buyFromShop(item, count);
    if (!r.success) throw Error(`${what} buy refused: ${r.message}`);
    await waitUntil(s, () => held(s, itemId) >= before + count, { timeoutTicks: 6 });
    await s.bot.closeInterface();
}

async function prepSharks(s: Session, deadlineTick: number) {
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
            const foodIds = [...HOBGOBLIN_FOOD_IDS, 1891] as const;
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
            if (!coinRow || coinRow.count < 50 - held(s, COINS)) throw Error('missing coins for harpoon');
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

async function prepMisc(s: Session, deadlineTick: number) {
    const p = s.sdk.getState()?.player;
    const nearBank = p ? nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, accountOf(s))[0] ?? CATHERBY_BANK : CATHERBY_BANK;
    await openBankAt(s, nearBank, 'nearest bank');
    if (held(s, GOLD_RING) + banked(s, GOLD_RING) >= 1) {
        await s.bot.closeBank();
        return;
    }
    await depositPack(s, i => i.id === COINS || PICKAXES.includes(i.id as any) || i.id === RING_MOULD || i.id === GOLD_ORE || i.id === GOLD_BAR);
    await withdrawOneOf(s, PICKAXES, 'pickaxe');
    if (held(s, COINS) < 50) {
        const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
        if (coinRow && coinRow.count > 0) await s.bot.withdrawItem(coinRow, Math.min(coinRow.count, 50 - held(s, COINS)));
    }
    const mouldRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === RING_MOULD);
    if (mouldRow && held(s, RING_MOULD) === 0) await s.bot.withdrawItem(mouldRow, 1);
    const barRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === GOLD_BAR);
    if (barRow && held(s, GOLD_BAR) === 0) await s.bot.withdrawItem(barRow, 1);
    await leaveBank(s);

    if (held(s, RING_MOULD) === 0) {
        await walk(s, DOMMIK_SHOP, 'Dommik crafting shop');
        await buyFromShopNpc(s, /^dommik$/i, RING_MOULD, 1, 'ring mould');
    }
    await bankShut(s);
    if (held(s, GOLD_BAR) === 0 && held(s, GOLD_ORE) === 0) {
        await walk(s, AL_KHARID_GOLD, 'Al Kharid gold rock');
        for (let i = 0; i < 12 && held(s, GOLD_ORE) === 0 && s.tick() < deadlineTick; i++) {
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => l.name === 'Rocks' && (l.optionsWithIndex ?? []).some(o => /^mine$/i.test(o.text)))
                .sort((a, b) => Math.max(Math.abs(a.x - AL_KHARID_GOLD.x), Math.abs(a.z - AL_KHARID_GOLD.z)) - Math.max(Math.abs(b.x - AL_KHARID_GOLD.x), Math.abs(b.z - AL_KHARID_GOLD.z)))[0];
            if (rock) await s.bot.interactLoc(rock, 1);
            await waitUntil(s, () => held(s, GOLD_ORE) > 0, { timeoutTicks: 10 });
        }
    }
    if (held(s, GOLD_BAR) === 0 && held(s, GOLD_ORE) > 0) {
        await walk(s, AL_KHARID_FURNACE, 'Al Kharid furnace');
        const ore = inv(s).find(i => i.id === GOLD_ORE)!;
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!furnace) throw Error('Al Kharid furnace not found');
        await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => held(s, GOLD_BAR) > 0, { timeoutTicks: 10 });
    }
    if (held(s, GOLD_RING) === 0 && held(s, GOLD_BAR) > 0) {
        await walk(s, AL_KHARID_FURNACE, 'Al Kharid furnace ring');
        const bar = inv(s).find(i => i.id === GOLD_BAR)!;
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!furnace) throw Error('Al Kharid furnace not found');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
        const menu = goldRingMenu();
        await s.sdk.sendClickComponentWithOption(componentId(menu.component), menu.option!, menu.slot!);
        await waitUntil(s, () => held(s, GOLD_RING) > 0, { timeoutTicks: 8 });
    }
    if (held(s, GOLD_RING) < 1) throw Error('failed to obtain gold ring');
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

async function ensureLitCandle(s: Session): Promise<number> {
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank candle check');
    if (held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) > 0 || (banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0)) {
        const laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        return laws;
    }
    await depositPack(s, i => i.id === COINS || i.id === TINDERBOX);
    if (held(s, COINS) < 20) {
        const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
        if (!coinRow || coinRow.count < 20 - held(s, COINS)) throw Error('missing coins for ikov candle');
        if (!(await s.bot.withdrawItem(coinRow, 20 - held(s, COINS))).success) throw Error('coins withdraw refused');
        await waitUntil(s, () => held(s, COINS) >= 20, { timeoutTicks: 4 });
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

const MSB_SPEC_ENERGY = 350;
const MSB_SPEC_MIN_TARGET_HP = 12;

/** True when Magic shortbow Snapshot spec (35% energy in Rev 289, 2 arrows with +10 Ranged & +43% accuracy) should fire. */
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
    if (o.energy < MSB_SPEC_ENERGY || o.enabled !== 0) return false;
    if (o.now - o.lastSpecAt < 3) return false;
    return o.targetHp === undefined || o.targetHp === null || o.targetHp >= MSB_SPEC_MIN_TARGET_HP;
}

/** Only pause for death-animation drop spawn on the final drop or when the pack is about to fill for banking. */
export function shouldWaitForKillDrop(o: {
    expectsDropOnKill: boolean;
    nearFinalDrop: boolean;
    invLength: number;
}): boolean {
    return o.nearFinalDrop || (o.expectsDropOnKill && o.invLength >= 27);
}

/** Keep the 3-prayer melee flick hold across back-to-back kills only when the next target is adjacent and flick headroom >= 2 ticks. */
export function shouldKeepIkovFlickHold(distance: number, sinceFlick: number): boolean {
    return distance <= 1 && sinceFlick < 3;
}

type IkovCombatJob = {
    bankTile: { x: number; z: number; level: number };
    spotTile: { x: number; z: number; level: number };
    label: string;
    bankLabel: string;
    isTargetNpc: (n: any) => boolean;
    inBounds?: (n: any) => boolean;
    preferNpc?: (a: any, b: any) => number;
    wantLootId: (id: number) => boolean;
    expectsDropOnKill?: boolean;
    nearFinalDrop: () => boolean;
    goalMet: () => boolean;
    useEdgevilleTravel?: boolean;
    /** Maximum NPC distance to consider for target selection (default 15). */
    scanRadius?: number;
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

async function runIkovGatherCombat(s: Session, job: IkovCombatJob, deadlineTick: number): Promise<number> {
    await openBankAt(s, job.bankTile, `${job.bankLabel} init`);
    let kills = 0;
    const startTick = s.tick();
    while (!job.goalMet() && s.tick() < deadlineTick) {
        await depositPack(s, () => false);
        if (job.goalMet()) {
            if (!job.leaveBankOpen) await s.bot.closeBank();
            break;
        }
        // A bow once every melee board is complete and Ranged is open (open-board-kit.ts); the fast melee weapon otherwise.
        const stock = [...(s.sdk.getState()?.bank?.items ?? []), ...inv(s), ...s.sdk.getEquipment()].map(i => ({ id: i.id, count: i.count }));
        const loadoutStyle = openBoardLoadoutStyle(stock, readSkillLevels(n => s.sdk.getSkill(n)), questFlags(s.client), n => s.sdk.getSkill(n)?.experience);
        const weaponPin = loadoutStyle === 'ranged' ? undefined : ownedFastMeleeWeapon(s);
        const kit = await reconcileCombatLoadout(s, {
            ...openBoardLoadoutOptions(loadoutStyle, 'strength'),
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
        // PRAYER_GUARD keeps damage near zero here; 1 food item leaves 27 slots for drops.
        let foodPicked = 0;
        for (const fid of HOBGOBLIN_FOOD_IDS) {
            if (foodPicked >= 1) break;
            const row = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === fid && i.count > 0);
            if (!row) continue;
            const take = Math.min(1 - foodPicked, row.count);
            if ((await s.bot.withdrawItem(row, take)).success) foodPicked += take;
        }
        if (job.returnTeleport && magicLevel(s) >= job.returnTeleport.minMagic) {
            await withdrawExactRunes(s, job.returnTeleport.runes, job.returnTeleport.minReserveLaws);
        }
        await s.bot.closeBank();
        if (kit.weaponChanged || loadoutStyle === 'ranged') await applyOpenBoardKitStyle(s, job.label);

        const p0 = s.sdk.getState()?.player;
        const born = p0 ? { lifeId: p0.lifeId, respawnCount: p0.respawnCount } : undefined;
        const died = () => (born ? sessionDied(born, s.sdk.getState()?.player) : s.sdk.getState()?.player?.isDead === true);
        const freeFoodSlot = async (): Promise<boolean> => {
            const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
            if (!food) return false;
            await s.direct({ type: 'dropItem', slot: food.slot, reason: 'SDK' });
            await waitTicks(s, 1);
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
                if (job.label === 'ikov-hobgoblins' && p?.level === 0 && p.worldX >= 2890 && p.worldX <= 2975 && p.worldZ >= 3260 && p.worldZ <= 3390) {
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

        await enterAndExit(true);
        const guard = ownKillLootGuardOf(s);
        const failedLootUntil = new Map<string, number>();
        const failedNpcUntil = new Map<number, number>();
        let tripKills = 0;
        let lastSpecAt = -99;
        const prayLevel = s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        const meleeOffence = loadoutStyle !== 'ranged' ? demonOffencePrayers(prayLevel) : [];
        let flickHold: { release(): void } | undefined;
        let pfmWasOn = false;
        let lastFlick = s.tick() - 3;
        let lastHitTick: number | undefined;
        let lastCombatXp = totalCombatXp(s);
        const releaseMeleeFlick = () => {
            if (!flickHold) return;
            const active = s.sdk.getState()?.prayers?.activePrayers;
            for (const idx of meleeOffence) {
                if (active?.[idx]) void s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
            }
            if (!pfmWasOn && active?.[MELEE_PROTECT_PRAYER]) {
                void s.direct({ type: 'togglePrayer', prayerIndex: MELEE_PROTECT_PRAYER, reason: 'SDK' });
            }
            flickHold.release();
            flickHold = undefined;
            pfmWasOn = false;
        };
        const tickMeleeFlick = (targetNpc: { index: number; hp?: number | null; optionsWithIndex?: Array<{ text: string; opIndex: number }> } | undefined): boolean => {
            if (loadoutStyle === 'ranged' || meleeOffence.length === 0) return false;
            const stNow = s.sdk.getState();
            if (stNow?.dialog?.isOpen || stNow?.modalOpen) return false;
            const pts = stNow?.prayers?.prayerPoints ?? 0;
            if (!flickHold && !canUseMeleeProtectFlick(prayLevel, meleeOffence, pts)) return false;
            if (!flickHold) {
                pfmWasOn = !!stNow?.prayers?.activePrayers?.[MELEE_PROTECT_PRAYER];
                flickHold = holdSessionPrayer(s.sdk);
                lastFlick = s.tick() - 3;
            }
            const curXp = totalCombatXp(s);
            if (curXp !== lastCombatXp) {
                lastCombatXp = curXp;
                lastHitTick = s.tick();
            }
            const active = stNow?.prayers?.activePrayers;
            const activeOffence = meleeOffence.filter(p => !!active?.[p]);
            const nowTick = s.tick();
            const ops = meleeProtectPrayerOps({
                protectOn: !!active?.[MELEE_PROTECT_PRAYER],
                activeOffence,
                offence: meleeOffence,
                points: pts,
                needFlick: meleeFlickDue(nowTick - lastFlick, lastHitTick, nowTick, 4),
            });
            if (ops.toggles.length === 0) return false;
            for (const idx of ops.toggles) {
                void s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
            }
            if (ops.flicked) lastFlick = nowTick;
            if (targetNpc && targetNpc.hp !== 0) {
                const atkOp = findAttackOp(targetNpc as any) ?? 2;
                void s.direct({ type: 'interactNpc', npcIndex: targetNpc.index, optionIndex: atkOp, reason: 'SDK' });
            }
            return true;
        };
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

        try {
        while (!job.goalMet() && !died() && s.tick() < deadlineTick) {
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
            if (hp <= defaultEatAt(maxHp)) {
                releaseMeleeFlick();
                const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
                if (!food) break;
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 2);
                continue;
            }
            const st = s.sdk.getState();
            const now = s.tick();
            if (st?.groundItems?.length) {
                const lootCand = st.groundItems
                    .filter(g => {
                        if (!job.wantLootId(g.id)) return false;
                        if (g.reachable === false || g.distance > 16) return false;
                        const key = `${g.x},${g.z},${g.id}`;
                        if ((failedLootUntil.get(key) ?? 0) > now) return false;
                        if (guard && !guard.canLoot(st, g, now)) return false;
                        return true;
                    })
                    .sort((a, b) => a.distance - b.distance)[0];
                if (lootCand) {
                    releaseMeleeFlick();
                    const stacksIntoLaw = lootCand.id === LAW_RUNE && held(s, LAW_RUNE) > 0;
                    if (inv(s).length >= 28 && !stacksIntoLaw) {
                        if (!(await freeFoodSlot())) break;
                    }
                    const r = await pickupFastOrBot(s as any, lootCand, {
                        timeoutTicks: Math.min(10, Math.max(4, lootCand.distance + 3)),
                        stop: () => s.tick() >= deadlineTick || died() || job.goalMet(),
                    });
                    if (!r.success) failedLootUntil.set(`${lootCand.x},${lootCand.z},${lootCand.id}`, s.tick() + (r.blockedOwn ? 300 : 60));
                    continue;
                }
            }
            if (inv(s).length >= 28 && !(await freeFoodSlot())) break;
            // An empty quiver ends the trip; the bank refills it or goes back to melee.
            if (loadoutStyle === 'ranged' && rangedAmmoLeft(s.sdk.getEquipment()) < 1) break;

            const p = st?.player;
            if (p && Math.max(Math.abs(p.worldX - job.spotTile.x), Math.abs(p.worldZ - job.spotTile.z)) > 20) {
                releaseMeleeFlick();
                await walk(s, job.spotTile, `${job.label} recenter`);
                continue;
            }

            const selfSlot = resolveSelfSlot(st, s.client);
            const scanRadius = job.scanRadius ?? 15;
            const monster = (st?.nearbyNpcs ?? [])
                .filter(
                    n =>
                        job.isTargetNpc(n)
                        && (!job.inBounds || job.inBounds(n))
                        && (failedNpcUntil.get(n.index) ?? 0) <= now
                        && n.reachable !== false
                        && n.hp !== 0
                        && !isNpcTargetingOtherPlayer(st, n, selfSlot)
                        && n.distance <= scanRadius
                        && Math.max(Math.abs(n.x - job.spotTile.x), Math.abs(n.z - job.spotTile.z)) <= 22,
                )
                .sort(
                    (a, b) =>
                        Number(isNpcTargetingMe(st, b, selfSlot)) - Number(isNpcTargetingMe(st, a, selfSlot))
                        || (job.preferNpc ? job.preferNpc(a, b) : 0)
                        || a.distance - b.distance,
                )[0];
            if (!monster) {
                releaseMeleeFlick();
                const back = job.idleRecenterRadius === undefined ? undefined : idleRecenterTile(p, job.spotTile, job.idleRecenterRadius);
                if (back) await s.direct({ type: 'walkTo', x: back.x, z: back.z, running: true, reason: 'SDK' });
                await waitTicks(s, 1);
                continue;
            }

            if (flickHold && !shouldKeepIkovFlickHold(monster.distance, s.tick() - lastFlick)) {
                releaseMeleeFlick();
            }
            tryMsbSnapshotSpec(monster.hp);
            const atk = await attackNpcNonBlocking(s as any, monster, {
                xp: () => totalCombatXp(s),
                stop: () => s.tick() >= deadlineTick || died() || job.goalMet(),
            });
            if (!atk.success) {
                failedNpcUntil.set(monster.index, s.tick() + 30);
                await waitTicks(s, 1);
                continue;
            }
            const began = s.tick();
            let engaged = atk.engaged;
            let idleTicks = 0;
            let lastNpcX = monster.x;
            let lastNpcZ = monster.z;
            const waitKillDrop = async () => {
                if (!shouldWaitForKillDrop({ expectsDropOnKill: !!job.expectsDropOnKill, nearFinalDrop: job.nearFinalDrop(), invLength: inv(s).length })) return;
                releaseMeleeFlick();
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
                    if (npc.hp !== 0) tryMsbSnapshotSpec(npc.hp);
                }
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
                    releaseMeleeFlick();
                    const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
                    if (!food) break;
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                } else {
                    tickMeleeFlick(npc);
                }
                await waitTicks(s, 1);
            }
        }
        } finally {
            releaseMeleeFlick();
        }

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
    console.log(`NOTE ${job.label} kills=${kills} ticks=${s.tick() - startTick}`);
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

async function gatherIkovHobgoblins(s: Session, deadlineTick: number): Promise<{ limps: number; laws: number; bowReady: boolean }> {
    let bankedLimps = 0;
    let bankedLaws = 0;
    const totalLimps = () => bankedLimps + held(s, LIMPWURT);
    const totalLaws = () => bankedLaws + held(s, LAW_RUNE);
    await runIkovGatherCombat(
        s,
        {
            bankTile: FALADOR_WEST_BANK,
            spotTile: CRAFTING_PENINSULA_HOBGOBLINS,
            label: 'ikov-hobgoblins',
            bankLabel: 'Falador west bank',
            isTargetNpc: n => n.id === HOBGOBLIN_UNARMED || n.id === HOBGOBLIN_ARMED,
            inBounds: peninsulaHobgoblinInBounds,
            scanRadius: 20,
            idleRecenterRadius: 5,
            preferNpc: (a, b) => Number(a.id !== HOBGOBLIN_UNARMED) - Number(b.id !== HOBGOBLIN_UNARMED),
            wantLootId: id => (id === LIMPWURT && totalLimps() < 20) || (id === LAW_RUNE && totalLaws() < 2),
            nearFinalDrop: () => totalLimps() >= 19,
            goalMet: () => {
                if (s.sdk.getState()?.bank?.isOpen) {
                    bankedLimps = banked(s, LIMPWURT);
                    bankedLaws = banked(s, LAW_RUNE);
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
    const bowReady = IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id));
    await s.bot.closeBank();
    console.log(`NOTE ikov-hobgoblins-done limps=${limps} laws=${laws}`);
    return { limps, laws, bowReady };
}

/** Reserves 1 Bow string in bank when Magic shortbow (861) is not yet owned (for downstream ranged-dragons). */
export function ikovBowStringReserve(magicShortbowOwned: number): number {
    return magicShortbowOwned === 0 ? 1 : 0;
}

/**
 * The bank of a resumed Ikov step: the bank the player stands at, or Falador West for a player on the hobgoblin
 * peninsula (a session that ended during the kills). Undefined for a fresh arrival, which goes to Seers.
 */
export function ikovResumeBank(p: { worldX: number; worldZ: number; level: number } | null | undefined): { x: number; z: number; level: number } | undefined {
    if (!p || p.level !== 0) return undefined;
    const at = [FALADOR_WEST_BANK, EDGEVILLE_BANK, VARROCK_WEST_BANK].find(
        b => Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ)) <= 6);
    if (at) return at;
    return peninsulaHobgoblinInBounds({ x: p.worldX, z: p.worldZ }) ? FALADOR_WEST_BANK : undefined;
}

async function prepIkov(s: Session, deadlineTick: number) {
    // 0. Arrive from Miscellania via Rellekka straight to Seers Bank first: fletch banked Willows -> 65 & Yew shortbow,
    // then Varrock Teleport (saving ~350t vs walking Miscellania -> Varrock -> Seers -> Varrock).
    const resumed = ikovResumeBank(s.sdk.getState()?.player);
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
    const bigBonesTarget = questKnown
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
    const needSword = ownedFastMeleeWeapon(s) === undefined && held(s, COINS) + banked(s, COINS) >= 2150;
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
    let limps: number;
    ({ limps, laws } = await gatherIkovHobgoblins(s, deadlineTick));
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

    if (!hasCandle) laws = await ensureLitCandle(s);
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
    const cap = capArg ? Number(capArg.split('=')[1]) : mode === 'ikov' ? 30000 : 12000;
    if (!account || (mode !== 'sharks' && mode !== 'misc' && mode !== 'ikov')) {
        throw Error('Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov> [CAP=<ticks>]');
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
        else await prepIkov(s, deadlineTick);
        await finish([s], true, `frem-ikov-misc-prep ${mode} ok`);
    } catch (e) {
        if (s) await settle([s], false, String(e));
        else console.error(String(e));
        process.exitCode = 1;
    }
}

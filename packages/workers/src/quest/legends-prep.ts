// Solo strict item acquisition, Shilo Village banking swaps, and Shilo gem-rock mining for Legends' Quest.
import { fireMeleeWeapon, slashesWeb } from './sweep-plan';
import { mealCount, mealForRoom, mealHeal, mealsToTake } from '../../../core/src/meals';
import { ARDY_DRUID_STAND } from '../gather/thieving';
import { stealAtBakerTuck } from '../gather/baker-tuck';
import { MINING_PICKAXES_DESC, bestMiningPickaxe } from '../gather/tools';
import {
    KNIFE,
    NORMAL_LOGS,
    USER_EVENT_CAP,
    dropSlotsBurst,
    findKnifeResetLog,
    knifeCut,
    pickKnifeResetLog,
} from '../gather/knife-reset';
import { glassMenu } from '../bank-artisan/glass-menu';
import { idleCutDue, rockCycle, SWING_TICKS } from '../gather/rock-cycle';
import { disembark, sail } from '../../../core/src/boat';
import { componentId } from '../../../core/src/logout';
import { castUntilLanded } from '../../../core/src/teleport-cast';
import { accountServer } from '../../../core/src/quest-complete';
import { questFlags } from '../../../core/src/quest-status';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { isShopItemDrained, shelfClock } from '../../../core/src/shop-memory';
import { readShopSeenFor, type ShopSeen } from '../../../core/src/shop-seen';
import { LIVE_TICK_MS } from '../../../core/src/websocket-proxy';
import { inShiloVillage } from '../../../core/src/trip';
import { withWalkHold } from '../../../core/src/walk-leg';
import { combatToken, HUNTER_REACH, hunterComes, hunterTooNear, RESOURCE_SITES, siteToken, tileGap, type Mover, type ResourceSite } from '../../../core/src/site-census';
import { SPOT_SITES } from '../../../core/src/spot-hold';
import { POTION_INPUT_DELAY, foodTotalHeal, recordOpHeldInputDelay } from '../../../core/src/sustain';
import { eatBeforeWalk, sessionWalker, walkPath } from '../../../core/src/walk';

import { CONTESTED_WORD, OFFLINE_WAIT_MAX_TICKS, RESPAWN_MARGIN_TICKS, restockWait, shelfText, waitOfflineText, waitRestockText } from '../../../core/src/wait-offline';
import { ARDY_PICK_LOCK_TICKS, classifyDruidRefusal, druidRefusalStep, messageCursor, pickLockOutcome, type PickLockOutcome } from '../bank-artisan/druid-loop-steps';
import { liveDruidSiteCensus } from '../bank-artisan/druid-site-census';
import { DRUID_SITE_BOUNDS } from '../bank-artisan/druid-site-contest';
import { spareHerbLoot } from '../bank-artisan/herblore-recipes';
import { smithRecipe } from '../bank-artisan/recipes';
import {
    LUNDAIL_SHELF,
    NATURE_RUNE,
    SELF_FUND_FIRE_STAVES,
    lundailMaxAffordableNatures,
    lundailShelfCost,
} from '../market/lundail-shelf';
import { mostShopPrice } from '../market/shop-price';
import { withdrawManyFast } from '../../../core/src/bank-fast';
import { leaveSkeletons } from '../agility/course-exit';
import { bySkeletons, COURSES, logClickMayGo, onCourse } from '../agility/courses';
import { combatTargetFinished, createTaverleyTravel, createYanilleTravel, inYanilleDungeon } from '../combat/melee-gather';
import { isNpcTargetingMe, isNpcTargetingOtherPlayer, resolveSelfSlot } from '../combat/tick-combat';
import {
    campLeaveReason,
    campKitTeleportRunes,
    chooseLegendsAltarTeleport,
    hasObliShiloNeed,
    legendsDruidSiteOrder,
    legendsMagicGuildLawTarget,
    orderLegendsDruidSites,
    shouldLeaveContestedDruidSite,
    type CampLeave,
    type LegendsAltarTeleport,
    type LegendsDruidSite,
    type ObliShiloNeed,
    LEGENDS_FINAL_HEAL,
    LEGENDS_KIT_HEAL,
    LEGENDS_GEM_PAIRS,
    LEGENDS_ITEMS,
    LEGENDS_PRAYER_POTS,
    LEGENDS_RUNE_WALL,
    LEGENDS_WALL_HOLD,
    legendsWallRunesShort,
    legendsRubySoldOut,
    legendsSummonPrayer,
    needsLegendsCavesAltarRecharge,
    obliShiloBuySpecs,
    planObliShiloNeed,
    shouldWatchtowerToYanille,
    type LegendsSummon,
    guildLawTarget,
    LEGENDS_ORB_RUNES,
    legendsOrbKeep,
    legendsRunesShort,
    legendsOrbSpell,
    legendsArdougneGemShopPlan,
    LEGENDS_ARDY_GEM_SHOP_ITEMS,
    missingLegendsSupplies,
    shiloGemExtraDropSlots,
    shiloSwapLoadout,
    YANILLE_MAGIC_GUILD,
    planLegendsCoinBudget,
    legendsGuildDone,
    legendsTrialGoodsLost,
    LEGENDS_BARNABY,
    LEGENDS_FARE_COINS,
} from './legends-helpers';
import {
    bankCounts,
    buyFromNpcShop,
    lookAtNpcShop,
    buyVialsOfWaterWithFallback,
    emptyVialsToFill,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    equipFirstOwned, prepMeleeTier,
    makeFromMenu,
    openBankChecked,
    pickupGroundItem,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from './prep-utils';
import { PACK_SLOTS } from '../logistics/loadout-space';

const SHILO_BANK = { x: 2852, z: 2955 };
const OBLI_SHILO_STORE = { x: 2824, z: 2959 };
const ARDOUGNE_SOUTH_BANK = { x: 2655, z: 3283 };
const ARDOUGNE_CHURCH_ALTAR = { x: 2617, z: 3308 };
const ARDOUGNE_GEM_MERCHANT = { x: 2668, z: 3303 };
const ARDOUGNE_RESET_TREE = { x: 2663, z: 3287 };

const deferredObliBySession = new WeakMap<object, ObliShiloNeed>();

function isQuestComplete(q: QuestPrepHandle, name: string): boolean {
    const client = (q.s as { client?: Parameters<typeof questFlags>[0] })?.client;
    if (!client) return false;
    return questFlags(client)?.some((f) => f.name === name && f.state === 'complete') === true;
}
const FALADOR_WEST_BANK = { x: 2946, z: 3368 };
const BETTY_RUNE_SHOP = { x: 3013, z: 3258 };
const FALADOR_GENERAL_STORE = { x: 2956, z: 3387 };
const CATHERBY_BANK = { x: 2809, z: 3441 };
const CATHERBY_ARHEIN = { x: 2804, z: 3430 };

/**
 * The shops that buy the Legends coin sellables, each beside a bank. Both buy any item at the same price:
 * generalshop4 (Falador) and arheinstore (Catherby, allstock=yes) both pay shop_buy_multiplier 400, shop_delta 30.
 */
export const LEGENDS_COIN_SELLERS = [
    { label: 'falador general store', bank: FALADOR_WEST_BANK, store: FALADOR_GENERAL_STORE, npc: /^shop\s*(?:keeper|assistant)$/i },
    { label: 'catherby arhein store', bank: CATHERBY_BANK, store: CATHERBY_ARHEIN, npc: /^arhein$/i },
] as const;

/** The coin seller whose bank is nearest to a tile. */
export function nearestLegendsCoinSeller(from: { x: number; z: number }): (typeof LEGENDS_COIN_SELLERS)[number] {
    const d = (b: { x: number; z: number }) => Math.max(Math.abs(from.x - b.x), Math.abs(from.z - b.z));
    return [...LEGENDS_COIN_SELLERS].sort((a, b) => d(a.bank) - d(b.bank))[0]!;
}

/** The snape grass that a potion batch still needs picked: banked snape grass counts first. */
export function snapeGrassToPick(bank: Readonly<Record<number, number>>, wantPots: number): number {
    return Math.max(0, wantPots - (bank[231] ?? 0));
}
const LEGENDS_COIN_SELLABLES = [
    { id: 847, reserve: 1 }, // Willow longbow
    { id: 58, reserve: 0 },  // Willow longbow (u)
] as const;
const SHILO_WOOD = { id: 2262, x: 2867, z: 2952 };
const SHILO_METAL = { id: 2259, x: 2875, z: 2952 };
const SHILO_CART = { id: 2216, x: 2877, z: 2951 };
const SMITHING_INTERFACE = 994;

const HELMS = [3751, 1163, 1151, 1147, 1153] as const;
const AMULETS = [1712, 1704, 1731, 1725, 1478, 1727] as const;
const BODIES = [1127, 1113, 1125, 1115] as const;
const LEGS = [1079, 1093, 1073, 1067] as const;
const SHIELDS = [1201, 1540, 1185] as const;
const GLOVES = [1495, 778, 775, 776, 777] as const;
const BOOTS = [4131, 3105, 4129] as const;
// The shared pickaxe order (gather/tools MINING_PICKAXES_DESC): adamant above mithril.
const PICK_TIERS: readonly number[] = MINING_PICKAXES_DESC;

const x = (q: QuestPrepHandle) => q.pos()?.worldX ?? 0;
const z = (q: QuestPrepHandle) => q.pos()?.worldZ ?? 0;

function bestPick(counts: Readonly<Record<number, number>>, q: QuestPrepHandle): number {
    // The best pickaxe owned that the Mining level can use, by the shared chooser; else the shared order.
    const mining = q.s.sdk.getSkill?.('Mining')?.baseLevel ?? 1;
    const stock = [...Object.entries(counts).map(([id, count]) => ({ id: Number(id), count })), ...q.inv().map((i) => ({ id: i.id, count: i.count ?? 1 }))];
    const usable = bestMiningPickaxe(stock, { mining }).current?.item.id;
    if (usable !== undefined) return usable;
    for (const id of PICK_TIERS) {
        if ((counts[id] ?? 0) > 0 || q.has(id)) return id;
    }
    return 1265;
}

async function shutDialog(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 4 && q.dialogOpen(); i++) {
        await q.s.direct({ type: 'closeModal', reason: 'SDK close dialog' });
        await q.waitTicks(1);
    }
}

async function opUntilLoc(
    q: QuestPrepHandle,
    label: string,
    loc: { id: number; x: number; z: number },
    op: number,
    done: () => boolean,
    maxTries = 8,
    pats: readonly RegExp[] = [],
): Promise<void> {
    for (let i = 0; i < maxTries && !done(); i++) {
        await q.guard(label);
        const live = q.findLoc((l: any) => l.id === loc.id && l.x === loc.x && l.z === loc.z) ?? loc;
        await q.opLoc(live, op);
        await q.waitUntil(() => done() || q.dialogOpen(), 8);
        for (let dTick = 0; dTick < 8 && q.dialogOpen() && !done(); dTick++) {
            const dlg = q.st()?.dialog;
            if (!dlg?.isOpen) break;
            if (!dlg.isWaiting) {
                const opts = (dlg.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text ?? ''));
                if (opts.length) {
                    const match = pats.map((re) => opts.find((o: any) => re.test(o.text ?? ''))).find(Boolean);
                    if (match) await q.s.sdk.sendClickDialog(match.index);
                    else await shutDialog(q);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
            await q.waitTicks(1);
        }
        if (q.dialogOpen()) await shutDialog(q);
    }
    if (!done()) await q.fail(`${label}: failed at ${loc.x},${loc.z}`);
}

// The Yanille agility dungeon monkey bars (loc 2321, maps/m40_148.jm2) have a north end at z 9494 and a south end at
// z 9489; the server swings the bot away from the end it operates (shortcuts.rs2:157-162). Each side can reach only
// its own end: the north end from the south side answers "I can't reach that!".
export const YANILLE_BARS_NORTH_Z = 9494;
export const YANILLE_BARS_SOUTH_Z = 9489;
// The balancing ledge (loc 2303, maps/m40_148.jm2 local 20,41 and 20,47) has a south end at 2580,9513 and a north end
// at 2580,9519. From the south the bot stands on 2580,9512 and operates the south end; any other tile does nothing
// (areas/area_yanille/scripts/agility_dungeon.rs2:30-48). From the north it operates the north end.
export const YANILLE_LEDGE_SOUTH_STAND = { x: 2580, z: 9512 };
export function pickYanilleLedge<L extends { id: number; x: number; z: number; name?: string }>(locs: readonly L[], fromSouth: boolean): L | undefined {
    const endZ = fromSouth ? 9513 : 9519;
    return locs.find(l => l.x === 2580 && l.z === endZ && (l.id === 2303 || /balancing ledge/i.test(l.name ?? '')));
}

export function pickYanilleBars<L extends { id: number; z: number; name?: string }>(locs: readonly L[], fromSouth: boolean): L | undefined {
    const endZ = fromSouth ? YANILLE_BARS_SOUTH_Z : YANILLE_BARS_NORTH_Z;
    return locs.find(l => l.z === endZ && (l.id === 2321 || /monkeybars/i.test(l.name ?? '')));
}

type LevelPos = { worldX: number; worldZ: number; level: number } | null | undefined;

// The Yanille town dungeon, under the stairs at 2603,3078 (maps/m40_148.jm2, with door loc_2559 shut): the stairs land
// in a cell at x 2599-2604, z 9476-9481. The druid room behind the door covers x 2597-2621, z 9481-9489 and a corridor
// at x 2620-2621 up to z 9496; it holds the south end of the monkey bars. Both areas are in the agility dungeon box, but
// they leave by the door and the town stairs (createYanilleTravel). The walker has no route from the cell to the bars
// (live: "no route to 2599,9489,0" from 2600,9481).
export function inYanilleStairsCell(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 2599 && p.worldX <= 2604 && p.worldZ >= 9476 && p.worldZ <= 9481;
}

export function inYanilleDruidRoom(p: LevelPos): boolean {
    if (!p || p.level !== 0 || inYanilleStairsCell(p)) return false;
    const { worldX: px, worldZ: pz } = p;
    return (px >= 2597 && px <= 2621 && pz >= 9481 && pz <= 9489) || (px >= 2620 && px <= 2621 && pz >= 9490 && pz <= 9496);
}

export function inYanilleTownDungeon(p: LevelPos): boolean {
    return inYanilleStairsCell(p) || inYanilleDruidRoom(p);
}

// From the cell the travel climbs loc 1734 at 2603,9478; from the room it opens the door first.
export async function exitYanilleTownDungeon(q: QuestPrepHandle): Promise<void> {
    const ok = await createYanilleTravel().walk(q.s as any, 'yanille_druid', YANILLE_BANK, await legendsDruidWalk.sceneGround(q), () => false, 3);
    if (!ok || z(q) > 9000) await q.fail(`failed leaving the Yanille town dungeon at ${x(q)},${z(q)}`);
}

// The Yanille agility dungeon (x 2560-2630, z 9470-9600, less the town dungeon) has no walker route out of its south
// part: the monkey bars and the balancing ledge are not in the route tables. A run that stopped there walks out over
// them by hand.
export function inYanilleAgilityDungeon(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 2560 && p.worldX <= 2630 && p.worldZ >= 9470 && p.worldZ <= 9600 && !inYanilleTownDungeon(p);
}

// The dungeon stairs come up north of the web at 2569,3118 (loc 733); the walker cannot pass a web, so the way out
// slashes it again (live: "walk rejected" at 2573,3120 after the stairs).
export function behindYanilleWeb(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    return !!p && p.level === 0 && p.worldX >= 2564 && p.worldX <= 2580 && p.worldZ >= 3119 && p.worldZ <= 3126;
}

/**
 * One cut at a web: sends it, then waits until the web clears or a new fail message comes. web.rs2:26-33 cuts 1 time in
 * 2; a fail has no delay, so the next cut can go at once. A wait for the web alone costs its whole cap at each fail. Bench: extra:regicide-prep-lundail.
 */
export async function cutWebOnce(q: Pick<QuestPrepHandle, 'st' | 'waitUntil'>, send: () => Promise<unknown>, cleared: () => boolean, cap = 6): Promise<void> {
    const stamp = (): { count: number; lastId: number } => {
        const msgs = ((q.st()?.gameMessages ?? []) as Array<{ text?: string; observationId?: number; tick?: number }>)
            .filter((m) => /fail to cut through/i.test(m.text ?? ''));
        let lastId = -1;
        for (const m of msgs) {
            const id = m.observationId ?? m.tick ?? -1;
            if (id > lastId) lastId = id;
        }
        return { count: msgs.length, lastId };
    };
    const before = stamp();
    await send();
    await q.waitUntil(() => {
        if (cleared()) return true;
        const now = stamp();
        return now.count > before.count || now.lastId > before.lastId;
    }, cap);
}

const YANILLE_WEB_X = 2569;
const YANILLE_WEB_Z = 3118;
const YANILLE_WEB_ID = 733;

/**
 * Slash the x=2569 Yanille Dungeon web (m40_48.jm2:5392, directly in front of stairs 2569,3122) until cleared,
 * skipping the unused adjacent web at 2570,3118. web.rs2:26-33 prints "You fail to cut through it." with 0 delay on
 * failure or runs p_delay(1) before loc_change(bigweb_slashed, 100) on success; waiting until the web clears or a new
 * fail message avoids resending OpLoc against the already-slashed loc id while keeping 1-tick retry on failure.
 */
export async function slashYanilleWeb(q: QuestPrepHandle, targetZ: number, knifeId?: number): Promise<void> {
    const goingNorth = targetZ > YANILLE_WEB_Z;
    const past = () => (goingNorth ? z(q) >= YANILLE_WEB_Z + 1 : z(q) < YANILLE_WEB_Z + 1);
    const findWeb = () => q.findLoc((l: any) => l.id === YANILLE_WEB_ID && l.x === YANILLE_WEB_X && l.z === YANILLE_WEB_Z);
    for (let w = 0; w < 16 && !past(); w++) {
        const web = findWeb();
        if (web) {
            await cutWebOnce(q, async () => (knifeId !== undefined && q.has(knifeId) ? q.useOnLoc(knifeId, web) : q.opLoc(web, 1)), () => !findWeb(), 5);
            continue;
        }
        await q.s.direct({ type: 'walkTo', x: YANILLE_WEB_X, z: targetZ, running: true, reason: 'SDK' });
        await q.waitUntil(past, 6);
    }
    if (!past()) await q.fail(goingNorth ? 'failed slashing Yanille Dungeon web' : 'failed slashing Yanille Dungeon web on the way out');
}

async function slashYanilleWebSouth(q: QuestPrepHandle): Promise<void> {
    await slashYanilleWeb(q, 3116, 946);
}

export async function exitYanilleAgilityDungeon(q: QuestPrepHandle): Promise<void> {
    if (inYanilleTownDungeon(q.pos())) return exitYanilleTownDungeon(q);
    if (behindYanilleWeb(q.pos())) return slashYanilleWebSouth(q);
    if (z(q) > 9550) {
        await q.walk('to yanille dungeon stairs up', [{ x: 2620, z: 9564, tol: 1 }]);
        for (let i = 0; i < 6 && z(q) > 9550; i++) {
            const st = q.findLoc((l: any) => l.id === 1729 || (/stair/i.test(l.name ?? '') && l.x === 2620 && l.z === 9562));
            if (st) await q.opLoc(st, 1);
            await q.waitUntil(() => z(q) <= 9550, 8);
        }
    }
    await q.walk('to monkeybars back', [{ x: 2599, z: 9489, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) <= 9493; i++) {
        await q.guard('monkeybars back');
        const bars = q.findLoc((l: any) => pickYanilleBars([l], true) !== undefined);
        if (bars) await q.opLoc(bars, 1);
        await q.waitUntil(() => z(q) >= 9494, 10);
    }
    await q.walk('to balancing ledge back', [{ ...YANILLE_LEDGE_SOUTH_STAND, tol: 0 }]);
    for (let i = 0; i < 8 && z(q) < 9520; i++) {
        await q.guard('balancing ledge back');
        const ledge = q.findLoc((l: any) => pickYanilleLedge([l], true) !== undefined);
        if (ledge) await q.opLoc(ledge, 1);
        await q.waitUntil(() => z(q) >= 9520, 10);
    }
    await q.walk('to yanille exit stairs', [{ x: 2569, z: 9524, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) > 9000; i++) {
        const st = q.findLoc((l: any) => l.id === 1734 || (/stair/i.test(l.name ?? '') && l.z === 9522));
        if (st) await q.opLoc(st, 1);
        await q.waitUntil(() => z(q) < 9000, 8);
    }
    if (behindYanilleWeb(q.pos())) await slashYanilleWebSouth(q);
}

export async function enterShiloVillage(q: QuestPrepHandle): Promise<void> {
    if ((x(q) >= 2815 && x(q) <= 2867 && z(q) >= 2947 && z(q) <= 3000) || inShiloVillage({ x: x(q), z: z(q), level: q.lvl() })) return;
    // A run that stopped on the mainland comes back with the ship.
    if (x(q) < 2740 || z(q) > 3240) await q.travel('to shilo cart in', { x: 2879, z: 2951, tol: 1 });
    if (x(q) < 2867 && z(q) < 2947) {
        await q.walk('to shilo south edge', [{ x: 2866, z: 2941, tol: 4 }]);
    }
    if (x(q) < 2868 || z(q) < 2947 || z(q) > 3000) {
        await q.walk('to shilo cart in', [{ x: 2879, z: 2951, tol: 1 }]);
    }
    if (x(q) >= 2878) {
        await q.walk('to shilo cart in', [{ x: 2879, z: 2951, tol: 1 }]);
        await opUntilLoc(q, 'shilo cart in', SHILO_CART, 2, () => x(q) <= 2876 && !q.dialogOpen(), 8, [/very nimble/i]);
    }
    if (x(q) >= 2875) {
        await q.walk('to shilo metal in', [{ x: 2875, z: 2952, tol: 1 }]);
        await opUntilLoc(q, 'shilo metal in', SHILO_METAL, 1, () => x(q) <= 2874 && !q.dialogOpen());
    }
    if (x(q) >= 2868) {
        await q.walk('to shilo wood in', [{ x: 2868, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo wood in', SHILO_WOOD, 1, () => x(q) <= 2867 && !q.dialogOpen());
    }
}

export async function exitShiloVillage(q: QuestPrepHandle): Promise<void> {
    if (x(q) >= 2880) return;
    if (x(q) < 2868) {
        await q.walk('shilo wood out', [{ x: 2866, z: 2952, tol: 1 }]);
        await opUntilLoc(q, 'shilo wood out', SHILO_WOOD, 1, () => x(q) >= 2868);
    }
    if (x(q) < 2875) {
        await q.walk('shilo metal out', [{ x: 2874, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo metal out', SHILO_METAL, 1, () => x(q) >= 2875);
    }
    if (x(q) < 2880) {
        await q.walk('shilo cart out', [{ x: 2876, z: 2952, tol: 0 }]);
        await opUntilLoc(q, 'shilo cart out', SHILO_CART, 2, () => x(q) >= 2880);
    }
}

async function mineRockUntil(
    q: QuestPrepHandle,
    label: string,
    rockFilter: (l: any) => boolean,
    oreId: number,
    done: () => boolean,
    maxTicks = 400,
): Promise<void> {
    const deadline = q.s.tick() + maxTicks;
    while (!done() && q.s.tick() < deadline) {
        await q.guard(label);
        const before = q.cnt(oreId);
        const rock = q.findLoc((l: any) => l.reachable !== false && rockFilter(l));
        if (!rock) {
            await q.waitTicks(2);
            continue;
        }
        await q.opLoc(rock, 1);
        await q.waitUntil(() => q.cnt(oreId) > before || done() || q.dialogOpen(), 12);
        if (q.dialogOpen()) await shutDialog(q);
    }
}

async function equipBestCombatGear(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    const def = q.s.sdk.getSkill?.('Defence')?.baseLevel ?? 1;
    const boots = BOOTS.filter((id) => (id === 4131 ? def >= 40 : id === 4129 ? def >= 30 : true));
    const pick = (ids: readonly number[]) => ids.find((id) => (bank[id] ?? 0) > 0 || q.has(id));
    // The weapon slashes the Yanille Dungeon web when no knife is held (slash_checker.rs2).
    const melee = prepMeleeTier(q, bank, { slash: true });
    const toWithdraw = [pick(melee), pick(HELMS), pick(AMULETS), pick(BODIES), pick(LEGS), pick(SHIELDS), pick(GLOVES), pick(boots)]
        .filter((id): id is number => id !== undefined && !q.has(id) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === id));
    if (toWithdraw.length) {
        await withdrawIdsChecked(q, toWithdraw.map((id) => ({ id, amount: 1 })));
    }
    await closeBankChecked(q);
    for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, SHIELDS, GLOVES, boots]) {
        await equipFirstOwned(q, tier);
    }
}

async function resolveLegendsDruidCensus(
    q: QuestPrepHandle,
    eligible: readonly LegendsDruidSite[],
): Promise<{ order: LegendsDruidSite[]; others?: Partial<Record<LegendsDruidSite, number>> }> {
    const account = q.s?.name;
    if (!account) return { order: [...eligible] };
    return liveDruidSiteCensus(account, eligible, accountServer(account));
}

async function acquireLockpickAndMagicGuild(
    q: QuestPrepHandle,
    needSoul: number,
    needWater: number,
    needMind: number,
    needEarth: number,
    lawTarget: number,
    needAir: number,
    needLockpick: boolean,
    knifeId?: number,
    opts: { useWatchtower?: boolean; inlineRanarrNeed?: number } = {},
): Promise<{ inlineRanarrContested: boolean }> {
    const requestedRuneIds: number[] = [
        ...(needSoul > 0 ? [LEGENDS_ITEMS.soul] : []),
        ...(q.cnt(LEGENDS_ITEMS.law) < lawTarget ? [LEGENDS_ITEMS.law] : []),
        ...(needWater > 0 || (needLockpick && q.cnt(LEGENDS_ITEMS.water) < 2) ? [LEGENDS_ITEMS.water] : []),
        ...(needMind > 0 ? [LEGENDS_ITEMS.mind] : []),
        ...(needEarth > 0 ? [LEGENDS_ITEMS.earth] : []),
        ...(needAir > 0 || (needLockpick && q.cnt(LEGENDS_ITEMS.air) < 6) ? [LEGENDS_ITEMS.air] : []),
        ...(needLockpick && q.cnt(LEGENDS_ITEMS.fire) < 2 ? [LEGENDS_ITEMS.fire] : []),
    ];
    const needRunes = requestedRuneIds.some(id => !isShopItemDrained(/magic store owner/i, id));
    if (!needRunes && !needLockpick) {
        if (needSoul > 0 && q.cnt(LEGENDS_ITEMS.soul) === 0) {
            await q.fail(`legends-prep Magic Store Owner Soul rune shelf drained (${waitOfflineText(300)})`);
        }
        return { inlineRanarrContested: false };
    }
    if (
        opts.useWatchtower
        && q.cheb(YANILLE_MAGIC_GUILD.x, YANILLE_MAGIC_GUILD.z) > 120
        && q.cnt(LEGENDS_ITEMS.law) >= 2
        && q.cnt(LEGENDS_ITEMS.earth) >= 2
        && (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 58
    ) {
        const ok = await castUntilLanded(q.s, 'magic:watchtower_teleport', () => q.lvl() === 2 && Math.floor(x(q) / 64) === 45 && Math.floor(z(q) / 64) === 73);
        console.log('LEGENDS_WATCHTOWER_TELE', JSON.stringify({ ok, at: { x: x(q), z: z(q), level: q.lvl() } }));
    }
    await q.travel('to yanille magic guild', { ...YANILLE_MAGIC_GUILD, tol: 2 });
    if (needRunes) {
        for (let i = 0; i < 6 && x(q) >= 2597; i++) {
            const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
            if (door) await q.opLoc(door, 1);
            await q.waitUntil(() => x(q) < 2597, 8);
        }
        await q.walk('guild stairs up', [{ x: 2591, z: 3089, tol: 1 }]);
        for (let i = 0; i < 6 && q.lvl() === 0; i++) {
            const st = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
            if (st) await q.opLoc(st, q.opIndex(st, /up/i) || 1);
            await q.waitUntil(() => q.lvl() === 1, 8);
        }
        await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
        await buyFromNpcShop(q, /magic store owner/i, [
            ...(needSoul > 0 ? [{ id: LEGENDS_ITEMS.soul, pattern: /^soul rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.soul) + needSoul }] : []),
            ...(q.cnt(LEGENDS_ITEMS.law) < lawTarget ? [{ id: LEGENDS_ITEMS.law, pattern: /^law rune$/i, wantTotal: lawTarget }] : []),
            ...(needWater > 0 || (needLockpick && q.cnt(LEGENDS_ITEMS.water) < 2) ? [{ id: LEGENDS_ITEMS.water, pattern: /^water rune$/i, wantTotal: Math.max(q.cnt(LEGENDS_ITEMS.water) + needWater, needLockpick ? 2 : 0) }] : []),
            ...(needMind > 0 ? [{ id: LEGENDS_ITEMS.mind, pattern: /^mind rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.mind) + needMind }] : []),
            ...(needEarth > 0 ? [{ id: LEGENDS_ITEMS.earth, pattern: /^earth rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.earth) + needEarth }] : []),
            ...(needAir > 0 || (needLockpick && q.cnt(LEGENDS_ITEMS.air) < 6) ? [{ id: LEGENDS_ITEMS.air, pattern: /^air rune$/i, wantTotal: Math.max(q.cnt(LEGENDS_ITEMS.air) + needAir, needLockpick ? 6 : 0) }] : []),
            ...(needLockpick && q.cnt(LEGENDS_ITEMS.fire) < 2 ? [{ id: LEGENDS_ITEMS.fire, pattern: /^fire rune$/i, wantTotal: 2 }] : []),
        ]);
        await q.walk('guild stairs down', [{ x: 2592, z: 3092, tol: 2 }]);
        for (let i = 0; i < 6 && q.lvl() > 0; i++) {
            const st = q.findLoc((l: any) => /stair/i.test(l.name ?? '') && Math.abs(l.x - 2590) <= 2);
            if (st) await q.opLoc(st, q.opIndex(st, /down/i) || 1);
            await q.waitUntil(() => q.lvl() === 0, 8);
        }
        for (let i = 0; i < 6 && x(q) < 2597; i++) {
            const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601) && l.x === 2597);
            if (door) await q.opLoc(door, 1);
            await q.waitUntil(() => x(q) >= 2597, 8);
        }
    }
    if (needSoul > 0 && q.cnt(LEGENDS_ITEMS.soul) === 0) {
        await q.fail(`legends-prep Magic Store Owner Soul rune shelf drained (${waitOfflineText(300)})`);
    }
    if (!needLockpick) return { inlineRanarrContested: false };
    await q.walk('to yanille web', [{ x: 2569, z: 3117, tol: 0 }]);
    await slashYanilleWeb(q, 3121, knifeId);
    for (let i = 0; i < 6 && z(q) < 9000; i++) {
        const st = q.findLoc((l: any) => l.id === 1733 || (/stair/i.test(l.name ?? '') && l.z === 3122));
        if (st) await q.opLoc(st, 1);
        await q.waitUntil(() => z(q) > 9000, 8);
    }
    if (z(q) < 9000) await q.fail('failed descending Yanille Dungeon stairs');
    await q.walk('to balancing ledge', [{ x: 2580, z: 9520, tol: 0 }]);
    for (let i = 0; i < 8 && z(q) >= 9518; i++) {
        await q.guard('balancing ledge');
        if (z(q) > 9550) {
            await q.walk('pit stairs', [{ x: 2578, z: 9583, tol: 1 }]);
            const pst = q.findLoc((l: any) => l.id === 2316 || (/stair/i.test(l.name ?? '') && l.z === 9584));
            if (pst) await q.opLoc(pst, 1);
            await q.waitUntil(() => z(q) < 9550, 8);
            await q.walk('back ledge', [{ x: 2580, z: 9520, tol: 0 }]);
        }
        const ledge = q.findLoc((l: any) => pickYanilleLedge([l], false) !== undefined);
        if (ledge) await q.opLoc(ledge, 1);
        await q.waitUntil(() => z(q) <= 9514 || z(q) > 9550, 10);
    }
    await q.walk('to monkeybars', [{ x: 2599, z: 9495, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) > 9490; i++) {
        await q.guard('monkeybars');
        const bars = q.findLoc((l: any) => pickYanilleBars([l], false) !== undefined);
        if (bars) await q.opLoc(bars, 1);
        await q.waitUntil(() => z(q) <= 9490, 10);
    }
    await q.walk('to yanille stairs down', [{ x: 2610, z: 9484, tol: 2 }, { x: 2620, z: 9495, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) < 9560; i++) {
        const st2 = q.findLoc((l: any) => l.id === 1728 || (/stair/i.test(l.name ?? '') && l.x === 2620 && l.z === 9497));
        if (st2) await q.opLoc(st2, 1);
        await q.waitUntil(() => z(q) >= 9560, 8);
    }
    const picked = await pickupGroundItem(q, 'lockpick spawn', LEGENDS_ITEMS.lockpick, { x: 2615, z: 9571, tol: 1 }, 1, 180);
    if (!picked) await q.fail('failed to pick up lockpick in Yanille Dungeon');
    let inlineRanarrContested = false;
    if ((opts.inlineRanarrNeed ?? 0) > 0) {
        // Climb yanillestairsup (1729 at 2620,9562 -> 2621,9496, stairs.rs2:100) straight into the Yanille Chaos Druid
        // room to collect Ranarrs in the same dungeon entry before teleporting to Ardougne.
        await q.walk('to yanille dungeon stairs up for druids', [{ x: 2620, z: 9564, tol: 1 }]);
        for (let i = 0; i < 6 && z(q) > 9550; i++) {
            const st = q.findLoc((l: any) => l.id === 1729 || (/stair/i.test(l.name ?? '') && l.x === 2620 && l.z === 9562));
            if (st) await q.opLoc(st, 1);
            await q.waitUntil(() => z(q) <= 9550, 8);
        }
        if (inYanilleDruidRoom(q.pos())) {
            const level = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
            const eligible = legendsDruidSiteOrder({ agility: level('Agility'), thieving: level('Thieving'), lockpick: true });
            const census = await resolveLegendsDruidCensus(q, eligible);
            const leaveOnContested = shouldLeaveContestedDruidSite('yanille', eligible.filter((s) => s !== 'yanille'), census.others);
            const moveGround = await legendsDruidWalk.sceneGround(q);
            await moveGround(YANILLE_DRUID_SPOT.x, YANILLE_DRUID_SPOT.z, 2);
            const camp = druidCampIn('yanille', 'ranarr', YANILLE_DRUID_SPOT);
            const start = q.s.tick();
            const end = await farmCampDrops(
                q,
                camp,
                [207, 257],
                opts.inlineRanarrNeed!,
                1800,
                (reason) => reason === 'idle' || (reason === 'contested' && leaveOnContested),
            );
            inlineRanarrContested = (end === 'contested' || end === 'idle') && (q.cnt(207) + q.cnt(257)) < opts.inlineRanarrNeed!;
            console.log('LEGENDS_DRUID_SITE ' + JSON.stringify({
                label: 'ranarr',
                site: 'yanille',
                inline: true,
                end,
                ticks: q.s.tick() - start,
                held: q.cnt(207) + q.cnt(257),
                want: opts.inlineRanarrNeed,
            }));
            await q.guard('post inline ranarr tele');
        }
    }
    if (q.cnt(LEGENDS_ITEMS.law) >= 2 && q.cnt(LEGENDS_ITEMS.water) >= 2 && (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 51) {
        await castUntilLanded(q.s, 'magic:ardougne_teleport', () => z(q) < 9000);
    }
    if (z(q) > 9000 && q.cnt(LEGENDS_ITEMS.law) >= 1 && q.cnt(LEGENDS_ITEMS.air) >= 3 && q.cnt(LEGENDS_ITEMS.fire) >= 1) {
        await castUntilLanded(q.s, 'magic:varrock_teleport', () => z(q) < 9000);
    }
    if (z(q) > 9000) await exitYanilleAgilityDungeon(q);
    return { inlineRanarrContested };
}

// Lundail (Mage Arena cellar) sells cosmic and law runes (mage_arena.inv stock9=lawrune,250,300); one trip buys both.
// The way in slashes three webs, so the trip needs a knife or a weapon that slashes (slashesWeb) in the bank.
const LUNDAIL_KNIFE = 946;
export function canSlashLundail(bank: Readonly<Record<number, number>>): boolean {
    return Object.entries(bank).some(([id, n]) => n > 0 && (Number(id) === LUNDAIL_KNIFE || slashesWeb(Number(id))));
}
// The slash weapon for the Lundail trip: the best weapon that slashes, worn or banked, by the sweep's rule
// (fireMeleeWeapon), else a banked knife. The trip wields it, and the quest's fights after it use it. HaggisIron plan-61
// (live) wore its Mithril scimitar (attackrate 4) and had just banked its rune axe (attackrate 5): taking the banked axe
// made every later swing a tick slower, 1630 fight ticks at 5 ticks a swing. fireMeleeWeapon scores per attack tick.
export function lundailSlashSource(
    bank: Readonly<Record<number, number>>,
    worn: readonly number[],
    level: (skill: string) => number = () => 99,
): { id: number; worn: boolean } | undefined {
    const owned = [...worn.map((id) => ({ id, count: 1 })), ...Object.entries(bank).map(([id, count]) => ({ id: Number(id), count }))];
    const id = fireMeleeWeapon(owned, level, { oneHanded: true, slash: true });
    if (id !== undefined) return { id, worn: worn.includes(id) };
    return (bank[LUNDAIL_KNIFE] ?? 0) > 0 ? { id: LUNDAIL_KNIFE, worn: false } : undefined;
}
// The laws the Lundail trip carries for an Ardougne Teleport to the lever: 2 when the bank holds 2 laws and 2 waters.
export function lundailTravelLaws(bank: Readonly<Record<number, number>>): number {
    return (bank[LEGENDS_ITEMS.law] ?? 0) >= 2 && (bank[LEGENDS_ITEMS.water] ?? 0) >= 2 ? 2 : 0;
}
// The law runes to hold after the Lundail buy: the laws carried out of the bank plus the laws asked for. A travel
// teleport on the way (Ardougne Teleport, 2 laws) spends carried laws, and the buy replaces them.
export function lundailLawWantTotal(carried: number, held: number, needLaw: number): number {
    return Math.max(carried, held) + needLaw;
}
/** Mage_arena.inv: `stock7=naturerune,250,300` and `stock9=lawrune,250,300` give one of each in this many ticks. */
const LUNDAIL_RESTOCK_TICKS = 300;
/** The logged-out wait in the cellar for the laws below `min`, or 0. No Wilderness zone holds the cellar, so no player attacks there. */
export const lundailLawWait = (owned: number, min: number | undefined): number =>
    Math.min(OFFLINE_WAIT_MAX_TICKS, Math.max(0, (min ?? 0) - owned) * LUNDAIL_RESTOCK_TICKS);
/** The accounts whose nature wait ended in this row (lundailHeldWait). */
const heldWaitEnded = new Set<string>();
/**
 * The logged-out wait after a purchase that emptied the nature shelf with `short` natures still to buy, or 0 to go on. One nature decides
 * whether a Superheat row casts or walks to the furnace, so each one pays for the look. No wait when the `coins` of the account ended
 * before the shelf, or when another player buys the restock. A wait that ended does not start again in the row: the players of the
 * Wilderness course can send the trip back into the cellar.
 */
export function lundailHeldWait(name: string, o: { short: number; found: number | undefined; bought: number; coins: number; maxTicks: number | undefined }): number {
    if (!o.maxTicks || o.short < 1 || o.found === undefined || heldWaitEnded.has(name)) return 0;
    // A purchase below the count of the look is an empty purse, or a player who bought in between.
    if (o.bought < o.found && o.coins < mostShopPrice(LUNDAIL_SHELF[NATURE_RUNE]!.cost)) return 0;
    const ticks = restockWait(`${name}:lundail-held`, { missing: o.short, found: o.found, left: 0, every: LUNDAIL_RESTOCK_TICKS, maxTicks: o.maxTicks, least: 1 });
    if (!ticks) heldWaitEnded.add(name);
    return ticks;
}
/** The laws that pay for one look: the next law shops of the row take about 700 ticks for 91 laws, and a look takes 43. */
const LAW_LOOK_LEAST = 8;
/**
 * The logged-out wait before the law purchase, or 0 to buy now. It ends when the shelf holds the laws below `min` at a price that
 * `coins` pay: each law on the shelf lowers the price of all. No wait when a full shelf is too dear, or when another player buys the restock.
 */
export function lundailLawLook(name: string, o: { owned: number; shelf: number; coins: number; min: number | undefined; maxTicks: number | undefined }): number {
    const need = Math.max(0, (o.min ?? 0) - o.owned), full = LUNDAIL_SHELF[LEGENDS_ITEMS.law]!.base;
    let stock = Math.max(need, o.shelf);
    while (stock < full && lundailShelfCost(LEGENDS_ITEMS.law, need, stock) > o.coins) stock++;
    const missing = lundailShelfCost(LEGENDS_ITEMS.law, need, stock) > o.coins ? 0 : Math.max(0, stock - o.shelf);
    return restockWait(`${name}:lundail-laws`, { missing, found: o.shelf, left: o.shelf, every: LUNDAIL_RESTOCK_TICKS, maxTicks: o.maxTicks ?? 0, least: missing ? Math.min(LAW_LOOK_LEAST, missing / 2) : 1 });
}
/** The coins that pay for one look at the shelf: 43 ticks and the relog, at the 19 coins a tick of the knights. */
const LUNDAIL_LOOK_COINS = 1_000;
const thinWaited = new Set<string>();
/**
 * The one logged-out wait of a trip before it buys `laws` from a thin shelf, or 0. A law that is missing on the shelf makes each law
 * 1.2 coins dearer. More ticks of the same wait cost no board, so it lasts until the shelf is full, `maxTicks` at most.
 */
export function lundailThinWait(name: string, o: { laws: number; shelf: number; maxTicks: number | undefined; waited?: number }): number {
    const ticks = Math.min((o.maxTicks ?? 0) - (o.waited ?? 0), Math.max(0, LUNDAIL_SHELF[LEGENDS_ITEMS.law]!.base - o.shelf) * LUNDAIL_RESTOCK_TICKS);
    const cost = (stock: number) => lundailShelfCost(LEGENDS_ITEMS.law, o.laws, stock);
    const saves = cost(o.shelf) - cost(o.shelf + Math.floor(ticks / LUNDAIL_RESTOCK_TICKS));
    if (ticks <= 0 || thinWaited.has(name) || (o.shelf >= o.laws && saves < LUNDAIL_LOOK_COINS)) return 0;
    thinWaited.add(name);
    return ticks;
}
/** Looks at the shelf that are older than this belong to another trip. */
const LUNDAIL_TRIP_MS = 12 * 3_600_000;
/** Ticks since the first look of this trip at Lundail's shelf. A new process, as after a deploy, goes on with the wait of the one before it. */
export function lundailWaited(name: string, now = shelfClock(), seen: readonly ShopSeen[] = readShopSeenFor(name, "Lundail's Arena-side Rune Shop")): number {
    const at = seen.filter(s => s.bot === name && now - s.at < LUNDAIL_TRIP_MS).map(s => s.at);
    return at.length ? Math.max(0, Math.floor((now - Math.min(...at)) / LIVE_TICK_MS)) : 0;
}
/** The law lines of a trip. Above `floor` laws it takes only those that cost no more than the last of `want` from a full shelf. */
export function lundailLawLines(want: number, floor = want): { units: number; leave?: number }[] {
    const base = LUNDAIL_SHELF[LEGENDS_ITEMS.law]!.base;
    return want > floor ? [{ units: floor }, { units: want, leave: base - want }] : [{ units: want }];
}
/** The take over the full-shelf price. A shelf that other players bought down costs 3% of the item cost more a unit. */
export const LUNDAIL_COIN_MARGIN = 1.5, LUNDAIL_COIN_SPARE = 100;
/**
 * The coins the Lundail trip takes from the bank: the full-shelf price of the rune lines times LUNDAIL_COIN_MARGIN, plus
 * LUNDAIL_COIN_SPARE (lundailCoinNeed), at most the bank's stack (withdrawBatchFast then withdraws it all). Pack coins stay in the pack and
 * add to it. The trip crosses Wilderness level 56, where a death drops the coins: the old take of 1,500 plus 100 a rune
 * withdrew HaggisIron's whole 8,950-coin bank for a teleport float of about 2,000 coins.
 * `thin`: the shelf holds little more than the missing runes, so each line has the coins of the price cap.
 */
export function lundailCoinTake(bankCoins: number, lines: readonly { id: number; short: number }[], thin = false): number {
    const need = lundailCoinNeed(lines);
    if (need <= 0) return 0;
    if (thin) return Math.min(bankCoins, lines.reduce((n, l) => n + Math.max(0, l.short) * mostShopPrice(LUNDAIL_SHELF[l.id]?.cost ?? 0), 0));
    // Five runs share the law shelf. Live HaggisBTW asked for 86 laws, found 95 on the shelf and had coins for 53. A rich
    // bank carries up to a third of its coins for laws at the price cap; what the buy leaves goes back to the bank.
    const laws = lines.reduce((n, l) => n + (l.id === LEGENDS_ITEMS.law ? Math.max(0, l.short) : 0), 0);
    const spare = laws > 0 ? Math.min(Math.floor(bankCoins / 3), need + laws * mostShopPrice(LUNDAIL_SHELF[LEGENDS_ITEMS.law]!.cost)) : 0;
    return Math.min(Math.max(need, spare), bankCoins);
}
/** The coins the buy needs from a shelf near full: the full-shelf price of the lines times the margin, and the spare. */
export function lundailCoinNeed(lines: readonly { id: number; short: number }[]): number {
    const price = lines.reduce((n, l) => n + lundailShelfCost(l.id, Math.max(0, l.short)), 0);
    return price <= 0 ? 0 : Math.ceil(price * LUNDAIL_COIN_MARGIN) + LUNDAIL_COIN_SPARE;
}
/** The HP that a Lundail trip tops up to before the Ardougne lever: one shark short of the maximum. */
export const LUNDAIL_WILD_HP_GAP = 20;
/** The meals that a Lundail trip carries into the Wilderness. */
const LUNDAIL_MEALS = 4;
/**
 * The extra food a Lundail trip takes to eat before the lever, beyond the 4 it carries into the Wilderness: the HP from
 * `hp` to `maxHp` - LUNDAIL_WILD_HP_GAP, best heal first. Live HaggisIron (plan-69 restart) walked the Wilderness to
 * Mage Arena at HP 28.
 */
export function lundailTopUpFood(hp: number, maxHp: number, bank: Readonly<Record<number, number>>, carried: readonly { id: number; amount: number }[]): { id: number; amount: number }[] {
    return mealsToTake(bank, maxHp - LUNDAIL_WILD_HP_GAP + 1 - hp, Infinity, Object.fromEntries(carried.map(c => [c.id, c.amount])));
}

export const GUNDAI_BANK_TILE = { x: 2534, z: 4714, level: 0 } as const;

/** Opens Gundai's bank inside the safe Mage Arena cellar (gundai.rs2: op1 Talk-to -> 2 continues -> option 1). */
export async function openGundaiBank(q: QuestPrepHandle): Promise<Record<number, number>> {
    await q.guard('open gundai bank');
    if (q.cheb(GUNDAI_BANK_TILE.x, GUNDAI_BANK_TILE.z) > 3) {
        await q.walk('to gundai bank', [{ x: GUNDAI_BANK_TILE.x, z: GUNDAI_BANK_TILE.z, tol: 2 }]);
    }
    for (let attempt = 0; attempt < 16 && !q.st()?.bank?.isOpen; attempt++) {
        await q.guard('gundai bank dialog');
        if (q.dialogOpen()) {
            const dlg = q.st()?.dialog;
            if (dlg?.isWaiting) {
                await q.waitTicks(1);
                continue;
            }
            const opts = (dlg?.options ?? []) as Array<{ index: number; text: string }>;
            const hadOpts = opts.length > 0;
            const prevText = dlg?.text ?? '';
            if (hadOpts) {
                const access = opts.find((o) => /access my bank/i.test(o.text ?? ''));
                await q.s.sdk.sendClickDialog(access?.index ?? 0);
            } else {
                await q.s.sdk.sendClickDialog(0);
            }
            await q.waitTicks(1);
            await q.waitUntil(
                () => Boolean(q.st()?.bank?.isOpen)
                    || !q.dialogOpen()
                    || (hadOpts
                        ? (q.st()?.dialog?.options?.length ?? 0) === 0
                        : (q.st()?.dialog?.text ?? '') !== prevText || (q.st()?.dialog?.options?.length ?? 0) > 0),
                6,
            );
        } else {
            const gundai = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^gundai$/i.test(n.name ?? ''));
            if (!gundai) {
                await q.waitTicks(2);
                continue;
            }
            await q.talkTo(gundai);
            await q.waitUntil(() => Boolean(q.st()?.bank?.isOpen) || q.dialogOpen(), 8);
        }
    }
    if (!q.st()?.bank?.isOpen) await q.fail('openGundaiBank: bank did not open');
    await q.waitUntil(() => Boolean(q.st()?.bank?.isOpen) && Array.isArray(q.st()?.bank?.items), 8);
    return bankCounts(q.s);
}

// wilderness_lever.rs2:24-28: p_delay(1) + p_delay(0) + ~player_teleport_normal (p_delay(2) + p_teleport + p_delay(0)) = 7t.
export const ARDY_LEVER_TELEPORT_TICKS = 8;

/** Cooldown ticks before retrying the Ardougne lever, including run-approach ticks when clicked from >1 tile away. */
export function ardyLeverCooldownTicks(distTiles: number): number {
    return ARDY_LEVER_TELEPORT_TICKS + (distTiles > 1 ? Math.ceil(distTiles / 2) + 1 : 0);
}

/** Prefer option 3 ("Yes please, don't show this message again.") over option 1 ("Yes I'm brave.") so later trips skip the dialog. */
export function pickArdyLeverDialogOption<T extends { text?: string; index?: number }>(options: readonly T[] | undefined): T | undefined {
    const list = options ?? [];
    return list.find((o) => /yes please/i.test(o.text ?? '')) ?? list.find((o) => /yes i'm brave/i.test(o.text ?? ''));
}

export async function pullArdyLever(q: QuestPrepHandle): Promise<void> {
    let pullCooldownUntil = 0;
    for (let t = 0; t < 45 && z(q) <= 3800; t++) {
        await q.guard('pull ardy lever');
        if (q.dialogOpen()) {
            const dlg = q.st()?.dialog;
            if (dlg && !dlg.isWaiting) {
                const yes = pickArdyLeverDialogOption<any>(dlg.options);
                await q.s.sdk.sendClickDialog(yes?.index ?? 0);
                if (yes) pullCooldownUntil = t + ARDY_LEVER_TELEPORT_TICKS;
            } else {
                await q.s.sdk.sendClickDialog(0);
            }
        } else if (t >= pullCooldownUntil && !(q.st() as any)?.player?.delayed) {
            const dist = Math.max(Math.abs(x(q) - 2561), Math.abs(z(q) - 3311));
            await q.opLoc(q.findLoc((l: any) => l.id === 1814 && l.x === 2561 && l.z === 3311) ?? { id: 1814, x: 2561, z: 3311 }, 1);
            pullCooldownUntil = t + ardyLeverCooldownTicks(dist);
        }
        await q.waitTicks(1);
    }
    if (z(q) <= 3800) await q.fail(`pull ardy lever failed at ${x(q)},${z(q)}`);
}

/** The Mage Arena cellar with Gundai's bank and Lundail's shop (maps/m39_73.jm2). Its only way out on foot is the lever to the hut behind the webs. */
export function inLundailCellar(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 2528 && p.worldX <= 2559 && p.worldZ >= 4704 && p.worldZ <= 4735;
}
/** The Wilderness between the lever of the hut and the Deserted Keep lever. */
export function onLundailWay(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 3085 && p.worldX <= 3165 && p.worldZ >= 3915 && p.worldZ <= 3965;
}

/** Lundail's hut with the ladder and the gap between its two webs (maps/m48_61.jm2). The way to the course passes close to its walls. */
export function inLundailHut(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 3090 && ((p.worldX <= 3094 && p.worldZ >= 3956 && p.worldZ <= 3958) || (p.worldX <= 3091 && p.worldZ === 3955));
}

/** The Wilderness Agility course with the pit below its rope swing (maps/m46_161.jm2), and the way between it and Lundail's hut. */
export function onWildLapsWay(p: LevelPos): boolean {
    return !!p && p.level === 0 && p.worldX >= 2985 && p.worldX < 3085
        && ((p.worldZ >= 3905 && p.worldZ <= 3970) || (p.worldX <= 3015 && p.worldZ >= 10335 && p.worldZ <= 10370));
}

/** The meals of the pack that the laps need: the 4 of the trip, and one for each two laps beyond the first 4. With 4
 *  salmon a run of 10 laps with 8 falls ended 3 laps early (hosted seed 9). Before laps the meals also fill the `room`
 *  of the pack: live WeeHaggis lost 163 HP to a player here with 8 meals, and the bank kept 33. */
export function lapMeals(laps: number, room = 0): number {
    const need = LUNDAIL_MEALS + Math.max(0, Math.ceil((laps - 4) / 2));
    return laps > 0 ? Math.max(need, room) : need;
}
/** The pack slots that the laps leave free, for the worn slash item and one swap. */
const LAP_FREE_SLOTS = 2;

export interface WildLaps {
    /** The laps that are still to run when the ridge of the course is crossed `crossings` more times (courses.ts wildernessLapsTo). */
    left: (crossings: number) => number;
    /** Runs `n` laps from where the player stands. */
    run?: (n: number) => Promise<{ ok: boolean; detail: string }>;
    /** The players now who can reach the course and attack (site-census.ts watchSite). The laps stop for them. */
    hunters?: () => readonly string[];
    /** The ticks since the world feed sent the players last. The laps go on the log soon after that (courses.ts logClickMayGo). */
    rosterAge?: () => number | undefined;
    /** The error that keeps the account in the cellar, where nobody can attack, until the course was empty for a while. */
    blocked?: () => string | undefined;
    /** The combat level of the account: it says who can attack here. */
    combat?: () => number | undefined;
}

/** The logged-out wait for the players near the course, before the census of the site holds the login (gateRerunLogin). */
const WILD_HUNTER_OFFLINE_TICKS = 75;
/** Live, `players` reached the course from Edgeville in 95 s and killed the account. The rerun goes on from the tile of the stop. */
export const wildHunterError = (players: readonly string[], combat?: number, site: 'wild-course' | 'wild-laps' = 'wild-course'): string =>
    `lundail: ${players.join(',')} near the Wilderness course ${waitOfflineText(WILD_HUNTER_OFFLINE_TICKS)} ${CONTESTED_WORD} ${siteToken(site)}${combat === undefined ? '' : ` ${combatToken(combat)}`}`;

/** The way between the two levers, from the east to Lundail's hut, with the ticks that the obstacle at each point takes:
 *  a web breaks on half of the cuts, and a lever moves the player 7 ticks after the click. */
const LUNDAIL_WAY = [{ x: 3154, z: 3924, ticks: 8 }, { x: 3158, z: 3951, ticks: 8 }, { x: 3129, z: 3957, ticks: 0 }, { x: 3096, z: 3957, ticks: 14 }, { x: 3090, z: 3956, ticks: 8 }] as const;
/** The ticks that the account must be ahead: a feed frame is up to 10 ticks old. */
const HUNTER_MARGIN = 15;
/** The points of the way that are still before an account at `at`. */
function lundailWayLeft(at: { x: number; z: number }, inward: boolean): (typeof LUNDAIL_WAY)[number][] {
    // The way goes north to the first web and then west.
    const south = at.x > 3150 && at.z < 3951;
    const way = LUNDAIL_WAY.filter((p, i) => (inward ? i > 0 && (i === 1 ? south : p.x < at.x) : i === 0 || (i === 1 ? !south : p.x > at.x)));
    return inward ? way : way.reverse();
}
/**
 * Does the account at `at` reach the lever at the end of its way before each of `hunters` can attack it at a point of that
 * way? Both run 2 tiles a tick. A trip that goes on saves the relog and the second look at the way.
 */
export function lundailWayOpen(at: { x: number; z: number }, inward: boolean, hunters: readonly { x: number; z: number }[]): boolean {
    const way = lundailWayLeft(at, inward);
    let here: { x: number; z: number } = at, ticks = 0;
    return [{ ...at, ticks: 0 }, ...way].every((p) => {
        ticks += tileGap(here, p) / 2 + p.ticks;
        here = p;
        return hunters.every((h) => (tileGap(h, p) - HUNTER_REACH) / 2 > ticks + HUNTER_MARGIN);
    });
}
/** Can a trip start on its way at `at`? Each hunter loses the race to the lever, or he does not come (hunterComes). */
export const lundailMayStart = (at: { x: number; z: number }, inward: boolean, hunters: readonly Mover[]): boolean =>
    hunters.every((h) => lundailWayOpen(at, inward, [h]) || !hunterComes(h, [at, ...lundailWayLeft(at, inward)]));
/** The ticks that a web or a lever can hold the account. */
const WAY_HOLD_TICKS = 8;
/** Can a trip on its way at `at` go one tick more? Each hunter loses the race, or the logout is still done before his first hit.
 *  `age` is the age of the hunter's tile in ticks. */
export const lundailMayGoOn = (at: { x: number; z: number }, inward: boolean, hunters: readonly (Mover & { age: number })[]): boolean =>
    hunters.every((h) => lundailWayOpen(at, inward, [h])
        || !hunterTooNear(h, at, h.age, LUNDAIL_WAY.some((p) => p.ticks && tileGap(p, at) <= 4) ? WAY_HOLD_TICKS : 0));
/** What a trip knows about the players who can attack it. */
export interface LundailGuard {
    /** The way that the trip walks now: to the cellar, or back to Ardougne. */
    inward: boolean;
    /** The error that ends the trip logged out when a player reaches the way from `at` first, else undefined. */
    blocked: (at: { x: number; z: number }) => string | undefined;
}
/** Before a lever puts the account on the way: no pull while a hunter is near. Here nobody can attack the account. */
async function pullOnlyWhenOpen(q: QuestPrepHandle, inward: boolean, guard?: LundailGuard): Promise<void> {
    if (!guard) return;
    guard.inward = inward;
    const why = guard.blocked(inward ? LUNDAIL_WAY[0] : LUNDAIL_WAY.at(-1)!);
    if (why) await q.fail(why);
}

/**
 * Laps of the Wilderness Agility course from Lundail's hut, or from the tile on the way where a trip stopped, and back
 * over the ridge. The pack holds the slash item and food, because Gundai banked the rest. Laps that fail end here: the
 * trip goes on without them.
 */
export async function wildernessLaps(q: QuestPrepHandle, { left, run, hunters, rosterAge, combat }: WildLaps): Promise<void> {
    const onLaps = () => onCourse('wilderness', q.pos()!) || z(q) > 10000;
    const lapsOf = run ?? (async (n: number) => (await import('../agility/runner')).runAgilitySession(q.s,
        { course: 'wilderness', targetLevel: 99, maxLaps: n, stopOnMaxLaps: true, maxTicks: 400 + 150 * n, env: {}, ...(hunters ? { stop: () => hunters().length > 0 && !bySkeletons(q.pos()!) } : {}),
            ...(rosterAge ? { mayClick: (step: string) => step !== 'log' || logClickMayGo(rosterAge(), q.pos()!) } : {}) }));
    const start = q.s.tick(), xp0 = q.s.sdk.getSkillXp('Agility') ?? 0;
    let laps = 0, why: string | undefined;
    // A slip at the rope swing costs the bonus of its lap, so count again after the laps.
    for (let n = left(onLaps() ? 1 : 2), round = 0; n > 0 && round < 4 && !why; n = left(1), round++) {
        const r = await lapsOf(n);
        if (r.ok) laps += n;
        else why = r.detail.slice(0, 300);
    }
    // Laps that end after a fall can leave the player in the pit. Its ladder leads to the course beside the rope swing,
    // from where a way on foot goes to the gate.
    const pit = COURSES.wilderness.pit!;
    if (z(q) > 10000) await opUntilLoc(q, 'wilderness pit ladder', { id: pit.id, x: pit.x, z: pit.z }, 1, () => z(q) < 10000);
    // The course holds the account until it is logged out: a hunter follows a player who walks on, and the ridge and the way
    // to the lever take longer than his way here.
    const near = hunters?.() ?? [];
    if (near.length && left(1) > 0) {
        await leaveSkeletons(q.s).catch(() => false);
        await q.fail(wildHunterError(near, combat?.(), 'wild-laps'));
    }
    // The gate on the north side runs the player over the ridge to the door south of it (open_course_gates). A slip ends
    // in the wolf pit, which is open to the east.
    if (onCourse('wilderness', q.pos()!)) {
        await opUntilLoc(q, 'wilderness course gate', { id: 2307, x: 2998, z: 3931 }, 1, () => !onCourse('wilderness', q.pos()!) && (z(q) <= 3917 || x(q) !== 2998));
    }
    console.log(`LUNDAIL_LAPS ${JSON.stringify({ laps, ticks: q.s.tick() - start, xp: (q.s.sdk.getSkillXp('Agility') ?? 0) - xp0, left: left(0), at: [x(q), z(q)], ...(why ? { why } : {}) })}`);
}

const wornIds = (q: QuestPrepHandle): number[] => (q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown): id is number => typeof id === 'number');
/** The slash weapon or knife that the player has with him. */
function carriedSlash(q: QuestPrepHandle): number | undefined {
    return lundailSlashSource(Object.fromEntries(q.inv().map((i) => [i.id, i.count ?? 1])), wornIds(q), (k) => q.s.sdk.getSkill?.(k)?.baseLevel ?? 1)?.id;
}

async function slashLundailWeb(q: QuestPrepHandle, slashId: number, label: string, wx: number, wz: number, tx: number, tz: number, done: () => boolean): Promise<void> {
    for (let i = 0; i < 40 && !done(); i++) {
        await q.guard(label);
        const web = q.findLoc((l: any) => /web/i.test(l.name ?? '') && Math.abs(l.x - wx) <= 1 && Math.abs(l.z - wz) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /slash/i.test(o.text ?? '')));
        if (web) {
            await cutWebOnce(
                q,
                async () => (slashId === LUNDAIL_KNIFE && q.has(LUNDAIL_KNIFE) ? q.useOnLoc(LUNDAIL_KNIFE, web) : q.opLoc(web, 1)),
                () => !q.findLoc((l: any) => l.id === web.id && l.x === web.x && l.z === web.z),
            );
        } else {
            await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
            await q.waitUntil(done, 8);
        }
    }
    if (!done()) await q.fail(`${label} failed at ${x(q)},${z(q)}`);
}

/** From the lever, or from the tile on the way where a trip stopped, down to Lundail's cellar. */
export async function lundailWayIn(q: QuestPrepHandle, slashId: number): Promise<void> {
    if (z(q) < 3952) {
        await q.walk('to wildy web 1 lundail', [{ x: 3158, z: 3950, tol: 1 }]);
        await slashLundailWeb(q, slashId, 'lundail web 1 in', 3158, 3951, 3158, 3952, () => z(q) >= 3952);
    }
    const door = { x: 3096, z: 3957, tol: 1 };
    const hut = inLundailHut(q.pos()) ? [] : [...[{ x: 3129, z: 3957, tol: 2 }, { x: 3111, z: 3955, tol: 2 }].filter((p) => p.x < x(q)), door];
    if (hut.length) await q.walk('to mage bank hut lundail', hut);
    await slashLundailWeb(q, slashId, 'lundail web 2 in', 3095, 3957, 3094, 3957, () => x(q) <= 3094);
    await slashLundailWeb(q, slashId, 'lundail web 3 in', 3093, 3957, 3092, 3957, () => x(q) <= 3092);
    await opUntilLoc(q, 'lundail lever in', { id: 5959, x: 3090, z: 3956 }, 1, () => z(q) > 4600);
}

/** Ardougne Teleport out of Lundail's cellar, which lies outside the Wilderness zones: no web, no lever and no deep Wilderness. */
const CELLAR_TELEPORT = [{ id: LEGENDS_ITEMS.law, amount: 2 }, { id: LEGENDS_ITEMS.water, amount: 2 }];
/** The laws that a trip buys above its order, for the cast out of the cellar. */
export const lundailExitLaws = (known: boolean, laps: boolean): number => (known && !laps ? 2 : 0);
/** The rune lines of a trip, with the water runes of the cast out of the cellar on the line that buys waters. */
export function lundailExitWaters<T extends { id: number; pattern: RegExp; short: number }>(lines: readonly T[], exitLaws: number): (T | { id: number; pattern: RegExp; short: number })[] {
    if (exitLaws < 1) return [...lines];
    const water = lines.find((l) => l.id === LEGENDS_ITEMS.water);
    return [...lines.filter((l) => l !== water), { id: LEGENDS_ITEMS.water, pattern: /^water rune$/i, ...water, short: (water?.short ?? 0) + 2 }];
}
export const cellarTeleportKnown = (q: QuestPrepHandle): boolean =>
    (q.s.sdk.getSkill('Magic')?.level ?? 1) >= 51 && isQuestComplete(q, 'Plague City');

/** From the cellar, or from the tile on the way where a trip stopped, back to Ardougne, with the laps of `laps` before the lever. */
export async function lundailWayOut(q: QuestPrepHandle, slashId: number, laps?: WildLaps, guard?: LundailGuard): Promise<void> {
    if (guard) guard.inward = false;
    if (inLundailCellar(q.pos()) && !laps && cellarTeleportKnown(q) && CELLAR_TELEPORT.every((r) => q.cnt(r.id) >= r.amount)) {
        if (q.st()?.bank?.isOpen) await closeBankChecked(q);
        const landed = await castUntilLanded(q.s, 'magic:ardougne_teleport', () => q.near(2661, 3301, 12));
        console.log(`LUNDAIL_CELLAR_TELEPORT ${JSON.stringify({ landed })}`);
        if (landed) return;
    }
    if (inLundailCellar(q.pos())) {
        await fromBank(q, () => q.walk('to lundail lever out', [{ x: 2539, z: 4713, tol: 2 }]));
        if (slashId !== LUNDAIL_KNIFE) await equipFirstOwned(q, [slashId]);
        await pullOnlyWhenOpen(q, false, guard);
        const busy = laps && laps.left(2) > 0 ? laps.blocked?.() : undefined;
        if (busy) await q.fail(busy);
        await opUntilLoc(q, 'lundail lever out', { id: 5960, x: 2539, z: 4712 }, 1, () => z(q) < 4600);
    }
    if (inLundailHut(q.pos())) {
        await slashLundailWeb(q, slashId, 'lundail web 3 out', 3093, 3957, 3094, 3957, () => x(q) >= 3094);
        await slashLundailWeb(q, slashId, 'lundail web 2 out', 3095, 3957, 3096, 3957, () => x(q) >= 3096);
    }
    if (laps && (z(q) > 3950 || onWildLapsWay(q.pos()))) {
        await wildernessLaps(q, laps);
        // A death on the course ends in Lumbridge, on this side of the lever.
        if (z(q) < 3500) return;
    }
    if (z(q) > 3950 || onWildLapsWay(q.pos())) {
        const gate = [{ x: 3111, z: 3955, tol: 2 }, { x: 3129, z: 3957, tol: 2 }, { x: 3158, z: 3952, tol: 1 }].filter((p) => p.x > x(q));
        if (gate.length) await q.walk('to wildy web 1 out', gate);
        await slashLundailWeb(q, slashId, 'lundail web 1 out', 3158, 3951, 3158, 3950, () => z(q) <= 3950);
    }
    await q.walk('to wildoutlever lundail', [{ x: 3154, z: 3924, tol: 1 }]);
    await opUntilLoc(q, 'pull wildoutlever lundail', { id: 1815, x: 3153, z: 3923 }, 1, () => z(q) < 3500);
}

/**
 * The bank that a Lundail trip plans from. A trip that stopped goes on where it stands: with its coins in the pack it goes
 * down to Gundai, whose bank in the cellar is the account's own, and without them back to Ardougne.
 */
export async function lundailStartBank(q: QuestPrepHandle, laps?: WildLaps, guard?: LundailGuard): Promise<Record<number, number>> {
    const slash = onLundailWay(q.pos()) || (laps && onWildLapsWay(q.pos())) ? carriedSlash(q) : undefined;
    if (slash !== undefined) await (q.has(LEGENDS_ITEMS.coins) ? lundailWayIn(q, slash) : lundailWayOut(q, slash, laps, guard));
    // A hunter held the trip at the lever of Ardougne: its coins, its food and its weapon are with the account.
    const packed = guard && q.near(2561, 3311, 3) && q.has(LEGENDS_ITEMS.coins) ? carriedSlash(q) : undefined;
    if (packed !== undefined) {
        await pullOnlyWhenOpen(q, true, guard);
        await pullArdyLever(q);
        await lundailWayIn(q, packed);
    }
    return inLundailCellar(q.pos()) ? openGundaiBank(q) : openBankChecked(q, 'lundail laws start');
}

/** For a prep that plans at a bank of the surface: a stop on its Lundail trip left the player where no walk leads to one. */
export async function leaveLundail(q: QuestPrepHandle): Promise<void> {
    const slash = inLundailCellar(q.pos()) || onLundailWay(q.pos()) ? carriedSlash(q) : undefined;
    if (slash !== undefined) await lundailWayOut(q, slash);
}

/** Lundail's runes of a few coins each, plus the few cosmics of a Ring of Forging. */
const LUNDAIL_CHEAP_RUNES: ReadonlySet<number> = new Set([554, 555, 556, 557, 558, 559, 564]);

/**
 * The buy order of one Lundail visit: the cheap runes, the laws, then the natures, chaos and deaths. The law price
 * climbs from 125 to over 220 coins, and a shelf below its 250 costs more than the coins planned at a full shelf. With
 * the laws first, live NotHaggis (182 on the shelf) had 233 coins left for 182 airs, 5 earths and 4 cosmics: it banked
 * 97 laws and 47 airs, and each teleport and Telekinetic Grab takes both. A line with `first` comes before the laws too
 * (lundail-runes.ts lundailHeldShort): with 95 laws on the shelf, 94 laws take the coins of 21 natures.
 */
export function lundailBuyOrder<T extends { id: number; first?: true }>(laws: readonly T[], extras: readonly T[]): T[] {
    const early = (e: T) => e.first === true || LUNDAIL_CHEAP_RUNES.has(e.id);
    return [...extras.filter(early), ...laws, ...extras.filter((e) => !early(e))];
}

export interface AcquireLundailOptions {
    /** The most coins the trip takes from the bank: the caller keeps the rest for a later row. */
    maxCoins?: number;
    selfFundAlch?: {
        toLevel: number;
        totalNatures: number;
        /** Natures of a trip that stopped, cast before the first buy. */
        heldNatures: number;
        seedCoins: number;
        alchPlan: ReadonlyArray<{ id: number; name: string; count: number }>;
    };
    onGundaiBanked?: (info: { bank: Record<number, number>; alchCasts: number; naturesBought: number }) => void;
    /** Laps of the Wilderness Agility course on the way out. */
    laps?: WildLaps;
    /** The fewest laws to leave with. A shelf that gives fewer gets one logged-out wait: a trip that starts in the cellar goes on with what it finds. */
    minLaws?: number;
    /** The most ticks to wait logged out in the cellar for the natures of selfFundAlch, and then for the laws below minLaws (lundailLawLook). */
    natureWait?: number;
    /** The most ticks to wait logged out in the cellar for the natures of `extra` that the shelf lacked at the purchase (lundailHeldWait). */
    heldWait?: number;
    /** The laws to own after the trip at any price. The others wait for a cheaper shop when the shelf is thin (lundailLawLines). */
    lawFloor?: number;
    /** The most ticks of the one logged-out wait for a cheaper law shelf (lundailThinWait). */
    thinWait?: number;
    /** The trip opens the shop, prints its shelf, buys nothing and leaves. */
    look?: (shelf: { id: number; count: number }[]) => void;
    /** Players who can attack hold the trip on the safe side of a lever. */
    guard?: LundailGuard;
}
/**
 * The natures that pay for one look at the shelf. A look costs 43 ticks beside its casts (hosted run 52675275840). A nature is
 * 1,625 Magic XP, which takes 5 ticks by High Level Alchemy and 42 in the Curse row (38.74 XP a tick, ironman-boards.json
 * magic-curse-99). So a nature saves 37 ticks on each open board, and the second one pays for the look.
 */
export const NATURE_LOOK_LEAST = 2;
/** A shelf below this waits for the next look, unless it holds all that is missing. */
const NATURE_ROUND_LEAST = 5;
const thinNatureShelf = (stock: number, missing: number): boolean => stock < Math.min(NATURE_ROUND_LEAST, missing);

/** The meals to take from `bank` for the laps, beyond those in the pack. */
export function lapMealTake(laps: number, pack: readonly { id: number; count?: number }[], bank: Readonly<Record<number, number>>): { id: number; amount: number }[] {
    const held = mealCount(pack.map(i => ({ id: i.id, count: i.count ?? 1 })));
    return mealsToTake(bank, Infinity, lapMeals(laps, held + PACK_SLOTS - pack.length - LAP_FREE_SLOTS) - held);
}

/** At Gundai's open bank: the meals that the laps need beyond those in the pack. */
async function takeLapMeals(q: QuestPrepHandle, laps?: WildLaps): Promise<void> {
    const take = laps ? lapMealTake(laps.left(2), q.inv(), bankCounts(q.s)) : [];
    if (take.length) await withdrawIdsChecked(q, take);
}

/** Cakes from the Ardougne stall, between the bank and the lever, until the food of the pack heals the account above `line`. */
async function stealMeals(q: QuestPrepHandle, line: number): Promise<void> {
    const heal = () => q.inv().reduce((n, i) => n + (foodTotalHeal(i.id) ?? 0) * i.count, 0);
    const done = () => q.hp() + heal() > line;
    if ((q.s.sdk.getSkill?.('Thieving')?.baseLevel ?? 1) < 5) return;
    // A guard who attacks ends a visit.
    for (let i = 0; i < 3 && !done(); i++) {
        await stealAtBakerTuck(q.s, { done, deadline: q.s.tick() + 150, walkTo: t => q.travel('to the cake stall', { x: t.x, z: t.z, tol: 0 }) });
    }
}

/** One Lundail trip from an open bank. In the cellar (Gundai's bank open, lundailStartBank) it has no way in left, and always takes the way out. */
export async function acquireCosmicRunes(
    q: QuestPrepHandle,
    bank: Readonly<Record<number, number>>,
    needCosmic: number,
    needLaw = 0,
    // Other runes bought on the same visit (Lundail stocks them all: mage_arena.inv magearena_runeshop).
    extra: readonly { id: number; pattern: RegExp; short: number; leave?: number; first?: true }[] = [],
    opts: AcquireLundailOptions = {},
): Promise<void> {
    const exitLaws = lundailExitLaws(cellarTeleportKnown(q), !!opts.laps);
    const extraShort: { id: number; pattern: RegExp; short: number; leave?: number; first?: true }[] = lundailExitWaters(extra.filter((e) => e.short > 0), exitLaws);
    const wants = !!opts.look || needCosmic > 0 || needLaw > 0 || extra.some((e) => e.short > 0) || (opts.laps?.left(2) ?? 0) > 0;
    const here = inLundailCellar(q.pos());
    if (!wants && !here) return;
    const slash = lundailSlashSource(bank, wornIds(q), (k) => q.s.sdk.getSkill?.(k)?.baseLevel ?? 1);
    if (slash === undefined) await q.fail('acquireCosmicRunes: no slash weapon or knife in bank or worn');
    const slashId = slash!.id;
    const wantFood = mealsToTake(bank, Infinity, LUNDAIL_MEALS);
    const maxHp = q.s.sdk.getSkill?.('Hitpoints')?.baseLevel ?? q.hp();
    const topUp = lundailTopUpFood(q.hp(), maxHp, bank, wantFood);
    const travelLaws = here ? 0 : lundailTravelLaws(bank);
    const useArdyTele = travelLaws > 0;
    const selfFund = opts.selfFundAlch;
    // The lines of the buy below: max(needCosmic, 4) cosmics, needLaw laws plus the travel laws they replace, the extras.
    // In the cellar the self-fund takes all coins: more natures for each buy, and Gundai takes the rest back.
    const coinTake = selfFund
        ? Math.min(bank[LEGENDS_ITEMS.coins] ?? 0, here ? Infinity : selfFund.seedCoins)
        // The laps bank the rest at Gundai too.
        : here && opts.laps && opts.natureWait && opts.minLaws ? bank[LEGENDS_ITEMS.coins] ?? 0
        : Math.min(opts.maxCoins ?? Infinity, lundailCoinTake(bank[LEGENDS_ITEMS.coins] ?? 0, [
            ...(needCosmic > 0 ? [{ id: LEGENDS_ITEMS.cosmic, short: Math.max(needCosmic, 4) }] : []),
            ...(needLaw + exitLaws > 0 ? [{ id: LEGENDS_ITEMS.law, short: needLaw + travelLaws + exitLaws }] : []),
            ...extraShort,
        ], here && !!opts.heldWait));
    await withdrawIdsChecked(q, [
        { id: LEGENDS_ITEMS.coins, amount: coinTake },
        ...(slash!.worn ? [] : [{ id: slashId, amount: 1 }]),
        ...[...wantFood, ...topUp].reduce((acc, f) => { const a = acc.find(x => x.id === f.id); if (a) a.amount += f.amount; else acc.push({ ...f }); return acc; }, [] as { id: number; amount: number }[]),
        ...(useArdyTele ? [{ id: LEGENDS_ITEMS.law, amount: 2 }, { id: LEGENDS_ITEMS.water, amount: 2 }] : []),
    ]);
    const lawsCarried = q.cnt(LEGENDS_ITEMS.law);
    if (!here) {
        await closeBankChecked(q);
        // Eat to the top-up line before the lever: the Wilderness (level 56 at Mage Arena) starts at full HP less one shark.
        const hpLine = maxHp - LUNDAIL_WILD_HP_GAP;
        if (q.hp() <= hpLine) await stealMeals(q, hpLine);
        if (q.hp() <= hpLine && !(await eatBeforeWalk(q.s as any, hpLine))) {
            const meals = mealCount(q.inv());
            await q.fail(`acquireCosmicRunes: hp ${q.hp()} of ${maxHp}, need ${hpLine + 1} before the Wilderness, ${meals} meals left`);
        }
        if (slashId !== LUNDAIL_KNIFE) await equipFirstOwned(q, [slashId]);

        if ((q.st()?.prayers?.prayerPoints ?? 0) < 35) {
            await q.travel('to ardy altar cosmic', { x: 2617, z: 3308, tol: 2 });
            const basePray = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 43;
            for (let i = 0; i < 6 && (q.st()?.prayers?.prayerPoints ?? 0) < Math.min(basePray, 40); i++) {
                await q.guard('pray ardy altar');
                const altar = q.findLoc((l: any) => l.id === 409 || /altar/i.test(l.name ?? ''));
                if (altar) await q.opLoc(altar, 1);
                await q.waitUntil(() => (q.st()?.prayers?.prayerPoints ?? 0) >= Math.min(basePray, 40), 8);
            }
            await q.walk('to ardy lever', [{ x: 2561, z: 3311, tol: 1 }]);
        } else {
            await q.travel('to ardy lever', { x: 2561, z: 3311, tol: 1 });
        }

        await pullOnlyWhenOpen(q, true, opts.guard);
        await pullArdyLever(q);
        await lundailWayIn(q, slashId);
    }
    const shelfSeen = new Map<number, number>();
    const lawFloor = Math.min(needLaw, Math.max(0, (opts.lawFloor ?? Infinity) - (bank[LEGENDS_ITEMS.law] ?? 0))) + exitLaws, lawsHeld = q.cnt(LEGENDS_ITEMS.law);
    const buyRunes = (extras: typeof extraShort) => buyFromNpcShop(q, /^lundail$/i, [
        ...(needCosmic > 0 ? [{ id: LEGENDS_ITEMS.cosmic, pattern: /^cosmic rune$/i, wantTotal: q.cnt(LEGENDS_ITEMS.cosmic) + Math.max(needCosmic, 4) }] : []),
        ...lundailBuyOrder(
            needLaw + exitLaws > 0 ? lundailLawLines(needLaw + exitLaws, lawFloor).map(({ units, leave }) => ({ id: LEGENDS_ITEMS.law as number, pattern: /^law rune$/i, wantTotal: lundailLawWantTotal(lawsCarried, lawsHeld, units), ...(leave ? { leave } : {}) })) : [],
            extras.map((e) => ({ id: e.id, pattern: e.pattern, wantTotal: q.cnt(e.id) + e.short, ...(e.leave ? { leave: e.leave } : {}), ...(e.first ? { first: e.first } : {}) })),
        ),
    ], { onShelf: (id, count) => shelfSeen.set(id, count) });
    const ownedLaws = () => Math.max(0, (bank[LEGENDS_ITEMS.law] ?? 0) - (useArdyTele ? 2 : 0)) + q.cnt(LEGENDS_ITEMS.law);
    const awaitLaws = async (extras: typeof extraShort) => {
        const min = !!opts.natureWait && ownedLaws() < (opts.minLaws ?? 0), thin = opts.thinWait && !thinWaited.has(q.s.name) ? lawFloor : 0;
        if (!min && thin <= 0) return;
        const shelf = (await lookAtNpcShop(q, /^lundail$/i)).find((i) => i.id === LEGENDS_ITEMS.law)?.count ?? 0;
        const full = thin > 0 ? lundailThinWait(q.s.name, { laws: thin, shelf, maxTicks: opts.thinWait, waited: lundailWaited(q.s.name) }) : 0;
        if (full) await q.fail(`Lundail's law shelf is thin: ${shelf} on the shelf for ${thin} laws ${shelfText('laws')} (${waitRestockText(full)})`);
        if (!min) return;
        const early = extras.filter((e) => e.first || LUNDAIL_CHEAP_RUNES.has(e.id)).reduce((n, e) => n + lundailShelfCost(e.id, e.short), 0);
        const wait = lundailLawLook(q.s.name, { owned: ownedLaws(), shelf, coins: q.cnt(LEGENDS_ITEMS.coins) - early, min: opts.minLaws, maxTicks: opts.natureWait });
        if (wait) await q.fail(`Lundail's law shelf is low: ${ownedLaws()} laws of ${opts.minLaws}, ${shelf} on the shelf ${shelfText('laws')} (${waitRestockText(wait)})`);
    };
    const isWorn = (id: number) => wornIds(q).includes(id);
    const gundaiBank = selfFund ? await openGundaiBank(q) : {};
    const fireStaffId = selfFund ? SELF_FUND_FIRE_STAVES.find((id) => isWorn(id) || (gundaiBank[id] ?? 0) > 0) : undefined;
    if (selfFund && fireStaffId !== undefined) {
        await withdrawIdsChecked(q, [
            { id: fireStaffId, amount: isWorn(fireStaffId) ? 0 : 1 },
            { id: NATURE_RUNE, amount: Math.min(selfFund.heldNatures, gundaiBank[NATURE_RUNE] ?? 0) },
        ]);
        const noteReqs = selfFund.alchPlan
            .map((it) => ({ id: it.id, amount: Math.min(it.count, gundaiBank[it.id] ?? 0) }))
            .filter((r) => r.amount > 0);
        if (noteReqs.length) await withdrawManyFast(q.s as any, noteReqs, { asNote: true });
        await closeBankChecked(q);
        await equipFirstOwned(q, [fireStaffId]);
        const { heldAlchRecipe, itemMagicRecipe, runItemMagic } = await import('../bank-artisan/magic');
        const { certId } = await import('../../../core/src/obj-pack');
        let naturesBought = 0;
        let firstStock: number | undefined, stock = 0;
        let alchCasts = 0;
        const magicLvl = () => q.s.sdk.getSkill('Magic')?.baseLevel ?? 0;
        const castNatures = async () => {
            while (q.cnt(NATURE_RUNE) > 0 && magicLvl() < selfFund.toLevel) {
                const nextItem = selfFund.alchPlan.find((it) => q.cnt(it.id) > 0 || q.cnt(certId(it.id)) > 0);
                if (!nextItem) break;
                const carried = [...q.s.sdk.getInventory(), ...(q.s.sdk.getState()?.equipment ?? [])];
                const recipe = heldAlchRecipe(itemMagicRecipe('high-alch', nextItem.name), carried);
                const avail = q.cnt(nextItem.id) + q.cnt(certId(nextItem.id));
                const count = Math.min(q.cnt(NATURE_RUNE), avail);
                if (count < 1) break;
                const r = await runItemMagic(q.s, recipe, { count, cap: 1500 });
                alchCasts += r.casts;
                if (q.dialogOpen()) {
                    await q.s.direct({ type: 'closeModal', reason: 'close alch levelup' });
                    await q.waitTicks(1);
                }
                if (r.casts === 0) break;
            }
        };
        // Cast at the bank, where the account stands still: runItemMagic ends when a step moves it.
        await castNatures();
        await q.walk('to lundail cellar', [{ x: 2536, z: 4719, tol: 2 }]);
        for (let round = 0; round < 16 && naturesBought < selfFund.totalNatures && magicLvl() < selfFund.toLevel; round++) {
            for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
                await q.guard('open lundail self-fund shop');
                const keeper = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^lundail$/i.test(n.name ?? ''));
                if (!keeper) { await q.waitTicks(2); continue; }
                const tradeOp = q.opIndex(keeper, /^trade$/i);
                if (tradeOp > 0) await q.s.direct({ type: 'interactNpc', npcIndex: keeper.index, optionIndex: tradeOp, reason: 'open lundail shop' });
                else await q.talkTo(keeper);
                await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen) || q.dialogOpen(), 10);
                if (q.dialogOpen() && !q.st()?.shop?.isOpen) {
                    await q.s.direct({ type: 'closeModal', reason: 'close lundail dialog' });
                    await q.waitTicks(1);
                }
            }
            if (!q.st()?.shop?.isOpen) break;
            let boughtNow = 0;
            try {
                const shopItems = (q.st()?.shop?.shopItems ?? []) as Array<{ id: number; name: string; count: number }>;
                const natRow = shopItems.find((si) => si.id === NATURE_RUNE || /^nature rune$/i.test(si.name ?? ''));
                stock = natRow?.count ?? 0;
                firstStock ??= stock;
                // A rune or two came back during the casts: they wait with the rest.
                if (opts.natureWait && round && selfFund.totalNatures - naturesBought >= NATURE_LOOK_LEAST && thinNatureShelf(stock, selfFund.totalNatures - naturesBought)) break;
                const chunk = natRow ? lundailMaxAffordableNatures(q.cnt(995), natRow.count, selfFund.totalNatures - naturesBought) : 0;
                if (chunk > 0) {
                    const before = q.cnt(NATURE_RUNE);
                    await q.s.bot.buyFromShop(/^nature rune$/i, chunk);
                    await q.waitUntil(() => q.cnt(NATURE_RUNE) > before, 6);
                    boughtNow = q.cnt(NATURE_RUNE) - before;
                    stock -= boughtNow;
                }
            } finally {
                if (q.st()?.shop?.isOpen) {
                    await q.s.bot.closeShop();
                    await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
                }
            }
            if (boughtNow < 1) break;
            naturesBought += boughtNow;
            await castNatures();
        }
        const short = selfFund.totalNatures - naturesBought;
        const missing = magicLvl() < selfFund.toLevel && firstStock !== undefined && thinNatureShelf(stock, short) ? short : 0;
        const wait = opts.natureWait && missing >= NATURE_LOOK_LEAST
            ? restockWait(`${q.s.name}:lundail-natures`, { missing, found: firstStock!, left: Math.max(0, stock), every: LUNDAIL_RESTOCK_TICKS, maxTicks: opts.natureWait, least: NATURE_LOOK_LEAST }) : 0;
        if (wait) await q.fail(`Lundail's nature shelf is drained: found ${firstStock}, ${missing} missing after ${alchCasts} casts ${shelfText('natures')} (${waitRestockText(wait)})`);
        console.log(`LUNDAIL_SELF_FUND_ALCH ${JSON.stringify({ naturesBought, alchCasts, coins: q.cnt(995), magicLevel: magicLvl() })}`);
        await awaitLaws(extraShort.filter((e) => e.id !== NATURE_RUNE));
        await buyRunes(extraShort.filter((e) => e.id !== NATURE_RUNE));
        // Swap Staff of fire back into pack (and re-wear slash weapon if applicable) before opening Gundai's bank.
        if (slashId !== LUNDAIL_KNIFE && !isWorn(slashId) && q.has(slashId)) await equipFirstOwned(q, [slashId]);
        else if (isWorn(fireStaffId)) await unequipAll(q, { open: () => openGundaiBank(q), keep: new Set([slashId, ...wantFood.map((f) => f.id)]) });
        await openGundaiBank(q);
        await depositAllExcept(q, new Set<number>([slashId, ...wantFood.map((f) => f.id)]));
        await takeLapMeals(q, opts.laps);
        const banked = bankCounts(q.s);
        if (!opts.laps && cellarTeleportKnown(q) && CELLAR_TELEPORT.every((r) => (banked[r.id] ?? 0) >= r.amount)) await withdrawIdsChecked(q, CELLAR_TELEPORT);
        opts.onGundaiBanked?.({ bank: bankCounts(q.s), alchCasts, naturesBought });
    } else if (wants) {
        await fromBank(q, () => q.walk('to lundail cellar', [{ x: 2536, z: 4719, tol: 2 }]));
        if (opts.look) opts.look(await lookAtNpcShop(q, /^lundail$/i));
        else {
            await awaitLaws(extraShort);
            const natures = q.cnt(NATURE_RUNE);
            await buyRunes(extraShort);
            const want = extraShort.find((e) => e.id === NATURE_RUNE)?.short ?? 0, bought = q.cnt(NATURE_RUNE) - natures, found = shelfSeen.get(NATURE_RUNE);
            const held = lundailHeldWait(q.s.name, { short: want - bought, found, bought, coins: q.cnt(LEGENDS_ITEMS.coins) + (bank[LEGENDS_ITEMS.coins] ?? 0) - coinTake, maxTicks: opts.heldWait });
            // The laws come back in the same wait.
            if (held) await q.fail(`Lundail's nature shelf is drained: found ${found}, ${want - bought} missing ${shelfText('natures')} (${waitRestockText(Math.max(held, here ? 0 : lundailLawWait(ownedLaws(), opts.minLaws)))})`);
        }
        const laws = ownedLaws(), wait = here || opts.natureWait ? 0 : lundailLawWait(laws, opts.minLaws);
        if (wait) await q.fail(`Lundail's law shelf is drained: ${laws} laws of ${opts.minLaws} (${waitOfflineText(wait)})`);
        if (opts.laps) {
            // A death on the course loses what the pack holds.
            await openGundaiBank(q);
            await depositAllExcept(q, new Set<number>([slashId, ...wantFood.map((f) => f.id)]));
            await takeLapMeals(q, opts.laps);
            opts.onGundaiBanked?.({ bank: bankCounts(q.s), alchCasts: 0, naturesBought: 0 });
        }
    } else {
        opts.onGundaiBanked?.({ bank: bankCounts(q.s), alchCasts: 0, naturesBought: 0 });
    }
    await lundailWayOut(q, slashId, opts.laps, opts.guard);
}

async function acquireRuneAxe(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    const pickId = bestPick(bank, q);
    await withdrawIdsChecked(q, [
        { id: pickId, amount: 1 },
        { id: LEGENDS_ITEMS.hammer, amount: 1 },
        ...(bank[LEGENDS_ITEMS.coal] ? [{ id: LEGENDS_ITEMS.coal, amount: Math.min(8, bank[LEGENDS_ITEMS.coal]!) }] : []),
        ...(bank[LEGENDS_ITEMS.nature] ? [{ id: LEGENDS_ITEMS.nature, amount: Math.min(4, bank[LEGENDS_ITEMS.nature]!) }] : []),
        ...(bank[LEGENDS_ITEMS.staffOfFire] ? [{ id: LEGENDS_ITEMS.staffOfFire, amount: 1 }] : [{ id: LEGENDS_ITEMS.fire, amount: Math.min(12, bank[LEGENDS_ITEMS.fire] ?? 0) }]),
    ]);
    await closeBankChecked(q);
    if (q.has(LEGENDS_ITEMS.staffOfFire)) await equipFirstOwned(q, [LEGENDS_ITEMS.staffOfFire]);
    await q.travel('to heroes door', { x: 2903, z: 3510, tol: 1 });
    for (let i = 0; i < 6 && x(q) > 2902; i++) {
        const hd = q.findLoc((l: any) => (l.id === 2624 || l.id === 2625) && l.x === 2902);
        if (hd) await q.opLoc(hd, 1);
        await q.waitUntil(() => x(q) <= 2901 || q.dialogOpen(), 8);
        await shutDialog(q);
    }
    await q.walk('to heroes ladder', [{ x: 2893, z: 3507, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) < 9000; i++) {
        const lad = q.findLoc((l: any) => l.id === 1754 || (/ladder/i.test(l.name ?? '') && l.x === 2892 && l.z === 3507));
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => z(q) > 9000, 8);
    }
    await q.walk('to heroes runite', [{ x: 2905, z: 9912, tol: 2 }, { x: 2937, z: 9910, tol: 2 }, { x: 2939, z: 9883, tol: 1 }]);
    const runiteFilter = (l: any) => (l.id === 2106 || l.id === 2107) && l.x >= 2936 && l.x <= 2942;
    await mineRockUntil(q, 'mine coal', (l: any) => (l.id === 2096 || l.id === 2097) && l.x >= 2938 && l.z >= 9888, LEGENDS_ITEMS.coal, () => q.cnt(LEGENDS_ITEMS.coal) >= 8, 260);
    await mineRockUntil(q, 'mine runite', runiteFilter, LEGENDS_ITEMS.runiteOre, () => q.has(LEGENDS_ITEMS.runiteOre), 1800);
    const shComp = componentId('magic:superheat_item');
    for (let i = 0; i < 4 && !q.has(LEGENDS_ITEMS.runiteBar); i++) {
        const slot = q.slot(LEGENDS_ITEMS.runiteOre);
        if (slot === undefined) break;
        await q.s.direct({ type: 'spellOnItem', slot, spellComponent: shComp, reason: 'SDK superheat' });
        await q.waitUntil(() => q.has(LEGENDS_ITEMS.runiteBar), 6);
    }
    await q.walk('to heroes ladder up', [{ x: 2937, z: 9910, tol: 2 }, { x: 2905, z: 9912, tol: 2 }, { x: 2893, z: 9907, tol: 1 }]);
    for (let i = 0; i < 6 && z(q) > 9000; i++) {
        const lad = q.findLoc((l: any) => l.id === 1757 || (/ladder/i.test(l.name ?? '') && l.x === 2892 && l.z === 9907));
        if (lad) await q.opLoc(lad, 1);
        await q.waitUntil(() => z(q) < 9000, 8);
    }
    await q.travel('to dorics anvil', { x: 2950, z: 3451, tol: 2 });
    const recipe = smithRecipe(LEGENDS_ITEMS.axe);
    for (let i = 0; i < 4 && !q.has(LEGENDS_ITEMS.axe); i++) {
        const anvil = q.findLoc((l: any) => /anvil/i.test(l.name ?? '') && Math.abs(l.x - 2950) <= 3);
        const barSlot = q.slot(LEGENDS_ITEMS.runiteBar);
        if (!anvil || barSlot === undefined) break;
        await q.s.sdk.sendUseItemOnLoc(barSlot, anvil.x, anvil.z, anvil.id);
        await q.waitUntil(() => q.st()?.modalInterface === SMITHING_INTERFACE, 8);
        if (q.st()?.modalInterface === SMITHING_INTERFACE) {
            await q.s.sdk.sendClickComponentWithOption(recipe.component, 1, recipe.slot);
            await q.waitUntil(() => q.has(LEGENDS_ITEMS.axe), 8);
        }
    }
    if (!q.has(LEGENDS_ITEMS.axe)) await q.fail('failed smithing Rune axe');
}

async function acquireGoldBars(q: QuestPrepHandle, bank: Readonly<Record<number, number>>, wantBars: number): Promise<void> {
    const pickId = bestPick(bank, q);
    await withdrawIdsChecked(q, [
        { id: pickId, amount: 1 },
        ...(bank[LEGENDS_ITEMS.goldsmithGauntlets] ? [{ id: LEGENDS_ITEMS.goldsmithGauntlets, amount: 1 }] : []),
    ]);
    await closeBankChecked(q);
    await equipFirstOwned(q, [LEGENDS_ITEMS.goldsmithGauntlets]);
    await q.travel('to al kharid gold', { x: 3294, z: 3287, tol: 3 });
    await mineRockUntil(
        q,
        'mine gold ore',
        (l: any) => l.id === 2098 || l.id === 2099,
        LEGENDS_ITEMS.goldOre,
        () => q.cnt(LEGENDS_ITEMS.goldOre) >= wantBars,
        240,
    );
    await q.walk('to al kharid furnace', [{ x: 3274, z: 3186, tol: 2 }]);
    const furn = () => q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3276, z: 3186 };
    for (let s = 0; s < 12 && q.has(LEGENDS_ITEMS.goldOre) && q.cnt(LEGENDS_ITEMS.bar) < wantBars; s++) {
        const b0 = q.cnt(LEGENDS_ITEMS.bar);
        await q.useOnLoc(LEGENDS_ITEMS.goldOre, furn());
        await q.waitUntil(() => q.cnt(LEGENDS_ITEMS.bar) > b0 || !q.has(LEGENDS_ITEMS.goldOre), 10);
    }
}

async function ensureGlassPipeHeld(q: QuestPrepHandle): Promise<void> {
    if (q.has(LEGENDS_ITEMS.glassPipe)) return;
    await q.travel('to glass pipe cottage', { x: 2649, z: 3448, tol: 1 });
    for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) < 3450; i++) {
        const door = q.findLoc((l: any) => l.x === 2649 && l.z === 3449 && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
        if (!door) break;
        await q.opLoc(door, q.opIndex(door, /^open$/i));
        await q.waitTicks(2);
    }
    await q.walk('inside glass pipe cottage', [{ x: 2651, z: 3454, tol: 1 }]);
    const deadline = q.s.tick() + 80;
    while (!q.has(LEGENDS_ITEMS.glassPipe) && q.s.tick() < deadline) {
        await q.guard('pickup glassblowing pipe');
        const g = (q.st()?.groundItems ?? []).find((it: any) => it.id === LEGENDS_ITEMS.glassPipe);
        if (g) {
            await q.s.bot.pickupItem(g);
            await q.waitUntil(() => q.has(LEGENDS_ITEMS.glassPipe), 8);
        } else {
            await q.waitTicks(2);
        }
    }
    for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) >= 3450; i++) {
        const door = q.findLoc((l: any) => l.x === 2649 && l.z === 3449 && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
        if (door) {
            await q.opLoc(door, q.opIndex(door, /^open$/i));
            await q.waitTicks(2);
        }
        await q.walk('exit glass pipe cottage', [{ x: 2649, z: 3448, tol: 1 }]).catch(() => undefined);
    }
    if (!q.has(LEGENDS_ITEMS.glassPipe)) await q.fail('failed acquiring Glassblowing pipe');
}

export async function acquireUnpoweredOrb(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<void> {
    if ((bank[LEGENDS_ITEMS.moltenGlass] ?? 0) > 0) {
        await withdrawIdsChecked(q, [
            ...(bank[LEGENDS_ITEMS.glassPipe] ? [{ id: LEGENDS_ITEMS.glassPipe, amount: 1 }] : []),
            { id: LEGENDS_ITEMS.moltenGlass, amount: 1 },
        ]);
        await closeBankChecked(q);
        await ensureGlassPipeHeld(q);
    } else {
        // Entrana forbids all weapons and armour in both worn and inventory (monk_of_entrana.rs2:26-53).
        // Deposit pack first (freeing slots to unequip), then unequip and deposit any worn gear while
        // still at the bank instead of unequipping into the pack after closing the bank.
        await depositAllExcept(q, new Set());
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        await withdrawIdsChecked(q, [
            ...(bank[LEGENDS_ITEMS.glassPipe] ? [{ id: LEGENDS_ITEMS.glassPipe, amount: 1 }] : []),
            ...(bank[LEGENDS_ITEMS.sodaAsh] ? [{ id: LEGENDS_ITEMS.sodaAsh, amount: 1 }] : []),
            ...(bank[LEGENDS_ITEMS.bucketSand]
                ? [{ id: LEGENDS_ITEMS.bucketSand, amount: 1 }]
                : bank[LEGENDS_ITEMS.bucket]
                    ? [{ id: LEGENDS_ITEMS.bucket, amount: 1 }]
                    : []),
            ...(bank[LEGENDS_ITEMS.coins] ? [{ id: LEGENDS_ITEMS.coins, amount: Math.min(100, bank[LEGENDS_ITEMS.coins]!) }] : []),
        ]);
        if (!q.has(LEGENDS_ITEMS.bucketSand) || !q.has(LEGENDS_ITEMS.sodaAsh) || !q.has(LEGENDS_ITEMS.glassPipe)) {
            if (!q.has(LEGENDS_ITEMS.bucketSand) && !q.has(LEGENDS_ITEMS.bucket)) {
                await fromBank(q, () => q.travel('to lumbridge bucket', { x: 3212, z: 3246, tol: 2 }));
                await buyFromNpcShop(q, /^shop keeper$/i, [{ id: LEGENDS_ITEMS.bucket, pattern: /^bucket$/i, wantTotal: 1 }]);
            }
            // Entrana holds sandpit, seaweed spawns, range, and a glassblowing pipe spawn in one small loop.
            if (x(q) >= 3240 && z(q) >= 3140 && z(q) <= 3210) {
                // Direct Al Kharid -> Lumbridge -> Draynor -> Port Sarim walk avoids the Kar-Hewo glider detour.
                await fromBank(q, () => q.walk('to port sarim monk', [
                    { x: 3259, z: 3228, tol: 3 },
                    { x: 3233, z: 3228, tol: 3 },
                    { x: 3180, z: 3244, tol: 3 },
                    { x: 3106, z: 3250, tol: 3 },
                    { x: 3046, z: 3236, tol: 1 },
                ]));
            } else {
                await fromBank(q, () => q.travel('to port sarim monk', { x: 3046, z: 3236, tol: 1 }));
            }
            const outSail = await sail(q.s, {
                npc: /^monk of entrana$/i,
                choices: [/^yes, okay/i],
                deck: { x: 2834, z: 3331 },
                attempts: 2,
                converseTicks: 80,
                deadline: q.s.tick() + 200,
            });
            if (!outSail.ok) await q.fail(`entrana outward sail failed: ${outSail.detail ?? 'unknown'}`);
            const outLand = await disembark(q.s, { deadline: q.s.tick() + 80 });
            if (!outLand.ok) await q.fail(`entrana outward disembark failed: ${outLand.detail ?? 'unknown'}`);
            if (!q.has(LEGENDS_ITEMS.bucketSand)) {
                await q.walk('to entrana sandpit', [{ x: 2815, z: 3341, tol: 1 }]);
                for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.bucketSand); k++) {
                    const pit = q.findLoc((l: any) => l.id === 2645 || /sand\s*pit/i.test(l.name ?? ''));
                    if (pit) await q.useOnLoc(LEGENDS_ITEMS.bucket, pit);
                    await q.waitUntil(() => q.has(LEGENDS_ITEMS.bucketSand), 8);
                }
            }
            for (let attempt = 0; attempt < 2 && !q.has(LEGENDS_ITEMS.sodaAsh); attempt++) {
                await pickupGroundItem(q, 'entrana seaweed', LEGENDS_ITEMS.seaweed, { x: 2810, z: 3386, tol: 3 }, 1, 140);
                if (!q.has(LEGENDS_ITEMS.glassPipe)) {
                    await pickupGroundItem(q, 'entrana glass pipe', LEGENDS_ITEMS.glassPipe, { x: 2822, z: 3355, tol: 2 }, 1, 100);
                }
                await q.walk('to entrana range', [{ x: 2821, z: 3351, tol: 1 }]);
                for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.sodaAsh) && q.has(LEGENDS_ITEMS.seaweed); k++) {
                    const rng = q.findLoc((l: any) => l.id === 2728 || /range/i.test(l.name ?? ''));
                    if (rng) await q.useOnLoc(LEGENDS_ITEMS.seaweed, rng);
                    await q.waitUntil(() => q.has(LEGENDS_ITEMS.sodaAsh) || !q.has(LEGENDS_ITEMS.seaweed), 8);
                }
            }
            if (!q.has(LEGENDS_ITEMS.glassPipe)) {
                await pickupGroundItem(q, 'entrana glass pipe', LEGENDS_ITEMS.glassPipe, { x: 2822, z: 3355, tol: 2 }, 1, 100);
            }
            await q.walk('to entrana return monk', [{ x: 2830, z: 3335, tol: 1 }]);
            const retSail = await sail(q.s, {
                npc: /^monk of entrana$/i,
                choices: [/^yes, i'm ready/i],
                deck: { x: 3048, z: 3231 },
                attempts: 2,
                converseTicks: 80,
                deadline: q.s.tick() + 200,
            });
            if (!retSail.ok) await q.fail(`entrana return sail failed: ${retSail.detail ?? 'unknown'}`);
            const retLand = await disembark(q.s, { deadline: q.s.tick() + 80 });
            if (!retLand.ok) await q.fail(`entrana return disembark failed: ${retLand.detail ?? 'unknown'}`);
        }
        await fromBank(q, () => q.travel('to falador furnace', { x: 2974, z: 3369, tol: 2 }));
        for (let k = 0; k < 6 && !q.has(LEGENDS_ITEMS.moltenGlass); k++) {
            const fur = q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 2781, x: 2975, z: 3368 };
            await q.useOnLoc(LEGENDS_ITEMS.sodaAsh, fur);
            await q.waitUntil(() => q.has(LEGENDS_ITEMS.moltenGlass), 10);
        }
    }
    const blown = await makeFromMenu(
        q.s, componentId(glassMenu('stafforb')),
        async () => q.useOnItem(LEGENDS_ITEMS.glassPipe, LEGENDS_ITEMS.moltenGlass), () => q.has(LEGENDS_ITEMS.orb),
    );
    if (!blown) await q.fail('failed crafting Unpowered orb');
}

// The tile beside each Shilo gem rock from which the next openings are 1 or 2 steps away, and the middle of the site for
// the time before the first rock came back.
const SHILO_GEM_STANDS: Readonly<Record<string, { x: number; z: number }>> = {
    '2820,2998': { x: 2820, z: 2999 }, '2821,2998': { x: 2821, z: 2999 }, '2821,3000': { x: 2821, z: 2999 },
    '2823,2999': { x: 2822, z: 2999 }, '2823,3002': { x: 2823, z: 3001 },
    '2825,3001': { x: 2824, z: 3001 }, '2825,3003': { x: 2825, z: 3002 },
};
const SHILO_GEM_MIDDLE = { x: 2823, z: 3000 };
/** Ticks before a known opening that are too few to cut a gem or drop extras first. */
const GEM_OPENING_LEAD = 4;
/** The ticks without a gem beside another player after which the mining goes on logged out, without the knife kit. */
export const SHILO_GEM_RIVAL_TICKS = 40;
/** The first look at the gem rate with the knife kit: one respawn round of the 7 rocks. */
export const SHILO_GEM_ROUND_TICKS = 150;
/** The most ticks for each gem at which the race with the knife kit goes on. */
export const SHILO_GEM_RACE_TICKS = 75;

/**
 * Whether the mining beside other players goes on logged out. A gem rock gives a gem on 27.7% of the rolls at Mining 99,
 * and a pickaxe alone rolls first 4 ticks after the rock opens. With the knife kit the first roll comes 1 tick after, so
 * the race against two players gives a gem in about 42 ticks. Two players stood at the live rocks in each look of an hour.
 */
export const shiloGemsLeave = (o: { knifeKit: boolean; dry: number; elapsed: number; gems: number }): boolean => o.knifeKit
    ? o.elapsed >= SHILO_GEM_ROUND_TICKS && o.elapsed > SHILO_GEM_RACE_TICKS * o.gems
    : o.dry >= SHILO_GEM_RIVAL_TICKS;
/**
 * The logged-out wait. With the knife kit it is the full respawn delay of a gem rock, so the rerun finds all 7 rocks up.
 * Without the kit a rerun beside players gives almost no gem and costs its login and a bank trip, so the wait is long.
 */
const SHILO_GEM_OFFLINE_TICKS = { kit: SPOT_SITES['shilo-gems'].respawnTicks, noKit: OFFLINE_WAIT_MAX_TICKS } as const;

/**
 * The failure that ends the mining when another player takes the rocks. The runner waits logged out while a player stands
 * at the site (site=), then the quest goes on. Live HaggisAgain mined 4 gems in 846 ticks beside two players, and one gem
 * in 26 is a ruby. With no other player, 7 rocks give a gem in about 21 ticks.
 */
export const shiloGemRivalError = (players: readonly string[], knifeKit: boolean): string =>
    `legends-prep shilo gem rocks taken by ${players.join(',')} ${waitOfflineText(SHILO_GEM_OFFLINE_TICKS[knifeKit ? 'kit' : 'noKit'])} ${CONTESTED_WORD} ${siteToken('shilo-gems')}`;

/** The most relogs of one mining visit: 7 rocks a round and one ruby in 26 gems leave 1 visit in 300 without it. */
export const SHILO_GEM_MAX_RELOGS = 20;
/**
 * The ticks without a gem after which a visit that has no relog left ends. Other players leave a rock now and then, so the
 * mining goes on logged in until then. It stays below the stall limit of the quests (450), which ends the step for good.
 */
export const SHILO_GEM_DRY_TICKS = 380;
/** The visits in a row without one gem after which the rocks no longer count as a source. */
export const SHILO_GEM_EMPTY_VISITS = 6;
/** The visits in a row without a gem and with nobody in view, by account. A mined gem ends the count. */
const emptyGemVisits = new Map<string, number>();

/** Whether each missing gem can come from the Ardougne Gem Merchant. No shop sells an opal, a jade or a topaz. */
export const shiloGemsBuyable = (missing: readonly number[], soldOut: (cutId: number) => boolean): boolean =>
    missing.every((id) => LEGENDS_ARDY_GEM_SHOP_ITEMS.some((g) => g.cutId === id) && !soldOut(id));

/**
 * The failure that ends a visit to empty rocks with nobody in view: other players take them between two looks. The runner
 * waits logged out, and the quest starts again as after a lost race. After SHILO_GEM_EMPTY_VISITS visits the next start
 * buys the gems (gemsBeforeBowl). When no shop has them, the result asks for no wait and names the cause.
 */
export function shiloGemsEmptyError(visits: number, missing: readonly number[], buyable: boolean): string {
    const why = `legends-prep shilo gem rocks empty in ${visits} visits with no player in view, missing gems ${missing.join(',')}`;
    if (visits > SHILO_GEM_EMPTY_VISITS || (visits === SHILO_GEM_EMPTY_VISITS && !buyable)) return `${why}, and no shop to buy them. Wait logged out, then give the job a new repair mark (--retry-repeat): the count starts again with the runner`;
    return `${why} ${waitOfflineText(SHILO_GEM_OFFLINE_TICKS.noKit)} ${CONTESTED_WORD} ${siteToken('shilo-gems')}`;
}

/**
 * Mines and cuts the missing gems. With no other player at the site, each wait for the 7 rocks is logged out (relogWait of
 * the handle), so all rocks are up at the next login. `relogs` counts those waits.
 */
export async function mineAndCutShiloGems(
    q: QuestPrepHandle,
    missingCutIds: readonly number[],
    pickId: number,
    relogs = 0,
): Promise<void> {
    if (!missingCutIds.length) return;
    const missing = new Set(missingCutIds);
    const cutPresent = async () => {
        for (const [cutId, uncutId] of LEGENDS_GEM_PAIRS) {
            if (missing.has(cutId) && !q.has(cutId) && q.has(uncutId)) {
                const u0 = q.cnt(uncutId);
                await q.useOnItem(LEGENDS_ITEMS.chisel, uncutId);
                await q.waitUntil(() => q.cnt(uncutId) < u0, 6);
            }
        }
    };
    await cutPresent();
    if (missingCutIds.every((id) => q.has(id))) return;
    if (!relogs) await q.walk('to shilo gem rocks', [{ x: 2825, z: 2997, tol: 3 }]);
    const fletchLevel = q.s.sdk.getSkill?.('Fletching')?.baseLevel ?? 1;
    let nextCutTick = q.s.tick(), idleCutAt = -SWING_TICKS;
    const siteTick = q.s.tick();
    let gemXp = q.s.sdk.getSkillXp?.('mining') ?? 0, gemTick = siteTick, gems = 0;
    const box = RESOURCE_SITES['shilo-gems'];
    const rivals = (): string[] => (q.st()?.nearbyPlayers ?? [])
        .map((p: any) => ({ name: String(p.name), x: p.worldX ?? p.x, z: p.worldZ ?? p.z }))
        .filter((p: { x: number; z: number }) => p.x >= box.minX && p.x <= box.maxX && p.z >= box.minZ && p.z <= box.maxZ)
        .map((p: { name: string }) => p.name);
    const cycle = rockCycle();
    const look = () => cycle.observe((q.st()?.nearbyLocs ?? []).filter((l: any) => l.id === 2111), q.s.tick());
    const stopLook = q.s.onTick?.(look);
    const gemsHeld = () => LEGENDS_GEM_PAIRS.every(([cutId, uncutId]) => !missing.has(cutId) || q.has(cutId) || q.has(uncutId));
    const rocksUp = () => (q.st()?.nearbyLocs ?? []).some((l: any) => l.id === 2111);
    const dropExtras = async () => {
        const resetLog = findKnifeResetLog(q.inv(), fletchLevel);
        const keepLogSlot = resetLog ? q.inv().find((it) => it.id === resetLog.id)?.slot : undefined;
        const dropSlots = shiloGemExtraDropSlots(q.inv(), missing, pickId, keepLogSlot);
        if (dropSlots.length > 0) {
            await dropSlotsBurst((a) => q.s.direct(a), dropSlots, {
                perTick: USER_EVENT_CAP,
                step: () => q.waitTicks(1),
                reason: 'drop extra gem',
            });
            await q.waitTicks(1);
        }
        if (q.inv().length >= 28) {
            const extra = q.inv().find(
                (it) =>
                    it.id !== pickId
                    && it.id !== LEGENDS_ITEMS.chisel
                    && it.id !== KNIFE
                    && (keepLogSlot === undefined || it.slot !== keepLogSlot)
                    && !missing.has(it.id),
            );
            if (extra) {
                await q.s.direct({ type: 'dropItem', slot: extra.slot, reason: 'make gem space' });
                await q.waitTicks(1);
            }
        }
    };
    let canRelog = relogs < SHILO_GEM_MAX_RELOGS, relogged = false;
    try { while (missingCutIds.some((id) => !q.has(id))) {
        await q.guard('shilo gem rocks');
        await shutDialog(q);
        look();
        // A gem is cut, and extras are dropped, between two openings: a rock is up for about 4 ticks.
        const opening = cycle.next(q.s.tick());
        const calm = !rocksUp() && (!opening || opening.due - q.s.tick() > GEM_OPENING_LEAD);
        if (calm || gemsHeld()) await cutPresent();
        if (missingCutIds.every((id) => q.has(id))) break;
        const xpNow = q.s.sdk.getSkillXp?.('mining') ?? 0;
        if (xpNow > gemXp) { gemXp = xpNow; gemTick = q.s.tick(); gems++; emptyGemVisits.delete(q.s.name); }
        const race = { knifeKit: Boolean(findKnifeResetLog(q.inv(), fletchLevel)), dry: q.s.tick() - gemTick, elapsed: q.s.tick() - siteTick, gems };
        if (!rocksUp() && shiloGemsLeave(race)) {
            const others = rivals();
            if (others.length) {
                console.log(`LEGENDS_GEM_RACE ${JSON.stringify({ ...race, others })}`);
                await q.fail(shiloGemRivalError(others, race.knifeKit));
            }
        }
        if (canRelog && !rocksUp() && !rivals().length) {
            // The rock that went down last is the last one back. A wait logged out costs no board tick.
            relogged = await q.relogWait?.('shilo gem rocks', SHILO_GEM_OFFLINE_TICKS.kit + RESPAWN_MARGIN_TICKS) ?? false;
            if (relogged) break;
            canRelog = false;
        }
        if (!rocksUp() && !rivals().length && race.dry >= SHILO_GEM_DRY_TICKS) {
            const visits = (emptyGemVisits.get(q.s.name) ?? 0) + 1, left = missingCutIds.filter((id) => !q.has(id));
            emptyGemVisits.set(q.s.name, visits);
            console.log(`LEGENDS_GEM_EMPTY ${JSON.stringify({ visits, relogs, dry: race.dry, missing: left })}`);
            await q.fail(shiloGemsEmptyError(visits, left, shiloGemsBuyable(left, gemSoldOut(q))));
        }
        if (q.inv().length >= 25 || (calm && q.inv().length >= 20)) await dropExtras();
        const pos = q.pos();
        const px = pos?.worldX ?? 0;
        const pz = pos?.worldZ ?? 0;
        const r = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => l.id === 2111)
            .sort((a: any, b: any) => {
                const reachDiff = Number(b.reachable !== false) - Number(a.reachable !== false);
                if (reachDiff !== 0) return reachDiff;
                const aBeside = Math.abs(px - a.x) + Math.abs(pz - a.z) === 1 ? 1 : 0;
                const bBeside = Math.abs(px - b.x) + Math.abs(pz - b.z) === 1 ? 1 : 0;
                if (bBeside !== aBeside) return bBeside - aBeside;
                return (a.distance ?? 99) - (b.distance ?? 99);
            })[0];
        if (r) {
            const before = q.inv().length;
            const beforeXp = q.s.sdk.getSkillXp?.('mining') ?? 0;
            const rockUp = () => Boolean(q.findLoc((l: any) => l.id === 2111 && l.x === r.x && l.z === r.z));
            const gained = () => q.inv().length > before || (q.s.sdk.getSkillXp?.('mining') ?? 0) > beforeXp;
            if (findKnifeResetLog(q.inv(), fletchLevel)) {
                // Gem rocks share @mining_firstswing/@mining_continue %action_delay (mining.rs2:14-15, 76-86, 235-271),
                // so knife-reset cuts Bronze pickaxe roll cadence from 8t -> 3t.
                for (let c = 0; c < 8 && !gained() && rockUp(); c++) {
                    const resetLog = findKnifeResetLog(q.inv(), fletchLevel);
                    if (!resetLog) break;
                    const sentTick = q.s.tick();
                    const batch: any[] = [];
                    if (q.dialogOpen()) batch.push({ type: 'closeModal', reason: 'SDK' });
                    if (sentTick >= nextCutTick) {
                        const cut = knifeCut(q.inv(), componentId(resetLog.menu), resetLog.id);
                        if (cut) {
                            for (const a of cut) batch.push({ ...a, reason: 'SDK' });
                            nextCutTick = sentTick + SWING_TICKS;
                        }
                    }
                    batch.push({ type: 'interactLoc', x: r.x, z: r.z, locId: r.id, optionIndex: 1, reason: 'SDK' });
                    await Promise.all(batch.map((a) => q.s.direct(a)));
                    await q.waitUntil(() => gained() || !rockUp() || (q.s.tick() > sentTick && q.dialogOpen()), Math.max(1, nextCutTick - sentTick));
                    if (q.s.tick() > sentTick && q.dialogOpen()) break;
                }
            } else {
                await q.opLoc(r, 1);
                await q.waitUntil(() => gained() || q.dialogOpen() || !rockUp(), 24);
            }
        } else {
            // Beside the next rock, with the cut counting, the first roll lands on the tick the rock opens.
            const now = q.s.tick(), next = cycle.next(now);
            const stand = (next && SHILO_GEM_STANDS[`${next.x},${next.z}`]) ?? SHILO_GEM_MIDDLE;
            const resetLog = findKnifeResetLog(q.inv(), fletchLevel);
            const batch: any[] = [];
            if (resetLog && idleCutDue(now, nextCutTick - SWING_TICKS, next?.due)) {
                batch.push(...(knifeCut(q.inv(), componentId(resetLog.menu), resetLog.id) ?? []));
                nextCutTick = now + SWING_TICKS;
                idleCutAt = now;
            } else if (now === idleCutAt + 1) {
                // The cut must not finish: it would spend the log. Closing drops it and keeps its action delay.
                batch.push({ type: 'closeModal' });
            }
            if (px !== stand.x || pz !== stand.z) batch.push({ type: 'walkTo', x: stand.x, z: stand.z, running: true });
            await Promise.all(batch.map((a) => q.s.direct({ ...a, reason: 'SDK' })));
            await q.waitTicks(1);
        }
    } } finally { stopLook?.(); }
    if (relogged) await mineAndCutShiloGems(q, missingCutIds, pickId, relogs + 1);
}

const SNAPE_SPAWNS = [
    { x: 2906, z: 3297 },
    { x: 2907, z: 3295 },
    { x: 2917, z: 3274 },
] as const;

export interface CampBox { x0: number; x1: number; z0: number; z1: number }
export function inCampBox(b: CampBox, p: { x: number; z: number }): boolean {
    return p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1;
}

export interface DropCamp { label: string; npc: RegExp; npcBox: CampBox; lootBox: CampBox; home: { x: number; z: number } }

const ardyDruidCamp = (label: string): DropCamp => ({
    label: `${label} druid`,
    npc: /^chaos druid$/i,
    npcBox: { x0: 2560, x1: 2564, z0: 3354, z1: 3359 },
    lootBox: { x0: 2559, x1: 2565, z0: 3353, z1: 3360 },
    home: ARDY_DRUID_STAND,
});

// Asgarnian Ice Dungeon: 11 ice warrior spawns (2 Law runes on 7 of 128 kills, drop tables/ice_warrior.rs2) and 3 ice
// giants (3 Law runes on 3 of 128, ice_giant.rs2). Chaos druids give 2 Law runes on 1 of 128 (druid.rs2).
export const ICE_DUNGEON_CAMP: DropCamp = {
    label: 'ice dungeon law',
    npc: /^ice (warrior|giant)$/i,
    npcBox: { x0: 3040, x1: 3068, z0: 9560, z1: 9595 },
    lootBox: { x0: 3040, x1: 3068, z0: 9560, z1: 9595 },
    home: { x: 3053, z: 9576 },
};

// Up to 4 food and the best combat gear for a drop camp; the lockpick comes along for the Yanille trip.
async function campKit(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    opts: { allowTeleportRunes?: boolean } = {},
): Promise<void> {
    const foodWithdraw = mealsToTake(bank0, Infinity, 4);
    const needLockpick = (bank0[LEGENDS_ITEMS.lockpick] ?? 0) > 0 && !q.has(LEGENDS_ITEMS.lockpick);
    const teleRunes = opts.allowTeleportRunes ? campKitTeleportRunes(bank0) : [];
    await withdrawIdsChecked(q, [
        ...foodWithdraw,
        ...(needLockpick ? [{ id: LEGENDS_ITEMS.lockpick, amount: 1 }] : []),
        ...teleRunes,
    ]);
    await equipBestCombatGear(q, bank0);
}

// The client's combatCycle can outlive the target. Preserve a real fight,
// including an incoming attacker, but do not wait for the hit bar to expire.
// `refused` is the NPC whose attack the server refused: the account still faces it, and another player's hits on it keep
// the facing in the state (StateCollector.ts: "a recent hit on the target"), but that fight is not the account's.
export function campFightActive(st: ReturnType<QuestPrepHandle['st']>, last: number | undefined, self: number | undefined, refused?: number) {
    const alive = (n: any) => n.hp !== 0;
    const combat = st?.player?.combat;
    const npcs = st?.nearbyNpcs;
    if (npcs?.some((n: any) => alive(n) && isNpcTargetingMe(st, n, self))) return true;
    if (!combat?.inCombat) return false;
    if (refused !== undefined && combat.targetType === 'npc' && combat.targetIndex === refused) return false;
    if (last === undefined || !npcs || combat.targetType === 'player') return true;
    if (combat.targetType === 'npc' && combat.targetIndex !== last &&
        npcs.some((n: any) => n.index === combat.targetIndex && alive(n))) return true;
    return !combatTargetFinished(st, last, self, 0).dead;
}

// Picking up a drop clears our attack without clearing the attacker's target. While the account has no target of its own,
// a camp druid that targets the account is the fight to go on with, our last target first: the account does not strike
// back by itself, so a wait for that fight has no end.
export function interruptedCampTarget(st: ReturnType<QuestPrepHandle['st']>, camp: DropCamp,
    last: number | undefined, self: number | undefined, now: number, retryAt: ReadonlyMap<number, number>) {
    if (st?.player?.combat?.targetType !== 'none') return;
    const onUs = (st.nearbyNpcs ?? []).filter((n: any) => n.hp !== 0 && n.reachable !== false && (retryAt.get(n.index) ?? 0) <= now &&
        camp.npc.test(n.name ?? '') && inCampBox(camp.npcBox, n) && isNpcTargetingMe(st, n, self));
    return onUs.find((n: any) => n.index === last) ?? onUs[0];
}

/** The free pack slots that a camp keeps from spare herbs: the wanted drops, the worn gear that unequipAll takes off before the bank, and two for the trip on. */
export const campReservedSlots = (wantedDrops: number, wornItems: number) => Math.max(0, wantedDrops) + wornItems + 2;

export type CampEnd = 'done' | 'deadline' | CampLeave;

/** The camp fights with the weapon. The runes for the cave wall stay in the pack: the quest attack casts a strike when the
 *  pack holds its runes. */
async function farmCampDrops(...args: Parameters<typeof runCampDrops>): Promise<CampEnd> {
    const [q] = args, kept = q.keptForQuest?.();
    q.keepForQuest?.(LEGENDS_RUNE_WALL);
    try {
        return await runCampDrops(...args);
    } finally {
        q.keepForQuest?.(kept);
    }
}

/**
 * Kills camp NPCs and loots the listed drops until wantCount are held or the deadline passes. A refused attack ("Someone
 * else is fighting that.") blocks the clicked NPC (druid-loop-steps.ts druidRefusalStep). When campLeaveReason gives a
 * reason that `leave` accepts, the camp ends with that reason, before the live watch sees an idle stall.
 */
async function runCampDrops(
    q: QuestPrepHandle,
    camp: DropCamp,
    dropIds: readonly number[],
    wantCount: number,
    deadlineTicks: number,
    leave: (reason: CampLeave) => boolean = () => false,
): Promise<CampEnd> {
    const dropSet = new Set(dropIds);
    const heldDrops = () => dropIds.reduce((n, id) => n + q.cnt(id), 0);
    const siteStartTick = q.s.tick();
    const deadline = siteStartTick + deadlineTicks;
    const failedLootUntil = new Map<string, number>();
    const retryAt = new Map<number, number>();
    let lastTarget: number | undefined;
    let clicked: number | undefined;
    let refusedTarget: number | undefined;
    let lastProgressTick = siteStartTick;
    let progressXp = q.xp('Hitpoints');
    let refusals = 0;
    let underAttackUntil = 0;
    let msgCursor = messageCursor(q.st()?.gameMessages ?? []);
    // The longest gap with no progress: the margin of CAMP_IDLE_LEAVE_TICKS at a site with no other player.
    let maxIdleTicks = 0;
    // Site ticks by loop branch, so a live log shows where the camp's ticks go: fight (our fight or an attacker's),
    // attack (a click and its 2-tick wait, refused or not), window (our combat window refuses other targets), empty (no
    // free druid in the box), loot and other (guard, dialog).
    const spent = { fight: 0, attack: 0, window: 0, empty: 0, loot: 0, other: 0 };
    let phase: keyof typeof spent = 'other';
    let phaseTick = siteStartTick;
    let kills = 0;
    let clickTick = -1;
    let clickXp = progressXp;
    let killedClick = -1;
    let spareHerbs = 0;
    const stats = () => ({ kills, refusals, held: heldDrops(), spareHerbs, spent });
    const end = (e: CampEnd): CampEnd => {
        spent[phase] += q.s.tick() - phaseTick;
        phaseTick = q.s.tick();
        console.log('LEGENDS_CAMP_END ' + JSON.stringify({ camp: camp.label, end: e, siteTicks: q.s.tick() - siteStartTick, maxIdleTicks, ...stats() }));
        return e;
    };
    for (;;) {
        spent[phase] += q.s.tick() - phaseTick;
        phaseTick = q.s.tick();
        phase = 'other';
        maxIdleTicks = Math.max(maxIdleTicks, q.s.tick() - lastProgressTick);
        if (heldDrops() >= wantCount) return end('done');
        if (q.s.tick() >= deadline) return end('deadline');
        await q.guard(`${camp.label} camp`);
        if (q.dialogOpen()) await shutDialog(q);
        const xpNow = q.xp('Hitpoints');
        if (xpNow > progressXp) {
            progressXp = xpNow;
            lastProgressTick = q.s.tick();
        }
        const msgState = q.st();
        for (const m of msgState?.gameMessages ?? []) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c <= msgCursor) continue;
            msgCursor = c;
            const refusal = classifyDruidRefusal(m.text);
            if (!refusal || clicked === undefined) continue;
            if (refusal === 'contested') refusals++;
            const self = resolveSelfSlot(msgState, q.s.client);
            const hitBy = (msgState?.nearbyNpcs ?? []).find((n: any) => n.index !== clicked && n.hp !== 0 && isNpcTargetingMe(msgState, n, self));
            const step = druidRefusalStep(refusal, {
                attackerIndex: hitBy?.index,
                stateTick: msgState?.tick ?? 0,
                lastDamageTick: msgState?.player?.combat?.lastDamageTick ?? -1,
            });
            if (step.kind === 'block') {
                retryAt.set(clicked, q.s.tick() + step.ticks);
                refusedTarget = clicked;
                if (lastTarget === clicked) lastTarget = undefined;
            } else if (step.kind === 'wait') underAttackUntil = q.s.tick() + step.ticks;
            else retryAt.delete(step.npcIndex);
        }
        // A kill: the target we hit since the click is dead or gone. One line each, with the site's tick split so far.
        if (lastTarget !== undefined && killedClick !== clickTick && progressXp > clickXp) {
            const n = (msgState?.nearbyNpcs ?? []).find((m: any) => m.index === lastTarget);
            if (!n || n.hp === 0) {
                kills++;
                killedClick = clickTick;
                console.log('LEGENDS_CAMP_KILL ' + JSON.stringify({ camp: camp.label, tick: q.s.tick(), npc: lastTarget, ticks: q.s.tick() - clickTick, ...stats() }));
            }
        }
        const reason = campLeaveReason({ now: q.s.tick(), siteStartTick, lastProgressTick, refusals });
        if (reason && leave(reason)) {
            const p = q.pos();
            const ls = q.st();
            const npcs = (ls?.nearbyNpcs ?? []).filter((n: any) => camp.npc.test(n.name ?? '') && n.hp !== 0);
            console.log('LEGENDS_CAMP_LEAVE ' + JSON.stringify({ camp: camp.label, reason, tick: q.s.tick(), siteTicks: q.s.tick() - siteStartTick,
                idleTicks: q.s.tick() - lastProgressTick, ...stats(), x: p?.worldX, z: p?.worldZ,
                npcs: npcs.map((n: any) => ({ i: n.index, x: n.x, z: n.z, box: inCampBox(camp.npcBox, n), inCombat: !!n.inCombat, target: n.targetIndex,
                    reach: n.reachable, retry: (retryAt.get(n.index) ?? 0) - q.s.tick() })),
                drops: (ls?.groundItems ?? []).filter((g: any) => dropSet.has(g.id)).map((g: any) => ({ id: g.id, x: g.x, z: g.z,
                    retry: (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) - q.s.tick() })),
                combat: ls?.player?.combat }));
            return end(reason);
        }
        const curTick = q.s.tick();
        const spare = spareHerbLoot({ herblore: q.s.sdk.getSkill?.('Herblore')?.baseLevel ?? 99, freeSlots: 28 - q.inv().length, reservedSlots: campReservedSlots(wantCount - heldDrops(), q.s.sdk.getEquipment?.().length ?? 0) });
        const drop = (q.st()?.groundItems ?? [])
            .filter((g: any) =>
                (dropSet.has(g.id) || spare.includes(g.id))
                && inCampBox(camp.lootBox, g)
                && canSessionLootGroundItem(q.s, g)
                && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
            )
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (drop) {
            phase = 'loot';
            if (q.inv().length >= 28) {
                const fid = mealForRoom(q.inv());
                if (fid !== undefined) {
                    const slot = q.slot(fid);
                    if (slot !== undefined) {
                        await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: `eat for ${camp.label} space` });
                        await q.waitTicks(2);
                    }
                }
            }
            const had = q.cnt(drop.id);
            // From here "I can't reach that!" is about the drop, not about the druid that was clicked before.
            clicked = undefined;
            const r: any = await q.s.bot.pickupItem(drop);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(drop.id) > had, 8))) {
                failedLootUntil.set(`${drop.id}:${drop.x}:${drop.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            } else {
                lastProgressTick = q.s.tick();
                if (!dropSet.has(drop.id)) spareHerbs++;
                console.log('LEGENDS_CAMP_DROP ' + JSON.stringify({ camp: camp.label, tick: q.s.tick(), id: drop.id, ...stats() }));
            }
            continue;
        }
        const now = q.s.tick();
        const st = q.st();
        const self = resolveSelfSlot(st, q.s.client);
        const resume = interruptedCampTarget(st, camp, lastTarget, self, now, retryAt);
        if (!resume && campFightActive(st, lastTarget, self, refusedTarget)) {
            // A fight with misses gives no XP but is not idle: a refused attack starts no fight. Hits on an account that has
            // no target are no fight of ours, so they count as idle and the camp can end.
            if (st?.player?.combat?.targetType !== 'none') lastProgressTick = now;
            phase = 'fight';
            await q.waitTicks(1);
            continue;
        }
        // The account's combat window refuses every other target until it ends.
        if (!resume && now < underAttackUntil) {
            phase = 'window';
            await q.waitTicks(1);
            continue;
        }
        const druid = resume ?? (st?.nearbyNpcs ?? [])
            .filter((n: any) => camp.npc.test(n.name ?? '') && n.hp !== 0 && !n.inCombat && !isNpcTargetingOtherPlayer(st, n, self)
                && n.reachable !== false && (retryAt.get(n.index) ?? 0) <= now && inCampBox(camp.npcBox, n))
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        if (druid) {
            clicked = druid.index;
            refusedTarget = undefined;
            phase = 'attack';
            const atkCursor = messageCursor(q.st()?.gameMessages ?? []);
            const r: any = await q.attackNpc(druid);
            if (r && r.success === false) {
                retryAt.set(druid.index, now + 15);
                await q.waitTicks(1);
            } else {
                lastTarget = druid.index;
                retryAt.set(druid.index, now + 4);
                clickTick = now;
                clickXp = progressXp;
                await q.waitTicks(1);
                const refused = (q.st()?.gameMessages ?? []).some(
                    (m: any) => (m.observationId ?? m.tick ?? -1) > atkCursor && classifyDruidRefusal(m.text) !== null,
                );
                if (!refused && heldDrops() < wantCount) await q.waitTicks(1);
            }
        } else {
            phase = 'empty';
            const moved = !q.near(camp.home.x, camp.home.z, 2);
            if (moved) await q.s.direct({ type: 'walkTo', x: camp.home.x, z: camp.home.z, running: true, reason: 'SDK' });
            await q.waitTicks(moved ? 2 : 1);
        }
    }
}

const ARDY_SOUTH_BANK = { x: 2616, z: 3333 };
export const YANILLE_BANK = { x: 2612, z: 3093 };
// The Yanille druid room behind the Pick Lock door at 2601,9482 (combat/melee-gather.ts createYanilleTravel).
export const YANILLE_DRUID_SPOT = { x: 2613, z: 9485 };
// The stairs down to the Yanille town dungeon (createYanilleTravel DOWN).
export const YANILLE_DRUID_STAIRS = { x: 2603, z: 3078 };

/**
 * The ground legs of the druid worker's Yanille room trip (herblore-druids.ts runDruidRoomTrip moveGround): the
 * session's path stepper with its door policy, up to 120 ticks a leg, done within 3 tiles. A test replaces sceneGround.
 */
export const legendsDruidWalk = {
    sceneGround: async (q: QuestPrepHandle) => {
        const walker = await sessionWalker(q.s as any);
        return async (gx: number, gz: number, tol = 2): Promise<boolean> => {
            const r = await walkPath(walker, [{ x: gx, z: gz, tol }], { maxTicks: 120 });
            return r.ok || q.near(gx, gz, Math.max(tol, 3));
        };
    },
};
// The Taverley dungeon druids, west of the dusty-key gate (combat/melee-gather.ts CONFIGS taverley_druid).
export const TAVERLEY_DRUID_SPOT = { x: 2933, z: 9849 };

const druidCampIn = (site: LegendsDruidSite, label: string, home: { x: number; z: number }): DropCamp => {
    const b = DRUID_SITE_BOUNDS[site];
    const box = { x0: b.minX, x1: b.maxX, z0: b.minZ, z1: b.maxZ };
    return { label: `${label} ${site} druid`, npc: /^chaos druid$/i, npcBox: box, lootBox: box, home };
};

/** The resource site of each druid site (core/src/site-census.ts RESOURCE_SITES), for the census gate of a rerun. */
export const LEGENDS_DRUID_RESOURCE_SITE: Readonly<Record<LegendsDruidSite, ResourceSite>> = {
    yanille: 'yanille-druids',
    taverley: 'taverley-druids',
    ardougne: 'ardougne-druids',
};
// The logged-out wait after every druid site was taken: about two respawn cycles of a site's druids. The census gate
// (site=) then keeps the rerun logged out while another player stands at the first site.
export const LEGENDS_DRUID_OFFLINE_TICKS = 100;

/**
 * The failure of a farm that found every eligible site taken: a logged-out wait, the contested word and the first
 * site's census token, so the rerun waits logged out (core/src/wait-offline.ts, core/src/site-census.ts).
 */
export function druidSitesTakenError(label: string, tried: readonly LegendsDruidSite[]): string {
    const first = tried[0] ?? 'yanille';
    return `legends-prep ${label}: chaos druids taken at ${tried.join(',')} ${waitOfflineText(LEGENDS_DRUID_OFFLINE_TICKS)} ${CONTESTED_WORD} ${siteToken(LEGENDS_DRUID_RESOURCE_SITE[first])}`;
}

interface DruidSiteTrip { camp: DropCamp; bank: { x: number; z: number }; enter(): Promise<void>; exit(): Promise<void> }

export async function enterArdyDruidTower(q: QuestPrepHandle, label: string): Promise<void> {
    await q.travel('to ardy druid tower', { x: 2566, z: 3356, tol: 1 });
    const pickStart = q.s.tick();
    for (let i = 0; i < 45 && x(q) > 2564 && q.s.tick() - pickStart < ARDY_PICK_LOCK_TICKS; i++) {
        await q.guard('enter ardy druid tower');
        const door = q.findLoc((l: any) => (l.id === 2554 || /door/i.test(l.name ?? '')) && l.x === 2565 && l.z === 3356);
        if (door) {
            const cursor = messageCursor(q.st()?.gameMessages ?? []);
            await q.opLoc(door, q.opIndex(door, /pick/i) || 2);
            let outcome: PickLockOutcome = null;
            await q.waitUntil(() => {
                outcome = pickLockOutcome(q.st()?.gameMessages ?? [], cursor);
                return outcome !== null || x(q) <= 2564;
            }, 5);
            if (outcome === 'blocked') await q.fail(`Ardy druid tower door: Pick Lock needs Thieving 46 (${label})`);
        } else {
            await q.s.direct({ type: 'walkTo', x: ARDY_DRUID_STAND.x, z: ARDY_DRUID_STAND.z, running: true, reason: 'SDK' });
            await q.waitUntil(() => x(q) <= 2564, 6);
        }
    }
    if (x(q) > 2564) await q.fail(`failed entering Ardy chaos druid tower for ${label}`);
}

export function druidSiteTrip(q: QuestPrepHandle, site: LegendsDruidSite, label: string): DruidSiteTrip {
    // The combat travels walk their surface and dungeon legs with this, and open the stairs, ladders and doors.
    const ground = (leg: string) => async (gx: number, gz: number, tol = 2) => {
        await q.travel(`${leg} ${site} druids`, { x: gx, z: gz, tol });
        return q.near(gx, gz, Math.max(tol, 3));
    };
    const walked = async (ok: Promise<boolean>, what: string) => {
        if (!(await ok)) await q.fail(`failed ${what} the ${site} chaos druids for ${label}`);
    };
    if (site === 'ardougne') {
        return {
            camp: ardyDruidCamp(label),
            bank: ARDY_SOUTH_BANK,
            enter: () => enterArdyDruidTower(q, label),
            exit: async () => { if (x(q) <= 2564) await exitArdyDruidTower(q); },
        };
    }
    if (site === 'yanille') {
        // The quest corridor walks to the stairs only. In the dungeon the legs are those of the druid worker
        // (druidSceneGround): the corridor walk from the door tile 2601,9482 to the room failed live ("Path to (2613,
        // 9485) stops 9 tiles short at (2604, 9481)") after the Pick Lock had let the account in.
        const travel = createYanilleTravel();
        return {
            camp: druidCampIn('yanille', label, YANILLE_DRUID_SPOT),
            bank: YANILLE_BANK,
            enter: async () => {
                if (!inYanilleDungeon(x(q), z(q))) await q.travel('to yanille druid stairs', { ...YANILLE_DRUID_STAIRS, tol: 3 });
                await walked(travel.walk(q.s as any, 'yanille_druid', YANILLE_DRUID_SPOT, await legendsDruidWalk.sceneGround(q), () => false, 2), 'reaching');
            },
            exit: async () => walked(travel.walk(q.s as any, 'yanille_druid', YANILLE_BANK, await legendsDruidWalk.sceneGround(q), () => false, 3), 'leaving'),
        };
    }
    const travel = createTaverleyTravel();
    return {
        camp: druidCampIn('taverley', label, TAVERLEY_DRUID_SPOT),
        bank: FALADOR_WEST_BANK,
        enter: () => walked(travel.walk(q.s as any, 'taverley_druid', TAVERLEY_DRUID_SPOT, ground('to'), () => false, 2), 'reaching'),
        exit: () => walked(travel.walk(q.s as any, 'taverley_druid', FALADOR_WEST_BANK, ground('from'), () => false, 3), 'leaving'),
    };
}

/**
 * Farms chaos druid drops at the eligible sites in legendsDruidSiteOrder. A camp that idles or meets contention
 * (campLeaveReason) moves to the next site; the last site leaves only when idle. With every site taken the step fails
 * with a logged-out wait and the first site's census token (druidSitesTakenError).
 */
async function acquireDruidDrops(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    dropIds: readonly number[],
    wantCount: number,
    label: string,
    deadlineTicks = 1800,
    opts: { skipSites?: ReadonlySet<LegendsDruidSite> } = {},
): Promise<Readonly<Record<number, number>>> {
    if (wantCount <= 0) return bank0;
    const level = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
    const eligible = legendsDruidSiteOrder({
        agility: level('Agility'),
        thieving: level('Thieving'),
        lockpick: q.has(LEGENDS_ITEMS.lockpick) || (bank0[LEGENDS_ITEMS.lockpick] ?? 0) > 0,
    });
    const census = await resolveLegendsDruidCensus(q, eligible);
    const order = orderLegendsDruidSites(census.order, opts.skipSites);
    const skippedContested = eligible.filter((s) => opts.skipSites?.has(s) && !order.includes(s));
    const heldDrops = () => dropIds.reduce((n, id) => n + q.cnt(id), 0);
    await campKit(q, bank0, { allowTeleportRunes: true });
    const deadline = q.s.tick() + deadlineTicks;
    const taken: LegendsDruidSite[] = [];
    let bank = ARDY_SOUTH_BANK;
    for (const [i, site] of order.entries()) {
        const trip = druidSiteTrip(q, site, label);
        bank = trip.bank;
        const start = q.s.tick();
        await trip.enter();
        const leaveOnContested = shouldLeaveContestedDruidSite(site, order.slice(i + 1), census.others);
        const end = await farmCampDrops(q, trip.camp, dropIds, wantCount, Math.max(0, deadline - q.s.tick()),
            reason => reason === 'idle' || (reason === 'contested' && leaveOnContested));
        console.log('LEGENDS_DRUID_SITE ' + JSON.stringify({ label, site, end, ticks: q.s.tick() - start, held: heldDrops(), want: wantCount }));
        await trip.exit();
        if (end !== 'idle' && end !== 'contested') break;
        taken.push(site);
    }
    if (order.length > 0 && taken.length === order.length && heldDrops() < wantCount) await q.fail(druidSitesTakenError(label, [...skippedContested, ...taken]));

    await unequipAll(q, { open: () => openBankChecked(q, `post druid ${label} bank`, bank) });
    await openBankChecked(q, `post druid ${label} bank`, bank);
    await depositAllExcept(q, new Set());
    return bankCounts(q.s);
}

// The law-rune trip reserves every law rune for the quest: the travel router may not cast a law-rune teleport with them.
export const LAW_TRAVEL_RESERVE: ReadonlyMap<number, number> = new Map([[LEGENDS_ITEMS.law, 1_000_000]]);

export async function acquireIceDungeonLaws(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    needLaws: number,
): Promise<Readonly<Record<number, number>>> {
    if (needLaws <= 0) return bank0;
    await campKit(q, bank0);
    await q.travel('to asgarnian ice dungeon warriors', { x: ICE_DUNGEON_CAMP.home.x, z: ICE_DUNGEON_CAMP.home.z, tol: 3 }, { reserve: LAW_TRAVEL_RESERVE });
    await farmCampDrops(q, ICE_DUNGEON_CAMP, [LEGENDS_ITEMS.law], needLaws, 1500);
    await unequipAll(q, { open: () => openBankChecked(q, 'post ice dungeon law bank', FALADOR_WEST_BANK, LAW_TRAVEL_RESERVE) });
    await q.travel('ice dungeon laws to falador west bank', { ...FALADOR_WEST_BANK, tol: 3 }, { reserve: LAW_TRAVEL_RESERVE });
    await openBankChecked(q, 'post ice dungeon law bank', FALADOR_WEST_BANK);
    await depositAllExcept(q, new Set());
    return bankCounts(q.s);
}

// The Ardougne chaos druid tower (door 2565,3356) is locked from outside; the walker opens no door, so a run that
// stopped inside leaves through the door first (live: "the routed walk to its start did not arrive" at 2564,3355).
export function inArdyDruidTower(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    return !!p && p.level === 0 && p.worldX >= 2559 && p.worldX <= 2564 && p.worldZ >= 3353 && p.worldZ <= 3360;
}

export async function exitArdyDruidTower(q: QuestPrepHandle): Promise<void> {
    await q.s.direct({ type: 'walkTo', x: 2564, z: 3356, running: true, reason: 'SDK' });
    await q.waitUntil(() => x(q) >= 2564 && z(q) === 3356, 6);
    for (let i = 0; i < 16 && x(q) < 2565; i++) {
        await q.guard('exit ardy druid tower');
        const door = q.findLoc((l: any) => (l.id === 2554 || l.id === 1532 || /door/i.test(l.name ?? '')) && l.x === 2565 && l.z === 3356);
        if (door) await q.opLoc(door, q.opIndex(door, /^open$/i) || 1);
        else await q.s.direct({ type: 'walkTo', x: 2566, z: 3356, running: true, reason: 'SDK' });
        await q.waitUntil(() => x(q) >= 2565, 6);
    }
    if (x(q) < 2565) await q.fail('failed leaving the Ardougne chaos druid tower');
}

async function acquireDruidRanarrs(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    needRanarr: number,
    opts: { skipSites?: ReadonlySet<LegendsDruidSite> } = {},
): Promise<Readonly<Record<number, number>>> {
    return acquireDruidDrops(q, bank0, [207, 257], needRanarr, 'ranarr', 1800, opts);
}

// The summons drain 90% and 75% of current Prayer, regardless of level.
// At 70+ an altar refill covers the caves, so one potion covers both summons.
export const PRAYER_CAVES_RECHARGE_LEVEL = 70;

export function farmRanarrFor(havePots: number, ownedRanarr: number, prayerLevel: number): number {
    const target = prayerLevel >= PRAYER_CAVES_RECHARGE_LEVEL ? 1 : 2;
    return Math.max(0, target - havePots - ownedRanarr);
}

export async function ensurePrayerPots(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    wantPots = 2,
    opts: { skipSites?: ReadonlySet<LegendsDruidSite> } = {},
): Promise<Readonly<Record<number, number>>> {
    let bank = bank0;
    const havePots = (bank[2434] ?? 0) + (bank[139] ?? 0);
    if (havePots >= wantPots) return bank;
    let availRanarr = (bank[257] ?? 0) + (bank[207] ?? 0);
    const farm = farmRanarrFor(havePots, availRanarr, q.s.sdk.getSkill?.('Prayer')?.baseLevel ?? 1);
    if (farm > 0) {
        bank = await acquireDruidRanarrs(q, bank, farm, opts);
        availRanarr = (bank[257] ?? 0) + (bank[207] ?? 0);
    }
    const wantNew = Math.min(wantPots - havePots, availRanarr);
    if (wantNew <= 0) return bank;

    if ((bank[257] ?? 0) < wantNew && (bank[207] ?? 0) > 0) {
        const needId = Math.min(wantNew - (bank[257] ?? 0), bank[207]!);
        await withdrawIdsChecked(q, [{ id: 207, amount: needId }]);
        await closeBankChecked(q);
        for (let i = 0; i < needId * 3 && q.has(207); i++) {
            const slot = q.slot(207);
            if (slot === undefined) break;
            const before = q.cnt(207);
            await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'identify ranarr' });
            await q.waitUntil(() => q.cnt(207) < before, 6);
        }
        bank = await openBankChecked(q, 'post identify ranarr bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    const needSnape = snapeGrassToPick(bank, wantNew);
    if (needSnape > 0) {
        await closeBankChecked(q);
        for (let idx = 0; q.cnt(231) < needSnape && idx < needSnape * 4; idx++) {
            const spot = SNAPE_SPAWNS[idx % SNAPE_SPAWNS.length]!;
            await pickupGroundItem(q, 'rimmington snape grass', 231, { x: spot.x, z: spot.z, tol: 2 }, q.cnt(231) + 1, 80);
        }
        bank = await openBankChecked(q, 'post snape grass bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    if ((bank[227] ?? 0) < wantNew) {
        await withdrawIdsChecked(q, [emptyVialsToFill(bank, wantNew), { id: LEGENDS_ITEMS.coins, amount: Math.min(200, bank[LEGENDS_ITEMS.coins] ?? 0) }]);
        await closeBankChecked(q);
        await buyVialsOfWaterWithFallback(q, wantNew);
        bank = await openBankChecked(q, 'post vial water bank', { x: 2616, z: 3333 });
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    if ((bank[257] ?? 0) >= wantNew && (bank[227] ?? 0) >= wantNew && (bank[231] ?? 0) >= wantNew) {
        await withdrawIdsChecked(q, [
            { id: 257, amount: wantNew },
            { id: 227, amount: wantNew },
            { id: 231, amount: wantNew },
        ]);
        await closeBankChecked(q);
        for (let i = 0; i < wantNew * 2 && q.has(257) && q.has(227); i++) {
            const before = q.cnt(99);
            await q.useOnItem(257, 227);
            await q.waitUntil(() => q.cnt(99) > before, 6);
        }
        for (let i = 0; i < wantNew * 2 && q.has(99) && q.has(231); i++) {
            const before = q.cnt(139);
            await q.useOnItem(231, 99);
            await q.waitUntil(() => q.cnt(139) > before, 6);
        }
        bank = await openBankChecked(q, 'post prayer pot bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    return bank;
}

async function topUpLegendsCoins(
    q: QuestPrepHandle,
    bank0: Readonly<Record<number, number>>,
    targetCoins: number,
): Promise<Readonly<Record<number, number>>> {
    let bank = bank0;
    if ((bank[LEGENDS_ITEMS.coins] ?? 0) >= targetCoins) return bank;
    const hasSellables = LEGENDS_COIN_SELLABLES.some((s) => (bank[s.id] ?? 0) > s.reserve);
    if (!hasSellables) return bank;
    const seller = nearestLegendsCoinSeller({ x: x(q), z: z(q) });
    await closeBankChecked(q);
    bank = await openBankChecked(q, 'legends coin prep bank', seller.bank);
    for (let trip = 0; trip < 6 && q.cnt(LEGENDS_ITEMS.coins) + (bank[LEGENDS_ITEMS.coins] ?? 0) < targetCoins; trip++) {
        const freeSlots = Math.max(0, 27 - q.inv().filter((i: any) => i.id !== LEGENDS_ITEMS.coins).length);
        const toSell: Array<{ id: number; amount: number }> = [];
        let slots = freeSlots;
        for (const spec of LEGENDS_COIN_SELLABLES) {
            if (slots <= 0) break;
            const avail = Math.max(0, (bank[spec.id] ?? 0) - spec.reserve);
            const take = Math.min(slots, avail);
            if (take > 0) {
                toSell.push({ id: spec.id, amount: take });
                slots -= take;
            }
        }
        if (!toSell.length) break;
        await withdrawIdsChecked(q, toSell);
        await fromBank(q, () => q.travel(`to ${seller.label}`, { x: seller.store.x, z: seller.store.z, tol: 2 }));
        for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
            await q.guard(`open ${seller.label}`);
            await q.s.bot.openShop(seller.npc).catch(() => undefined);
            await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen), 8);
        }
        if (!q.st()?.shop?.isOpen) await q.fail(`legends-prep failed opening the ${seller.label}`);
        for (const { id } of toSell) {
            const count = q.cnt(id);
            const item = q.inv().find((i: any) => i.id === id);
            if (item && count > 0) {
                const pat = new RegExp(`^${String(item.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
                await q.s.bot.sellToShop(pat, count).catch(() => undefined);
                await q.waitTicks(1);
            }
        }
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop().catch(() => undefined);
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
        }
        bank = await openBankChecked(q, 'legends bank after coin sale', seller.bank);
        await depositAllExcept(q, new Set([LEGENDS_ITEMS.coins]));
        bank = bankCounts(q.s);
        console.log('LEGENDS_PREP_COINS_TOPUP', JSON.stringify({
            trip: trip + 1,
            held: q.cnt(LEGENDS_ITEMS.coins),
            bank: bank[LEGENDS_ITEMS.coins] ?? 0,
            target: targetCoins,
        }));
    }
    await depositAllExcept(q, new Set());
    return bankCounts(q.s);
}

export async function prepSoloSegA(q: QuestPrepHandle): Promise<void> {
    if (inYanilleTownDungeon(q.pos())) await exitYanilleTownDungeon(q);
    if (inYanilleAgilityDungeon(q.pos()) || behindYanilleWeb(q.pos())) await exitYanilleAgilityDungeon(q);
    if (inArdyDruidTower(q.pos())) await exitArdyDruidTower(q);
    await leaveLundail(q);
    let bank = await openBankChecked(q, 'legends solo start bank');
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const owned: Record<number, number> = { ...bank };
    for (const it of q.inv()) owned[it.id] = (owned[it.id] ?? 0) + it.count;
    const miss = missingLegendsSupplies(owned);
    const wantCoins = planLegendsCoinBudget(miss);
    if ((bank[LEGENDS_ITEMS.coins] ?? 0) < wantCoins) {
        bank = await topUpLegendsCoins(q, bank, wantCoins);
    }

    if (miss.needRuneAxe) {
        await acquireRuneAxe(q, bank);
        await unequipAll(q, { open: () => openBankChecked(q, 'post axe bank') });
        bank = await openBankChecked(q, 'post axe bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needGoldBars > 0) {
        await acquireGoldBars(q, bank, miss.needGoldBars);
        await unequipAll(q, { open: () => openBankChecked(q, 'post gold bank') });
        bank = await openBankChecked(q, 'post gold bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if (miss.needOrb) {
        await acquireUnpoweredOrb(q, bank);
        bank = await openBankChecked(q, 'post orb bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    const needYanille = miss.needLockpick || miss.needSoul > 0 || miss.needWater > 0 || miss.needMind > 0 || miss.needEarth > 0 || miss.needLaw > 0 || miss.needAir > 0;
    let yanille = { inlineRanarrContested: false };
    if (needYanille) {
        const level = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
        const havePots = (bank[2434] ?? 0) + (bank[139] ?? 0);
        const availRanarr = (bank[257] ?? 0) + (bank[207] ?? 0);
        const needRanarr = farmRanarrFor(havePots, availRanarr, level('Prayer'));
        const inlineRanarrNeed = miss.needLockpick
            && needRanarr > 0
            && legendsDruidSiteOrder({ agility: level('Agility'), thieving: level('Thieving'), lockpick: true })[0] === 'yanille'
            ? needRanarr
            : 0;
        const slashCandidates = [4587, 1333, 1303, 1329, 1359, 946] as const;
        if (inlineRanarrNeed > 0) {
            await equipBestCombatGear(q, bank);
            bank = await openBankChecked(q, 'yanille combat prep bank');
        }
        const wornSlash = (q.st()?.equipment ?? []).some((e: any) => e?.slot === 3 && slashesWeb(e.id));
        const slashId = miss.needLockpick && !wornSlash ? slashCandidates.find((id) => (bank[id] ?? 0) > 0) : undefined;
        const needExitTele = miss.needLockpick;
        const watchtowerComplete = isQuestComplete(q, 'Watch Tower');
        const plagueCityComplete = isQuestComplete(q, 'Plague City');
        const useWatchtower = shouldWatchtowerToYanille({
            pos: { x: x(q), z: z(q), level: q.lvl() },
            magicLevel: level('Magic'),
            watchtowerComplete,
            bankLaws: bank[LEGENDS_ITEMS.law] ?? 0,
            bankEarths: bank[LEGENDS_ITEMS.earth] ?? 0,
        });
        const takeLaw = needExitTele || useWatchtower
            ? Math.min((needExitTele ? 4 : 0) + (useWatchtower ? 2 : 0), bank[LEGENDS_ITEMS.law] ?? 0)
            : 0;
        const takeWater = needExitTele ? Math.min(4, bank[LEGENDS_ITEMS.water] ?? 0) : 0;
        const takeAir = needExitTele ? Math.min(12, bank[LEGENDS_ITEMS.air] ?? 0) : 0;
        const takeFire = needExitTele ? Math.min(4, bank[LEGENDS_ITEMS.fire] ?? 0) : 0;
        const takeEarth = useWatchtower ? Math.min(2, bank[LEGENDS_ITEMS.earth] ?? 0) : 0;
        const inlineFood = inlineRanarrNeed > 0 ? mealsToTake(bank, Infinity, 4) : [];
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.coins, amount: Math.min(5000, Math.max(0, (bank[LEGENDS_ITEMS.coins] ?? 0) - (miss.needSoul > 0 ? 0 : LEGENDS_FARE_COINS))) },
            ...(slashId !== undefined ? [{ id: slashId, amount: 1 }] : []),
            ...(takeLaw > 0 ? [{ id: LEGENDS_ITEMS.law, amount: takeLaw }] : []),
            ...(takeWater > 0 ? [{ id: LEGENDS_ITEMS.water, amount: takeWater }] : []),
            ...(takeAir > 0 ? [{ id: LEGENDS_ITEMS.air, amount: takeAir }] : []),
            ...(takeFire > 0 ? [{ id: LEGENDS_ITEMS.fire, amount: takeFire }] : []),
            ...(takeEarth > 0 ? [{ id: LEGENDS_ITEMS.earth, amount: takeEarth }] : []),
            ...inlineFood,
        ]);
        await closeBankChecked(q);
        if (slashId !== undefined && slashId !== 946) await equipFirstOwned(q, [slashId]);
        const extraAltarLaws = plagueCityComplete && level('Magic') >= 51 && (bank[LEGENDS_ITEMS.coins] ?? 0) >= 3500 ? 3 : 0;
        yanille = await acquireLockpickAndMagicGuild(
            q,
            miss.needSoul,
            miss.needWater + (needExitTele && takeWater < 2 ? 2 - takeWater : 0),
            miss.needMind,
            miss.needEarth,
            // Carried laws can pay for the trip to Yanille. Only those left in the bank are guaranteed.
            legendsMagicGuildLawTarget((bank[LEGENDS_ITEMS.law] ?? 0) - takeLaw, needExitTele, extraAltarLaws),
            miss.needAir + (needExitTele && takeAir < 6 ? 6 - takeAir : 0),
            miss.needLockpick,
            slashId === 946 ? 946 : undefined,
            { useWatchtower, inlineRanarrNeed },
        );
        await unequipAll(q, { open: () => openBankChecked(q, 'post yanille bank') });
        bank = await openBankChecked(q, 'post yanille bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        if (miss.needSoul > 0 && (bank[LEGENDS_ITEMS.soul] ?? 0) < 1) {
            await q.fail(`legends-prep missing Soul rune after Magic Guild (${waitOfflineText(300)})`);
        }
    }
    let cosmicDone = false;
    if ((bank[LEGENDS_ITEMS.law] ?? 0) < 2) {
        // An empty Magic Guild shelf goes to Lundail, with the cosmic runes on the same trip: bots on a busy world buy
        // each guild restock (magic_guild.inv stock16=lawrune,1000,300). An empty Lundail shelf goes to the ice dungeon camp.
        // The trip buys the quest's whole law budget (LEGENDS_LAWS), not only the 2 wall laws: the router keeps the
        // wall laws (LEGENDS_RUNE_WALL), so only the laws above them pay for a teleport on the way to the wall.
        await acquireCosmicRunes(q, bank, miss.needCosmic, guildLawTarget(bank[LEGENDS_ITEMS.law] ?? 0, false));
        await unequipAll(q, { open: () => openBankChecked(q, 'post lundail bank', undefined, LAW_TRAVEL_RESERVE) });
        bank = await openBankChecked(q, 'post lundail bank', undefined, LAW_TRAVEL_RESERVE);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        cosmicDone = true;
    }
    if ((bank[LEGENDS_ITEMS.law] ?? 0) < 2) {
        bank = await acquireIceDungeonLaws(q, bank, 2 - (bank[LEGENDS_ITEMS.law] ?? 0));
        if ((bank[LEGENDS_ITEMS.law] ?? 0) < 2) {
            await q.fail(`legends-prep short on Law runes: bank=${bank[LEGENDS_ITEMS.law] ?? 0} < 2`);
        }
    }
    if (miss.needCosmic > 0 && !cosmicDone) {
        await acquireCosmicRunes(q, bank, miss.needCosmic);
        await unequipAll(q, { open: () => openBankChecked(q, 'post cosmic bank') });
        bank = await openBankChecked(q, 'post cosmic bank');
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    bank = await ensurePrayerPots(
        q,
        bank,
        3,
        yanille.inlineRanarrContested ? { skipSites: new Set<LegendsDruidSite>(['yanille']) } : undefined,
    );
    const obliNeed = planObliShiloNeed(bank);
    const needObliNow = hasObliShiloNeed(obliNeed);
    const deferObliToShilo = process.env.LEG_PREP_ONLY !== '1' && needObliNow;
    const gemShop = legendsArdougneGemShopPlan(bank, gemSoldOut(q));
    const fletchLevel = q.s.sdk.getSkill?.('Fletching')?.baseLevel ?? 1;
    const anyGemMissing = LEGENDS_GEM_PAIRS.some(([cutId]) => (bank[cutId] ?? 0) === 0);
    const needResetLog = anyGemMissing
        && (bank[KNIFE] ?? 0) > 0
        && (bank[LEGENDS_ITEMS.axe] ?? 0) > 0
        && !pickKnifeResetLog(
            Object.entries(bank).map(([id, count]) => ({ id: Number(id), count })),
            fletchLevel,
        );
    const needArdyStop = gemShop.specs.length > 0 || needResetLog;
    const buyObliPreGuild = needObliNow && !deferObliToShilo;
    if (needArdyStop || buyObliPreGuild) {
        // Combine East Ardougne Gem Merchant (+ 1 normal log for 3t Shilo gem knife-reset); defer Obli to the
        // quest's own first Shilo arrival (`MILESTONE shilo`, 10 tiles from Obli) to avoid an extra Shilo round-trip.
        const obliCoins = buyObliPreGuild ? 1500 : 0;
        const fareBuffer = buyObliPreGuild ? 300 : 0;
        const wantCoins = Math.min(bank[LEGENDS_ITEMS.coins] ?? 0, gemShop.totalCost + obliCoins + fareBuffer);
        await withdrawIdsChecked(q, [
            ...(wantCoins > 0 ? [{ id: LEGENDS_ITEMS.coins, amount: wantCoins }] : []),
            ...(needResetLog ? [{ id: LEGENDS_ITEMS.axe, amount: 1 }] : []),
        ]);
        if (gemShop.specs.length > 0) {
            await fromBank(q, () => q.travel('to ardougne gem merchant', { ...ARDOUGNE_GEM_MERCHANT, tol: 2 }));
            await buyFromNpcShop(q, /^gem merchant$/i, gemShop.specs);
        }
        if (needResetLog && q.has(LEGENDS_ITEMS.axe) && !q.has(NORMAL_LOGS)) {
            await fromBank(q, () => q.travel('to ardougne reset tree', { ...ARDOUGNE_RESET_TREE, tol: 2 }));
            const tree = (q.st()?.nearbyLocs ?? [])
                .filter((l: any) => (l.id === 1276 || l.id === 1278) && l.reachable !== false)
                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
            if (tree) {
                await q.opLoc(tree, 1);
                await q.waitUntil(() => q.has(NORMAL_LOGS) || q.dialogOpen(), 12);
                await shutDialog(q);
            }
        }
        if (buyObliPreGuild) {
            await fromBank(q, () => q.travel('to obli shilo store', { ...OBLI_SHILO_STORE, tol: 1 }));
            await buyFromNpcShop(q, /^obli$/i, obliShiloBuySpecs(obliNeed));
            bank = await openBankChecked(q, 'post obli bank', SHILO_BANK);
        } else {
            bank = await openBankChecked(q, 'post gem merchant bank', ARDOUGNE_SOUTH_BANK);
        }
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    await equipBestCombatGear(q, bank);
    bank = await openBankChecked(q, 'seg A loadout bank');
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);
    if (deferObliToShilo) {
        deferredObliBySession.set(q.s as object, planObliShiloNeed(bank));
    } else {
        deferredObliBySession.delete(q.s as object);
    }
    await withdrawIdsChecked(q, shiloSwapLoadout('A', bank, deferObliToShilo));
    // From this kit to the cave wall, a router teleport spends only the runes above the wall's.
    q.keepForQuest?.(LEGENDS_RUNE_WALL);
    if (legendsGuildDone(q.has)) await fromBank(q, () => q.travel('to barnaby', { ...LEGENDS_BARNABY, tol: 3 }));
    else await fromBank(q, () => q.travel('to legends guild gate', { x: 2728, z: 3346, tol: 2 }));
}

/**
 * Buys deferred Obli's General Store supplies right on arrival in Shilo Village (`MILESTONE shilo`, 10 tiles from
 * Obli at 2824,2959) so `prepSoloSegA` skips an entire pre-guild Ardougne <-> Brimhaven <-> Shilo round-trip.
 */
export async function ensureObliSuppliesAtShilo(q: QuestPrepHandle): Promise<void> {
    const pack: Record<number, number> = {};
    for (const it of q.inv()) pack[it.id] = (pack[it.id] ?? 0) + it.count;
    const need: ObliShiloNeed = deferredObliBySession.get(q.s as object) ?? {
        needPapyrus: Math.max(0, 5 - (pack[LEGENDS_ITEMS.papyrus] ?? 0)),
        needCharcoal: Math.max(0, 5 - (pack[LEGENDS_ITEMS.charcoal] ?? 0)),
        needHammer: false,
        needChisel: false,
        needRope: false,
        needVialWater: false,
    };
    const specs = obliShiloBuySpecs(need, pack);
    deferredObliBySession.delete(q.s as object);
    if (specs.length === 0) return;
    const slotsNeeded = specs.reduce((sum, sp) => sum + Math.max(0, sp.wantTotal - (pack[sp.id] ?? 0)), 0);
    if (28 - q.inv().length < slotsNeeded) {
        const bank = await openBankChecked(q, 'shilo obli space bank', SHILO_BANK);
        const keep = new Set([
            LEGENDS_ITEMS.coins,
            LEGENDS_ITEMS.map,
            LEGENDS_ITEMS.machete,
            LEGENDS_ITEMS.axe,
            LEGENDS_ITEMS.papyrus,
            LEGENDS_ITEMS.charcoal,
            LEGENDS_ITEMS.law,
            LEGENDS_ITEMS.air,
            LEGENDS_ITEMS.water,
        ]);
        await depositAllExcept(q, keep);
        const needCoins = Math.max(0, 1500 - q.cnt(LEGENDS_ITEMS.coins));
        if (needCoins > 0 && (bank[LEGENDS_ITEMS.coins] ?? 0) > 0) {
            await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: Math.min(needCoins, bank[LEGENDS_ITEMS.coins]!) }]);
        }
        await fromBank(q, () => q.walk('to obli shilo store', [{ ...OBLI_SHILO_STORE, tol: 1 }]));
    } else {
        await q.walk('to obli shilo store', [{ ...OBLI_SHILO_STORE, tol: 1 }]);
    }
    await buyFromNpcShop(q, /^obli$/i, specs);
}

/**
 * After a death the map, the machete and the bull roarer can lie on the ground. A run that goes on needs the first two to
 * cut through the jungle, so it goes back to the guild for them (radimus_erkle.rs2 radimus_erkle_lost_map: an empty map
 * for 30 coins). False when the pack or the bank has both. True with the kit of segment A in the pack, at the guild gate.
 */
export async function legendsFieldKitAgain(q: QuestPrepHandle, opts: { trialsDone?: boolean } = {}): Promise<boolean> {
    if (legendsGuildDone(q.has)) return false;
    let bank = await openBankChecked(q, 'legends field kit bank');
    const owned = (id: number) => q.has(id) || (bank[id] ?? 0) > 0;
    if (legendsGuildDone(owned)) {
        await closeBankChecked(q);
        return false;
    }
    // The lost supplies of the trials are fetched on the mainland, before the ship.
    const seg = opts.trialsDone ? 'C' : 'B';
    console.log(`LEGENDS_FIELD_KIT ${JSON.stringify({ map: owned(LEGENDS_ITEMS.map) || owned(LEGENDS_ITEMS.comp), machete: owned(LEGENDS_ITEMS.machete), coins: q.cnt(LEGENDS_ITEMS.coins) + (bank[LEGENDS_ITEMS.coins] ?? 0) })}`);
    await depositAllExcept(q, new Set());
    if (!(await legendsTrialGoodsAgain(q, seg))) await equipBestCombatGear(q, bankCounts(q.s));
    bank = await openBankChecked(q, 'legends field kit bank');
    await depositAllExcept(q, new Set());
    await withdrawIdsChecked(q, shiloSwapLoadout('A', bankCounts(q.s), true));
    q.keepForQuest?.(LEGENDS_RUNE_WALL);
    await fromBank(q, () => q.travel('to legends guild gate', { x: 2728, z: 3346, tol: 2 }));
    return true;
}

/**
 * Fetches the trials' supplies that a death took (legendsTrialGoodsLost), by the trips of the first prep. False with nothing
 * lost. Else true, with all goods in the bank and the account off Karamja.
 */
async function legendsTrialGoodsAgain(q: QuestPrepHandle, seg: 'B' | 'C' | 'TREE', wallRunes = false): Promise<boolean> {
    let bank = bankCounts(q.s);
    // The boulders need a pickaxe. The row runner reads these words (gather/start-tools.ts), gets one, and plays the quest again.
    const worn = (id: number) => q.s.sdk.getEquipment().some(e => e.id === id);
    if (!PICK_TIERS.some(id => q.has(id) || (bank[id] ?? 0) > 0 || worn(id))) await q.fail('no pickaxe in the pack or the bank for the boulders');
    const lost = legendsTrialGoodsLost(seg, id => q.cnt(id) + (bank[id] ?? 0) + (worn(id) ? 1 : 0), q.s.sdk.getSkill?.('Magic')?.baseLevel ?? 1, wallRunes);
    if (!lost) return false;
    console.log(`LEGENDS_TRIAL_GOODS ${JSON.stringify({ seg, ...lost })}`);
    // The pack is empty before the gear comes off, so each worn piece has a slot.
    const rebank = async (label: string) => {
        await openBankChecked(q, label);
        await depositAllExcept(q, new Set());
        await closeBankChecked(q);
        await unequipAll(q);
        await openBankChecked(q, label);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    };
    await rebank('legends trial goods bank');
    if (lost.axe) {
        await acquireRuneAxe(q, bank);
        await rebank('post second axe bank');
    }
    if (lost.bars > 0) {
        await acquireGoldBars(q, bank, lost.bars);
        await rebank('post second gold bank');
    }
    if (lost.lockpick || (wallRunes && lost.soul + lost.mind + lost.earth > 0)) {
        const slash = [4587, 1333, 1303, 1329, 1359, LUNDAIL_KNIFE].find(id => (bank[id] ?? 0) > 0);
        await withdrawIdsChecked(q, [
            { id: LEGENDS_ITEMS.coins, amount: Math.min(2_000, bank[LEGENDS_ITEMS.coins] ?? 0) },
            ...(slash !== undefined ? [{ id: slash, amount: 1 }] : []),
            ...([[LEGENDS_ITEMS.law, 4], [LEGENDS_ITEMS.water, 4], [LEGENDS_ITEMS.air, 12], [LEGENDS_ITEMS.fire, 4]] as const)
                .flatMap(([id, want]) => (bank[id] ?? 0) > 0 ? [{ id, amount: Math.min(want, bank[id]!) }] : []),
        ]);
        await closeBankChecked(q);
        if (slash !== undefined && slash !== LUNDAIL_KNIFE) await equipFirstOwned(q, [slash]);
        const runes = legendsRunesShort(id => bank[id] ?? 0);
        await acquireLockpickAndMagicGuild(q, lost.soul, runes.water, lost.mind, lost.earth, 0, runes.air, lost.lockpick, slash === LUNDAIL_KNIFE ? LUNDAIL_KNIFE : undefined);
        const short = wallRunes ? legendsWallRunesShort(id => q.cnt(id) + (bank[id] ?? 0)) : [];
        if (short.length) await q.fail(`legends-prep Magic Store Owner ${short.join(', ')} rune shelf drained (${waitOfflineText(300)})`);
        bank = await openBankChecked(q, 'post second lockpick bank');
    }
    if (lost.orb || lost.charge) {
        await depositAllExcept(q, new Set());
        await orbAgain(q, bankCounts(q.s));
    }
    await equipBestCombatGear(q, bankCounts(q.s));
    await openBankChecked(q, 'legends trial goods kept');
    await depositAllExcept(q, new Set());
    return true;
}

/** The way back to the Shilo bank after legendsTrialGoodsAgain. */
async function backToShilo(q: QuestPrepHandle, label: string): Promise<Record<number, number>> {
    const bank = bankCounts(q.s), fare = Math.min(bank[LEGENDS_ITEMS.coins] ?? 0, 400);
    if (fare > 0) await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: fare }]);
    await fromBank(q, () => q.travel('trial goods to shilo cart', { x: 2879, z: 2951, tol: 1 }));
    await enterShiloVillage(q);
    await openBankChecked(q, label, SHILO_BANK);
    await depositAllExcept(q, new Set());
    return bankCounts(q.s);
}

/** The gems that the Gem Merchant's shelf lacks, by the shop record and by this account's own visit. */
const gemSoldOut = (q: QuestPrepHandle) => {
    const ruby = LEGENDS_ARDY_GEM_SHOP_ITEMS[0]!.cutId, soldOut = Boolean(q.s.name && legendsRubySoldOut(q.s.name));
    return (cutId: number) => (cutId === ruby && soldOut) || isShopItemDrained(/^gem merchant$/i, cutId);
};

/** A run that starts again before the golden bowl (quest-legends.ts LEG_B_BOWL) and owns no ruby buys the missing gems in
 *  East Ardougne when its coins pay for the ruby, then goes back to the Shilo cart. Other players empty the Shilo rocks:
 *  live FastHaggis mined 29 gems in 3,100 ticks there, and none was a ruby. */
export const buyGemsBeforeBowl = (q: QuestPrepHandle): Promise<void> => withWalkHold(LEGENDS_WALL_HOLD, () => gemsBeforeBowl(q));
async function gemsBeforeBowl(q: QuestPrepHandle): Promise<void> {
    const ruby = LEGENDS_ARDY_GEM_SHOP_ITEMS[0]!.cutId;
    const onKaramja = () => x(q) >= 2740 && z(q) < 3240;
    // The way to Ardougne can leave only the two laws of the rune wall, so the ways to the shop and to Shilo keep them.
    q.keepForQuest?.(LEGENDS_RUNE_WALL);
    const rocksEmpty = (emptyGemVisits.get(q.s.name) ?? 0) >= SHILO_GEM_EMPTY_VISITS;
    if (q.has(ruby) && onKaramja() && !rocksEmpty) return;
    await openBankChecked(q, 'gem shop bank');
    await depositAllExcept(q, new Set());
    const bank = bankCounts(q.s);
    const shop = legendsArdougneGemShopPlan(bank, gemSoldOut(q));
    console.log(`LEGENDS_GEM_SHOP ${JSON.stringify({ coins: bank[LEGENDS_ITEMS.coins] ?? 0, cost: shop.totalCost, buy: shop.specs.map((s) => s.id) })}`);
    const missing = LEGENDS_GEM_PAIRS.filter(([cut, uncut]) => !(bank[cut] ?? 0) && !(bank[uncut] ?? 0)).map(([cut]) => cut);
    const buy = shop.specs.some((s) => s.id === ruby)
        || (rocksEmpty && missing.length > 0 && missing.every((id) => shop.specs.some((s) => s.id === id)));
    if (!buy && onKaramja()) return;
    // The fares to Shilo leave with the coins of the shop, as in soloSwapB.
    await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: Math.min(bank[LEGENDS_ITEMS.coins] ?? 0, (buy ? shop.totalCost : 0) + 400) }]);
    if (buy) {
        if (inShiloVillage({ x: x(q), z: z(q), level: q.lvl() })) await fromBank(q, () => exitShiloVillage(q));
        await fromBank(q, () => q.travel('to ardougne gem merchant', { ...ARDOUGNE_GEM_MERCHANT, tol: 2 }));
        await buyFromNpcShop(q, /^gem merchant$/i, shop.specs);
    }
    await fromBank(q, () => q.travel('gems to shilo cart', { x: 2879, z: 2951, tol: 1 }));
}

// `wallLaws`: a run that resumes at the rune wall (quest-legends.ts segBWallResume) needs that many laws in the bank. With
// fewer, it buys them at Lundail (acquireCosmicRunes) or takes them at the ice dungeon, then comes back to the Shilo bank.
// `wallRunes`: the wall needs the soul, mind and earth rune too, so a missing one is bought first (legendsTrialGoodsLost).
export const soloSwapB = (q: QuestPrepHandle, opts: { wallLaws?: number; wallRunes?: boolean } = {}): Promise<void> =>
    withWalkHold(LEGENDS_WALL_HOLD, () => swapB(q, opts));
async function swapB(q: QuestPrepHandle, opts: { wallLaws?: number; wallRunes?: boolean }): Promise<void> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg B', SHILO_BANK);
    await depositAllExcept(q, new Set([LEGENDS_ITEMS.comp, LEGENDS_ITEMS.bull, LEGENDS_ITEMS.axe, LEGENDS_ITEMS.machete]));
    bank = bankCounts(q.s);
    if (await legendsTrialGoodsAgain(q, 'B', opts.wallRunes)) bank = await backToShilo(q, 'shilo bank seg B');
    const wallLaws = opts.wallLaws ?? 0;
    if ((bank[LEGENDS_ITEMS.law] ?? 0) < wallLaws) {
        // The whole pack goes in first: the Lundail trip takes its slash weapon (the rune axe can be one) from the bank.
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        // The SDK reads no varps, so the run cannot see which runes the wall holds (%legends_bits): the same trip buys a
        // soul, mind and earth rune that the bank lacks, and 2 laws cost the same trip as 1.
        const wallExtra = ([[LEGENDS_ITEMS.soul, /^soul rune$/i], [LEGENDS_ITEMS.mind, /^mind rune$/i], [LEGENDS_ITEMS.earth, /^earth rune$/i]] as const)
            .map(([id, pattern]) => ({ id, pattern, short: (bank[id] ?? 0) > 0 ? 0 : 1 }));
        console.log(`LEGENDS_WALL_LAWS ${JSON.stringify({ bank: bank[LEGENDS_ITEMS.law] ?? 0, want: wallLaws, extra: wallExtra.filter(e => e.short).map(e => e.id) })}`);
        await acquireCosmicRunes(q, bank, 0, wallLaws - (bank[LEGENDS_ITEMS.law] ?? 0), wallExtra);
        bank = await openBankChecked(q, 'post lundail wall laws', undefined, LAW_TRAVEL_RESERVE);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        if ((bank[LEGENDS_ITEMS.law] ?? 0) < wallLaws) bank = await acquireIceDungeonLaws(q, bank, wallLaws - (bank[LEGENDS_ITEMS.law] ?? 0));
        if ((bank[LEGENDS_ITEMS.law] ?? 0) < wallLaws) await q.fail(`legends wall resume short on Law runes: bank=${bank[LEGENDS_ITEMS.law] ?? 0} < ${wallLaws}`);
        // The fares to Shilo leave with the bot: the walk's own fare withdraw at this bank stalled 562 and 900+ ticks
        // (bench extra:legends-wall-resume-laws seeds 7 and 9, WALK_FARE_FLOAT "withdraw outcome unknown 995:0/400").
        const fare = Math.min(bank[LEGENDS_ITEMS.coins] ?? 0, 400);
        if (fare > 0) await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: fare }]);
        await fromBank(q, () => q.travel('wall laws to shilo cart', { x: 2879, z: 2951, tol: 1 }));
        await enterShiloVillage(q);
        bank = await openBankChecked(q, 'shilo bank seg B', SHILO_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    const hasBowl = q.has(LEGENDS_ITEMS.bowl) || q.has(LEGENDS_ITEMS.bowlBless) || q.has(LEGENDS_ITEMS.bowlPure)
        || (bank[LEGENDS_ITEMS.bowl] ?? 0) > 0 || (bank[LEGENDS_ITEMS.bowlBless] ?? 0) > 0 || (bank[LEGENDS_ITEMS.bowlPure] ?? 0) > 0;

    const missingGems = LEGENDS_GEM_PAIRS.filter(([cutId]) => (bank[cutId] ?? 0) === 0).map(([cutId]) => cutId);
    const missingBTools = obliShiloBuySpecs({
        needPapyrus: 0,
        needCharcoal: 0,
        needHammer: !hasBowl && (bank[LEGENDS_ITEMS.hammer] ?? 0) === 0,
        needChisel: missingGems.length > 0 && (bank[LEGENDS_ITEMS.chisel] ?? 0) === 0,
        needRope: false,
        needVialWater: false,
    });
    if (missingBTools.length > 0 && (bank[LEGENDS_ITEMS.coins] ?? 0) >= 50) {
        await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: Math.min(200, bank[LEGENDS_ITEMS.coins]!) }]);
        await fromBank(q, () => q.walk('to obli seg B tools', [{ ...OBLI_SHILO_STORE, tol: 1 }]));
        await buyFromNpcShop(q, /^obli$/i, missingBTools);
        bank = await openBankChecked(q, 'shilo bank post seg B tools', SHILO_BANK);
        await depositAllExcept(q, new Set([LEGENDS_ITEMS.comp, LEGENDS_ITEMS.bull, LEGENDS_ITEMS.axe, LEGENDS_ITEMS.machete]));
        bank = bankCounts(q.s);
    }
    if (missingGems.length > 0) {
        const pickId = bestPick(bank, q);
        const uncuts = LEGENDS_GEM_PAIRS
            .filter(([cutId, uncutId]) => missingGems.includes(cutId) && (bank[uncutId] ?? 0) > 0)
            .map(([, uncutId]) => ({ id: uncutId, amount: Math.min(2, bank[uncutId]!) }));
        const fletchLevel = q.s.sdk.getSkill?.('Fletching')?.baseLevel ?? 1;
        const resetLog = (bank[KNIFE] ?? 0) > 0
            ? pickKnifeResetLog(
                Object.entries(bank).map(([id, count]) => ({ id: Number(id), count })),
                fletchLevel,
            )
            : undefined;
        await withdrawIdsChecked(q, [
            { id: pickId, amount: 1 },
            { id: LEGENDS_ITEMS.chisel, amount: 1 },
            ...(resetLog ? [{ id: KNIFE, amount: 1 }, { id: resetLog.id, amount: 1 }] : []),
            ...uncuts,
        ]);
        await closeBankChecked(q);
        await mineAndCutShiloGems(q, missingGems, pickId);
        bank = await openBankChecked(q, 'shilo bank post gems', SHILO_BANK);
    }
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);

    await withdrawIdsChecked(q, shiloSwapLoadout(hasBowl ? 'B' : 'B_SOLO', bank));
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

export async function soloRefillBowlBars(q: QuestPrepHandle): Promise<void> {
    await enterShiloVillage(q);
    const bank = await openBankChecked(q, 'shilo bank refill bars', SHILO_BANK);
    if ((bank[LEGENDS_ITEMS.bar] ?? 0) < 2) await q.fail('out of gold bars in Shilo bank');
    const needHammer = !q.has(LEGENDS_ITEMS.hammer) ? [{ id: LEGENDS_ITEMS.hammer, amount: 1 }] : [];
    await withdrawIdsChecked(q, [
        ...needHammer,
        { id: LEGENDS_ITEMS.bar, amount: Math.min(4, bank[LEGENDS_ITEMS.bar]!) },
    ]);
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

function summonPrayer(q: QuestPrepHandle, fight: LegendsSummon, count = (id: number) => q.cnt(id)) {
    const base = q.s.sdk.getSkill('Prayer')?.baseLevel;
    if (!base) throw Error('Legends summon needs observed base Prayer');
    return legendsSummonPrayer(fight, base, q.st()?.prayers?.prayerPoints ?? 0, count);
}

export async function enterLegendsOctagram(q: QuestPrepHandle, cross: () => Promise<void>): Promise<void> {
    await prepareLegendsSummon(q, 'fire');
    await cross();
    // legends_fire_wall_walk teleports then calls p_delay(1). World processes inputs
    // before clearing the delay on tick +2, so the book first works on +3.
    await q.waitTicks(2);
}

// Summoning can delay the player through the first attack. Verify the dose and the points before the trigger.
export async function prepareLegendsSummon(q: QuestPrepHandle, fight: LegendsSummon): Promise<void> {
    const points = () => q.st()?.prayers?.prayerPoints ?? 0;
    let plan = summonPrayer(q, fight);
    while (plan.needed && plan.doses) {
        await q.guard(`prepare ${fight} summon`);
        const pot = [...LEGENDS_PRAYER_POTS].reverse().find(id => q.has(id));
        const slot = pot === undefined ? undefined : q.slot(pot);
        if (slot === undefined) return q.fail(`missing prayer dose before ${fight} summon`);
        const before = points();
        const sent = q.s.tick();
        await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'Legends summon prayer' });
        const observed = await q.waitUntil(() => points() > before && summonPrayer(q, fight).doses === plan.doses - 1, 5);
        if (!observed) return q.fail(`unconfirmed prayer dose before ${fight} summon`);
        // Both another sip and the wall input are blocked until the potion delay clears.
        const remaining = recordOpHeldInputDelay(q.s, sent, POTION_INPUT_DELAY) - q.s.tick();
        if (remaining > 0) await q.waitTicks(remaining);
        plan = summonPrayer(q, fight);
    }
    if (!plan.after && points() <= plan.drain) return q.fail(`insufficient Prayer for ${fight} summon: ${points()} <= ${plan.drain}`);
}

/** The kit of the first demon. False without the Book of binding: the gem room gives another one, for the kit of the trials (soloSwapB) from the same bank. */
export async function soloSwapBFight(q: QuestPrepHandle): Promise<boolean> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg B fight', SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    if ((bank[LEGENDS_ITEMS.book] ?? 0) < 1) {
        await closeBankChecked(q);
        return false;
    }
    bank = await goldForBowl(q, bank, 'shilo bank seg B fight');
    const altarTrip = !summonPrayer(q, 'fire', id => bank[id] ?? 0).covered;
    await withdrawIdsChecked(q, shiloSwapLoadout('B_FIGHT', bank, altarTrip));
    await closeBankChecked(q);
    if (!q.has(LEGENDS_ITEMS.book) || ![LEGENDS_ITEMS.bowlPure, LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bar].some(id => q.has(id))) {
        await q.fail(`LEG_B2 swap left the book or the bowl behind: pack ${q.inv().map((it) => it.id).join(',')}`);
    }
    if (altarTrip) await rechargeAtAltar(q, { reserveSegELaw: true });
    else await exitShiloVillage(q);
    return true;
}

/** Without a blessed bowl in the open Shilo bank: the bars and the hammer of another one. The bank is open again after it. */
async function goldForBowl(q: QuestPrepHandle, bank: Record<number, number>, label: string): Promise<Record<number, number>> {
    if (await legendsTrialGoodsAgain(q, 'TREE')) bank = await backToShilo(q, label);
    if ([LEGENDS_ITEMS.bowlPure, LEGENDS_ITEMS.bowlBless].some(id => (bank[id] ?? 0) > 0)) return bank;
    return shiloTools(q, bank, label, obliShiloBuySpecs({ needPapyrus: 0, needCharcoal: 0, needHammer: (bank[LEGENDS_ITEMS.hammer] ?? 0) === 0, needChisel: false, needRope: false, needVialWater: false }));
}

/** Tools from Obli's store in Shilo Village, from an open bank. The bank is open again after it. */
async function shiloTools(q: QuestPrepHandle, bank: Record<number, number>, label: string, specs: ReturnType<typeof obliShiloBuySpecs>): Promise<Record<number, number>> {
    if (specs.length === 0 || (bank[LEGENDS_ITEMS.coins] ?? 0) < 50) return bank;
    await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: Math.min(200, bank[LEGENDS_ITEMS.coins]!) }]);
    await fromBank(q, () => q.walk('to obli shilo tools', [{ ...OBLI_SHILO_STORE, tol: 1 }]));
    await buyFromNpcShop(q, /^obli$/i, specs);
    await openBankChecked(q, `${label} post tools`, SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    return bankCounts(q.s);
}

/** What the Yommi tree needs after a death, from the Shilo bank: the axe, the seeds and the bowl or its gold. A banked totem comes instead. */
export async function soloSwapTree(q: QuestPrepHandle): Promise<void> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank tree', SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    const totem = (bank[LEGENDS_ITEMS.totem] ?? 0) > 0;
    if (!totem) bank = await goldForBowl(q, bank, 'shilo bank tree');
    await withdrawIdsChecked(q, shiloSwapLoadout(totem ? 'E' : 'TREE', bank));
    await closeBankChecked(q);
    await exitShiloVillage(q);
}

/** Stage 45 after a death: the gilded totem and the map for Radimus from the bank, with the kit of the way to a lost one. */
export async function legendsHandInGoods(q: QuestPrepHandle): Promise<void> {
    await openBankChecked(q, 'legends hand-in bank');
    await depositAllExcept(q, new Set([]));
    await withdrawIdsChecked(q, shiloSwapLoadout('A', bankCounts(q.s), true));
    await closeBankChecked(q);
}

/** Makes a second orb when the bank has none, and buys the runes of its charge when they are short, from an open bank. The bank is open again after it. */
async function orbAgain(q: QuestPrepHandle, bank: Record<number, number>): Promise<Record<number, number>> {
    const spell = legendsOrbSpell(id => bank[id] ?? 0, q.s.sdk.getSkill?.('Magic')?.baseLevel ?? 1)?.spell;
    console.log(`LEGENDS_ORB_AGAIN ${JSON.stringify({ spell: spell ?? null, cosmic: bank[LEGENDS_ITEMS.cosmic] ?? 0, glass: bank[LEGENDS_ITEMS.moltenGlass] ?? 0 })}`);
    if (!bank[LEGENDS_ITEMS.orb]) await acquireUnpoweredOrb(q, bank);
    bank = await openBankChecked(q, 'legends gear bank');
    if (!spell) {
        await withdrawIdsChecked(q, [{ id: LEGENDS_ITEMS.coins, amount: Math.min(1000, bank[LEGENDS_ITEMS.coins] ?? 0) }]);
        await fromBank(q, () => q.travel('to betty', { ...BETTY_RUNE_SHOP, tol: 2 }));
        await buyFromNpcShop(q, /^betty$/i, [{ id: LEGENDS_ITEMS.water, pattern: /^water rune$/i, wantTotal: LEGENDS_ORB_RUNES }]);
        bank = await openBankChecked(q, 'legends gear bank after betty');
    }
    return bank;
}

/**
 * The magic gate of the caves keeps the orb and its runes. An account that left the caves by a teleport or a death makes
 * a second orb here, before the walk back to Shilo.
 */
export async function soloOrbForCaves(q: QuestPrepHandle): Promise<void> {
    const armed = () => (q.st()?.equipment ?? []).some((e: any) => e?.slot === 3);
    if (q.has(LEGENDS_ITEMS.orb) && armed()) return;
    let bank = await openBankChecked(q, 'legends orb bank');
    if (!q.has(LEGENDS_ITEMS.orb) && (bank[LEGENDS_ITEMS.orb] ?? 0) === 0) {
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        bank = await orbAgain(q, bank);
    }
    // The ship to Entrana takes no gear, so all of it lies in the bank after that trip.
    if (armed()) await closeBankChecked(q);
    else await equipBestCombatGear(q, bank);
}

export async function soloSwapC(q: QuestPrepHandle): Promise<void> {
    await enterShiloVillage(q);
    let bank = await openBankChecked(q, 'shilo bank seg C', SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    if (await legendsTrialGoodsAgain(q, 'C')) bank = await backToShilo(q, 'shilo bank seg C');
    const missingCTools = obliShiloBuySpecs({
        needPapyrus: 0,
        needCharcoal: 0,
        needHammer: ![LEGENDS_ITEMS.bowlBless, LEGENDS_ITEMS.bowlPure, LEGENDS_ITEMS.hammer].some(id => (bank[id] ?? 0) > 0),
        needChisel: false,
        needRope: (bank[LEGENDS_ITEMS.rope] ?? 0) === 0,
        needVialWater: (bank[LEGENDS_ITEMS.bravery] ?? 0) === 0 && (bank[LEGENDS_ITEMS.vialWater] ?? 0) === 0,
    });
    bank = await shiloTools(q, bank, 'shilo bank seg C', missingCTools);
    await withdrawIdsChecked(q, shiloSwapLoadout('C', bank, false, q.s.sdk.getSkill?.('Magic')?.baseLevel));
    await closeBankChecked(q);
    if (!(await rechargeForLegendsCaves(q))) await exitShiloVillage(q);
}

// The first summon drains 90% of base Prayer. Recharge before the crystal caves while the ship fare and teleport
// runes are available, then stop at Brimhaven dock (skipping Hajedy + Shilo exit) to walk directly to Palm -> Vine.
export async function rechargeForLegendsCaves(q: QuestPrepHandle): Promise<boolean> {
    // Each walk of this trip can cast a teleport of its own, not only the first one.
    q.keepForQuest?.(legendsOrbKeep(q.cnt, q.s.sdk.getSkill?.('Magic')?.baseLevel ?? 1));
    const base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 47;
    const points = q.st()?.prayers?.prayerPoints ?? 0;
    const water = summonPrayer(q, 'water');
    if (!needsLegendsCavesAltarRecharge(base, points, water)) return false;
    await rechargeAtAltar(q, { toBelt: false, returnToBrimhaven: true, waterReserve: 30, reserveSegELaw: true });
    return true;
}

/** Before the last fight: the kit and every meal of a bank, and the altar when the potions do not pay for the summon. */
export async function soloRestockE(q: QuestPrepHandle, walkOut: () => Promise<void> = async () => {}): Promise<void> {
    const carried = summonPrayer(q, 'final');
    const line = (q.s.sdk.getSkill?.('Hitpoints')?.baseLevel ?? 99) + LEGENDS_FINAL_HEAL;
    const short = () => q.hp() + mealHeal(q.inv()) < line;
    if (mealHeal(q.inv()) >= LEGENDS_KIT_HEAL && carried.doses && carried.covered && !short()) return;
    // The altar is on the mainland. A trip to it casts the teleport in the jungle and uses the bank beside the altar. A hurt
    // account casts too: the way to Shilo Village goes past the jungle and its Undead Ones.
    const known = bankCounts(q.s), hurt = q.hp() < (q.s.sdk.getSkill?.('Hitpoints')?.baseLevel ?? 99) * 0.6;
    const direct = (hurt || !summonPrayer(q, 'final', id => q.cnt(id) + (known[id] ?? 0)).covered)
        && await leaveKaramjaForAltar(q, { reserveSegELaw: true }) !== null;
    if (!direct) {
        await walkOut();
        await enterShiloVillage(q);
    }
    let bank = await openBankChecked(q, 'legends bank seg E', direct ? undefined : SHILO_BANK);
    await depositAllExcept(q, new Set([]));
    bank = bankCounts(q.s);
    const altarTrip = !summonPrayer(q, 'final', id => bank[id] ?? 0).covered;
    await withdrawIdsChecked(q, shiloSwapLoadout('E', bank, altarTrip || direct));
    await closeBankChecked(q);
    await equipFirstOwned(q, prepMeleeTier(q, bank, { slash: true }));
    if (!direct && !short() && summonPrayer(q, 'final').covered) return exitShiloVillage(q);
    if (short()) {
        await leaveKaramjaForAltar(q, { reserveSegELaw: true });
        await stealMeals(q, line);
    }
    await rechargeAtAltar(q, { reserveSegELaw: true });
}

async function talkChoiceUntil(
    q: QuestPrepHandle,
    label: string,
    npcId: number,
    pats: readonly RegExp[],
    done: () => boolean,
    maxTicks = 80,
): Promise<void> {
    const deadline = q.s.tick() + maxTicks;
    let lastTalk = -99;
    while (!done() && q.s.tick() < deadline) {
        await q.guard(label);
        if (q.dialogOpen()) {
            const dlg = q.st()?.dialog;
            if (dlg && !dlg.isWaiting) {
                const opts = (dlg.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text ?? ''));
                if (opts.length) {
                    const match = pats.map((re) => opts.find((o: any) => re.test(o.text ?? ''))).find(Boolean);
                    await q.s.sdk.sendClickDialog(match ? match.index : 0);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
        } else if (q.s.tick() - lastTalk >= 6) {
            const target = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === npcId).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (target) {
                lastTalk = q.s.tick();
                await q.talkTo(target);
            }
        }
        await q.waitTicks(1);
    }
    if (!done()) await q.fail(`${label}: failed`);
}

export async function leaveKaramjaForAltar(
    q: QuestPrepHandle,
    opts: { waterReserve?: number; reserveSegELaw?: boolean } = {},
): Promise<LegendsAltarTeleport> {
    // The cast spends only runes above the quest keep (the wall laws before the cave wall, or Charge Water Orb waters).
    const kept = (id: number) => q.keptForQuest?.()?.get(id) ?? 0;
    if (z(q) < 2900 || z(q) > 3050 || x(q) < 2750 || x(q) > 2950) return null;
    const choice = chooseLegendsAltarTeleport({
        freeLaws: q.cnt(LEGENDS_ITEMS.law) - kept(LEGENDS_ITEMS.law),
        freeWaters: q.cnt(LEGENDS_ITEMS.water) - Math.max(kept(LEGENDS_ITEMS.water), opts.waterReserve ?? 0),
        freeAirs: q.cnt(LEGENDS_ITEMS.air) - kept(LEGENDS_ITEMS.air),
        magicLevel: q.s.sdk.getSkill('Magic')?.baseLevel ?? 1,
        plagueCityComplete: isQuestComplete(q, 'Plague City'),
        reserveSegELaw: opts.reserveSegELaw,
    });
    if (choice === 'ardougne') {
        const landed = await castUntilLanded(q.s, 'magic:ardougne_teleport', () => Math.abs(x(q) - 2661) <= 5 && Math.abs(z(q) - 3301) <= 5);
        if (landed) return 'ardougne';
    }
    if (choice === 'camelot' || (choice === 'ardougne' && q.cnt(LEGENDS_ITEMS.law) - kept(LEGENDS_ITEMS.law) >= 1 && q.cnt(LEGENDS_ITEMS.air) - kept(LEGENDS_ITEMS.air) >= 5)) {
        const landed = await castUntilLanded(q.s, 'magic:camelot_teleport', () => Math.abs(x(q) - 2757) <= 5 && Math.abs(z(q) - 3478) <= 5);
        return landed ? 'camelot' : null;
    }
    return null;
}

export async function rechargePrayerForBlessing(q: QuestPrepHandle): Promise<void> {
    await rechargeAtAltar(q, { reserveSegELaw: true });
}

async function rechargeAtAltar(
    q: QuestPrepHandle,
    opts: { toBelt?: boolean; returnToBrimhaven?: boolean; waterReserve?: number; reserveSegELaw?: boolean } = {},
): Promise<void> {
    const landed = await leaveKaramjaForAltar(q, opts);
    const useArdyAltar = landed === 'ardougne'
        || Math.max(Math.abs(x(q) - ARDOUGNE_CHURCH_ALTAR.x), Math.abs(z(q) - ARDOUGNE_CHURCH_ALTAR.z))
            < Math.max(Math.abs(x(q) - 2694), Math.abs(z(q) - 3462));
    await q.travel(
        useArdyAltar ? 'ardy altar recharge' : 'seers altar recharge',
        useArdyAltar ? { ...ARDOUGNE_CHURCH_ALTAR, tol: 2 } : { x: 2694, z: 3462, tol: 2 },
    );
    const basePrayer = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 47;
    for (let i = 0; i < 6 && (q.st()?.prayers?.prayerPoints ?? 0) < basePrayer; i++) {
        await q.guard('pray altar');
        const altar = q.findLoc((l: any) => l.id === 409 || /altar/i.test(l.name ?? ''));
        if (altar) await q.opLoc(altar, 1);
        await q.waitUntil(() => (q.st()?.prayers?.prayerPoints ?? 0) >= basePrayer, 8);
    }
    await q.travel('to barnaby post altar', { x: 2681, z: 3275, tol: 3 });
    await talkChoiceUntil(q, 'barnaby return', 381, [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), 80);
    for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
        await q.guard('plank return');
        if (q.dialogOpen()) { await shutDialog(q); continue; }
        const plank = q.findLoc((l: any) => /^gangplank$/i.test(l.name ?? ''));
        if (plank) await q.opLoc(plank, q.opIndex(plank, /cross/i));
        await q.waitUntil(() => q.lvl() === 0, 10);
    }
    if (opts.returnToBrimhaven) return;
    await q.walk('to hajedy return', [{ x: 2779, z: 3213, tol: 3 }]);
    await talkChoiceUntil(q, 'hajedy return', 510, [/^Yes please, I'd like to go to Shilo Village\.$/i], () => q.near(2834, 2951, 4), 80);
    await exitShiloVillage(q);
    if (opts.toBelt !== false) {
        await q.walk('to belt north post altar', [{ x: 2866, z: 2941, tol: 2 }, { x: 2816, z: 2940, tol: 0 }]);
    }
}

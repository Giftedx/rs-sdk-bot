// Iron Man Fletching 1 -> 99 specialist (strict solo, zero Wilderness, <= 6 hours real time).
//
// Route overview (verified against server/content & server/engine rev 289):
//   1. Skip Tutorial Island (1-2t), sell starter junk at Lumbridge General Store (>=60 gp), pick Lumbridge Men to
//      Thieving 5, loot static Knife spawn (3224,3202).
//   2. Sail Port Sarim -> Musa Point -> Brimhaven -> Ardougne (60 gp, zero-death route around White Wolf Mountain).
//   3. Earn ~75k gp in Ardougne: Baker's stall tucked tile (5->25 + cakes) -> Warrior women (25->40) -> Guards (40->55)
//      -> Knights (55->99, stun-relog with West Knight refuge at 2582,3297). Buy Iron axe at Aemad (2613,3294, 72 gp).
//   4. Sail Ardougne -> Brimhaven -> Musa Point -> Port Sarim. Buy ~8,100 feathers at Gerrant (3013,3225, base 1000 @
//      1t restock) in adaptive batches (~150/visit) with logged-out restock waits.
//   5. Sail Port Sarim -> Ardougne -> Catherby Hickton (2822,3442). Visit 0 buys initial top-of-shelf arrowheads to
//      start Hickton's restock clock while chopping ~540 normal logs (3-tick knife reset -> arrow shafts) at the nearby
//      Catherby/Camelot normal trees (2762,3471..2776,3464) and weaving headless arrows on walks.
//   6. Hickton loop (adaptive to live shelf stock, prices, coins, and remaining 6h wall-clock budget): sell previous
//      finished steel/mithril/adamant/rune arrows (base stock 0 -> Iron Man legal), buy optimal marginal gp/XP mix of
//      bronze..rune arrowheads (refusing overstocked or unstocked items), attach at 5/t, log out to restock, finish 99.
//
// Usage: bun scripts/iron-fletching-specialist.ts <account> [CAP=10125] [MAX_WALL_MIN=345] [TARGET_LEVEL=99]
import { existsSync, writeSync } from 'node:fs';
import { countById } from '../packages/core/src/inventory-count';
import { RELOG_PENALTY_TICKS } from '../packages/core/src/relog-cost';
import { levelForXp, xpForLevel } from '../packages/core/src/xp-curve';
import type { Session } from '../packages/core/src/inprocess';
import type { NormalizedGatherConfig } from '../packages/workers/src/gather/types';

export const TICK_MS = 400;
export const USER_EVENT_CAP = 5;
export const NO_PROGRESS_LIMIT_TICKS = 200;
export const HARD_WALL_LIMIT_MS = 6 * 3_600_000;
export const DEFAULT_TARGET_WALL_MS = 345 * 60_000; // 5h 45m (15 min safety margin under 6h)
export const DEFAULT_CAP_TICKS = 10_125;
export const XP_99 = xpForLevel(99); // 998,458 (server/engine/src/engine/entity/Player.ts:77-85)

export const OBJ = {
    COINS: 995,
    KNIFE: 946,
    LOGS: 1511,
    ARROW_SHAFT: 52,
    HEADLESS_ARROW: 53,
    FEATHER: 314,
    BRONZE_AXE: 1351,
    IRON_AXE: 1349,
    STEEL_AXE: 1353,
    CAKE: 1891,
    CAKE_2_3: 1893,
    CAKE_SLICE: 1895,
    CHOCOLATE_SLICE: 1901,
    BREAD: 2309,
    SHRIMP: 315,
    BRONZE_TIP: 39,
    IRON_TIP: 40,
    STEEL_TIP: 41,
    MITHRIL_TIP: 42,
    ADAMANT_TIP: 43,
    RUNE_TIP: 44,
    BRONZE_ARROW: 882,
    IRON_ARROW: 884,
    STEEL_ARROW: 886,
    MITHRIL_ARROW: 888,
    ADAMANT_ARROW: 890,
    RUNE_ARROW: 892,
} as const;

export const FOOD_EAT_ORDER: readonly number[] = [
    OBJ.CAKE_SLICE,
    OBJ.CAKE_2_3,
    OBJ.CAKE,
    OBJ.CHOCOLATE_SLICE,
    OBJ.BREAD,
    OBJ.SHRIMP,
];

export const FOOD_BITES: Readonly<Record<number, number>> = {
    [OBJ.CAKE]: 3,
    [OBJ.CAKE_2_3]: 2,
    [OBJ.CAKE_SLICE]: 1,
    [OBJ.CHOCOLATE_SLICE]: 1,
    [OBJ.BREAD]: 1,
    [OBJ.SHRIMP]: 1,
};

export const AXE_IDS_BEST_FIRST: readonly number[] = [OBJ.STEEL_AXE, OBJ.IRON_AXE, OBJ.BRONZE_AXE];

/** Starter pack items sold at Lumbridge General Store (generalshop1: buy=400, delta=30) to raise >=60 gp boat fare. */
export const STARTER_SELL_ITEMS: readonly { id: number; maxQty: number }[] = [
    { id: 841, maxQty: 1 },  // shortbow (20 gp)
    { id: 1277, maxQty: 1 }, // bronze_sword (10 gp)
    { id: 1171, maxQty: 1 }, // wooden_shield (8 gp)
    { id: 1205, maxQty: 1 }, // bronze_dagger (4 gp)
    { id: 2309, maxQty: 1 }, // bread (4 gp)
    { id: 315, maxQty: 1 },  // shrimp (2 gp)
    { id: 303, maxQty: 1 },  // net (2 gp)
    { id: 556, maxQty: 10 }, // airrune (1 gp ea for first ~6)
    { id: 555, maxQty: 6 },  // waterrune (1 gp ea)
    { id: 557, maxQty: 4 },  // earthrune (1 gp ea)
    { id: 558, maxQty: 5 },  // mindrune (1 gp ea)
];

/** Starter junk dropped to keep inventory free for logs, cakes, and stackable fletching supplies. */
export const STARTER_DROP_IDS: ReadonlySet<number> = new Set([590, 1925, 1931, 1265, 882, 559, 556, 555, 557, 558]);

export interface ArrowTierSpec {
    readonly name: 'bronze' | 'iron' | 'steel' | 'mithril' | 'adamant' | 'rune';
    readonly tipId: number;
    readonly arrowId: number;
    readonly reqLevel: number;
    readonly xpPerArrow: number;      // 25x XP per arrow attached (arrows.dbrow * 2.5)
    readonly tipCost: number;         // arrows.obj cost
    readonly arrowCost: number;       // skill_combat/configs/ranged/arrows.obj cost
    readonly baseStock: number;       // catherby.inv [archeryshop2]
    readonly restockTicks: number;    // catherby.inv [archeryshop2]
    readonly arrowBaseStock: number;  // catherby.inv [archeryshop2]
    readonly arrowDecayTicks: number; // catherby.inv [archeryshop2]
    readonly sellAtHickton: boolean;  // steel..rune have base stock 0 (allstock=no)
}

export const HICKTON_TIERS: readonly ArrowTierSpec[] = [
    { name: 'bronze', tipId: OBJ.BRONZE_TIP, arrowId: OBJ.BRONZE_ARROW, reqLevel: 1, xpPerArrow: 32.5, tipCost: 1, arrowCost: 1, baseStock: 1000, restockTicks: 10, arrowBaseStock: 1000, arrowDecayTicks: 10, sellAtHickton: false },
    { name: 'iron', tipId: OBJ.IRON_TIP, arrowId: OBJ.IRON_ARROW, reqLevel: 15, xpPerArrow: 62.5, tipCost: 2, arrowCost: 3, baseStock: 800, restockTicks: 20, arrowBaseStock: 800, arrowDecayTicks: 20, sellAtHickton: false },
    { name: 'steel', tipId: OBJ.STEEL_TIP, arrowId: OBJ.STEEL_ARROW, reqLevel: 30, xpPerArrow: 125.0, tipCost: 6, arrowCost: 12, baseStock: 600, restockTicks: 40, arrowBaseStock: 0, arrowDecayTicks: 1000, sellAtHickton: true },
    { name: 'mithril', tipId: OBJ.MITHRIL_TIP, arrowId: OBJ.MITHRIL_ARROW, reqLevel: 45, xpPerArrow: 187.5, tipCost: 16, arrowCost: 32, baseStock: 400, restockTicks: 40, arrowBaseStock: 0, arrowDecayTicks: 2000, sellAtHickton: true },
    { name: 'adamant', tipId: OBJ.ADAMANT_TIP, arrowId: OBJ.ADAMANT_ARROW, reqLevel: 60, xpPerArrow: 250.0, tipCost: 40, arrowCost: 80, baseStock: 200, restockTicks: 40, arrowBaseStock: 0, arrowDecayTicks: 3000, sellAtHickton: true },
    { name: 'rune', tipId: OBJ.RUNE_TIP, arrowId: OBJ.RUNE_ARROW, reqLevel: 75, xpPerArrow: 312.5, tipCost: 200, arrowCost: 400, baseStock: 100, restockTicks: 40, arrowBaseStock: 0, arrowDecayTicks: 4000, sellAtHickton: true },
];

export const HICKTON_SHOP = { sellMult: 1000, buyMult: 500, delta: 10 } as const; // catherby.npc:109-111
export const GERRANT_FEATHER = { id: OBJ.FEATHER, cost: 2, baseStock: 1000, restockTicks: 1, sellMult: 1000, buyMult: 700, delta: 10 } as const; // port_sarim.inv:93, port_sarim.npc:286-288
export const AEMAD_IRON_AXE = { id: OBJ.IRON_AXE, cost: 56, baseStock: 2, restockTicks: 100, sellMult: 1300, buyMult: 400, delta: 20 } as const; // ardougne_east.inv:63, ardougne_east.npc:667-669

export const SHAFT_XP_PER_LOG = 187.5;    // cut_logs.rs2:71,102 (15 shafts * 5 * 2.5)
export const HEADLESS_XP_PER_ARROW = 25;  // arrows.rs2:46 (10 * 2.5)
export const SHAFTS_PER_LOG = 15;
export const ARROWS_PER_CLICK = 15;

export interface Tile { readonly x: number; readonly z: number; readonly level?: number }

export const SPOTS = {
    LUMBRIDGE_SPAWN: { x: 3222, z: 3222, level: 0 },
    LUMBRIDGE_GEN_STORE: { x: 3212, z: 3247, level: 0 },
    LUMBRIDGE_KNIFE: { x: 3224, z: 3202, level: 0 },
    PORT_SARIM_SAILORS: { x: 3028, z: 3221, level: 0 },
    GERRANT: { x: 3013, z: 3225, level: 0 },
    MUSA_DECK: { x: 2956, z: 3143, level: 1 },
    MUSA_CUSTOMS: { x: 2953, z: 3147, level: 0 },
    BRIMHAVEN_CUSTOMS: { x: 2772, z: 3225, level: 0 },
    BRIMHAVEN_DECK: { x: 2775, z: 3234, level: 1 },
    PORT_SARIM_DECK: { x: 3032, z: 3217, level: 1 },
    ARDY_DECK: { x: 2683, z: 3268, level: 1 },
    ARDY_BARNABY: { x: 2679, z: 3275, level: 0 },
    ARDY_MARKET: { x: 2654, z: 3304, level: 0 },
    ARDY_MEN: { x: 2621, z: 3293, level: 0 },
    ARDY_BAKER_TUCK: { x: 2669, z: 3310, level: 0 },
    ARDY_WARRIORS: { x: 2631, z: 3297, level: 0 },
    ARDY_GUARDS: { x: 2660, z: 3309, level: 0 },
    ARDY_KNIGHTS: { x: 2661, z: 3306, level: 0 },
    ARDY_WEST_KNIGHT: { x: 2582, z: 3297, level: 0 },
    AEMAD_SHOP: { x: 2613, z: 3294, level: 0 },
    HICKTON: { x: 2822, z: 3442, level: 0 },
    CATHERBY_TREE_HUB: { x: 2773, z: 3468, level: 0 },
    SEERS_KNIFE: { x: 2704, z: 3475, level: 0 },
} as const;

/** Ship disembark (`_off`) vs boarding (`_on`) gangplank loc IDs (server/content/scripts/_unpack/225/all.loc). */
export const DISEMBARK_PLANK_IDS: ReadonlySet<number> = new Set([2082, 2084, 2086, 2088, 2413, 2415]);
export const BOARD_PLANK_IDS: ReadonlySet<number> = new Set([2081, 2083, 2085, 2087, 2412, 2414]);

export function pickExitGangplank<T extends { readonly id: number; readonly name?: string; readonly distance?: number; readonly optionsWithIndex?: readonly { text: string; opIndex: number }[] }>(
    nearbyLocs: readonly T[],
): { plank: T; opIndex: number } | undefined {
    const byDist = (a: T, b: T) => (a.distance ?? 99) - (b.distance ?? 99);
    const exact = nearbyLocs.filter(l => DISEMBARK_PLANK_IDS.has(l.id)).sort(byDist)[0];
    const fallback = nearbyLocs
        .filter(l => /^gangplank$/i.test(l.name ?? '') && !BOARD_PLANK_IDS.has(l.id))
        .sort(byDist)[0];
    const plank = exact ?? fallback;
    if (!plank) return undefined;
    const opIndex = plank.optionsWithIndex?.find(o => /cross/i.test(o.text))?.opIndex ?? 1;
    return { plank, opIndex };
}

/** Safe normal trees west of Catherby (server/content/maps/m43_54.jm2, zero aggressive NPCs). */
export const CATHERBY_NORMAL_TREES: readonly Tile[] = [
    { x: 2762, z: 3471 }, { x: 2763, z: 3474 }, { x: 2764, z: 3472 },
    { x: 2766, z: 3464 }, { x: 2766, z: 3467 }, { x: 2768, z: 3457 },
    { x: 2768, z: 3474 }, { x: 2769, z: 3470 }, { x: 2770, z: 3461 },
    { x: 2770, z: 3467 }, { x: 2771, z: 3463 }, { x: 2775, z: 3472 },
    { x: 2776, z: 3464 },
];

export interface ThievingTierSpec {
    readonly name: 'man' | 'warrior' | 'guard' | 'knight';
    readonly minLevel: number;
    readonly stunDamage: number;
    readonly coinsPerPick: number;
    readonly pattern: RegExp;
    readonly anchor: Tile;
}

export const THIEVING_TIERS: readonly ThievingTierSpec[] = [
    { name: 'man', minLevel: 1, stunDamage: 1, coinsPerPick: 3, pattern: /^(man|woman)$/i, anchor: SPOTS.LUMBRIDGE_SPAWN },
    { name: 'warrior', minLevel: 25, stunDamage: 2, coinsPerPick: 18, pattern: /^warrior woman$/i, anchor: SPOTS.ARDY_WARRIORS },
    { name: 'guard', minLevel: 40, stunDamage: 2, coinsPerPick: 30, pattern: /^guard$/i, anchor: SPOTS.ARDY_GUARDS },
    { name: 'knight', minLevel: 55, stunDamage: 3, coinsPerPick: 50, pattern: /^knight of ardougne$/i, anchor: SPOTS.ARDY_KNIGHTS },
];

// ============================================================================
// 1. EXACT SERVER SHOP PRICING & IRON MAN LEGALITY (shop.rs2:186-200, Player.ts:2081-2094)
// ============================================================================

export function calcShopValue(baseCost: number, haggle: number, mult: number, diff: number): number {
    const d = Math.min(1000, Math.max(-5000, diff));
    let int5 = Math.min(1000, Math.max(-5000, d * haggle));
    int5 = Math.max(100, mult - int5);
    return Math.floor((int5 * baseCost) / 1000);
}

/** Exact buy price for the next 1 unit when shop holds `curStock` against `baseStock`. */
export function shopBuyPrice(baseCost: number, baseStock: number, curStock: number, sellMult = 1000, delta = 10): number {
    return Math.max(1, calcShopValue(baseCost, delta, sellMult, curStock - baseStock));
}

/** Exact total buy cost for `qty` sequential units starting from `startStock`. */
export function shopBuyCost(baseCost: number, baseStock: number, startStock: number, qty: number, sellMult = 1000, delta = 10): number {
    let total = 0;
    for (let i = 0; i < qty; i++) total += shopBuyPrice(baseCost, baseStock, startStock - i, sellMult, delta);
    return total;
}

/** Exact sell price for the next 1 unit when shop holds `curStock` against `baseStock` (0 for Hickton arrows). */
export function shopSellPrice(baseCost: number, baseStock: number, curStock: number, buyMult = 500, delta = 10): number {
    const mod = baseStock === -1 ? curStock : Math.max(0, curStock - baseStock);
    return calcShopValue(baseCost, delta, buyMult, mod);
}

/** Exact total sell revenue for `qty` sequential units starting from `startStock`. */
export function shopSellRevenue(baseCost: number, baseStock: number, startStock: number, qty: number, buyMult = 500, delta = 10): number {
    let total = 0;
    for (let i = 0; i < qty; i++) total += shopSellPrice(baseCost, baseStock, startStock + i, buyMult, delta);
    return total;
}

/**
 * Iron Man shop legality check (Player.ts:2081-2088, shop.rs2:64-66):
 * - Base stock MUST be > 0 (never buy player-sold unstocked items).
 * - Current stock MUST be > 0 and <= baseStock (never buy overstocked units below normal price).
 */
export function isLegalIronmanShopBuy(curStock: number, baseStock: number): boolean {
    return baseStock > 0 && curStock > 0 && curStock <= baseStock;
}

/** Maximum legal buy count from `curStock` without touching overstocked units (`curStock > baseStock` -> 0). */
export function legalIronmanBuyableStock(curStock: number, baseStock: number): number {
    return isLegalIronmanShopBuy(curStock, baseStock) ? curStock : 0;
}

/** Breaks a shop quantity into Buy/Sell 10, 5, 1 packet amounts (shop.rs2:168-174). */
export function shopClickSteps(qty: number): (10 | 5 | 1)[] {
    const out: (10 | 5 | 1)[] = [];
    let left = Math.max(0, Math.floor(qty));
    while (left >= 10) { out.push(10); left -= 10; }
    while (left >= 5) { out.push(5); left -= 5; }
    while (left >= 1) { out.push(1); left -= 1; }
    return out;
}

// ============================================================================
// 2. SAFETY GUARDS (NO WILDERNESS, EAT BEFORE LETHAL HIT, 200-TICK WATCHDOG)
// ============================================================================

/** Exact Wilderness rectangle (surface z >= 3520 and Wilderness dungeons z >= 9920). */
export function isInWilderness(x: number, z: number): boolean {
    return x >= 2944 && x <= 3392 && ((z >= 3520 && z <= 3968) || (z >= 9920 && z <= 10368));
}

export function assertNotWilderness(x: number, z: number, label: string): void {
    if (isInWilderness(x, z)) {
        throw Error(`Wilderness forbidden for ${label}: (${x},${z})`);
    }
}

/** Eat strictly before any hit of `maxHit` can kill, with >=2 HP safety buffer (never >= maxHp). */
export function eatThresholdFor(maxHit: number, maxHp: number): number {
    const clampedMax = Math.max(2, maxHp);
    return Math.min(clampedMax - 1, Math.max(4, maxHit + 2));
}

export function needsEat(hp: number, maxHp: number, maxHit: number): boolean {
    return hp <= eatThresholdFor(maxHit, maxHp);
}

/** True when a pickpocket fail message arrived and a relog beats waiting out the 8-tick stun. */
export function shouldRelogForStun(relogEnabled: boolean, inCombat: boolean): boolean {
    return relogEnabled && !inCombat;
}

export function countFoodBites(inv: readonly { id: number; count?: number }[]): number {
    let bites = 0;
    for (const item of inv) bites += (FOOD_BITES[item.id] ?? 0) * (item.count ?? 1);
    return bites;
}

export function bestFoodSlot(inv: readonly { id: number; slot: number }[]): number | undefined {
    for (const id of FOOD_EAT_ORDER) {
        const hit = inv.find(i => i.id === id);
        if (hit) return hit.slot;
    }
    return undefined;
}

/**
 * Picks safe inventory slots to drop when the pack lacks free slots for shops, logs, fletching, or coins.
 * Never drops coins, knife, best axe, shafts, feathers, headless arrows, arrowheads, sellable arrows, or protected logs.
 */
export function slotsToFreeForSpace(
    inv: readonly InvItem[],
    minFreeSlots: number,
    opts: { readonly keepLogs?: boolean; readonly keepFood?: boolean } = {},
): number[] {
    const needed = Math.max(0, minFreeSlots - (28 - inv.length));
    if (needed === 0) return [];

    const bestAxeId = AXE_IDS_BEST_FIRST.find(id => inv.some(i => i.id === id));
    const protectedIds = new Set<number>([
        OBJ.COINS,
        OBJ.KNIFE,
        OBJ.ARROW_SHAFT,
        OBJ.FEATHER,
        OBJ.HEADLESS_ARROW,
        ...HICKTON_TIERS.map(t => t.tipId),
        ...HICKTON_TIERS.filter(t => t.sellAtHickton).map(t => t.arrowId),
    ]);
    if (bestAxeId !== undefined) protectedIds.add(bestAxeId);
    if (opts.keepLogs) protectedIds.add(OBJ.LOGS);

    const out: number[] = [];
    const seen = new Set<number>();
    const take = (pred: (it: InvItem) => boolean) => {
        for (const it of inv) {
            if (out.length >= needed) return;
            if (seen.has(it.slot) || protectedIds.has(it.id)) continue;
            if (pred(it)) {
                seen.add(it.slot);
                out.push(it.slot);
            }
        }
    };

    take(it => STARTER_DROP_IDS.has(it.id));
    take(it => it.id === OBJ.BRONZE_ARROW || it.id === OBJ.IRON_ARROW);
    take(it => AXE_IDS_BEST_FIRST.includes(it.id) && it.id !== bestAxeId);
    if (!opts.keepFood) {
        for (const foodId of FOOD_EAT_ORDER) take(it => it.id === foodId);
    }
    if (!opts.keepLogs) take(it => it.id === OBJ.LOGS);
    return out;
}

export interface ProgressSnapshot {
    readonly phase: string;
    readonly fletchingXp: number;
    readonly thievingXp: number;
    readonly woodcuttingXp: number;
    readonly coins: number;
    readonly shafts: number;
    readonly feathers: number;
    readonly headless: number;
    readonly totalTips: number;
    readonly x: number;
    readonly z: number;
    readonly level: number;
}

export interface ProgressTrackerState {
    lastKey: string;
    lastProgressTick: number;
}

export function progressKeyOf(s: ProgressSnapshot): string {
    const core = `${s.phase}|${s.fletchingXp}|${s.thievingXp}|${s.woodcuttingXp}|${s.coins}|${s.shafts}|${s.feathers}|${s.headless}|${s.totalTips}`;
    return s.phase === 'earn_coins' ? core : `${core}|${s.x},${s.z},${s.level}`;
}

/** Pure 200-tick no-progress watchdog: returns clear error text when stalled >= limit, else null. */
export function checkProgress(
    tracker: ProgressTrackerState,
    snap: ProgressSnapshot,
    tick: number,
    limit = NO_PROGRESS_LIMIT_TICKS,
): string | null {
    const key = progressKeyOf(snap);
    if (!tracker.lastKey || key !== tracker.lastKey) {
        tracker.lastKey = key;
        tracker.lastProgressTick = tick;
        return null;
    }
    const stalled = tick - tracker.lastProgressTick;
    if (stalled >= limit) {
        return `no progress for ${stalled} ticks in phase=${snap.phase} at=${snap.x},${snap.z},${snap.level} fletchXp=${snap.fletchingXp} thievXp=${snap.thievingXp} coins=${snap.coins} feathers=${snap.feathers} headless=${snap.headless}`;
    }
    return null;
}

export interface EarnCoinsWatchdogState {
    lastXp: number;
    lastCoins: number;
    lastProgressTick: number;
    stalledError: string | null;
}

export function createEarnCoinsWatchdog(xp: number, coins: number, tick: number): EarnCoinsWatchdogState {
    return { lastXp: xp, lastCoins: coins, lastProgressTick: tick, stalledError: null };
}

/** Fails fast when `limit` logged-in ticks pass in `earn_coins` without Thieving XP or coin growth (walking does not reset it). */
export function stepEarnCoinsWatchdog(
    state: EarnCoinsWatchdogState,
    sample: { readonly thievingXp: number; readonly coins: number; readonly tick: number; readonly x: number; readonly z: number },
    limit = NO_PROGRESS_LIMIT_TICKS,
): string | null {
    if (sample.thievingXp > state.lastXp || sample.coins > state.lastCoins) {
        state.lastXp = Math.max(state.lastXp, sample.thievingXp);
        state.lastCoins = Math.max(state.lastCoins, sample.coins);
        state.lastProgressTick = sample.tick;
        return null;
    }
    const stalled = sample.tick - state.lastProgressTick;
    if (stalled >= limit) {
        state.stalledError = `earn_coins no progress for ${stalled} ticks without xp or coins at=${sample.x},${sample.z} thievXp=${sample.thievingXp} coins=${sample.coins}`;
        return state.stalledError;
    }
    return null;
}

export function parseRelogCount(text: string | undefined): number {
    if (!text) return 0;
    const m = /\brelogs=(\d+)\b/.exec(text);
    return m ? Number(m[1]) : 0;
}

/** Edible food item IDs counted by `runGoldfarmKnights` (`FOOD_ORDER`). */
export const KNIGHT_FOOD_IDS: ReadonlySet<number> = new Set([
    OBJ.CAKE,
    OBJ.CAKE_2_3,
    OBJ.CAKE_SLICE,
    OBJ.CHOCOLATE_SLICE,
    OBJ.BREAD,
    333,
    329,
    379,
    385,
]);

/** Non-food stall loot dropped after `runArdougneStunRelogThieving` reaches level 55. */
export const STALL_CLUTTER_IDS: ReadonlySet<number> = new Set([950, 958, 442]);

/** Food reserve kept before entering `runGoldfarmKnights` on a 10 HP account (`FRAIL_RESERVE`). */
export const KNIGHT_MIN_FOOD_ITEMS = 6;

export function countKnightFoodItems(inv: readonly { id: number; count?: number }[]): number {
    let n = 0;
    for (const item of inv) {
        if (KNIGHT_FOOD_IDS.has(item.id)) n += item.count ?? 1;
    }
    return n;
}

/** Builds the `NormalizedGatherConfig` passed to shared `runThievingSession` (`knights`) for `earn_coins`. */
export function buildKnightGatherConfig(input: {
    readonly coinsShort: number;
    readonly targetCoins: number;
    readonly remainingTicks: number;
    readonly knightStunRelog: boolean;
    readonly demoOk?: string;
}): NormalizedGatherConfig {
    const capTicks = Math.max(1, Math.floor(input.remainingTicks));
    return {
        skill: 'thieving',
        method: 'knights',
        target: { capTicks },
        args: [],
        env: {
            TARGET_COINS: String(Math.max(1, Math.ceil(input.coinsShort))),
            TICKS: String(capTicks),
            BANK_AT: String(Math.max(25_000, Math.ceil(input.targetCoins) + 5_000)),
            KNIGHT_BANK_FIRST: '0',
            KNIGHT_REFUGE: `${SPOTS.ARDY_WEST_KNIGHT.x},${SPOTS.ARDY_WEST_KNIGHT.z}`,
            STUN_RELOG: input.knightStunRelog ? 'auto' : '0',
            THIEVING_STUN_MUX: '0',
            ...(input.demoOk !== undefined ? { DEMO_OK: input.demoOk } : {}),
        },
    };
}

// ============================================================================
// 3. PURE ROUTE CONFIG, STATE-DERIVED PHASE MACHINE & SHOP DECISION PLANNERS
// ============================================================================

export interface RouteConfig {
    readonly targetLevel: number;
    readonly targetXp: number;
    readonly capTicks: number;
    readonly maxWallMs: number;
    readonly gerrantBatch: number;
    readonly hicktonTargetVisits: number;
    readonly hicktonTargetGapTicks: number;
    readonly coinBufferGp: number;
    readonly arrowBufferCount: number;
    readonly knightStunRelog: boolean;
    readonly buyIronAxe: boolean;
}

export const DEFAULT_ROUTE_CONFIG: RouteConfig = {
    targetLevel: 99,
    targetXp: XP_99,
    capTicks: DEFAULT_CAP_TICKS,
    maxWallMs: DEFAULT_TARGET_WALL_MS,
    gerrantBatch: 150,           // 150 feathers = 450 gp (3.0 gp/ea), restocks in 150t (60 s)
    hicktonTargetVisits: 32,     // ~32 visits across ~225-235m Hickton restock (~7m/gap)
    hicktonTargetGapTicks: 1080, // ~7.2 min/gap: restocks 108 bronze, 54 iron, 27 steel/mith/addy/rune
    coinBufferGp: 2_500,         // absorbs live shop contention without extra Ardougne trip
    arrowBufferCount: 150,       // extra headless buffer so slight mix shifts never run short
    knightStunRelog: true,
    buyIronAxe: true,
};

export function parseIronFletchingArgs(
    argv: readonly string[],
    env: Readonly<Record<string, string | undefined>> = process.env,
): { account: string; cfg: RouteConfig } {
    const pos: string[] = [];
    const kv = new Map<string, string>();
    for (const raw of argv) {
        const eq = raw.indexOf('=');
        if (eq > 0 && !raw.startsWith('-')) kv.set(raw.slice(0, eq).toUpperCase(), raw.slice(eq + 1));
        else if (!raw.startsWith('-')) pos.push(raw);
    }
    const account = pos[0];
    if (!account) throw Error('usage: bun scripts/iron-fletching-specialist.ts <account> [CAP=10125] [MAX_WALL_MIN=335] [TARGET_LEVEL=99]');
    const get = (k: string) => kv.get(k) ?? env[k];
    const targetLevel = Number(get('TARGET_LEVEL') ?? 99);
    const capTicks = Number(get('CAP') ?? DEFAULT_CAP_TICKS);
    const maxWallMin = Number(get('MAX_WALL_MIN') ?? Math.round(DEFAULT_TARGET_WALL_MS / 60_000));
    const knightStunRelog = (get('KNIGHT_RELOG') ?? '1') !== '0';
    const buyIronAxe = (get('BUY_AXE') ?? '1') !== '0';
    if (!Number.isInteger(targetLevel) || targetLevel < 2 || targetLevel > 99) throw Error(`invalid TARGET_LEVEL=${targetLevel}`);
    if (!Number.isInteger(capTicks) || capTicks < 100) throw Error(`invalid CAP=${capTicks}`);
    if (!Number.isFinite(maxWallMin) || maxWallMin < 10 || maxWallMin > 360) throw Error(`invalid MAX_WALL_MIN=${maxWallMin} (expected 10..360)`);
    return {
        account,
        cfg: {
            ...DEFAULT_ROUTE_CONFIG,
            targetLevel,
            targetXp: xpForLevel(targetLevel),
            capTicks,
            maxWallMs: Math.min(HARD_WALL_LIMIT_MS, Math.round(maxWallMin * 60_000)),
            knightStunRelog,
            buyIronAxe,
        },
    };
}

export interface InvItem {
    readonly id: number;
    readonly slot: number;
    readonly count: number;
    readonly name?: string;
}

export interface AccountSnapshot {
    readonly x: number;
    readonly z: number;
    readonly level: number;
    readonly onTutorial: boolean;
    readonly hp: number;
    readonly maxHp: number;
    readonly inCombat: boolean;
    readonly fletchingXp: number;
    readonly fletchingLevel: number;
    readonly thievingXp: number;
    readonly thievingLevel: number;
    readonly woodcuttingXp: number;
    readonly woodcuttingLevel: number;
    readonly inv: readonly InvItem[];
    readonly worn: readonly { id: number }[];
    readonly bank: readonly { id: number; count: number }[];
}

export type WorkerPhase =
    | 'done'
    | 'tutorial'
    | 'withdraw_bank'
    | 'lumbridge_prep'
    | 'earn_coins'
    | 'buy_axe'
    | 'buy_feathers'
    | 'hickton_visit_0'
    | 'chop_shafts'
    | 'fletch_held'
    | 'hickton_loop';

export const BANK_SPOTS: readonly (Tile & { readonly name: string })[] = [
    { name: 'Lumbridge', x: 3208, z: 3220, level: 2 },
    { name: 'Ardougne South', x: 2655, z: 3283, level: 0 },
    { name: 'Catherby', x: 2809, z: 3441, level: 0 },
];

export function nearestBank(pos: Tile): Tile & { readonly name: string } {
    if (onEastMainland(pos.x, pos.z)) return BANK_SPOTS[0]!;
    return cheb(pos, BANK_SPOTS[2]!) < cheb(pos, BANK_SPOTS[1]!) ? BANK_SPOTS[2]! : BANK_SPOTS[1]!;
}

/** Relevant fletching supplies sitting in bank that a crash/relog resume should withdraw into the pack. */
export function bankItemsToWithdraw(snap: Pick<AccountSnapshot, 'inv' | 'worn' | 'bank'>): { id: number; count: number }[] {
    const out: { id: number; count: number }[] = [];
    const stackIds: number[] = [
        OBJ.COINS,
        OBJ.FEATHER,
        OBJ.ARROW_SHAFT,
        OBJ.HEADLESS_ARROW,
        ...HICKTON_TIERS.map(t => t.tipId),
        ...HICKTON_TIERS.filter(t => t.sellAtHickton).map(t => t.arrowId),
    ];
    for (const id of stackIds) {
        const qty = countById(snap.bank, id);
        if (qty > 0) out.push({ id, count: qty });
    }
    if (countById(snap.inv, OBJ.KNIFE) === 0 && countById(snap.bank, OBJ.KNIFE) > 0) {
        out.push({ id: OBJ.KNIFE, count: 1 });
    }
    const carryAxeRank = AXE_IDS_BEST_FIRST.findIndex(id => countById(snap.inv, id) > 0 || snap.worn.some(w => w.id === id));
    const bankAxeRank = AXE_IDS_BEST_FIRST.findIndex(id => countById(snap.bank, id) > 0);
    if (bankAxeRank !== -1 && (carryAxeRank === -1 || bankAxeRank < carryAxeRank)) {
        out.push({ id: AXE_IDS_BEST_FIRST[bankAxeRank]!, count: 1 });
    }
    return out;
}

export interface SupplyNeeds {
    readonly xpRemaining: number;
    readonly xpFromHeldShaftsAndFeathers: number;
    readonly xpFromHeldTips: number;
    readonly xpNeededFromFutureTips: number;
    readonly totalArrowsStillNeeded: number;
    readonly feathersShort: number;
    readonly shaftsShort: number;
    readonly sellableArrowsFloorGp: number;
    readonly estimatedTipNetGp: number;
    readonly estimatedFeatherGp: number;
    readonly coinsShort: number;
}

export function onEastMainland(x: number, z: number): boolean {
    return x >= 2945 && z >= 3160 && z < 3520;
}

export function onKaramja(x: number, z: number): boolean {
    return x >= 2740 && x <= 2990 && z >= 2880 && (z <= 3195 || (x <= 2830 && z <= 3240));
}

export function cheb(a: { x: number; z: number }, b: { x: number; z: number }): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
}

export function ownedCount(snap: Pick<AccountSnapshot, 'inv' | 'worn' | 'bank'>, id: number): number {
    return countById(snap.inv, id) + countById(snap.bank, id) + snap.worn.filter(w => w.id === id).length;
}

/** Floor sell value of held steel..rune arrows at Hickton (10% of arrowCost). */
export function heldSellableArrowsFloorValue(inv: readonly { id: number; count: number }[]): number {
    let gp = 0;
    for (const tier of HICKTON_TIERS) {
        if (!tier.sellAtHickton) continue;
        const qty = countById(inv, tier.arrowId);
        if (qty > 0) gp += qty * Math.floor((100 * tier.arrowCost) / 1000);
    }
    return gp;
}

/**
 * Estimates remaining feathers, arrow shafts, and coins needed to reach `cfg.targetXp` from the live state.
 * Uses the average Hickton multi-tier mix (~90.5 XP/tip, ~6.3 gp net/tip after sell-back) derived from the
 * 6-hour wall-clock optimizer, plus buffers for live shop contention.
 */
export function estimateRemainingNeeds(snap: AccountSnapshot, cfg: RouteConfig = DEFAULT_ROUTE_CONFIG): SupplyNeeds {
    const xpRemaining = Math.max(0, cfg.targetXp - snap.fletchingXp);
    const shafts = countById(snap.inv, OBJ.ARROW_SHAFT) + countById(snap.bank, OBJ.ARROW_SHAFT);
    const feathers = countById(snap.inv, OBJ.FEATHER) + countById(snap.bank, OBJ.FEATHER);
    const headless = countById(snap.inv, OBJ.HEADLESS_ARROW) + countById(snap.bank, OBJ.HEADLESS_ARROW);
    const coins = countById(snap.inv, OBJ.COINS) + countById(snap.bank, OBJ.COINS);

    const makeableHeadless = Math.min(shafts, feathers);
    const xpFromHeldShaftsAndFeathers = makeableHeadless * HEADLESS_XP_PER_ARROW;

    let heldTipsCount = 0;
    let xpFromHeldTips = 0;
    for (const tier of HICKTON_TIERS) {
        const q = countById(snap.inv, tier.tipId) + countById(snap.bank, tier.tipId);
        heldTipsCount += q;
        xpFromHeldTips += q * tier.xpPerArrow;
    }

    // Weighted average XP & net GP per new arrow tip across our true ticks/XP-optimal mix
    // (steel, mithril, iron, top-100 bronze, early adamant/rune + cheap initial-shelf final sweep):
    const AVG_TIP_XP = 85.0;
    const AVG_NET_GP_PER_TIP = 6.2;
    const SHAFT_XP_PER_ARROW = SHAFT_XP_PER_LOG / SHAFTS_PER_LOG;

    // Exact monotonic invariant: minimum total arrow attachments `A` from current state to reach `targetXp`
    // (counting held tips' exact XP, held headless, held shafts, and future new tips/headless/shafts):
    const gainedForArrows = (a: number): number => {
        const usedHeld = Math.min(a, heldTipsCount);
        const heldXp = heldTipsCount > 0 ? xpFromHeldTips * (usedHeld / heldTipsCount) : 0;
        const newTips = Math.max(0, a - heldTipsCount);
        const makeHeadless = Math.max(0, a - headless);
        const makeShafts = Math.max(0, a - headless - shafts);
        return heldXp + newTips * AVG_TIP_XP + makeHeadless * HEADLESS_XP_PER_ARROW + makeShafts * SHAFT_XP_PER_ARROW;
    };

    let lo = 0;
    let hi = Math.ceil(xpRemaining / 30) + heldTipsCount + 1;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (gainedForArrows(mid) >= xpRemaining) hi = mid;
        else lo = mid + 1;
    }
    const minArrowsNeeded = xpRemaining <= 0 ? 0 : lo;
    const xpFromHeldOnly = gainedForArrows(heldTipsCount);
    const xpAfterHeld = Math.max(0, xpRemaining - xpFromHeldOnly);

    // Add safety arrow buffer only before headless assembly so we never bounce back to Gerrant/trees for buffer arrows:
    const bufferArrows = xpAfterHeld > 50_000 && headless === 0 ? cfg.arrowBufferCount : 0;
    const totalArrowsStillNeeded = minArrowsNeeded + bufferArrows;
    const feathersShort = Math.max(0, totalArrowsStillNeeded - (headless + feathers));
    const shaftsShort = Math.max(0, totalArrowsStillNeeded - (headless + shafts));

    // Tip GP needed for all future tips (those not yet bought):
    const futureTipsToBuy = Math.max(0, totalArrowsStillNeeded - heldTipsCount);
    const estimatedTipNetGp = Math.ceil(futureTipsToBuy * AVG_NET_GP_PER_TIP);
    // Gerrant feather cost at 150/visit = 3.0 gp/feather + 5% contention margin:
    const estimatedFeatherGp = Math.ceil(feathersShort * 3.15);
    const axeGp = cfg.buyIronAxe && ownedCount(snap, OBJ.IRON_AXE) === 0 && ownedCount(snap, OBJ.STEEL_AXE) === 0 ? 75 : 0;
    const boatGp = feathersShort > 0 ? 120 : onEastMainland(snap.x, snap.z) ? 60 : 0;
    const sellableArrowsFloorGp = heldSellableArrowsFloorValue(snap.inv) + heldSellableArrowsFloorValue(snap.bank);
    const bufferGp = xpAfterHeld > 50_000 ? cfg.coinBufferGp : 200;
    const totalGpNeeded = estimatedTipNetGp + estimatedFeatherGp + axeGp + boatGp + bufferGp;
    const coinsShort = Math.max(0, totalGpNeeded - (coins + sellableArrowsFloorGp));

    return {
        xpRemaining,
        xpFromHeldShaftsAndFeathers,
        xpFromHeldTips,
        xpNeededFromFutureTips: xpAfterHeld,
        totalArrowsStillNeeded,
        feathersShort,
        shaftsShort,
        sellableArrowsFloorGp,
        estimatedTipNetGp,
        estimatedFeatherGp,
        coinsShort,
    };
}

/**
 * Pure state-derived phase selector: depends ONLY on real live account state (never a saved step number),
 * so a relog or crash resumes seamlessly at the exact right phase.
 */
export function determinePhase(
    snap: AccountSnapshot,
    cfg: RouteConfig = DEFAULT_ROUTE_CONFIG,
    opts?: { readonly visit0Done?: boolean },
): WorkerPhase {
    if (snap.fletchingXp >= cfg.targetXp || snap.fletchingLevel >= cfg.targetLevel) return 'done';
    if (snap.onTutorial) return 'tutorial';
    if (bankItemsToWithdraw(snap).length > 0) return 'withdraw_bank';

    const hasKnife = ownedCount(snap, OBJ.KNIFE) > 0;
    const coins = countById(snap.inv, OBJ.COINS);
    const shafts = countById(snap.inv, OBJ.ARROW_SHAFT);
    const feathers = countById(snap.inv, OBJ.FEATHER);
    const headless = countById(snap.inv, OBJ.HEADLESS_ARROW);
    const heldTips = HICKTON_TIERS.reduce((s, t) => s + countById(snap.inv, t.tipId), 0);
    const heldUsableTips = HICKTON_TIERS.reduce(
        (s, t) => s + (snap.fletchingLevel >= t.reqLevel ? countById(snap.inv, t.tipId) : 0),
        0,
    );
    const needs = estimateRemainingNeeds(snap, cfg);

    // Early Lumbridge setup while still on the east mainland with low coins, Thieving < 5, or no knife:
    if (onEastMainland(snap.x, snap.z) && (
        !hasKnife
        || (snap.thievingLevel < 5 && needs.coinsShort > 0)
        || (coins < 60 && snap.thievingLevel < 55 && needs.coinsShort > 0)
    )) {
        return 'lumbridge_prep';
    }

    // Immediate assembly if we already hold matching parts AND we're not waiting on Visit 0 shafts first:
    if ((shafts > 0 && feathers > 0 && (needs.shaftsShort === 0 || cheb(snap, SPOTS.HICKTON) <= 20))
        || (headless > 0 && heldUsableTips > 0)) {
        return 'fletch_held';
    }

    // Decide if we need to farm coins in Ardougne:
    // Avoid bouncing back to Ardougne mid-Hickton unless coins + floor-arrow-value cannot even afford a minimal visit.
    // Once back in Ardougne for a coin top-up, stay until full coinsShort is earned rather than bouncing at 800 gp.
    const nearCatherby = cheb(snap, SPOTS.HICKTON) <= 80 || snap.z >= 3380;
    const alreadyInCatherbyLoop = nearCatherby && (headless + shafts >= 500 || (feathers >= 500 && needs.feathersShort === 0)) && snap.x < 2920;
    const minContinueCoins = 800;
    if (!alreadyInCatherbyLoop && needs.coinsShort > 0) return 'earn_coins';
    if (alreadyInCatherbyLoop && coins + needs.sellableArrowsFloorGp < minContinueCoins && needs.xpNeededFromFutureTips > 0) {
        return 'earn_coins';
    }

    // Buy Iron axe in Ardougne before leaving for feathers/chopping (~750t faster than bronze axe), or if lacking any axe:
    const hasAnyAxe = AXE_IDS_BEST_FIRST.some(id => ownedCount(snap, id) > 0);
    const hasUpgradedAxe = ownedCount(snap, OBJ.IRON_AXE) > 0 || ownedCount(snap, OBJ.STEEL_AXE) > 0;
    if (headless === 0 && coins >= 100 && snap.x < 2900 && (
        (!hasAnyAxe && needs.shaftsShort > 0)
        || (cfg.buyIronAxe && !hasUpgradedAxe && needs.shaftsShort > 150)
    )) {
        return 'buy_axe';
    }

    // Buy feathers at Gerrant if still short (never abandon Hickton while holding usable headless arrows):
    if (headless === 0 && needs.feathersShort > 0 && coins >= 300) {
        return 'buy_feathers';
    }

    // Visit 0 at Hickton BEFORE chopping Catherby normal logs: starts Hickton's free restock timer!
    if (!opts?.visit0Done && needs.shaftsShort > 0 && heldTips === 0 && headless === 0 && shafts === 0 && feathers >= 500 && coins >= 2_000) {
        return 'hickton_visit_0';
    }

    // Chop normal logs into arrow shafts at Catherby/Camelot normal trees (never abandon Hickton while holding headless):
    if (headless === 0 && needs.shaftsShort > 0) {
        return 'chop_shafts';
    }

    // Assemble any remaining feathers+shafts into headless arrows before Hickton loop:
    if (shafts > 0 && feathers > 0) {
        return 'fletch_held';
    }

    return 'hickton_loop';
}

// ============================================================================
// 4. PURE THIEVING / MONEY DECISIONS (ARDOUGNE STALLS & KNIGHTS)
// ============================================================================

export type ThievingDecision =
    | { readonly kind: 'eat'; readonly slot: number }
    | { readonly kind: 'retreat' }
    | { readonly kind: 'steal_bakery'; readonly targetBites: number }
    | { readonly kind: 'move_west_knight' }
    | { readonly kind: 'pickpocket'; readonly tier: ThievingTierSpec }
    | { readonly kind: 'done' };

export function selectThievingTier(thievingLevel: number): ThievingTierSpec {
    for (let i = THIEVING_TIERS.length - 1; i >= 0; i--) {
        if (thievingLevel >= THIEVING_TIERS[i]!.minLevel) return THIEVING_TIERS[i]!;
    }
    return THIEVING_TIERS[0]!;
}

/** Pure decision for one tick of the Ardougne money phase. Always eats before a hit can kill. */
export function chooseThievingAction(input: {
    readonly thievingLevel: number;
    readonly hp: number;
    readonly maxHp: number;
    readonly inCombat: boolean;
    readonly inv: readonly InvItem[];
    readonly coins: number;
    readonly targetCoins: number;
    readonly marketKnightMissingTicks: number;
    readonly atWestKnight: boolean;
}): ThievingDecision {
    if (input.coins >= input.targetCoins) return { kind: 'done' };
    const tier = selectThievingTier(input.thievingLevel);
    const bites = countFoodBites(input.inv);
    const foodSlot = bestFoodSlot(input.inv);

    if (input.inCombat) {
        if (needsEat(input.hp, input.maxHp, Math.max(tier.stunDamage, 4)) && foodSlot !== undefined) {
            return { kind: 'eat', slot: foodSlot };
        }
        return { kind: 'retreat' };
    }

    if (needsEat(input.hp, input.maxHp, tier.stunDamage)) {
        if (foodSlot !== undefined) return { kind: 'eat', slot: foodSlot };
        if (input.thievingLevel >= 5) return { kind: 'steal_bakery', targetBites: 12 };
        return { kind: 'retreat' };
    }

    // Lv 5..24: Baker's stall tucked tile (zero stun, builds cake buffer while rushing to Warrior women at 25):
    if (input.thievingLevel >= 5 && input.thievingLevel < 25) {
        return { kind: 'steal_bakery', targetBites: 18 };
    }

    // Restock cakes whenever food buffer runs low before high-damage pickpocketing (Warriors/Guards/Knights):
    if (input.thievingLevel >= 25 && bites < 4 && input.inv.length <= 24) {
        return { kind: 'steal_bakery', targetBites: 12 };
    }

    // West Knight refuge (research/goldfarm.md): if market knights are killed/absent for >20t, switch to 2582,3297:
    if (tier.name === 'knight' && !input.atWestKnight && input.marketKnightMissingTicks >= 20) {
        return { kind: 'move_west_knight' };
    }

    return { kind: 'pickpocket', tier };
}

// ============================================================================
// 5. PURE GERRANT FEATHER & HICKTON ARROWHEAD SHOP PLANNERS (LIVE-STOCK ADAPTIVE)
// ============================================================================

export interface GerrantBuyPlan {
    readonly buyQty: number;
    readonly expectedGp: number;
    readonly waitAfterTicks: number;
    readonly overstocked: boolean;
    readonly reason: string;
}

/**
 * Pure Gerrant feather buy decision from REAL live stock and remaining 6-hour wall-clock budget.
 * - Refuses overstocked shelves (`curStock > 1000`) to protect Iron Man status.
 * - Uses optimal 150/visit batch normally (3.0 gp/ea, 60 s restock); stretches to up to 250 when wall clock is tight.
 * - If another player drained Gerrant below threshold, waits logged out for restock.
 */
export function planGerrantBuy(input: {
    readonly curStock: number;
    readonly coins: number;
    readonly needFeathers: number;
    readonly remainingWallMs: number;
    readonly targetBatch?: number;
    readonly reserveCoins?: number;
}): GerrantBuyPlan {
    const { curStock, coins, needFeathers, remainingWallMs } = input;
    const spendableCoins = Math.max(0, coins - (input.reserveCoins ?? 0));
    if (needFeathers <= 0) return { buyQty: 0, expectedGp: 0, waitAfterTicks: 0, overstocked: false, reason: 'done' };
    if (curStock > GERRANT_FEATHER.baseStock) {
        return { buyQty: 0, expectedGp: 0, waitAfterTicks: 60, overstocked: true, reason: 'overstocked-wait' };
    }

    // Keep at least 200 minutes for Hickton when choosing feather batch depth; if tight, buy deeper per visit (up to 250).
    const baseBatch = input.targetBatch ?? DEFAULT_ROUTE_CONFIG.gerrantBatch;
    const estOfflineNeededMs = needFeathers * TICK_MS;
    const tightWall = remainingWallMs - estOfflineNeededMs < 215 * 60_000;
    const maxPricePerFeather = tightWall ? 6 : 4; // 150 from 1000 stops at 4 gp; 250 stops at 6 gp
    const desiredBatch = Math.min(needFeathers, tightWall ? Math.max(baseBatch, 200) : baseBatch);

    // Compute exact affordable legal units at <= maxPricePerFeather from REAL live `curStock`:
    let buyQty = 0;
    let spent = 0;
    let blockedByCoins = false;
    while (buyQty < desiredBatch && buyQty < curStock) {
        const unitPrice = shopBuyPrice(GERRANT_FEATHER.cost, GERRANT_FEATHER.baseStock, curStock - buyQty, GERRANT_FEATHER.sellMult, GERRANT_FEATHER.delta);
        if (unitPrice > maxPricePerFeather) break;
        if (spent + unitPrice > spendableCoins) {
            blockedByCoins = true;
            break;
        }
        spent += unitPrice;
        buyQty++;
    }

    const stillNeedAfter = needFeathers - buyQty;
    if (stillNeedAfter <= 0) {
        return { buyQty, expectedGp: spent, waitAfterTicks: 0, overstocked: false, reason: 'final-feather-buy' };
    }
    if (buyQty === 0 && blockedByCoins) {
        return { buyQty: 0, expectedGp: 0, waitAfterTicks: 0, overstocked: false, reason: 'insufficient-coins' };
    }

    const stockAfter = curStock - buyQty;
    // Wait until shelf refills to baseStock (1t/feather), capped so we never breach wall-clock budget.
    const deficit = Math.max(10, GERRANT_FEATHER.baseStock - stockAfter);
    const maxWaitTicks = Math.max(0, Math.floor((remainingWallMs - 15 * 60_000) / TICK_MS));
    const waitAfterTicks = Math.min(deficit, maxWaitTicks);
    return {
        buyQty,
        expectedGp: spent,
        waitAfterTicks,
        overstocked: false,
        reason: buyQty === 0 ? 'shelf-contested-wait' : 'batch-buy',
    };
}

export interface HicktonOrderLine {
    readonly tier: ArrowTierSpec;
    readonly qty: number;
    readonly expectedGp: number;
    readonly expectedXp: number;
}

export interface HicktonVisitPlan {
    readonly sells: readonly HicktonOrderLine[];
    readonly buys: readonly HicktonOrderLine[];
    readonly expectedSellGp: number;
    readonly expectedBuyGp: number;
    readonly expectedXp: number;
    readonly waitAfterTicks: number;
    readonly isFinalVisit: boolean;
    readonly needMoreCoins: boolean;
    readonly needMoreHeadless: boolean;
    readonly reason: string;
}

/**
 * Pure Hickton visit planner: reads REAL live shelf stock of all 6 arrowhead tiers and all 4 sellable arrow slots,
 * sells finished steel..rune arrows first (always Iron Man legal since base stock = 0 -> <= normalSellPrice), then
 * greedily picks the lowest net-gp-per-XP arrowhead units across unlocked legal tiers within coins, headless arrows,
 * remaining XP to target, and remaining 6-hour wall-clock budget!
 */
export function planHicktonVisit(input: {
    readonly fletchingXp: number;
    readonly targetXp?: number;
    readonly coins: number;
    readonly headlessAvailable: number;
    readonly inv: readonly { id: number; count: number }[];
    readonly shopStockById: Readonly<Record<number, number>>;
    readonly remainingWallMs: number;
    readonly isVisit0BeforeChop?: boolean;
    readonly targetGapTicks?: number;
}): HicktonVisitPlan {
    const targetXp = input.targetXp ?? XP_99;
    const xpRemaining = Math.max(0, targetXp - input.fletchingXp);
    const targetGapTicks = input.targetGapTicks ?? DEFAULT_ROUTE_CONFIG.hicktonTargetGapTicks;

    // 1. Always sell held finished steel..rune arrows first (1 tick per 50 arrows pays 50..2,000 gp/t >> Knights 19 gp/t):
    const sells: HicktonOrderLine[] = [];
    let expectedSellGp = 0;
    const arrowStockAfterSell: Record<number, number> = {};
    for (const tier of HICKTON_TIERS) {
        const curArrowStock = input.shopStockById[tier.arrowId] ?? tier.arrowBaseStock;
        arrowStockAfterSell[tier.arrowId] = curArrowStock;
        if (!tier.sellAtHickton) continue;
        const held = countById(input.inv, tier.arrowId);
        if (held <= 0) continue;
        const rev = shopSellRevenue(tier.arrowCost, tier.arrowBaseStock, curArrowStock, held, HICKTON_SHOP.buyMult, HICKTON_SHOP.delta);
        if (rev > 0) {
            sells.push({ tier, qty: held, expectedGp: rev, expectedXp: 0 });
            expectedSellGp += rev;
            arrowStockAfterSell[tier.arrowId] = curArrowStock + held;
        }
    }

    if (xpRemaining <= 0) {
        return {
            sells, buys: [], expectedSellGp, expectedBuyGp: 0, expectedXp: 0,
            waitAfterTicks: 0, isFinalVisit: true, needMoreCoins: false, needMoreHeadless: false, reason: 'target-reached',
        };
    }

    const coinsBudget = input.coins + expectedSellGp;
    const fletchingLevel = levelForXp(input.fletchingXp);
    // Reserve 4 min for final online ticks + logout safety:
    const usableWaitMs = Math.max(0, input.remainingWallMs - 4 * 60_000);
    const usableWaitTicks = Math.floor(usableWaitMs / TICK_MS);
    const visitsRemaining = input.isVisit0BeforeChop
        ? 30
        : Math.max(1, Math.min(34, 1 + Math.floor(usableWaitTicks / targetGapTicks)));

    // On Visit 0 (before chopping Catherby logs), buy a clean top-of-shelf opening batch that restocks during the
    // ~9 min Catherby chop (~1,350t -> 33 steel/mith/addy, 67 iron, 10 rune).
    const maxArrowsThisVisit = input.isVisit0BeforeChop ? 220 : input.headlessAvailable;
    if (!input.isVisit0BeforeChop && maxArrowsThisVisit <= 0) {
        return {
            sells, buys: [], expectedSellGp, expectedBuyGp: 0, expectedXp: 0,
            waitAfterTicks: 0, isFinalVisit: false, needMoreCoins: false, needMoreHeadless: true, reason: 'no-headless-arrows',
        };
    }

    // True marginal board ticks per TOTAL XP (including the 37.5 XP from making each headless arrow):
    // 1 headless arrow costs ~0.487 board ticks (0.243t chop + 0.060t Gerrant + 0.158t feather gp + 0.026t fletch)
    // and contributes +37.5 XP (12.5 shaft + 25 headless). Scoring `(0.487 + netGp/19) / (tier.xpPerArrow + 37.5)`
    // automatically ranks: early rune -> steel -> mithril -> iron -> top-100 bronze (0.00771) -> top adamant (0.00755..0.0090)!
    const HEADLESS_BOARD_TICKS = 0.487;
    const KNIGHT_GP_PER_TICK = 19.0;
    const HEADLESS_TOTAL_XP = HEADLESS_XP_PER_ARROW + SHAFT_XP_PER_LOG / SHAFTS_PER_LOG;
    const ticksPerXpScore = (netGp: number, tierXp: number): number =>
        (HEADLESS_BOARD_TICKS + netGp / KNIGHT_GP_PER_TICK) / (tierXp + HEADLESS_TOTAL_XP);

    const liveTipStock = new Map<number, number>();
    for (const tier of HICKTON_TIERS) {
        const raw = input.shopStockById[tier.tipId] ?? 0;
        const unlocked = input.isVisit0BeforeChop || fletchingLevel >= tier.reqLevel;
        liveTipStock.set(tier.tipId, unlocked ? legalIronmanBuyableStock(raw, tier.baseStock) : 0);
    }

    // Check if sweeping the initial shelf RIGHT NOW finishes targetXp cleanly at <= 0.0085 board-ticks/XP
    // (cheaper than deep adamant!), avoiding unnecessary extra relogs & waits:
    const canSweepFinishNow = !input.isVisit0BeforeChop && xpRemaining <= 120_000 && (() => {
        let testXp = 0;
        let testGp = 0;
        let testArrows = 0;
        const simQty = new Map<number, number>(HICKTON_TIERS.map(t => [t.tipId, 0]));
        const simArr = { ...arrowStockAfterSell };
        while (testXp < xpRemaining && testArrows < maxArrowsThisVisit) {
            let best: ArrowTierSpec | undefined;
            let bestScore = Infinity;
            let bestPrice = 0;
            for (const tier of HICKTON_TIERS) {
                const bought = simQty.get(tier.tipId)!;
                const legal = liveTipStock.get(tier.tipId)!;
                if (bought >= legal) continue;
                const price = shopBuyPrice(tier.tipCost, tier.baseStock, legal - bought, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta);
                if (testGp + price > coinsBudget) continue;
                const sellRev = tier.sellAtHickton
                    ? shopSellPrice(tier.arrowCost, tier.arrowBaseStock, simArr[tier.arrowId] ?? 0, HICKTON_SHOP.buyMult, HICKTON_SHOP.delta)
                    : 0;
                const score = ticksPerXpScore(Math.max(0, price - sellRev), tier.xpPerArrow);
                if (score <= 0.0088 && score < bestScore) { bestScore = score; best = tier; bestPrice = price; }
            }
            if (!best) break;
            simQty.set(best.tipId, simQty.get(best.tipId)! + 1);
            if (best.sellAtHickton) simArr[best.arrowId] = (simArr[best.arrowId] ?? 0) + 1;
            testGp += bestPrice;
            testXp += best.xpPerArrow;
            testArrows++;
        }
        return testXp >= xpRemaining;
    })();

    const isFinalVisit = !input.isVisit0BeforeChop && (visitsRemaining <= 1 || canSweepFinishNow);

    // Per-tier buy caps on this visit:
    // - Non-final visits cap each tier at ~restock-per-gap (keeping future visits near full base stock and cheap!).
    // - Final visit (either wall-cap or optimal end-of-run initial-shelf sweep) lifts caps to full legal shelf stock!
    const gapForNext = input.isVisit0BeforeChop
        ? 1_900
        : Math.max(400, Math.min(targetGapTicks, Math.floor(usableWaitTicks / Math.max(1, visitsRemaining - 1))));
    const buyQtyByTier = new Map<number, number>();
    const buyGpByTier = new Map<number, number>();
    const tierCap = new Map<number, number>();

    for (const tier of HICKTON_TIERS) {
        const legal = liveTipStock.get(tier.tipId)!;
        buyQtyByTier.set(tier.tipId, 0);
        buyGpByTier.set(tier.tipId, 0);
        if (legal <= 0) {
            tierCap.set(tier.tipId, 0);
            continue;
        }
        if (isFinalVisit) {
            tierCap.set(tier.tipId, legal);
        } else {
            const regenCap = Math.max(1, Math.floor(gapForNext / tier.restockTicks));
            // For Rune (cost 200), only buy cheap early units whose sell-back at arrow stock 0..9 beats alternatives:
            const runeExtraCap = tier.name === 'rune' ? Math.max(0, 10 - (arrowStockAfterSell[tier.arrowId] ?? 0)) : regenCap;
            // For Bronze (cost 1 for first 100 units, 2 gp after), cap spread visits at 100 so bronze stays 0.00771 t/XP:
            const bronzeCap = tier.name === 'bronze' ? Math.min(regenCap, 100) : regenCap;
            tierCap.set(tier.tipId, Math.min(legal, tier.name === 'rune' ? Math.min(regenCap, runeExtraCap) : bronzeCap));
        }
    }

    // Marginal board-ticks/XP ceiling:
    // Spread visits <= 0.0085 (buys rune 1..8, steel, mithril, iron, bronze 1..100, and top ~15 adamant).
    // Final sweep lifts ceiling to 0.04 so we always finish 99 on the last visit.
    const xpTargetThisVisit = input.isVisit0BeforeChop
        ? 25_000
        : isFinalVisit
            ? xpRemaining
            : Math.min(xpRemaining, Math.ceil((xpRemaining / visitsRemaining) * 1.25));
    const maxScorePerXp = isFinalVisit ? 0.04 : visitsRemaining <= 4 ? 0.011 : 0.0085;

    let spentGp = 0;
    let gainedXp = 0;
    let arrowsPlanned = 0;
    const simArrowStock = { ...arrowStockAfterSell };

    // Pass 1 keeps each tier within regenCap (pinning uncontested shelves at 100% base stock for lowest GP).
    // Pass 2 gently overflows healthy tiers (+50% cap) ONLY when a rival heavily drained a tier (< 75% base stock) or <= 4 visits remain.
    const runGreedyPass = (allowOverflow: boolean) => {
        const capCeiling = allowOverflow ? Math.max(maxScorePerXp, 0.0092) : maxScorePerXp;
        while (gainedXp < xpTargetThisVisit && arrowsPlanned < maxArrowsThisVisit) {
            let bestTier: ArrowTierSpec | undefined;
            let bestScore = Infinity;
            let bestBuyPrice = 0;

            for (const tier of HICKTON_TIERS) {
                const bought = buyQtyByTier.get(tier.tipId)!;
                const baseCap = tierCap.get(tier.tipId)!;
                const legalStock = liveTipStock.get(tier.tipId)!;
                const tierHealthy = legalStock >= Math.floor(tier.baseStock * 0.9);
                const cap = allowOverflow && tier.name !== 'rune' && baseCap > 0 && (tierHealthy || visitsRemaining <= 4)
                    ? Math.min(legalStock, baseCap + Math.ceil(baseCap * 0.5))
                    : baseCap;
                if (bought >= cap || bought >= legalStock) continue;
                const curStock = legalStock - bought;
                const price = shopBuyPrice(tier.tipCost, tier.baseStock, curStock, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta);
                if (spentGp + price > coinsBudget) continue;

                // Expected sell-back revenue on next visit (or floor price if already overstocked >= 40):
                const estSellRev = tier.sellAtHickton
                    ? shopSellPrice(tier.arrowCost, tier.arrowBaseStock, simArrowStock[tier.arrowId] ?? 0, HICKTON_SHOP.buyMult, HICKTON_SHOP.delta)
                    : 0;
                const netGp = Math.max(0, price - estSellRev);
                const score = ticksPerXpScore(netGp, tier.xpPerArrow);
                if (score <= capCeiling && score < bestScore) {
                    bestScore = score;
                    bestTier = tier;
                    bestBuyPrice = price;
                }
            }

            if (!bestTier) break;
            buyQtyByTier.set(bestTier.tipId, buyQtyByTier.get(bestTier.tipId)! + 1);
            buyGpByTier.set(bestTier.tipId, buyGpByTier.get(bestTier.tipId)! + bestBuyPrice);
            if (bestTier.sellAtHickton) {
                simArrowStock[bestTier.arrowId] = (simArrowStock[bestTier.arrowId] ?? 0) + 1;
            }
            spentGp += bestBuyPrice;
            gainedXp += bestTier.xpPerArrow;
            arrowsPlanned++;
        }
    };

    // Pass 1 keeps each tier within regenCap (pinning uncontested shelves at 100% base stock for lowest GP).
    // Pass 2 relaxes caps ONLY when a rival actually drained a core tier (< 90% base stock) or when <= 4 visits remain,
    // never on an uncontested spread visit (which would permanently depress stock and double future prices).
    const isShelfContested = HICKTON_TIERS
        .filter(t => t.name !== 'rune' && fletchingLevel >= t.reqLevel)
        .some(t => (liveTipStock.get(t.tipId) ?? 0) < Math.floor(t.baseStock * 0.75));

    runGreedyPass(false);
    if (!input.isVisit0BeforeChop && !isFinalVisit && (isShelfContested || visitsRemaining <= 4) && gainedXp < xpTargetThisVisit * 0.9 && arrowsPlanned < maxArrowsThisVisit) {
        runGreedyPass(true);
    }

    const buys: HicktonOrderLine[] = [];
    for (const tier of HICKTON_TIERS) {
        const qty = buyQtyByTier.get(tier.tipId)!;
        if (qty > 0) {
            buys.push({ tier, qty, expectedGp: buyGpByTier.get(tier.tipId)!, expectedXp: qty * tier.xpPerArrow });
        }
    }

    const finishesRun = !input.isVisit0BeforeChop && gainedXp >= xpRemaining;
    const anyLegalStockLeft = HICKTON_TIERS.some(t => (liveTipStock.get(t.tipId) ?? 0) > 0 && fletchingLevel >= t.reqLevel);
    const needMoreCoins = !finishesRun && buys.length === 0 && anyLegalStockLeft && coinsBudget < 400;
    const needMoreHeadless = !finishesRun && !input.isVisit0BeforeChop && input.headlessAvailable <= 0;

    // Wait after visit: 0 if Visit 0 (we walk to Catherby trees online!), 0 if finished, else gap for restock bounded by wall clock!
    let waitAfterTicks = 0;
    if (!input.isVisit0BeforeChop && !finishesRun && !needMoreCoins && !needMoreHeadless) {
        waitAfterTicks = Math.min(gapForNext, usableWaitTicks);
        // Never wait longer than needed for bought tiers to fully refill:
        const maxRefill = buys.reduce((m, b) => Math.max(m, b.qty * b.tier.restockTicks), 0);
        if (maxRefill > 0) waitAfterTicks = Math.min(waitAfterTicks, Math.max(200, maxRefill));
        // If shelf was contested (bought nothing despite having coins), wait 400 ticks (2.7 min) for restock:
        if (buys.length === 0) waitAfterTicks = Math.min(400, usableWaitTicks);
    }

    const reason = finishesRun
        ? 'final-99-buy'
        : input.isVisit0BeforeChop
            ? 'visit-0-before-chop'
            : needMoreCoins
                ? 'need-more-coins'
                : buys.length === 0
                    ? 'shelf-contested-wait'
                    : isFinalVisit
                        ? 'wall-cap-final-sweep'
                        : 'spread-buy';

    return {
        sells,
        buys,
        expectedSellGp,
        expectedBuyGp: spentGp,
        expectedXp: gainedXp,
        waitAfterTicks,
        isFinalVisit: finishesRun || isFinalVisit,
        needMoreCoins,
        needMoreHeadless,
        reason,
    };
}

// ============================================================================
// 6. PURE TICK-AHEAD ACTION PLANNERS (<= 5 USER_EVENT PACKETS PER TICK)
// ============================================================================

export type PlannedPacket =
    | { readonly type: 'useItemOnItem'; readonly sourceSlot: number; readonly targetSlot: number }
    | { readonly type: 'shopBuy'; readonly slot: number; readonly itemId: number; readonly amount: 1 | 5 | 10 }
    | { readonly type: 'shopSell'; readonly slot: number; readonly itemId: number; readonly amount: 1 | 5 | 10 }
    | { readonly type: 'closeModal' }
    | { readonly type: 'clickComponent'; readonly componentId: number }
    | { readonly type: 'interactLoc'; readonly x: number; readonly z: number; readonly locId: number; readonly optionIndex: number }
    | { readonly type: 'interactNpc'; readonly npcIndex: number; readonly optionIndex: number }
    | { readonly type: 'useInventoryItem'; readonly slot: number; readonly optionIndex: number }
    | { readonly type: 'dropItem'; readonly slot: number }
    | { readonly type: 'walkTo'; readonly x: number; readonly z: number; readonly running: boolean };

/**
 * Plans up to 5 synchronous `OpHeldU` arrow/headless assembly clicks for the next tick (arrows.rs2:46,85).
 * Simulates XP gain within the tick so crossing a tier level mid-burst immediately switches to the higher tier.
 */
export function planArrowAttachBurst(
    inv: readonly InvItem[],
    fletchingXp: number,
    targetXp = XP_99,
    maxClicks = USER_EVENT_CAP,
): { packets: PlannedPacket[]; expectedXp: number } {
    const counts = new Map<number, number>();
    const slots = new Map<number, number>();
    for (const i of inv) {
        counts.set(i.id, (counts.get(i.id) ?? 0) + i.count);
        if (!slots.has(i.id)) slots.set(i.id, i.slot);
    }

    const packets: PlannedPacket[] = [];
    let simXp = fletchingXp;

    while (packets.length < maxClicks && simXp < targetXp) {
        const simLvl = levelForXp(simXp);
        // Priority 1: attach highest unlocked arrowheads to headless arrows (highest XP/click!)
        const headlessSlot = slots.get(OBJ.HEADLESS_ARROW);
        const headlessCount = counts.get(OBJ.HEADLESS_ARROW) ?? 0;
        let fired = false;
        if (headlessSlot !== undefined && headlessCount > 0) {
            for (let i = HICKTON_TIERS.length - 1; i >= 0; i--) {
                const tier = HICKTON_TIERS[i]!;
                const tipSlot = slots.get(tier.tipId);
                const tipCount = counts.get(tier.tipId) ?? 0;
                if (simLvl >= tier.reqLevel && tipSlot !== undefined && tipCount > 0) {
                    const batch = Math.min(ARROWS_PER_CLICK, headlessCount, tipCount);
                    packets.push({ type: 'useItemOnItem', sourceSlot: tipSlot, targetSlot: headlessSlot });
                    counts.set(OBJ.HEADLESS_ARROW, headlessCount - batch);
                    counts.set(tier.tipId, tipCount - batch);
                    simXp += batch * tier.xpPerArrow;
                    fired = true;
                    break;
                }
            }
        }
        if (fired) continue;

        // Priority 2: attach feathers to arrow shafts -> headless arrows
        const shaftSlot = slots.get(OBJ.ARROW_SHAFT);
        const featherSlot = slots.get(OBJ.FEATHER);
        const shaftCount = counts.get(OBJ.ARROW_SHAFT) ?? 0;
        const featherCount = counts.get(OBJ.FEATHER) ?? 0;
        if (shaftSlot !== undefined && featherSlot !== undefined && shaftCount > 0 && featherCount > 0) {
            const batch = Math.min(ARROWS_PER_CLICK, shaftCount, featherCount);
            packets.push({ type: 'useItemOnItem', sourceSlot: featherSlot, targetSlot: shaftSlot });
            counts.set(OBJ.ARROW_SHAFT, shaftCount - batch);
            counts.set(OBJ.FEATHER, featherCount - batch);
            counts.set(OBJ.HEADLESS_ARROW, (counts.get(OBJ.HEADLESS_ARROW) ?? 0) + batch);
            simXp += batch * HEADLESS_XP_PER_ARROW;
            continue;
        }
        break;
    }

    return { packets, expectedXp: simXp - fletchingXp };
}

export interface ShopBurstItem {
    readonly kind: 'buy' | 'sell';
    readonly slot: number;
    readonly itemId: number;
    readonly amount: 1 | 5 | 10;
}

/**
 * Slices up to `USER_EVENT_CAP` (5) shop buy/sell clicks for the next tick.
 * When the queue empties on this tick and `closeOnFinalTick` is true, appends `closeModal` on the same tick
 * (CloseModalHandler defers close to processQueues, after all buys run in processClientsIn!).
 */
export function planShopTickBurst(
    queue: readonly ShopBurstItem[],
    closeOnFinalTick: boolean,
    maxClicks = USER_EVENT_CAP,
): { packets: PlannedPacket[]; consumed: number; closed: boolean } {
    const packets: PlannedPacket[] = [];
    // Reserve 1 slot if closeModal fits alongside the final clicks (<= 5 USER_EVENT packets/tick):
    const take = Math.min(queue.length, closeOnFinalTick && queue.length < maxClicks ? queue.length : maxClicks);
    for (let i = 0; i < take; i++) {
        const q = queue[i]!;
        packets.push(
            q.kind === 'buy'
                ? { type: 'shopBuy', slot: q.slot, itemId: q.itemId, amount: q.amount }
                : { type: 'shopSell', slot: q.slot, itemId: q.itemId, amount: q.amount },
        );
    }
    let closed = false;
    if (closeOnFinalTick && take === queue.length && packets.length < maxClicks) {
        packets.push({ type: 'closeModal' });
        closed = true;
    }
    return { packets, consumed: take, closed };
}

/** Builds the flat queue of 10/5/1 shop clicks for a Hickton visit (all sells first, then all buys). */
export function buildHicktonShopQueue(
    plan: HicktonVisitPlan,
    inv: readonly InvItem[],
    shopItems: readonly { id: number; slot: number; count: number }[],
): ShopBurstItem[] {
    const out: ShopBurstItem[] = [];
    for (const s of plan.sells) {
        const invRow = inv.find(i => i.id === s.tier.arrowId);
        if (!invRow) continue;
        for (const amount of shopClickSteps(Math.min(s.qty, invRow.count))) {
            out.push({ kind: 'sell', slot: invRow.slot, itemId: s.tier.arrowId, amount });
        }
    }
    for (const b of plan.buys) {
        const shopRow = shopItems.find(i => i.id === b.tier.tipId);
        if (!shopRow || !isLegalIronmanShopBuy(shopRow.count, b.tier.baseStock)) continue;
        for (const amount of shopClickSteps(Math.min(b.qty, shopRow.count))) {
            out.push({ kind: 'buy', slot: shopRow.slot, itemId: b.tier.tipId, amount });
        }
    }
    return out;
}

/** Picks the nearest standing normal tree in Catherby/Camelot for 3-tick knife-reset shaft chopping. */
export function chooseNextCatherbyTree<T extends { readonly x: number; readonly z: number; readonly id: number; readonly name?: string; readonly reachable?: boolean; readonly optionsWithIndex?: readonly { text: string; opIndex: number }[] }>(
    pos: Tile,
    nearbyLocs: readonly T[],
): { tree: T; opIndex: number; dist: number } | undefined {
    const allowed = new Set(CATHERBY_NORMAL_TREES.map(t => `${t.x},${t.z}`));
    const candidates = nearbyLocs
        .filter(l => /^tree$/i.test(l.name ?? '') && l.reachable !== false && allowed.has(`${l.x},${l.z}`))
        .map(tree => ({
            tree,
            opIndex: tree.optionsWithIndex?.find(o => /^chop down$/i.test(o.text))?.opIndex ?? -1,
            dist: cheb(pos, tree),
        }))
        .filter(c => c.opIndex > 0)
        .sort((a, b) => a.dist - b.dist);
    return candidates[0];
}

/**
 * Plans the 3-tick knife-reset chop beat (cut_logs.rs2:83 + woodcut.rs2:52):
 * - When adjacent/within 4 tiles and holding a knife + spare log, sends OpHeldU(knife, log) + Make 1 Shafts + OpLoc1(tree)
 *   in one tick (3 USER_EVENT packets) so the tree swings 2 ticks later instead of 4.
 * - When inventory is near full (or no tree nearby), sends Make-10 / Make-5 / Make-1 shafts.
 */
export function planChopTick(input: {
    readonly inv: readonly InvItem[];
    readonly tree?: { x: number; z: number; locId: number; optionIndex: number; dist: number };
    readonly logsStillNeeded: number;
    readonly make1ComponentId: number;
    readonly make5ComponentId: number;
}): { packets: PlannedPacket[]; mode: 'reset_chop' | 'plain_chop' | 'cut_logs' | 'wait' } {
    const knife = input.inv.find(i => i.id === OBJ.KNIFE);
    const log = input.inv.find(i => i.id === OBJ.LOGS);
    const logCount = input.inv.filter(i => i.id === OBJ.LOGS).length;
    const freeSlots = 28 - input.inv.length;

    // Cut held logs into arrow shafts when pack is full or we already hold all logs needed:
    if (knife && log && (freeSlots <= 1 || logCount >= input.logsStillNeeded)) {
        const comp = logCount >= 5 ? input.make5ComponentId : input.make1ComponentId;
        return {
            mode: 'cut_logs',
            packets: [
                { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot },
                { type: 'clickComponent', componentId: comp },
            ],
        };
    }

    if (!input.tree) {
        if (knife && log && logCount > 1) {
            return {
                mode: 'cut_logs',
                packets: [
                    { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot },
                    { type: 'clickComponent', componentId: input.make1ComponentId },
                ],
            };
        }
        return { mode: 'wait', packets: [] };
    }

    // The op on the tree itself walks there: a walk to the tile of the tree has no route and leaves the account still.
    assertNotWilderness(input.tree.x, input.tree.z, 'chop tree');

    // Only apply 3-tick knife-reset when close enough to reach the tree before %action_delay (map_clock + 2) expires:
    if (knife && log && logCount >= 1 && input.tree.dist <= 4) {
        return {
            mode: 'reset_chop',
            packets: [
                { type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot },
                { type: 'clickComponent', componentId: input.make1ComponentId },
                { type: 'interactLoc', x: input.tree.x, z: input.tree.z, locId: input.tree.locId, optionIndex: input.tree.optionIndex },
            ],
        };
    }

    return {
        mode: 'plain_chop',
        packets: [{ type: 'interactLoc', x: input.tree.x, z: input.tree.z, locId: input.tree.locId, optionIndex: input.tree.optionIndex }],
    };
}

// ============================================================================
// 7. TICK-AHEAD DISPATCHER (PLANS 1 TICK AHEAD, SENDS FIRST ON TICK ARRIVAL)
// ============================================================================

export class TickAheadDispatcher {
    private queued: PlannedPacket[] = [];
    private dispatchedTicks = 0;

    /** Stage the next tick's packet burst (<= USER_EVENT_CAP) one tick ahead. */
    stage(packets: readonly PlannedPacket[]): void {
        if (packets.length > USER_EVENT_CAP) {
            throw Error(`tick burst exceeds USER_EVENT_CAP (${packets.length} > ${USER_EVENT_CAP})`);
        }
        for (const p of packets) {
            if (p.type === 'walkTo') assertNotWilderness(p.x, p.z, 'tick-ahead walk');
        }
        this.queued = [...packets];
    }

    pendingCount(): number {
        return this.queued.length;
    }

    clear(): void {
        this.queued = [];
    }

    totalDispatchedTicks(): number {
        return this.dispatchedTicks;
    }

    /** Called synchronously inside `session.onTick` so queued clicks go out first after the tick packet. */
    flushOnTick(send: (pkt: PlannedPacket) => void): PlannedPacket[] {
        if (this.queued.length === 0) return [];
        const batch = this.queued;
        this.queued = [];
        this.dispatchedTicks++;
        for (const pkt of batch) send(pkt);
        return batch;
    }
}

// ============================================================================
// 8. LIVE / BENCH RUNTIME EXECUTION (LAZY IMPORTS FOR REPO HELPERS)
// ============================================================================

export interface RuntimeDeps {
    openBot: typeof import('../packages/core/src/bot').openBot;
    finish: typeof import('../packages/core/src/bot').finish;
    relogSession: typeof import('../packages/core/src/bot').relogSession;
    logoutSession: typeof import('../packages/core/src/bot').logoutSession;
    waitTicks: typeof import('../packages/core/src/ticks').waitTicks;
    waitUntil: typeof import('../packages/core/src/ticks').waitUntil;
    offlineClock: typeof import('../packages/core/src/wait-offline').offlineClock;
    sessionWalker: typeof import('../packages/core/src/walk').sessionWalker;
    walkPath: typeof import('../packages/core/src/walk').walkPath;
    goTo: typeof import('../packages/core/src/walk').goTo;
    getWorld: typeof import('../packages/core/src/bot').getWorld;
    componentId: typeof import('../packages/core/src/logout').componentId;
    approveShopBuy: typeof import('../packages/core/src/ironman-loss-gate').approveShopBuy;
    skipTutorialFast: typeof import('./gathering-specialist-lib').skipTutorialFast;
    attachIronmanShopGuard?: (s: Session) => () => void;
    stealAtBakerTuck?: typeof import('../packages/workers/src/gather/baker-tuck').stealAtBakerTuck;
    runArdougneStunRelogThieving?: typeof import('./thieving-specialist').runArdougneStunRelogThieving;
    runThievingSession?: typeof import('../packages/workers/src/gather/thieving').runThievingSession;
    latestSession?: typeof import('../packages/core/src/bot').latestSession;
    chainTick?: typeof import('../packages/core/src/bot').chainTick;
    accountOf?: typeof import('../packages/core/src/bot').accountOf;
}

function hasCompleteRuntime(d?: Partial<RuntimeDeps>): d is RuntimeDeps {
    return Boolean(
        d && d.openBot && d.finish && d.relogSession && d.logoutSession
        && d.waitTicks && d.waitUntil && d.offlineClock && d.sessionWalker
        && d.walkPath && d.goTo && d.getWorld && d.componentId
        && d.approveShopBuy && d.skipTutorialFast,
    );
}

async function loadRuntime(): Promise<RuntimeDeps> {
    const [bot, ticks, waitOff, walk, logoutMod, gateMod, gatherLib] = await Promise.all([
        import('../packages/core/src/bot'),
        import('../packages/core/src/ticks'),
        import('../packages/core/src/wait-offline'),
        import('../packages/core/src/walk'),
        import('../packages/core/src/logout'),
        import('../packages/core/src/ironman-loss-gate'),
        import('./gathering-specialist-lib'),
    ]);
    const [shopGuard, loot, tuck, thievingMod, thievingSpecMod] = await Promise.all([
        import('../packages/workers/src/market/ironman-shop-guard'),
        import('../packages/core/src/loot'),
        import('../packages/workers/src/gather/baker-tuck'),
        import('../packages/workers/src/gather/thieving'),
        import('./thieving-specialist'),
    ]);
    // The two guards of a solo run: only spawns and own piles from the ground, and no shop buy that ends the status.
    const attachIronmanShopGuard = (s: Session): (() => void) => {
        loot.attachOwnKillLootGuard(s);
        return gateMod.hasIronmanLossGate(s.client) ? shopGuard.attachIronmanShopGuard(s, { account: s.name }) : () => {};
    };
    return {
        openBot: bot.openBot,
        finish: bot.finish,
        relogSession: bot.relogSession,
        logoutSession: bot.logoutSession,
        latestSession: bot.latestSession,
        chainTick: bot.chainTick,
        getWorld: bot.getWorld,
        accountOf: bot.accountOf,
        waitTicks: ticks.waitTicks,
        waitUntil: ticks.waitUntil,
        offlineClock: waitOff.offlineClock,
        sessionWalker: walk.sessionWalker,
        walkPath: walk.walkPath,
        goTo: walk.goTo,
        componentId: logoutMod.componentId,
        approveShopBuy: gateMod.approveShopBuy,
        skipTutorialFast: gatherLib.skipTutorialFast,
        attachIronmanShopGuard,
        stealAtBakerTuck: tuck.stealAtBakerTuck,
        runArdougneStunRelogThieving: thievingSpecMod.runArdougneStunRelogThieving,
        runThievingSession: thievingMod.runThievingSession,
    };
}

function readSnapshot(s: Session): AccountSnapshot {
    const st = s.sdk.getState();
    const p = st?.player;
    const x = p?.worldX ?? 0;
    const z = p?.worldZ ?? 0;
    const level = p?.level ?? 0;
    // By the tile alone: the client does not hold the tutorial varp of a player who finished or skipped the tutorial.
    const onTutorial = x >= 3050 && x <= 3160 && z >= 3050 && z <= 3140;
    const inv: InvItem[] = (s.sdk.getInventory() ?? []).map(i => ({ id: i.id, slot: i.slot, count: i.count, name: i.name }));
    const worn = ((st?.equipment ?? []) as { id?: number }[]).filter((e): e is { id: number } => typeof e?.id === 'number');
    const bank = ((s.bankView?.() ?? st?.bank?.items ?? []) as { id: number; count: number }[]);
    return {
        x,
        z,
        level,
        onTutorial,
        hp: s.sdk.getSkill('Hitpoints')?.level ?? p?.hp ?? 10,
        maxHp: s.sdk.getSkill('Hitpoints')?.baseLevel ?? p?.maxHp ?? 10,
        inCombat: Boolean((p as { combat?: { inCombat?: boolean } } | undefined)?.combat?.inCombat),
        fletchingXp: s.sdk.getSkillXp('Fletching') ?? 0,
        fletchingLevel: s.sdk.getSkill('Fletching')?.baseLevel ?? 1,
        thievingXp: s.sdk.getSkillXp('Thieving') ?? 0,
        thievingLevel: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
        woodcuttingXp: s.sdk.getSkillXp('Woodcutting') ?? 0,
        woodcuttingLevel: s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1,
        inv,
        worn,
        bank,
    };
}

function sendPacket(s: Session, pkt: PlannedPacket, approveShopBuy: RuntimeDeps['approveShopBuy']): Promise<unknown> | void {
    switch (pkt.type) {
        case 'useItemOnItem':
            return s.direct({ type: 'useItemOnItem', sourceSlot: pkt.sourceSlot, targetSlot: pkt.targetSlot, reason: 'SDK' }).catch(() => {});
        case 'shopBuy':
            approveShopBuy(s.client, { slot: pkt.slot, id: pkt.itemId, amount: pkt.amount });
            return s.direct({ type: 'shopBuy', slot: pkt.slot, amount: pkt.amount, reason: 'SDK' } as never).catch(() => {});
        case 'shopSell':
            return s.direct({ type: 'shopSell', slot: pkt.slot, amount: pkt.amount, reason: 'SDK' } as never).catch(() => {});
        case 'closeModal':
            return s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        case 'clickComponent':
            return s.direct({ type: 'clickComponent', componentId: pkt.componentId, reason: 'SDK' }).catch(() => {});
        case 'interactLoc':
            return s.direct({ type: 'interactLoc', x: pkt.x, z: pkt.z, locId: pkt.locId, optionIndex: pkt.optionIndex, reason: 'SDK' }).catch(() => {});
        case 'interactNpc':
            return s.direct({ type: 'interactNpc', npcIndex: pkt.npcIndex, optionIndex: pkt.optionIndex, reason: 'SDK' }).catch(() => {});
        case 'useInventoryItem':
            return s.direct({ type: 'useInventoryItem', slot: pkt.slot, optionIndex: pkt.optionIndex, reason: 'SDK' }).catch(() => {});
        case 'dropItem':
            return s.direct({ type: 'dropItem', slot: pkt.slot, reason: 'SDK' }).catch(() => {});
        case 'walkTo':
            assertNotWilderness(pkt.x, pkt.z, 'direct walkTo');
            return s.direct({ type: 'walkTo', x: pkt.x, z: pkt.z, running: pkt.running, reason: 'SDK' }).catch(() => {});
    }
}

export interface RunResult {
    readonly ok: boolean;
    readonly level: number;
    readonly xp: number;
    readonly onlineTicks: number;
    readonly relogs: number;
    readonly boardTicks: number;
    readonly wallMin: number;
    readonly detail: string;
}

export async function runIronFletchingSpecialist(
    account: string,
    cfg: RouteConfig = DEFAULT_ROUTE_CONFIG,
    depsOverride?: Partial<RuntimeDeps>,
): Promise<RunResult> {
    const rt: RuntimeDeps = hasCompleteRuntime(depsOverride)
        ? depsOverride
        : { ...(await loadRuntime()), ...depsOverride };
    const runStartMs = Date.now();
    let s = await rt.openBot(account);
    let detachShopGuard = rt.attachIronmanShopGuard?.(s);

    let onlineBeforeRelog = 0;
    let sessStartTick = s.tick();
    let relogs = 0;
    let offlineWaitTicksTotal = 0;
    let ironAxeUnavailable = false;
    let visit0Done = false;
    let earnWatchdog: EarnCoinsWatchdogState | null = null;
    let pendingShopOps: Promise<unknown>[] = [];

    const dispatcher = new TickAheadDispatcher();
    const tracker: ProgressTrackerState = { lastKey: '', lastProgressTick: 0 };

    const onlineTicksNow = () => onlineBeforeRelog + Math.max(0, s.tick() - sessStartTick);
    const boardTicksNow = () => onlineTicksNow() + relogs * RELOG_PENALTY_TICKS;
    const remainingWallMs = () => {
        const elapsed = Date.now() - runStartMs;
        // In lockstep benches wall time barely advances, so also subtract simulated world ticks:
        const simElapsed = (onlineTicksNow() + offlineWaitTicksTotal) * TICK_MS;
        return Math.max(0, cfg.maxWallMs - Math.max(elapsed, simElapsed));
    };
    const stopFilePresent = () =>
        existsSync(`.practice/stop-${account}`)
        || existsSync('.practice/stop-all');
    const isStopped = () => stopFilePresent() || boardTicksNow() >= cfg.capTicks;

    const flushHandler = () => {
        dispatcher.flushOnTick(pkt => {
            const p = sendPacket(s, pkt, rt.approveShopBuy);
            if (p && (pkt.type === 'shopBuy' || pkt.type === 'shopSell')) pendingShopOps.push(p);
        });
    };

    let offTick = s.onTick(flushHandler);

    const rebindSession = (next: Session, startAtCurrent = false) => {
        const prevTick = s.tick();
        const switched = next !== s;
        offTick();
        detachShopGuard?.();
        dispatcher.clear();
        pendingShopOps = [];
        s = next;
        sessStartTick = startAtCurrent || !switched || s.tick() >= prevTick ? s.tick() : 0;
        detachShopGuard = rt.attachIronmanShopGuard?.(s);
        offTick = s.onTick(flushHandler);
    };

    const doRelog = async (waitWorldTicks: number): Promise<void> => {
        const clampedWait = Math.min(
            Math.max(0, Math.round(waitWorldTicks)),
            Math.max(0, Math.floor((remainingWallMs() - 60_000) / TICK_MS)),
        );
        dispatcher.clear();
        onlineBeforeRelog = onlineTicksNow();
        const clock = rt.offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => s.tick() });
        let waited = false;
        const next = await rt.relogSession(s, {
            beforeLogin: async () => {
                if (waited || clampedWait <= 0) return;
                waited = true;
                offlineWaitTicksTotal += clampedWait;
                if (clock) await clock.wait(clampedWait);
                else await Bun.sleep(clampedWait * TICK_MS);
            },
        });
        relogs++;
        rebindSession(next);
    };

    const ensureFreeSpace = async (
        minFreeSlots: number,
        opts: { readonly keepLogs?: boolean; readonly keepFood?: boolean } = {},
    ): Promise<void> => {
        const slots = slotsToFreeForSpace(readSnapshot(s).inv, minFreeSlots, opts);
        if (slots.length === 0) return;
        for (let i = 0; i < slots.length && !isStopped(); i += USER_EVENT_CAP) {
            dispatcher.stage(slots.slice(i, i + USER_EVENT_CAP).map(slot => ({ type: 'dropItem' as const, slot })));
            await rt.waitTicks(s, 1);
        }
        await rt.waitTicks(s, 1);
    };

    const assertProgressOrThrow = (phase: WorkerPhase, snap: AccountSnapshot) => {
        const err = checkProgress(
            tracker,
            {
                phase,
                fletchingXp: snap.fletchingXp,
                thievingXp: snap.thievingXp,
                woodcuttingXp: snap.woodcuttingXp,
                coins: countById(snap.inv, OBJ.COINS),
                shafts: countById(snap.inv, OBJ.ARROW_SHAFT),
                feathers: countById(snap.inv, OBJ.FEATHER),
                headless: countById(snap.inv, OBJ.HEADLESS_ARROW),
                totalTips: HICKTON_TIERS.reduce((sum, t) => sum + countById(snap.inv, t.tipId), 0),
                x: snap.x,
                z: snap.z,
                level: snap.level,
            },
            onlineTicksNow(),
            NO_PROGRESS_LIMIT_TICKS,
        );
        if (err) throw Error(err);
    };

    const walkSafe = async (to: Tile, label: string, tol = 2, weaveArrows = false): Promise<void> => {
        assertNotWilderness(to.x, to.z, label);
        const snap0 = readSnapshot(s);
        if (cheb(snap0, to) <= tol && (to.level === undefined || snap0.level === to.level)) return;
        const accountArg = rt.accountOf ? rt.accountOf(s) : ({} as any);
        // walkPath is single-plane; route directly through goTo when changing levels (e.g. Lumbridge Bank level 2):
        if (to.level !== undefined && snap0.level !== to.level) {
            await rt.goTo(s, await rt.getWorld(), { x: to.x, z: to.z, level: to.level }, accountArg, { legTimeoutTicks: 260 });
            return;
        }
        const offWeave = weaveArrows
            ? s.onTick(() => {
                  if (dispatcher.pendingCount() > 0) return;
                  const st = s.sdk.getState();
                  if (st?.shop?.isOpen || st?.bank?.isOpen || s.sdk.getDialog()?.isOpen) return;
                  const sn = readSnapshot(s);
                  if (sn.inv.length >= 28) return;
                  // OpHeldU calls clearPendingAction(), which cancels walkPath door opens: skip weaving near shut doors.
                  const nearShutDoor = (st?.nearbyLocs ?? []).some(
                      (l: any) => (l.distance ?? cheb(sn, l)) <= 6
                          && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)),
                  );
                  if (nearShutDoor) return;
                  const { packets } = planArrowAttachBurst(sn.inv, sn.fletchingXp, cfg.targetXp, 3);
                  if (packets.length > 0) dispatcher.stage(packets);
              })
            : undefined;
        try {
            const walker = await rt.sessionWalker(s);
            const res = await rt.walkPath(walker, [{ x: to.x, z: to.z, tol }], {
                maxTicks: Math.min(400, Math.max(20, cfg.capTicks - boardTicksNow())),
                stop: isStopped,
            });
            const after = readSnapshot(s);
            if (!res.ok && (cheb(after, to) > tol + 2 || (to.level !== undefined && after.level !== to.level)) && !isStopped()) {
                await rt.goTo(s, await rt.getWorld(), { x: to.x, z: to.z, level: to.level ?? 0 }, accountArg, { legTimeoutTicks: 260 });
            }
        } finally {
            if (offWeave) {
                offWeave();
                dispatcher.clear();
            }
        }
    };

    const SHIP_DECKS: readonly Tile[] = [SPOTS.MUSA_DECK, SPOTS.BRIMHAVEN_DECK, SPOTS.PORT_SARIM_DECK, SPOTS.ARDY_DECK];
    const isOnShipDeck = (sn: Pick<AccountSnapshot, 'x' | 'z' | 'level'>) =>
        sn.level === 1 && SHIP_DECKS.some(d => cheb(sn, d) <= 12);

    const disembarkShipDeck = async (): Promise<boolean> => {
        for (let t = 0; t < 15 && readSnapshot(s).level !== 0 && !isStopped(); t++) {
            const dlg = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) {
                await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }).catch(() => {});
            } else {
                const hit = pickExitGangplank(s.sdk.getState()?.nearbyLocs ?? []);
                if (hit) {
                    dispatcher.stage([{ type: 'interactLoc', x: hit.plank.x, z: hit.plank.z, locId: hit.plank.id, optionIndex: hit.opIndex }]);
                } else {
                    const plank = s.sdk.findNearbyLoc(/^gangplank$/i);
                    if (plank && !BOARD_PLANK_IDS.has(plank.id)) {
                        const op = plank.optionsWithIndex.find(o => /cross/i.test(o.text))?.opIndex ?? 1;
                        dispatcher.stage([{ type: 'interactLoc', x: plank.x, z: plank.z, locId: plank.id, optionIndex: op }]);
                    }
                }
            }
            await rt.waitTicks(s, 1);
        }
        return readSnapshot(s).level === 0;
    };

    const sailBoat = async (
        dockSpot: Tile,
        npcPattern: RegExp,
        dialogPatterns: readonly RegExp[],
        deckSpot: Tile,
    ): Promise<void> => {
        if (isOnShipDeck(readSnapshot(s))) {
            await disembarkShipDeck();
        }
        const coinsBefore = countById(readSnapshot(s).inv, OBJ.COINS);
        if (coinsBefore < 30) {
            throw Error(`insufficient boat fare (${coinsBefore} < 30 gp) toward ${deckSpot.x},${deckSpot.z}`);
        }
        await walkSafe(dockSpot, 'boat dock', 3);
        const landed = () => {
            const sn = readSnapshot(s);
            return sn.level === 1 && cheb(sn, deckSpot) <= 8;
        };
        for (let attempt = 0; attempt < 4 && !landed() && !isStopped(); attempt++) {
            const npc = (s.sdk.getState()?.nearbyNpcs ?? [])
                .filter(n => npcPattern.test(n.name))
                .sort((a, b) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance)[0];
            if (!npc) {
                await rt.waitTicks(s, 2);
                continue;
            }
            const op = npc.optionsWithIndex.find(o => /^talk-to$/i.test(o.text))?.opIndex ?? 1;
            dispatcher.stage([{ type: 'interactNpc', npcIndex: npc.index, optionIndex: op }]);
            let sawDialog = false;
            let noDialogTicks = 0;
            for (let t = 0; t < 50 && !landed() && !isStopped(); t++) {
                const dlg = s.sdk.getDialog();
                if (dlg?.isOpen && !dlg.isWaiting) {
                    sawDialog = true;
                    noDialogTicks = 0;
                    const opt = dlg.options.find(o => dialogPatterns.some(re => re.test(o.text)));
                    await s.direct({ type: 'clickDialogOption', optionIndex: opt ? opt.index : 0, reason: 'SDK' }).catch(() => {});
                } else {
                    noDialogTicks++;
                    if (noDialogTicks >= (sawDialog ? 12 : 10)) break;
                }
                await rt.waitTicks(s, 1);
            }
        }
        if (!landed()) throw Error(`boat crossing failed toward ${deckSpot.x},${deckSpot.z}`);
        if (!(await disembarkShipDeck()) && !isStopped()) {
            throw Error(`boat disembark failed at ${deckSpot.x},${deckSpot.z}`);
        }
    };

    const sailEastToArdougne = async (): Promise<void> => {
        if (isOnShipDeck(readSnapshot(s))) await disembarkShipDeck();
        const sn = readSnapshot(s);
        if (onEastMainland(sn.x, sn.z)) {
            await sailBoat(SPOTS.PORT_SARIM_SAILORS, /^(seaman|captain tobias)/i, [/^yes please/i], SPOTS.MUSA_DECK);
        }
        if (onKaramja(readSnapshot(s).x, readSnapshot(s).z)) {
            await sailBoat(SPOTS.BRIMHAVEN_CUSTOMS, /^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], SPOTS.ARDY_DECK);
        }
    };

    const sailArdougneToPortSarim = async (): Promise<void> => {
        if (isOnShipDeck(readSnapshot(s))) await disembarkShipDeck();
        const sn = readSnapshot(s);
        if (!onEastMainland(sn.x, sn.z) && !onKaramja(sn.x, sn.z)) {
            await sailBoat(SPOTS.ARDY_BARNABY, /^captain barnaby$/i, [/^yes please/i], SPOTS.BRIMHAVEN_DECK);
        }
        if (onKaramja(readSnapshot(s).x, readSnapshot(s).z)) {
            await sailBoat(SPOTS.MUSA_CUSTOMS, /^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], SPOTS.PORT_SARIM_DECK);
        }
    };

    const openKeeperShop = async (spot: Tile, npcRe: RegExp, label: string): Promise<boolean> => {
        if (s.sdk.getState()?.shop?.isOpen) return true;
        await walkSafe(spot, label, 3, true);
        const findKeeper = () => (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n => npcRe.test(n.name))
            .sort((a, b) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance)[0];
        let npc = findKeeper();
        if (!npc) return false;
        if (npc.reachable === false) {
            // tol=0 so walkPath still runs and opens a closed door even when cheb(player, npc) === 1:
            await walkSafe({ x: npc.x, z: npc.z }, `${label} door`, 0, false);
            npc = findKeeper();
            if (!npc) return false;
        }
        const r = await s.bot.openShop(npc);
        if (r.success && s.sdk.getState()?.shop?.isOpen) return true;
        await rt.waitUntil(s, () => Boolean(s.sdk.getState()?.shop?.isOpen) || isStopped(), { timeoutTicks: 6 });
        return Boolean(s.sdk.getState()?.shop?.isOpen);
    };

    const executeShopQueue = async (queue: ShopBurstItem[], closeAfter: boolean): Promise<void> => {
        // When another player is in view, attachIronmanShopGuard may split buys across ticks; never close early mid-split.
        const otherPlayers = ((s.sdk.getState() as { nearbyPlayers?: unknown[] } | undefined)?.nearbyPlayers?.length ?? 0) > 0;
        const packClose = closeAfter && !otherPlayers;
        let idx = 0;
        while (idx < queue.length && !isStopped()) {
            const { packets, consumed } = planShopTickBurst(queue.slice(idx), packClose, USER_EVENT_CAP);
            idx += consumed;
            dispatcher.stage(packets);
            await rt.waitTicks(s, 1);
            if (otherPlayers && pendingShopOps.length > 0) {
                await Promise.allSettled(pendingShopOps.splice(0));
            }
        }
        if (pendingShopOps.length > 0) {
            await Promise.allSettled(pendingShopOps.splice(0));
        }
        if (queue.length > 0 && !isStopped()) {
            // Let the server process the final flushed tick's buys/sells/closeModal before reading inv or relogging:
            await rt.waitTicks(s, 1);
        }
        if (closeAfter && s.sdk.getState()?.shop?.isOpen && !isStopped()) {
            dispatcher.stage([{ type: 'closeModal' }]);
            await rt.waitTicks(s, 2);
        }
    };

    let ok = false;
    let detail = '';
    let tracedPhase = '';
    // writeSync: a line must reach the log even when the event loop stands still.
    const trace = (line: string) => writeSync(1, `TRACE ${line}\n`);

    let lastLoopTick = -1;
    let sameTickPasses = 0;

    try {
        while (!isStopped()) {
            // A step that returns with no wait must not hold the event loop: the world tick could not arrive.
            sameTickPasses = s.tick() === lastLoopTick ? sameTickPasses + 1 : 0;
            lastLoopTick = s.tick();
            if (sameTickPasses >= 3) await rt.waitTicks(s, 1);
            const activeCfg = ironAxeUnavailable ? { ...cfg, buyIronAxe: false } : cfg;
            const snap = readSnapshot(s);
            if (isOnShipDeck(snap)) {
                await disembarkShipDeck();
                continue;
            }
            const phase = determinePhase(snap, activeCfg, { visit0Done });
            if (phase !== tracedPhase) {
                tracedPhase = phase;
                if (phase !== 'earn_coins') earnWatchdog = null;
                trace(`phase=${phase} at=${snap.x},${snap.z},${snap.level} tick=${onlineTicksNow()} relogs=${relogs} wait=${offlineWaitTicksTotal} fl=${snap.fletchingLevel} th=${snap.thievingLevel} coins=${countById(snap.inv, OBJ.COINS)}`);
            }
            assertProgressOrThrow(phase, snap);

            if (phase === 'done') {
                ok = true;
                break;
            }

            if (phase === 'tutorial') {
                await rt.skipTutorialFast(s, isStopped);
                continue;
            }

            if (phase === 'withdraw_bank') {
                const items = bankItemsToWithdraw(snap);
                await ensureFreeSpace(Math.min(4, items.length));
                const bankSpot = nearestBank(snap);
                await walkSafe(bankSpot, `${bankSpot.name} bank`, 3);
                if (!s.sdk.getState()?.bank?.isOpen) {
                    await s.bot.openBank().catch(() => {});
                }
                if (s.sdk.getState()?.bank?.isOpen) {
                    for (const it of items) {
                        if (isStopped()) break;
                        await s.bot.withdrawItem(it.id, it.count).catch(() => {});
                    }
                    const closeBank = (s.bot as { closeBank?: () => Promise<unknown> }).closeBank;
                    if (closeBank) await closeBank.call(s.bot).catch(() => {});
                    if (s.sdk.getState()?.bank?.isOpen) {
                        dispatcher.stage([{ type: 'closeModal' }]);
                        await rt.waitTicks(s, 2);
                    }
                } else {
                    await rt.waitTicks(s, 2);
                }
                continue;
            }

            if (phase === 'lumbridge_prep') {
                const coins = countById(snap.inv, OBJ.COINS);
                if (coins < 60 && STARTER_SELL_ITEMS.some(it => countById(snap.inv, it.id) > 0)) {
                    let soldAtShop = false;
                    if (await openKeeperShop(SPOTS.LUMBRIDGE_GEN_STORE, /^shop (keeper|assistant)$/i, 'Lumbridge Gen Store')) {
                        const invNow = readSnapshot(s).inv;
                        const q: ShopBurstItem[] = [];
                        for (const item of STARTER_SELL_ITEMS) {
                            const row = invNow.find(i => i.id === item.id);
                            if (!row) continue;
                            for (const amount of shopClickSteps(Math.min(item.maxQty, row.count))) {
                                q.push({ kind: 'sell', slot: row.slot, itemId: item.id, amount });
                            }
                        }
                        await executeShopQueue(q, true);
                        soldAtShop = q.length > 0;
                    } else {
                        await rt.waitTicks(s, 2);
                    }
                    // Drop remaining useless starter clutter only after selling (never destroy sellable runes on open fail):
                    if (soldAtShop || countById(readSnapshot(s).inv, OBJ.COINS) >= 60) {
                        const clutter = readSnapshot(s).inv.filter(i => STARTER_DROP_IDS.has(i.id));
                        for (let i = 0; i < clutter.length; i += USER_EVENT_CAP) {
                            dispatcher.stage(clutter.slice(i, i + USER_EVENT_CAP).map(it => ({ type: 'dropItem' as const, slot: it.slot })));
                            await rt.waitTicks(s, 1);
                        }
                        if (clutter.length > 0) await rt.waitTicks(s, 1);
                    }
                    continue;
                }

                if (snap.thievingLevel < 5 || countById(snap.inv, OBJ.COINS) < 60) {
                    if (needsEat(snap.hp, snap.maxHp, 1)) {
                        const food = bestFoodSlot(snap.inv);
                        if (food !== undefined) {
                            dispatcher.stage([{ type: 'useInventoryItem', slot: food, optionIndex: 1 }]);
                            await rt.waitTicks(s, 1);
                            continue;
                        }
                        // No food at low HP: wait for natural HP regeneration instead of dying to a pickpocket stun.
                        await rt.waitTicks(s, 4);
                        continue;
                    }
                    await walkSafe(SPOTS.LUMBRIDGE_SPAWN, 'Lumbridge Men', 6);
                    const men = (s.sdk.getState()?.nearbyNpcs ?? [])
                        .filter(n => /^(man|woman)$/i.test(n.name) && n.optionsWithIndex.some(o => /^pickpocket$/i.test(o.text)))
                        .sort((a, b) => a.distance - b.distance);
                    const man = men.find(n => n.reachable !== false);
                    if (man) {
                        const op = man.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text))!.opIndex;
                        dispatcher.stage([{ type: 'interactNpc', npcIndex: man.index, optionIndex: op }]);
                        await rt.waitTicks(s, 2);
                    } else if (men[0]) {
                        await walkSafe({ x: men[0].x, z: men[0].z }, 'Lumbridge Man door', 0, false);
                    } else {
                        await rt.waitTicks(s, 2);
                    }
                    continue;
                }

                if (ownedCount(snap, OBJ.KNIFE) === 0) {
                    await ensureFreeSpace(1);
                    await walkSafe(SPOTS.LUMBRIDGE_KNIFE, 'Lumbridge Knife', 2);
                    const knifeGround = s.sdk.findGroundItem(/^knife$/i);
                    if (knifeGround && knifeGround.distance <= 5) {
                        await s.bot.pickupItem(knifeGround).catch(() => {});
                    }
                    await rt.waitTicks(s, 1);
                    continue;
                }
                continue;
            }

            if (phase === 'earn_coins') {
                if (onEastMainland(snap.x, snap.z) || onKaramja(snap.x, snap.z)) {
                    await sailEastToArdougne();
                    earnWatchdog = null;
                    continue;
                }
                const coinsOf = (sess: Session): number => {
                    const sn = readSnapshot(sess);
                    return countById(sn.inv, OBJ.COINS) + countById(sn.bank, OBJ.COINS);
                };
                const needs = estimateRemainingNeeds(snap, activeCfg);
                if (needs.coinsShort <= 0) {
                    earnWatchdog = null;
                    continue;
                }
                const targetCoins = coinsOf(s) + needs.coinsShort;
                if (!earnWatchdog) {
                    earnWatchdog = createEarnCoinsWatchdog(snap.thievingXp, coinsOf(s), onlineTicksNow());
                }
                const stepEarnWatchdog = (sess: Session, tickNow: number): string | null => {
                    const sn = readSnapshot(sess);
                    return stepEarnCoinsWatchdog(
                        earnWatchdog!,
                        {
                            thievingXp: sn.thievingXp,
                            coins: countById(sn.inv, OBJ.COINS) + countById(sn.bank, OBJ.COINS),
                            tick: tickNow,
                            x: sn.x,
                            z: sn.z,
                        },
                        NO_PROGRESS_LIMIT_TICKS,
                    );
                };
                const earlyErr = stepEarnWatchdog(s, onlineTicksNow());
                if (earlyErr) throw Error(earlyErr);

                if (snap.thievingLevel < 55) {
                    if (!rt.runArdougneStunRelogThieving) {
                        throw Error('earn_coins requires shared worker runArdougneStunRelogThieving');
                    }
                    await ensureFreeSpace(3, { keepFood: true });
                    let relogsViaCallback = 0;
                    const startOnline = onlineTicksNow();
                    let offWatch = s.onTick(() => {
                        stepEarnWatchdog(s, onlineTicksNow());
                    });
                    const res = await (async () => {
                        try {
                            return await rt.runArdougneStunRelogThieving!({
                                main: s,
                                cap: cfg.capTicks,
                                initialTicks: startOnline,
                                goalLevel: 55,
                                dropLoot: true,
                                relogSession: async (current: Session) => {
                                    offWatch();
                                    if (current !== s) rebindSession(current, true);
                                    await doRelog(0);
                                    relogsViaCallback++;
                                    offWatch = s.onTick(() => {
                                        stepEarnWatchdog(s, onlineTicksNow());
                                    });
                                    return s;
                                },
                                isStopped: () => {
                                    stepEarnWatchdog(s, onlineTicksNow());
                                    return isStopped() || coinsOf(s) >= targetCoins || earnWatchdog!.stalledError !== null;
                                },
                            });
                        } finally {
                            offWatch();
                        }
                    })();
                    if (res.relogs > relogsViaCallback) {
                        const extraRelogs = res.relogs - relogsViaCallback;
                        const deltaOnline = Math.max(0, res.totalTicks - startOnline);
                        relogs += extraRelogs;
                        onlineBeforeRelog = Math.max(onlineTicksNow(), startOnline + deltaOnline);
                        rebindSession(res.session, true);
                    } else if (res.session !== s) {
                        rebindSession(res.session, true);
                    }
                    const postErr = earnWatchdog.stalledError ?? stepEarnWatchdog(s, onlineTicksNow());
                    if (postErr) throw Error(postErr);

                    // Drop non-food stall clutter so Knight food trips keep pack space.
                    const clutter = readSnapshot(s).inv.filter(i => STALL_CLUTTER_IDS.has(i.id));
                    for (let i = 0; i < clutter.length && !isStopped(); i += USER_EVENT_CAP) {
                        dispatcher.stage(clutter.slice(i, i + USER_EVENT_CAP).map(it => ({ type: 'dropItem' as const, slot: it.slot })));
                        await rt.waitTicks(s, 1);
                    }
                    if (clutter.length > 0) await rt.waitTicks(s, 1);
                    continue;
                }

                // Frail 10 HP accounts need >= KNIGHT_MIN_FOOD_ITEMS before entering runGoldfarmKnights.
                const curBeforeKnights = readSnapshot(s);
                if (curBeforeKnights.maxHp < 20 && countKnightFoodItems(curBeforeKnights.inv) < KNIGHT_MIN_FOOD_ITEMS && rt.stealAtBakerTuck) {
                    if (28 - curBeforeKnights.inv.length < 2) await ensureFreeSpace(2, { keepFood: true });
                    const offWatch = s.onTick(() => {
                        stepEarnWatchdog(s, onlineTicksNow());
                    });
                    try {
                        const r = await rt.stealAtBakerTuck(s, {
                            done: () => {
                                stepEarnWatchdog(s, onlineTicksNow());
                                return isStopped()
                                    || coinsOf(s) >= targetCoins
                                    || countKnightFoodItems(readSnapshot(s).inv) >= KNIGHT_MIN_FOOD_ITEMS
                                    || earnWatchdog!.stalledError !== null;
                            },
                            keep: () => {
                                const curInv = readSnapshot(s).inv;
                                return curInv.length < 24 && countKnightFoodItems(curInv) < KNIGHT_MIN_FOOD_ITEMS;
                            },
                            deadline: s.tick() + Math.min(120, Math.max(1, cfg.capTicks - boardTicksNow())),
                            hpLow: () => {
                                const cur = readSnapshot(s);
                                return bestFoodSlot(cur.inv) !== undefined && needsEat(cur.hp, cur.maxHp, 3);
                            },
                            eat: async () => {
                                const slot = bestFoodSlot(readSnapshot(s).inv);
                                if (slot === undefined) return false;
                                dispatcher.stage([{ type: 'useInventoryItem', slot, optionIndex: 1 }]);
                                await rt.waitTicks(s, 2);
                                return true;
                            },
                            walkTo: (t: Tile) => walkSafe(t, "baker's stall tuck", 0),
                        });
                        if (r?.why === 'combat' && !isStopped() && earnWatchdog.stalledError === null) {
                            await walkSafe({ x: 2653, z: 3284 }, 'baker guard retreat', 2);
                            await rt.waitTicks(s, 6);
                        }
                    } finally {
                        offWatch();
                    }
                    const postBakerErr = earnWatchdog.stalledError ?? stepEarnWatchdog(s, onlineTicksNow());
                    if (postBakerErr) throw Error(postBakerErr);
                    continue;
                }

                if (!rt.runThievingSession) {
                    throw Error('earn_coins requires shared worker runThievingSession');
                }
                await ensureFreeSpace(3, { keepFood: true });
                const snapForKnights = readSnapshot(s);
                const needsForKnights = estimateRemainingNeeds(snapForKnights, activeCfg);
                if (needsForKnights.coinsShort <= 0) {
                    earnWatchdog = null;
                    continue;
                }
                const knightTargetCoins = coinsOf(s) + needsForKnights.coinsShort;
                const knightCfg = buildKnightGatherConfig({
                    coinsShort: needsForKnights.coinsShort,
                    targetCoins: knightTargetCoins,
                    remainingTicks: Math.max(1, cfg.capTicks - boardTicksNow()),
                    knightStunRelog: cfg.knightStunRelog,
                    demoOk: process.env.DEMO_OK,
                });

                const startSess = s;
                const startTick = startSess.tick();
                const baseOnline = onlineTicksNow();
                let watchedSess = startSess;
                let watchedStartTick = startTick;
                let observedElapsed = 0;
                let observedRelogs = 0;

                const liveElapsedNow = () => {
                    const direct = observedElapsed + Math.max(0, watchedSess.tick() - watchedStartTick);
                    const chained = rt.chainTick ? Math.max(0, rt.chainTick(startSess) - startTick) : 0;
                    return Math.max(direct, chained);
                };
                const liveOnlineNow = () => baseOnline + liveElapsedNow();
                const liveBoardTicksNow = () => liveOnlineNow() + (relogs + observedRelogs) * RELOG_PENALTY_TICKS;

                let offKnightWatch = () => {};
                const syncWatched = () => {
                    const cur = rt.latestSession ? rt.latestSession(startSess) : startSess;
                    if (cur !== watchedSess) {
                        const prevTick = watchedSess.tick();
                        observedElapsed += Math.max(0, prevTick - watchedStartTick);
                        observedRelogs++;
                        offKnightWatch();
                        watchedSess = cur;
                        watchedStartTick = cur.tick() < prevTick ? 0 : cur.tick();
                        offKnightWatch = cur.onTick(() => {
                            syncWatched();
                            stepEarnWatchdog(watchedSess, liveOnlineNow());
                        });
                    }
                    stepEarnWatchdog(watchedSess, liveOnlineNow());
                };
                offKnightWatch = watchedSess.onTick(() => {
                    syncWatched();
                });

                let outcome: Awaited<ReturnType<NonNullable<RuntimeDeps['runThievingSession']>>>;
                try {
                    outcome = await rt.runThievingSession(startSess, knightCfg, () => {
                        syncWatched();
                        return stopFilePresent()
                            || liveBoardTicksNow() >= cfg.capTicks
                            || coinsOf(watchedSess) >= knightTargetCoins
                            || earnWatchdog!.stalledError !== null;
                    });
                } finally {
                    syncWatched();
                    offKnightWatch();
                }

                const finalSess = rt.latestSession ? rt.latestSession(startSess) : watchedSess;
                const parsedRelogs = parseRelogCount(outcome.resultLine ?? outcome.detail);
                const deltaRelogs = Math.max(observedRelogs, parsedRelogs);
                const outcomeElapsed = typeof outcome.delta?.elapsedTicks === 'number' && Number.isFinite(outcome.delta.elapsedTicks)
                    ? Math.max(0, outcome.delta.elapsedTicks)
                    : 0;
                const deltaOnline = Math.max(liveElapsedNow(), outcomeElapsed);
                relogs += deltaRelogs;
                onlineBeforeRelog = baseOnline + deltaOnline;
                rebindSession(finalSess, true);

                const postKnightErr = earnWatchdog.stalledError ?? stepEarnWatchdog(s, onlineTicksNow());
                if (postKnightErr) throw Error(postKnightErr);
                if (coinsOf(s) >= knightTargetCoins || estimateRemainingNeeds(readSnapshot(s), activeCfg).coinsShort <= 0) {
                    earnWatchdog = null;
                    continue;
                }
                if (!outcome.ok && !isStopped() && !/no food \(frail:/i.test(outcome.detail)) {
                    throw Error(`earn_coins knights failed: ${outcome.detail}`);
                }
                continue;
            }

            if (phase === 'buy_axe') {
                await ensureFreeSpace(1);
                if (await openKeeperShop(SPOTS.AEMAD_SHOP, /^(aemad|kortan)$/i, "Aemad's Adventuring Supplies")) {
                    const row = s.sdk.getState()?.shop?.shopItems.find(i => i.id === OBJ.IRON_AXE);
                    if (row && isLegalIronmanShopBuy(row.count, AEMAD_IRON_AXE.baseStock)) {
                        await executeShopQueue([{ kind: 'buy', slot: row.slot, itemId: OBJ.IRON_AXE, amount: 1 }], true);
                        // Drop bronze axe if we bought iron axe:
                        const afterSnap = readSnapshot(s);
                        const bronzeSlot = afterSnap.inv.find(i => i.id === OBJ.BRONZE_AXE)?.slot;
                        if (bronzeSlot !== undefined && countById(afterSnap.inv, OBJ.IRON_AXE) > 0) {
                            dispatcher.stage([{ type: 'dropItem', slot: bronzeSlot }]);
                            await rt.waitTicks(s, 2);
                        }
                    } else {
                        await executeShopQueue([], true);
                        const hasFallbackAxe = AXE_IDS_BEST_FIRST.some(id => ownedCount(readSnapshot(s), id) > 0);
                        if (hasFallbackAxe) {
                            // Shelf empty: keep bronze axe and move on without stalling:
                            ironAxeUnavailable = true;
                        } else if (!isStopped()) {
                            // No axe at all: wait logged out for Aemad's Iron axe to restock:
                            await doRelog(AEMAD_IRON_AXE.restockTicks);
                        }
                    }
                } else {
                    await rt.waitTicks(s, 2);
                }
                continue;
            }

            if (phase === 'buy_feathers') {
                if (!onEastMainland(snap.x, snap.z)) {
                    await sailArdougneToPortSarim();
                    continue;
                }
                if (countById(snap.inv, OBJ.FEATHER) === 0) await ensureFreeSpace(1);
                if (await openKeeperShop(SPOTS.GERRANT, /^gerrant$/i, "Gerrant's Fishy Business")) {
                    const shopItems = s.sdk.getState()?.shop?.shopItems ?? [];
                    const row = shopItems.find(i => i.id === OBJ.FEATHER);
                    const curStock = row?.count ?? 0;
                    const snNow = readSnapshot(s);
                    const needsNow = estimateRemainingNeeds(snNow, activeCfg);
                    const plan = planGerrantBuy({
                        curStock,
                        coins: countById(snNow.inv, OBJ.COINS),
                        needFeathers: needsNow.feathersShort,
                        remainingWallMs: remainingWallMs(),
                        targetBatch: cfg.gerrantBatch,
                        reserveCoins: 60, // preserve Port Sarim -> Musa -> Brimhaven -> Ardougne return boat fare
                    });
                    const q: ShopBurstItem[] = row && plan.buyQty > 0
                        ? shopClickSteps(plan.buyQty).map(amount => ({ kind: 'buy', slot: row.slot, itemId: OBJ.FEATHER, amount }))
                        : [];
                    await executeShopQueue(q, true);
                    if (plan.waitAfterTicks > 0 && !isStopped()) {
                        await doRelog(plan.waitAfterTicks);
                    } else if (plan.buyQty === 0 && !isStopped()) {
                        await rt.waitTicks(s, 5);
                    }
                } else {
                    await rt.waitTicks(s, 2);
                }
                continue;
            }

            if (phase === 'hickton_visit_0' || phase === 'hickton_loop') {
                if (onEastMainland(snap.x, snap.z) || onKaramja(snap.x, snap.z)) {
                    await sailEastToArdougne();
                    continue;
                }
                await ensureFreeSpace(2);
                if (await openKeeperShop(SPOTS.HICKTON, /^hickton$/i, "Hickton's Archery Emporium")) {
                    const shopItems = s.sdk.getState()?.shop?.shopItems ?? [];
                    const stockById: Record<number, number> = {};
                    for (const row of shopItems) stockById[row.id] = row.count;
                    const snNow = readSnapshot(s);
                    const plan = planHicktonVisit({
                        fletchingXp: snNow.fletchingXp,
                        targetXp: cfg.targetXp,
                        coins: countById(snNow.inv, OBJ.COINS),
                        headlessAvailable: countById(snNow.inv, OBJ.HEADLESS_ARROW),
                        inv: snNow.inv,
                        shopStockById: stockById,
                        remainingWallMs: remainingWallMs(),
                        isVisit0BeforeChop: phase === 'hickton_visit_0',
                        targetGapTicks: cfg.hicktonTargetGapTicks,
                    });
                    const q = buildHicktonShopQueue(plan, snNow.inv, shopItems);
                    await executeShopQueue(q, true);

                    if (phase === 'hickton_visit_0') {
                        visit0Done = true;
                    } else {
                        // Attach bought arrowheads right away (5 clicks/tick = 75 arrows/tick!):
                        for (let pass = 0; pass < 120 && !isStopped(); pass++) {
                            const cur = readSnapshot(s);
                            if (cur.fletchingXp >= cfg.targetXp) break;
                            const { packets } = planArrowAttachBurst(cur.inv, cur.fletchingXp, cfg.targetXp, USER_EVENT_CAP);
                            if (packets.length === 0) break;
                            dispatcher.stage(packets);
                            await rt.waitTicks(s, 1);
                        }
                        const afterAttach = readSnapshot(s);
                        if (afterAttach.fletchingXp >= cfg.targetXp) {
                            ok = true;
                            break;
                        }
                        const headlessLeft = countById(afterAttach.inv, OBJ.HEADLESS_ARROW);
                        if (plan.waitAfterTicks > 0 && headlessLeft > 0 && !plan.needMoreCoins && !plan.needMoreHeadless && !isStopped()) {
                            await doRelog(plan.waitAfterTicks);
                        } else if (plan.buys.length === 0 && plan.sells.length === 0 && !plan.needMoreCoins && !plan.needMoreHeadless && !isStopped()) {
                            await rt.waitTicks(s, 5);
                        }
                    }
                } else {
                    await rt.waitTicks(s, 2);
                }
                continue;
            }

            if (phase === 'chop_shafts') {
                if (onEastMainland(snap.x, snap.z) || onKaramja(snap.x, snap.z)) {
                    await sailEastToArdougne();
                    continue;
                }
                if (ownedCount(snap, OBJ.KNIFE) === 0) {
                    await ensureFreeSpace(1, { keepLogs: true });
                    await walkSafe(SPOTS.SEERS_KNIFE, 'Seers Knife', 2, false);
                    const knifeGround = s.sdk.findGroundItem(/^knife$/i);
                    if (knifeGround && knifeGround.distance <= 5) {
                        await s.bot.pickupItem(knifeGround).catch(() => {});
                    }
                    await rt.waitTicks(s, 1);
                    continue;
                }
                if (28 - snap.inv.length < 2 && !snap.inv.some(i => i.id === OBJ.LOGS)) {
                    await ensureFreeSpace(2, { keepLogs: true });
                    continue;
                }
                if (cheb(snap, SPOTS.CATHERBY_TREE_HUB) > 20) {
                    await walkSafe(SPOTS.CATHERBY_TREE_HUB, 'Catherby normal trees', 4, true);
                    continue;
                }
                const dlg = s.sdk.getDialog();
                if (dlg?.isOpen && !dlg.isWaiting) {
                    await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }).catch(() => {});
                    await rt.waitTicks(s, 1);
                    continue;
                }
                const make1 = rt.componentId('skill_multi3:make1_a');
                const make5 = rt.componentId('skill_multi3:make5_a');
                const needs = estimateRemainingNeeds(snap, activeCfg);
                const logsNeeded = Math.ceil(needs.shaftsShort / SHAFTS_PER_LOG);
                const picked = chooseNextCatherbyTree(snap, s.sdk.getState()?.nearbyLocs ?? []);
                const beat = planChopTick({
                    inv: snap.inv,
                    tree: picked ? { x: picked.tree.x, z: picked.tree.z, locId: picked.tree.id, optionIndex: picked.opIndex, dist: picked.dist } : undefined,
                    logsStillNeeded: logsNeeded,
                    make1ComponentId: make1,
                    make5ComponentId: make5,
                });
                if (beat.mode === 'wait' && !picked && cheb(snap, SPOTS.CATHERBY_TREE_HUB) > 4) {
                    await walkSafe(SPOTS.CATHERBY_TREE_HUB, 'Catherby normal trees', 4, true);
                    continue;
                }
                if (beat.mode === 'cut_logs') {
                    // cut_logs.rs2:86 runs weakqueue*(fletch_logs, 2): wait for all logs in batch (or level-up dialog) so
                    // we do not re-send OpHeldU on tick+1 and clearPendingAction() our own weakqueue.
                    const startLogs = snap.inv.filter(i => i.id === OBJ.LOGS).length;
                    const batchCount = beat.packets.some(p => p.type === 'clickComponent' && p.componentId === make5)
                        ? Math.min(5, startLogs)
                        : 1;
                    const sentTick = s.tick();
                    dispatcher.stage(beat.packets);
                    await rt.waitUntil(
                        s,
                        () => isStopped()
                            || readSnapshot(s).inv.filter(i => i.id === OBJ.LOGS).length <= startLogs - batchCount
                            || (s.tick() >= sentTick + 3 && Boolean(s.sdk.getDialog()?.isOpen)),
                        { timeoutTicks: batchCount * 2 + 5 },
                    );
                    const lvlDlg = s.sdk.getDialog();
                    if (lvlDlg?.isOpen && !lvlDlg.isWaiting) {
                        await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }).catch(() => {});
                        await rt.waitTicks(s, 1);
                    }
                    continue;
                }
                if (beat.mode === 'plain_chop' && picked) {
                    const startLogs = snap.inv.filter(i => i.id === OBJ.LOGS).length;
                    dispatcher.stage(beat.packets);
                    await rt.waitUntil(
                        s,
                        () => {
                            if (isStopped()) return true;
                            const cur = readSnapshot(s);
                            const curLogs = cur.inv.filter(i => i.id === OBJ.LOGS).length;
                            if (curLogs > startLogs) return true;
                            if (curLogs > 0 && cheb(cur, picked.tree) <= 4) return true;
                            const locs = s.sdk.getState()?.nearbyLocs ?? [];
                            return !locs.some(l => l.x === picked.tree.x && l.z === picked.tree.z && l.id === picked.tree.id);
                        },
                        { timeoutTicks: Math.min(16, Math.max(8, picked.dist + 8)) },
                    );
                    continue;
                }
                if (beat.packets.length > 0) dispatcher.stage(beat.packets);
                await rt.waitTicks(s, beat.mode === 'reset_chop' ? 3 : 1);
                continue;
            }

            if (phase === 'fletch_held') {
                if (snap.inv.length >= 28) {
                    await ensureFreeSpace(1);
                    continue;
                }
                const needs = estimateRemainingNeeds(snap, activeCfg);
                if (needs.shaftsShort === 0 && !onEastMainland(snap.x, snap.z) && !onKaramja(snap.x, snap.z) && cheb(snap, SPOTS.HICKTON) > 10) {
                    await walkSafe(SPOTS.HICKTON, 'walk to Hickton while weaving', 3, true);
                    continue;
                }
                const { packets } = planArrowAttachBurst(snap.inv, snap.fletchingXp, cfg.targetXp, USER_EVENT_CAP);
                if (packets.length > 0) dispatcher.stage(packets);
                await rt.waitTicks(s, 1);
                continue;
            }
        }

        const endSnap = readSnapshot(s);
        ok = ok || endSnap.fletchingXp >= cfg.targetXp || endSnap.fletchingLevel >= cfg.targetLevel;
        const onlineTicks = onlineTicksNow();
        const boardTicks = boardTicksNow();
        const wallMin = Number((((onlineTicks + offlineWaitTicksTotal) * TICK_MS) / 60_000).toFixed(1));
        detail = `skill=fletching level=${endSnap.fletchingLevel} xp=${endSnap.fletchingXp} boardTicks=${boardTicks} onlineTicks=${onlineTicks} relogs=${relogs} wallMin=${wallMin} at=${endSnap.x},${endSnap.z}`;
        await rt.finish([s], ok, detail);
        return { ok, level: endSnap.fletchingLevel, xp: endSnap.fletchingXp, onlineTicks, relogs, boardTicks, wallMin, detail };
    } catch (err) {
        const endSnap = readSnapshot(s);
        const onlineTicks = onlineTicksNow();
        const boardTicks = boardTicksNow();
        const wallMin = Number((((onlineTicks + offlineWaitTicksTotal) * TICK_MS) / 60_000).toFixed(1));
        detail = `${String(err)} level=${endSnap.fletchingLevel} xp=${endSnap.fletchingXp} boardTicks=${boardTicks} onlineTicks=${onlineTicks} relogs=${relogs} wallMin=${wallMin}`;
        await rt.finish([s], false, detail);
        return { ok: false, level: endSnap.fletchingLevel, xp: endSnap.fletchingXp, onlineTicks, relogs, boardTicks, wallMin, detail };
    } finally {
        offTick();
        detachShopGuard?.();
    }
}

if (import.meta.main) {
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, cfg } = parseIronFletchingArgs(process.argv.slice(2), process.env);
    const res = await runIronFletchingSpecialist(account, cfg);
    if (!res.ok) process.exitCode = 1;
}

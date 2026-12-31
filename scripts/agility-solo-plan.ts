// Pure route decisions, cost/food/HP math, and relog-resumable phase selection for AGI_ROUTE=solo.
// Zero vendor/engine dependencies so unit tests run directly with `bun test`.
//
// Chosen solo Iron Man route (< 6,000 ticks from first login to Agility 99):
//   1. Tutorial skip -> Lumbridge knife + 13 normal logs -> shafts/shortbows/longbows(u) sold with starter kit
//      (runes at Betty in Port Sarim at 60%, rest at Lumbridge General Store at 40%) -> ~279 gp.
//   2. Port Sarim -> Karamja boat (30 gp) -> Brimhaven Agility Arena (200 gp fee to Cap'n Izzy).
//   3. Brimhaven Arena Agility 1 -> 52 (37,616 XP): tag every 98-tick pillar (6,000 XP/ticket) while farming
//      zero-damage low walls (200 XP/~5t) at L1-19 or low HP, and floor spikes (600 XP/~4.5t) at L20-51 when healthy.
//      Redeem tickets with Pirate Jackie the Fruit as soon as xp + ticketRedeemXp(tickets) >= 37,616.
//   4. Brimhaven -> Ardougne boat (30 gp) -> pickpocket Men to Thieving 5 (2 successes) -> East Ardougne Baker's Stall
//      tucked tile (2669,3310) until >= 150 HP of cakes/bread/chocolate slices (0 gp; ~51 HP net expected loss in Wildy).
//   5. Ardougne Wilderness Lever (2561,3311) -> Deserted Keep (3154,3924) -> slash web (3158,3951) with Bronze sword
//      or Knife -> run west north of Mage Arena to Wilderness Agility Course gate (2998,3916).
//   6. Wilderness Agility Course 52 -> 99 (67.24 laps, reusing runWildernessCourseTo99 + WildWatch).
//
// Run energy: server/engine/src/util/Environment.ts:47 sets NODE_INFINITE_RUN=true (Player.ts:878 keeps energy at 10000).
import { xpForLevel } from '../packages/core/src/xp-curve';

export const WILDY_ENTRY_LEVEL = 52;
export const WILDY_ENTRY_XP = xpForLevel(WILDY_ENTRY_LEVEL); // 37,616 XP
export const AGILITY_99_XP = xpForLevel(99); // 998,458 XP

/** Server ticket XP at 25x (agilityarena_tickettrader.rs2:33,36: 2,400 and 24,800 tenths). */
export const BRIMHAVEN_TICKET_XP = 6_000;
export const BRIMHAVEN_TEN_TICKET_XP = 62_000;
/** Pillar rotation interval (agilityarena_clerk.rs2:85: add(map_clock, 98)). */
export const BRIMHAVEN_PILLAR_CYCLE_TICKS = 98;

/** Coin costs read from server/content/scripts. */
export const SOLO_COINS = {
    boatFare: 30,
    brimhavenFee: 200,
    wydinFoodReserve: 18, // 3 cheese (12 gp, 12 HP) + 3 bananas (6 gp, 6 HP) for Brimhaven spikes safety
} as const;

export const SOLO_ITEMS = {
    coins: 995,
    bronzeSword: 1277,
    knife: 946,
    bronzeAxe: 1351,
    logs: 1511,
    shafts: 52,
    shortbowU: 50,
    longbowU: 48,
    shortbow: 841,
    arrows: 882,
    woodenShield: 1171,
    bronzeDagger: 1205,
    smallNet: 303,
    airRune: 556,
    mindRune: 558,
    waterRune: 555,
    earthRune: 557,
    bodyRune: 559,
    ticket: 2996,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    chocCake: 1897,
    chocCake23: 1899,
    chocSlice: 1901,
    bread: 2309,
    shrimps: 315,
    banana: 1963,
    cheese: 1985,
    chocBar: 1973,
    shark: 385,
} as const;

export const SOLO_STARTER_RUNES: readonly number[] = [
    SOLO_ITEMS.airRune,
    SOLO_ITEMS.mindRune,
    SOLO_ITEMS.waterRune,
    SOLO_ITEMS.earthRune,
    SOLO_ITEMS.bodyRune,
];

/** Per-bite HP healed and remaining total HP per inventory slot for every food this route carries. */
export const SOLO_FOOD_STATS: Readonly<Record<number, { readonly bite: number; readonly total: number }>> = {
    [SOLO_ITEMS.cake]: { bite: 4, total: 12 },
    [SOLO_ITEMS.cake23]: { bite: 4, total: 8 },
    [SOLO_ITEMS.cakeSlice]: { bite: 4, total: 4 },
    [SOLO_ITEMS.chocCake]: { bite: 5, total: 15 },
    [SOLO_ITEMS.chocCake23]: { bite: 5, total: 10 },
    [SOLO_ITEMS.chocSlice]: { bite: 5, total: 5 },
    [SOLO_ITEMS.bread]: { bite: 5, total: 5 },
    [SOLO_ITEMS.cheese]: { bite: 4, total: 4 },
    [SOLO_ITEMS.chocBar]: { bite: 3, total: 3 },
    [SOLO_ITEMS.shrimps]: { bite: 3, total: 3 },
    [SOLO_ITEMS.banana]: { bite: 2, total: 2 },
    [SOLO_ITEMS.shark]: { bite: 20, total: 20 },
};

/** Eat partial cake pieces first so inventory slots clear cleanly and 4-HP bites heal 6 -> 10 HP with zero waste. */
export const SOLO_EAT_ORDER: readonly number[] = [
    SOLO_ITEMS.cakeSlice,
    SOLO_ITEMS.cake23,
    SOLO_ITEMS.cake,
    SOLO_ITEMS.chocSlice,
    SOLO_ITEMS.chocCake23,
    SOLO_ITEMS.chocCake,
    SOLO_ITEMS.bread,
    SOLO_ITEMS.cheese,
    SOLO_ITEMS.chocBar,
    SOLO_ITEMS.shrimps,
    SOLO_ITEMS.banana,
    SOLO_ITEMS.shark,
];

/**
 * Target carried HP before entering the Wilderness Agility Course at 10 HP with 0 Prayer.
 * Expected net HP loss over 67.24 laps (52 -> 99): ~28 HP obstacle fails (wilderness_course.rs2:106,135,161)
 * + ~70 HP Skeleton hits (all.npc:2301, max hit 3) - ~47 HP natural regen = ~51 HP net (~3x safety buffer).
 */
export const SOLO_WILDY_FOOD_TARGET_HP = 150;
/** Minimum carried HP accepted on a relog already inside or beside the Wilderness Course without going back to Ardougne. */
export const SOLO_WILDY_RESUME_MIN_HP = 24;

/** Items that reliably cut bigweb_slashable (loc 733): Bronze sword (equipped oploc1 via slash_checker.rs2) or Knife (oplocu web.rs2:12). */
export const SOLO_WEB_SLASH_IDS: readonly number[] = [SOLO_ITEMS.bronzeSword, SOLO_ITEMS.knife];

export interface ItemRow {
    readonly id: number;
    readonly count: number;
}

export interface SlottedItemRow extends ItemRow {
    readonly slot: number;
}

export type SoloRegion =
    | 'tutorial'
    | 'brimhaven_arena'
    | 'brimhaven_pit'
    | 'karamja'
    | 'ardougne'
    | 'wilderness_course'
    | 'wilderness_pit'
    | 'wilderness_way'
    | 'mainland';

export type SoloPhase =
    | 'tutorial'
    | 'earn_coins'
    | 'travel_to_brimhaven'
    | 'brimhaven_arena'
    | 'leave_brimhaven'
    | 'redeem_tickets'
    | 'travel_karamja_to_ardougne'
    | 'thieve_to_5'
    | 'steal_cakes'
    | 'get_slash_item'
    | 'pull_ardy_lever'
    | 'wilderness_walk_in'
    | 'wilderness_laps';

export interface SoloAccountState {
    readonly pos: { readonly worldX: number; readonly worldZ: number; readonly level: number };
    readonly agilityLevel: number;
    readonly agilityXp: number;
    readonly thievingLevel: number;
    readonly hp: number;
    readonly maxHp: number;
    readonly coins: number;
    readonly brimhavenPaid: boolean;
    readonly inventory: readonly ItemRow[];
    readonly equipment: readonly ItemRow[];
}

export const SOLO_TILES = {
    knifeSpawn: { x: 3224, z: 3202, level: 0 },
    lumbridgeStore: { x: 3211, z: 3245, level: 0 },
    bettyShop: { x: 3013, z: 3258, level: 0 },
    wydinShop: { x: 3015, z: 3206, level: 0 },
    portSarimDock: { x: 3028, z: 3218, level: 0 },
    karamjaDeck: { x: 2956, z: 3143, level: 1 },
    brimhavenArena: { x: 2808, z: 3191, level: 0 },
    brimhavenDock: { x: 2772, z: 3225, level: 0 },
    ardougneDeck: { x: 2683, z: 3268, level: 1 },
    bakerTuck: { x: 2669, z: 3310, level: 0 },
    ardyLever: { x: 2562, z: 3311, level: 0 },
    ardyLeverLoc: { id: 1814, x: 2561, z: 3311 },
    desertedKeepLand: { x: 3154, z: 3924, level: 0 },
    desertedKeepWeb: { id: 733, x: 3158, z: 3951 },
    wildyCourseGate: { x: 2998, z: 3916, level: 0 },
} as const;

/** Safe path from Deserted Keep north web (3158,3952) to Wilderness Course Gate (2998,3916), clearing Giant Bats & Pirates. */
export const DESERTED_KEEP_TO_WILDY_WAY: readonly { readonly x: number; readonly z: number; readonly tol: number }[] = [
    { x: 3129, z: 3957, tol: 2 },
    { x: 3096, z: 3957, tol: 2 },
    { x: 3088, z: 3944, tol: 2 },
    { x: 3055, z: 3928, tol: 3 },
    { x: 3020, z: 3920, tol: 3 },
    { x: 2998, z: 3916, tol: 1 },
];

/** Exact server XP granted for redeeming `tickets` with Pirate Jackie (10-packs first, then singles). */
export function ticketRedeemXp(tickets: number): number {
    if (tickets <= 0) return 0;
    const tens = Math.floor(tickets / 10);
    const ones = tickets % 10;
    return tens * BRIMHAVEN_TEN_TICKET_XP + ones * BRIMHAVEN_TICKET_XP;
}

/** Number of 10-ticket (com_96) and 1-ticket (com_94) clicks to redeem `tickets`. */
export function brimhavenRedeemClicks(tickets: number): { tens: number; ones: number } {
    const n = Math.max(0, Math.floor(tickets));
    return { tens: Math.floor(n / 10), ones: n % 10 };
}

/** True once current XP plus held Brimhaven tickets reach `targetLevel` (default 52 = 37,616 XP). */
export function brimhavenTargetMet(currentXp: number, tickets: number, targetLevel = WILDY_ENTRY_LEVEL): boolean {
    return currentXp + ticketRedeemXp(tickets) >= xpForLevel(targetLevel);
}

export type BrimhavenIdleActivity = 'wait_pillar' | 'spikes' | 'low_wall';

/**
 * Picks what to do inside Brimhaven Agility Arena after tagging the current pillar while waiting for the next 98t rotation.
 * - If 1 more ticket alone reaches 52 and the rotation is <= 25 ticks away, stay poised near center to guarantee the tag.
 * - At Agility >= 20 with safe HP (>= 5 and either >= 7 HP or food available), farm Floor Spikes (600 XP / ~4.5t, 2 dmg fail).
 * - Otherwise farm zero-damage Low Walls (200 XP / ~5t, 0 dmg fail) so a 10 HP account never dies.
 */
export function chooseBrimhavenIdleActivity(opts: {
    agilityLevel: number;
    hp: number;
    foodHp: number;
    currentXp: number;
    tickets: number;
    ticksToNextPillar?: number;
}): BrimhavenIdleActivity {
    if (
        opts.ticksToNextPillar !== undefined
        && opts.ticksToNextPillar <= 25
        && !brimhavenTargetMet(opts.currentXp, opts.tickets)
        && brimhavenTargetMet(opts.currentXp, opts.tickets + 1)
    ) {
        return 'wait_pillar';
    }
    if (opts.agilityLevel >= 20 && opts.hp >= 5 && (opts.hp >= 7 || opts.foodHp >= 4)) {
        return 'spikes';
    }
    return 'low_wall';
}

/** Total remaining HP across all recognized food items in `inventory`. */
export function foodHpInPack(inventory: readonly ItemRow[]): number {
    let total = 0;
    for (const item of inventory) {
        const stat = SOLO_FOOD_STATS[item.id];
        if (stat) total += stat.total * item.count;
    }
    return total;
}

/**
 * HP threshold at which a solo runner eats.
 * At 10 max HP (<= 15): eat at <= 6 HP when carrying a 4-HP cake bite (heals cleanly to 10/10 with zero overheal waste
 * and survives max 3+3 skeleton/fall combos); otherwise eat at <= 5 HP.
 */
export function soloEatThreshold(maxHp: number, hasCakeBite: boolean): number {
    if (maxHp <= 15) return hasCakeBite ? 6 : 5;
    return Math.max(6, Math.floor(maxHp * 0.55));
}

/** Chooses the next food slot to eat given current/max HP, or undefined if above threshold or out of food. */
export function chooseSoloFoodToEat(
    inventory: readonly SlottedItemRow[],
    curHp: number,
    maxHp: number,
): SlottedItemRow | undefined {
    const hasCakeBite = inventory.some(
        i => i.count > 0 && (i.id === SOLO_ITEMS.cakeSlice || i.id === SOLO_ITEMS.cake23 || i.id === SOLO_ITEMS.cake),
    );
    if (curHp > soloEatThreshold(maxHp, hasCakeBite)) return undefined;
    for (const id of SOLO_EAT_ORDER) {
        const found = inventory.find(i => i.id === id && i.count > 0);
        if (found) return found;
    }
    return undefined;
}

/** Base item value (items.json) of starter runes sold to Betty in Port Sarim (shop_buy_multiplier=60%, shopkeeper.param:9). */
export const STARTER_RUNE_COST: Readonly<Record<number, number>> = {
    [SOLO_ITEMS.airRune]: 4,
    [SOLO_ITEMS.mindRune]: 3,
    [SOLO_ITEMS.waterRune]: 4,
    [SOLO_ITEMS.earthRune]: 4,
    [SOLO_ITEMS.bodyRune]: 3,
};

/** Coins Betty pays for starter runes currently held (port_sarim.npc:221-222: shop_buy_multiplier=600, shop_delta=10). */
export function estimateBettyRuneValue(inventory: readonly ItemRow[]): number {
    let sum = 0;
    for (const item of inventory) {
        const cost = STARTER_RUNE_COST[item.id];
        if (cost === undefined || item.count <= 0) continue;
        for (let i = 0; i < item.count; i++) {
            const mult = Math.max(100, 600 - 10 * i);
            sum += Math.floor((cost * mult) / 1000);
        }
    }
    return sum;
}

/** General store buy price decay (shop.rs2: 40% - 3% per unit on shelf, floor 10%). */
export function generalStorePays(baseValue: number, count: number, shelfStock = 0): number {
    let sum = 0;
    for (let i = 0; i < count; i++) {
        sum += Math.floor((baseValue * Math.max(100, 400 - 30 * (shelfStock + i))) / 1000);
    }
    return sum;
}

/** Longbows(u) (base value 60 gp) needed to raise `missingCoins` at Lumbridge General Store with `shelfStock` already on shelf. */
export function longbowsNeededForCoins(missingCoins: number, shelfStock = 0): number {
    if (missingCoins <= 0) return 0;
    for (let n = 1; n <= 28; n++) {
        if (generalStorePays(60, n, shelfStock) >= missingCoins) return n;
    }
    return 28;
}

/** Total coins still required for remaining boats, Brimhaven entry (if unpaid & < 52), and optional Wydin food reserve. */
export function soloShopCoinsNeeded(state: {
    region: SoloRegion;
    agilityLevel: number;
    agilityXp: number;
    tickets: number;
    brimhavenPaid: boolean;
    includeWydinFood?: boolean;
}): number {
    const pastBrimhaven = state.agilityLevel >= WILDY_ENTRY_LEVEL || brimhavenTargetMet(state.agilityXp, state.tickets);
    if (pastBrimhaven) {
        return state.region === 'karamja' || state.region === 'brimhaven_arena' || state.region === 'brimhaven_pit'
            ? SOLO_COINS.boatFare
            : 0;
    }
    const needBrimFee = state.brimhavenPaid ? 0 : SOLO_COINS.brimhavenFee;
    const needSarimBoat = state.region === 'mainland' || state.region === 'tutorial' ? SOLO_COINS.boatFare : 0;
    const needArdyBoat = SOLO_COINS.boatFare;
    const needFood = (state.includeWydinFood ?? true) && (state.region === 'mainland' || state.region === 'tutorial')
        ? SOLO_COINS.wydinFoodReserve
        : 0;
    return needSarimBoat + needBrimFee + needArdyBoat + needFood;
}

/** True when the account carries or wields an item that cuts Deserted Keep's bigweb_slashable (loc 733). */
export function hasWebSlashItem(inventory: readonly ItemRow[], equipment: readonly ItemRow[]): boolean {
    if (equipment.some(e => e.id === SOLO_ITEMS.bronzeSword && e.count > 0)) return true;
    return inventory.some(i => i.count > 0 && SOLO_WEB_SLASH_IDS.includes(i.id));
}

/** Maps any world coordinate to the solo Agility route region. */
export function soloRegionOf(p: { readonly worldX: number; readonly worldZ: number; readonly level: number }): SoloRegion {
    if (p.worldX >= 3050 && p.worldX <= 3160 && p.worldZ >= 3050 && p.worldZ <= 3140) return 'tutorial';
    if (p.worldX >= 2752 && p.worldX <= 2815 && p.worldZ >= 9536 && p.worldZ <= 9599) {
        return p.level === 3 ? 'brimhaven_arena' : 'brimhaven_pit';
    }
    if (p.level === 0 && p.worldX >= 2985 && p.worldX <= 3020 && p.worldZ >= 10335 && p.worldZ <= 10375) {
        return 'wilderness_pit';
    }
    if (p.level === 0 && p.worldX >= 2988 && p.worldX <= 3015 && p.worldZ >= 3930 && p.worldZ <= 3970) {
        return 'wilderness_course';
    }
    if (p.level === 0 && p.worldZ >= 3900 && p.worldZ <= 3990 && p.worldX >= 2980 && p.worldX <= 3175) {
        return 'wilderness_way';
    }
    if (p.worldX >= 2700 && p.worldX <= 2965 && p.worldZ >= 2880 && p.worldZ <= 3260) return 'karamja';
    if (p.worldX <= 2745 && p.worldZ >= 3100 && p.worldZ <= 3600) return 'ardougne';
    return 'mainland';
}

/**
 * Pure relog-safe phase selector: reads ONLY the real live state of the account and returns the exact next step.
 * Works identically on a fresh login or after a relog/disconnect at any point of the route.
 */
export function chooseSoloPhase(state: SoloAccountState): SoloPhase {
    const region = soloRegionOf(state.pos);
    if (region === 'tutorial') return 'tutorial';

    const tickets = state.inventory.reduce((n, i) => n + (i.id === SOLO_ITEMS.ticket ? i.count : 0), 0);
    const foodHp = foodHpInPack(state.inventory);
    const targetMet = brimhavenTargetMet(state.agilityXp, tickets);
    const readyWildyLevel = state.agilityLevel >= WILDY_ENTRY_LEVEL;

    // Already inside the Wilderness Agility Course or its pit with Agility >= 52: resume laps immediately.
    if (readyWildyLevel && (region === 'wilderness_course' || region === 'wilderness_pit')) {
        return 'wilderness_laps';
    }
    // On the way between Deserted Keep and Wilderness Course Gate (or right at the gate) with Agility >= 52.
    if (readyWildyLevel && region === 'wilderness_way') {
        const nearGate = Math.abs(state.pos.worldX - SOLO_TILES.wildyCourseGate.x) <= 6
            && Math.abs(state.pos.worldZ - SOLO_TILES.wildyCourseGate.z) <= 6;
        if (nearGate && foodHp >= SOLO_WILDY_RESUME_MIN_HP) return 'wilderness_laps';
        return 'wilderness_walk_in';
    }

    // Still inside Brimhaven Agility Arena or its pit.
    if (region === 'brimhaven_arena' || region === 'brimhaven_pit') {
        return readyWildyLevel || targetMet ? 'leave_brimhaven' : 'brimhaven_arena';
    }

    // Outside the arena on Karamja with tickets that need redeeming.
    if (!readyWildyLevel && region === 'karamja' && tickets > 0 && targetMet) {
        return 'redeem_tickets';
    }

    // Pre-52 Agility progression via Brimhaven Agility Arena.
    if (!readyWildyLevel) {
        if (region === 'karamja') {
            return state.brimhavenPaid || state.coins >= SOLO_COINS.brimhavenFee ? 'brimhaven_arena' : 'earn_coins';
        }
        const needBare = soloShopCoinsNeeded({
            region,
            agilityLevel: state.agilityLevel,
            agilityXp: state.agilityXp,
            tickets,
            brimhavenPaid: state.brimhavenPaid,
            includeWydinFood: false,
        });
        const effectiveCoins = state.coins + (region === 'mainland' ? estimateBettyRuneValue(state.inventory) : 0);
        if (effectiveCoins < needBare) return 'earn_coins';
        return 'travel_to_brimhaven';
    }

    // Agility >= 52: move to East Ardougne, stock cakes, pull Ardougne Lever -> Wilderness Course.
    if (region === 'karamja') return 'travel_karamja_to_ardougne';
    if (region === 'ardougne') {
        if (foodHp < SOLO_WILDY_FOOD_TARGET_HP && state.inventory.length < 28) {
            return state.thievingLevel < 5 ? 'thieve_to_5' : 'steal_cakes';
        }
        if (!hasWebSlashItem(state.inventory, state.equipment)) return 'get_slash_item';
        return 'pull_ardy_lever';
    }
    // Mainland at Agility >= 52 (e.g., relogged or respawned in Lumbridge): walk north to Wilderness or restock if short on food.
    if (foodHp < SOLO_WILDY_RESUME_MIN_HP && state.coins >= 2 * SOLO_COINS.boatFare) {
        return 'travel_to_brimhaven';
    }
    return 'wilderness_walk_in';
}

/**
 * Wilderness obstacle step index (0=pipe, 1=ropeswing, 2=stones, 3=log, 4=rocks) to resume from on any tile inside
 * the Wilderness course or pit. Prevents relogging north of the pipe from attempting to walk back south through it.
 */
export function pickWildernessResumeStep(p: { readonly worldX: number; readonly worldZ: number; readonly level: number }): number {
    if (p.worldZ > 9000) return 3; // Pit ladder exits near stones/log; log (3) is the next step after pit climbout.
    if (p.worldZ <= 3938) return 0; // Pipe south approach
    if (p.worldX <= 2995 && p.worldZ <= 3946) return 4; // Rocks after log balance
    if (p.worldZ >= 3959) return p.worldX >= 3002 ? 2 : 3; // East of stones -> stones (2); west -> log (3)
    if (p.worldZ >= 3955) return 2; // North of ropeswing -> stones (2)
    return 1; // North of pipe -> ropeswing (1)
}

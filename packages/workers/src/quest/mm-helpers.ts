// Pure spatial and patrol helpers for Monkey Madness (scripts/generated/quest-mm.ts):
// Dugopul corridor staging, temple guard 2x2 BFS escape, and jail patrol lockpick timing.
import { journalText } from '../../../core/src/quest-journal';
import { foodTotalHeal } from '../../../core/src/sustain';
import { mealIdsBySlot } from '../../../core/src/meals';
import { relogTicksPerBoard } from '../../../core/src/relog-cost';
import { mostShopPrice } from '../../../knowledge/src/catalog-shops';
import { SAFE_ALTARS, type Altar } from '../logistics/preflight';
import { nearestAltar } from '../logistics/recover';
import { LUMBRIDGE_CHURCH, SEERS_CHURCH, VARROCK_CHURCH } from './helpers';

export interface Point2D {
    x: number;
    z: number;
    tol?: number;
}

type MonkeyDialogue = {
    isOpen: boolean; isWaiting: boolean; text?: string;
    allComponents?: readonly { text?: string }[];
    options: readonly { text: string }[];
};

// mm_zoo_monkey.rs2 monkey_backpack_timer has one page or a dream with a player reply between two monkey pages.
export function backpackMonkeyPage(page: MonkeyDialogue | null, inChat = false): boolean {
    if (!page?.isOpen || page.options.some(o => !/^click here to continue$/i.test(o.text))) return false;
    return !!page.allComponents?.some(c => c.text === 'The monkey in your backpack...' || (inChat && c.text === 'The what?'));
}

// Only the opening greeting in mm_narnode.rs2 leads through all sixteen pages to choice 2461.
// Use current components only. A previous conversation in recentDialogs cannot authorize a burst.
export function narnodeOpeningPage(page: MonkeyDialogue): boolean {
    if (!page.isOpen || page.isWaiting || page.options.some(o => !/click here to continue/i.test(o.text))) return false;
    const text = [page.text, ...(page.allComponents ?? []).map(c => c.text)].filter(Boolean).join(' ');
    return /Adventurer!\s+It is good to see you again\./i.test(text);
}

// mm_demon.rs2 places the squad within five tiles of the sigil landing. Garkor can
// select a wandering Zooknock at the fifteen-tile view boundary.
export function battleGuideApproach(
    landing: Point2D | undefined,
    player: { worldX: number; worldZ: number; level: number } | undefined,
    visible: boolean,
): Point2D | null {
    if (visible || !landing || !player || player.level !== 1) return null;
    if (player.worldX === landing.x && player.worldZ === landing.z) return null;
    return landing;
}

// A loc op sent while a server script holds the player (a forcemove, p_delay) is dropped: "in OpLoc ok=false
// delayed=true" at the hall door 2802,2759 after the elder guard's ~forcemove (route chain 50373523891 seed 8), and the
// bot waited 14 t for its retry. A click on a loc out of reach moves the player on the next tick, so 2 ticks with no
// move, animation or page show a dropped click.
export function opClickDropped(
    sent: { x: number; z: number },
    now: { x: number; z: number } | undefined,
    loc: { x: number; z: number },
    waited: number,
    anim: number,
    open: boolean,
): boolean {
    if (!now || open || anim > 0 || waited < 2) return false;
    if (now.x !== sent.x || now.z !== sent.z) return false;
    return Math.max(Math.abs(now.x - loc.x), Math.abs(now.z - loc.z)) > 1;
}

// A hit closes an open page and ends its script (Player.processQueues closes the modal for a strong queue entry). A hit
// that lands in the p_delay of a crate search closes the page in the tick it opens, so the client never shows it. The
// bot then stands beside the loc with no page: 2 ticks after a hit that landed there show it. `standing` is the tick
// the player stopped on its tile, and `hit` the tick of the last hit, both on the clock of `now`.
export function opPageClosedByHit(
    at: { x: number; z: number } | undefined,
    loc: { x: number; z: number },
    standing: number,
    hit: number | undefined,
    now: number,
    anim: number,
    open: boolean,
): boolean {
    if (!at || open || anim > 0 || hit === undefined || hit < standing || now - hit < 2 || now - standing < 4) return false;
    return Math.max(Math.abs(at.x - loc.x), Math.abs(at.z - loc.z)) <= 1;
}

// The cage gate (2601,3275) is the one gap in the south side of the zoo cage: the locs on 2602,3276 and 2603,3276
// close the rest. The minder's Talk-to fires from range only with line of sight (Player.ts:1334 inApproachDistance,
// GameMap.ts:569 hasLineOfSight). From the call tile 2601,3276 it fired with the minder at 2601,3274, 2602,3274 and
// 2603,3274 (route chain 50373523891 seeds 7-9). It never fired at 2603,3275, 2604,3275 or 2606,3276 (seed 8 stood 10 t;
// chain 50374340598 seed 8 stood 25 t and failed). A Talk-to sent while no minder is in sight is a stand.
export const MINDER_CALL_TILE: Point2D = { x: 2601, z: 3276 };
export function minderInSight(player: { x: number; z: number }, minder: { x: number; z: number }): boolean {
    const distance = Math.max(Math.abs(player.x - minder.x), Math.abs(player.z - minder.z));
    if (!(distance > 0 && distance <= 5)) return false;
    if (player.x !== MINDER_CALL_TILE.x || player.z !== MINDER_CALL_TILE.z) return true;
    return minder.z >= 3271 && minder.z <= 3274 && Math.abs(minder.x - MINDER_CALL_TILE.x) <= 2;
}

// mm_monkey_minder.rs2:7. The landing outside can be close to the fence.
export function inMonkeyCage({ x, z }: Point2D): boolean {
    return (x >= 2598 && x <= 2600 && z >= 3274 && z <= 3278)
        || (x >= 2600 && x <= 2604 && z >= 3276 && z <= 3282)
        || (x >= 2605 && x <= 2606 && z >= 3276 && z <= 3281);
}

// The minders roam all sides. Search in walk distance from the monkey, never through the fence.
// The caller checks the ray on the loaded map and rechecks it after walking.
export function minderApproach<N extends Point2D>(
    from: Point2D, minders: readonly N[],
    sight: (tile: Point2D, target: N) => boolean,
    canStep: (tile: Point2D, dx: number, dz: number) => boolean,
): { tile: Point2D; target: N } | undefined {
    if (!inMonkeyCage(from) || !minders.length) return undefined;
    const queue = [from], seen = new Set([from.x * 16384 + from.z]);
    for (const tile of queue) {
        const target = minders.find(n => minderInSight(tile, n) && sight(tile, n));
        if (target) return { tile, target };
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const next = { x: tile.x + dx, z: tile.z + dz };
            const key = next.x * 16384 + next.z;
            if (seen.has(key) || !inMonkeyCage(next) || !canStep(tile, dx, dz)) continue;
            seen.add(key);
            queue.push(next);
        }
    }
    return undefined;
}

// An inventory click closes the Grand Tree shop and drops the rest of the
// purchase batch. Let the tick eater resume as soon as that dialogue closes.
export function waiterTrading(shopOpen: boolean, pos?: {worldX:number;worldZ:number;level:number} | null): boolean {
    return shopOpen && pos?.level === 1 && pos.worldX >= 2440 && pos.worldX <= 2460 &&
        pos.worldZ >= 3490 && pos.worldZ <= 3512;
}

// Allow fifteen meals on the first crossing and keep the optional rune money
// out of the balance used to decide whether a return visit needs the bank.
export const MM_MEAL_COINS = 2800;
/** The bank meals of the crossings with their Hitpoints, the best for a slot first: the pack is short of slots. */
export const mmBankFoods = (): readonly { id: number; hp: number }[] => mealIdsBySlot().map(id => ({ id, hp: foodTotalHeal(id)! }));
const CROSSING_TARGET = 15, VILLAGE_TARGET = 18, RETURN_MINIMUM = 8, MEAL_PRICE = 212;
// A second trip with eight meals can top up to fifteen without another visit to the knights.
const RESTOCK_COINS = (CROSSING_TARGET - RETURN_MINIMUM) * MEAL_PRICE;
export const GRAND_TREE_BANK = { x: 2448, z: 3482, level: 1 } as const;

/** Price the same food the bank step takes, in healing order. The crossing needs room for quest items.
 * At the post-Shilo levels the 15 meals must cover the 10 HP per slot used by atollRestock. */
export function mmBankMeals(maxHp: number, have: (id: number) => number) {
    if (maxHp < 75) return;
    let left = CROSSING_TARGET, healing = 0;
    let mixed = false;
    for (const { id, hp } of mmBankFoods()) {
        const count = Math.min(left, have(id));
        // The waiter stocks three of each 15 HP meal. Twelve salmon and three of these heal 153.
        if (left >= 3 && left - count <= 3) mixed = healing + (left - 3) * hp + 3 * 15 >= CROSSING_TARGET * 10;
        healing += hp * count;
        left -= count;
    }
    if (left === 0 && healing >= CROSSING_TARGET * 10) return { take: CROSSING_TARGET, coins: RESTOCK_COINS };
    if (mixed) return { take: CROSSING_TARGET - 3, coins: RESTOCK_COINS + 3 * MEAL_PRICE };
}

// The demon can hit 32 in melee before the first move to range three.
export function sigilEntryHp(maxHp: number, melee: boolean): number {
    return melee ? Math.max(33, maxHp - 8) : maxHp - 8;
}

// The north bend keeps the approach out of Padulah's market lane. The old
// westward target sent the player south of the jail into overlapping attacks.
export const GARDEN_BEND = { x: 2760, z: 2801, tol: 0 } as const;

// Keep two market hits plus poison covered. Allow another hit where HP
// permits. At 37 HP, a fixed 44 spends a whole meal on each poison tick.
export function atollEatAt(pos: { worldX: number; worldZ: number } | null | undefined, transformed: boolean, maxHp = 99): number {
    if (!pos || transformed || pos.worldX < 2688 || pos.worldX > 2816) return 0;
    // The tunnel to Zooknock: a zombie, spider or skeleton hits up to 7, and the flee guard runs at 30% of the Hitpoints.
    if (pos.worldZ >= 9088 && pos.worldZ <= 9151) return Math.min(32, maxHp - 7);
    if (pos.worldZ < 2688 || pos.worldZ > 2816) return 0;
    const twoHits = 2 * 14 + 2;
    // On the jungle path the scorpion hits 15 and the flee floor rises to 30.
    return Math.max(twoHits, Math.min(3 * 15 + 2, maxHp - 7));
}

/** The hardest hit of a guard in the temple. */
export const TEMPLE_GUARD_HIT = 14;
/**
 * The Hitpoints at which a meal goes before a step out of the temple. A gnome meal ends the step of its tick and holds the
 * player for 3 more ticks, so a bite each 4 ticks stands still between the guards. Only the next hit can make it worth that:
 * one guard's late hit behind Protect from Melee, or one of each guard in reach without it.
 */
export const templeStepMealAt = (protectedNow: boolean, guardsInReach: number): number =>
    TEMPLE_GUARD_HIT * (protectedNow ? 1 : Math.max(1, Math.min(3, guardsInReach)));

// walkStop checks its predicate both inside walkPath and before a retry.
// Latch a stalled exit across retries and count published ticks, not calls.
export function templeEdgeStall() {
    let x: number | undefined, z: number | undefined, since = 0, stuck = false;
    return (p: { worldX: number; worldZ: number } | undefined, tick: number): boolean => {
        if (stuck) return true;
        if (!p || p.worldX !== x || p.worldZ !== z) {
            x = p?.worldX;
            z = p?.worldZ;
            since = tick;
            return false;
        }
        stuck = tick - since >= 2;
        return stuck;
    };
}

// Padulah (14), three posted archers (12 each) and a poison tick (2).
// Low-level entrants need full health and observed missile protection.
export function gardenEntryHp(maxHp: number): number {
    return Math.max(14 + 12 + 2 + 1, Math.min(maxHp, 14 + 3 * 12 + 2 + 1));
}

/** The Hitpoints for the garden way. With no meal left the account gets no more, and each tick of waiting beside the guards costs
 *  some, so it goes with enough for the guard, one archer and the poison. */
export function gardenCrossingHp(reserve: number, meals: number): number {
    return meals > 0 ? reserve : Math.min(reserve, gardenEntryHp(0));
}

/** The nearest pest within `r` tiles that has a way to the player. One behind a rock cannot hit, and an attack on it is refused. */
export function nearestPest<T extends { name: string; x: number; z: number; reachable?: boolean }>(
    npcs: readonly T[], re: RegExp, at: { worldX: number; worldZ: number }, r: number,
): T | undefined {
    const far = (n: T) => Math.max(Math.abs(n.x - at.worldX), Math.abs(n.z - at.worldZ));
    return npcs.filter(n => re.test(n.name) && !/monkey guard/i.test(n.name) && n.reachable !== false && far(n) <= r).sort((a, b) => far(a) - far(b))[0];
}

export function gardenCrossingReady(hp: number, minimum: number, points: number, protectedNow: boolean): boolean {
    return hp >= minimum && points > 0 && protectedNow;
}

/**
 * The protection of the way from the temple yard to the garden: Melee while a Monkey Guard that targets the bot is
 * within 3 tiles, also on the walk itself, else Missiles for the archers. With Missiles on beside the guard, each hit
 * (max 28) forces a meal, and each meal stops the walk: the bot stood at 2787,2788 until its meals ran out
 * (bench: extra:ironman-tree-mm-held, extra:ironman-tree-mm-held-walk).
 */
export function gardenWalkPrayer(guardOnMe: boolean): 13 | 14 {
    return guardOnMe ? 14 : 13;
}

// A two-tile guard can be in melee range before it turns to face us.
export function gardenGuardThreat(
    n: { name?: string; distance: number; targetIndex?: number; tileX?: number; tileZ?: number; size?: number },
    selfSlot?: number, player?: { worldX: number; worldZ: number } | null,
): boolean {
    if (!/^monkey guard$/i.test(n.name ?? '') || n.distance > 4) return false;
    const target = n.targetIndex ?? -1;
    if (target === -1) return n.distance <= 2;
    if (n.distance === 4) {
        // At the yard exit the first two steps run south. A pursuing guard can close one more tile
        // before the next prayer change. Once the runner turns west, keep the normal archer cover.
        if (!player || Math.abs(player.worldX - 2786) > 1 || Math.abs(player.worldZ - 2788) > 1
            || n.tileX === undefined || n.tileZ === undefined || n.size !== 2
            || player.worldZ - (n.tileZ + 1) !== 4 || n.tileX > player.worldX + 2 || n.tileX + 1 < player.worldX - 2) return false;
    }
    return selfSlot !== undefined && selfSlot >= 0 ? target === 32768 + selfSlot : target >= 32768;
}

// The 74 triggers in m42_142 and m43_142 sample landing tiles. Reversing
// the same clicks changes which tiles get sampled. Each leg ends on an
// exact tile to align the next run, even on the return trip without runes.
const dungeonPaths = {
    inward: '2766,9102 2780,9108 2771,9118 2785,9118 2799,9105 2809,9114 2799,9128 2785,9126 2771,9131 2757,9132 2743,9135 2729,9137 2728,9128 2726,9116 2712,9111 2726,9106 2734,9093 2720,9097 2706,9092 2693,9102 2692,9116 2696,9130 2706,9144 2720,9147 2734,9145 2747,9143 2761,9143 2775,9143 2789,9140 2803,9145',
    outward: '2789,9140 2775,9143 2761,9143 2747,9143 2734,9145 2720,9147 2706,9144 2692,9136 2694,9122 2693,9108 2700,9094 2714,9093 2727,9097 2734,9105 2720,9107 2722,9117 2732,9128 2725,9137 2739,9136 2753,9132 2767,9131 2781,9127 2795,9129 2809,9116 2799,9103 2796,9117 2782,9117 2769,9110 2777,9099 2763,9104',
};

export function dungeonStops(direction: keyof typeof dungeonPaths) {
    return dungeonPaths[direction].split(' ').map(point => {
        const [x, z] = point.split(',').map(Number);
        return { x: x!, z: z!, tol: 0 };
    });
}
/**
 * The stops of the dungeon that are left from `at`. The way is one long corridor, so a session that starts in the middle goes
 * on from the stop with the shortest walk. From the first stop on it walked the corridor twice and lost its food.
 * `steps` is the walk between two tiles, or null for none.
 */
export function dungeonStopsFrom(direction: keyof typeof dungeonPaths, at: { x: number; z: number }, steps: (a: { x: number; z: number }, b: { x: number; z: number }) => number | null) {
    const stops = dungeonStops(direction), walks = stops.map(s => steps(at, s) ?? Infinity);
    const near = walks.indexOf(Math.min(...walks));
    if (near <= 0 || walks[near] === Infinity) return stops;
    const leg = stops[near + 1] && steps(stops[near]!, stops[near + 1]!);
    // Past the nearest stop already: do not go back to it.
    return stops.slice(leg && walks[near + 1]! < leg ? near + 1 : near);
}
/**
 * The meals of a return to the atoll. Below `wanted` the way stops at the Grand Tree bank for `target`, below `minimum` it
 * ends there. `village`: the return before the garden and the second tunnel walk. That walk eats up to 12 meals, and a trip
 * for food in front of it takes about 260 ticks, so the bank fills the pack here for about 30.
 */
export function atollRestock(transformed: boolean, hp: number, maxHp: number, meals: number, coins: number, reserved: number, village = false) {
    // The demon fight follows the zoo trip. The waiter sells the best meals first,
    // but plan for 10 HP each and check actual healing before wearing the sigil.
    const minimum = transformed ? Math.max(1, Math.ceil((maxHp - hp) / 10)) : RETURN_MINIMUM;
    const target = transformed ? minimum + 1 : village ? VILLAGE_TARGET : CROSSING_TARGET;
    return {
        minimum, wanted: village && !transformed ? CROSSING_TARGET : minimum, target,
        withdraw: meals < minimum ? Math.max(0, (transformed ? MEAL_PRICE * (target - meals) : MM_MEAL_COINS) - (coins - reserved)) : 0,
    };
}

/** The banked meals for `want` slots, the best first. A crossing with no coins left eats these. */
export function atollBankMeals(want: number, have: (id: number) => number): { id: number; amount: number }[] {
    let left = Math.max(0, want);
    return mmBankFoods().flatMap(({ id }) => {
        const amount = Math.min(left, have(id));
        left -= amount;
        return amount > 0 ? [{ id, amount }] : [];
    });
}

const ATOLL_MELEE = /scorpion|spider|snake|zombie|skeleton|^monkey guard$/i;
/**
 * The protection for the NPCs near a human on the atoll: 14 Melee, 13 Missiles, or null. A melee NPC within 2 tiles comes
 * first, then an archer in its hunt range, then a melee NPC within 4. A spider or a snake does not take the prayer off an
 * archer in range, because the archer hits harder. In one tick the player runs 2 tiles and the NPC walks 1, so an NPC at 4
 * tiles can attack one tick after a button works.
 */
export function atollPrayer(at: { worldX: number; worldZ: number }, npcs: readonly { name?: string | null; x: number; z: number }[]): 13 | 14 | null {
    const d = (n: { x: number; z: number }) => Math.max(Math.abs(n.x - at.worldX), Math.abs(n.z - at.worldZ));
    const melee = (n: { name?: string | null }) => ATOLL_MELEE.test(n.name ?? '');
    const archer = npcs.some(n => /archer/i.test(n.name ?? '') && d(n) <= (n.x <= 2731 && n.z <= 2765 ? 15 : 10));
    if (npcs.some(n => melee(n) && d(n) <= 2 && !(archer && /spider|snake/i.test(n.name ?? '')))) return 14;
    if (archer) return 13;
    return npcs.some(n => melee(n) && d(n) <= 4) ? 14 : null;
}

/** The prayer points that the walk to Zooknock keeps for the skeletons: 66 ticks at one point for 5 ticks, and a halt. */
export const MM_SKELETON_POINTS = 20;
/**
 * Protect from Melee for a human in the tunnel: 'on', 'save' (off, also after a hit) or 'free' (the prayer guard chooses).
 * The whole walk is about 300 ticks and costs more points than a full bar. A Monkey Zombie hits up to 7, and the
 * skeletons in the middle hit up to 19, three or four at a time. So while they are `ahead`, the last points are theirs.
 */
export function tunnelPrayer(at: { worldX: number; worldZ: number }, npcs: readonly { name?: string | null; x: number; z: number }[], points: number, ahead: boolean): 'on' | 'save' | 'free' {
    if (npcs.some(n => /skeleton/i.test(n.name ?? '') && Math.max(Math.abs(n.x - at.worldX), Math.abs(n.z - at.worldZ)) <= 7)) return 'on';
    if (ahead && points <= MM_SKELETON_POINTS) return 'save';
    return atollPrayer(at, npcs) === 14 ? 'on' : 'free';
}
/** The walk to Zooknock is behind the skeletons (x 2704-2745, z 9100-9135) at the west end of the tunnel. */
export const pastSkeletons = (at: { worldX: number }): boolean => at.worldX <= 2703;

// Keep 15,000 coins beyond the waiter's meals for Dragon Slayer and the intervening sweeps.
export function tutabTravelBudget(meals: number, coins: number): number {
    return coins >= meals + 15_000 + 2_000 ? 2_000 : 0;
}

/** Daga's shelf on Ape Atoll (mm_scimitar_shop2, after Monkey Madness): four dragon scimitars at 100,000 coins, 2,000 more for each
 *  one short, so the last one costs 106,000. One comes back in 500 world ticks. DRAGON_SCIMITAR_COINS is the price of the second one:
 *  the trip takes all coins of the bank, about 10,000 more than it needs, and they pay the rest at an emptier shelf. The full 106,000 left
 *  4,300 to 7,100 coins unused at Slayer 99 (hosted run 52870521267, 3 seeds), and 4,000 coins are about 200 ticks of knights. */
export const DRAGON_SCIMITAR = 4587, DRAGON_SCIMITAR_COINS = 102_000, SCIMITAR_RESTOCK_TICKS = 500, SCIMITAR_RESTOCK_WAITS = 30;
/** The logged-out wait before look `waits + 1`: one restock four times, then three. Each login costs 6 ticks on each open board. */
export const scimitarWaitTicks = (waits: number): number => (waits < 4 ? 1 : 3) * SCIMITAR_RESTOCK_TICKS;
/** The looks at the shelf while the release gate or a failed logout keeps the account online, 50 ticks apart.
 *  They hold one restock. Each is a declared wait, so the stall check does not end them. */
export const SCIMITAR_ONLINE_LOOKS = 14, SCIMITAR_ONLINE_TICKS = 50;
/** The price at a full shelf, the lowest one. With fewer coins no restock sells the scimitar. */
export const SCIMITAR_LOWEST_PRICE = 100_000;
/** True when a logged-out restock can still sell the scimitar: the shelf is empty, or its price is above the coins. */
export const waitsForScimitar = (line: { id: number; count: number }, got: number, waits: number, most = SCIMITAR_RESTOCK_WAITS, coins = SCIMITAR_LOWEST_PRICE): boolean =>
    line.id === DRAGON_SCIMITAR && got < line.count && waits < most && coins >= SCIMITAR_LOWEST_PRICE;
/** The coins that Tutab may take on the way to Daga. The order counts on his full shelf: live HaggisIronSl paid 37,594 coins for 192 laws from a
 *  shelf of 705, and 8,850 were missing for the scimitar. */
export const coinsBeforeDaga = (coins: number, lines: readonly { id: number; count: number }[]): number =>
    lines.some(l => l.id === DRAGON_SCIMITAR && l.count > 0) ? Math.max(0, coins - DRAGON_SCIMITAR_COINS) : coins;
/** The base cost of each rune that Tutab sells (mm_magic_shop: fire, water, air, earth, law). */
export const TUTAB_RUNES: Readonly<Record<number, number>> = { 554: 4, 555: 4, 556: 4, 557: 4, 563: 40 };
const TUTAB_SHELF = 1_000;
/**
 * The most units that the shelf and the coins allow. A rune costs 1% of its base cost more for each unit below the full shelf, rounded
 * up here, and at most mostShopPrice. The shop view shows the base cost of a rune on each shelf.
 */
export function tutabAffordable(id: number, want: number, shelf: number, price: number, coins: number): number {
    const base = TUTAB_RUNES[id];
    let n = 0;
    for (let left = coins; n < Math.min(want, shelf); n++) {
        left -= base === undefined ? price : Math.min(mostShopPrice(base), base + Math.ceil((TUTAB_SHELF - shelf + n) * base / 100));
        if (left < 0 || price <= 0) break;
    }
    return n;
}

/** The coins that `units` runes cost from Tutab's full shelf, by the price rise of tutabAffordable. */
export const tutabCoins = (id: number, units: number): number => {
    let coins = 0;
    for (let n = 0; n < units; n++) coins += TUTAB_RUNES[id]! + Math.ceil(n * TUTAB_RUNES[id]! / 100);
    return coins;
};
/**
 * MM_LAWS: the laws that the bank and the pack hold after the quest, for the teleports of the later rows. The zoo walk
 * passes Tutab, whose shelf holds 1,000 laws, and the shelves of Lundail and of the Magic Guild are often empty. `casts`
 * are the teleports that the quest still makes. The meals come first: coins that do not cover the order buy a part of it.
 */
export function tutabLawPlan(o: { want: number; owned: number; casts: number; coins: number; meals: number }): { laws: number; coins: number } {
    const short = o.want > 0 ? Math.max(0, o.want - Math.max(0, o.owned - o.casts)) : 0;
    const laws = tutabAffordable(563, short, TUTAB_SHELF, TUTAB_RUNES[563]!, o.coins - o.meals);
    return { laws, coins: tutabCoins(563, laws) };
}
/**
 * The order of a resumed quest, whose process did not see the bank pass of chapter 1. The zoo walk passes Tutab until Garkor
 * gives the sigil (120). `owned` and `coins` count the pack, and the bank too when it is open. Coins still there mean that
 * the laws are not bought. The `meals` that the crossing lacks are paid first.
 */
export function tutabResumePlan(o: { from: number; want: number; owned: number; casts: number; coins: number; meals: number }): { laws: number; coins: number } {
    if (o.from < 70 || o.from >= 120) return { laws: 0, coins: 0 };
    return tutabLawPlan({ ...o, meals: Math.min(MM_MEAL_COINS, Math.max(0, CROSSING_TARGET - o.meals) * MEAL_PRICE) });
}
/** The laws of that plan as an order: a pack with no law needs one slot above the reserve. */
export function tutabLawOrder(free: number, held: number, laws: number): { id: number; count: number }[] {
    return laws > 0 && (held > 0 || free > tutabReserve) ? [{ id: 563, count: laws }] : [];
}

const tutabTargets = [[563, 20], [556, 100], [554, 10], [555, 10], [557, 10]] as const;
const tutabReserve = 6;

// The greegree moves from pack to the empty weapon slot before shopping.
// Each surplus banana frees a slot and restores two HP during the zoo walk.
export function tutabBananas(free: number, held: (id: number) => number, bananas: number, missingHp: number): number {
    const deficit = tutabReserve + tutabTargets.filter(([id]) => !held(id)).length - free - 1;
    return Math.max(0, Math.min(deficit, bananas, Math.floor(missingHp / 2)));
}

// Tutab sells laws and all four elements. Allow up to five air runes per teleport.
export function tutabTravelOrder(free: number, held: (id: number) => number): { id: number; count: number }[] {
    // Keep six slots for the sigil, equipment changes and rewards. Law and air
    // unlock Camelot. Fire adds the immediate Varrock exit, then water adds Falador.
    let slots = free - tutabReserve;
    if (slots < Number(!held(563)) + Number(!held(556))) return [];
    const order: { id: number; count: number }[] = [];
    for (const [id, total] of tutabTargets) {
        const have = held(id);
        if (have >= total || (!have && !slots)) continue;
        if (!have) slots--;
        order.push({ id, count: total - have });
    }
    return order;
}

const SLEEPING_GUARD_BYPASS: readonly Point2D[] = [
    { x: 2749, z: 2800, tol: 1 },
    { x: 2751, z: 2787, tol: 1 },
    { x: 2770, z: 2782, tol: 1 },
    { x: 2771, z: 2770, tol: 1 },
    { x: 2779, z: 2764, tol: 1 },
];

/**
 * Waypoints to 2790,2749 in the corridor outside Dugopul's 10-tile hunt range (mm_dugopul.rs2:1-24, spawn 2802,2746),
 * for the sprint to the front of the bridge ladder (2803,2735). His call brings a guard 6 ticks later, at the bot's place
 * and level. When he first sees the bot at most 10 steps from the ladder, the climb starts first: the guard comes on
 * level 2, too far away to reach the bot. The sprint starts 14 steps from the ladder, because he then looks at the bot at
 * 12, 10 and 8 steps. From an odd number of steps he looks at 11, which is one tick too early.
 */
export function bridgeStagingWaypoints(from: { x: number; z: number }): Point2D[] {
    if (from.z <= 2749 && from.x >= 2789) return [];
    const prefix = from.x < 2760 ? [...SLEEPING_GUARD_BYPASS] : [];
    return [...prefix, { x: 2786, z: 2758, tol: 1 }, { x: 2790, z: 2749, tol: 0 }];
}

// The eastern warehouse rope (quest_mm.rs2:1011-1016) lands within 2 tiles of 2764,2769, inside the sleeping guard's
// zone 2762-2767,2767-2772 (mm_sleeping_monkey_guard.rs2:1-14). Its call (~aa_summon_guards, quest_mm.rs2:730-768)
// puts a named guard within 10 tiles of the player and in its line of sight, and that guard knocks the player out on
// contact. The warehouse is closed on the south by a wall with one door (2764,2764) and open on the north
// (2763-2766,2773-2775). A guard cannot open the door, and it leaves 50 ticks after it comes (npc_add duration 50).
export const WAREHOUSE_DOOR_FRONT: Point2D = { x: 2764, z: 2765, tol: 0 };
const WAREHOUSE_DOOR_OUTSIDE = { x: 2764, z: 2763 };
const inWarehouse = (t: { x: number; z: number }): boolean => t.x >= 2760 && t.x <= 2770 && t.z >= 2764 && t.z <= 2775;

/**
 * What the bot does at the warehouse door front after the eastern rope: 'hold' (stay inside, door shut) while a
 * summoned guard waits outside near the door and no guard is inside, else 'door'. Opening the door to a guard
 * outside lets it in (hosted run 50269333298 seed 7: four guards at 2763-2765,2761-2762, the jail at +11 ticks).
 */
export function ropeExitMove(guards: readonly { x: number; z: number }[]): 'hold' | 'door' {
    if (guards.some(inWarehouse)) return 'door';
    // South of the wall only: a guard west, east or north of the warehouse walks in through the open north side.
    const outside = guards.some(g => g.z <= WAREHOUSE_DOOR_OUTSIDE.z && Math.max(Math.abs(g.x - WAREHOUSE_DOOR_OUTSIDE.x), Math.abs(g.z - WAREHOUSE_DOOR_OUTSIDE.z)) <= 8);
    return outside ? 'hold' : 'door';
}

/** The sleeping guard's zone (mm_sleeping_monkey_guard.rs2:5). */
export const inSleeperZone = (x: number, z: number): boolean => x >= 2762 && x <= 2767 && z >= 2767 && z <= 2772;

/** The stops of the jail patrol with a pause of 6 ticks (quest_mm.enum mm_jail_patrol_route, mm_jail.rs2:248-260). */
const LANE_STOPS = [{ x: 2772, z: 2801 }, { x: 2772, z: 2796 }, { x: 2771, z: 2796 }];

/** Ticks from the state that sends the rope op (from the tile beside the rope) to the state that shows the landing. */
export const ROPE_CLIMB_TICKS = 4;

/**
 * Whether this tick is a tick of the jail patrol's timer. The timer gives a guard on a stop in the lane a pause of 6
 * ticks, and only the timer starts the walk after it (mm_jail.rs2:204-260), so each first step off such a stop is a timer
 * tick. Outside the lane a guard also wanders. The sleeping guard, Aberab and Trefaji all have timer=2 from the start of
 * the world (quest_mm.npc), so their timers run in the same ticks. `before` is the guard's SW tile one tick ago.
 */
export function patrolTimerTick(before: { x: number; z: number }, now: { x: number; z: number }): boolean {
    return LANE_STOPS.some(s => s.x === before.x && s.z === before.z) && Math.max(Math.abs(now.x - before.x), Math.abs(now.z - before.z)) === 1;
}

/**
 * Ticks to wait with the rope op, so that the sleeping guard's timer runs in the landing tick, before the landing. Its
 * next run is then 2 ticks later, after one run tick of the bot. With the other parity it runs before the first step.
 */
export function ropeClickWait(now: number, timerTick: number | undefined): 0 | 1 {
    return timerTick !== undefined && Math.abs(now + ROPE_CLIMB_TICKS - timerTick) % 2 === 1 ? 1 : 0;
}

/**
 * The way from a rope landing to the door front. The first run tick (`reach` tiles) must end outside the zone, and so must
 * the third. `hide` is true when no such way exists: then the bot eats a meal with a p_delay in the second tick. The guard
 * calls only a player that p_finduid can take (PlayerOps.ts), and a delayed player still walks its path (OpHeldHandler.ts).
 */
export function ropeExitPlan(
    land: { x: number; z: number },
    path: (from: { x: number; z: number }, to: { x: number; z: number }) => readonly { x: number; z: number }[] | null,
    reach = 2,
): { stops: Point2D[]; hide: boolean } {
    const door = WAREHOUSE_DOOR_FRONT;
    let best: { stops: Point2D[]; ticks: number } | null = null;
    for (let x = land.x - reach; x <= land.x + reach; x++) for (let z = land.z - reach; z <= land.z + reach; z++) {
        if (inSleeperZone(x, z) || !inWarehouse({ x, z })) continue;
        const out = path(land, { x, z });
        if (!out || out.length > reach) continue;
        const rest = path({ x, z }, door);
        if (!rest) continue;
        const third = rest[Math.min(2 * reach, rest.length) - 1];
        if (third && inSleeperZone(third.x, third.z)) continue;
        const ticks = 1 + Math.ceil(rest.length / reach);
        if (!best || ticks < best.ticks) best = { stops: [{ x, z, tol: 0 }, ...(rest.length ? [door] : [])], ticks };
    }
    return best ? { stops: best.stops, hide: false } : { stops: [door], hide: true };
}

// Three Varrock or Lumbridge Teleports: out of the dungeon after each Zooknock visit, and the return after the demon.
const VARROCK_CAST = [[563, 1], [554, 1], [556, 3]] as const;
const LUMBRIDGE_CAST = [[563, 1], [557, 1], [556, 3]] as const;
export const MM_VARROCK_CASTS = 3;
export const MM_GLIDER_TOLL = 10;

export const mmVarrockCasts = (have: (id: number) => number): number =>
    Math.min(...VARROCK_CAST.map(([id, n]) => Math.floor(have(id) / n)));

export const mmLumbridgeCasts = (have: (id: number) => number): number =>
    Math.min(...LUMBRIDGE_CAST.map(([id, n]) => Math.floor(have(id) / n)));

/** The banked runes to pack for the quest's return teleports. They come before a later row's rune hold (sweep-plan.ts
 *  GRAND_TREE_CASTS). `want`: the casts that the rest of the quest has a use for (mmCastsLeft). When `preferLumbridge`
 *  is set, Earth runes are packed in place of Fire runes only if they yield at least as many casts as Varrock Teleport. */
export function mmTeleportRunes(
    held: (id: number) => number,
    banked: (id: number) => number,
    want = MM_VARROCK_CASTS,
    preferLumbridge = false,
): { id: number; amount: number }[] {
    const total = (id: number) => held(id) + banked(id);
    const varrock = Math.min(want, mmVarrockCasts(total));
    const lumbridge = preferLumbridge ? Math.min(want, mmLumbridgeCasts(total)) : 0;
    const useLumbridge = lumbridge > 0 && lumbridge >= varrock;
    const spell = useLumbridge ? LUMBRIDGE_CAST : VARROCK_CAST;
    const casts = useLumbridge ? lumbridge : varrock;
    return spell.map(([id, n]) => ({ id, amount: casts * n - held(id) })).filter(r => r.amount > 0);
}

/** The game ticks for the whole temple box, fights included, before the Varrock Teleport and back (about 290 ticks to the
 *  village again). A spare law ends it soonest. The last law costs the teleport after the demon too. With no cast the box
 *  has no other way out. */
export const templeBoxTicks = (law: 'spare' | 'last' | 'none'): number => law === 'spare' ? 120 : law === 'last' ? 240 : 600;

/** Ticks on one tile with only the trapdoor in reach before the bot climbs down and up the rope for a new landing (about
 *  14 ticks): the guards stand still beside the player that they fight. */
export const TEMPLE_REROLL_STILL = 4;
/** Ticks with no way to the floor, the ladder or the trapdoor before the teleport on a spare law. The guards that shut the
 *  bot in stay there: one held 130 hitpoints for 640 ticks against a mithril scimitar at Strength 85, since it heals 24 at
 *  30 or less (aa_monkey_guard.rs2). */
export const TEMPLE_POCKET_TICKS = 20;

/** Whether a trip back to the Gnome Waiter can bring the pack to the crossing's 8 meals: a pack of bananas and toys with
 *  no room buys none and ends the quest at the crossing, so it goes on with the meals it has, as an account with no runes. */
export const restockTripFits = (meals: number, room: number): boolean => meals < 8 && room >= 8 - meals;

/** Whether the food at the landing is too little for the second tunnel walk. 27 practice walks took 19 to 83 damage from here
 *  to Zooknock. Hitpoints and meals of 9 worth 110 leave a margin after the worst one, and a trip for food takes about 260 ticks. */
export const tunnelFoodShort = (hp: number, meals: number, room: number): boolean => hp + 9 * meals < 110 && restockTripFits(meals, room);

/** Keep one law for the final return from Ape Atoll. */
export function canReturnViaVarrock(q: { cnt(id: number): number; canCast(spell: string): boolean }, freeToll = false): boolean {
    return q.cnt(563) >= 2 && (q.canCast('magic:varrock_teleport') || (q.canCast('magic:lumbridge_teleport') && (freeToll || q.cnt(995) >= MM_GLIDER_TOLL)));
}

export interface GuardFootprint {
    x: number;
    z: number;
    size?: number;
}

export type TempleEscapePlan =
    | { kind: 'floor'; target: { x: number; z: number } }
    | { kind: 'ladder' }
    | { kind: 'trapdoor' }
    | { kind: 'wait' };

const TEMPLE_MIN_X = 2801;
const TEMPLE_MAX_X = 2807;
const TEMPLE_MIN_Z = 2782;
const TEMPLE_MAX_Z = 2788;
/** The room where a trapdoor guard can seal the exit to the temple floor. */
export const inTempleTrapdoorRoom = (x: number, z: number) =>
    x >= TEMPLE_MIN_X && x <= TEMPLE_MAX_X && z >= TEMPLE_MIN_Z && z <= TEMPLE_MAX_Z;
const LADDER_TILE = { x: 2805, z: 2785 };
const LADDER_APPROACH = { x: 2806, z: 2785 };
const TRAPDOOR_TILE = { x: 2807, z: 2785 };
// The east corridor's top, which runs south out of the temple: 2807,2782 -> 2808,2782 -> 2808,2781. A wall shuts the
// tiles east of x 2807 further north off from the room (2807,2784 to 2808,2784 has no path).
const CORRIDOR_TOP = { x: 2808, z: 2781 };
const isCorridor = (x: number, z: number): boolean => x === 2808 && (z === 2781 || z === 2782);

/** mm_religious_trapdoor_guard: the only temple guard with blockwalk=all (quest_mm.npc:1148-1167). */
export const TEMPLE_TRAPDOOR_GUARD = 1460;

/**
 * The guard footprints that stop a player in the temple. The temple guards (npc 1459) keep the default
 * BlockWalk.NPC (NpcType.ts) and a player walks through them, so only the trapdoor guards count. With no type id,
 * every NPC named like a guard counts.
 */
export function templeBlockingGuards<N extends { id?: number; name?: string; x: number; z: number; tileX?: number; tileZ?: number; size?: number }>(
    npcs: readonly N[],
): { x: number; z: number; size: number; npc: N }[] {
    return npcs
        .filter(n => n.id === undefined ? /guard/i.test(n.name ?? '') : n.id === TEMPLE_TRAPDOOR_GUARD)
        .map(n => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z, size: n.size ?? 2, npc: n }));
}

/**
 * Local BFS inside the temple trapdoor room (m43_43.jm2) accounting for 2x2 guard footprints,
 * impassable ladder (2805,2785, forceapproach=east from 2806,2785), and open trapdoor (2807,2785).
 * Ways out, best first: the floor (x 2801-2802), the ladder, the east corridor's top (2808,2781).
 */
export function planTempleEscape(
    pos: { x: number; z: number },
    guards: readonly GuardFootprint[],
): TempleEscapePlan {
    return templeEscapeSearch(pos, guards).plan;
}

/**
 * The tiles from `pos` to planTempleEscape's way out (the floor target, the ladder's tile 2806,2785 or the east
 * corridor's top), first step first; empty on the way out or when there is none. A bot steps it one tile at a time: a
 * long walk from a tile among the guards does not move it, and a greedy step toward the nearest exit swung between
 * 2807,2787 and 2807,2786 for 500 ticks with a way out along z 2788 (plan-stages run 47658414519 seed 9).
 */
export function templeEscapePath(pos: { x: number; z: number }, guards: readonly GuardFootprint[]): { x: number; z: number }[] {
    return templeEscapeSearch(pos, guards).path;
}

type Tile = { x: number; z: number };

function templeEscapeSearch(
    pos: { x: number; z: number },
    guards: readonly GuardFootprint[],
): { plan: TempleEscapePlan; path: Tile[]; ladder?: Tile[]; trapdoor?: Tile[] } {
    if (isCorridor(pos.x, pos.z)) return { plan: { kind: 'floor', target: CORRIDOR_TOP }, path: [] };
    if (!inTempleTrapdoorRoom(pos.x, pos.z)) {
        return { plan: { kind: 'floor', target: { x: 2801, z: Math.max(TEMPLE_MIN_Z, Math.min(TEMPLE_MAX_Z, pos.z)) } }, path: [] };
    }
    const blocked = (x: number, z: number): boolean => {
        if (isCorridor(x, z)) return guards.some(g => x >= g.x && x < g.x + (g.size ?? 2) && z >= g.z && z < g.z + (g.size ?? 2));
        if (!inTempleTrapdoorRoom(x, z)) return true;
        if (x === pos.x && z === pos.z) return false;
        if (x === LADDER_TILE.x && z === LADDER_TILE.z) return true;
        if (x === TRAPDOOR_TILE.x && z === TRAPDOOR_TILE.z) return true;
        for (const g of guards) {
            const sz = g.size ?? 2;
            if (x >= g.x && x < g.x + sz && z >= g.z && z < g.z + sz) return true;
        }
        return false;
    };

    // Corridor tiles (x 2808) key past the room's 7 columns.
    const key = (x: number, z: number): number => (x - TEMPLE_MIN_X) * 16 + (z - TEMPLE_MIN_Z + 4);
    const seen = new Set<number>([key(pos.x, pos.z)]);
    const parent = new Map<number, { x: number; z: number }>();
    const queue: { x: number; z: number }[] = [{ x: pos.x, z: pos.z }];
    const dirs: readonly [number, number][] = [
        [-1, 0], [1, 0], [0, -1], [0, 1],
        [-1, -1], [-1, 1], [1, -1], [1, 1],
    ];

    let floorTarget: { x: number; z: number; xScore: number; dist: number } | null = null;
    let ladderReached = pos.x === LADDER_APPROACH.x && pos.z === LADDER_APPROACH.z;
    let corridorReached = false;
    let trapdoorFrom: Tile | null = null;

    for (let head = 0; head < queue.length; head++) {
        const cur = queue[head]!;
        if (cur.x <= 2802) {
            const dist = Math.abs(cur.x - pos.x) + Math.abs(cur.z - pos.z);
            const xScore = cur.x === 2801 ? 0 : 1;
            if (!floorTarget || xScore < floorTarget.xScore || (xScore === floorTarget.xScore && dist < floorTarget.dist)) {
                floorTarget = { x: cur.x, z: cur.z, xScore, dist };
            }
        }
        if (cur.x === LADDER_APPROACH.x && cur.z === LADDER_APPROACH.z) ladderReached = true;
        if (cur.x === CORRIDOR_TOP.x && cur.z === CORRIDOR_TOP.z) corridorReached = true;
        if (!trapdoorFrom && cur.x <= TEMPLE_MAX_X && Math.max(Math.abs(cur.x - TRAPDOOR_TILE.x), Math.abs(cur.z - TRAPDOOR_TILE.z)) <= 1) trapdoorFrom = cur;

        for (const [dx, dz] of dirs) {
            const nx = cur.x + dx;
            const nz = cur.z + dz;
            if (blocked(nx, nz)) continue;
            if (dx !== 0 && dz !== 0 && (blocked(cur.x + dx, cur.z) || blocked(cur.x, cur.z + dz))) continue;
            const k = key(nx, nz);
            if (seen.has(k)) continue;
            seen.add(k);
            parent.set(k, cur);
            queue.push({ x: nx, z: nz });
        }
    }

    const pathTo = (t: { x: number; z: number }): { x: number; z: number }[] => {
        const path: { x: number; z: number }[] = [];
        for (let c = t; c.x !== pos.x || c.z !== pos.z; c = parent.get(key(c.x, c.z))!) path.unshift({ x: c.x, z: c.z });
        return path;
    };
    const ways = { ...(ladderReached ? { ladder: pathTo(LADDER_APPROACH) } : {}), ...(trapdoorFrom ? { trapdoor: pathTo(trapdoorFrom) } : {}) };
    if (floorTarget) {
        const target = { x: floorTarget.x, z: floorTarget.z };
        return { plan: { kind: 'floor', target }, path: pathTo(target), ...ways };
    }
    if (ladderReached) return { plan: { kind: 'ladder' }, path: pathTo(LADDER_APPROACH), ...ways };
    if (corridorReached) return { plan: { kind: 'floor', target: CORRIDOR_TOP }, path: pathTo(CORRIDOR_TOP), ...ways };
    if (Math.max(Math.abs(pos.x - TRAPDOOR_TILE.x), Math.abs(pos.z - TRAPDOOR_TILE.z)) <= 1) {
        return { plan: { kind: 'trapdoor' }, path: [], ...ways };
    }
    return { plan: { kind: 'wait' }, path: [], ...ways };
}

export type TempleMove =
    | { kind: 'floor'; path: Tile[]; target: Tile }
    | { kind: 'ladder' | 'trapdoor' | 'wait'; path: Tile[] };

/** Steps that a run covers in one tick: a way that short is taken before the guards move. */
const RUN_STEPS = 2;

/**
 * The next move out of the temple box. The floor starts 3 steps or more from each rope landing, and the guards close in
 * on the first tick: 6 of 7 live runs that ran for it were boxed (10 to 640 ticks). The ladder beside the trapdoor is at
 * most 2 steps from a landing, and its climb holds no guard off. So the ladder comes first unless the floor is one run
 * tick away; then the longer floor way, then the trapdoor (a new landing), else wait.
 */
export function templeMove(pos: Tile, guards: readonly GuardFootprint[]): TempleMove {
    const { plan, path, ladder, trapdoor } = templeEscapeSearch(pos, guards);
    // The box ends at x 2802: the path's last tile (2801) keeps the run clear of the guards there.
    const steps = path.findIndex(t => t.x <= 2802) + 1 || path.length;
    if (plan.kind === 'floor' && (steps <= RUN_STEPS || !ladder || ladder.length > steps)) return { kind: 'floor', path, target: plan.target };
    if (ladder) return { kind: 'ladder', path: ladder };
    return trapdoor ? { kind: 'trapdoor', path: trapdoor } : { kind: 'wait', path: [] };
}

/**
 * The guard to kill when the temple trapdoor room has no way out: the one whose removal gives planTempleEscape a
 * walk (to the floor or the east corridor, best) or the ladder. A guard that fights a player with no greegree stays beside it (huntmode
 * aa_aggressive_melee, quest_mm.hunt), so steps alone never pass. Null when there is a way out, or no single guard
 * blocks it.
 */
export function templeGuardToClear<G extends GuardFootprint>(pos: { x: number; z: number }, guards: readonly G[]): G | null {
    const now = planTempleEscape(pos, guards).kind;
    if (now === 'floor' || now === 'ladder') return null;
    let ladder: G | null = null;
    for (const g of guards) {
        const kind = planTempleEscape(pos, guards.filter(o => o !== g)).kind;
        if (kind === 'floor') return g;
        if (kind === 'ladder' && !ladder) ladder = g;
    }
    return ladder;
}

// mm_demon.rs2 queues the Ready yourself page only after the camera delay.
// Continue owns that tick. A spawned demon also proves the page has cleared.
export function battleWieldReady(tick: number, readyAt: number | undefined, demonVisible: boolean): boolean {
    return demonVisible || (readyAt !== undefined && tick > readyAt);
}

/** After the ravine teleport, mm_archer.rs2 p_delay(4) rejects the arrival input and four more.
 * A guard teleport (aa_monkey_guard.rs2) has no such delay. */
export function jailStagingWalkReady(ravineArrival: number | undefined, tick: number): boolean {
    return ravineArrival === undefined || tick - ravineArrival >= 5;
}

/** A jail patrol guard's SW tile (2x2, quest_mm.npc) and the last different SW tile it stood on. */
export interface PatrolGuardState {
    x: number;
    z: number;
    prevX?: number;
    prevZ?: number;
    /** Ticks it has stood on its tile (0 on the tick it arrived); undefined when its arrival was not seen. */
    stood?: number;
}

export type JailPickBranch = 'outbound' | 'fallback' | 'wait';

/** The jail loop count from which the bot picks whenever no guard is within 4 tiles of the door. */
export const JAIL_FALLBACK_ITER = 250;

const cheb = (a: { x: number; z: number }, x: number, z: number): number => Math.max(Math.abs(a.x - x), Math.abs(a.z - z));
// The guards' rest room (m43_43.jm2 spawns Aberab 2764,2803 and Trefaji 2768,2803, wanderrange 2).
const inRestRoom = (g: PatrolGuardState): boolean => g.x >= 2762 && g.x <= 2769 && g.z >= 2801 && g.z <= 2805;
// The column from the lane top down to the corridor (x 2770-2771, z 2798-2802).
const inJailColumn = (g: PatrolGuardState): boolean => g.x >= 2770 && g.x <= 2771 && g.z >= 2798 && g.z <= 2802;
// Out of the lane the active guard goes west and south (route 10 -> 11 -> 12); the next guard comes east and north.
const outboundStep = (g: PatrolGuardState): boolean =>
    g.prevX !== undefined && g.prevZ !== undefined && g.x <= g.prevX && g.z <= g.prevZ && (g.x < g.prevX || g.z < g.prevZ);

/**
 * Safe in-cell staging tile before picking the jail door (2771,2795).
 * A patrol guard knocks back a human standing on 2771,2795 only when its SW tile is within 1 tile
 * (mm_jail.rs2:182: x in 2770..2772, z in 2794..2796). Standing directly on 2771,2795 while all guards
 * are at z >= 2798 (or outside x 2770..2773) eliminates the 3-tick walk+reclick delay on lockpick.
 */
export function jailStagingTile(guards: readonly PatrolGuardState[]): Point2D {
    return guards.some(g => g.x >= 2770 && g.x <= 2773 && g.z <= 2797)
        ? { x: 2771, z: 2794 }
        : { x: 2771, z: 2795 };
}

/**
 * When to pick the cell lock (2771,2795) against the jail patrol (mm_jail.rs2:181-259, quest_mm.enum
 * mm_jail_patrol_route). The active guard walks the lane (x 2772-2773, z 2796-2802) and the door tiles for all of its
 * route but the last legs, and a guard knocks a human back into the cell from 1 tile of its SW tile in line of sight
 * (huntall(npc_coord, 1, ^vis_lineofsight), timer=2). So the only way out is behind the active guard as it leaves:
 * the bot picks (p_delay(2), 3 ticks) while that guard steps west or south down the column (x 2770-2771, z 2798-2802,
 * route 10 -> 11) or just steps west off stop 11 (2769,2798 < 2770,2798) and the other guard rests. Then the bot is
 * out of the door when the guard has passed 2770,2798, and goes west before the handover sends the other guard down
 * to 2768,2798 (route 0).
 * 'fallback' after JAIL_FALLBACK_ITER loops: no guard within 4 tiles of the door.
 */
export function jailPickBranch(guards: readonly PatrolGuardState[], iter: number): JailPickBranch {
    const leavingColumn = (g: PatrolGuardState): boolean =>
        (inJailColumn(g) && outboundStep(g))
        || (g.x === 2769 && g.z === 2798 && g.prevX === 2770);
    const out = guards.find(leavingColumn);
    if (out && guards.every(g => g === out || inRestRoom(g))) return 'outbound';
    if (iter >= JAIL_FALLBACK_ITER && !guards.some(g => cheb(g, 2771, 2796) <= 4)) return 'fallback';
    return 'wait';
}

/**
 * One shift of the active guard: each SW tile from its first step off route stop 0 to the lane top it leaves by, and
 * the ticks on it (route 1 to 10 of quest_mm.enum mm_jail_patrol_route, a pause of 6 and the timer=2 rounding at the lane
 * stops). FastHaggis' tick record holds three shifts of exactly these ticks, and its three exits are 228 and 684 ticks
 * apart, 2 and 6 periods, also with nobody in the jail in between.
 */
const JAIL_SHIFT: readonly (readonly [x: number, z: number, ticks: number])[] = (() => {
    const top = [2772, 2801, 8] as const;
    const down = [2800, 2799, 2798, 2797].map(z => [2772, z, 1] as const);
    const low = [[2772, 2796, 8], [2771, 2796, 8], [2772, 2796, 8]] as const;
    const up = [2797, 2798, 2799, 2800].map(z => [2772, z, 1] as const);
    return [
        [2769, 2798, 1], [2770, 2798, 1], [2770, 2799, 1], [2770, 2800, 1], [2770, 2801, 1], [2771, 2801, 1],
        top, ...down, ...low, ...up, top, ...down, ...low, ...up, top,
    ];
})();
export const JAIL_SHIFT_TICKS = JAIL_SHIFT.reduce((n, [, , t]) => n + t, 0);
/** Ticks from one exit window of the jail to the next. The other guard's walk to route stop 0 can add a few. */
export const JAIL_PERIOD_TICKS = 114;

/**
 * Ticks until the active guard leaves the lane, which is when jailPickBranch picks: one value for each place of the
 * shift that fits its tile, its last tile and its time there. The two rounds of the lane look the same, so there can be
 * two values, 40 ticks apart. With no guard on shift the next shift starts, at the earliest, on the next tick. Empty with
 * no guard in view. jailExitNarrow adds what an earlier look at the guards rules out.
 */
export function jailExitTicks(guards: readonly PatrolGuardState[]): number[] {
    if (!guards.length) return [];
    const out: number[] = [];
    for (const g of guards) {
        for (let i = 0; i < JAIL_SHIFT.length; i++) {
            const [x, z, ticks] = JAIL_SHIFT[i]!;
            if (g.x !== x || g.z !== z) continue;
            const before = JAIL_SHIFT[i - 1];
            if (g.prevX !== undefined && before && (before[0] !== g.prevX || before[1] !== g.prevZ)) continue;
            if (g.prevX !== undefined && !before && g.prevX > x) continue; // on its way out, west of the column
            let left = ticks - Math.min(g.stood ?? ticks - 1, ticks - 1);
            for (let k = i + 1; k < JAIL_SHIFT.length; k++) left += JAIL_SHIFT[k]![2];
            out.push(left);
        }
    }
    if (out.length) return [...new Set(out)].sort((a, b) => a - b);
    return [JAIL_SHIFT_TICKS];
}

/**
 * The exits of `seen` (jailExitTicks now) that agree with `before`, the exits known `elapsed` ticks ago, of this shift or
 * of a later one. The guards can run up to 6 ticks late in a period, and a guard first seen standing can have up to 8
 * ticks more than `seen` says. With both guards off shift the next exit is between one shift and one period away.
 * All of `seen` when nothing agrees.
 */
export function jailExitNarrow(seen: readonly number[], before: readonly number[], elapsed: number): number[] {
    const rest = seen.length === 1 && seen[0] === JAIL_SHIFT_TICKS;
    const out = new Set<number>();
    for (const e of before) {
        for (let due = e - elapsed; due <= JAIL_PERIOD_TICKS; due += JAIL_PERIOD_TICKS) {
            const s = seen.find(x => due >= x - 6 && due <= x + (rest ? JAIL_PERIOD_TICKS - JAIL_SHIFT_TICKS : 8));
            if (s !== undefined) out.add(Math.abs(due - s) <= 2 ? s : Math.max(due, s));
        }
    }
    return out.size ? [...out].sort((x, y) => x - y) : [...seen];
}

/** The new session needs this many ticks in the cell before the guard leaves: its last tile and the step to the door. */
export const JAIL_READY_TICKS = 2;
/** A bound on the relogs of one jail wait: the wrong round of the lane, then failed picks. */
export const JAIL_RELOG_MAX = 4;

/**
 * Whether a relog costs each open board fewer ticks than the rest of the jail wait. The price is the relog, the ticks the
 * login is early (half the dial spread, on average) and, when two exits fit, half of a second relog. An exit that can
 * come before that is waited out: when it does not come, the other one is certain.
 */
export function jailRelogPays(exits: readonly number[], dialTicks: number): boolean {
    if (!exits.length) return false;
    const price = relogTicksPerBoard() + JAIL_READY_TICKS + dialTicks / 2;
    if (Math.min(...exits) <= price) return false;
    return exits.reduce((n, e) => n + e, 0) / exits.length > price * (exits.length > 1 ? 1.5 : 1);
}

export type JailDashBranch = 'direct' | 'south' | 'hold';

/** The west exit from the jail to the first turn east, outside the patrol and the cell. */
export function inJailArcherLane(p?: { worldX: number; worldZ: number; level: number } | null): boolean {
    return !!p && p.level === 0 && p.worldX >= 2763 && p.worldX <= 2769 && p.worldZ >= 2790 && p.worldZ <= 2799;
}

/**
 * How the bot runs from the lane top (2772,2801) west past the guards' rest room door (x 2767-2768, z 2800) to
 * 2764,2798, with no guard SW tile within 1 tile of its path (mm_jail.rs2:182):
 * - 'direct': no guard on the corridor (x 2764-2771, z 2796-2800): the walker's way along z 2799.
 * - 'south': the only corridor guards stand on the door row (z 2800) and came there from the south (the leaving guard,
 *   which can stand there blocked by the resting one): along z 2798, 2 tiles from them, by 2769,2798.
 * - 'hold': a guard on z 2796-2799, a guard on z 2800 that did not come from the south, or a guard stepping south
 *   onto z 2801 at the door (the next guard on its way to route stop 0, 2768,2798).
 */
export function jailDashBranch(guards: readonly PatrolGuardState[]): JailDashBranch {
    const inX = (g: PatrolGuardState): boolean => g.x >= 2764 && g.x <= 2771;
    const fromSouth = (g: PatrolGuardState): boolean => g.prevZ !== undefined && g.prevZ < g.z;
    const goingSouth = (g: PatrolGuardState): boolean => g.prevZ !== undefined && g.prevZ > g.z;
    if (guards.some(g => inX(g) && ((g.z >= 2796 && g.z <= 2799) || (g.z === 2800 && !fromSouth(g)) || (g.z === 2801 && goingSouth(g))))) return 'hold';
    return guards.some(g => inX(g) && g.z === 2800) ? 'south' : 'direct';
}

/**
 * The monkey's aunt's patrol (quest_mm.npc [mm_monkeys_aunt], defaultmode=patrol): each stop and the ticks from her
 * arrival to her first step off it (practice trace: the configured wait plus 1).
 */
export const AUNT_PATROL: readonly { x: number; z: number; wait: number }[] = [
    { x: 2742, z: 2794, wait: 16 },
    { x: 2743, z: 2792, wait: 31 },
    { x: 2743, z: 2787, wait: 6 },
    { x: 2741, z: 2786, wait: 6 },
    { x: 2737, z: 2786, wait: 6 },
    { x: 2736, z: 2792, wait: 6 },
    { x: 2733, z: 2792, wait: 16 },
    { x: 2737, z: 2794, wait: 16 },
];

/** The aunt's garden (mm_monkeys_aunt.rs2:15, inzone 0_42_43_52_40 to 0_42_43_58_46). */
export const inAuntGarden = (x: number, z: number): boolean => x >= 2740 && x <= 2746 && z >= 2792 && z <= 2798;

// The tiles of the leg from stop i to stop i+1: one step a tick toward the next stop, diagonal first.
const auntLeg = (i: number): { x: number; z: number }[] => {
    const a = AUNT_PATROL[i]!, b = AUNT_PATROL[(i + 1) % AUNT_PATROL.length]!;
    const tiles: { x: number; z: number }[] = [];
    let x = a.x, z = a.z;
    while (x !== b.x || z !== b.z) {
        x += Math.sign(b.x - x);
        z += Math.sign(b.z - z);
        tiles.push({ x, z });
    }
    return tiles;
};

/**
 * Ticks until the aunt steps into her garden, from her tile and the ticks she has stood on it (undefined: not seen
 * arriving, so she can step off now). She calls the guards on a human only when both stand in the garden or both
 * outside it within 5 tiles (mm_monkeys_aunt.rs2:5-30), so a bot in the garden is safe for this many ticks. 0 while
 * she is in the garden; null on a tile off her patrol (she was pushed off it).
 */
export function auntTicksToGarden(at: { x: number; z: number }, stood?: number): number | null {
    if (inAuntGarden(at.x, at.z)) return 0;
    const n = AUNT_PATROL.length;
    let best: number | null = null;
    const fromLegEnd = (j: number, arrive: number): number => {
        // arrive = ticks to arrive at stop j+1; then wait at each stop and walk each leg up to the last stop.
        let t = arrive;
        for (let k = (j + 1) % n; ; k = (k + 1) % n) {
            const firstStep = t + AUNT_PATROL[k]!.wait;
            const leg = auntLeg(k);
            const inAt = leg.findIndex(p => inAuntGarden(p.x, p.z));
            if (inAt >= 0) return firstStep + inAt;
            t = firstStep + leg.length - 1;
        }
    };
    for (let j = 0; j < n; j++) {
        const stop = AUNT_PATROL[j]!;
        if (stop.x === at.x && stop.z === at.z) {
            const left = Math.max(0, stop.wait - (stood ?? stop.wait));
            const leg = auntLeg(j);
            const inAt = leg.findIndex(p => inAuntGarden(p.x, p.z));
            const t = inAt >= 0 ? left + inAt : fromLegEnd(j, left + leg.length - 1);
            best = best === null ? t : Math.min(best, t);
        }
        const leg = auntLeg(j);
        const i = leg.findIndex(p => p.x === at.x && p.z === at.z);
        if (i >= 0 && i < leg.length - 1) {
            const inAt = leg.findIndex((p, k) => k > i && inAuntGarden(p.x, p.z));
            const t = inAt >= 0 ? inAt - i : fromLegEnd(j, leg.length - 1 - i);
            best = best === null ? t : Math.min(best, t);
        }
    }
    return best;
}

// The aunt's tile on each tick of one lap of her patrol, from her arrival at stop 0.
const AUNT_LAP: readonly { x: number; z: number; stood: number }[] = AUNT_PATROL.flatMap((stop, i) => [
    ...Array.from({ length: stop.wait }, (_, stood) => ({ x: stop.x, z: stop.z, stood })),
    ...auntLeg(i).slice(0, -1).map(p => ({ ...p, stood: 0 })),
]);
export const AUNT_LAP_TICKS = AUNT_LAP.length;

/**
 * The logged-out ticks to wait before a login into her garden, so that the aunt is out of it when the bot arrives and
 * stays out for `need` ticks. `at` and `stood` are her place when the clock started, `elapsed` the ticks since then. The
 * login ends `dialTicks` / 4 to `dialTicks` ticks after the wait. 0 when she is off her patrol: no forecast.
 */
export function auntLoginWait(at: { x: number; z: number }, stood: number | undefined, elapsed: number, dialTicks: number, need: number): number {
    const onTile = AUNT_LAP.flatMap((p, i) => p.x === at.x && p.z === at.z ? [i] : []);
    if (!onTile.length) return 0;
    const longest = Math.max(...onTile.map(i => AUNT_LAP[i]!.stood));
    const places = stood === undefined ? onTile : onTile.filter(i => AUNT_LAP[i]!.stood === Math.min(stood, longest));
    const inGarden = (from: number, t: number): boolean => {
        const p = AUNT_LAP[(from + Math.round(t)) % AUNT_LAP_TICKS]!;
        return inAuntGarden(p.x, p.z);
    };
    const clear = (wait: number): boolean => {
        const from = elapsed + wait + Math.floor(dialTicks / 4), to = elapsed + wait + dialTicks + need;
        for (let t = from; t <= to; t++) if (places.some(i => inGarden(i, t))) return false;
        return true;
    };
    for (let wait = 0; wait < AUNT_LAP_TICKS; wait++) if (clear(wait)) return wait;
    return 0;
}

/** Ticks the bot needs to leave the aunt's garden from (x,z): run to 2746,2799 (the garden's way out, 2746,2796) plus 1. */
export function auntGardenExitTicks(x: number, z: number): number {
    if (!inAuntGarden(x, z)) return 0;
    const steps = x === 2746 ? 2799 - z : Math.max(Math.abs(2746 - x), Math.abs(2796 - z)) + 3;
    return Math.ceil(steps / 2) + 1;
}

// Ticks of one talk stage with the Monkey Child, for the aunt's away window. A stage whose plan has not gone out yet
// leaves in one write (talk1 plan): the first page shows 1-2 ticks after the click and the pages close within 3 ticks
// (route chain 50295358473 seed 8: stage 1, 7 tokens, click t24143, closed t24146; stage 2, 12 tokens, first page
// t24224, closed t24227). Else converse1 answers a page each 2 ticks. With 2 ticks a page for a planned stage 2, the
// bot waited 74 ticks for a 28-tick window while the aunt was away for 24 more ticks.
export function childTalkTicks(pages: number, burst: boolean): number {
    return burst ? 4 + Math.ceil(pages / 4) : 2 * pages;
}

const DEMON_STRENGTH_PRAYERS: readonly [number, number][] = [[10, 31], [4, 13], [1, 4]];
const DEMON_ATTACK_PRAYERS: readonly [number, number][] = [[11, 34], [5, 16], [2, 7]];

/** Highest Strength + Attack prayer indices unlocked at `prayerLevel`. */
export function demonOffencePrayers(prayerLevel: number): number[] {
    const out: number[] = [];
    const str = DEMON_STRENGTH_PRAYERS.find(([, lv]) => prayerLevel >= lv)?.[0];
    const atk = DEMON_ATTACK_PRAYERS.find(([, lv]) => prayerLevel >= lv)?.[0];
    if (str !== undefined) out.push(str);
    if (atk !== undefined) out.push(atk);
    return out;
}

/** At these Hitpoints the kite keeps Protect from Magic on while it has points to spare: a wave hits up to 31. */
export const KITE_STEADY_HP = 31;
/** The points that the kite keeps for the protection: it needs 1 for each 5 waves. */
export const KITE_STRENGTH_POINTS = 16;

/**
 * The prayers that the next tick of the Jungle Demon kite needs. The demon reads Protect from Magic on the tick of its cast
 * (mm_demon.rs2 mm_demon_spellcast), and it casts each 4 ticks. A button works one tick after its view, so the protection
 * goes on 3 ticks after a cast and off again on the cast. Strength counts on the tick of the swing only.
 */
export function kitePrayers(i: { sinceAttack: number | undefined; attackTick: boolean; points: number; hp: number }): { protect: boolean; strength: boolean } {
    return {
        protect: i.points > 0 && (i.sinceAttack === undefined || i.sinceAttack >= 3 || (i.hp <= KITE_STEADY_HP && i.points > KITE_STRENGTH_POINTS)),
        strength: i.attackTick && i.points > KITE_STRENGTH_POINTS,
    };
}

// Troll Stronghold Dad knockback (troll_champion.rs2:83-87): anim(human_troll_flyback, 20) (seq.pack:1158 -> 1157)
// followed by p_delay(1) (delayedUntil = T + 2). World.ts:1928 clears player.delayed in processPlayers() AFTER
// processClientsIn(), so both tick T (when 1157 is observed) and tick T + 1 reject OpNpc/MoveClick packets.
export const DAD_FLYBACK_ANIM = 1157;
export const DAD_KNOCKBACK_DELAY_TICKS = 2;
export function dadKnockbackBlocked(
    animId: number | undefined,
    tick: number,
    state: { prevFlyback: boolean; until: number },
): boolean {
    const flyback = animId === DAD_FLYBACK_ANIM;
    if (flyback && !state.prevFlyback) {
        state.until = Math.max(state.until, tick + DAD_KNOCKBACK_DELAY_TICKS - 1);
    }
    state.prevFlyback = flyback;
    return flyback || tick <= state.until;
}

// seq.pack:837 (836=human_death), played at tick 0 of aa_archer_knockout (mm_archer.rs2:70) and aa_guard_knockout
// (aa_monkey_guard.rs2:62) before p_delay(2) + ~fade_out + p_delay(2..3) + p_telejump(jail).
export const HUMAN_DEATH_ANIM = 836;
export const isAtollKnockedOut = (animId: number | undefined): boolean => animId === HUMAN_DEATH_ANIM;

// Shilo Village Bervirius tomb exit handholds (quest_zombiequeen.rs2:1335-1337): p_teleport(2764,2976), p_delay(1),
// then ~forcemove(movecoord(coord, 1, 0, 0)) onto 2765,2976; waiting for worldX >= 2765 avoids 4x MoveClick|del.
export const BERVIRIUS_TOMB_EXIT_X = 2765;
export const berviriusTombExited = (pos: { worldX: number; worldZ: number } | null | undefined): boolean =>
    !!pos && pos.worldZ < 9000 && pos.worldX >= BERVIRIUS_TOMB_EXIT_X;

// Tree Gnome Village khazzacklowwall (quest_tree.rs2:54-65): ~agility_exactmove to z=3254, p_teleport to z=3255, then
// when khazard_commander is within 4 tiles p_delay(1) + p_delay(2) + p_delay(2) = 8 ticks delayed from landing tick.
export const TREE_WALL_EXIT_Z = 3255;
export const TREE_WALL_CUTSCENE_DELAY_TICKS = 8;
export const treeWallCutsceneDelay = (commanderNearby: boolean): number =>
    commanderNearby ? TREE_WALL_CUTSCENE_DELAY_TICKS : 0;

// Shilo Village Nazastarool (quest_zombiequeen.rs2:1561,1570,1578 & nazastarool.rs2:13-34):
// Each summoned form runs npc_delay(1) (2t npc.delayed=true) right after npc_add, and gosub(npc_death) keeps
// npc.delayed=true while hp === 0. Skipping OpNpc during those ticks eliminates refused OpNpc|other packets at 0 tick cost.
export const NAZASTAROOL_SPAWN_DELAY_TICKS = 2;
export function canAttackNazastarool(
    npc: { hp?: number } | null | undefined,
    seenAt: number,
    tick: number,
): boolean {
    if (!npc || npc.hp === 0) return false;
    return tick - seenAt >= NAZASTAROOL_SPAWN_DELAY_TICKS;
}

/** Ticks with no page after which a page of a loc or an item counts as closed by a hit. The next page of a script opens in
 *  the tick of the answer. */
export const PAGE_CUT_TICKS = 2;
/**
 * Tells, tick by tick, that a hit closed the page of an action: npc_combat.rs2 queues the damage with strongqueue, and
 * Player.ts processQueues closes the page before a strong script runs. A page was open, none is open for PAGE_CUT_TICKS
 * and the player stands where the page opened: a script that went on has moved the player or given its item by then.
 */
export function pageCutWatch(o: { tick: () => number; open: () => boolean; at: () => string }): () => boolean {
    let opened: string | undefined, closedAt: number | undefined;
    return () => {
        if (o.open()) { opened ??= o.at(); closedAt = undefined; return false; }
        if (opened === undefined) return false;
        closedAt ??= o.tick();
        return o.tick() - closedAt >= PAGE_CUT_TICKS && o.at() === opened;
    };
}

/** The part of the world that a Monkey Madness session stands in. */
export type MMPlace =
    | 'battle' | 'dungeon' | 'cellar' | 'fire' | 'temple' | 'cell' | 'village' | 'landing'
    | 'crash' | 'hangar' | 'stronghold' | 'yard' | 'mainland';

/** `village`: the atoll inside the gates and north of the bridge (a flood fill of the collision map from 2746,2800).
 *  `landing`: the atoll outside, from which a human gets in only through the jail. */
export function mmPlace(p: { x: number; z: number; level: number }): MMPlace {
    const within = (x0: number, x1: number, z0: number, z1: number) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1;
    if (within(2688, 2815, 9152, 9215)) return p.level > 0 ? 'battle' : p.z >= 9185 ? 'fire' : p.x >= 2752 ? 'cellar' : 'dungeon';
    if (within(2688, 2815, 9024, 9151)) return 'dungeon';
    if (within(2368, 2431, 9856, 9919) || within(2624, 2687, 4480, 4543)) return 'hangar';
    if (within(2880, 2943, 2688, 2751)) return 'crash';
    if (within(2688, 2815, 2688, 2815)) {
        if (p.level > 0) return 'village';
        if (within(2770, 2776, 2793, 2795)) return 'cell';
        if (Math.max(Math.abs(p.x - LADDER_APPROACH.x), Math.abs(p.z - LADDER_APPROACH.z)) <= 3) return 'temple';
        return p.z >= 2765 || (p.z >= 2730 && p.x >= 2740) || (p.z >= 2739 && p.x <= 2710) ? 'village' : 'landing';
    }
    if (within(2880, 3007, 2944, 3071)) return 'yard';
    if (within(2368, 2495, 3384, 3519)) return 'stronghold';
    return 'mainland';
}

/** The roof of the temple of Marimbo, between its two ladders (2794,2773 and 2805,2785): the 288 tiles of a flood fill.
 *  Check: `tools/cut-sweep.ts monkey-madness`, a lost connection in the box of the trapdoor. */
export const onTempleRoof = (p: { x: number; z: number; level: number }): boolean =>
    p.level === 1 && p.x >= 2785 && p.x <= 2808 && p.z >= 2771 && p.z <= 2797;

/** The prayer points in the village for a pass of the tunnel to Zooknock: the way there costs about 10 and the tunnel 20. */
export const MM_TUNNEL_POINTS = 32;
/**
 * The points for the Jungle Demon. The kite uses 1 for each 10 ticks above KITE_STRENGTH_POINTS and 1 for each 20 below, so
 * 30 last about 460 ticks. 456 of 459 stored fights are shorter (practice; 190 to 340 ticks are usual).
 */
export const MM_SIGIL_POINTS = 30;
/** Waymottin digs beside Zooknock (m43_142.jm2). He gives the sigil again after a loss (mm_zooknock.rs2 mm_sapper_dialogue). */
export const WAYMOTTIN = { x: 2805, z: 9147 };
/**
 * True for a resume that has no sigil: a death in the arena leaves it there. Garkor has no spare one (mm_garkor.rs2), and
 * his replica counts only in the pack or worn.
 */
export const mmSigilLost = (from: number, held: (id: number) => number, place: MMPlace): boolean =>
    from === 120 && place !== 'battle' && !held(4035);
/** The points for the way from the landing through the archers at the ravine: a walk with 47 reached the cell with 38. */
export const MM_GATE_POINTS = 12;
const GROUND_ALTARS = SAFE_ALTARS.filter(a => a.level === 0);
/**
 * The altar that fills the points before the sigil, or null for the Gorilla Statue of Ape Atoll. A start after a stop or a
 * lost fight can stand on the mainland. The sigil works there, and the way back to the statue goes through the jail.
 */
export const mmSigilAltar = (at: { x: number; z: number; level: number }): Altar | null =>
    ['mainland', 'stronghold'].includes(mmPlace(at)) ? nearestAltar(at, GROUND_ALTARS) : null;
/** The largest hit of a wave of the Jungle Demon (mm_demon.rs2). Protect from Magic sets it to 0. */
export const DEMON_WAVE_MAX = 31;
/**
 * True while a planned stop waits for the Jungle Demon (q.holdStop): from the sigil to the way out of the arena, with
 * Hitpoints above one wave. An escape from the arena starts the fight again, with the prayer points of the first one gone.
 */
export const demonStopHolds = (o: { inArena: boolean; down: boolean; hp: number }): boolean => o.hp > DEMON_WAVE_MAX && (o.inArena || !o.down);
/**
 * The teleport to a church and a bank before the demon, or null. A resume with no fire rune carries the runes of the Lumbridge
 * Teleport alone (hosted run 52756236650, seed 8): it stood beside Waymottin with 0 points.
 */
export const mmWayOut = (canCast: (spell: string) => boolean): { spell: string; x: number; z: number } | null =>
    [{ spell: 'magic:varrock_teleport', x: 3213, z: 3424 }, { spell: 'magic:lumbridge_teleport', x: 3221, z: 3218 }].find(t => canCast(t.spell)) ?? null;
/** The Hitpoints that a wave must leave: no hit of the demon may take the account below them. */
export const DEMON_HP_LEFT = 20;
/**
 * True when the kite must leave the arena with a teleport: the points of the protection are gone, or the last one is in use
 * and one wave without it would leave fewer than DEMON_HP_LEFT Hitpoints. The sigil stays with the account.
 */
export const demonRetreat = (o: { points: number; hp: number; canTeleport: boolean }): boolean =>
    o.canTeleport && (o.points <= 0 || (o.points === 1 && o.hp - DEMON_WAVE_MAX < DEMON_HP_LEFT));
/**
 * True when Protect from Magic must go on before the demon shows. It casts one tick after it appears, and a button works one
 * tick after its view, so Garkor's page is the signal. `askedAt`: the tick of the last button, which can show 2 ticks late.
 */
export const demonOpeningPrayer = (o: { tick: number; readyAt: number | undefined; visible: boolean; on: boolean; points: number; askedAt: number }): boolean =>
    !o.on && o.points > 0 && (o.visible || o.readyAt !== undefined) && o.tick - o.askedAt >= 2;
/** Fills the prayer points to `need` before the sigil: the doses in the pack first, then the altar (`statue`). */
export async function mmFillPoints(io: { points(): number; hasDose(): boolean; drink(): Promise<boolean>; statue(): Promise<void> }, need = MM_SIGIL_POINTS): Promise<boolean> {
    for (let i = 0; i < 12 && io.points() < need && io.hasDose(); i++) if (!(await io.drink())) break;
    if (io.points() < need && !io.hasDose()) await io.statue();
    return io.points() >= need;
}
/** What comes after a return trip: the archers at the ravine, the tunnel to Zooknock, or the walk as a monkey to the demon. */
export type MMReturnTo = 'gate' | 'tunnel' | 'demon';
/**
 * The church for a return trip that is too short of prayer points, or null. Lumbridge Church stands beside the way from
 * the teleport to the toll gate, and is nearer than the Gorilla Statue. The church of Varrock is about 28 ticks out of
 * the way, so only the ravine sends the bot there: with 0 points the archers dealt 51 to 64 there in 10 ticks.
 */
export function mmReturnAltar(points: number, to: MMReturnTo, lumbridge: boolean): { x: number; z: number } | null {
    const need = to === 'gate' ? MM_GATE_POINTS : to === 'tunnel' ? MM_TUNNEL_POINTS : MM_SIGIL_POINTS;
    if (points >= need || (!lumbridge && to !== 'gate')) return null;
    return lumbridge ? LUMBRIDGE_CHURCH : VARROCK_CHURCH;
}
/** Inside Awowogei's hall. Garkor stands at its east wall, and the talk with him is at 2805,2762. */
export const mmInHall = (at: { x: number; z: number }): boolean => at.x >= 2800 && at.x <= 2804 && at.z >= 2759 && at.z <= 2765;
/**
 * The church for a resumed quest on the mainland, or null. A stop in the tunnel leaves no points, and the way back does not
 * pass the Gorilla Statue. A church counts when it is within 80 tiles, which holds for the landings of the Lumbridge, Varrock and
 * Camelot Teleports.
 */
export function mmResumeAltar(points: number, from: number, at: { x: number; z: number }): { x: number; z: number } | null {
    if (from >= 120 || points >= (from < 110 ? MM_TUNNEL_POINTS : MM_GATE_POINTS)) return null;
    return [LUMBRIDGE_CHURCH, VARROCK_CHURCH, SEERS_CHURCH].find(c => Math.max(Math.abs(c.x - at.x), Math.abs(c.z - at.z)) <= 80) ?? null;
}
/**
 * The options that get the talisman from the Monkey Child again after a death took it (mm_monkey_child.rs2:58-98): he
 * cries for 100 ticks, or until a relog, and then lends his new toy.
 */
export const MM_CHILD_LENDS: readonly RegExp[] = [/lost that toy/i, /can i borrow it/i, /i promise/i];

/**
 * The step before the crossing to the tunnel: the Gorilla Statue, for a human on the village side with too few points. The
 * process of a crashed run leaves Protect on, and the points run out while the character stands alone. With no protection
 * the tunnel costs more Hitpoints than 10 meals heal (hosted run 51764777794, seed 7).
 */
export function mmStatueFirst(points: number, at: { x: number; z: number; level: number }): 'no' | 'climb down' | 'walk' {
    if (points >= MM_TUNNEL_POINTS || mmPlace(at) !== 'village') return 'no';
    if (at.level === 0) return 'walk';
    // The bridge: mm_bridge_ladder_top (2803,2734) is its way down (quest_mm.rs2:1040-1045).
    return at.level === 2 && Math.abs(at.x - 2803) <= 2 && at.z >= 2727 && at.z <= 2736 ? 'climb down' : 'no';
}

/** What the journal of a started Monkey Madness says (mm_journal.rs2). `stage` is a milestone of quest-mm.ts. */
export interface MMJournal {
    stage: number;
    /** Garkor has sent the player to Zooknock: his first talk does not come again. */
    garkorMet: boolean;
    waydarMet: boolean;
    lumdoMet: boolean;
    /** Zooknock holds the child's talisman. */
    talismanGiven: boolean;
    /** Zooknock holds the gold bar. */
    goldBarGiven: boolean;
    /** Zooknock holds the monkey bones. Undefined: the scroll has 50 lines, and a long journal ends before this one. */
    bonesGiven: boolean | undefined;
    /** Awowogei has the zoo monkey. */
    rescued: boolean;
}

export function mmJournal(body: string): MMJournal | undefined {
    const t = journalText(body);
    const says = (re: RegExp): boolean => re.test(t);
    const collecting = says(/I am collecting items for Zooknock/i);
    const garkorMet = collecting || says(/I must see the squad mage|I have seen Zooknock about the so called/i);
    const rescued = says(/I have rescued one of the monkeys from the zoo/i);
    const waydarMet = says(/Waydar and I landed our glider/i);
    const lumdoMet = says(/Lumdo said the 10th squad were blown/i);
    const stage = says(/I found Daero and enrolled/i) ? 170
        : says(/QUEST COMPLETE/i) ? 160
        : says(/I have reported to King Narnode/i) ? 150
        : says(/I must now report to King Narnode/i) ? 140
        : says(/not to wear the sigil/i) ? 120
        : rescued ? 118
        : says(/I have been asked to rescue one/i) ? 115
        : says(/Chapter 3:/i) ? 110
        : says(/Chapter 2:/i) ? (collecting ? 90 : garkorMet ? 80 : 70)
        : waydarMet || says(/I found Lumdo standing/i) ? 60
        : says(/I have completed reinitialisation/i) ? 50
        : says(/until reinitialisation has been completed/i) ? 40
        : says(/given me some handwritten orders/i) ? 30
        : says(/I have investigated the Karamjan shipyard/i) ? 20
        : says(/given me a copy of the Royal Seal/i) ? 10
        : says(/Chapter 1:|to start this quest/i) ? 0
        : undefined;
    if (stage === undefined) return undefined;
    const given = (item: RegExp): boolean => new RegExp(`@str@\\s*- ${item.source}`, 'i').test(body);
    return {
        stage, garkorMet, waydarMet, lumdoMet, rescued,
        talismanGiven: given(/An authentic magical monkey talisman/),
        goldBarGiven: given(/A gold bar/),
        bonesGiven: says(/Some kind of monkey remains/i) ? given(/Some kind of monkey remains/) : undefined,
    };
}

/**
 * The milestone that a stopped quest goes on from. The journal does not name the steps between Zooknock's two spells, nor
 * the crates before him: the items do. `held` counts the pack and the worn items.
 */
export function mmResumeFrom(journal: MMJournal, held: (id: number) => number, place: MMPlace): number {
    const { stage } = journal;
    if (stage === 50 && place === 'crash') return 60;
    if (stage === 80 && held(4006) > 0 && held(4020) > 0) return 90;
    if (stage !== 90) return stage;
    if (held(4021) > 0) return place === 'fire' || place === 'temple' ? 105 : 107;
    // A death can keep the enchanted bar and take the mould, and the fire needs both: the crate gives another one.
    if (held(4007) > 0 && !held(4020) && !held(4022)) return 80;
    return held(4007) > 0 || held(4022) > 0 ? 100 : 90;
}

/** Zooknock's answer to a second dentures, gold bar, mould, bones or talisman: he takes none (mm_zooknock.rs2 opnpcu). */
export const zooknockHasIt = (dialog: { text?: string; allComponents?: readonly { text?: string }[] } | null | undefined): boolean =>
    /have already given me/i.test([dialog?.text, ...(dialog?.allComponents ?? []).map(c => c.text)].filter(Boolean).join(' '));

/** The Varrock Teleports that the quest still has a use for from a milestone. */
export const mmCastsLeft = (from: number): number => from < 105 ? 3 : from < 115 ? 2 : from < 150 ? 1 : 0;

/** The items that only this quest gives: a resume takes back each one that is in the bank. */
export const MM_QUEST_ITEMS: readonly number[] = [4006, 4007, 4020, 4021, 4022, 4023, 4031, 4035, 3183];

/** The bank items that a resume cannot go on without. */
export function mmResumeKit(from: number, journal: MMJournal, held: (id: number) => number): number[] {
    const kit: number[] = [];
    if (from < 100 && !journal.goldBarGiven && !held(2357)) kit.push(2357);
    if (from < 105 && !held(4021) && !held(1759)) kit.push(1759);
    return kit;
}

/**
 * A death takes the monkey bones of the first Karamja trip, no shop sells them, and Zooknock's second spell needs them.
 * After his first spell he has them, also when the journal does not show the line: he takes them in the same visit.
 */
export const mmLostBones = (from: number, journal: MMJournal, held: (id: number) => number): boolean =>
    from >= 20 && from < 110 && !journal.bonesGiven && !held(3183)
    && !(journal.bonesGiven === undefined && [4007, 4021, 4022].some(id => held(id) > 0));

/** A weapon in the pack of a session that starts with the greegree in the weapon slot: the demon fight wields it. */
export function mmPackWeapon(pack: readonly { id: number; optionsWithIndex?: readonly { text: string }[] }[]): number | undefined {
    return pack.find(i => i.id !== 4031 && i.id !== 1387 && (i.optionsWithIndex ?? []).some(o => /^wield$/i.test(o.text)))?.id;
}

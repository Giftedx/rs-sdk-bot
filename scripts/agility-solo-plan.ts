// Pure route decisions, cost/food/HP math, Brimhaven Arena pathfinding, and relog-resumable phase selection for AGI_ROUTE=solo.
// Zero vendor/engine dependencies so unit tests run directly with `bun test`.
//
// Chosen solo Iron Man route (< 6,500 ticks from first login to Agility 99):
//   1. Tutorial skip -> Lumbridge knife + normal logs -> shafts/shortbows/longbows(u) sold with starter kit
//      (runes at Betty in Port Sarim at 60%, rest at Lumbridge General Store at 40%) -> >= 320 gp.
//   2. Port Sarim -> Karamja boat (30 gp) -> Brimhaven -> Ardougne boat (30 gp) -> pickpocket Men to Thieving 5
//      -> East Ardougne Baker's Stall tucked tile (2669,3310) until >= 228 HP of cakes/bread/chocolate slices
//      (<= 26 slots, keeping 2 slots free for tickets) -> Ardougne -> Brimhaven boat (30 gp).
//   3. Brimhaven Agility Arena Agility 1 -> 52 (37,616 XP, 200 gp fee to Cap'n Izzy): expected-ticks + expected-damage
//      Dijkstra over all 40 arena edges (never crossing L20/L40 obstacles early, zero-damage edges only below safe HP),
//      opportunistic early pillars + Low Wall to L20, then tag every 98-tick pillar (6,000 XP/ticket) while farming
//      hub Floor Spikes (L20+ when healthy & fed) or Low Walls (0 dmg). If food ever runs low, leave arena, restock
//      cakes in Ardougne, and return. Redeem tickets with Pirate Jackie once xp + ticketRedeemXp(tickets) >= 37,616.
//   4. Brimhaven -> Ardougne boat (30 gp) -> top up cakes only if < 150 HP -> Ardougne Wilderness Lever (2561,3311)
//      -> Deserted Keep (3154,3924) -> slash web (3158,3951) with Bronze sword or Knife -> run west to Wildy Gate (2998,3916).
//   5. Wilderness Agility Course 52 -> 99 (reusing runWildernessCourseTo99 + WildWatch).
//
// Run energy: server/engine/src/util/Environment.ts:47 sets NODE_INFINITE_RUN=true (Player.ts:878 keeps energy at 10000).
import { levelForXp, xpForLevel } from '../packages/core/src/xp-curve';

export const WILDY_ENTRY_LEVEL = 52;
export const WILDY_ENTRY_XP = xpForLevel(WILDY_ENTRY_LEVEL); // 37,616 XP
export const AGILITY_99_XP = xpForLevel(99); // 998,458 XP

/** Server ticket XP at 25x (agilityarena_tickettrader.rs2:33,36: 2,400 and 24,800 tenths). */
export const BRIMHAVEN_TICKET_XP = 6_000;
export const BRIMHAVEN_TEN_TICKET_XP = 62_000;
/** Pillar rotation interval (agilityarena_clerk.rs2:85: add(map_clock, 98)). */
export const BRIMHAVEN_PILLAR_CYCLE_TICKS = 98;
/** Natural HP and stat regeneration interval (login.rs2:41: settimer(health_regen, 100)). */
export const HP_REGEN_TICKS = 100;
/** Minimum HP at which crossing a damaging obstacle without food is forbidden (HP_FLOOR triggers at <= 4 with 0 food). */
export const BRIMHAVEN_SAFE_HP_FLOOR = 8;

export type BrimhavenObstacleKind =
    | 'plank'
    | 'lowwall'
    | 'timedblade'
    | 'ropebalance'
    | 'log'
    | 'monkeybars'
    | 'ledge'
    | 'pillar'
    | 'ropeswing'
    | 'handholds'
    | 'floorspikes'
    | 'pressurepad'
    | 'sawblades'
    | 'poisondarts';

export interface BrimhavenObstacleSpec {
    readonly kind: BrimhavenObstacleKind;
    readonly name: string;
    readonly minLevel: number;
    /** stat_random(agility, rollLow, rollHigh); null when deterministic (plank / timedblade). */
    readonly rollLow: number | null;
    readonly rollHigh: number | null;
    /** Whole Agility XP granted on pass at server 25x rate (raw tenths * 2.5). */
    readonly xp: number;
    /** True when a failed roll deals floor(hp * 5 / 100) + 2 damage (2 at 10 HP). */
    readonly damagesOnFail: boolean;
    /** True when a failed roll drops the player into the level-0 pit. */
    readonly pitFall: boolean;
    /** Agility level drain on fail (2 for poison darts, 0 otherwise). */
    readonly drainAgility: number;
    /** Server obstacle script ticks on pass (excluding platform walk approach). */
    readonly scriptPassTicks: number;
    /** Server obstacle script ticks on fail (excluding pit climbout). */
    readonly scriptFailTicks: number;
    /** Expected platform-to-platform ticks on pass (script + ~2t approach walk, or blade wait). */
    readonly traversePassTicks: number;
    /** Expected platform-to-platform ticks on fail (script + ~7t pit climbout if pitFall). */
    readonly traverseFailTicks: number;
    readonly isTrap: boolean;
}

/**
 * Exact server-verified Brimhaven Agility Arena obstacle parameters.
 * Sources:
 *   - server/content/scripts/minigames/game_agilityarena/scripts/agilityarena.rs2
 *   - server/content/scripts/minigames/game_agilityarena/scripts/agilityarena_zones.rs2
 *   - server/content/scripts/minigames/game_agilityarena/scripts/agilityarena_clerk.rs2
 *   - server/engine/src/engine/script/handlers/PlayerOps.ts:601-609 (STAT_RANDOM)
 *   - server/engine/src/util/WorldConfig.ts:102 (xpRate = 25)
 */
export const BRIMHAVEN_OBSTACLES: Readonly<Record<BrimhavenObstacleKind, BrimhavenObstacleSpec>> = {
    plank: {
        kind: 'plank', name: 'Plank (intact row)', minLevel: 1, rollLow: null, rollHigh: null,
        xp: 150, damagesOnFail: false, pitFall: false, drainAgility: 0,
        scriptPassTicks: 8, scriptFailTicks: 6, traversePassTicks: 10, traverseFailTicks: 13, isTrap: false,
    },
    lowwall: {
        kind: 'lowwall', name: 'Low wall', minLevel: 1, rollLow: 220, rollHigh: 460,
        xp: 200, damagesOnFail: false, pitFall: false, drainAgility: 0,
        scriptPassTicks: 5, scriptFailTicks: 6, traversePassTicks: 7, traverseFailTicks: 7, isTrap: false,
    },
    timedblade: {
        kind: 'timedblade', name: 'Timed blade (synced)', minLevel: 1, rollLow: null, rollHigh: null,
        xp: 0, damagesOnFail: false, pitFall: false, drainAgility: 0,
        scriptPassTicks: 2, scriptFailTicks: 2, traversePassTicks: 7, traverseFailTicks: 7, isTrap: false,
    },
    ropebalance: {
        kind: 'ropebalance', name: 'Balancing rope', minLevel: 1, rollLow: 200, rollHigh: 440,
        xp: 250, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 11, scriptFailTicks: 7, traversePassTicks: 13, traverseFailTicks: 14, isTrap: false,
    },
    log: {
        kind: 'log', name: 'Log balance', minLevel: 1, rollLow: 180, rollHigh: 420,
        xp: 300, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 10, scriptFailTicks: 6, traversePassTicks: 12, traverseFailTicks: 13, isTrap: false,
    },
    monkeybars: {
        kind: 'monkeybars', name: 'Monkey bars', minLevel: 1, rollLow: 160, rollHigh: 400,
        xp: 350, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 14, scriptFailTicks: 10, traversePassTicks: 16, traverseFailTicks: 17, isTrap: false,
    },
    ledge: {
        kind: 'ledge', name: 'Balancing ledge', minLevel: 1, rollLow: 140, rollHigh: 370,
        xp: 400, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 11, scriptFailTicks: 6, traversePassTicks: 13, traverseFailTicks: 13, isTrap: false,
    },
    pillar: {
        kind: 'pillar', name: 'Pillar', minLevel: 1, rollLow: 120, rollHigh: 340,
        xp: 450, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 15, scriptFailTicks: 8, traversePassTicks: 17, traverseFailTicks: 15, isTrap: false,
    },
    ropeswing: {
        kind: 'ropeswing', name: 'Rope swing', minLevel: 1, rollLow: 100, rollHigh: 310,
        xp: 500, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 3, scriptFailTicks: 5, traversePassTicks: 6, traverseFailTicks: 12, isTrap: false,
    },
    handholds: {
        kind: 'handholds', name: 'Hand holds', minLevel: 20, rollLow: 80, rollHigh: 280,
        xp: 550, damagesOnFail: true, pitFall: true, drainAgility: 0,
        scriptPassTicks: 15, scriptFailTicks: 8, traversePassTicks: 17, traverseFailTicks: 15, isTrap: false,
    },
    floorspikes: {
        kind: 'floorspikes', name: 'Floor spikes', minLevel: 20, rollLow: 60, rollHigh: 250,
        xp: 600, damagesOnFail: true, pitFall: false, drainAgility: 0,
        scriptPassTicks: 3, scriptFailTicks: 3, traversePassTicks: 5, traverseFailTicks: 5, isTrap: true,
    },
    pressurepad: {
        kind: 'pressurepad', name: 'Pressure pad', minLevel: 20, rollLow: 40, rollHigh: 230,
        xp: 650, damagesOnFail: true, pitFall: false, drainAgility: 0,
        scriptPassTicks: 3, scriptFailTicks: 3, traversePassTicks: 5, traverseFailTicks: 5, isTrap: true,
    },
    sawblades: {
        kind: 'sawblades', name: 'Spinning blades', minLevel: 40, rollLow: 30, rollHigh: 210,
        xp: 700, damagesOnFail: true, pitFall: false, drainAgility: 0,
        scriptPassTicks: 3, scriptFailTicks: 3, traversePassTicks: 5, traverseFailTicks: 5, isTrap: true,
    },
    poisondarts: {
        kind: 'poisondarts', name: 'Poison darts', minLevel: 40, rollLow: 20, rollHigh: 190,
        xp: 750, damagesOnFail: true, pitFall: false, drainAgility: 2,
        scriptPassTicks: 11, scriptFailTicks: 2, traversePassTicks: 13, traverseFailTicks: 4, isTrap: true,
    },
};

export function brimhavenEdgeKey(ax: number, az: number, bx: number, bz: number): string {
    return ax < bx || (ax === bx && az < bz) ? `${ax},${az}-${bx},${bz}` : `${bx},${bz}-${ax},${az}`;
}

/** Complete 40-edge 5x5 Brimhaven Agility Arena map (verified from knowledge/shortcuts.json, agilityarena_zones.rs2, agilityarena_clerk.rs2, agility-laps.ts). */
export const BRIMHAVEN_ARENA_EDGES: Readonly<Record<string, BrimhavenObstacleKind>> = {
    // Horizontal edges (20)
    '0,0-1,0': 'ledge',
    '1,0-2,0': 'monkeybars',
    '2,0-3,0': 'handholds',
    '3,0-4,0': 'ledge',
    '0,1-1,1': 'plank',
    '1,1-2,1': 'sawblades',
    '2,1-3,1': 'poisondarts',
    '3,1-4,1': 'pressurepad',
    '0,2-1,2': 'ropeswing',
    '1,2-2,2': 'poisondarts',
    '2,2-3,2': 'pillar',
    '3,2-4,2': 'floorspikes',
    '0,3-1,3': 'log',
    '1,3-2,3': 'sawblades',
    '2,3-3,3': 'timedblade',
    '3,3-4,3': 'pressurepad',
    '0,4-1,4': 'ledge',
    '1,4-2,4': 'lowwall',
    '2,4-3,4': 'handholds',
    '3,4-4,4': 'plank',
    // Vertical edges (20)
    '0,0-0,1': 'pillar',
    '0,1-0,2': 'handholds',
    '0,2-0,3': 'floorspikes',
    '0,3-0,4': 'timedblade',
    '1,0-1,1': 'floorspikes',
    '1,1-1,2': 'ropebalance',
    '1,2-1,3': 'monkeybars',
    '1,3-1,4': 'pressurepad',
    '2,0-2,1': 'timedblade',
    '2,1-2,2': 'lowwall',
    '2,2-2,3': 'sawblades',
    '2,3-2,4': 'ropebalance',
    '3,0-3,1': 'ropebalance',
    '3,1-3,2': 'monkeybars',
    '3,2-3,3': 'poisondarts',
    '3,3-3,4': 'log',
    '4,0-4,1': 'log',
    '4,1-4,2': 'lowwall',
    '4,2-4,3': 'pillar',
    '4,3-4,4': 'ropeswing',
};

/** Exact rev-289 STAT_RANDOM success probability (PlayerOps.ts:601-609). */
export function statRandomChance(level: number, low: number, high: number): number {
    const clamped = Math.max(1, Math.min(99, Math.floor(level)));
    const value = Math.floor((low * (99 - clamped)) / 98) + Math.floor((high * (clamped - 1)) / 98) + 1;
    return Math.min(256, Math.max(0, value)) / 256;
}

/** Exact damage dealt by a Brimhaven obstacle fail: calc((stat(hitpoints) * 5 / 100) + 2) = 2 at 10 HP. */
export function brimhavenFailDamage(currentHp: number): number {
    return Math.floor((Math.max(1, currentHp) * 5) / 100) + 2;
}

/** True server pass probability for `kind` at current Agility `level` (0 when below minLevel). */
export function brimhavenObstacleSuccessChance(kind: BrimhavenObstacleKind, level: number): number {
    const spec = BRIMHAVEN_OBSTACLES[kind];
    if (level < spec.minLevel) return 0;
    if (spec.rollLow === null || spec.rollHigh === null) return 1;
    return statRandomChance(level, spec.rollLow, spec.rollHigh);
}

export interface BrimhavenEdgeEval {
    readonly kind: BrimhavenObstacleKind;
    readonly passable: boolean;
    readonly passChance: number;
    readonly canHurt: boolean;
    readonly expectedTicks: number;
    readonly expectedDamage: number;
}

/** Computes exact expected ticks and expected damage to cross an edge (retrying on fail) at current Agility `level` and `hp`. */
export function evaluateBrimhavenEdge(kind: BrimhavenObstacleKind, level: number, hp: number): BrimhavenEdgeEval {
    const spec = BRIMHAVEN_OBSTACLES[kind];
    const passChance = brimhavenObstacleSuccessChance(kind, level);
    if (passChance <= 0) {
        return { kind, passable: false, passChance: 0, canHurt: spec.damagesOnFail, expectedTicks: Infinity, expectedDamage: Infinity };
    }
    const failRatio = (1 - passChance) / passChance;
    const dmgPerFail = spec.damagesOnFail ? brimhavenFailDamage(hp) : 0;
    const expectedTicks = spec.traversePassTicks + failRatio * spec.traverseFailTicks;
    const expectedDamage = failRatio * dmgPerFail;
    const canHurt = spec.damagesOnFail && passChance < 1;
    return { kind, passable: true, passChance, canHurt, expectedTicks, expectedDamage };
}

/** Ticks-per-HP weight when balancing path speed vs expected damage inside Brimhaven Arena. */
export function brimhavenDamageWeight(opts: { hp: number; foodHp: number; ticksToNextPillar?: number }): number {
    const urgent = opts.ticksToNextPillar !== undefined && opts.ticksToNextPillar <= 42;
    if (opts.foodHp >= 60) return urgent ? 1.0 : 1.5;
    if (opts.foodHp >= 20) return urgent ? 3.5 : 8.0;
    if (opts.foodHp > 0) return urgent ? 8.0 : 18.0;
    return 35.0;
}

/** True when the player must avoid every obstacle that can deal damage (zero-damage edges only). */
export function isBrimhavenSafeOnlyHp(hp: number, foodHp: number): boolean {
    // Without food two hits in a row can kill, so a risky edge then needs 9 Hitpoints.
    return hp <= 4 || (hp <= BRIMHAVEN_SAFE_HP_FLOOR && foodHp <= 0);
}

export interface BrimhavenPathResult {
    readonly next: { readonly nx: number; readonly nz: number };
    readonly path: readonly { readonly gx: number; readonly gz: number }[];
    readonly expectedTicks: number;
    readonly expectedDamage: number;
    readonly safeOnly: boolean;
}

/**
 * Shortest-cost path on the 5x5 Brimhaven grid by expected ticks + damageWeight * expected damage.
 * Never routes through obstacles whose minLevel > agilityLevel.
 * When `safeOnly` is true (or `isBrimhavenSafeOnlyHp(hp, foodHp)`), restricts strictly to edges with `canHurt === false`.
 */
export function planBrimhavenPath(
    sx: number,
    sz: number,
    tx: number,
    tz: number,
    opts: {
        agilityLevel: number;
        hp: number;
        foodHp: number;
        ticksToNextPillar?: number;
        blocked?: ReadonlySet<string>;
        safeOnly?: boolean;
        damageWeight?: number;
        avoidTraps?: boolean;
    },
): BrimhavenPathResult | undefined {
    if (sx === tx && sz === tz) return undefined;
    const safeOnly = opts.safeOnly ?? isBrimhavenSafeOnlyHp(opts.hp, opts.foodHp);
    const dmgWeight = opts.damageWeight ?? brimhavenDamageWeight(opts);
    const startKey = `${sx},${sz}`;
    const targetKey = `${tx},${tz}`;
    const cost = new Map<string, number>([[startKey, 0]]);
    const expT = new Map<string, number>([[startKey, 0]]);
    const expD = new Map<string, number>([[startKey, 0]]);
    const prev = new Map<string, string>();
    const settled = new Set<string>();
    const dirs: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    while (cost.size > settled.size) {
        let curKey = '';
        let bestC = Infinity;
        for (const [k, c] of cost) {
            if (!settled.has(k) && c < bestC) { bestC = c; curKey = k; }
        }
        if (!curKey || curKey === targetKey) break;
        settled.add(curKey);
        const [cx, cz] = curKey.split(',').map(Number) as [number, number];
        const curT = expT.get(curKey)!;
        const curD = expD.get(curKey)!;
        for (const [dx, dz] of dirs) {
            const nx = cx + dx, nz = cz + dz;
            if (nx < 0 || nx > 4 || nz < 0 || nz > 4) continue;
            const ek = brimhavenEdgeKey(cx, cz, nx, nz);
            const kind = BRIMHAVEN_ARENA_EDGES[ek];
            if (!kind) continue;
            const ev = evaluateBrimhavenEdge(kind, opts.agilityLevel, opts.hp);
            if (!ev.passable) continue;
            if (safeOnly && ev.canHurt) continue;
            if (opts.avoidTraps && BRIMHAVEN_OBSTACLES[kind].isTrap) continue;
            // Poison darts also drain 2 Agility on fail, degrading every subsequent roll.
            const drainPenalty = BRIMHAVEN_OBSTACLES[kind].drainAgility > 0 && ev.passChance < 1
                ? ((1 - ev.passChance) / ev.passChance) * 14
                : 0;
            const blockPenalty = opts.blocked?.has(ek) ? 40 : 0;
            const edgeCost = ev.expectedTicks + dmgWeight * ev.expectedDamage + drainPenalty + blockPenalty;
            const nk = `${nx},${nz}`;
            const nc = bestC + edgeCost;
            if (nc < (cost.get(nk) ?? Infinity)) {
                cost.set(nk, nc);
                expT.set(nk, curT + ev.expectedTicks);
                expD.set(nk, curD + ev.expectedDamage);
                prev.set(nk, curKey);
            }
        }
    }
    if (!prev.has(targetKey)) return undefined;
    const rev: { gx: number; gz: number }[] = [];
    let cur = targetKey;
    while (cur !== startKey) {
        const [gx, gz] = cur.split(',').map(Number) as [number, number];
        rev.push({ gx, gz });
        cur = prev.get(cur)!;
    }
    rev.reverse();
    return {
        next: { nx: rev[0]!.gx, nz: rev[0]!.gz },
        path: rev,
        expectedTicks: expT.get(targetKey)!,
        expectedDamage: expD.get(targetKey)!,
        safeOnly,
    };
}

/** Best central hub platform for minimizing average expected ticks to all 24 pillars at `agilityLevel`. */
export function brimhavenBestHub(agilityLevel: number): { readonly gx: number; readonly gz: number } {
    if (agilityLevel >= 40) return { gx: 2, gz: 2 };
    if (agilityLevel >= 20) return { gx: 1, gz: 1 };
    return { gx: 2, gz: 4 }; // Low Wall hub reachable from (4,4) in 4 safe hops without L20/L40 obstacles
}

/** True when the runner inside Brimhaven Arena must leave to steal cakes at Ardougne and return. */
export function shouldLeaveBrimhavenForFood(opts: {
    hp: number;
    foodHp: number;
    currentXp: number;
    tickets: number;
    targetLevel?: number;
}): boolean {
    if (brimhavenTargetMet(opts.currentXp, opts.tickets, opts.targetLevel)) return false;
    // The entry fee is spent, so an exit before the target ends the run without coins to go in again. Without food
    // the planner takes only edges that cannot hurt, and those still give XP. Leave only when Hitpoints are nearly gone.
    return opts.foodHp <= 0 && opts.hp <= 3;
}

export interface BrimhavenSimConfig {
    readonly startFoodHp: number;
    readonly biteHp: number;
    readonly idleMode: 'low_wall' | 'spikes_at_20' | 'spikes_at_30' | 'wait_center';
    /** Below this level, only chase pillars within `opportunisticMaxTicks` and otherwise farm the nearest Low Wall. */
    readonly chaseAllPillarsFromLevel?: number;
    readonly opportunisticMaxTicks?: number;
    readonly damageWeightOverride?: number;
    readonly restockRoundTripTicks?: number;
    readonly restockFoodHp?: number;
    readonly maxTicks?: number;
}

export interface BrimhavenSimResult {
    readonly ticks: number;
    readonly reached52: boolean;
    readonly hpFloorStopped: boolean;
    readonly foodRemaining: number;
    readonly damageTaken: number;
    readonly restocks: number;
    readonly tickets: number;
    readonly pillarsTagged: number;
    readonly pillarsMissed: number;
    readonly finalXp: number;
}

const ALL_PILLARS: readonly { readonly gx: number; readonly gz: number }[] = (() => {
    const out: { gx: number; gz: number }[] = [];
    for (let gz = 0; gz < 5; gz++) {
        for (let gx = 0; gx < 5; gx++) {
            if (gx === 4 && gz === 4) continue;
            out.push({ gx, gz });
        }
    }
    return out;
})();

const LOW_WALL_IDLE_NODES: readonly { readonly gx: number; readonly gz: number; readonly adjX: number; readonly adjZ: number }[] = [
    { gx: 2, gz: 2, adjX: 2, adjZ: 1 },
    { gx: 2, gz: 1, adjX: 2, adjZ: 2 },
    { gx: 4, gz: 2, adjX: 4, adjZ: 1 },
    { gx: 4, gz: 1, adjX: 4, adjZ: 2 },
    { gx: 2, gz: 4, adjX: 1, adjZ: 4 },
    { gx: 1, gz: 4, adjX: 2, adjZ: 4 },
];

const SPIKES_IDLE_NODES: readonly { readonly gx: number; readonly gz: number; readonly adjX: number; readonly adjZ: number }[] = [
    { gx: 1, gz: 1, adjX: 1, adjZ: 0 },
    { gx: 1, gz: 0, adjX: 1, adjZ: 1 },
    { gx: 3, gz: 2, adjX: 4, adjZ: 2 },
    { gx: 4, gz: 2, adjX: 3, adjZ: 2 },
    { gx: 0, gz: 2, adjX: 0, adjZ: 3 },
    { gx: 0, gz: 3, adjX: 0, adjZ: 2 },
];

export type BrimhavenStepDecision =
    | { readonly kind: 'leave_for_food' }
    | { readonly kind: 'tag_pillar' }
    | { readonly kind: 'step_edge'; readonly nx: number; readonly nz: number; readonly reason: 'pillar' | 'hub' | 'idle_wall' | 'idle_spikes'; readonly inPlace: boolean }
    | { readonly kind: 'wait'; readonly reason: 'safe_hp_regen' | 'imminent_pillar' };

export interface BrimhavenDecisionInput {
    readonly gx: number;
    readonly gz: number;
    readonly agilityLevel: number;
    readonly hp: number;
    readonly foodHp: number;
    readonly currentXp: number;
    readonly tickets: number;
    readonly eligible: boolean;
    readonly currentTagged: boolean;
    readonly pillar: { readonly gx: number; readonly gz: number } | null;
    readonly ticksToNextPillar: number;
    readonly blocked?: ReadonlySet<string>;
    readonly idleMode?: 'low_wall' | 'spikes_at_20' | 'spikes_at_30' | 'wait_center';
    readonly chaseAllPillarsFromLevel?: number;
    readonly opportunisticMaxTicks?: number;
    readonly damageWeightOverride?: number;
}

/**
 * Unified pure decision policy for one step inside the Brimhaven Agility Arena.
 * Shared verbatim by both the live runner (scripts/agility-solo-route.ts) and the 200-seed simulator.
 */
export function chooseBrimhavenStep(inp: BrimhavenDecisionInput): BrimhavenStepDecision {
    if (shouldLeaveBrimhavenForFood({ hp: inp.hp, foodHp: inp.foodHp, currentXp: inp.currentXp, tickets: inp.tickets })) {
        return { kind: 'leave_for_food' };
    }
    const safeOnly = isBrimhavenSafeOnlyHp(inp.hp, inp.foodHp);
    const chaseAllLvl = inp.chaseAllPillarsFromLevel ?? 20;
    const oppMax = inp.opportunisticMaxTicks ?? 35;
    const idleMode = inp.idleMode ?? 'spikes_at_20';
    const ticksLeft = Math.max(0, inp.ticksToNextPillar);

    // Priority 1: Tag the active pillar on our platform, or move toward it if reachable in time.
    if (inp.pillar && !inp.currentTagged) {
        if (inp.gx === inp.pillar.gx && inp.gz === inp.pillar.gz) {
            return { kind: 'tag_pillar' };
        }
        const plan = planBrimhavenPath(inp.gx, inp.gz, inp.pillar.gx, inp.pillar.gz, {
            agilityLevel: inp.agilityLevel,
            hp: inp.hp,
            foodHp: inp.foodHp,
            ticksToNextPillar: ticksLeft,
            blocked: inp.blocked,
            safeOnly,
            damageWeight: inp.damageWeightOverride,
        });
        const earlyMode = inp.agilityLevel < chaseAllLvl && !inp.eligible;
        const worthChasing = !!plan && (
            earlyMode
                ? plan.expectedTicks <= Math.min(ticksLeft - 8, oppMax)
                : plan.expectedTicks <= ticksLeft + (inp.eligible ? 14 : 4)
        );
        if (worthChasing && plan) {
            return { kind: 'step_edge', nx: plan.next.nx, nz: plan.next.nz, reason: 'pillar', inPlace: false };
        }
        if (safeOnly) {
            const wallHere = LOW_WALL_IDLE_NODES.find(n => n.gx === inp.gx && n.gz === inp.gz);
            if (wallHere) return { kind: 'step_edge', nx: wallHere.adjX, nz: wallHere.adjZ, reason: 'idle_wall', inPlace: true };
            return { kind: 'wait', reason: 'safe_hp_regen' };
        }
    }

    // Priority 2: Idle between pillar tags (or farm Low Wall up to L20) while staging at the optimal hub.
    const hub = brimhavenBestHub(inp.agilityLevel);
    const nearNextFinish = !brimhavenTargetMet(inp.currentXp, inp.tickets)
        && brimhavenTargetMet(inp.currentXp, inp.tickets + 1)
        && inp.eligible;
    if (nearNextFinish && ticksLeft <= 30) {
        const toHub = planBrimhavenPath(inp.gx, inp.gz, hub.gx, hub.gz, {
            agilityLevel: inp.agilityLevel,
            hp: inp.hp,
            foodHp: inp.foodHp,
            blocked: inp.blocked,
            safeOnly,
            damageWeight: inp.damageWeightOverride,
        });
        if (toHub && toHub.expectedTicks <= ticksLeft) {
            return { kind: 'step_edge', nx: toHub.next.nx, nz: toHub.next.nz, reason: 'hub', inPlace: false };
        }
        const wallHere = LOW_WALL_IDLE_NODES.find(n => n.gx === inp.gx && n.gz === inp.gz);
        if (wallHere && ticksLeft >= 7) {
            return { kind: 'step_edge', nx: wallHere.adjX, nz: wallHere.adjZ, reason: 'idle_wall', inPlace: true };
        }
        return { kind: 'wait', reason: 'imminent_pillar' };
    }

    if (idleMode === 'wait_center') {
        if (inp.gx !== hub.gx || inp.gz !== hub.gz) {
            const toHub = planBrimhavenPath(inp.gx, inp.gz, hub.gx, hub.gz, {
                agilityLevel: inp.agilityLevel,
                hp: inp.hp,
                foodHp: inp.foodHp,
                blocked: inp.blocked,
                safeOnly,
                damageWeight: inp.damageWeightOverride,
            });
            if (toHub) return { kind: 'step_edge', nx: toHub.next.nx, nz: toHub.next.nz, reason: 'hub', inPlace: false };
        }
        return { kind: 'wait', reason: 'imminent_pillar' };
    }

    const wantSpikes = !safeOnly
        && ((idleMode === 'spikes_at_20' && inp.agilityLevel >= 20) || (idleMode === 'spikes_at_30' && inp.agilityLevel >= 30))
        && inp.foodHp >= 40 && inp.hp >= 7;

    const wallHere = LOW_WALL_IDLE_NODES.find(n => n.gx === inp.gx && n.gz === inp.gz);
    const spikeHere = wantSpikes ? SPIKES_IDLE_NODES.find(n => n.gx === inp.gx && n.gz === inp.gz) : undefined;
    const distFromHub = Math.abs(inp.gx - hub.gx) + Math.abs(inp.gz - hub.gz);

    if (spikeHere && (ticksLeft >= 10 || distFromHub <= 1)) {
        return { kind: 'step_edge', nx: spikeHere.adjX, nz: spikeHere.adjZ, reason: 'idle_spikes', inPlace: true };
    }
    if (wallHere && (inp.agilityLevel < chaseAllLvl || ticksLeft >= 10 || distFromHub <= 1)) {
        return { kind: 'step_edge', nx: wallHere.adjX, nz: wallHere.adjZ, reason: 'idle_wall', inPlace: true };
    }

    const targetHub = wantSpikes ? hub : (inp.agilityLevel >= 40 ? { gx: 2, gz: 2 } : inp.agilityLevel >= 20 ? { gx: 1, gz: 4 } : { gx: 2, gz: 4 });
    const toHub = planBrimhavenPath(inp.gx, inp.gz, targetHub.gx, targetHub.gz, {
        agilityLevel: inp.agilityLevel,
        hp: inp.hp,
        foodHp: inp.foodHp,
        blocked: inp.blocked,
        safeOnly,
        damageWeight: inp.damageWeightOverride,
    });
    // A step towards the hub pays XP and shortens the way to the next pillar, so only its own time must fit.
    const firstStep = toHub && evaluateBrimhavenEdge(BRIMHAVEN_ARENA_EDGES[brimhavenEdgeKey(inp.gx, inp.gz, toHub.next.nx, toHub.next.nz)]!, inp.agilityLevel, inp.hp).expectedTicks;
    if (toHub && (inp.agilityLevel < chaseAllLvl || firstStep! <= ticksLeft + 4)) {
        return { kind: 'step_edge', nx: toHub.next.nx, nz: toHub.next.nz, reason: 'hub', inPlace: false };
    }
    return { kind: 'wait', reason: safeOnly ? 'safe_hp_regen' : 'imminent_pillar' };
}

/**
 * Deterministic Monte Carlo simulator of the Brimhaven Agility Arena using the exact server scripts:
 * - 5x5 40-edge map, exact stat_random rolls, exact 25x XP, 2 HP fail damage at 10 HP, -2 Agility poison drain,
 * - 98-tick pillar cycle with random initial offset, +1 HP/stat regen per 100 ticks,
 * - HP_FLOOR failure detection (hp <= 4 && food === 0 after taking damage),
 * - Proactive food restock exit & return when food runs low.
 */
export function simulateBrimhavenArena(seed: number, cfg: BrimhavenSimConfig): BrimhavenSimResult {
    // Deterministic seeded xorshift32 PRNG (avoids global Math.random and keeps plan zero-dependency).
    let rngState = ((seed ^ 0x9E3779B9) >>> 0) || 1;
    const rng = () => {
        rngState ^= (rngState << 13) >>> 0;
        rngState ^= rngState >>> 17;
        rngState ^= (rngState << 5) >>> 0;
        return (rngState >>> 0) / 4294967296;
    };
    const maxTicks = cfg.maxTicks ?? 3000;
    const restockTrip = cfg.restockRoundTripTicks ?? 240;
    const restockFood = cfg.restockFoodHp ?? 180;

    let tick = 0;
    let gx = 4, gz = 4; // Ladder spawn platform
    let xp = 0;
    let baseLvl = 1;
    let curLvl = 1;
    let hp = 10;
    const maxHp = 10;
    let foodHp = cfg.startFoodHp;
    let damageTaken = 0;
    let restocks = 0;
    let tickets = 0;
    let pillarsTagged = 0;
    let pillarsMissed = 0;
    let eligible = false;
    let currentTagged = false;
    let hpFloorStopped = false;

    let pillarIdx = Math.floor(rng() * 24);
    let nextPillarAt = 1 + Math.floor(rng() * BRIMHAVEN_PILLAR_CYCLE_TICKS);
    let nextHpRegenAt = HP_REGEN_TICKS;
    let nextStatRegenAt = HP_REGEN_TICKS;

    const advanceTime = (dt: number) => {
        tick += dt;
        while (tick >= nextHpRegenAt) {
            if (hp < maxHp) hp++;
            nextHpRegenAt += HP_REGEN_TICKS;
        }
        while (tick >= nextStatRegenAt) {
            if (curLvl < baseLvl) curLvl++;
            nextStatRegenAt += HP_REGEN_TICKS;
        }
        while (tick >= nextPillarAt) {
            if (!currentTagged) {
                if (eligible) pillarsMissed++;
                eligible = false;
            }
            currentTagged = false;
            let nextIdx = Math.floor(rng() * 24);
            while (nextIdx === pillarIdx) nextIdx = Math.floor(rng() * 24);
            pillarIdx = nextIdx;
            nextPillarAt += BRIMHAVEN_PILLAR_CYCLE_TICKS;
        }
    };

    const eatIfNeeded = () => {
        const threshold = cfg.biteHp === 4 ? 6 : 5;
        while (hp <= threshold && foodHp > 0) {
            const heal = Math.min(cfg.biteHp, foodHp);
            foodHp -= heal;
            hp = Math.min(maxHp, hp + heal);
            advanceTime(1);
        }
    };

    const gainXp = (amount: number) => {
        xp += amount;
        const nextBase = levelForXp(xp);
        if (nextBase > baseLvl) {
            curLvl += nextBase - baseLvl;
            baseLvl = nextBase;
        }
    };

    const crossEdge = (nx: number, nz: number, inPlace = false): boolean => {
        const ek = brimhavenEdgeKey(gx, gz, nx, nz);
        const kind = BRIMHAVEN_ARENA_EDGES[ek]!;
        const spec = BRIMHAVEN_OBSTACLES[kind];
        const p = brimhavenObstacleSuccessChance(kind, curLvl);
        const pass = rng() < p;
        if (pass) {
            const dt = inPlace
                ? (kind === 'lowwall' ? 6 : kind === 'floorspikes' ? 5 : spec.traversePassTicks)
                : spec.traversePassTicks;
            advanceTime(dt);
            gx = nx;
            gz = nz;
            gainXp(spec.xp);
            return true;
        }
        const dt = inPlace
            ? (kind === 'lowwall' ? 7 : kind === 'floorspikes' ? 5 : spec.traverseFailTicks)
            : spec.traverseFailTicks;
        advanceTime(dt);
        if (spec.damagesOnFail) {
            const dmg = brimhavenFailDamage(hp);
            hp = Math.max(1, hp - dmg);
            damageTaken += dmg;
            if (spec.drainAgility > 0) curLvl = Math.max(1, curLvl - spec.drainAgility);
            if (hp <= 4 && foodHp <= 0) {
                hpFloorStopped = true;
            }
            eatIfNeeded();
        }
        return false;
    };

    const exitAndRestock = () => {
        let guard = 0;
        while ((gx !== 4 || gz !== 4) && tick < maxTicks && !hpFloorStopped && guard++ < 80) {
            eatIfNeeded();
            const safeOnly = isBrimhavenSafeOnlyHp(hp, foodHp);
            const plan = planBrimhavenPath(gx, gz, 4, 4, { agilityLevel: curLvl, hp, foodHp, safeOnly, damageWeight: 30 })
                ?? (hp >= 7 ? planBrimhavenPath(gx, gz, 4, 4, { agilityLevel: curLvl, hp, foodHp, safeOnly: false, damageWeight: 40 }) : undefined);
            if (!plan) {
                advanceTime(Math.max(1, nextHpRegenAt - tick));
                continue;
            }
            crossEdge(plan.next.nx, plan.next.nz);
        }
        if (hpFloorStopped || tick >= maxTicks) return;
        // Redeem any held tickets on the way out so returning Agility level is higher.
        if (tickets > 0) {
            gainXp(ticketRedeemXp(tickets));
            tickets = 0;
            if (brimhavenTargetMet(xp, tickets)) return;
        }
        restocks++;
        eligible = false;
        currentTagged = false;
        advanceTime(restockTrip);
        foodHp += restockFood;
        hp = maxHp;
        gx = 4;
        gz = 4;
    };

    while (tick < maxTicks && !hpFloorStopped && !brimhavenTargetMet(xp, tickets)) {
        eatIfNeeded();
        const decision = chooseBrimhavenStep({
            gx,
            gz,
            agilityLevel: curLvl,
            hp,
            foodHp,
            currentXp: xp,
            tickets,
            eligible,
            currentTagged,
            pillar: ALL_PILLARS[pillarIdx]!,
            ticksToNextPillar: Math.max(0, nextPillarAt - tick),
            idleMode: cfg.idleMode,
            chaseAllPillarsFromLevel: cfg.chaseAllPillarsFromLevel,
            opportunisticMaxTicks: cfg.opportunisticMaxTicks,
            damageWeightOverride: cfg.damageWeightOverride,
        });
        if (decision.kind === 'leave_for_food') {
            exitAndRestock();
            continue;
        }
        if (decision.kind === 'tag_pillar') {
            advanceTime(2);
            currentTagged = true;
            pillarsTagged++;
            if (eligible) tickets++;
            else eligible = true;
            continue;
        }
        if (decision.kind === 'step_edge') {
            crossEdge(decision.nx, decision.nz, decision.inPlace);
            continue;
        }
        if (decision.reason === 'safe_hp_regen') {
            advanceTime(Math.min(10, Math.max(1, nextHpRegenAt - tick)));
        } else {
            advanceTime(Math.max(1, nextPillarAt - tick));
        }
    }

    return {
        ticks: tick,
        reached52: brimhavenTargetMet(xp, tickets),
        hpFloorStopped,
        foodRemaining: foodHp,
        damageTaken,
        restocks,
        tickets,
        pillarsTagged,
        pillarsMissed,
        finalXp: xp + ticketRedeemXp(tickets),
    };
}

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

/**
 * Target carried HP before entering the Wilderness Agility Course at 10 HP with 0 Prayer.
 * Expected net HP loss over 67.24 laps (52 -> 99): ~28 HP obstacle fails (wilderness_course.rs2:106,135,161)
 * + ~70 HP Skeleton hits (all.npc:2301, max hit 3) - ~47 HP natural regen = ~51 HP net (~3x safety buffer).
 */
/** Bananas to pick beside the road from Musa Point to Brimhaven: 2 Hitpoints each, free, and no detour to Ardougne. */
export const SOLO_BANANAS = 21;
export const SOLO_WILDY_FOOD_TARGET_HP = 88;
/** The amount to steal while no guard watches the stall. */
export const SOLO_WILDY_FOOD_FULL_HP = 112;
/**
 * Target carried HP stolen at East Ardougne Baker's Stall BEFORE entering Brimhaven Agility Arena.
 * Covers worst-case arena damage (~72 HP across 200 seeds, mean ~34 HP) while retaining >= 150 HP for Wilderness
 * so no second baker trip is needed after Agility 52.
 */
export const SOLO_PRE_ARENA_FOOD_TARGET_HP = 132;
/** Minimum carried food HP on Karamja before entering Brimhaven Arena; below this, sail to Ardougne for cakes first. */
export const SOLO_ARENA_ENTER_MIN_FOOD_HP = 30;
/** Maximum inventory slots filled during pre-arena cake stealing (keeps >= 2 slots free for Agility Arena tickets). */
export const SOLO_PRE_ARENA_MAX_SLOTS = 26;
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
    | 'pick_bananas'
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
    brimhavenDeck: { x: 2775, z: 3234, level: 1 },
    ardougneDock: { x: 2681, z: 3275, level: 0 },
    ardougneDeck: { x: 2683, z: 3268, level: 1 },
    bakerTuck: { x: 2669, z: 3310, level: 0 },
    lumbridgeMen: { x: 3219, z: 3219, level: 0 },
    ardougneMen: { x: 2621, z: 3293, level: 0 },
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
    { x: 3086, z: 3947, tol: 2 },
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
    if (maxHp <= 15) return hasCakeBite ? 6 : maxHp - 2;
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
    // The largest bite that fits the missing Hitpoints wastes none. Among equal bites the smaller rest frees its slot first.
    const missing = maxHp - curHp;
    const meals = inventory
        .filter(i => i.count > 0 && SOLO_FOOD_STATS[i.id])
        .sort((a, b) => {
            const x = SOLO_FOOD_STATS[a.id]!, y = SOLO_FOOD_STATS[b.id]!;
            return y.bite - x.bite || x.total - y.total;
        });
    return meals.find(i => SOLO_FOOD_STATS[i.id]!.bite <= missing) ?? (curHp <= 5 || maxHp > 15 ? meals.at(-1) : undefined);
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

/**
 * Total coins still required for remaining boats, Brimhaven entry (if unpaid & < 52), and optional food reserve.
 * Default route (`includePreArenaCakes = true`):
 *   Port Sarim -> Karamja (30) + Brimhaven -> Ardougne (30) + Ardougne -> Brimhaven (30)
 *   + Cap'n Izzy fee (200) + post-52 Brimhaven -> Ardougne (30) = 320 gp (skips Wydin food store).
 */
export function soloShopCoinsNeeded(state: {
    region: SoloRegion;
    agilityLevel: number;
    agilityXp: number;
    tickets: number;
    brimhavenPaid: boolean;
    includePreArenaCakes?: boolean;
    includeWydinFood?: boolean;
}): number {
    const pastBrimhaven = state.agilityLevel >= WILDY_ENTRY_LEVEL || brimhavenTargetMet(state.agilityXp, state.tickets);
    if (pastBrimhaven) {
        return state.region === 'karamja' || state.region === 'brimhaven_arena' || state.region === 'brimhaven_pit'
            ? SOLO_COINS.boatFare
            : 0;
    }
    const preArenaCakes = state.includePreArenaCakes ?? true;
    const needBrimFee = state.brimhavenPaid ? 0 : SOLO_COINS.brimhavenFee;
    const needSarimBoat = state.region === 'mainland' || state.region === 'tutorial' ? SOLO_COINS.boatFare : 0;
    const needPostArenaArdyBoat = SOLO_COINS.boatFare;
    const needPreArenaFares = preArenaCakes
        ? (state.region === 'ardougne' ? SOLO_COINS.boatFare : SOLO_COINS.boatFare * 2)
        : 0;
    const needFood = (state.includeWydinFood ?? !preArenaCakes) && (state.region === 'mainland' || state.region === 'tutorial')
        ? SOLO_COINS.wydinFoodReserve
        : 0;
    return needSarimBoat + needPreArenaFares + needBrimFee + needPostArenaArdyBoat + needFood;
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
        if (readyWildyLevel || targetMet) return 'leave_brimhaven';
        if (shouldLeaveBrimhavenForFood({ hp: state.hp, foodHp, currentXp: state.agilityXp, tickets })) {
            return 'leave_brimhaven';
        }
        return 'brimhaven_arena';
    }

    // Outside the arena on Karamja with tickets that need redeeming.
    if (!readyWildyLevel && region === 'karamja' && tickets > 0 && targetMet) {
        return 'redeem_tickets';
    }

    // Pre-52 Agility progression via Ardougne cakes + Brimhaven Agility Arena.
    if (!readyWildyLevel) {
        if (region === 'karamja') {
            if (!state.brimhavenPaid && state.pos.worldX >= 2850 && state.inventory.length < 27
                && state.inventory.reduce((n, i) => n + (i.id === SOLO_ITEMS.banana ? i.count : 0), 0) < SOLO_BANANAS) return 'pick_bananas';
            if (foodHp < SOLO_ARENA_ENTER_MIN_FOOD_HP) {
                // Already paid Izzy (mid-arena food restock), or carrying enough for Ardy round-trip + Izzy fee -> get cakes first.
                if (state.brimhavenPaid || state.coins >= SOLO_COINS.brimhavenFee + SOLO_COINS.boatFare * 2) {
                    return 'travel_karamja_to_ardougne';
                }
                // Relogged on Karamja with exact Izzy fee and modest food (>= 12 HP): enter arena rather than deadlocking.
                if (state.coins >= SOLO_COINS.brimhavenFee && foodHp >= 12) return 'brimhaven_arena';
                return 'earn_coins';
            }
            return state.brimhavenPaid || state.coins >= SOLO_COINS.brimhavenFee ? 'brimhaven_arena' : 'earn_coins';
        }
        if (region === 'ardougne') {
            if (foodHp < SOLO_PRE_ARENA_FOOD_TARGET_HP && state.inventory.length < SOLO_PRE_ARENA_MAX_SLOTS) {
                return state.thievingLevel < 5 ? 'thieve_to_5' : 'steal_cakes';
            }
            return 'travel_to_brimhaven';
        }
        const needCoins = soloShopCoinsNeeded({
            region,
            agilityLevel: state.agilityLevel,
            agilityXp: state.agilityXp,
            tickets,
            brimhavenPaid: state.brimhavenPaid,
            includePreArenaCakes: false,
            includeWydinFood: false,
        });
        const effectiveCoins = state.coins + (region === 'mainland' ? estimateBettyRuneValue(state.inventory) : 0);
        if (effectiveCoins < needCoins) return 'earn_coins';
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

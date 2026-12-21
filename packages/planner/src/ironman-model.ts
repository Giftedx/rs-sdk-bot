// Ironman schedule optimizer, FastSim, DAG relocation bounds, and optimization lever ranking.
// Data loading and deterministic schedule simulation live in ./ironman-schedule so route stages do not load the optimizer.
import { levelForXp, xpForLevel } from './curve';
import { RELOG_PENALTY_TICKS, SKILLS, XP99, type Mode } from './haggis/model';
import {
    BLOCK_SIZES,
    ironmanTarget,
    publicBoardLevel,
    RANKED_ROWS,
    type IronmanSkill as Skill,
    FullHiscoreSnapshot,
    IronmanActivity,
    IronmanScheduleResult,
    KICKS,
    KICK_MARK,
    KICK_MOVES,
    KICK_RANDOM_SEED,
    KICK_SPAN,
    KICK_WINDOW,
    LiveStart,
    MAX_SEARCH_PASSES,
    MIN_ACTIVITY_VALUE,
    OptimizationLever,
    STARTING_XP,
    STUN_HOST_MAX_DEAD_SHARE,
    SimCheckpoints,
    SimState,
    SpareState,
    TELEPORT_MAGIC_LEVEL,
    EARLY_TELEPORT_MAGIC_LEVEL,
    TELEPORT_SHOP_COINS_PER_LAW,
    TravelMatrix,
    UNLOCK_WEIGHT_PER_DEP,
    UNLOCK_WEIGHT_PER_QP,
    UNRANKED_PENALTY,
    XP_LEVELS,
    START_COINS,
    calibratedWork,
    canExecuteStep,
    checkpointsOf,
    coinShelves,
    createStartingXp,
    guideStaticOrder,
    levelQuestIds,
    loadIronmanSeeds,
    loadTravel,
    newCoinState,
    recordCoins,
    shelfCapStart,
    shelfUnitPrice,
    simCheckpoints,
    simulateIronmanSchedule,
    skillEntries,
    spareState,
    stepCoins,
    stepDemandAndGain,
    stepRelogs,
    suppliedWork,
    supplyTries,
    farmRateOf,
    farmRelogTicks,
    type SupplyAlternative,
    travelIn,
    teleportMatrix,
    trySimulate,
    validateIronmanActivities,
} from './ironman-schedule';
export * from './ironman-schedule';
/** A stored order fitted to the current rows: unknown ids dropped, missing rows added in guide order, then slid to
 *  feasible. Null when the slide stalls. */
export function fitIronmanSeed(order: readonly string[], activities: readonly IronmanActivity[], byId: ReadonlyMap<string, IronmanActivity>, mode: Mode): string[] | null {
    const known = order.filter(id => byId.has(id));
    const have = new Set(known);
    const missing = guideStaticOrder(activities).filter(id => !have.has(id));
    return slideToFeasible([...known, ...missing], byId, mode);
}

type ScheduleScore = Pick<IronmanScheduleResult, 'unfinishedBoards' | 'boardTickSum' | 'rankSum' | 'overallFinish' | 'qpFinish' | 'endTick'>;

export function compareSchedule(a: ScheduleScore, b: ScheduleScore): number {
    if (a.unfinishedBoards !== b.unfinishedBoards) return a.unfinishedBoards - b.unfinishedBoards;
    // The goal is the multi-hiscore speedrun (owner decision OD-1, AGENTS.md): each board is timed on its
    // own, from the first login to the tick that board completes, and each logged-in tick counts on every open board.
    // So the objective is the sum of the board finish ticks (equal to the open-board count summed over every
    // logged-in tick). Ranks are not the objective; the rank sum only breaks ties.
    if (a.boardTickSum !== b.boardTickSum) return a.boardTickSum - b.boardTickSum;
    if (a.rankSum !== b.rankSum) return a.rankSum - b.rankSum;
    const sumA = (a.overallFinish ?? Number.POSITIVE_INFINITY) + (a.qpFinish ?? Number.POSITIVE_INFINITY);
    const sumB = (b.overallFinish ?? Number.POSITIVE_INFINITY) + (b.qpFinish ?? Number.POSITIVE_INFINITY);
    if (sumA !== sumB) return sumA - sumB;
    return a.endTick - b.endTick;
}

function smithScore(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    qp: number,
    maxQp: number,
    prevId: string | undefined,
    dependents: ReadonlyMap<string, number>,
    mode: Mode,
    spare: SpareState,
    trainXp?: number,
    trained?: ReadonlyMap<string, number>,
): number {
    const demand = stepDemandAndGain(a, xp, mode, spare, trainXp, trained);
    const { rawWork, setup, gained } = demand;
    let effectiveTicks = calibratedWork(a, mode, rawWork + setup, id => spare.done.has(id));
    if (a.inside && setup === 0 && prevId === a.inside) effectiveTicks = 0;
    effectiveTicks += stepRelogs(a, mode, demand.trainXp) * RELOG_PENALTY_TICKS;

    let boardsCompleted = 0;
    for (const [sk, amt] of Object.entries(gained) as [Skill, number][]) {
        if (xp[sk] < XP99 && xp[sk] + amt >= XP99) boardsCompleted++;
    }
    if (qp < maxQp && qp + (a.qp ?? 0) >= maxQp) boardsCompleted++;

    const unlockWeight = UNLOCK_WEIGHT_PER_DEP * (dependents.get(a.id) ?? 0) + (a.qp ?? 0) * UNLOCK_WEIGHT_PER_QP;
    return effectiveTicks / Math.max(MIN_ACTIVITY_VALUE, boardsCompleted + unlockWeight);
}

function buildGreedySmithOrder(activities: readonly IronmanActivity[], mode: Mode): string[] {
    const dependents = new Map<string, number>();
    for (const a of activities) {
        for (const r of a.requires ?? []) dependents.set(r, (dependents.get(r) ?? 0) + 1);
    }

    const done = new Set<string>();
    const byId = new Map(activities.map(a => [a.id, a]));
    const { maxQp } = ironmanTarget(byId);
    const spare = spareState(byId, done);
    const xp = createStartingXp();
    let qp = 0;
    let coins = START_COINS;
    let farmRate = 0;
    const coinState = newCoinState();
    let prevId: string | undefined;
    const out: string[] = [];

    while (done.size < activities.length) {
        const eligible = activities.filter(a => !done.has(a.id)
            && canExecuteStep(a, done, xp, qp, coins, farmRate, stepCoins(a, xp, coinState).cost).ok);
        if (eligible.length === 0) {
            throw new Error(`No eligible activity left in greedy construction after ${out.length} steps`);
        }

        const scored = eligible.map(a => ({ a, score: smithScore(a, xp, qp, maxQp, prevId, dependents, mode, spare, stepCoins(a, xp, coinState).need, coinState.trained) }));
        scored.sort((x, y) => x.score - y.score || x.a.guideOrder - y.a.guideOrder);

        const chosen = scored[0]!.a;
        const chosenCoin = stepCoins(chosen, xp, coinState);
        recordCoins(chosen, xp, coinState, chosenCoin.units);
        const { gained, rawWork, setup, spareOut } = stepDemandAndGain(chosen, xp, mode, spare, chosenCoin.need, coinState.trained);
        for (const [uid, units] of spareOut) spare.units.set(uid, units);
        done.add(chosen.id);
        out.push(chosen.id);
        prevId = chosen.id;
        qp += chosen.qp ?? 0;
        coins = Math.max(coins, chosenCoin.cost) - chosenCoin.cost + chosenCoin.gain + (chosen.coins?.perTick ?? 0) * (rawWork + setup);
        if (chosen.coins?.farm) farmRate = farmRateOf(chosen.coins);
        for (const [sk, delta] of Object.entries(gained) as [Skill, number][]) xp[sk] += delta;
    }
    return out;
}

/** The order of `seed` with each row taken at the first point its gates hold: at each step, the first remaining row
 *  that can run. Null when no remaining row can run. */
export function slideToFeasible(seed: readonly string[], byId: ReadonlyMap<string, IronmanActivity>, mode: Mode): string[] | null {
    const done = new Set<string>();
    const spare = spareState(byId, done);
    const xp = createStartingXp();
    let qp = 0, coins = START_COINS, farmRate = 0;
    // The same coin bookkeeping as buildGreedySmithOrder: shelf and back-priced rows cost what stepCoins says at
    // their place, so a purchase waits until the coins are there instead of making the seed infeasible.
    const coinState = newCoinState();
    const pending = seed.map(id => byId.get(id)!).filter(Boolean);
    const out: string[] = [];
    while (pending.length > 0) {
        const i = pending.findIndex(a => canExecuteStep(a, done, xp, qp, coins, farmRate, stepCoins(a, xp, coinState).cost).ok);
        if (i < 0) return null;
        const chosen = pending.splice(i, 1)[0]!;
        const chosenCoin = stepCoins(chosen, xp, coinState);
        recordCoins(chosen, xp, coinState, chosenCoin.units);
        const { gained, rawWork, setup, spareOut } = stepDemandAndGain(chosen, xp, mode, spare, chosenCoin.need, coinState.trained);
        for (const [uid, units] of spareOut) spare.units.set(uid, units);
        done.add(chosen.id);
        out.push(chosen.id);
        qp += chosen.qp ?? 0;
        coins = Math.max(coins, chosenCoin.cost) - chosenCoin.cost + chosenCoin.gain + (chosen.coins?.perTick ?? 0) * (rawWork + setup);
        if (chosen.coins?.farm) farmRate = farmRateOf(chosen.coins);
        for (const [sk, delta] of Object.entries(gained) as [Skill, number][]) xp[sk] += delta;
    }
    return out;
}

/** The XP each placed step gives, by skill. */
function xpGainedById(result: IronmanScheduleResult): Map<string, Partial<Record<Skill, number>>> {
    return new Map(result.order.map(s => [s.id, s.xpGained]));
}

/**
 * The rows a row's gates rest on in `order`, transitively (`dir` 'up'): its `requires` rows, and for each `minLevel`
 * gate the earlier rows that give XP to that skill up to the row where the skill reaches the gate level. With 'down',
 * the rows that rest on it: later rows that require it, or whose `minLevel` gate the skill would miss without its XP.
 * XP comes from the last simulation (`gained`), so the sets are estimates; the simulation decides feasibility.
 */
export function gateChain(
    id: string,
    order: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    gained: ReadonlyMap<string, Partial<Record<Skill, number>>>,
    dir: 'up' | 'down',
): Set<string> {
    const pos = new Map(order.map((x, k) => [x, k]));
    // before[k]: XP held before order[k] runs.
    const before: Record<Skill, number>[] = [];
    let xp = createStartingXp();
    for (const x of order) {
        before.push(xp);
        xp = { ...xp };
        for (const [sk, v] of Object.entries(gained.get(x) ?? {}) as [Skill, number][]) xp[sk] += v;
    }
    const out = new Set<string>();
    const stack = [id];
    const add = (x: string) => { if (!out.has(x) && x !== id) { out.add(x); stack.push(x); } };
    while (stack.length > 0) {
        const m = stack.pop()!;
        const p = pos.get(m)!;
        if (dir === 'up') {
            for (const r of byId.get(m)?.requires ?? []) if (pos.has(r)) add(r);
            for (const [sk, lvl] of Object.entries(byId.get(m)?.minLevel ?? {}) as [Skill, number][]) {
                const need = XP_LEVELS[lvl]!;
                for (let k = 0; k < p && before[k]![sk] < need; k++) if ((gained.get(order[k]!)?.[sk] ?? 0) > 0) add(order[k]!);
            }
        } else {
            const feeds = gained.get(m) ?? {};
            for (let k = p + 1; k < order.length; k++) {
                const y = byId.get(order[k]!);
                if (!y) continue;
                const rests = (y.requires ?? []).includes(m)
                    || (Object.entries(y.minLevel ?? {}) as [Skill, number][]).some(([sk, lvl]) =>
                        (feeds[sk] ?? 0) > 0 && before[k]![sk] - feeds[sk]! < XP_LEVELS[lvl]!);
                if (rests) add(order[k]!);
            }
        }
    }
    return out;
}

/**
 * Chain moves: move one row to an earlier place and pull along the rows between that its gates rest on (gateChain),
 * in their order, or move it to a later place and push along the rows between that rest on it. A block move cannot do
 * this when the chain rows are not adjacent: grand-tree needs tourist-trap (fletch-10-unlock first) and
 * tree-gnome-village (Prayer 43 from restless-ghost, Magic 35 from imp-catcher, which needs Attack 83 from waterfall),
 * with other quests between them. Takes the best chain move of each row and returns the new best, or null when no move
 * improves.
 */
function chainMovePass(
    start: readonly string[],
    startBest: IronmanScheduleResult,
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): { order: string[]; result: IronmanScheduleResult } | null {
    let order = [...start];
    let best = startBest;
    let gained = xpGainedById(best);
    let improved = false;
    let ck = simCheckpoints(order, byId, snapshot, mode);
    for (const id of start) {
        const i = order.indexOf(id);
        const anc = gateChain(id, order, byId, gained, 'up');
        const desc = gateChain(id, order, byId, gained, 'down');
        let bestCand: string[] | null = null;
        // A move with no chain row between is a plain one-row move, which the block search tries. A chain row at the
        // target place gives the same order as the next place (or no move), so that place is skipped.
        for (let j = 0; j < i; j++) {
            if (anc.has(order[j]!)) continue;
            const between = order.slice(j, i);
            const pulled = between.filter(x => anc.has(x));
            if (pulled.length === 0) continue;
            const cand = [...order.slice(0, j), ...pulled, id, ...between.filter(x => !anc.has(x)), ...order.slice(i + 1)];
            const sim = trySimulate(cand, byId, snapshot, mode, false, ck);
            if (sim.ok && compareSchedule(sim.result, best) < 0) { best = sim.result; bestCand = cand; }
        }
        for (let j = i + 1; j < order.length; j++) {
            if (desc.has(order[j]!)) continue;
            const between = order.slice(i + 1, j + 1);
            const pushed = between.filter(x => desc.has(x));
            if (pushed.length === 0) continue;
            const cand = [...order.slice(0, i), ...between.filter(x => !desc.has(x)), id, ...pushed, ...order.slice(j + 1)];
            const sim = trySimulate(cand, byId, snapshot, mode, false, ck);
            if (sim.ok && compareSchedule(sim.result, best) < 0) { best = sim.result; bestCand = cand; }
        }
        if (bestCand) { order = bestCand; improved = true; gained = xpGainedById(best); ck = simCheckpoints(order, byId, snapshot, mode); }
    }
    return improved ? { order, result: best } : null;
}

/**
 * Local search from one seed order: move each block of 1..maxBlock adjacent activities to its best feasible
 * position, and each row with its gate chain (chainMovePass), while the objective (compareSchedule) improves. Blocks
 * keep a quest and its follow-on step together.
 */
function blockRelocationSearch(
    seed: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    maxBlock: number,
): { order: string[]; result: IronmanScheduleResult } | null {
    const states: SimState[] = [];
    const first = trySimulate(seed, byId, snapshot, mode, false, undefined, states);
    if (!first.ok) return null;
    let order = [...seed];
    let best = first.result;
    let ck: SimCheckpoints | undefined = checkpointsOf(order, states);
    const n = order.length;
    for (let pass = 0; pass < MAX_SEARCH_PASSES; pass++) {
        let improved = false;
        for (let len = 1; len <= maxBlock; len++) {
            for (let i = 0; i + len <= n; i++) {
                const block = order.slice(i, i + len);
                const rest = [...order.slice(0, i), ...order.slice(i + len)];
                let bestPos = -1;
                for (let j = 0; j <= rest.length; j++) {
                    if (j === i) continue;
                    const cand = [...rest.slice(0, j), ...block, ...rest.slice(j)];
                    const sim = trySimulate(cand, byId, snapshot, mode, false, ck);
                    if (sim.ok && compareSchedule(sim.result, best) < 0) {
                        best = sim.result;
                        bestPos = j;
                    }
                }
                if (bestPos !== -1) {
                    order = [...rest.slice(0, bestPos), ...block, ...rest.slice(bestPos)];
                    ck = simCheckpoints(order, byId, snapshot, mode);
                    improved = true;
                }
            }
        }
        const chained = chainMovePass(order, best, byId, snapshot, mode);
        if (chained) {
            order = chained.order;
            best = chained.result;
            ck = simCheckpoints(order, byId, snapshot, mode);
            improved = true;
        }
        if (!improved) break;
    }
    return { order, result: best };
}

/**
 * Block relocation that looks only where the order changed: each block that starts within KICK_MARK positions of a
 * marked position moves to its best place within KICK_WINDOW positions, and an accepted move marks the positions
 * around it. A kicked order differs from a local optimum at a few places, so this costs a fraction of a full pass.
 */
function focusedRelocationSearch(
    start: { order: string[]; result: IronmanScheduleResult },
    marked: readonly number[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    maxBlock: number,
): { order: string[]; result: IronmanScheduleResult } {
    let order = start.order;
    let best = start.result;
    let ck = simCheckpoints(order, byId, snapshot, mode);
    const n = order.length;
    const window = KICK_WINDOW;
    const radius = KICK_MARK;
    const dirty = new Array<boolean>(n).fill(false);
    const mark = (lo: number, hi: number) => {
        for (let p = Math.max(0, lo); p <= Math.min(n - 1, hi); p++) dirty[p] = true;
    };
    for (const p of marked) mark(p - radius, p + radius);
    for (let guard = 0; guard < n * MAX_SEARCH_PASSES; guard++) {
        const i = dirty.indexOf(true);
        if (i < 0) break;
        dirty[i] = false;
        for (let len = 1; len <= maxBlock && i + len <= n; len++) {
            const block = order.slice(i, i + len);
            const rest = [...order.slice(0, i), ...order.slice(i + len)];
            let bestPos = -1;
            for (let j = Math.max(0, i - window); j <= Math.min(rest.length, i + window); j++) {
                if (j === i) continue;
                const cand = [...rest.slice(0, j), ...block, ...rest.slice(j)];
                const sim = trySimulate(cand, byId, snapshot, mode, false, ck);
                if (sim.ok && compareSchedule(sim.result, best) < 0) {
                    best = sim.result;
                    bestPos = j;
                }
            }
            if (bestPos !== -1) {
                order = [...rest.slice(0, bestPos), ...block, ...rest.slice(bestPos)];
                ck = simCheckpoints(order, byId, snapshot, mode);
                mark(Math.min(i, bestPos) - radius, Math.max(i, bestPos) + len + radius);
                break;
            }
        }
    }
    return { order, result: best };
}

/**
 * Iterated local search from a local optimum: KICKS times, move KICK_MOVES random blocks of 1-3 rows up to KICK_SPAN
 * positions, re-search near the moved rows, and keep the result only when it compares better. Single block moves
 * cannot leave a local optimum whose better neighbour needs many rows reordered at once; a kick and its re-search can.
 * The random sequence has a fixed seed, so a run is repeatable.
 */
function kickSearch(
    start: { order: string[]; result: IronmanScheduleResult },
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): { order: string[]; result: IronmanScheduleResult } {
    let best = start;
    if (start.order.length < 4) return best;
    let ck = simCheckpoints(best.order, byId, snapshot, mode);
    let rng = KICK_RANDOM_SEED;
    const rand = (k: number) => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return (rng >>> 8) % k;
    };
    for (let k = 0; k < KICKS; k++) {
        let kicked: { order: string[]; result: IronmanScheduleResult } | null = null;
        let sites: number[] = [];
        for (let tries = 0; tries < 50 && !kicked; tries++) {
            const o = [...best.order];
            sites = [];
            for (let m = 0; m < KICK_MOVES; m++) {
                const len = 1 + rand(3);
                const i = rand(o.length - len + 1);
                const block = o.splice(i, len);
                const j = Math.max(0, Math.min(o.length, i + rand(2 * KICK_SPAN + 1) - KICK_SPAN));
                o.splice(j, 0, ...block);
                sites.push(i, j);
            }
            const sim = trySimulate(o, byId, snapshot, mode, false, ck);
            if (sim.ok) kicked = { order: o, result: sim.result };
        }
        if (!kicked) continue;
        const searched = focusedRelocationSearch(kicked, sites, byId, snapshot, mode, BLOCK_SIZES[0]);
        if (compareSchedule(searched.result, best.result) < 0) { best = searched; ck = simCheckpoints(best.order, byId, snapshot, mode); }
    }
    return best;
}

type FastScore = { ok: true; unfinishedBoards: number; rankSum: number; boardTickSum: number; overallFinish: number | null; qpFinish: number | null; endTick: number } | { ok: false };

type SpareConsumer = {
    slot: number;
    userActIdx: number;
    unitXp: number;
    reserveActIdx: number;
    reserveSkill: number;
    reserveTargetXp: number;
    reserveUnitXp: number;
    keepTicks: number;
};

type FastCheckpoints = {
    order: Int32Array;
    whole: boolean;
    valid: boolean;
    done0: Int32Array;
    done1: Int32Array;
    done2: Int32Array;
    done3: Int32Array;
    xp: Float64Array;
    skillFinish: Float64Array;
    spare: Float64Array;
    sold: Float64Array;
    shelfAt: Float64Array;
    trained: Float64Array;
    qp: Float64Array;
    laws: Float64Array;
    coins: Float64Array;
    farmRate: Float64Array;
    farmCharge: Float64Array;
    farmPlace: Int32Array;
    qpFinish: Float64Array;
    t: Float64Array;
    currentPlace: Int32Array;
    walkLevel: Int32Array;
    totalTravel: Float64Array;
    totalAbsorbed: Float64Array;
    travelLegs: Float64Array;
    idleTicks: Float64Array;
    prevIdIdx: Int32Array;
    prevWorkTicks: Float64Array;
    prevStart: Float64Array;
    prevHostDead: Float64Array;
};

const F_REQS = 1 << 0;
const F_TRAIN = 1 << 1;
const F_SHELF = 1 << 2;
const F_BACK = 1 << 3;
const F_MIN_LVL = 1 << 4;
const F_MIN_COMBAT = 1 << 5;
const F_SUPPLIER = 1 << 6;
const F_SPARE = 1 << 7;
const F_PROD_SPARE = 1 << 8;
const F_FIXED_XP = 1 << 9;
const F_INSIDE = 1 << 10;
const F_TOOL = 1 << 11;
const F_RELOG = 1 << 12;
const F_COIN_FARM = 1 << 13;
const F_LAW = 1 << 14;
const F_LEVEL_QUEST = 1 << 15;
const F_DEAD_TICKS = 1 << 16;
const F_SHELF_GIVE = 1 << 17;
const F_TRAIN_SIDE = 1 << 18;
const F_WF = 1 << 19;
const F_RARE_DEMAND = F_SUPPLIER | F_SPARE | F_PROD_SPARE | F_SHELF_GIVE;

type FastSimCtx = {
    N: number;
    S: number;
    P: number;
    P2: number;
    L: number;
    maxQp: number;
    useBitmask: boolean;
    activities: readonly IronmanActivity[];
    idToIdx: Map<string, number>;
    liveAt: number;
    liveXp: Float64Array;
    liveCoins: number;
    liveHasLaws: boolean;
    liveLaws: number;
    MAGIC_IDX: number;
    MAGIC_TELE_XP: number;
    MAGIC_EARLY_TELE_XP: number;
    DEF_IDX: number;
    HP_IDX: number;
    PRAY_IDX: number;
    ATT_IDX: number;
    STR_IDX: number;
    RNG_IDX: number;
    MAG_IDX: number;
    boardCount: number;
    boardKind: Int32Array;
    boardThresh: Float64Array[];
    walkTable: Float64Array;
    teleTicksTable: Float64Array;
    teleLawsTable: Float64Array;
    earlyTicksTable: Float64Array;
    earlyLawsTable: Float64Array;
    levelPossible: Uint8Array;
    levelAfterIds: Int32Array[];
    levelMask0: Int32Array;
    levelMask1: Int32Array;
    levelMask2: Int32Array;
    levelMask3: Int32Array;
    reqIds: Int32Array[];
    revDeps: Int32Array[];
    reqMask0: Int32Array;
    reqMask1: Int32Array;
    reqMask2: Int32Array;
    reqMask3: Int32Array;
    actFlags: Uint32Array;
    placeIdx: Int32Array;
    endPlaceIdx: Int32Array;
    qpGain: Float64Array;
    minQp: Float64Array;
    minCombatLvl: Float64Array;
    minLvlSkills: Int32Array[];
    minLvlXp: Float64Array[];
    fixedRawWork: Float64Array;
    trainSkill: Int32Array;
    trainTargetXp: Float64Array;
    trainXpPerTick: Float64Array;
    setupTicks: Float64Array;
    workFactor: Float64Array;
    trainSideSkills: Int32Array[];
    trainSideMults: Float64Array[];
    trainSlot: Int32Array;
    trainCount: number;
    spareSlot: Int32Array;
    spareUseTicks: Float64Array;
    spareXpSkills: Int32Array[];
    spareXpAmts: Float64Array[];
    spareCount: number;
    fixedXpSkills: Int32Array[];
    fixedXpAmts: Float64Array[];
    insideHostIdx: Int32Array;
    toolFactors: Float64Array[];
    toolRows: Int32Array[][];
    deadTicksRaw: Float64Array;
    deadMaxShare: Uint8Array;
    isLump: Uint8Array;
    lawGain: Float64Array;
    lawFloat: Uint8Array;
    coinCostFixed: Float64Array;
    coinGainFixed: Float64Array;
    coinPerTick: Float64Array;
    coinFarmRate: Float64Array;
    coinFarmCharge: Float64Array;
    relogCount: Float64Array;
    relogXpPer: Float64Array;
    shelfIdx: Int32Array[];
    shelfUnitCost: Float64Array[];
    shelfUnitXp: Float64Array[];
    shelfFixed: Float64Array[];
    shelfRestock: Float64Array[];
    shelfGiveShelf: Int32Array[];
    shelfGiveSkill: Int32Array[];
    shelfGiveXp: Float64Array[];
    shelfStock: Float64Array[];
    shelfCap: Int32Array[];
    shelfPrefixes: Float64Array[][];
    shelfCount: number;
    backTrainSlots: (Int32Array | undefined)[];
    backUnitXp: Float64Array;
    backEach: Float64Array;
    backFromUnitXps: (Float64Array | undefined)[];
    supplierSlots: Int32Array[];
    supplierDefs: (readonly SupplyAlternative[])[];
    producerSpares: SpareConsumer[][];
    startXp: Float64Array;
    // Preallocated mutable workspaces
    workDone: Uint8Array;
    workXp: Float64Array;
    workSkillFinish: Float64Array;
    workSpare: Float64Array;
    workSold: Float64Array;
    workShelfAt: Float64Array;
    bought: Float64Array;
    workTrained: Float64Array;
    gainedAmt: Float64Array;
    gainedList: Int32Array;
    // Scratch buffers for search/kick
    restBuf: Int32Array;
    candBuf: Int32Array;
    restPos: Int32Array;
    pulledBuf: Int32Array;
    nonMarkedBuf: Int32Array;
    startSnap: Int32Array;
    bestCandBuf: Int32Array;
    posOf: Int32Array;
    ancTable: Uint8Array | null;
    descTable: Uint8Array | null;
    ckA: FastCheckpoints;
    ckB: FastCheckpoints;
    ckC: FastCheckpoints;
    restCk: FastCheckpoints;
    testCk: FastCheckpoints;
    // Last simulation result
    resUnfin: number;
    resRank: number;
    resBoard: number;
    resOverall: number;
    resQp: number;
    resEnd: number;
    simFailedAt: number;
    // Temporary scalar return slots for cold helpers (avoids object allocations)
    tmpNeed: number;
    tmpCost: number;
    tmpRawWork: number;
    tmpSetup: number;
    tmpGainedLen: number;
};

function allocFastCheckpoints(N: number, S: number, spareCount: number, shelfCount: number, trainCount: number): FastCheckpoints {
    return {
        order: new Int32Array(N),
        whole: false,
        valid: false,
        done0: new Int32Array(N + 1),
        done1: new Int32Array(N + 1),
        done2: new Int32Array(N + 1),
        done3: new Int32Array(N + 1),
        xp: new Float64Array((N + 1) * S),
        skillFinish: new Float64Array((N + 1) * S),
        spare: new Float64Array((N + 1) * spareCount),
        sold: new Float64Array((N + 1) * shelfCount),
        shelfAt: new Float64Array((N + 1) * shelfCount),
        trained: new Float64Array((N + 1) * trainCount),
        qp: new Float64Array(N + 1),
        laws: new Float64Array(N + 1),
        coins: new Float64Array(N + 1),
        farmRate: new Float64Array(N + 1),
        farmCharge: new Float64Array(N + 1),
        farmPlace: new Int32Array(N + 1),
        qpFinish: new Float64Array(N + 1),
        t: new Float64Array(N + 1),
        currentPlace: new Int32Array(N + 1),
        walkLevel: new Int32Array(N + 1),
        totalTravel: new Float64Array(N + 1),
        totalAbsorbed: new Float64Array(N + 1),
        travelLegs: new Float64Array(N + 1),
        idleTicks: new Float64Array(N + 1),
        prevIdIdx: new Int32Array(N + 1),
        prevWorkTicks: new Float64Array(N + 1),
        prevStart: new Float64Array(N + 1),
        prevHostDead: new Float64Array(N + 1),
    };
}

function fastLv(xp: number): number {
    if (xp < XP_LEVELS[1]!) return levelForXp(xp);
    let lo = 1, hi = 99;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (xp >= XP_LEVELS[mid]!) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

function fastCombatLevelCtx(ctx: FastSimCtx): number {
    const wx = ctx.workXp;
    const base = 0.25 * (fastLv(wx[ctx.DEF_IDX]!) + fastLv(wx[ctx.HP_IDX]!) + (fastLv(wx[ctx.PRAY_IDX]!) >> 1));
    const melee = 0.325 * (fastLv(wx[ctx.ATT_IDX]!) + fastLv(wx[ctx.STR_IDX]!));
    const rng = fastLv(wx[ctx.RNG_IDX]!);
    const range = 0.325 * ((rng >> 1) + rng);
    const mag = fastLv(wx[ctx.MAG_IDX]!);
    const magic = 0.325 * ((mag >> 1) + mag);
    return Math.floor(base + Math.max(melee, range, magic));
}

function isDoneBit(ctx: FastSimCtx, idx: number, d0: number, d1: number, d2: number, d3: number): boolean {
    if (!ctx.useBitmask) return ctx.workDone[idx]! !== 0;
    const w = idx >> 5;
    const bit = 1 << (idx & 31);
    if (w === 0) return (d0 & bit) !== 0;
    if (w === 1) return (d1 & bit) !== 0;
    if (w === 2) return (d2 & bit) !== 0;
    return (d3 & bit) !== 0;
}

function computeWalkLevelCtx(ctx: FastSimCtx, d0: number, d1: number, d2: number, d3: number): number {
    let m = 0;
    const L = ctx.L;
    const lp = ctx.levelPossible;
    if (ctx.useBitmask) {
        const m0 = ctx.levelMask0, m1 = ctx.levelMask1, m2 = ctx.levelMask2, m3 = ctx.levelMask3;
        for (let l = 0; l < L; l++) {
            if (!lp[l]) continue;
            if ((d0 & m0[l]!) === m0[l]! && (d1 & m1[l]!) === m1[l]! && (d2 & m2[l]!) === m2[l]! && (d3 & m3[l]!) === m3[l]!) m = l;
        }
        return m;
    }
    const la = ctx.levelAfterIds, wd = ctx.workDone;
    for (let l = 0; l < L; l++) {
        if (!lp[l]) continue;
        const req = la[l]!;
        let ok = true;
        for (let i = 0; i < req.length; i++) if (!wd[req[i]!]!) { ok = false; break; }
        if (ok) m = l;
    }
    return m;
}

function resolveRankSumCtx(ctx: FastSimCtx): number {
    if (ctx.resRank >= 0) return ctx.resRank;
    let rankSum = 0;
    const bc = ctx.boardCount, bk = ctx.boardKind, bt = ctx.boardThresh, sf = ctx.workSkillFinish;
    for (let b = 0; b < bc; b++) {
        const kind = bk[b]!;
        const finish = kind === -1 ? ctx.resOverall : kind === -2 ? ctx.resQp : sf[kind]!;
        if (finish < 0) {
            rankSum += UNRANKED_PENALTY;
        } else {
            const th = bt[b]!;
            let r = th.length > 0 && th.length < RANKED_ROWS ? th.length + 1 : UNRANKED_PENALTY;
            for (let i = 0; i < th.length; i++) {
                if (finish < th[i]!) { r = i + 1; break; }
            }
            rankSum += r;
        }
    }
    return (ctx.resRank = rankSum);
}

function saveStateToCtx(
    ctx: FastSimCtx, ck: FastCheckpoints, k: number,
    d0: number, d1: number, d2: number, d3: number,
    qp: number, laws: number, coins: number, farmRate: number, farmChargeRate: number, farmPlace: number,
    qpFinish: number, t: number, currentPlace: number, walkLevel: number,
    totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number,
    prevIdIdx: number, prevWorkTicks: number, prevStart: number, prevHostDead: number,
): void {
    ck.done0[k] = d0; ck.done1[k] = d1; ck.done2[k] = d2; ck.done3[k] = d3;
    const S = ctx.S, sBase = k * S;
    const wx = ctx.workXp, wsf = ctx.workSkillFinish, ckx = ck.xp, cksf = ck.skillFinish;
    for (let s = 0; s < S; s++) {
        ckx[sBase + s] = wx[s]!;
        cksf[sBase + s] = wsf[s]!;
    }
    const spc = ctx.spareCount;
    if (spc > 0) {
        const spBase = k * spc, wsp = ctx.workSpare, cksp = ck.spare;
        for (let j = 0; j < spc; j++) cksp[spBase + j] = wsp[j]!;
    }
    const shc = ctx.shelfCount;
    if (shc > 0) {
        const shBase = k * shc, wso = ctx.workSold, wsa = ctx.workShelfAt, ckso = ck.sold, cksa = ck.shelfAt;
        for (let j = 0; j < shc; j++) { ckso[shBase + j] = wso[j]!; cksa[shBase + j] = wsa[j]!; }
    }
    const trc = ctx.trainCount;
    if (trc > 0) {
        const trBase = k * trc, wtr = ctx.workTrained, cktr = ck.trained;
        for (let j = 0; j < trc; j++) cktr[trBase + j] = wtr[j]!;
    }
    ck.qp[k] = qp; ck.laws[k] = laws; ck.coins[k] = coins;
    ck.farmRate[k] = farmRate; ck.farmCharge[k] = farmChargeRate; ck.farmPlace[k] = farmPlace; ck.qpFinish[k] = qpFinish;
    ck.t[k] = t; ck.currentPlace[k] = currentPlace; ck.walkLevel[k] = walkLevel;
    ck.totalTravel[k] = totalTravel; ck.totalAbsorbed[k] = totalAbsorbed;
    ck.travelLegs[k] = travelLegs; ck.idleTicks[k] = idleTicks;
    ck.prevIdIdx[k] = prevIdIdx; ck.prevWorkTicks[k] = prevWorkTicks;
    ck.prevStart[k] = prevStart; ck.prevHostDead[k] = prevHostDead;
}

function isWholeStateCtx(
    ctx: FastSimCtx, t: number, totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number,
    prevIdIdx: number, prevStart: number, qpFinish: number,
): boolean {
    if (!Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed)
        || !Number.isInteger(travelLegs) || !Number.isInteger(idleTicks)
        || (prevIdIdx >= 0 && !Number.isInteger(prevStart))
        || (qpFinish >= 0 && !Number.isInteger(qpFinish))) return false;
    const S = ctx.S, wsf = ctx.workSkillFinish;
    for (let s = 0; s < S; s++) if (wsf[s]! >= 0 && !Number.isInteger(wsf[s]!)) return false;
    return true;
}

function checkTailJoinCtx(
    ctx: FastSimCtx, tail: FastCheckpoints, k: number,
    t: number, qpFinish: number, prevHostDead: number, farmRate: number, farmChargeRate: number, farmPlace: number,
    totalTravel: number, totalAbsorbed: number, idleTicks: number,
    prevIdIdx: number, prevWorkTicks: number, prevStart: number,
): boolean {
    if (prevHostDead !== tail.prevHostDead[k]!
        || farmRate !== tail.farmRate[k]! || farmChargeRate !== tail.farmCharge[k]! || farmPlace !== tail.farmPlace[k]!
        || (qpFinish < 0) !== (tail.qpFinish[k]! < 0)
        || !Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed) || !Number.isInteger(idleTicks)) {
        return false;
    }
    const cPrevId = tail.prevIdIdx[k]!;
    const shift = t - tail.t[k]!;
    if ((prevIdIdx < 0) !== (cPrevId < 0)
        || (prevIdIdx >= 0 && (prevIdIdx !== cPrevId || prevWorkTicks !== tail.prevWorkTicks[k]! || prevStart - tail.prevStart[k]! !== shift))) {
        return false;
    }
    const S = ctx.S, sBase = k * S, wx = ctx.workXp, wsf = ctx.workSkillFinish, ckx = tail.xp, cksf = tail.skillFinish;
    for (let s = 0; s < S; s++) {
        if (wx[s]! !== ckx[sBase + s]! || (wsf[s]! < 0) !== (cksf[sBase + s]! < 0)) return false;
    }
    const spc = ctx.spareCount;
    if (spc > 0) {
        const spBase = k * spc, wsp = ctx.workSpare, cksp = tail.spare;
        for (let j = 0; j < spc; j++) if (wsp[j]! !== cksp[spBase + j]!) return false;
    }
    const shc = ctx.shelfCount;
    if (shc > 0) {
        const shBase = k * shc, wso = ctx.workSold, wsa = ctx.workShelfAt, ckso = tail.sold, cksa = tail.shelfAt;
        for (let j = 0; j < shc; j++) if (wso[j]! !== ckso[shBase + j]!) return false;
        for (let j = 0; j < shc; j++) {
            const at = wsa[j]!, ckAt = cksa[shBase + j]!;
            if ((at < 0) !== (ckAt < 0) || (at >= 0 && at - ckAt !== shift)) return false;
        }
    }
    const trc = ctx.trainCount;
    if (trc > 0) {
        const trBase = k * trc, wtr = ctx.workTrained, cktr = tail.trained;
        for (let j = 0; j < trc; j++) if (wtr[j]! !== cktr[trBase + j]!) return false;
    }
    return true;
}

function handleShelfPreCtx(ctx: FastSimCtx, u: number, t: number, hasTr: boolean, need: number, cost: number): void {
    const sIdxs = ctx.shelfIdx[u]!;
    const sLen = sIdxs.length;
    const sRest = ctx.shelfRestock[u]!;
    const workSold = ctx.workSold, workShelfAt = ctx.workShelfAt;
    for (let j = 0; j < sLen; j++) {
        const r = sRest[j]!;
        if (r <= 0) continue;
        const sIdx = sIdxs[j]!;
        const sold = workSold[sIdx]!;
        const at = workShelfAt[sIdx]!;
        if (sold <= 0 || at < 0) continue;
        const back = Math.floor((t - at) / r);
        if (back <= 0) continue;
        workSold[sIdx] = Math.max(0, sold - back);
        workShelfAt[sIdx] = at + back * r;
    }
    const sStk = ctx.shelfStock[u]!;
    const sFix = ctx.shelfFixed[u]!;
    const sUxp = ctx.shelfUnitXp[u]!;
    for (let j = 0; j < sLen && need > 0; j++) {
        const stock = sStk[j]!;
        if (stock === Number.POSITIVE_INFINITY || sFix[j]! > 0) continue;
        const soldNow = workSold[sIdxs[j]!]! >= 0 ? workSold[sIdxs[j]!]! : 0;
        need = Math.min(need, Math.max(0, stock - soldNow) * sUxp[j]!);
    }
    if (hasTr && need <= 0) cost = 0;
    if (need > 0) {
        const sPreAll = ctx.shelfPrefixes[u]!;
        const sCapAll = ctx.shelfCap[u]!;
        const sUc = ctx.shelfUnitCost[u]!;
        const bought = ctx.bought;
        for (let j = 0; j < sLen; j++) {
            const sIdx = sIdxs[j]!;
            const kSold0 = workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0;
            const fixed = sFix[j]!;
            const shelfUnits = fixed > 0
                ? Math.min(fixed, Math.max(0, sStk[j]! - kSold0))
                : Math.ceil(need / sUxp[j]!);
            bought[j] = shelfUnits;
            const kEndSold = kSold0 + shelfUnits;
            const pre = sPreAll[j]!;
            const cap = sCapAll[j]!;
            if (kEndSold <= cap) {
                cost += pre[kEndSold]! - pre[kSold0]!;
            } else {
                if (kSold0 < cap) cost += pre[cap]! - pre[kSold0]!;
                const tailStart = kSold0 > cap ? kSold0 : cap;
                cost += (kEndSold - tailStart) * Math.floor((6000 * sUc[j]!) / 1000);
            }
        }
    }
    ctx.tmpNeed = need;
    ctx.tmpCost = cost;
}

function handleBackCoinsCtx(ctx: FastSimCtx, u: number, need: number): number {
    const bSlots = ctx.backTrainSlots[u]!;
    let made = 0;
    const bFromUxp = ctx.backFromUnitXps[u]!;
    const workTrained = ctx.workTrained;
    for (let b = 0; b < bSlots.length; b++) {
        const slot = bSlots[b]!;
        if (slot < 0) continue;
        const trVal = workTrained[slot]! >= 0 ? workTrained[slot]! : 0;
        made += Math.floor(trVal / bFromUxp[b]!);
    }
    return Math.min(Math.ceil(need / ctx.backUnitXp[u]!), made) * ctx.backEach[u]!;
}

function handleRareDemandCtx(
    ctx: FastSimCtx, u: number, fl: number, hasTr: boolean, need: number,
    rawWork: number, setup: number, gainedLen: number,
    d0: number, d1: number, d2: number, d3: number,
): void {
    const gainedAmt = ctx.gainedAmt, gainedList = ctx.gainedList;
    if ((fl & F_SUPPLIER) !== 0) {
        const supSlots = ctx.supplierSlots[u]!;
        let miss = 1;
        const supDefs = ctx.supplierDefs[u]!;
        const workTrained = ctx.workTrained;
        for (let j = 0; j < supSlots.length; j++) {
            const tr = workTrained[supSlots[j]!]!;
            if (tr >= 0) miss *= (1 - supDefs[j]!.chance) ** supplyTries(supDefs[j]!, tr);
        }
        rawWork = suppliedWork(rawWork, miss);
    }
    if (hasTr && need > 0 && (fl & F_PROD_SPARE) !== 0) {
        const pSpares = ctx.producerSpares[u]!;
        const workXp = ctx.workXp, workSpare = ctx.workSpare;
        for (let j = 0; j < pSpares.length; j++) {
            const sc = pSpares[j]!;
            if (isDoneBit(ctx, sc.userActIdx, d0, d1, d2, d3)) continue;
            const kept = sc.reserveSkill < 0 || isDoneBit(ctx, sc.reserveActIdx, d0, d1, d2, d3)
                ? 0
                : Math.max(0, sc.reserveTargetXp - workXp[sc.reserveSkill]!) / sc.reserveUnitXp;
            const made = need / sc.unitXp;
            const units = Math.max(0, Math.floor(made - kept));
            setup += Math.ceil((units + Math.min(made, kept)) * sc.keepTicks);
            workSpare[sc.slot] = units;
        }
    }
    if ((fl & F_SPARE) !== 0) {
        const rawSp = ctx.workSpare[ctx.spareSlot[u]!]!;
        const units = rawSp >= 0 ? rawSp : 0;
        rawWork = Math.ceil(units * ctx.spareUseTicks[u]!);
        if (units > 0) {
            const spSk = ctx.spareXpSkills[u]!;
            const spAmt = ctx.spareXpAmts[u]!;
            for (let j = 0; j < spSk.length; j++) {
                const sk = spSk[j]!;
                if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                gainedAmt[sk]! += units * spAmt[j]!;
            }
        }
    }
    if (need > 0 && (fl & F_SHELF_GIVE) !== 0) {
        const gSh = ctx.shelfGiveShelf[u]!;
        const gSk = ctx.shelfGiveSkill[u]!;
        const gXp = ctx.shelfGiveXp[u]!;
        const bought = ctx.bought;
        for (let g = 0; g < gSh.length; g++) {
            const sk = gSk[g]!;
            if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
            gainedAmt[sk]! += bought[gSh[g]!]! * gXp[g]!;
        }
    }
    ctx.tmpRawWork = rawWork;
    ctx.tmpSetup = setup;
    ctx.tmpGainedLen = gainedLen;
}

function handleToolFactorCtx(
    ctx: FastSimCtx, u: number, workTicks: number, d0: number, d1: number, d2: number, d3: number,
): number {
    let toolF = 0;
    const tfs = ctx.toolFactors[u]!;
    const tRows = ctx.toolRows[u]!;
    for (let tk = 0; tk < tfs.length; tk++) {
        if (toolF > 0 && tfs[tk]! >= toolF) continue;
        const tr = tRows[tk]!;
        for (let j = 0; j < tr.length; j++) if (isDoneBit(ctx, tr[j]!, d0, d1, d2, d3)) { toolF = tfs[tk]!; break; }
    }
    const wf = ctx.workFactor[u]!;
    if (toolF > 0 || wf > 0) {
        return Math.max(1, Math.round(workTicks * (toolF > 0 ? toolF : 1) * (wf > 0 ? wf : 1)));
    }
    return workTicks;
}

function recordSkill99Ctx(
    ctx: FastSimCtx, u: number, sk: number, before: number, delta: number,
    start: number, end: number, workTicks: number, rawWork: number,
    absorbed: number, hostStartForAbsorbed: number, hostSpanForAbsorbed: number,
): void {
    const needed = XP99 - before;
    let doneAt: number;
    if (absorbed > 0 && needed <= (absorbed / Math.max(1, rawWork)) * delta) {
        const absorbedShare = absorbed / Math.max(1, rawWork);
        const fracInHost = (needed / delta) / absorbedShare;
        doneAt = hostStartForAbsorbed + Math.min(hostSpanForAbsorbed, Math.ceil(fracInHost * hostSpanForAbsorbed));
    } else if (ctx.isLump[u]! || workTicks === 0) {
        doneAt = end;
    } else {
        doneAt = start + Math.min(workTicks, Math.ceil((needed / delta) * workTicks));
    }
    ctx.workSkillFinish[sk] = doneAt;
}

function runSimCheckpointedMask(
    ctx: FastSimCtx,
    orderIdx: Int32Array,
    prefixCk: FastCheckpoints,
    tailCk: FastCheckpoints,
    k0: number,
    kEnd: number,
): boolean {
    const N = ctx.N;
    const S = ctx.S;
    const P = ctx.P;
    const P2 = ctx.P2;
    const actFlags = ctx.actFlags;
    const reqMask0 = ctx.reqMask0, reqMask1 = ctx.reqMask1, reqMask2 = ctx.reqMask2, reqMask3 = ctx.reqMask3;
    const minQp = ctx.minQp;

    let d0 = prefixCk.done0[k0]!;
    let d1 = prefixCk.done1[k0]!;
    let d2 = prefixCk.done2[k0]!;
    let d3 = prefixCk.done3[k0]!;
    let qp = prefixCk.qp[k0]!;
    let coins = prefixCk.coins[k0]!;
    let farmRate = prefixCk.farmRate[k0]!;
    const liveAt = ctx.liveAt;

    // Fast-fail first step k0 BEFORE restoring 40+ floats from prefixCk (when k0 !== liveAt).
    if (k0 < N && k0 !== liveAt) {
        const u0 = orderIdx[k0]!;
        if (u0 < 0 || u0 >= N) return false;
        const w0 = u0 >> 5, b0 = 1 << (u0 & 31);
        if (w0 === 0 ? (d0 & b0) !== 0 : w0 === 1 ? (d1 & b0) !== 0 : w0 === 2 ? (d2 & b0) !== 0 : (d3 & b0) !== 0) return false;
        const fl0 = actFlags[u0]!;
        if ((fl0 & F_REQS) !== 0) {
            if ((d0 & reqMask0[u0]!) !== reqMask0[u0]! || (d1 & reqMask1[u0]!) !== reqMask1[u0]!
                || (d2 & reqMask2[u0]!) !== reqMask2[u0]! || (d3 & reqMask3[u0]!) !== reqMask3[u0]!) return false;
        }
        if (minQp[u0]! > qp) return false;
        if ((fl0 & (F_SHELF | F_TRAIN)) === 0 && ctx.coinCostFixed[u0]! > coins && farmRate <= 0) return false;
        if ((fl0 & F_MIN_LVL) !== 0) {
            const sBase0 = k0 * S, ckx0 = prefixCk.xp;
            const mlSkills0 = ctx.minLvlSkills[u0]!, mlXp0 = ctx.minLvlXp[u0]!;
            for (let m = 0; m < mlSkills0.length; m++) {
                if (ckx0[sBase0 + mlSkills0[m]!]! < mlXp0[m]!) return false;
            }
        }
    }

    const workXp = ctx.workXp;
    const workSkillFinish = ctx.workSkillFinish;
    const workSpare = ctx.workSpare;
    const workSold = ctx.workSold;
    const workShelfAt = ctx.workShelfAt;
    const workTrained = ctx.workTrained;

    const sBase = k0 * S;
    const ckx = prefixCk.xp, cksf = prefixCk.skillFinish;
    for (let s = 0; s < S; s++) {
        workXp[s] = ckx[sBase + s]!;
        workSkillFinish[s] = cksf[sBase + s]!;
    }
    const spc = ctx.spareCount;
    if (spc > 0) {
        const spBase = k0 * spc, cksp = prefixCk.spare;
        for (let j = 0; j < spc; j++) workSpare[j] = cksp[spBase + j]!;
    }
    const shc = ctx.shelfCount;
    if (shc > 0) {
        const shBase = k0 * shc, ckso = prefixCk.sold, cksa = prefixCk.shelfAt;
        for (let j = 0; j < shc; j++) { workSold[j] = ckso[shBase + j]!; workShelfAt[j] = cksa[shBase + j]!; }
    }
    const trc = ctx.trainCount;
    if (trc > 0) {
        const trBase = k0 * trc, cktr = prefixCk.trained;
        for (let j = 0; j < trc; j++) workTrained[j] = cktr[trBase + j]!;
    }
    let laws = prefixCk.laws[k0]!;
    let farmChargeRate = prefixCk.farmCharge[k0]!;
    let farmPlace = prefixCk.farmPlace[k0]!;
    let qpFinish = prefixCk.qpFinish[k0]!;
    let t = prefixCk.t[k0]!;
    let currentPlace = prefixCk.currentPlace[k0]!;
    let walkLevel = prefixCk.walkLevel[k0]!;
    let totalTravel = prefixCk.totalTravel[k0]!;
    let totalAbsorbed = prefixCk.totalAbsorbed[k0]!;
    let travelLegs = prefixCk.travelLegs[k0]!;
    let idleTicks = prefixCk.idleTicks[k0]!;
    let prevIdIdx = prefixCk.prevIdIdx[k0]!;
    let prevWorkTicks = prefixCk.prevWorkTicks[k0]!;
    let prevStart = prefixCk.prevStart[k0]!;
    let prevHostDead = prefixCk.prevHostDead[k0]!;
    let walkPlaneOff = walkLevel * P2;

    const tailWhole = tailCk.whole;
    const coinCostFixed = ctx.coinCostFixed, coinGainFixed = ctx.coinGainFixed, coinPerTick = ctx.coinPerTick;
    const trainSkill = ctx.trainSkill, trainTargetXp = ctx.trainTargetXp, trainXpPerTick = ctx.trainXpPerTick;
    const trainSlot = ctx.trainSlot, setupTicks = ctx.setupTicks, workFactor = ctx.workFactor;
    const fixedRawWork = ctx.fixedRawWork, qpGain = ctx.qpGain;
    const placeIdx = ctx.placeIdx, endPlaceIdx = ctx.endPlaceIdx;
    const walkTable = ctx.walkTable, earlyTicksTable = ctx.earlyTicksTable, teleTicksTable = ctx.teleTicksTable;
    const earlyLawsTable = ctx.earlyLawsTable, teleLawsTable = ctx.teleLawsTable;
    const gainedAmt = ctx.gainedAmt, gainedList = ctx.gainedList;
    const MAGIC_IDX = ctx.MAGIC_IDX, MAGIC_EARLY_TELE_XP = ctx.MAGIC_EARLY_TELE_XP, MAGIC_TELE_XP = ctx.MAGIC_TELE_XP;
    const maxQp = ctx.maxQp;

    let joinedK = -1;
    for (let k = k0; k < N; k++) {
        if (k === liveAt) {
            const lxp = ctx.liveXp;
            for (let s = 0; s < S; s++) {
                const vx = lxp[s]!;
                if (Number.isNaN(vx)) continue;
                workXp[s] = vx;
                workSkillFinish[s] = vx >= XP99 ? (workSkillFinish[s]! >= 0 ? workSkillFinish[s]! : t) : -1;
            }
            coins = ctx.liveCoins;
            if (ctx.liveHasLaws) laws = ctx.liveLaws;
        }
        if (tailWhole && k > kEnd
            && coins === tailCk.coins[k]! && currentPlace === tailCk.currentPlace[k]!
            && qp === tailCk.qp[k]! && laws === tailCk.laws[k]!
            && checkTailJoinCtx(ctx, tailCk, k, t, qpFinish, prevHostDead, farmRate, farmChargeRate, farmPlace,
                totalTravel, totalAbsorbed, idleTicks, prevIdIdx, prevWorkTicks, prevStart)) {
            joinedK = k;
            break;
        }

        const u = orderIdx[k]!;
        if (u < 0 || u >= N) return false;
        const w = u >> 5, bit = 1 << (u & 31);
        if (w === 0) { if ((d0 & bit) !== 0) return false; }
        else if (w === 1) { if ((d1 & bit) !== 0) return false; }
        else if (w === 2) { if ((d2 & bit) !== 0) return false; }
        else { if ((d3 & bit) !== 0) return false; }
        const fl = actFlags[u]!;
        if ((fl & F_REQS) !== 0) {
            if ((d0 & reqMask0[u]!) !== reqMask0[u]! || (d1 & reqMask1[u]!) !== reqMask1[u]!
                || (d2 & reqMask2[u]!) !== reqMask2[u]! || (d3 & reqMask3[u]!) !== reqMask3[u]!) return false;
        }

        let cost = coinCostFixed[u]!;
        let coinGain = coinGainFixed[u]!;
        const hasTr = (fl & F_TRAIN) !== 0;
        const trSk = hasTr ? trainSkill[u]! : -1;
        let need = hasTr ? Math.max(0, trainTargetXp[u]! - workXp[trSk]!) : 0;
        if ((fl & F_SHELF) !== 0) {
            handleShelfPreCtx(ctx, u, t, hasTr, need, cost);
            need = ctx.tmpNeed;
            cost = ctx.tmpCost;
        } else if (hasTr && need <= 0) {
            cost = 0;
        }
        if ((fl & F_BACK) !== 0 && need > 0) {
            coinGain += handleBackCoinsCtx(ctx, u, need);
        }

        if (cost > coins && farmRate <= 0) return false;
        if (minQp[u]! > qp) return false;
        if ((fl & F_MIN_LVL) !== 0) {
            const mlSkills = ctx.minLvlSkills[u]!;
            const mlXp = ctx.minLvlXp[u]!;
            for (let m = 0; m < mlSkills.length; m++) {
                if (workXp[mlSkills[m]!]! < mlXp[m]!) return false;
            }
        }
        if ((fl & F_MIN_COMBAT) !== 0 && fastCombatLevelCtx(ctx) < ctx.minCombatLvl[u]!) return false;

        if (need > 0 && (fl & F_SHELF) !== 0) {
            const sIdxs = ctx.shelfIdx[u]!;
            const sRest = ctx.shelfRestock[u]!;
            const bought = ctx.bought;
            for (let j = 0; j < sIdxs.length; j++) {
                const sIdx = sIdxs[j]!;
                const sold = workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0;
                const n = bought[j]!;
                if (sRest[j]! > 0 && sold <= 0 && n > 0) workShelfAt[sIdx] = t;
                workSold[sIdx] = sold + n;
            }
        }
        if (hasTr) {
            const ts = trainSlot[u]!;
            if (ts >= 0) workTrained[ts] = need;
        }

        const shortfall = cost - coins;
        if (shortfall > 0) {
            const farmed = Math.ceil(shortfall / farmRate);
            const farmWalk = farmPlace >= 0 && currentPlace >= 0 && currentPlace !== farmPlace
                ? walkTable[walkPlaneOff + currentPlace * P + farmPlace]!
                : 0;
            if (farmPlace >= 0) currentPlace = farmPlace;
            const farmRelogTicksTotal = Math.round((farmed * farmChargeRate) / RELOG_PENALTY_TICKS) * RELOG_PENALTY_TICKS;
            t += farmed + farmWalk + farmRelogTicksTotal;
            coins += farmed * farmRate;
        }
        coins -= cost;

        let rawWork = hasTr ? (need > 0 ? Math.ceil(need / trainXpPerTick[u]!) : 0) : fixedRawWork[u]!;
        let setup = 0;
        let gainedLen = 0;
        if (hasTr && need > 0) {
            setup = setupTicks[u]!;
            if (gainedAmt[trSk]! === 0) gainedList[gainedLen++] = trSk;
            gainedAmt[trSk]! += need;
            if ((fl & F_TRAIN_SIDE) !== 0) {
                const sSkills = ctx.trainSideSkills[u]!;
                const sMults = ctx.trainSideMults[u]!;
                for (let j = 0; j < sSkills.length; j++) {
                    const sk = sSkills[j]!;
                    if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                    gainedAmt[sk]! += Math.round(need * sMults[j]!);
                }
            }
        }
        if ((fl & F_RARE_DEMAND) !== 0) {
            handleRareDemandCtx(ctx, u, fl, hasTr, need, rawWork, setup, gainedLen, d0, d1, d2, d3);
            rawWork = ctx.tmpRawWork;
            setup = ctx.tmpSetup;
            gainedLen = ctx.tmpGainedLen;
        }
        if ((fl & F_FIXED_XP) !== 0 && (!hasTr || rawWork > 0)) {
            const fSk = ctx.fixedXpSkills[u]!;
            const fAmt = ctx.fixedXpAmts[u]!;
            for (let j = 0; j < fSk.length; j++) {
                const sk = fSk[j]!;
                if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                gainedAmt[sk]! += fAmt[j]!;
            }
        }

        let absorbed = 0;
        let workTicks = rawWork;
        let hostStartForAbsorbed = t;
        let hostSpanForAbsorbed = 0;
        if (prevHostDead > 0) {
            if ((fl & F_INSIDE) !== 0 && setup === 0 && workTicks > 0 && prevIdIdx === ctx.insideHostIdx[u]!) {
                absorbed = Math.min(workTicks, prevHostDead);
                workTicks -= absorbed;
                hostStartForAbsorbed = prevStart;
                hostSpanForAbsorbed = prevWorkTicks;
            }
            idleTicks += prevHostDead - absorbed;
        }
        workTicks += setup;
        const actionTicks = workTicks;
        if (workTicks > 0) {
            if ((fl & F_TOOL) !== 0) workTicks = handleToolFactorCtx(ctx, u, workTicks, d0, d1, d2, d3);
            else if ((fl & F_WF) !== 0) workTicks = Math.max(1, Math.round(workTicks * workFactor[u]!));
        }

        const qpDelta = qpGain[u]!;
        const hasForeground = workTicks > 0 || qpDelta > 0;
        const actPlace = placeIdx[u]!;
        if (actPlace >= 0 && hasForeground) {
            if (currentPlace >= 0 && actPlace !== currentPlace) {
                const baseOff = currentPlace * P + actPlace;
                const walkedTicks = walkTable[walkPlaneOff + baseOff]!;
                let travelTicks = walkedTicks;
                const early = qp < maxQp;
                if (laws > 0 && workXp[MAGIC_IDX]! >= (early ? MAGIC_EARLY_TELE_XP : MAGIC_TELE_XP)) {
                    const tTicks = (early ? earlyTicksTable : teleTicksTable)[baseOff]!;
                    const tLaws = (early ? earlyLawsTable : teleLawsTable)[baseOff]!;
                    const teleCoins = tLaws * TELEPORT_SHOP_COINS_PER_LAW;
                    if (tTicks < walkedTicks && tLaws <= laws && coins >= teleCoins) {
                        travelTicks = tTicks;
                        coins -= teleCoins;
                        laws -= tLaws;
                    }
                }
                if (travelTicks > 0) {
                    t += travelTicks;
                    totalTravel += travelTicks;
                    travelLegs++;
                }
            }
            currentPlace = endPlaceIdx[u]!;
        }
        if (hasForeground && (fl & F_RELOG) !== 0) {
            const xpRelogs = ctx.relogXpPer[u]! > 0 && hasTr && need > 0 ? Math.ceil(need / ctx.relogXpPer[u]!) : 0;
            t += (ctx.relogCount[u]! + xpRelogs) * RELOG_PENALTY_TICKS;
        }

        const start = t;
        const end = start + workTicks;
        t = end;
        totalAbsorbed += absorbed;

        for (let g = 0; g < gainedLen; g++) {
            const sk = gainedList[g]!;
            const delta = gainedAmt[sk]!;
            gainedAmt[sk] = 0;
            if (delta <= 0) continue;
            const before = workXp[sk]!;
            const after = before + delta;
            workXp[sk] = after;
            if (before < XP99 && after >= XP99 && workSkillFinish[sk]! < 0) {
                recordSkill99Ctx(ctx, u, sk, before, delta, start, end, workTicks, rawWork, absorbed, hostStartForAbsorbed, hostSpanForAbsorbed);
            }
        }

        if (qpDelta > 0) {
            const qpBefore = qp;
            qp += qpDelta;
            if (qpBefore < maxQp && qp >= maxQp && qpFinish < 0) qpFinish = end;
        }

        coins += coinGain + coinPerTick[u]! * actionTicks;
        if ((fl & F_COIN_FARM) !== 0) { farmRate = ctx.coinFarmRate[u]!; farmChargeRate = ctx.coinFarmCharge[u]!; farmPlace = actPlace; }
        if ((fl & F_LAW) !== 0) laws = ctx.lawFloat[u]! ? Math.max(laws, ctx.lawGain[u]!) : laws + ctx.lawGain[u]!;

        if (w === 0) d0 |= bit;
        else if (w === 1) d1 |= bit;
        else if (w === 2) d2 |= bit;
        else d3 |= bit;

        if ((fl & F_LEVEL_QUEST) !== 0) {
            walkLevel = computeWalkLevelCtx(ctx, d0, d1, d2, d3);
            walkPlaneOff = walkLevel * P2;
        }

        prevIdIdx = u;
        prevWorkTicks = workTicks;
        prevStart = start;
        prevHostDead = (fl & F_DEAD_TICKS) !== 0 && workTicks > 0
            ? (ctx.deadMaxShare[u]! ? Math.min(ctx.deadTicksRaw[u]!, Math.floor(workTicks * STUN_HOST_MAX_DEAD_SHARE)) : ctx.deadTicksRaw[u]!)
            : 0;
    }

    if (joinedK >= 0) {
        const shift = t - tailCk.t[joinedK]!;
        const eBase = N * S, tsf = tailCk.skillFinish, tx = tailCk.xp;
        for (let s = 0; s < S; s++) {
            const f = tsf[eBase + s]!;
            if (workSkillFinish[s]! < 0 && f >= 0) workSkillFinish[s] = f + shift;
            workXp[s] = tx[eBase + s]!;
        }
        if (qpFinish < 0 && tailCk.qpFinish[N]! >= 0) qpFinish = tailCk.qpFinish[N]! + shift;
        t = tailCk.t[N]! + shift;
    }

    let overallFinish = 0;
    for (let s = 0; s < S; s++) {
        const sf = workSkillFinish[s]!;
        if (sf < 0) { overallFinish = -1; break; }
        if (sf > overallFinish) overallFinish = sf;
    }

    let unfinishedBoards = 0;
    let boardTickSum = 0;
    const bc = ctx.boardCount, bk = ctx.boardKind;
    for (let b = 0; b < bc; b++) {
        const kind = bk[b]!;
        const finish = kind === -1 ? overallFinish : kind === -2 ? qpFinish : workSkillFinish[kind]!;
        if (finish < 0) unfinishedBoards++;
        else boardTickSum += finish;
    }
    ctx.resUnfin = unfinishedBoards;
    ctx.resRank = -1;
    ctx.resBoard = boardTickSum;
    ctx.resOverall = overallFinish;
    ctx.resQp = qpFinish;
    ctx.resEnd = t;
    return true;
}

function runSimCtx(
    ctx: FastSimCtx,
    orderIdx: Int32Array,
    fromCk: FastCheckpoints | null,
    recordCk: FastCheckpoints | null,
    knownK0 = -1,
    knownKEnd = -1,
    stopAt = ctx.N,
): boolean {
    const N = ctx.N;
    if (orderIdx.length !== N) { ctx.simFailedAt = 0; return false; }
    const partialRecord = stopAt < N;
    const S = ctx.S;
    const P = ctx.P;
    const P2 = ctx.P2;
    const useBitmask = ctx.useBitmask;

    let k0 = 0;
    if (knownK0 >= 0) {
        k0 = knownK0;
    } else if (fromCk && fromCk.valid && !recordCk) {
        const fOrd = fromCk.order;
        while (k0 < N && orderIdx[k0] === fOrd[k0]) k0++;
    }

    const workXp = ctx.workXp;
    const workSkillFinish = ctx.workSkillFinish;
    const workSpare = ctx.workSpare;
    const workSold = ctx.workSold;
    const workShelfAt = ctx.workShelfAt;
    const workTrained = ctx.workTrained;
    const workDone = ctx.workDone;

    let d0 = 0, d1 = 0, d2 = 0, d3 = 0;
    let qp: number, laws: number, coins: number, farmRate: number, farmChargeRate: number, farmPlace: number;
    let qpFinish: number, t: number, currentPlace: number, walkLevel: number;
    let totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number;
    let prevIdIdx: number, prevWorkTicks: number, prevStart: number, prevHostDead: number;

    if (k0 > 0 && fromCk) {
        if (useBitmask) {
            d0 = fromCk.done0[k0]!;
            d1 = fromCk.done1[k0]!;
            d2 = fromCk.done2[k0]!;
            d3 = fromCk.done3[k0]!;
        } else {
            workDone.fill(0);
            for (let i = 0; i < k0; i++) workDone[orderIdx[i]!] = 1;
        }
        const sBase = k0 * S;
        const ckx = fromCk.xp, cksf = fromCk.skillFinish;
        for (let s = 0; s < S; s++) {
            workXp[s] = ckx[sBase + s]!;
            workSkillFinish[s] = cksf[sBase + s]!;
        }
        const spc = ctx.spareCount;
        if (spc > 0) {
            const spBase = k0 * spc, cksp = fromCk.spare;
            for (let j = 0; j < spc; j++) workSpare[j] = cksp[spBase + j]!;
        }
        const shc = ctx.shelfCount;
        if (shc > 0) {
            const shBase = k0 * shc, ckso = fromCk.sold, cksa = fromCk.shelfAt;
            for (let j = 0; j < shc; j++) { workSold[j] = ckso[shBase + j]!; workShelfAt[j] = cksa[shBase + j]!; }
        }
        const trc = ctx.trainCount;
        if (trc > 0) {
            const trBase = k0 * trc, cktr = fromCk.trained;
            for (let j = 0; j < trc; j++) workTrained[j] = cktr[trBase + j]!;
        }
        qp = fromCk.qp[k0]!;
        laws = fromCk.laws[k0]!;
        coins = fromCk.coins[k0]!;
        farmRate = fromCk.farmRate[k0]!;
        farmChargeRate = fromCk.farmCharge[k0]!;
        farmPlace = fromCk.farmPlace[k0]!;
        qpFinish = fromCk.qpFinish[k0]!;
        t = fromCk.t[k0]!;
        currentPlace = fromCk.currentPlace[k0]!;
        walkLevel = fromCk.walkLevel[k0]!;
        totalTravel = fromCk.totalTravel[k0]!;
        totalAbsorbed = fromCk.totalAbsorbed[k0]!;
        travelLegs = fromCk.travelLegs[k0]!;
        idleTicks = fromCk.idleTicks[k0]!;
        prevIdIdx = fromCk.prevIdIdx[k0]!;
        prevWorkTicks = fromCk.prevWorkTicks[k0]!;
        prevStart = fromCk.prevStart[k0]!;
        prevHostDead = fromCk.prevHostDead[k0]!;
    } else {
        if (!useBitmask) workDone.fill(0);
        workXp.set(ctx.startXp);
        workSkillFinish.fill(-1);
        if (ctx.spareCount > 0) workSpare.fill(-1);
        if (ctx.shelfCount > 0) { workSold.fill(-1); workShelfAt.fill(-1); }
        if (ctx.trainCount > 0) workTrained.fill(-1);
        qp = 0; laws = 0; coins = START_COINS; farmRate = 0; farmChargeRate = 0; farmPlace = -1;
        qpFinish = -1; t = 0; currentPlace = -1; walkLevel = 0;
        totalTravel = 0; totalAbsorbed = 0; travelLegs = 0; idleTicks = 0;
        prevIdIdx = -1; prevWorkTicks = 0; prevStart = 0; prevHostDead = 0;
    }
    let walkPlaneOff = walkLevel * P2;

    const tail = fromCk && fromCk.valid && fromCk.whole && !recordCk ? fromCk : null;
    let kEnd = N;
    if (tail) {
        if (knownKEnd >= 0) {
            kEnd = knownKEnd;
        } else {
            const tOrd = tail.order;
            while (kEnd > k0 && orderIdx[kEnd - 1] === tOrd[kEnd - 1]) kEnd--;
        }
    }

    const actFlags = ctx.actFlags;
    const reqMask0 = ctx.reqMask0, reqMask1 = ctx.reqMask1, reqMask2 = ctx.reqMask2, reqMask3 = ctx.reqMask3;
    const coinCostFixed = ctx.coinCostFixed, coinGainFixed = ctx.coinGainFixed, coinPerTick = ctx.coinPerTick;
    const trainSkill = ctx.trainSkill, trainTargetXp = ctx.trainTargetXp, trainXpPerTick = ctx.trainXpPerTick;
    const trainSlot = ctx.trainSlot, setupTicks = ctx.setupTicks, workFactor = ctx.workFactor;
    const minQp = ctx.minQp, fixedRawWork = ctx.fixedRawWork, qpGain = ctx.qpGain;
    const placeIdx = ctx.placeIdx, endPlaceIdx = ctx.endPlaceIdx;
    const walkTable = ctx.walkTable, earlyTicksTable = ctx.earlyTicksTable, teleTicksTable = ctx.teleTicksTable;
    const earlyLawsTable = ctx.earlyLawsTable, teleLawsTable = ctx.teleLawsTable;
    const gainedAmt = ctx.gainedAmt, gainedList = ctx.gainedList;
    const MAGIC_IDX = ctx.MAGIC_IDX, MAGIC_EARLY_TELE_XP = ctx.MAGIC_EARLY_TELE_XP, MAGIC_TELE_XP = ctx.MAGIC_TELE_XP;
    const maxQp = ctx.maxQp, liveAt = ctx.liveAt;

    if (recordCk && !partialRecord) recordCk.valid = false;
    let wholeAll = true;
    let joinedK = -1;
    for (let k = k0; k < stopAt; k++) {
        if (k === liveAt) {
            const lxp = ctx.liveXp;
            for (let s = 0; s < S; s++) {
                const vx = lxp[s]!;
                if (Number.isNaN(vx)) continue;
                workXp[s] = vx;
                workSkillFinish[s] = vx >= XP99 ? (workSkillFinish[s]! >= 0 ? workSkillFinish[s]! : t) : -1;
            }
            coins = ctx.liveCoins;
            if (ctx.liveHasLaws) laws = ctx.liveLaws;
        }
        if (tail && k > kEnd
            && coins === tail.coins[k]! && currentPlace === tail.currentPlace[k]!
            && qp === tail.qp[k]! && laws === tail.laws[k]!
            && checkTailJoinCtx(ctx, tail, k, t, qpFinish, prevHostDead, farmRate, farmChargeRate, farmPlace,
                totalTravel, totalAbsorbed, idleTicks, prevIdIdx, prevWorkTicks, prevStart)) {
            joinedK = k;
            break;
        }
        if (recordCk && (!partialRecord || k > k0)) {
            saveStateToCtx(ctx, recordCk, k, d0, d1, d2, d3, qp, laws, coins, farmRate, farmChargeRate, farmPlace,
                qpFinish, t, currentPlace, walkLevel, totalTravel, totalAbsorbed, travelLegs, idleTicks,
                prevIdIdx, prevWorkTicks, prevStart, prevHostDead);
            if (!partialRecord && wholeAll && !isWholeStateCtx(ctx, t, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevStart, qpFinish)) wholeAll = false;
        }

        const u = orderIdx[k]!;
        if (u < 0 || u >= N) { ctx.simFailedAt = k; return false; }
        const fl = actFlags[u]!;
        if (useBitmask) {
            const w = u >> 5, bit = 1 << (u & 31);
            if (w === 0) { if ((d0 & bit) !== 0) { ctx.simFailedAt = k; return false; } }
            else if (w === 1) { if ((d1 & bit) !== 0) { ctx.simFailedAt = k; return false; } }
            else if (w === 2) { if ((d2 & bit) !== 0) { ctx.simFailedAt = k; return false; } }
            else { if ((d3 & bit) !== 0) { ctx.simFailedAt = k; return false; } }
            if ((fl & F_REQS) !== 0) {
                if ((d0 & reqMask0[u]!) !== reqMask0[u]! || (d1 & reqMask1[u]!) !== reqMask1[u]!
                    || (d2 & reqMask2[u]!) !== reqMask2[u]! || (d3 & reqMask3[u]!) !== reqMask3[u]!) { ctx.simFailedAt = k; return false; }
            }
        } else {
            if (workDone[u]!) { ctx.simFailedAt = k; return false; }
            if ((fl & F_REQS) !== 0) {
                const reqs = ctx.reqIds[u]!;
                for (let r = 0; r < reqs.length; r++) if (!workDone[reqs[r]!]!) { ctx.simFailedAt = k; return false; }
            }
        }

        let cost = coinCostFixed[u]!;
        let coinGain = coinGainFixed[u]!;
        const hasTr = (fl & F_TRAIN) !== 0;
        const trSk = hasTr ? trainSkill[u]! : -1;
        let need = hasTr ? Math.max(0, trainTargetXp[u]! - workXp[trSk]!) : 0;
        if ((fl & F_SHELF) !== 0) {
            handleShelfPreCtx(ctx, u, t, hasTr, need, cost);
            need = ctx.tmpNeed;
            cost = ctx.tmpCost;
        } else if (hasTr && need <= 0) {
            cost = 0;
        }
        if ((fl & F_BACK) !== 0 && need > 0) {
            coinGain += handleBackCoinsCtx(ctx, u, need);
        }

        if (cost > coins && farmRate <= 0) { ctx.simFailedAt = k; return false; }
        if (minQp[u]! > qp) { ctx.simFailedAt = k; return false; }
        if ((fl & F_MIN_LVL) !== 0) {
            const mlSkills = ctx.minLvlSkills[u]!;
            const mlXp = ctx.minLvlXp[u]!;
            for (let m = 0; m < mlSkills.length; m++) {
                if (workXp[mlSkills[m]!]! < mlXp[m]!) { ctx.simFailedAt = k; return false; }
            }
        }
        if ((fl & F_MIN_COMBAT) !== 0 && fastCombatLevelCtx(ctx) < ctx.minCombatLvl[u]!) { ctx.simFailedAt = k; return false; }

        if (need > 0 && (fl & F_SHELF) !== 0) {
            const sIdxs = ctx.shelfIdx[u]!;
            const sRest = ctx.shelfRestock[u]!;
            const bought = ctx.bought;
            for (let j = 0; j < sIdxs.length; j++) {
                const sIdx = sIdxs[j]!;
                const sold = workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0;
                const n = bought[j]!;
                if (sRest[j]! > 0 && sold <= 0 && n > 0) workShelfAt[sIdx] = t;
                workSold[sIdx] = sold + n;
            }
        }
        if (hasTr) {
            const ts = trainSlot[u]!;
            if (ts >= 0) workTrained[ts] = need;
        }

        const shortfall = cost - coins;
        if (shortfall > 0) {
            const farmed = Math.ceil(shortfall / farmRate);
            const farmWalk = farmPlace >= 0 && currentPlace >= 0 && currentPlace !== farmPlace
                ? walkTable[walkPlaneOff + currentPlace * P + farmPlace]!
                : 0;
            if (farmPlace >= 0) currentPlace = farmPlace;
            const farmRelogTicksTotal = Math.round((farmed * farmChargeRate) / RELOG_PENALTY_TICKS) * RELOG_PENALTY_TICKS;
            t += farmed + farmWalk + farmRelogTicksTotal;
            coins += farmed * farmRate;
        }
        coins -= cost;

        let rawWork = hasTr ? (need > 0 ? Math.ceil(need / trainXpPerTick[u]!) : 0) : fixedRawWork[u]!;
        let setup = 0;
        let gainedLen = 0;
        if (hasTr && need > 0) {
            setup = setupTicks[u]!;
            if (gainedAmt[trSk]! === 0) gainedList[gainedLen++] = trSk;
            gainedAmt[trSk]! += need;
            if ((fl & F_TRAIN_SIDE) !== 0) {
                const sSkills = ctx.trainSideSkills[u]!;
                const sMults = ctx.trainSideMults[u]!;
                for (let j = 0; j < sSkills.length; j++) {
                    const sk = sSkills[j]!;
                    if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                    gainedAmt[sk]! += Math.round(need * sMults[j]!);
                }
            }
        }
        if ((fl & F_RARE_DEMAND) !== 0) {
            handleRareDemandCtx(ctx, u, fl, hasTr, need, rawWork, setup, gainedLen, d0, d1, d2, d3);
            rawWork = ctx.tmpRawWork;
            setup = ctx.tmpSetup;
            gainedLen = ctx.tmpGainedLen;
        }
        if ((fl & F_FIXED_XP) !== 0 && (!hasTr || rawWork > 0)) {
            const fSk = ctx.fixedXpSkills[u]!;
            const fAmt = ctx.fixedXpAmts[u]!;
            for (let j = 0; j < fSk.length; j++) {
                const sk = fSk[j]!;
                if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                gainedAmt[sk]! += fAmt[j]!;
            }
        }

        let absorbed = 0;
        let workTicks = rawWork;
        let hostStartForAbsorbed = t;
        let hostSpanForAbsorbed = 0;
        if (prevHostDead > 0) {
            if ((fl & F_INSIDE) !== 0 && setup === 0 && workTicks > 0 && prevIdIdx === ctx.insideHostIdx[u]!) {
                absorbed = Math.min(workTicks, prevHostDead);
                workTicks -= absorbed;
                hostStartForAbsorbed = prevStart;
                hostSpanForAbsorbed = prevWorkTicks;
            }
            idleTicks += prevHostDead - absorbed;
        }
        workTicks += setup;
        const actionTicks = workTicks;
        if (workTicks > 0) {
            if ((fl & F_TOOL) !== 0) workTicks = handleToolFactorCtx(ctx, u, workTicks, d0, d1, d2, d3);
            else if ((fl & F_WF) !== 0) workTicks = Math.max(1, Math.round(workTicks * workFactor[u]!));
        }

        const qpDelta = qpGain[u]!;
        const hasForeground = workTicks > 0 || qpDelta > 0;
        const actPlace = placeIdx[u]!;
        if (actPlace >= 0 && hasForeground) {
            if (currentPlace >= 0 && actPlace !== currentPlace) {
                const baseOff = currentPlace * P + actPlace;
                const walkedTicks = walkTable[walkPlaneOff + baseOff]!;
                let travelTicks = walkedTicks;
                const early = qp < maxQp;
                if (laws > 0 && workXp[MAGIC_IDX]! >= (early ? MAGIC_EARLY_TELE_XP : MAGIC_TELE_XP)) {
                    const tTicks = (early ? earlyTicksTable : teleTicksTable)[baseOff]!;
                    const tLaws = (early ? earlyLawsTable : teleLawsTable)[baseOff]!;
                    const teleCoins = tLaws * TELEPORT_SHOP_COINS_PER_LAW;
                    if (tTicks < walkedTicks && tLaws <= laws && coins >= teleCoins) {
                        travelTicks = tTicks;
                        coins -= teleCoins;
                        laws -= tLaws;
                    }
                }
                if (travelTicks > 0) {
                    t += travelTicks;
                    totalTravel += travelTicks;
                    travelLegs++;
                }
            }
            currentPlace = endPlaceIdx[u]!;
        }
        if (hasForeground && (fl & F_RELOG) !== 0) {
            const xpRelogs = ctx.relogXpPer[u]! > 0 && hasTr && need > 0 ? Math.ceil(need / ctx.relogXpPer[u]!) : 0;
            t += (ctx.relogCount[u]! + xpRelogs) * RELOG_PENALTY_TICKS;
        }

        const start = t;
        const end = start + workTicks;
        t = end;
        totalAbsorbed += absorbed;

        for (let g = 0; g < gainedLen; g++) {
            const sk = gainedList[g]!;
            const delta = gainedAmt[sk]!;
            gainedAmt[sk] = 0;
            if (delta <= 0) continue;
            const before = workXp[sk]!;
            const after = before + delta;
            workXp[sk] = after;
            if (before < XP99 && after >= XP99 && workSkillFinish[sk]! < 0) {
                recordSkill99Ctx(ctx, u, sk, before, delta, start, end, workTicks, rawWork, absorbed, hostStartForAbsorbed, hostSpanForAbsorbed);
            }
        }

        if (qpDelta > 0) {
            const qpBefore = qp;
            qp += qpDelta;
            if (qpBefore < maxQp && qp >= maxQp && qpFinish < 0) qpFinish = end;
        }

        coins += coinGain + coinPerTick[u]! * actionTicks;
        if ((fl & F_COIN_FARM) !== 0) { farmRate = ctx.coinFarmRate[u]!; farmChargeRate = ctx.coinFarmCharge[u]!; farmPlace = actPlace; }
        if ((fl & F_LAW) !== 0) laws = ctx.lawFloat[u]! ? Math.max(laws, ctx.lawGain[u]!) : laws + ctx.lawGain[u]!;

        if (useBitmask) {
            const w = u >> 5, bit = 1 << (u & 31);
            if (w === 0) d0 |= bit;
            else if (w === 1) d1 |= bit;
            else if (w === 2) d2 |= bit;
            else d3 |= bit;
        } else {
            workDone[u] = 1;
        }
        if ((fl & F_LEVEL_QUEST) !== 0) {
            walkLevel = computeWalkLevelCtx(ctx, d0, d1, d2, d3);
            walkPlaneOff = walkLevel * P2;
        }

        prevIdIdx = u;
        prevWorkTicks = workTicks;
        prevStart = start;
        prevHostDead = (fl & F_DEAD_TICKS) !== 0 && workTicks > 0
            ? (ctx.deadMaxShare[u]! ? Math.min(ctx.deadTicksRaw[u]!, Math.floor(workTicks * STUN_HOST_MAX_DEAD_SHARE)) : ctx.deadTicksRaw[u]!)
            : 0;
    }

    if (partialRecord) {
        if (recordCk) {
            saveStateToCtx(ctx, recordCk, stopAt, d0, d1, d2, d3, qp, laws, coins, farmRate, farmChargeRate, farmPlace,
                qpFinish, t, currentPlace, walkLevel, totalTravel, totalAbsorbed, travelLegs, idleTicks,
                prevIdIdx, prevWorkTicks, prevStart, prevHostDead);
        }
        return true;
    }

    if (recordCk) {
        recordCk.order.set(orderIdx);
        saveStateToCtx(ctx, recordCk, N, d0, d1, d2, d3, qp, laws, coins, farmRate, farmChargeRate, farmPlace,
            qpFinish, t, currentPlace, walkLevel, totalTravel, totalAbsorbed, travelLegs, idleTicks,
            prevIdIdx, prevWorkTicks, prevStart, prevHostDead);
        if (wholeAll && !isWholeStateCtx(ctx, t, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevStart, qpFinish)) wholeAll = false;
        recordCk.whole = wholeAll;
        recordCk.valid = true;
    }

    if (joinedK >= 0 && tail) {
        const shift = t - tail.t[joinedK]!;
        const eBase = N * S, cksf = tail.skillFinish, ckx = tail.xp;
        for (let s = 0; s < S; s++) {
            const f = cksf[eBase + s]!;
            if (workSkillFinish[s]! < 0 && f >= 0) workSkillFinish[s] = f + shift;
            workXp[s] = ckx[eBase + s]!;
        }
        if (qpFinish < 0 && tail.qpFinish[N]! >= 0) qpFinish = tail.qpFinish[N]! + shift;
        t = tail.t[N]! + shift;
    }

    let overallFinish = 0;
    for (let s = 0; s < S; s++) {
        const sf = workSkillFinish[s]!;
        if (sf < 0) { overallFinish = -1; break; }
        if (sf > overallFinish) overallFinish = sf;
    }

    let unfinishedBoards = 0;
    let boardTickSum = 0;
    const bc = ctx.boardCount, bk = ctx.boardKind;
    for (let b = 0; b < bc; b++) {
        const kind = bk[b]!;
        const finish = kind === -1 ? overallFinish : kind === -2 ? qpFinish : workSkillFinish[kind]!;
        if (finish < 0) unfinishedBoards++;
        else boardTickSum += finish;
    }
    ctx.resUnfin = unfinishedBoards;
    ctx.resRank = -1;
    ctx.resBoard = boardTickSum;
    ctx.resOverall = overallFinish;
    ctx.resQp = qpFinish;
    ctx.resEnd = t;
    return true;
}

function isResBetterCtx(ctx: FastSimCtx, uB: number, rB: number, bB: number, oB: number, qB: number, eB: number): boolean {
    if (ctx.resUnfin !== uB) return ctx.resUnfin < uB;
    if (ctx.resBoard !== bB) return ctx.resBoard < bB;
    const rA = resolveRankSumCtx(ctx);
    if (rA !== rB) return rA < rB;
    const sumA = (ctx.resOverall < 0 ? Number.POSITIVE_INFINITY : ctx.resOverall) + (ctx.resQp < 0 ? Number.POSITIVE_INFINITY : ctx.resQp);
    const sumB = (oB < 0 ? Number.POSITIVE_INFINITY : oB) + (qB < 0 ? Number.POSITIVE_INFINITY : qB);
    if (sumA !== sumB) return sumA < sumB;
    return ctx.resEnd < eB;
}

function isBetterScore(
    uA: number, rA: number, bA: number, oA: number, qA: number, eA: number,
    uB: number, rB: number, bB: number, oB: number, qB: number, eB: number,
): boolean {
    if (uA !== uB) return uA < uB;
    if (bA !== bB) return bA < bB;
    if (rA !== rB) return rA < rB;
    const sumA = (oA < 0 ? Number.POSITIVE_INFINITY : oA) + (qA < 0 ? Number.POSITIVE_INFINITY : qA);
    const sumB = (oB < 0 ? Number.POSITIVE_INFINITY : oB) + (qB < 0 ? Number.POSITIVE_INFINITY : qB);
    if (sumA !== sumB) return sumA < sumB;
    return eA < eB;
}

function ensureDagTablesCtx(ctx: FastSimCtx): void {
    if (ctx.ancTable) return;
    const N = ctx.N;
    const ancTable = new Uint8Array(N * N);
    const descTable = new Uint8Array(N * N);
    const stackBuf = new Int32Array(N);
    const reqIds = ctx.reqIds, revDeps = ctx.revDeps;
    for (let root = 0; root < N; root++) {
        const aOff = root * N;
        let sp = 0;
        const rReqs = reqIds[root]!;
        for (let i = 0; i < rReqs.length; i++) {
            const r = rReqs[i]!;
            if (!ancTable[aOff + r] && r !== root) { ancTable[aOff + r] = 1; stackBuf[sp++] = r; }
        }
        while (sp > 0) {
            const m = stackBuf[--sp]!;
            const mReqs = reqIds[m]!;
            for (let i = 0; i < mReqs.length; i++) {
                const r = mReqs[i]!;
                if (!ancTable[aOff + r] && r !== root) { ancTable[aOff + r] = 1; stackBuf[sp++] = r; }
            }
        }
        const dOff = root * N;
        sp = 0;
        const rDeps = revDeps[root]!;
        for (let i = 0; i < rDeps.length; i++) {
            const d = rDeps[i]!;
            if (!descTable[dOff + d] && d !== root) { descTable[dOff + d] = 1; stackBuf[sp++] = d; }
        }
        while (sp > 0) {
            const m = stackBuf[--sp]!;
            const mDeps = revDeps[m]!;
            for (let i = 0; i < mDeps.length; i++) {
                const d = mDeps[i]!;
                if (!descTable[dOff + d] && d !== root) { descTable[dOff + d] = 1; stackBuf[sp++] = d; }
            }
        }
    }
    ctx.ancTable = ancTable;
    ctx.descTable = descTable;
}

function searchFromCtx(ctx: FastSimCtx, seedIds: readonly string[], maxBlock: number) {
    const N = ctx.N;
    const order = new Int32Array(N);
    if (seedIds.length !== N) return null;
    for (let i = 0; i < N; i++) {
        const idx = ctx.idToIdx.get(seedIds[i]!);
        if (idx === undefined) return null;
        order[i] = idx;
    }
    let ckA = ctx.ckA;
    let ckB = ctx.ckB;
    if (!runSimCtx(ctx, order, null, ckA)) return null;
    let bUnfin = ctx.resUnfin, bRank = resolveRankSumCtx(ctx), bBoard = ctx.resBoard, bOverall = ctx.resOverall, bQp = ctx.resQp, bEnd = ctx.resEnd;

    ensureDagTablesCtx(ctx);
    const aTbl = ctx.ancTable!, dTbl = ctx.descTable!;
    const reqIds = ctx.reqIds, revDeps = ctx.revDeps;
    const restBuf = ctx.restBuf, candBuf = ctx.candBuf, restPos = ctx.restPos;
    const pulledBuf = ctx.pulledBuf, nonMarkedBuf = ctx.nonMarkedBuf, startSnap = ctx.startSnap, bestCandBuf = ctx.bestCandBuf, posOf = ctx.posOf;

    for (let pass = 0; pass < MAX_SEARCH_PASSES; pass++) {
        let improved = false;
        for (let len = 1; len <= maxBlock; len++) {
            for (let i = 0; i + len <= N; i++) {
                const restLen = N - len;
                for (let p = 0; p < i; p++) { restBuf[p] = order[p]!; restPos[order[p]!] = p; }
                for (let p = i; p < i + len; p++) restPos[order[p]!] = -1;
                for (let p = i + len; p < N; p++) { restBuf[p - len] = order[p]!; restPos[order[p]!] = p - len; }

                let minJ = 0, maxJ = restLen;
                for (let p = i; p < i + len; p++) {
                    const bIdx = order[p]!;
                    const bReqs = reqIds[bIdx]!;
                    for (let r = 0; r < bReqs.length; r++) {
                        const rp = restPos[bReqs[r]!]!;
                        if (rp >= 0 && rp + 1 > minJ) minJ = rp + 1;
                    }
                    const bDeps = revDeps[bIdx]!;
                    for (let d = 0; d < bDeps.length; d++) {
                        const dp = restPos[bDeps[d]!]!;
                        if (dp >= 0 && dp < maxJ) maxJ = dp;
                    }
                }

                let bestPos = -1;
                if (minJ <= maxJ) {
                    const leftEnd = maxJ < i ? maxJ : i - 1;
                    if (minJ <= leftEnd) {
                        for (let p = 0; p < minJ; p++) candBuf[p] = restBuf[p]!;
                        for (let c = 0; c < len; c++) candBuf[minJ + c] = order[i + c]!;
                        for (let p = minJ; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                        const kEndLeft = i + len;
                        for (let j = minJ; j <= leftEnd; j++) {
                            if (j > minJ) {
                                const incoming = candBuf[j - 1 + len]!;
                                for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                candBuf[j - 1] = incoming;
                            }
                            const ok = ctx.useBitmask
                                ? runSimCheckpointedMask(ctx, candBuf, ckA, ckA, j, kEndLeft)
                                : runSimCtx(ctx, candBuf, ckA, null, j, kEndLeft);
                            if (ok && isResBetterCtx(ctx, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                                bUnfin = ctx.resUnfin; bRank = resolveRankSumCtx(ctx); bBoard = ctx.resBoard; bOverall = ctx.resOverall; bQp = ctx.resQp; bEnd = ctx.resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    const rightStart = minJ > i + 1 ? minJ : i + 1;
                    if (rightStart <= maxJ) {
                        const usePrefix = ctx.useBitmask && (maxJ - rightStart >= 2);
                        let rightLimit = maxJ;
                        if (usePrefix) {
                            const okRest = runSimCtx(ctx, restBuf, ckA, ctx.restCk, i, N, maxJ);
                            rightLimit = okRest ? maxJ : ctx.simFailedAt;
                        }
                        if (rightStart <= rightLimit) {
                            for (let p = 0; p < rightStart; p++) candBuf[p] = restBuf[p]!;
                            for (let c = 0; c < len; c++) candBuf[rightStart + c] = order[i + c]!;
                            for (let p = rightStart; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                            for (let j = rightStart; j <= rightLimit; j++) {
                                if (j > rightStart) {
                                    const incoming = candBuf[j - 1 + len]!;
                                    for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                    candBuf[j - 1] = incoming;
                                }
                                const ok = usePrefix
                                    ? runSimCheckpointedMask(ctx, candBuf, ctx.restCk, ckA, j, j + len)
                                    : ctx.useBitmask
                                        ? runSimCheckpointedMask(ctx, candBuf, ckA, ckA, i, j + len)
                                        : runSimCtx(ctx, candBuf, ckA, null, i, j + len);
                                if (ok && isResBetterCtx(ctx, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                                    bUnfin = ctx.resUnfin; bRank = resolveRankSumCtx(ctx); bBoard = ctx.resBoard; bOverall = ctx.resOverall; bQp = ctx.resQp; bEnd = ctx.resEnd;
                                    bestPos = j;
                                }
                            }
                        }
                    }
                }
                if (bestPos !== -1) {
                    for (let k = 0; k < len; k++) candBuf[k] = order[i + k]!;
                    for (let p = 0; p < bestPos; p++) order[p] = restBuf[p]!;
                    for (let k = 0; k < len; k++) order[bestPos + k] = candBuf[k]!;
                    for (let p = bestPos; p < restLen; p++) order[p + len] = restBuf[p]!;
                    runSimCtx(ctx, order, null, ckB);
                    const tmp = ckA; ckA = ckB; ckB = tmp;
                    improved = true;
                }
            }
        }

        // fastChainMovePass (DAG-only requires matching annotate=false best.order === [])
        startSnap.set(order);
        for (let p = 0; p < N; p++) posOf[order[p]!] = p;
        let chainImproved = false;
        for (let si = 0; si < N; si++) {
            const id = startSnap[si]!;
            const i = posOf[id]!;
            const aOff = id * N;
            const dOff = id * N;
            let hasBestCand = false;

            for (let j = 0; j < i; j++) {
                if (aTbl[aOff + order[j]!]) continue;
                let pLen = 0, nmLen = 0;
                for (let p = j; p < i; p++) {
                    const x = order[p]!;
                    if (aTbl[aOff + x]) pulledBuf[pLen++] = x;
                    else nonMarkedBuf[nmLen++] = x;
                }
                if (pLen === 0) continue;
                for (let p = 0; p < j; p++) candBuf[p] = order[p]!;
                for (let p = 0; p < pLen; p++) candBuf[j + p] = pulledBuf[p]!;
                candBuf[j + pLen] = id;
                for (let p = 0; p < nmLen; p++) candBuf[j + pLen + 1 + p] = nonMarkedBuf[p]!;
                for (let p = i + 1; p < N; p++) candBuf[p] = order[p]!;
                const okLeft = ctx.useBitmask ? runSimCheckpointedMask(ctx, candBuf, ckA, ckA, j, i + 1) : runSimCtx(ctx, candBuf, ckA, null, j, i + 1);
                if (okLeft && isResBetterCtx(ctx, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                    bUnfin = ctx.resUnfin; bRank = resolveRankSumCtx(ctx); bBoard = ctx.resBoard; bOverall = ctx.resOverall; bQp = ctx.resQp; bEnd = ctx.resEnd;
                    bestCandBuf.set(candBuf);
                    hasBestCand = true;
                }
            }
            for (let j = i + 1; j < N; j++) {
                if (dTbl[dOff + order[j]!]) continue;
                let psLen = 0, nmLen = 0;
                for (let p = i + 1; p <= j; p++) {
                    const x = order[p]!;
                    if (dTbl[dOff + x]) pulledBuf[psLen++] = x;
                    else nonMarkedBuf[nmLen++] = x;
                }
                if (psLen === 0) continue;
                for (let p = 0; p < i; p++) candBuf[p] = order[p]!;
                for (let p = 0; p < nmLen; p++) candBuf[i + p] = nonMarkedBuf[p]!;
                candBuf[i + nmLen] = id;
                for (let p = 0; p < psLen; p++) candBuf[i + nmLen + 1 + p] = pulledBuf[p]!;
                for (let p = j + 1; p < N; p++) candBuf[p] = order[p]!;
                const okRight = ctx.useBitmask ? runSimCheckpointedMask(ctx, candBuf, ckA, ckA, i, j + 1) : runSimCtx(ctx, candBuf, ckA, null, i, j + 1);
                if (okRight && isResBetterCtx(ctx, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                    bUnfin = ctx.resUnfin; bRank = resolveRankSumCtx(ctx); bBoard = ctx.resBoard; bOverall = ctx.resOverall; bQp = ctx.resQp; bEnd = ctx.resEnd;
                    bestCandBuf.set(candBuf);
                    hasBestCand = true;
                }
            }
            if (hasBestCand) {
                order.set(bestCandBuf);
                for (let p = 0; p < N; p++) posOf[order[p]!] = p;
                runSimCtx(ctx, order, null, ckB);
                const tmp = ckA; ckA = ckB; ckB = tmp;
                chainImproved = true;
            }
        }
        if (chainImproved) improved = true;
        if (!improved) break;
    }
    return { order, ck: ckA, unfin: bUnfin, rank: bRank, board: bBoard, overall: bOverall, qp: bQp, end: bEnd };
}

function kickAndFocusCtx(
    ctx: FastSimCtx, startOrder: Int32Array,
    sUnfin: number, sRank: number, sBoard: number, sOverall: number, sQp: number, sEnd: number,
): Int32Array {
    const N = ctx.N;
    const bestOrder = new Int32Array(startOrder);
    if (N < 4) return bestOrder;
    let bUnfin = sUnfin, bRank = sRank, bBoard = sBoard, bOverall = sOverall, bQp = sQp, bEnd = sEnd;
    let ckBest = ctx.ckA;
    let ckFocus = ctx.ckB;
    let ckSwap = ctx.ckC;
    runSimCtx(ctx, bestOrder, null, ckBest);

    let rng = KICK_RANDOM_SEED;
    const rand = (k: number) => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return (rng >>> 8) % k;
    };
    const workOrder = new Int32Array(N);
    const dirty = new Uint8Array(N);
    const sites = new Int32Array(KICK_MOVES * 2);
    const mark = (lo: number, hi: number) => {
        const a = Math.max(0, lo), b = Math.min(N - 1, hi);
        for (let p = a; p <= b; p++) dirty[p] = 1;
    };
    const reqIds = ctx.reqIds, revDeps = ctx.revDeps;
    const restBuf = ctx.restBuf, candBuf = ctx.candBuf, restPos = ctx.restPos, pulledBuf = ctx.pulledBuf;

    for (let k = 0; k < KICKS; k++) {
        let kickedOk = false;
        for (let tries = 0; tries < 50 && !kickedOk; tries++) {
            workOrder.set(bestOrder);
            for (let m = 0; m < KICK_MOVES; m++) {
                const len = 1 + rand(3);
                const i = rand(N - len + 1);
                for (let c = 0; c < len; c++) pulledBuf[c] = workOrder[i + c]!;
                const tailLen = N - (i + len);
                if (tailLen > 0) workOrder.copyWithin(i, i + len, N);
                const curLen = N - len;
                const j = Math.max(0, Math.min(curLen, i + rand(2 * KICK_SPAN + 1) - KICK_SPAN));
                if (curLen - j > 0) workOrder.copyWithin(j + len, j, curLen);
                for (let c = 0; c < len; c++) workOrder[j + c] = pulledBuf[c]!;
                sites[m * 2] = i;
                sites[m * 2 + 1] = j;
            }
            if (runSimCtx(ctx, workOrder, ckBest, null)) {
                kickedOk = true;
            }
        }
        if (!kickedOk) continue;

        runSimCtx(ctx, workOrder, null, ckFocus);
        let fUnfin = ctx.resUnfin, fRank = resolveRankSumCtx(ctx), fBoard = ctx.resBoard, fOverall = ctx.resOverall, fQp = ctx.resQp, fEnd = ctx.resEnd;
        dirty.fill(0);
        for (let s = 0; s < KICK_MOVES * 2; s++) {
            const p = sites[s]!;
            mark(p - KICK_MARK, p + KICK_MARK);
        }
        const maxBlock = BLOCK_SIZES[0];
        for (let guard = 0; guard < N * MAX_SEARCH_PASSES; guard++) {
            let i = -1;
            for (let p = 0; p < N; p++) if (dirty[p]) { i = p; break; }
            if (i < 0) break;
            dirty[i] = 0;
            for (let len = 1; len <= maxBlock && i + len <= N; len++) {
                const restLen = N - len;
                for (let p = 0; p < i; p++) { restBuf[p] = workOrder[p]!; restPos[workOrder[p]!] = p; }
                for (let p = i; p < i + len; p++) restPos[workOrder[p]!] = -1;
                for (let p = i + len; p < N; p++) { restBuf[p - len] = workOrder[p]!; restPos[workOrder[p]!] = p - len; }

                let minJ = Math.max(0, i - KICK_WINDOW);
                let maxJ = Math.min(restLen, i + KICK_WINDOW);
                for (let p = i; p < i + len; p++) {
                    const bIdx = workOrder[p]!;
                    const bReqs = reqIds[bIdx]!;
                    for (let r = 0; r < bReqs.length; r++) {
                        const rp = restPos[bReqs[r]!]!;
                        if (rp >= 0 && rp + 1 > minJ) minJ = rp + 1;
                    }
                    const bDeps = revDeps[bIdx]!;
                    for (let d = 0; d < bDeps.length; d++) {
                        const dp = restPos[bDeps[d]!]!;
                        if (dp >= 0 && dp < maxJ) maxJ = dp;
                    }
                }

                let bestPos = -1;
                if (minJ <= maxJ) {
                    const leftEnd = maxJ < i ? maxJ : i - 1;
                    if (minJ <= leftEnd) {
                        for (let p = 0; p < minJ; p++) candBuf[p] = restBuf[p]!;
                        for (let c = 0; c < len; c++) candBuf[minJ + c] = workOrder[i + c]!;
                        for (let p = minJ; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                        const kEndLeft = i + len;
                        for (let j = minJ; j <= leftEnd; j++) {
                            if (j > minJ) {
                                const incoming = candBuf[j - 1 + len]!;
                                for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                candBuf[j - 1] = incoming;
                            }
                            const ok = ctx.useBitmask
                                ? runSimCheckpointedMask(ctx, candBuf, ckFocus, ckFocus, j, kEndLeft)
                                : runSimCtx(ctx, candBuf, ckFocus, null, j, kEndLeft);
                            if (ok && isResBetterCtx(ctx, fUnfin, fRank, fBoard, fOverall, fQp, fEnd)) {
                                fUnfin = ctx.resUnfin; fRank = resolveRankSumCtx(ctx); fBoard = ctx.resBoard; fOverall = ctx.resOverall; fQp = ctx.resQp; fEnd = ctx.resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    const rightStart = minJ > i + 1 ? minJ : i + 1;
                    if (rightStart <= maxJ) {
                        const usePrefix = ctx.useBitmask && (maxJ - rightStart >= 2);
                        let rightLimit = maxJ;
                        if (usePrefix) {
                            const okRest = runSimCtx(ctx, restBuf, ckFocus, ctx.restCk, i, N, maxJ);
                            rightLimit = okRest ? maxJ : ctx.simFailedAt;
                        }
                        if (rightStart <= rightLimit) {
                            for (let p = 0; p < rightStart; p++) candBuf[p] = restBuf[p]!;
                            for (let c = 0; c < len; c++) candBuf[rightStart + c] = workOrder[i + c]!;
                            for (let p = rightStart; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                            for (let j = rightStart; j <= rightLimit; j++) {
                                if (j > rightStart) {
                                    const incoming = candBuf[j - 1 + len]!;
                                    for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                    candBuf[j - 1] = incoming;
                                }
                                const ok = usePrefix
                                    ? runSimCheckpointedMask(ctx, candBuf, ctx.restCk, ckFocus, j, j + len)
                                    : ctx.useBitmask
                                        ? runSimCheckpointedMask(ctx, candBuf, ckFocus, ckFocus, i, j + len)
                                        : runSimCtx(ctx, candBuf, ckFocus, null, i, j + len);
                                if (ok && isResBetterCtx(ctx, fUnfin, fRank, fBoard, fOverall, fQp, fEnd)) {
                                    fUnfin = ctx.resUnfin; fRank = resolveRankSumCtx(ctx); fBoard = ctx.resBoard; fOverall = ctx.resOverall; fQp = ctx.resQp; fEnd = ctx.resEnd;
                                    bestPos = j;
                                }
                            }
                        }
                    }
                }
                if (bestPos !== -1) {
                    for (let c = 0; c < len; c++) candBuf[c] = workOrder[i + c]!;
                    for (let p = 0; p < bestPos; p++) workOrder[p] = restBuf[p]!;
                    for (let c = 0; c < len; c++) workOrder[bestPos + c] = candBuf[c]!;
                    for (let p = bestPos; p < restLen; p++) workOrder[p + len] = restBuf[p]!;
                    runSimCtx(ctx, workOrder, null, ckSwap);
                    const tmp = ckFocus; ckFocus = ckSwap; ckSwap = tmp;
                    mark(Math.min(i, bestPos) - KICK_MARK, Math.max(i, bestPos) + len + KICK_MARK);
                    break;
                }
            }
        }

        if (isBetterScore(fUnfin, fRank, fBoard, fOverall, fQp, fEnd, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
            bUnfin = fUnfin; bRank = fRank; bBoard = fBoard; bOverall = fOverall; bQp = fQp; bEnd = fEnd;
            bestOrder.set(workOrder);
            runSimCtx(ctx, bestOrder, null, ckSwap);
            const tmp = ckBest; ckBest = ckSwap; ckSwap = tmp;
        }
    }
    return bestOrder;
}

function evalForTestCtx(ctx: FastSimCtx, orderedIds: readonly string[], baseIds?: readonly string[]): FastScore {
    const N = ctx.N;
    if (orderedIds.length !== N) return { ok: false };
    const ord = new Int32Array(N);
    for (let i = 0; i < N; i++) {
        const idx = ctx.idToIdx.get(orderedIds[i]!);
        if (idx === undefined) return { ok: false };
        ord[i] = idx;
    }
    let ck: FastCheckpoints | null = null;
    if (baseIds && baseIds.length === N) {
        const bOrd = new Int32Array(N);
        let bOk = true;
        for (let i = 0; i < N; i++) {
            const idx = ctx.idToIdx.get(baseIds[i]!);
            if (idx === undefined) { bOk = false; break; }
            bOrd[i] = idx;
        }
        if (bOk) {
            const testCk = ctx.testCk;
            let sameBase = testCk.valid;
            if (sameBase) {
                const prev = testCk.order;
                for (let i = 0; i < N; i++) if (prev[i] !== bOrd[i]) { sameBase = false; break; }
            }
            if (sameBase) {
                ck = testCk;
            } else if (runSimCtx(ctx, bOrd, null, testCk)) {
                ck = testCk;
            }
        }
    }
    if (!runSimCtx(ctx, ord, ck, null)) return { ok: false };
    return {
        ok: true,
        unfinishedBoards: ctx.resUnfin,
        rankSum: resolveRankSumCtx(ctx),
        boardTickSum: ctx.resBoard,
        overallFinish: ctx.resOverall < 0 ? null : ctx.resOverall,
        qpFinish: ctx.resQp < 0 ? null : ctx.resQp,
        endTick: ctx.resEnd,
    };
}

function compileFastSim(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    live?: LiveStart,
) {
    const N = activities.length;
    const { skills, boards, maxQp } = ironmanTarget(new Map(activities.map(a => [a.id, a])));
    const S = skills.length;
    const liveAt = live ? live.at : -1;
    const liveXp = new Float64Array(S).fill(NaN);
    if (live) for (let s = 0; s < S; s++) liveXp[s] = live.xp[skills[s]!] ?? NaN;
    const idToIdx = new Map<string, number>();
    for (let i = 0; i < N; i++) idToIdx.set(activities[i]!.id, i);

    const skillToIdx = new Map<Skill, number>();
    for (let s = 0; s < S; s++) skillToIdx.set(skills[s]!, s);
    const MAGIC_IDX = skillToIdx.get('magic')!;
    const MAGIC_TELE_XP = XP_LEVELS[TELEPORT_MAGIC_LEVEL]!;
    const MAGIC_EARLY_TELE_XP = XP_LEVELS[EARLY_TELEPORT_MAGIC_LEVEL]!;

    // Board thresholds
    const boardCount = boards.length;
    const boardKind = new Int32Array(boardCount);
    const boardThresh: Float64Array[] = new Array(boardCount);
    for (let b = 0; b < boardCount; b++) {
        const id = boards[b]!;
        boardKind[b] = id === 'overall' ? -1 : id === 'questpoints' ? -2 : skillToIdx.get(id as Skill)!;
        const rows = snapshot.boards.get(id)?.slice(0, RANKED_ROWS);
        if (!rows || rows.length === 0) {
            boardThresh[b] = new Float64Array(0);
        } else {
            let maxScore = skills.length > SKILLS.length ? publicBoardLevel(id) : 0;
            for (let i = 0; i < rows.length; i++) if (rows[i]!.level > maxScore) maxScore = rows[i]!.level;
            const th = new Float64Array(rows.length);
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i]!;
                th[i] = r.level < maxScore ? Number.POSITIVE_INFINITY : r.ticks;
            }
            boardThresh[b] = th;
        }
    }

    // Places & travel matrix compilation
    const placeToIdx = new Map<string, number>();
    const places: string[] = [];
    for (const a of activities) {
        for (const p of [a.place, a.endPlace]) {
            if (p && !placeToIdx.has(p)) {
                placeToIdx.set(p, places.length);
                places.push(p);
            }
        }
    }
    const P = places.length;
    const P2 = P * P;
    const travel = loadTravel();
    const rawLevels: TravelMatrix[] = travel.levels?.length ? travel.levels : [travel];
    const L = rawLevels.length;
    const walkTable = new Float64Array(L * P * P);
    const teleTicksTable = new Float64Array(P * P);
    const teleLawsTable = new Float64Array(P * P);
    const earlyTicksTable = new Float64Array(P * P);
    const earlyLawsTable = new Float64Array(P * P);
    for (let l = 0; l < L; l++) {
        const m = rawLevels[l]!;
        for (let u = 0; u < P; u++) {
            for (let v = 0; v < P; v++) {
                if (u !== v) walkTable[(l * P + u) * P + v] = travelIn(m, places[u]!, places[v]!, mode, false).ticks;
            }
        }
    }
    for (let u = 0; u < P; u++) {
        for (let v = 0; v < P; v++) {
            if (u !== v) {
                const tr = travelIn(travel.teleport, places[u]!, places[v]!, mode, true);
                teleTicksTable[u * P + v] = tr.ticks;
                teleLawsTable[u * P + v] = tr.laws;
                const er = travelIn(teleportMatrix(true), places[u]!, places[v]!, mode, true);
                earlyTicksTable[u * P + v] = er.ticks;
                earlyLawsTable[u * P + v] = er.laws;
            }
        }
    }
    const useBitmask = N <= 128;
    const levelPossible = new Uint8Array(L);
    const levelAfterIds: Int32Array[] = new Array(L);
    const levelMask0 = new Int32Array(L);
    const levelMask1 = new Int32Array(L);
    const levelMask2 = new Int32Array(L);
    const levelMask3 = new Int32Array(L);
    const isLevelQuest = new Uint8Array(N);
    const lvlQSet = levelQuestIds();
    for (let i = 0; i < N; i++) if (lvlQSet.has(activities[i]!.id)) isLevelQuest[i] = 1;
    for (let l = 0; l < L; l++) {
        const after = (rawLevels[l] as TravelMatrix & { after?: string[] }).after ?? [];
        const arr = new Int32Array(after.length);
        let ok = 1;
        for (let i = 0; i < after.length; i++) {
            const idx = idToIdx.get(after[i]!);
            if (idx === undefined) { ok = 0; break; }
            arr[i] = idx;
            if (useBitmask) {
                const w = idx >> 5, bit = 1 << (idx & 31);
                if (w === 0) levelMask0[l]! |= bit;
                else if (w === 1) levelMask1[l]! |= bit;
                else if (w === 2) levelMask2[l]! |= bit;
                else levelMask3[l]! |= bit;
            }
        }
        levelPossible[l] = ok;
        levelAfterIds[l] = arr;
    }

    // Dependencies (requires + reverse dependents)
    const reqIds: Int32Array[] = new Array(N);
    const reqMask0 = new Int32Array(N);
    const reqMask1 = new Int32Array(N);
    const reqMask2 = new Int32Array(N);
    const reqMask3 = new Int32Array(N);
    const revLists: number[][] = Array.from({ length: N }, () => []);
    for (let i = 0; i < N; i++) {
        const reqs = activities[i]!.requires ?? [];
        const arr = new Int32Array(reqs.length);
        for (let r = 0; r < reqs.length; r++) {
            const rIdx = idToIdx.get(reqs[r]!)!;
            arr[r] = rIdx;
            revLists[rIdx]!.push(i);
            if (useBitmask) {
                const w = rIdx >> 5, bit = 1 << (rIdx & 31);
                if (w === 0) reqMask0[i]! |= bit;
                else if (w === 1) reqMask1[i]! |= bit;
                else if (w === 2) reqMask2[i]! |= bit;
                else reqMask3[i]! |= bit;
            }
        }
        reqIds[i] = arr;
    }
    const revDeps: Int32Array[] = revLists.map(l => Int32Array.from(l));

    // Only allocate workTrained slots for train activities actually read by some `coins.back` or `suppliedBy`.
    const observedTrainIds = new Set<string>();
    for (let i = 0; i < N; i++) {
        const a = activities[i]!;
        if (a.coins?.back) {
            observedTrainIds.add(a.coins.back.from);
            if (a.coins.back.alsoFrom) for (const f of a.coins.back.alsoFrom) observedTrainIds.add(f.from);
        }
        if (a.suppliedBy) for (const s of a.suppliedBy) observedTrainIds.add(s.id);
    }

    // Per-activity precompiled descriptors
    const placeIdx = new Int32Array(N);
    const endPlaceIdx = new Int32Array(N);
    const qpGain = new Float64Array(N);
    const minQp = new Float64Array(N);
    const minCombatLvl = new Float64Array(N);
    const minLvlSkills: Int32Array[] = new Array(N);
    const minLvlXp: Float64Array[] = new Array(N);
    const fixedRawWork = new Float64Array(N);
    const hasTrain = new Uint8Array(N);
    const trainSkill = new Int32Array(N);
    const trainTargetXp = new Float64Array(N);
    const trainXpPerTick = new Float64Array(N);
    const setupTicks = new Float64Array(N);
    const workFactor = new Float64Array(N);
    const trainSideSkills: Int32Array[] = new Array(N);
    const trainSideMults: Float64Array[] = new Array(N);
    const trainSlot = new Int32Array(N).fill(-1);
    let trainCount = 0;

    const hasSpare = new Uint8Array(N);
    const spareSlot = new Int32Array(N).fill(-1);
    const spareUseTicks = new Float64Array(N);
    const spareXpSkills: Int32Array[] = new Array(N);
    const spareXpAmts: Float64Array[] = new Array(N);
    let spareCount = 0;

    const fixedXpSkills: Int32Array[] = new Array(N);
    const fixedXpAmts: Float64Array[] = new Array(N);
    const insideHostIdx = new Int32Array(N).fill(-1);
    const toolFactors: Float64Array[] = new Array(N);
    const toolRows: Int32Array[][] = new Array(N);
    const deadTicksRaw = new Float64Array(N);
    const deadMaxShare = new Uint8Array(N);
    const isLump = new Uint8Array(N);
    const lawGain = new Float64Array(N);
    const lawFloat = new Uint8Array(N);

    const coinCostFixed = new Float64Array(N);
    const coinGainFixed = new Float64Array(N);
    const coinPerTick = new Float64Array(N);
    const coinFarm = new Uint8Array(N);
    const coinFarmRate = new Float64Array(N);
    const coinFarmCharge = new Float64Array(N);
    const farmChargeByRate = new Map<number, number>();
    const relogCount = new Float64Array(N);
    const relogXpPer = new Float64Array(N);
    const shelfIdx: Int32Array[] = new Array(N);
    const shelfUnitCost: Float64Array[] = new Array(N);
    const shelfUnitXp: Float64Array[] = new Array(N);
    const shelfFixed: Float64Array[] = new Array(N);
    const shelfRestock: Float64Array[] = new Array(N);
    const shelfGiveShelf: Int32Array[] = new Array(N);
    const shelfGiveSkill: Int32Array[] = new Array(N);
    const shelfGiveXp: Float64Array[] = new Array(N);
    let maxShelves = 0;
    const shelfStock: Float64Array[] = new Array(N);
    const shelfCap: Int32Array[] = new Array(N);
    const shelfMap = new Map<string, number>();
    const shelfPrefixes: Float64Array[][] = new Array(N);
    const shelfPreCache = new Map<string, Float64Array>();

    const backTrainSlots: (Int32Array | undefined)[] = new Array(N);
    const backUnitXp = new Float64Array(N);
    const backEach = new Float64Array(N);
    const backFromUnitXps: (Float64Array | undefined)[] = new Array(N);

    for (let i = 0; i < N; i++) {
        const a = activities[i]!;
        placeIdx[i] = a.place ? placeToIdx.get(a.place)! : -1;
        endPlaceIdx[i] = a.endPlace ? placeToIdx.get(a.endPlace)! : placeIdx[i]!;
        qpGain[i] = a.qp ?? 0;
        minQp[i] = a.minQp ?? 0;
        minCombatLvl[i] = a.minCombat ?? 0;
        const mls = skillEntries(a.minLevel);
        minLvlSkills[i] = Int32Array.from(mls.map(([sk]) => skillToIdx.get(sk)!));
        minLvlXp[i] = Float64Array.from(mls.map(([, lvl]) => (lvl > 99 ? Number.POSITIVE_INFINITY : lvl <= 1 ? Number.NEGATIVE_INFINITY : XP_LEVELS[lvl]!)));
        fixedRawWork[i] = a.ticks?.[mode] ?? 0;
        workFactor[i] = a.calibration?.factor[mode] ?? 0;
        toolFactors[i] = Float64Array.from((a.tools ?? []).map(t => t.factor[mode]));
        toolRows[i] = (a.tools ?? []).map(t => Int32Array.from(t.rows.map(r => idToIdx.get(r)!)));
        isLump[i] = a.lump ? 1 : 0;
        lawGain[i] = a.lawRunes?.count ?? 0;
        lawFloat[i] = a.lawRunes?.float ? 1 : 0;
        if (a.inside) insideHostIdx[i] = idToIdx.get(a.inside)!;
        if (a.deadTicks) {
            deadTicksRaw[i] = a.deadTicks[mode];
            deadMaxShare[i] = a.train ? 1 : 0;
        }
        if (a.train) {
            hasTrain[i] = 1;
            trainSkill[i] = skillToIdx.get(a.train.skill)!;
            trainTargetXp[i] = XP_LEVELS[a.train.toLevel]!;
            trainXpPerTick[i] = a.train.xpPerTick[mode];
            setupTicks[i] = a.setupTicks?.[mode] ?? 0;
            const sides = skillEntries(a.train.side);
            trainSideSkills[i] = Int32Array.from(sides.map(([sk]) => skillToIdx.get(sk)!));
            trainSideMults[i] = Float64Array.from(sides.map(([, mult]) => mult));
            if (observedTrainIds.has(a.id)) trainSlot[i] = trainCount++;
        } else {
            trainSideSkills[i] = new Int32Array(0);
            trainSideMults[i] = new Float64Array(0);
        }
        if (a.spare) {
            hasSpare[i] = 1;
            spareSlot[i] = spareCount++;
            spareUseTicks[i] = a.spare.useTicks[mode];
            const sxp = skillEntries(a.spare.xp);
            spareXpSkills[i] = Int32Array.from(sxp.map(([sk]) => skillToIdx.get(sk)!));
            spareXpAmts[i] = Float64Array.from(sxp.map(([, amt]) => amt));
        } else {
            spareXpSkills[i] = new Int32Array(0);
            spareXpAmts[i] = new Float64Array(0);
        }
        const fxp = skillEntries(a.xp);
        fixedXpSkills[i] = Int32Array.from(fxp.map(([sk]) => skillToIdx.get(sk)!));
        fixedXpAmts[i] = Float64Array.from(fxp.map(([, amt]) => amt));

        if (a.coins) {
            coinCostFixed[i] = a.coins.cost ?? 0;
            coinGainFixed[i] = a.coins.gain ?? 0;
            coinPerTick[i] = a.coins.perTick ?? 0;
            coinFarmRate[i] = farmRateOf(a.coins);
            if (a.coins.farm && coinFarmRate[i]! > 0) {
                coinFarm[i] = 1;
                farmChargeByRate.set(coinFarmRate[i]!, farmRelogTicks(a, mode));
            }
        }
        relogCount[i] = a.relogs?.count?.[mode] ?? 0;
        relogXpPer[i] = a.relogs?.xpPerRelog ?? 0;
        const shelves = coinShelves(a);
        const sIdx = new Int32Array(shelves.length);
        const sCost = new Float64Array(shelves.length);
        const sXp = new Float64Array(shelves.length);
        const sFixed = new Float64Array(shelves.length);
        const sRestock = new Float64Array(shelves.length);
        const gives: [number, number, number][] = [];
        maxShelves = Math.max(maxShelves, shelves.length);
        const sStock = new Float64Array(shelves.length);
        const sCap = new Int32Array(shelves.length);
        const sPre: Float64Array[] = [];
        shelves.forEach((s, j) => {
            let sId = shelfMap.get(s.id);
            if (sId === undefined) { sId = shelfMap.size; shelfMap.set(s.id, sId); }
            sIdx[j] = sId;
            sCost[j] = s.cost;
            sXp[j] = s.unitXp ?? 0;
            sFixed[j] = s.units ?? 0;
            sRestock[j] = s.restockTicks ?? 0;
            for (const [sk, v] of skillEntries(s.gives)) gives.push([j, skillToIdx.get(sk)!, v]);
            sStock[j] = s.stock ?? Number.POSITIVE_INFINITY;
            const cap = shelfCapStart(s.delta);
            sCap[j] = cap;
            const key = `${s.cost}/${s.delta ?? 10}`;
            let pre = shelfPreCache.get(key);
            if (!pre) {
                pre = new Float64Array(cap + 1);
                for (let k = 0; k < cap; k++) pre[k + 1] = pre[k]! + shelfUnitPrice(s.cost, k, s.delta);
                shelfPreCache.set(key, pre);
            }
            sPre.push(pre);
        });
        shelfIdx[i] = sIdx;
        shelfUnitCost[i] = sCost;
        shelfUnitXp[i] = sXp;
        shelfFixed[i] = sFixed;
        shelfRestock[i] = sRestock;
        shelfGiveShelf[i] = Int32Array.from(gives, g => g[0]);
        shelfGiveSkill[i] = Int32Array.from(gives, g => g[1]);
        shelfGiveXp[i] = Float64Array.from(gives, g => g[2]);
        shelfStock[i] = sStock;
        shelfCap[i] = sCap;
        shelfPrefixes[i] = sPre;
    }
    const shelfCount = shelfMap.size;
    for (let i = 0; i < N; i++) {
        if (coinFarm[i]!) coinFarmCharge[i] = farmChargeByRate.get(coinFarmRate[i]!) ?? 0;
    }
    for (let i = 0; i < N; i++) {
        const b = activities[i]!.coins?.back;
        if (b) {
            const froms = [{ from: b.from, fromUnitXp: b.fromUnitXp }, ...(b.alsoFrom ?? [])];
            backTrainSlots[i] = Int32Array.from(froms, f => {
                const fromIdx = idToIdx.get(f.from);
                return fromIdx !== undefined ? trainSlot[fromIdx]! : -1;
            });
            backUnitXp[i] = b.unitXp;
            backEach[i] = b.each;
            backFromUnitXps[i] = Float64Array.from(froms, f => f.fromUnitXp);
        }
    }
    const supplierSlots: Int32Array[] = new Array(N);
    const supplierDefs: (readonly SupplyAlternative[])[] = new Array(N);
    for (let i = 0; i < N; i++) {
        const sup = activities[i]!.suppliedBy ?? [];
        supplierDefs[i] = sup;
        supplierSlots[i] = Int32Array.from(sup.map(s => trainSlot[idToIdx.get(s.id)!]!));
    }

    const producerSpares: SpareConsumer[][] = Array.from({ length: N }, () => []);
    for (let i = 0; i < N; i++) {
        const sp = activities[i]!.spare;
        if (!sp) continue;
        const fromIdx = idToIdx.get(sp.from)!;
        const resIdx = idToIdx.get(sp.reserve.id)!;
        const resTrain = activities[resIdx]!.train;
        producerSpares[fromIdx]!.push({
            slot: spareSlot[i]!,
            userActIdx: i,
            unitXp: sp.unitXp,
            reserveActIdx: resIdx,
            reserveSkill: resTrain ? skillToIdx.get(resTrain.skill)! : -1,
            reserveTargetXp: resTrain ? XP_LEVELS[resTrain.toLevel]! : -1,
            reserveUnitXp: sp.reserve.unitXp,
            keepTicks: sp.keepTicks[mode],
        });
    }

    const startXp = new Float64Array(S);
    for (let s = 0; s < S; s++) startXp[s] = STARTING_XP[skills[s]!]!;

    const actFlags = new Uint32Array(N);
    for (let i = 0; i < N; i++) {
        let fl = 0;
        if (reqIds[i]!.length > 0) fl |= F_REQS;
        if (hasTrain[i]!) fl |= F_TRAIN;
        if (shelfIdx[i]!.length > 0) fl |= F_SHELF;
        if (backTrainSlots[i]) fl |= F_BACK;
        if (minLvlSkills[i]!.length > 0) fl |= F_MIN_LVL;
        if (minCombatLvl[i]! > 0) fl |= F_MIN_COMBAT;
        if (supplierSlots[i]!.length > 0) fl |= F_SUPPLIER;
        if (hasSpare[i]!) fl |= F_SPARE;
        if (producerSpares[i]!.length > 0) fl |= F_PROD_SPARE;
        if (fixedXpSkills[i]!.length > 0) fl |= F_FIXED_XP;
        if (insideHostIdx[i]! >= 0) fl |= F_INSIDE;
        if (toolFactors[i]!.length > 0) fl |= F_TOOL;
        if (workFactor[i]! > 0) fl |= F_WF;
        if (relogCount[i]! > 0 || relogXpPer[i]! > 0) fl |= F_RELOG;
        if (coinFarm[i]!) fl |= F_COIN_FARM;
        if (lawFloat[i]! || lawGain[i]! !== 0) fl |= F_LAW;
        if (isLevelQuest[i]!) fl |= F_LEVEL_QUEST;
        if (deadTicksRaw[i]! > 0) fl |= F_DEAD_TICKS;
        if (shelfGiveShelf[i]!.length > 0) fl |= F_SHELF_GIVE;
        if (trainSideSkills[i]!.length > 0) fl |= F_TRAIN_SIDE;
        actFlags[i] = fl;
    }

    const ctx: FastSimCtx = {
        N, S, P, P2, L, maxQp, useBitmask, activities, idToIdx,
        liveAt, liveXp,
        liveCoins: live ? live.coins : 0,
        liveHasLaws: live?.laws !== undefined,
        liveLaws: live?.laws ?? 0,
        MAGIC_IDX, MAGIC_TELE_XP, MAGIC_EARLY_TELE_XP,
        DEF_IDX: skillToIdx.get('defence')!,
        HP_IDX: skillToIdx.get('hitpoints')!,
        PRAY_IDX: skillToIdx.get('prayer')!,
        ATT_IDX: skillToIdx.get('attack')!,
        STR_IDX: skillToIdx.get('strength')!,
        RNG_IDX: skillToIdx.get('ranged')!,
        MAG_IDX: skillToIdx.get('magic')!,
        boardCount, boardKind, boardThresh,
        walkTable, teleTicksTable, teleLawsTable, earlyTicksTable, earlyLawsTable,
        levelPossible, levelAfterIds, levelMask0, levelMask1, levelMask2, levelMask3,
        reqIds, revDeps, reqMask0, reqMask1, reqMask2, reqMask3, actFlags,
        placeIdx, endPlaceIdx, qpGain, minQp, minCombatLvl, minLvlSkills, minLvlXp,
        fixedRawWork, trainSkill, trainTargetXp, trainXpPerTick, setupTicks, workFactor,
        trainSideSkills, trainSideMults, trainSlot, trainCount,
        spareSlot, spareUseTicks, spareXpSkills, spareXpAmts, spareCount,
        fixedXpSkills, fixedXpAmts, insideHostIdx, toolFactors, toolRows,
        deadTicksRaw, deadMaxShare, isLump, lawGain, lawFloat,
        coinCostFixed, coinGainFixed, coinPerTick, coinFarmRate, coinFarmCharge,
        relogCount, relogXpPer,
        shelfIdx, shelfUnitCost, shelfUnitXp, shelfFixed, shelfRestock,
        shelfGiveShelf, shelfGiveSkill, shelfGiveXp, shelfStock, shelfCap, shelfPrefixes, shelfCount,
        backTrainSlots, backUnitXp, backEach, backFromUnitXps,
        supplierSlots, supplierDefs, producerSpares, startXp,
        workDone: new Uint8Array(useBitmask ? 0 : N),
        workXp: new Float64Array(S),
        workSkillFinish: new Float64Array(S),
        workSpare: new Float64Array(spareCount),
        workSold: new Float64Array(shelfCount),
        workShelfAt: new Float64Array(shelfCount),
        bought: new Float64Array(Math.max(1, maxShelves)),
        workTrained: new Float64Array(trainCount),
        gainedAmt: new Float64Array(S),
        gainedList: new Int32Array(S),
        restBuf: new Int32Array(N),
        candBuf: new Int32Array(N),
        restPos: new Int32Array(N),
        pulledBuf: new Int32Array(N),
        nonMarkedBuf: new Int32Array(N),
        startSnap: new Int32Array(N),
        bestCandBuf: new Int32Array(N),
        posOf: new Int32Array(N),
        ancTable: null,
        descTable: null,
        ckA: allocFastCheckpoints(N, S, spareCount, shelfCount, trainCount),
        ckB: allocFastCheckpoints(N, S, spareCount, shelfCount, trainCount),
        ckC: allocFastCheckpoints(N, S, spareCount, shelfCount, trainCount),
        restCk: allocFastCheckpoints(N, S, spareCount, shelfCount, trainCount),
        testCk: allocFastCheckpoints(N, S, spareCount, shelfCount, trainCount),
        resUnfin: 0, resRank: 0, resBoard: 0, resOverall: -1, resQp: -1, resEnd: 0, simFailedAt: -1,
        tmpNeed: 0, tmpCost: 0, tmpRawWork: 0, tmpSetup: 0, tmpGainedLen: 0,
    };

    return {
        searchFrom: (seedIds: readonly string[], maxBlock: number) => searchFromCtx(ctx, seedIds, maxBlock),
        kickAndFocus: (startOrder: Int32Array, sUnfin: number, sRank: number, sBoard: number, sOverall: number, sQp: number, sEnd: number) =>
            kickAndFocusCtx(ctx, startOrder, sUnfin, sRank, sBoard, sOverall, sQp, sEnd),
        isBetter: isBetterScore,
        evalForTest: (orderedIds: readonly string[], baseIds?: readonly string[]) => evalForTestCtx(ctx, orderedIds, baseIds),
        idsOf: (ord: Int32Array): string[] => Array.from(ord, idx => activities[idx]!.id),
    };
}

const fastSimTestCache = new WeakMap<readonly IronmanActivity[], WeakMap<FullHiscoreSnapshot, Partial<Record<Mode, ReturnType<typeof compileFastSim>>>>>();

/** Parity test entry point comparing compiled fast simulation against `trySimulate`. */
export function fastSimulateForTest(
    orderedIds: readonly string[],
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    baseIds?: readonly string[],
    live?: LiveStart,
): FastScore {
    if (live) return compileFastSim(activities, snapshot, mode, live).evalForTest(orderedIds, baseIds);
    let bySnap = fastSimTestCache.get(activities);
    if (!bySnap) { bySnap = new WeakMap(); fastSimTestCache.set(activities, bySnap); }
    let byMode = bySnap.get(snapshot);
    if (!byMode) { byMode = {}; bySnap.set(snapshot, byMode); }
    const sim = (byMode[mode] ??= compileFastSim(activities, snapshot, mode));
    return sim.evalForTest(orderedIds, baseIds);
}

/**
 * Minimize the board tick sum, then the rank sum: seed orders improved by DAG-valid block relocation local search,
 * then the kick search from the best of them.
 */
export function optimizeIronmanSchedule(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    seeds: readonly (readonly string[])[] = [],
    live?: LiveStart,
): IronmanScheduleResult {
    validateIronmanActivities(activities);
    const byId = new Map(activities.map(a => [a.id, a]));
    // The Smith seed beat the guide seed after search in both modes (floor 980,419 vs 1,001,027 board ticks); the
    // guide order is the fallback when greedy construction stalls on a gate.
    // Each seed with the block sizes its search uses.
    let candidates: { order: string[]; sizes: readonly number[] }[];
    try {
        candidates = [buildGreedySmithOrder(activities, mode), guideStaticOrder(activities)].map(order => ({ order, sizes: BLOCK_SIZES }));
        // A third seed for rows with a level gate: the greedy order with no level gates after its own search, then each
        // row slid to the first point its gates hold (slideToFeasible). Greedy construction around a late gate (a row
        // waiting for Mining 70) reshuffles the whole order; this seed keeps the searched ungated order and moves only
        // the gated rows. It is searched with the smallest block size.
        if (activities.some(a => a.minLevel)) {
            const relaxed = activities.map(a => (a.minLevel ? { ...a, minLevel: undefined } : a));
            const relaxedSim = compileFastSim(relaxed, snapshot, mode, live);
            const relaxedSearched = relaxedSim.searchFrom(buildGreedySmithOrder(relaxed, mode), BLOCK_SIZES[0]);
            const slid = relaxedSearched ? slideToFeasible(relaxedSim.idsOf(relaxedSearched.order), byId, mode) : null;
            if (slid) candidates.push({ order: slid, sizes: [BLOCK_SIZES[0]] });
        }
    } catch {
        candidates = [{ order: guideStaticOrder(activities), sizes: BLOCK_SIZES }];
    }
    // Stored best orders (loadIronmanSeeds) are extra candidates. Local search ends where its seeds lead, and a small row
    // change can move the fresh seeds to a worse optimum; a stored order keeps the result at least as good as that
    // order on the current rows.
    for (const s of seeds) {
        const fitted = fitIronmanSeed(s, activities, byId, mode);
        if (fitted) candidates.push({ order: fitted, sizes: [BLOCK_SIZES[0]] });
    }

    const sim = compileFastSim(activities, snapshot, mode, live);
    let best: { order: Int32Array; unfin: number; rank: number; board: number; overall: number; qp: number; end: number } | null = null;
    // Local search stops at different optima from different seeds and block sizes; keep the best of every pair, so a
    // larger search is never worse than the Smith seed with 3-step blocks alone.
    for (const cand of candidates) {
        for (const maxBlock of cand.sizes) {
            const searched = sim.searchFrom(cand.order, maxBlock);
            if (searched && (!best || sim.isBetter(searched.unfin, searched.rank, searched.board, searched.overall, searched.qp, searched.end,
                best.unfin, best.rank, best.board, best.overall, best.qp, best.end))) {
                best = searched;
            }
        }
    }
    if (!best) throw new Error('No feasible Ironman schedule among the seed orders');
    const kicked = sim.kickAndFocus(best.order, best.unfin, best.rank, best.board, best.overall, best.qp, best.end);

    const annotated = trySimulate(sim.idsOf(kicked), byId, snapshot, mode, true, undefined, undefined, live);
    if (!annotated.ok) throw new Error(annotated.reason);
    return annotated.result;
}

/**
 * The best order that keeps the first `keep` rows of `base` in place: the order of a live account that has played those
 * rows (ironman-seeds.json accounts). Each kept row requires the one before it and every other row requires the last
 * kept row, so the search moves only the rows after them; the result is simulated on the unchanged rows. `base` holds
 * known ids; rows it misses go after the kept rows before the search.
 */
export function optimizeIronmanTail(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    base: readonly string[],
    keep: number,
    seeds: readonly (readonly string[])[] = [],
    live?: LiveStart,
): IronmanScheduleResult {
    if (live && live.at !== keep) throw new Error(`optimizeIronmanTail: the live state is after ${live.at} rows, not the ${keep} kept rows`);
    const ids = new Set(activities.map(a => a.id));
    const kept = base.slice(0, keep);
    if (kept.length !== keep || kept.some(id => !ids.has(id))) throw new Error(`optimizeIronmanTail: the first ${keep} rows of the base order are not all known rows`);
    const keptSet = new Set(kept);
    const pinned = activities.map((a): IronmanActivity => {
        const at = kept.indexOf(a.id);
        const extra = at > 0 ? [kept[at - 1]!] : at < 0 && keep > 0 ? [kept[keep - 1]!] : [];
        return extra.length ? { ...a, requires: [...(a.requires ?? []), ...extra] } : a;
    });
    const tail = (order: readonly string[]) => [...kept, ...order.filter(id => ids.has(id) && !keptSet.has(id))];
    const result = optimizeIronmanSchedule(pinned, snapshot, mode, [tail(base), ...seeds.map(tail)], live);
    const order = result.order.map(s => s.id);
    if (order.slice(0, keep).join() !== kept.join()) throw new Error('optimizeIronmanTail: the search moved a kept row');
    return simulateIronmanSchedule(order, activities, snapshot, mode, live);
}

const COINS = 995, LAW_RUNE = 563;

/**
 * The LiveStart of a live account from its status file (packages/core/src/status.ts): the skill XP, and the coins and
 * law runes in its bank and pack, after its first `at` rows. A status that has not read the bank refuses: its coins are
 * not known.
 */
export function liveStartFromStatus(status: unknown, at: number, skills: readonly Skill[] = SKILLS): LiveStart {
    const s = status as { skills?: { name?: unknown; xp?: unknown }[]; bank?: { id?: unknown; count?: unknown }[] | null; inventory?: { id?: unknown; count?: unknown }[] | null };
    if (!Number.isSafeInteger(at) || at < 0) throw new Error(`liveStartFromStatus: invalid row count ${at}`);
    if (!Array.isArray(s?.skills)) throw new Error('liveStartFromStatus: the status has no skills');
    if (!Array.isArray(s.bank)) throw new Error('liveStartFromStatus: the status has not read the bank, so its coins are not known');
    const xp: Partial<Record<Skill, number>> = {};
    for (const row of s.skills) {
        const name = String(row.name ?? '').toLowerCase() as Skill;
        if (skills.includes(name) && typeof row.xp === 'number' && Number.isFinite(row.xp)) xp[name] = row.xp;
    }
    const missing = skills.filter(k => xp[k] === undefined);
    if (missing.length) throw new Error(`liveStartFromStatus: the status has no XP for ${missing.join(', ')}`);
    const held = (id: number) => [...s.bank!, ...(Array.isArray(s.inventory) ? s.inventory : [])]
        .reduce((n, i) => n + (i.id === id && typeof i.count === 'number' ? i.count : 0), 0);
    return { at, xp, coins: held(COINS), laws: held(LAW_RUNE) };
}

/** Rank activities by multi-board leverage (how many downstream board clocks benefit per tick cut). */
export function rankOptimizationLevers(schedule: IronmanScheduleResult, limit = 15): OptimizationLever[] {
    return schedule.order
        .filter(step => step.workTicks + step.travelTicks > 0)
        .map(step => {
            const foregroundTicks = step.workTicks + step.travelTicks;
            return {
                id: step.id,
                label: step.label,
                kind: step.kind,
                start: step.start,
                end: step.end,
                foregroundTicks,
                downstreamBoards: step.downstreamBoards,
                boardTicksSavedPerTick: step.downstreamBoards,
                boardTicksSaved10Pct: Math.round(foregroundTicks * 0.1 * step.downstreamBoards),
            };
        })
        .sort((a, b) => b.boardTicksSaved10Pct - a.boardTicksSaved10Pct || a.start - b.start)
        .slice(0, limit);
}

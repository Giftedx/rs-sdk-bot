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

function compileFastSim(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    live?: LiveStart,
) {
    const N = activities.length;
    const { skills, boards, maxQp } = ironmanTarget(new Map(activities.map(a => [a.id, a])));
    const S = skills.length;
    // LiveStart (trySimulate): the account's own XP, coins and laws replace the simulated ones before row liveAt.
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
    const levelPossible = new Uint8Array(L);
    const levelAfterIds: Int32Array[] = new Array(L);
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
        }
        levelPossible[l] = ok;
        levelAfterIds[l] = arr;
    }

    // Dependencies (requires + reverse dependents)
    const reqIds: Int32Array[] = new Array(N);
    const revLists: number[][] = Array.from({ length: N }, () => []);
    for (let i = 0; i < N; i++) {
        const reqs = activities[i]!.requires ?? [];
        const arr = new Int32Array(reqs.length);
        for (let r = 0; r < reqs.length; r++) {
            const rIdx = idToIdx.get(reqs[r]!)!;
            arr[r] = rIdx;
            revLists[rIdx]!.push(i);
        }
        reqIds[i] = arr;
    }
    const revDeps: Int32Array[] = revLists.map(l => Int32Array.from(l));

    // Per-activity precompiled descriptors
    const placeIdx = new Int32Array(N);
    const endPlaceIdx = new Int32Array(N);
    const qpGain = new Float64Array(N);
    const minQp = new Float64Array(N);
    // Activity.minCombat (combatLevel), 0 with none.
    const minCombatLvl = new Float64Array(N);
    const minLvlSkills: Int32Array[] = new Array(N);
    const minLvlXp: Float64Array[] = new Array(N);
    const fixedRawWork = new Float64Array(N);
    const hasTrain = new Uint8Array(N);
    const trainSkill = new Int32Array(N);
    const trainTargetXp = new Float64Array(N);
    const trainXpPerTick = new Float64Array(N);
    const setupTicks = new Float64Array(N);
    // Activity.calibration (calibratedWork): the mode's factor on the work ticks, 0 with none.
    const workFactor = new Float64Array(N);
    const trainSideSkills: Int32Array[] = new Array(N);
    const trainSideMults: Float64Array[] = new Array(N);
    const trainSlot = new Int32Array(N);
    trainSlot.fill(-1);
    let trainCount = 0;

    const hasSpare = new Uint8Array(N);
    const spareSlot = new Int32Array(N);
    spareSlot.fill(-1);
    const spareUseTicks = new Float64Array(N);
    const spareXpSkills: Int32Array[] = new Array(N);
    const spareXpAmts: Float64Array[] = new Array(N);
    let spareCount = 0;

    const fixedXpSkills: Int32Array[] = new Array(N);
    const fixedXpAmts: Float64Array[] = new Array(N);
    const insideHostIdx = new Int32Array(N);
    // Activity.tools (calibratedWork): for each tool the mode's factor and the indexes of the rows that make it.
    const toolFactors: Float64Array[] = new Array(N);
    const toolRows: Int32Array[][] = new Array(N);
    insideHostIdx.fill(-1);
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
    // Activity.relogs (stepRelogs), and the farm charge by farm rate (matching ironman-schedule.ts farmCharge map).
    const farmChargeByRate = new Map<number, number>();
    const relogCount = new Float64Array(N);
    const relogXpPer = new Float64Array(N);
    // Each row's shelves (coinShelves): shelf slot, unit cost, unit XP, fixed units (0 for a shelf priced by unit XP),
    // stock (Infinity with none), the first sale at the price cap (shelfCapStart) and the price prefix sums of the units
    // before it.
    const shelfIdx: Int32Array[] = new Array(N);
    const shelfUnitCost: Float64Array[] = new Array(N);
    const shelfUnitXp: Float64Array[] = new Array(N);
    const shelfFixed: Float64Array[] = new Array(N);
    // restockTicks (0 with none), and the XP a fixed unit gives: shelf index j, skill index and XP of each entry.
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

    // coins.back: the train slots of its `from` and `alsoFrom` steps (-1 for an unknown id) and their unit XP.
    const backTrainSlots: Int32Array[] = new Array(N);
    const backUnitXp = new Float64Array(N);
    const backEach = new Float64Array(N);
    const backFromUnitXps: Float64Array[] = new Array(N);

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
            trainSlot[i] = trainCount++;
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
    // Activity.suppliedBy: the train slot of each supplier, in list order (supplyMissChance).
    const supplierSlots: Int32Array[] = new Array(N);
    const supplierDefs: (readonly SupplyAlternative[])[] = new Array(N);
    for (let i = 0; i < N; i++) {
        const sup = activities[i]!.suppliedBy ?? [];
        supplierDefs[i] = sup;
        supplierSlots[i] = Int32Array.from(sup.map(s => trainSlot[idToIdx.get(s.id)!]!));
    }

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

    // Preallocated checkpoint structure + simulation scratch workspace
    type FastCheckpoints = {
        order: Int32Array;
        whole: boolean;
        valid: boolean;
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

    const allocCheckpoints = (): FastCheckpoints => ({
        order: new Int32Array(N),
        whole: false,
        valid: false,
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
    });

    const workDone = new Uint8Array(N);
    const workXp = new Float64Array(S);
    const workSkillFinish = new Float64Array(S);
    const workSpare = new Float64Array(spareCount);
    const workSold = new Float64Array(shelfCount);
    // The restock count start of each shelf (-1 with none): restockShelves and recordCoins.
    const workShelfAt = new Float64Array(shelfCount);
    const bought = new Float64Array(Math.max(1, maxShelves));
    const workTrained = new Float64Array(trainCount);
    const gainedAmt = new Float64Array(S);
    const gainedList = new Int32Array(S);

    let resUnfin = 0;
    let resRank = 0;
    let resBoard = 0;
    let resOverall = -1;
    let resQp = -1;
    let resEnd = 0;

    const DEF_IDX = skillToIdx.get('defence')!;
    const HP_IDX = skillToIdx.get('hitpoints')!;
    const PRAY_IDX = skillToIdx.get('prayer')!;
    const ATT_IDX = skillToIdx.get('attack')!;
    const STR_IDX = skillToIdx.get('strength')!;
    const RNG_IDX = skillToIdx.get('ranged')!;
    const MAG_IDX = skillToIdx.get('magic')!;
    const fastLv = (xp: number): number => {
        if (xp < XP_LEVELS[1]!) return levelForXp(xp);
        let lo = 1, hi = 99;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (xp >= XP_LEVELS[mid]!) lo = mid;
            else hi = mid - 1;
        }
        return lo;
    };
    const fastCombatLevel = (): number => {
        const base = 0.25 * (fastLv(workXp[DEF_IDX]!) + fastLv(workXp[HP_IDX]!) + (fastLv(workXp[PRAY_IDX]!) >> 1));
        const melee = 0.325 * (fastLv(workXp[ATT_IDX]!) + fastLv(workXp[STR_IDX]!));
        const rng = fastLv(workXp[RNG_IDX]!);
        const range = 0.325 * ((rng >> 1) + rng);
        const mag = fastLv(workXp[MAG_IDX]!);
        const magic = 0.325 * ((mag >> 1) + mag);
        return Math.floor(base + Math.max(melee, range, magic));
    };

    const computeWalkLevel = (): number => {
        let m = 0;
        for (let l = 0; l < L; l++) {
            if (!levelPossible[l]) continue;
            const req = levelAfterIds[l]!;
            let ok = true;
            for (let i = 0; i < req.length; i++) {
                if (!workDone[req[i]!]!) { ok = false; break; }
            }
            if (ok) m = l;
        }
        return m;
    };

    const resolveRankSum = (): number => {
        if (resRank >= 0) return resRank;
        let rankSum = 0;
        for (let b = 0; b < boardCount; b++) {
            const kind = boardKind[b]!;
            const finish = kind === -1 ? resOverall : kind === -2 ? resQp : workSkillFinish[kind]!;
            if (finish < 0) {
                rankSum += UNRANKED_PENALTY;
            } else {
                const th = boardThresh[b]!;
                let r = th.length > 0 && th.length < RANKED_ROWS ? th.length + 1 : UNRANKED_PENALTY;
                for (let i = 0; i < th.length; i++) {
                    if (finish < th[i]!) { r = i + 1; break; }
                }
                rankSum += r;
            }
        }
        return (resRank = rankSum);
    };

    const saveStateTo = (
        ck: FastCheckpoints, k: number,
        qp: number, laws: number, coins: number, farmRate: number, farmChargeRate: number, farmPlace: number,
        qpFinish: number, t: number, currentPlace: number, walkLevel: number,
        totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number,
        prevIdIdx: number, prevWorkTicks: number, prevStart: number, prevHostDead: number,
    ) => {
        const sBase = k * S;
        for (let s = 0; s < S; s++) {
            ck.xp[sBase + s] = workXp[s]!;
            ck.skillFinish[sBase + s] = workSkillFinish[s]!;
        }
        const spBase = k * spareCount;
        for (let j = 0; j < spareCount; j++) ck.spare[spBase + j] = workSpare[j]!;
        const shBase = k * shelfCount;
        for (let j = 0; j < shelfCount; j++) ck.sold[shBase + j] = workSold[j]!;
        for (let j = 0; j < shelfCount; j++) ck.shelfAt[shBase + j] = workShelfAt[j]!;
        const trBase = k * trainCount;
        for (let j = 0; j < trainCount; j++) ck.trained[trBase + j] = workTrained[j]!;
        ck.qp[k] = qp; ck.laws[k] = laws; ck.coins[k] = coins;
        ck.farmRate[k] = farmRate; ck.farmCharge[k] = farmChargeRate; ck.farmPlace[k] = farmPlace; ck.qpFinish[k] = qpFinish;
        ck.t[k] = t; ck.currentPlace[k] = currentPlace; ck.walkLevel[k] = walkLevel;
        ck.totalTravel[k] = totalTravel; ck.totalAbsorbed[k] = totalAbsorbed;
        ck.travelLegs[k] = travelLegs; ck.idleTicks[k] = idleTicks;
        ck.prevIdIdx[k] = prevIdIdx; ck.prevWorkTicks[k] = prevWorkTicks;
        ck.prevStart[k] = prevStart; ck.prevHostDead[k] = prevHostDead;
    };

    const isWholeState = (
        t: number, totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number,
        prevIdIdx: number, prevStart: number, qpFinish: number,
    ): boolean => {
        if (!Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed)
            || !Number.isInteger(travelLegs) || !Number.isInteger(idleTicks)
            || (prevIdIdx >= 0 && !Number.isInteger(prevStart))
            || (qpFinish >= 0 && !Number.isInteger(qpFinish))) return false;
        for (let s = 0; s < S; s++) if (workSkillFinish[s]! >= 0 && !Number.isInteger(workSkillFinish[s]!)) return false;
        return true;
    };

    const runSim = (orderIdx: Int32Array, fromCk: FastCheckpoints | null, recordCk: FastCheckpoints | null): boolean => {
        if (orderIdx.length !== N) return false;
        let k0 = 0;
        if (fromCk && fromCk.valid && !recordCk) {
            const fOrd = fromCk.order;
            while (k0 < N && orderIdx[k0] === fOrd[k0]) k0++;
        }

        workDone.fill(0);
        let qp: number, laws: number, coins: number, farmRate: number, farmChargeRate: number, farmPlace: number;
        let qpFinish: number, t: number, currentPlace: number, walkLevel: number;
        let totalTravel: number, totalAbsorbed: number, travelLegs: number, idleTicks: number;
        let prevIdIdx: number, prevWorkTicks: number, prevStart: number, prevHostDead: number;

        if (k0 > 0 && fromCk) {
            for (let i = 0; i < k0; i++) workDone[orderIdx[i]!] = 1;
            const sBase = k0 * S;
            for (let s = 0; s < S; s++) {
                workXp[s] = fromCk.xp[sBase + s]!;
                workSkillFinish[s] = fromCk.skillFinish[sBase + s]!;
            }
            const spBase = k0 * spareCount;
            for (let j = 0; j < spareCount; j++) workSpare[j] = fromCk.spare[spBase + j]!;
            const shBase = k0 * shelfCount;
            for (let j = 0; j < shelfCount; j++) workSold[j] = fromCk.sold[shBase + j]!;
            for (let j = 0; j < shelfCount; j++) workShelfAt[j] = fromCk.shelfAt[shBase + j]!;
            const trBase = k0 * trainCount;
            for (let j = 0; j < trainCount; j++) workTrained[j] = fromCk.trained[trBase + j]!;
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
            workXp.set(startXp);
            workSkillFinish.fill(-1);
            workSpare.fill(-1);
            workSold.fill(-1);
            workShelfAt.fill(-1);
            workTrained.fill(-1);
            qp = 0; laws = 0; coins = START_COINS; farmRate = 0; farmChargeRate = 0; farmPlace = -1;
            qpFinish = -1; t = 0; currentPlace = -1; walkLevel = 0;
            totalTravel = 0; totalAbsorbed = 0; travelLegs = 0; idleTicks = 0;
            prevIdIdx = -1; prevWorkTicks = 0; prevStart = 0; prevHostDead = 0;
        }

        const tail = fromCk && fromCk.valid && fromCk.whole && !recordCk ? fromCk : null;
        let kEnd = N;
        if (tail) {
            const tOrd = tail.order;
            while (kEnd > k0 && orderIdx[kEnd - 1] === tOrd[kEnd - 1]) kEnd--;
        }

        let wholeAll = true;
        let joinedK = -1;
        for (let k = k0; k < N; k++) {
            if (k === liveAt) {
                for (let s = 0; s < S; s++) {
                    if (Number.isNaN(liveXp[s]!)) continue;
                    workXp[s] = liveXp[s]!;
                    workSkillFinish[s] = workXp[s]! >= XP99 ? (workSkillFinish[s]! >= 0 ? workSkillFinish[s]! : t) : -1;
                }
                coins = live!.coins;
                if (live!.laws !== undefined) laws = live!.laws;
            }
            if (tail && k > kEnd) {
                if (coins === tail.coins[k]! && currentPlace === tail.currentPlace[k]!
                    && qp === tail.qp[k]! && laws === tail.laws[k]! && prevHostDead === tail.prevHostDead[k]!
                    && farmRate === tail.farmRate[k]! && farmChargeRate === tail.farmCharge[k]! && farmPlace === tail.farmPlace[k]!
                    && (qpFinish < 0) === (tail.qpFinish[k]! < 0)
                    && Number.isInteger(t) && Number.isInteger(totalTravel) && Number.isInteger(totalAbsorbed) && Number.isInteger(idleTicks)) {
                    const cPrevId = tail.prevIdIdx[k]!;
                    const shift = t - tail.t[k]!;
                    let match = (prevIdIdx < 0) === (cPrevId < 0)
                        && (prevIdIdx < 0 || (prevIdIdx === cPrevId && prevWorkTicks === tail.prevWorkTicks[k]! && prevStart - tail.prevStart[k]! === shift));
                    if (match) {
                        const sBase = k * S;
                        for (let s = 0; s < S; s++) {
                            if (workXp[s]! !== tail.xp[sBase + s]! || (workSkillFinish[s]! < 0) !== (tail.skillFinish[sBase + s]! < 0)) { match = false; break; }
                        }
                    }
                    if (match) {
                        const spBase = k * spareCount;
                        for (let j = 0; j < spareCount; j++) if (workSpare[j]! !== tail.spare[spBase + j]!) { match = false; break; }
                    }
                    if (match) {
                        const shBase = k * shelfCount;
                        for (let j = 0; j < shelfCount; j++) if (workSold[j]! !== tail.sold[shBase + j]!) { match = false; break; }
                        if (match) {
                            for (let j = 0; j < shelfCount; j++) {
                                const at = workShelfAt[j]!, ckAt = tail.shelfAt[shBase + j]!;
                                if ((at < 0) !== (ckAt < 0) || (at >= 0 && at - ckAt !== shift)) { match = false; break; }
                            }
                        }
                    }
                    if (match) {
                        const trBase = k * trainCount;
                        for (let j = 0; j < trainCount; j++) if (workTrained[j]! !== tail.trained[trBase + j]!) { match = false; break; }
                    }
                    if (match) { joinedK = k; break; }
                }
            }
            if (recordCk) {
                saveStateTo(recordCk, k, qp, laws, coins, farmRate, farmChargeRate, farmPlace, qpFinish, t, currentPlace, walkLevel, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevWorkTicks, prevStart, prevHostDead);
                if (wholeAll && !isWholeState(t, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevStart, qpFinish)) wholeAll = false;
            }
            const u = orderIdx[k]!;
            if (u < 0 || u >= N || workDone[u]!) return false;

            // Prerequisite check
            const reqs = reqIds[u]!;
            for (let r = 0; r < reqs.length; r++) if (!workDone[reqs[r]!]!) return false;

            // stepCoins
            let cost = coinCostFixed[u]!;
            let coinGain = coinGainFixed[u]!;
            const trSk = trainSkill[u]!;
            const hasTr = hasTrain[u]!;
            let need = hasTr ? Math.max(0, trainTargetXp[u]! - workXp[trSk]!) : 0;
            const sIdxs = shelfIdx[u]!;
            const sLen = sIdxs.length;
            if (sLen > 0) {
                // restockShelves: units back since the restock count start.
                const sRest = shelfRestock[u]!;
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
                // trainNeed: no more XP than the units left on a shelf with a stock give.
                const sStk = shelfStock[u]!;
                const sFix = shelfFixed[u]!;
                const sUxp = shelfUnitXp[u]!;
                for (let j = 0; j < sLen && need > 0; j++) {
                    const stock = sStk[j]!;
                    if (stock === Number.POSITIVE_INFINITY || sFix[j]! > 0) continue;
                    const soldNow = workSold[sIdxs[j]!]! >= 0 ? workSold[sIdxs[j]!]! : 0;
                    need = Math.min(need, Math.max(0, stock - soldNow) * sUxp[j]!);
                }
            }
            if (hasTr && need <= 0) cost = 0;
            if (need > 0 && sLen > 0) {
                const sStk = shelfStock[u]!;
                const sFix = shelfFixed[u]!;
                const sUxp = shelfUnitXp[u]!;
                const sPreAll = shelfPrefixes[u]!;
                const sCapAll = shelfCap[u]!;
                const sUc = shelfUnitCost[u]!;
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
            const bSlots = backTrainSlots[u];
            if (bSlots && need > 0) {
                let made = 0;
                const bFromUxp = backFromUnitXps[u]!;
                for (let b = 0; b < bSlots.length; b++) {
                    const slot = bSlots[b]!;
                    if (slot < 0) continue;
                    const trVal = workTrained[slot]! >= 0 ? workTrained[slot]! : 0;
                    made += Math.floor(trVal / bFromUxp[b]!);
                }
                coinGain += Math.min(Math.ceil(need / backUnitXp[u]!), made) * backEach[u]!;
            }

            if (cost > coins && farmRate <= 0) return false;
            if (minQp[u]! > qp) return false;
            const mlSkills = minLvlSkills[u]!;
            const mlXp = minLvlXp[u]!;
            for (let m = 0; m < mlSkills.length; m++) {
                if (workXp[mlSkills[m]!]! < mlXp[m]!) return false;
            }
            if (minCombatLvl[u]! > 0 && fastCombatLevel() < minCombatLvl[u]!) return false;

            // recordCoins
            if (need > 0 && sLen > 0) {
                const sRest = shelfRestock[u]!;
                for (let j = 0; j < sLen; j++) {
                    const sIdx = sIdxs[j]!;
                    const sold = workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0;
                    const n = bought[j]!;
                    if (sRest[j]! > 0 && sold <= 0 && n > 0) workShelfAt[sIdx] = t;
                    workSold[sIdx] = sold + n;
                }
            }
            if (hasTr) workTrained[trainSlot[u]!] = need;

            const shortfall = cost - coins;
            if (shortfall > 0) {
                const farmed = Math.ceil(shortfall / farmRate);
                const farmWalk = farmPlace >= 0 && currentPlace >= 0 && currentPlace !== farmPlace
                    ? walkTable[(walkLevel * P + currentPlace) * P + farmPlace]!
                    : 0;
                if (farmPlace >= 0) currentPlace = farmPlace;
                const farmRelogTicksTotal = Math.round((farmed * farmChargeRate) / RELOG_PENALTY_TICKS) * RELOG_PENALTY_TICKS;
                t += farmed + farmWalk + farmRelogTicksTotal;
                coins += farmed * farmRate;
            }
            coins -= cost;

            // stepDemandAndGain
            let rawWork = fixedRawWork[u]!;
            const supSlots = supplierSlots[u]!;
            if (supSlots.length > 0) {
                let miss = 1;
                const supDefs = supplierDefs[u]!;
                for (let j = 0; j < supSlots.length; j++) {
                    const tr = workTrained[supSlots[j]!]!;
                    if (tr >= 0) miss *= (1 - supDefs[j]!.chance) ** supplyTries(supDefs[j]!, tr);
                }
                rawWork = suppliedWork(rawWork, miss);
            }
            let setup = 0;
            let gainedLen = 0;
            if (hasTr) {
                rawWork = need > 0 ? Math.ceil(need / trainXpPerTick[u]!) : 0;
                if (need > 0) {
                    setup = setupTicks[u]!;
                    if (gainedAmt[trSk]! === 0) gainedList[gainedLen++] = trSk;
                    gainedAmt[trSk]! += need;
                    const sSkills = trainSideSkills[u]!;
                    const sMults = trainSideMults[u]!;
                    for (let j = 0; j < sSkills.length; j++) {
                        const sk = sSkills[j]!;
                        if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                        gainedAmt[sk]! += Math.round(need * sMults[j]!);
                    }
                    const pSpares = producerSpares[u]!;
                    for (let j = 0; j < pSpares.length; j++) {
                        const sc = pSpares[j]!;
                        if (workDone[sc.userActIdx]!) continue;
                        const kept = sc.reserveSkill < 0 || workDone[sc.reserveActIdx]!
                            ? 0
                            : Math.max(0, sc.reserveTargetXp - workXp[sc.reserveSkill]!) / sc.reserveUnitXp;
                        const made = need / sc.unitXp;
                        const units = Math.max(0, Math.floor(made - kept));
                        setup += Math.ceil((units + Math.min(made, kept)) * sc.keepTicks);
                        workSpare[sc.slot] = units;
                    }
                }
            }
            if (hasSpare[u]!) {
                const rawSp = workSpare[spareSlot[u]!]!;
                const units = rawSp >= 0 ? rawSp : 0;
                rawWork = Math.ceil(units * spareUseTicks[u]!);
                if (units > 0) {
                    const spSk = spareXpSkills[u]!;
                    const spAmt = spareXpAmts[u]!;
                    for (let j = 0; j < spSk.length; j++) {
                        const sk = spSk[j]!;
                        if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                        gainedAmt[sk]! += units * spAmt[j]!;
                    }
                }
            }
            if (need > 0) {
                const gSh = shelfGiveShelf[u]!;
                if (gSh.length > 0) {
                    const gSk = shelfGiveSkill[u]!;
                    const gXp = shelfGiveXp[u]!;
                    for (let g = 0; g < gSh.length; g++) {
                        const sk = gSk[g]!;
                        if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                        gainedAmt[sk]! += bought[gSh[g]!]! * gXp[g]!;
                    }
                }
            }
            const fSk = fixedXpSkills[u]!;
            if (fSk.length > 0 && (!hasTr || rawWork > 0)) {
                const fAmt = fixedXpAmts[u]!;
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
            const hostIdx = insideHostIdx[u]!;
            if (hostIdx >= 0 && setup === 0 && workTicks > 0 && prevIdIdx === hostIdx && prevHostDead > 0) {
                absorbed = Math.min(workTicks, prevHostDead);
                workTicks -= absorbed;
                hostStartForAbsorbed = prevStart;
                hostSpanForAbsorbed = prevWorkTicks;
            }
            idleTicks += prevHostDead - absorbed;
            workTicks += setup;
            const actionTicks = workTicks;
            let toolF = 0;
            const tfs = toolFactors[u]!;
            for (let k = 0; k < tfs.length; k++) {
                if (toolF > 0 && tfs[k]! >= toolF) continue;
                const tr = toolRows[u]![k]!;
                for (let j = 0; j < tr.length; j++) if (workDone[tr[j]!]!) { toolF = tfs[k]!; break; }
            }
            if ((toolF > 0 || workFactor[u]! > 0) && workTicks > 0) {
                workTicks = Math.max(1, Math.round(workTicks * (toolF > 0 ? toolF : 1) * (workFactor[u]! > 0 ? workFactor[u]! : 1)));
            }

            const qpDelta = qpGain[u]!;
            const hasForeground = workTicks > 0 || qpDelta > 0;
            const actPlace = placeIdx[u]!;
            if (actPlace >= 0 && currentPlace >= 0 && actPlace !== currentPlace && hasForeground) {
                const baseOff = currentPlace * P + actPlace;
                const walkedTicks = walkTable[walkLevel * P * P + baseOff]!;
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
            if (actPlace >= 0 && hasForeground) currentPlace = endPlaceIdx[u]!;
            if (hasForeground) {
                const xpRelogs = relogXpPer[u]! > 0 && hasTr && need > 0 ? Math.ceil(need / relogXpPer[u]!) : 0;
                t += (relogCount[u]! + xpRelogs) * RELOG_PENALTY_TICKS;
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
                    const needed = XP99 - before;
                    let doneAt: number;
                    if (absorbed > 0 && needed <= (absorbed / Math.max(1, rawWork)) * delta) {
                        const absorbedShare = absorbed / Math.max(1, rawWork);
                        const fracInHost = (needed / delta) / absorbedShare;
                        doneAt = hostStartForAbsorbed + Math.min(hostSpanForAbsorbed, Math.ceil(fracInHost * hostSpanForAbsorbed));
                    } else if (isLump[u]! || workTicks === 0) {
                        doneAt = end;
                    } else {
                        doneAt = start + Math.min(workTicks, Math.ceil((needed / delta) * workTicks));
                    }
                    workSkillFinish[sk] = doneAt;
                }
            }

            const qpBefore = qp;
            qp += qpDelta;
            if (qpBefore < maxQp && qp >= maxQp && qpFinish < 0) qpFinish = end;

            coins += coinGain + coinPerTick[u]! * actionTicks;
            if (coinFarm[u]!) { farmRate = coinFarmRate[u]!; farmChargeRate = coinFarmCharge[u]!; farmPlace = actPlace; }
            laws = lawFloat[u]! ? Math.max(laws, lawGain[u]!) : laws + lawGain[u]!;
            workDone[u] = 1;
            if (isLevelQuest[u]!) walkLevel = computeWalkLevel();

            prevIdIdx = u;
            prevWorkTicks = workTicks;
            prevStart = start;
            prevHostDead = deadTicksRaw[u]! > 0 && workTicks > 0
                ? (deadMaxShare[u]! ? Math.min(deadTicksRaw[u]!, Math.floor(workTicks * STUN_HOST_MAX_DEAD_SHARE)) : deadTicksRaw[u]!)
                : 0;
        }

        if (recordCk) {
            recordCk.order.set(orderIdx);
            saveStateTo(recordCk, N, qp, laws, coins, farmRate, farmChargeRate, farmPlace, qpFinish, t, currentPlace, walkLevel, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevWorkTicks, prevStart, prevHostDead);
            if (wholeAll && !isWholeState(t, totalTravel, totalAbsorbed, travelLegs, idleTicks, prevIdIdx, prevStart, qpFinish)) wholeAll = false;
            recordCk.whole = wholeAll;
            recordCk.valid = true;
        }

        if (joinedK >= 0 && tail) {
            const shift = t - tail.t[joinedK]!;
            const eBase = N * S;
            for (let s = 0; s < S; s++) {
                const f = tail.skillFinish[eBase + s]!;
                if (workSkillFinish[s]! < 0 && f >= 0) workSkillFinish[s] = f + shift;
                workXp[s] = tail.xp[eBase + s]!;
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
        for (let b = 0; b < boardCount; b++) {
            const kind = boardKind[b]!;
            const finish = kind === -1 ? overallFinish : kind === -2 ? qpFinish : workSkillFinish[kind]!;
            if (finish < 0) unfinishedBoards++;
            else boardTickSum += finish;
        }
        resUnfin = unfinishedBoards;
        // Materialize rankSum lazily only on exact (unfinishedBoards, boardTickSum) ties or winning candidates.
        resRank = -1;
        resBoard = boardTickSum;
        resOverall = overallFinish;
        resQp = qpFinish;
        resEnd = t;
        return true;
    };

    const isResBetter = (uB: number, rB: number, bB: number, oB: number, qB: number, eB: number): boolean => {
        if (resUnfin !== uB) return resUnfin < uB;
        if (resBoard !== bB) return resBoard < bB;
        const rA = resolveRankSum();
        if (rA !== rB) return rA < rB;
        const sumA = (resOverall < 0 ? Number.POSITIVE_INFINITY : resOverall) + (resQp < 0 ? Number.POSITIVE_INFINITY : resQp);
        const sumB = (oB < 0 ? Number.POSITIVE_INFINITY : oB) + (qB < 0 ? Number.POSITIVE_INFINITY : qB);
        if (sumA !== sumB) return sumA < sumB;
        return resEnd < eB;
    };

    const isBetter = (
        uA: number, rA: number, bA: number, oA: number, qA: number, eA: number,
        uB: number, rB: number, bB: number, oB: number, qB: number, eB: number,
    ): boolean => {
        if (uA !== uB) return uA < uB;
        // The board tick sum first, then the rank sum: the same order as compareSchedule.
        if (bA !== bB) return bA < bB;
        if (rA !== rB) return rA < rB;
        const sumA = (oA < 0 ? Number.POSITIVE_INFINITY : oA) + (qA < 0 ? Number.POSITIVE_INFINITY : qA);
        const sumB = (oB < 0 ? Number.POSITIVE_INFINITY : oB) + (qB < 0 ? Number.POSITIVE_INFINITY : qB);
        if (sumA !== sumB) return sumA < sumB;
        return eA < eB;
    };

    // DAG-only ancestor/descendant closure matching gateChain with empty gained map (chainMovePass in blockRelocationSearch)
    const ancMark = new Uint32Array(N);
    const descMark = new Uint32Array(N);
    const stackBuf = new Int32Array(N);
    let markGen = 0;
    const fillAnc = (root: number) => {
        markGen++;
        let sp = 0;
        const rReqs = reqIds[root]!;
        for (let i = 0; i < rReqs.length; i++) {
            const r = rReqs[i]!;
            if (ancMark[r] !== markGen && r !== root) { ancMark[r] = markGen; stackBuf[sp++] = r; }
        }
        while (sp > 0) {
            const m = stackBuf[--sp]!;
            const mReqs = reqIds[m]!;
            for (let i = 0; i < mReqs.length; i++) {
                const r = mReqs[i]!;
                if (ancMark[r] !== markGen && r !== root) { ancMark[r] = markGen; stackBuf[sp++] = r; }
            }
        }
        return markGen;
    };
    const fillDesc = (root: number) => {
        markGen++;
        let sp = 0;
        const rDeps = revDeps[root]!;
        for (let i = 0; i < rDeps.length; i++) {
            const d = rDeps[i]!;
            if (descMark[d] !== markGen && d !== root) { descMark[d] = markGen; stackBuf[sp++] = d; }
        }
        while (sp > 0) {
            const m = stackBuf[--sp]!;
            const mDeps = revDeps[m]!;
            for (let i = 0; i < mDeps.length; i++) {
                const d = mDeps[i]!;
                if (descMark[d] !== markGen && d !== root) { descMark[d] = markGen; stackBuf[sp++] = d; }
            }
        }
        return markGen;
    };

    const restBuf = new Int32Array(N);
    const candBuf = new Int32Array(N);
    const restPos = new Int32Array(N);
    const pulledBuf = new Int32Array(N);
    const nonMarkedBuf = new Int32Array(N);
    const startSnap = new Int32Array(N);
    const bestCandBuf = new Int32Array(N);

    const searchFrom = (seedIds: readonly string[], maxBlock: number) => {
        const order = new Int32Array(N);
        if (seedIds.length !== N) return null;
        for (let i = 0; i < N; i++) {
            const idx = idToIdx.get(seedIds[i]!);
            if (idx === undefined) return null;
            order[i] = idx;
        }
        let ckA = allocCheckpoints();
        let ckB = allocCheckpoints();
        if (!runSim(order, null, ckA)) return null;
        let bUnfin = resUnfin, bRank = resolveRankSum(), bBoard = resBoard, bOverall = resOverall, bQp = resQp, bEnd = resEnd;

        const posOf = new Int32Array(N);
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
                        for (let p = 0; p < minJ; p++) candBuf[p] = restBuf[p]!;
                        for (let c = 0; c < len; c++) candBuf[minJ + c] = order[i + c]!;
                        for (let p = minJ; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                        for (let j = minJ; j <= maxJ; j++) {
                            if (j > minJ) {
                                const incoming = candBuf[j - 1 + len]!;
                                for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                candBuf[j - 1] = incoming;
                            }
                            if (j === i) continue;
                            if (runSim(candBuf, ckA, null) && isResBetter(bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                                bUnfin = resUnfin; bRank = resolveRankSum(); bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    if (bestPos !== -1) {
                        for (let k = 0; k < len; k++) candBuf[k] = order[i + k]!;
                        for (let p = 0; p < bestPos; p++) order[p] = restBuf[p]!;
                        for (let k = 0; k < len; k++) order[bestPos + k] = candBuf[k]!;
                        for (let p = bestPos; p < restLen; p++) order[p + len] = restBuf[p]!;
                        runSim(order, null, ckB);
                        const tmp = ckA; ckA = ckB; ckB = tmp;
                        improved = true;
                    }
                }
            }

            // fastChainMovePass (DAG-only requires matching annotate=false best.order === [])
            startSnap.set(order);
            let chainImproved = false;
            for (let si = 0; si < N; si++) {
                const id = startSnap[si]!;
                for (let p = 0; p < N; p++) posOf[order[p]!] = p;
                const i = posOf[id]!;
                const aTag = fillAnc(id);
                const dTag = fillDesc(id);
                let hasBestCand = false;

                for (let j = 0; j < i; j++) {
                    if (ancMark[order[j]!] === aTag) continue;
                    let pLen = 0, nmLen = 0;
                    for (let p = j; p < i; p++) {
                        const x = order[p]!;
                        if (ancMark[x] === aTag) pulledBuf[pLen++] = x;
                        else nonMarkedBuf[nmLen++] = x;
                    }
                    if (pLen === 0) continue;
                    for (let p = 0; p < j; p++) candBuf[p] = order[p]!;
                    for (let p = 0; p < pLen; p++) candBuf[j + p] = pulledBuf[p]!;
                    candBuf[j + pLen] = id;
                    for (let p = 0; p < nmLen; p++) candBuf[j + pLen + 1 + p] = nonMarkedBuf[p]!;
                    for (let p = i + 1; p < N; p++) candBuf[p] = order[p]!;
                    if (runSim(candBuf, ckA, null) && isResBetter(bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                        bUnfin = resUnfin; bRank = resolveRankSum(); bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
                        bestCandBuf.set(candBuf);
                        hasBestCand = true;
                    }
                }
                for (let j = i + 1; j < N; j++) {
                    if (descMark[order[j]!] === dTag) continue;
                    let psLen = 0, nmLen = 0;
                    for (let p = i + 1; p <= j; p++) {
                        const x = order[p]!;
                        if (descMark[x] === dTag) pulledBuf[psLen++] = x;
                        else nonMarkedBuf[nmLen++] = x;
                    }
                    if (psLen === 0) continue;
                    for (let p = 0; p < i; p++) candBuf[p] = order[p]!;
                    for (let p = 0; p < nmLen; p++) candBuf[i + p] = nonMarkedBuf[p]!;
                    candBuf[i + nmLen] = id;
                    for (let p = 0; p < psLen; p++) candBuf[i + nmLen + 1 + p] = pulledBuf[p]!;
                    for (let p = j + 1; p < N; p++) candBuf[p] = order[p]!;
                    if (runSim(candBuf, ckA, null) && isResBetter(bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                        bUnfin = resUnfin; bRank = resolveRankSum(); bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
                        bestCandBuf.set(candBuf);
                        hasBestCand = true;
                    }
                }
                if (hasBestCand) {
                    order.set(bestCandBuf);
                    runSim(order, null, ckB);
                    const tmp = ckA; ckA = ckB; ckB = tmp;
                    chainImproved = true;
                }
            }
            if (chainImproved) improved = true;
            if (!improved) break;
        }
        return { order, ck: ckA, unfin: bUnfin, rank: bRank, board: bBoard, overall: bOverall, qp: bQp, end: bEnd };
    };

    const kickAndFocus = (startOrder: Int32Array, sUnfin: number, sRank: number, sBoard: number, sOverall: number, sQp: number, sEnd: number): Int32Array => {
        const bestOrder = new Int32Array(startOrder);
        if (N < 4) return bestOrder;
        let bUnfin = sUnfin, bRank = sRank, bBoard = sBoard, bOverall = sOverall, bQp = sQp, bEnd = sEnd;
        let ckBest = allocCheckpoints();
        let ckFocus = allocCheckpoints();
        let ckSwap = allocCheckpoints();
        runSim(bestOrder, null, ckBest);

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

        for (let k = 0; k < KICKS; k++) {
            let kickedOk = false;
            for (let tries = 0; tries < 50 && !kickedOk; tries++) {
                workOrder.set(bestOrder);
                for (let m = 0; m < KICK_MOVES; m++) {
                    const len = 1 + rand(3);
                    const i = rand(N - len + 1);
                    for (let c = 0; c < len; c++) pulledBuf[c] = workOrder[i + c]!;
                    // Shift [i+len .. N-1] down by len
                    const tailLen = N - (i + len);
                    if (tailLen > 0) workOrder.copyWithin(i, i + len, N);
                    const curLen = N - len;
                    const j = Math.max(0, Math.min(curLen, i + rand(2 * KICK_SPAN + 1) - KICK_SPAN));
                    if (curLen - j > 0) workOrder.copyWithin(j + len, j, curLen);
                    for (let c = 0; c < len; c++) workOrder[j + c] = pulledBuf[c]!;
                    sites[m * 2] = i;
                    sites[m * 2 + 1] = j;
                }
                if (runSim(workOrder, ckBest, null)) {
                    kickedOk = true;
                }
            }
            if (!kickedOk) continue;

            // focusedRelocationSearch
            runSim(workOrder, null, ckFocus);
            let fUnfin = resUnfin, fRank = resolveRankSum(), fBoard = resBoard, fOverall = resOverall, fQp = resQp, fEnd = resEnd;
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
                        for (let p = 0; p < minJ; p++) candBuf[p] = restBuf[p]!;
                        for (let c = 0; c < len; c++) candBuf[minJ + c] = workOrder[i + c]!;
                        for (let p = minJ; p < restLen; p++) candBuf[p + len] = restBuf[p]!;
                        for (let j = minJ; j <= maxJ; j++) {
                            if (j > minJ) {
                                const incoming = candBuf[j - 1 + len]!;
                                for (let c = len - 1; c >= 0; c--) candBuf[j + c] = candBuf[j - 1 + c]!;
                                candBuf[j - 1] = incoming;
                            }
                            if (j === i) continue;
                            if (runSim(candBuf, ckFocus, null) && isResBetter(fUnfin, fRank, fBoard, fOverall, fQp, fEnd)) {
                                fUnfin = resUnfin; fRank = resolveRankSum(); fBoard = resBoard; fOverall = resOverall; fQp = resQp; fEnd = resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    if (bestPos !== -1) {
                        for (let c = 0; c < len; c++) candBuf[c] = workOrder[i + c]!;
                        for (let p = 0; p < bestPos; p++) workOrder[p] = restBuf[p]!;
                        for (let c = 0; c < len; c++) workOrder[bestPos + c] = candBuf[c]!;
                        for (let p = bestPos; p < restLen; p++) workOrder[p + len] = restBuf[p]!;
                        runSim(workOrder, null, ckSwap);
                        const tmp = ckFocus; ckFocus = ckSwap; ckSwap = tmp;
                        mark(Math.min(i, bestPos) - KICK_MARK, Math.max(i, bestPos) + len + KICK_MARK);
                        break;
                    }
                }
            }

            if (isBetter(fUnfin, fRank, fBoard, fOverall, fQp, fEnd, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                bUnfin = fUnfin; bRank = fRank; bBoard = fBoard; bOverall = fOverall; bQp = fQp; bEnd = fEnd;
                bestOrder.set(workOrder);
                runSim(bestOrder, null, ckSwap);
                const tmp = ckBest; ckBest = ckSwap; ckSwap = tmp;
            }
        }
        return bestOrder;
    };

    const evalForTest = (orderedIds: readonly string[], baseIds?: readonly string[]): FastScore => {
        if (orderedIds.length !== N) return { ok: false };
        const ord = new Int32Array(N);
        for (let i = 0; i < N; i++) {
            const idx = idToIdx.get(orderedIds[i]!);
            if (idx === undefined) return { ok: false };
            ord[i] = idx;
        }
        let ck: FastCheckpoints | null = null;
        if (baseIds && baseIds.length === N) {
            const bOrd = new Int32Array(N);
            let bOk = true;
            for (let i = 0; i < N; i++) {
                const idx = idToIdx.get(baseIds[i]!);
                if (idx === undefined) { bOk = false; break; }
                bOrd[i] = idx;
            }
            if (bOk) {
                ck = allocCheckpoints();
                if (!runSim(bOrd, null, ck)) ck = null;
            }
        }
        if (!runSim(ord, ck, null)) return { ok: false };
        return {
            ok: true,
            unfinishedBoards: resUnfin,
            rankSum: resolveRankSum(),
            boardTickSum: resBoard,
            overallFinish: resOverall < 0 ? null : resOverall,
            qpFinish: resQp < 0 ? null : resQp,
            endTick: resEnd,
        };
    };

    const idsOf = (ord: Int32Array): string[] => Array.from(ord, idx => activities[idx]!.id);

    return { searchFrom, kickAndFocus, isBetter, evalForTest, idsOf };
}

/** Parity test entry point comparing compiled fast simulation against `trySimulate`. */
export function fastSimulateForTest(
    orderedIds: readonly string[],
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    baseIds?: readonly string[],
    live?: LiveStart,
): FastScore {
    return compileFastSim(activities, snapshot, mode, live).evalForTest(orderedIds, baseIds);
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

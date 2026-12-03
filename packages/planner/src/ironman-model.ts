import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { levelForXp, xpForLevel } from './curve';
import { defaultHiscoresPath } from './haggis/boards';
import {
    MAX_QP, SKILLS, XP99, type BoardId, type Evidence, type Mode, type Range, type Skill,
} from './haggis/model';

export const IRONMAN_BOARDS_FILE = join(import.meta.dir, 'ironman-boards.json');
export const CLOCKED_BOARDS: readonly BoardId[] = [...SKILLS, 'overall', 'questpoints'];

const REGION_TRAVEL_TICKS: Record<Mode, number> = { floor: 18, realistic: 32 };
const XP_LEVELS = Array.from({ length: 100 }, (_, i) => xpForLevel(i));
const BOARD_DISPLAY: Record<BoardId, string> = {
    attack: 'Attack',
    defence: 'Defence',
    strength: 'Strength',
    hitpoints: 'Hitpoints',
    ranged: 'Ranged',
    prayer: 'Prayer',
    magic: 'Magic',
    cooking: 'Cooking',
    woodcutting: 'Woodcutting',
    fletching: 'Fletching',
    fishing: 'Fishing',
    firemaking: 'Firemaking',
    crafting: 'Crafting',
    smithing: 'Smithing',
    mining: 'Mining',
    herblore: 'Herblore',
    agility: 'Agility',
    thieving: 'Thieving',
    runecraft: 'Runecraft',
    overall: 'Overall',
    questpoints: 'Quest Points',
    equipment: 'Equipment',
    bank: 'Bank',
    runite: 'Runite',
};

export type ActivityKind = 'quest' | 'prep' | 'skill';

export interface IronmanActivity {
    id: string;
    label: string;
    guideOrder: number;
    kind: ActivityKind;
    place?: string;
    qp?: number;
    requires?: string[];
    minLevel?: Partial<Record<Skill, number>>;
    minQp?: number;
    ticks?: Range;
    train?: { skill: Skill; toLevel: number; xpPerTick: Range; side?: Partial<Record<Skill, number>> };
    xp?: Partial<Record<Skill, number>>;
    lump?: boolean;
    deadTicks?: Range;
    inside?: string;
    evidence: Evidence;
    source: string;
}

export interface HiscoreEntry {
    rank: number;
    name: string;
    level: number;
    ticks: number;
}

export interface FullHiscoreSnapshot {
    takenAt: string;
    boards: ReadonlyMap<BoardId, HiscoreEntry[]>;
}

export interface ProjectedRank {
    rank: number | null;
    top21: boolean;
    leaderTicks: number | null;
    top10Ticks: number | null;
    top21Ticks: number | null;
    gapTo1: number | null;
    gapTo10: number | null;
    gapTo21: number | null;
}

export interface PlacedIronmanStep {
    id: string;
    label: string;
    kind: ActivityKind;
    place?: string;
    start: number;
    end: number;
    workTicks: number;
    travelTicks: number;
    absorbedTicks: number;
    qpGained: number;
    xpGained: Partial<Record<Skill, number>>;
    skillsCompletedHere: Skill[];
    completedOverallHere: boolean;
    completedQpHere: boolean;
    downstreamBoards: number;
}

export interface IronmanBoardOutcome {
    id: BoardId;
    label: string;
    finish: number | null;
    projection: ProjectedRank;
}

export interface IronmanScheduleResult {
    mode: Mode;
    order: PlacedIronmanStep[];
    boards: IronmanBoardOutcome[];
    skillsXp: Record<Skill, number>;
    qp: number;
    endTick: number;
    overallFinish: number | null;
    qpFinish: number | null;
    skillTickSum: number;
    boardTickSum: number;
    top21Count: number;
    top10Count: number;
    top5Count: number;
    rank1Count: number;
    rankSum: number;
    travelTicks: number;
    absorbedTicks: number;
}

export interface OptimizationLever {
    id: string;
    label: string;
    kind: ActivityKind;
    start: number;
    end: number;
    foregroundTicks: number;
    downstreamBoards: number;
    boardTicksSavedPerTick: number;
    boardTicksSaved10Pct: number;
}

const SNAPSHOT_BOARD_MAP = new Map<string, BoardId>([
    ...SKILLS.map(s => [`${s[0]!.toUpperCase()}${s.slice(1)}`, s] as const),
    ['Overall', 'overall'],
    ['Quest Points', 'questpoints'],
]);

function fastLevelForXp(xp: number): number {
    for (let lvl = 99; lvl >= 1; lvl--) {
        if (xp >= XP_LEVELS[lvl]!) return lvl;
    }
    return levelForXp(xp);
}

/** Load and validate the solo Ironman activity table from JSON. */
export function loadIronmanActivities(path = IRONMAN_BOARDS_FILE): IronmanActivity[] {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { activities?: IronmanActivity[] };
    const list = raw.activities ?? [];
    if (list.length === 0) throw new Error(`No Ironman activities in ${path}`);
    const ids = new Set<string>();
    let totalQp = 0;
    for (const a of list) {
        if (ids.has(a.id)) throw new Error(`Duplicate Ironman activity id: ${a.id}`);
        ids.add(a.id);
        totalQp += a.qp ?? 0;
    }
    for (const a of list) {
        for (const req of a.requires ?? []) {
            if (!ids.has(req)) throw new Error(`Activity ${a.id} references unknown prerequisite ${req}`);
        }
        if (a.inside && !ids.has(a.inside)) {
            throw new Error(`Activity ${a.id} references unknown host ${a.inside}`);
        }
    }
    if (totalQp !== MAX_QP) {
        throw new Error(`Ironman quest QP sum ${totalQp} does not equal ${MAX_QP}`);
    }
    return list;
}

/** Parse all top-21 rows for every clocked hiscore board from a snapshot JSON file. */
export function loadFullHiscoreBoards(snapshotPath = defaultHiscoresPath()): FullHiscoreSnapshot {
    const raw = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
        takenAt?: string;
        boards?: { board: string; rows: HiscoreEntry[] }[];
    };
    const boards = new Map<BoardId, HiscoreEntry[]>();
    for (const entry of raw.boards ?? []) {
        const id = SNAPSHOT_BOARD_MAP.get(entry.board);
        if (!id) continue;
        boards.set(id, entry.rows.map(r => ({ ...r })));
    }
    return { takenAt: raw.takenAt ?? 'unknown', boards };
}

/** Project where `finishTicks` at max level/QP places against a board's top-21 rows. */
export function projectedBoardRank(rows: readonly HiscoreEntry[] | undefined, finishTicks: number | null): ProjectedRank {
    if (!rows || rows.length === 0 || finishTicks === null) {
        return {
            rank: null,
            top21: false,
            leaderTicks: rows?.[0]?.ticks ?? null,
            top10Ticks: rows?.[9]?.ticks ?? null,
            top21Ticks: rows?.[rows.length - 1]?.ticks ?? null,
            gapTo1: null,
            gapTo10: null,
            gapTo21: null,
        };
    }
    const maxScore = rows.reduce((m, r) => Math.max(m, r.level), 0);
    const leaderTicks = rows[0]?.ticks ?? null;
    const top10Row = rows.length >= 10 ? rows[9] : undefined;
    const top21Row = rows[rows.length - 1];
    let rank: number | null = null;
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        if (row.level < maxScore || finishTicks < row.ticks) {
            rank = i + 1;
            break;
        }
    }
    return {
        rank,
        top21: rank !== null,
        leaderTicks,
        top10Ticks: top10Row?.ticks ?? null,
        top21Ticks: top21Row?.ticks ?? null,
        gapTo1: leaderTicks === null ? null : finishTicks - leaderTicks,
        gapTo10: top10Row ? finishTicks - top10Row.ticks : null,
        gapTo21: top21Row ? finishTicks - top21Row.ticks : null,
    };
}

/** Deterministic static Master Guide order, preserving topological prerequisites. */
export function guideStaticOrder(activities: readonly IronmanActivity[]): string[] {
    const byId = new Map(activities.map(a => [a.id, a]));
    const remaining = [...activities].sort((a, b) => a.guideOrder - b.guideOrder);
    const done = new Set<string>();
    const out: string[] = [];
    while (remaining.length > 0) {
        const idx = remaining.findIndex(a => (a.requires ?? []).every(r => done.has(r)));
        if (idx === -1) {
            const stuck = remaining.map(a => `${a.id}(req:${(a.requires ?? []).join(',')})`).join('; ');
            throw new Error(`Cycle in Ironman activity prerequisites: ${stuck}`);
        }
        const next = remaining.splice(idx, 1)[0]!;
        done.add(next.id);
        out.push(byId.get(next.id)!.id);
    }
    return out;
}

function trySimulate(
    orderedIds: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): { ok: true; result: IronmanScheduleResult } | { ok: false; reason: string } {
    if (orderedIds.length !== byId.size) {
        return { ok: false, reason: `Expected ${byId.size} activities, got ${orderedIds.length}` };
    }
    const done = new Set<string>();
    const xp: Record<Skill, number> = Object.fromEntries(SKILLS.map(s => [s, 0])) as Record<Skill, number>;
    const skillFinish: Record<Skill, number | null> = Object.fromEntries(SKILLS.map(s => [s, null])) as Record<Skill, number | null>;
    const remainingDead = new Map<string, number>();

    let qp = 0;
    let qpFinish: number | null = null;
    let t = 0;
    let currentPlace: string | undefined;
    let totalTravel = 0;
    let totalAbsorbed = 0;
    const rawOrder: Omit<PlacedIronmanStep, 'downstreamBoards'>[] = [];

    for (const id of orderedIds) {
        const a = byId.get(id);
        if (!a) return { ok: false, reason: `Unknown activity id ${id}` };
        if (done.has(id)) return { ok: false, reason: `Duplicate activity id ${id}` };
        for (const req of a.requires ?? []) {
            if (!done.has(req)) return { ok: false, reason: `${id} requires ${req} first` };
        }
        if ((a.minQp ?? 0) > qp) {
            return { ok: false, reason: `${id} requires ${a.minQp} QP (have ${qp})` };
        }
        for (const [sk, needLvl] of Object.entries(a.minLevel ?? {}) as [Skill, number][]) {
            const haveLvl = fastLevelForXp(xp[sk]);
            if (haveLvl < needLvl) {
                return { ok: false, reason: `${id} requires ${sk} ${needLvl} (have ${haveLvl})` };
            }
        }

        let rawWork = 0;
        const gained: Partial<Record<Skill, number>> = {};

        if (a.train) {
            const targetXp = XP_LEVELS[a.train.toLevel] ?? XP99;
            const need = Math.max(0, targetXp - xp[a.train.skill]);
            const rate = a.train.xpPerTick[mode];
            rawWork = need > 0 ? Math.ceil(need / rate) : 0;
            if (need > 0) {
                gained[a.train.skill] = need;
                for (const [sideSkill, mult] of Object.entries(a.train.side ?? {}) as [Skill, number][]) {
                    gained[sideSkill] = (gained[sideSkill] ?? 0) + Math.round(need * mult);
                }
            }
        } else {
            rawWork = a.ticks?.[mode] ?? 0;
        }

        if (a.xp) {
            for (const [sk, amt] of Object.entries(a.xp) as [Skill, number][]) {
                gained[sk] = (gained[sk] ?? 0) + amt;
            }
        }

        let absorbed = 0;
        let workTicks = rawWork;
        if (a.inside && workTicks > 0) {
            const avail = remainingDead.get(a.inside) ?? 0;
            if (avail > 0) {
                absorbed = Math.min(workTicks, avail);
                remainingDead.set(a.inside, avail - absorbed);
                workTicks -= absorbed;
            }
        }

        const needsMove = a.place && currentPlace && a.place !== currentPlace && (workTicks > 0 || (a.qp ?? 0) > 0);
        const travelTicks = needsMove ? REGION_TRAVEL_TICKS[mode] : 0;
        if (travelTicks > 0) {
            t += travelTicks;
            totalTravel += travelTicks;
        }
        if (a.place && (workTicks > 0 || (a.qp ?? 0) > 0)) currentPlace = a.place;

        const start = t;
        const end = start + workTicks;
        t = end;
        totalAbsorbed += absorbed;

        if (a.deadTicks && workTicks > 0) {
            const dead = a.train
                ? Math.min(a.deadTicks[mode], Math.floor(workTicks * 0.4))
                : a.deadTicks[mode];
            if (dead > 0) remainingDead.set(a.id, dead);
        }

        const completedHere: Skill[] = [];
        for (const [sk, delta] of Object.entries(gained) as [Skill, number][]) {
            if (delta <= 0) continue;
            const before = xp[sk];
            const after = before + delta;
            xp[sk] = after;
            if (before < XP99 && after >= XP99 && skillFinish[sk] === null) {
                // Linear XP settles strictly proportionally unless lump quest end.
                const needed = XP99 - before;
                const doneAt = a.lump || workTicks === 0
                    ? end
                    : start + Math.min(workTicks, Math.ceil((needed / delta) * workTicks));
                skillFinish[sk] = doneAt;
                completedHere.push(sk);
            }
        }

        const qpBefore = qp;
        const qpDelta = a.qp ?? 0;
        qp += qpDelta;
        let completedQpHere = false;
        if (qpBefore < MAX_QP && qp >= MAX_QP && qpFinish === null) {
            qpFinish = end;
            completedQpHere = true;
        }

        done.add(id);
        rawOrder.push({
            id: a.id,
            label: a.label,
            kind: a.kind,
            place: a.place,
            start,
            end,
            workTicks,
            travelTicks,
            absorbedTicks: absorbed,
            qpGained: qpDelta,
            xpGained: gained,
            skillsCompletedHere: completedHere,
            completedOverallHere: false,
            completedQpHere,
        });
    }

    let overallFinish: number | null = 0;
    for (const sk of SKILLS) {
        const f = skillFinish[sk];
        if (f === null) {
            overallFinish = null;
            break;
        }
        if (f > overallFinish) overallFinish = f;
    }

    if (overallFinish !== null) {
        for (let i = rawOrder.length - 1; i >= 0; i--) {
            const step = rawOrder[i]!;
            if (step.skillsCompletedHere.length > 0 && step.start <= overallFinish && overallFinish <= step.end) {
                step.completedOverallHere = true;
                break;
            }
        }
    }

    const boards: IronmanBoardOutcome[] = [];
    let skillTickSum = 0;
    let boardTickSum = 0;
    let top21Count = 0;
    let top10Count = 0;
    let top5Count = 0;
    let rank1Count = 0;
    let rankSum = 0;

    for (const id of CLOCKED_BOARDS) {
        const finish = id === 'overall' ? overallFinish : id === 'questpoints' ? qpFinish : skillFinish[id as Skill];
        const rows = snapshot.boards.get(id);
        const projection = projectedBoardRank(rows, finish);
        boards.push({ id, label: BOARD_DISPLAY[id], finish, projection });
        const effectiveFinish = finish ?? 10_000_000;
        boardTickSum += effectiveFinish;
        if (id !== 'overall' && id !== 'questpoints') skillTickSum += effectiveFinish;
        if (projection.rank !== null) {
            top21Count++;
            if (projection.rank <= 10) top10Count++;
            if (projection.rank <= 5) top5Count++;
            if (projection.rank === 1) rank1Count++;
            rankSum += projection.rank;
        } else {
            rankSum += 22;
        }
    }

    const boardFinishes = boards.map(b => b.finish ?? Number.POSITIVE_INFINITY);
    const order: PlacedIronmanStep[] = rawOrder.map(step => ({
        ...step,
        downstreamBoards: boardFinishes.filter(f => f >= step.end).length,
    }));

    return {
        ok: true,
        result: {
            mode,
            order,
            boards,
            skillsXp: xp,
            qp,
            endTick: t,
            overallFinish,
            qpFinish,
            skillTickSum,
            boardTickSum,
            top21Count,
            top10Count,
            top5Count,
            rank1Count,
            rankSum,
            travelTicks: totalTravel,
            absorbedTicks: totalAbsorbed,
        },
    };
}

/** Validate prerequisites/levels/QP and simulate an explicit activity execution order. */
export function simulateIronmanSchedule(
    orderedIds: readonly string[],
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): IronmanScheduleResult {
    const byId = new Map(activities.map(a => [a.id, a]));
    const sim = trySimulate(orderedIds, byId, snapshot, mode);
    if (!sim.ok) throw new Error(sim.reason);
    return sim.result;
}

function compareSchedule(a: IronmanScheduleResult, b: IronmanScheduleResult): number {
    if (a.boardTickSum !== b.boardTickSum) return a.boardTickSum - b.boardTickSum;
    if (a.rankSum !== b.rankSum) return a.rankSum - b.rankSum;
    const sumAB = (a.overallFinish ?? 10_000_000) + (a.qpFinish ?? 10_000_000);
    const sumBB = (b.overallFinish ?? 10_000_000) + (b.qpFinish ?? 10_000_000);
    if (sumAB !== sumBB) return sumAB - sumBB;
    return a.endTick - b.endTick;
}

function buildGreedySmithOrder(activities: readonly IronmanActivity[], mode: Mode): string[] {
    const byId = new Map(activities.map(a => [a.id, a]));
    const dependents = new Map<string, number>();
    for (const a of activities) {
        for (const r of a.requires ?? []) {
            dependents.set(r, (dependents.get(r) ?? 0) + 1);
        }
    }
    const done = new Set<string>();
    const xp: Record<Skill, number> = Object.fromEntries(SKILLS.map(s => [s, 0])) as Record<Skill, number>;
    let qp = 0;
    const out: string[] = [];

    while (done.size < activities.length) {
        const eligible = activities.filter(a => {
            if (done.has(a.id)) return false;
            if (!(a.requires ?? []).every(r => done.has(r))) return false;
            if ((a.minQp ?? 0) > qp) return false;
            for (const [sk, need] of Object.entries(a.minLevel ?? {}) as [Skill, number][]) {
                if (fastLevelForXp(xp[sk]) < need) return false;
            }
            return true;
        });
        if (eligible.length === 0) {
            throw new Error(`No eligible activity left in greedy construction after ${out.length} steps`);
        }

        eligible.sort((a, b) => {
            const score = (x: IronmanActivity) => {
                let ticks = x.ticks?.[mode] ?? 0;
                let boardsCompleted = 0;
                if (x.train) {
                    const targetXp = XP_LEVELS[x.train.toLevel] ?? XP99;
                    const rem = Math.max(0, targetXp - xp[x.train.skill]);
                    ticks = rem > 0 ? Math.ceil(rem / x.train.xpPerTick[mode]) : 0;
                    if (xp[x.train.skill] < XP99 && targetXp >= XP99) boardsCompleted += 1;
                }
                if (x.inside && done.has(x.inside)) ticks = Math.max(0, ticks - 400);
                for (const [sk, amt] of Object.entries(x.xp ?? {}) as [Skill, number][]) {
                    if (xp[sk] < XP99 && xp[sk] + amt >= XP99) boardsCompleted += 1;
                }
                if (qp < MAX_QP && qp + (x.qp ?? 0) >= MAX_QP) boardsCompleted += 1;
                const unlockWeight = 0.25 * (dependents.get(x.id) ?? 0) + (x.qp ?? 0) * 0.05;
                const value = Math.max(0.15, boardsCompleted + unlockWeight);
                return ticks / value;
            };
            const diff = score(a) - score(b);
            return diff !== 0 ? diff : a.guideOrder - b.guideOrder;
        });

        const chosen = eligible[0]!;
        done.add(chosen.id);
        out.push(chosen.id);
        qp += chosen.qp ?? 0;
        if (chosen.train) {
            const targetXp = XP_LEVELS[chosen.train.toLevel] ?? XP99;
            const gain = Math.max(0, targetXp - xp[chosen.train.skill]);
            xp[chosen.train.skill] += gain;
            for (const [sk, m] of Object.entries(chosen.train.side ?? {}) as [Skill, number][]) {
                xp[sk] += Math.round(gain * m);
            }
        }
        for (const [sk, amt] of Object.entries(chosen.xp ?? {}) as [Skill, number][]) {
            xp[sk] += amt;
        }
        void byId;
    }
    return out;
}

/**
 * Minimize total ticks across all 21 clocked hiscore boards via Smith-rule topological construction
 * followed by exact DAG-valid relocation and swap local search.
 */
export function optimizeIronmanSchedule(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): IronmanScheduleResult {
    const byId = new Map(activities.map(a => [a.id, a]));
    const candidates = [guideStaticOrder(activities), buildGreedySmithOrder(activities, mode)];

    let bestOrder = candidates[0]!;
    let bestSim = trySimulate(bestOrder, byId, snapshot, mode);
    if (!bestSim.ok) throw new Error(bestSim.reason);

    for (const cand of candidates.slice(1)) {
        const s = trySimulate(cand, byId, snapshot, mode);
        if (s.ok && compareSchedule(s.result, bestSim.result) < 0) {
            bestOrder = cand;
            bestSim = s;
        }
    }

    const n = bestOrder.length;
    for (let pass = 0; pass < 8; pass++) {
        let improved = false;
        for (let i = 0; i < n; i++) {
            const id = bestOrder[i]!;
            const without = [...bestOrder.slice(0, i), ...bestOrder.slice(i + 1)];
            let bestPos = -1;
            for (let j = 0; j < n; j++) {
                if (j === i) continue;
                const cand = [...without.slice(0, j), id, ...without.slice(j)];
                const sim = trySimulate(cand, byId, snapshot, mode);
                if (sim.ok && compareSchedule(sim.result, bestSim.result) < 0) {
                    bestSim = sim;
                    bestPos = j;
                }
            }
            if (bestPos !== -1) {
                bestOrder = [...without.slice(0, bestPos), id, ...without.slice(bestPos)];
                improved = true;
            }
        }
        if (!improved) break;
    }

    return bestSim.result;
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

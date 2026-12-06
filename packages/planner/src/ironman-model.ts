import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { levelForXp, xpForLevel } from './curve';
import { defaultHiscoresPath } from './haggis/boards';
import {
    MAX_QP, SKILLS, XP99, type BoardId, type Evidence, type Mode, type Range, type Skill,
} from './haggis/model';

export const IRONMAN_BOARDS_FILE = join(import.meta.dir, 'ironman-boards.json');
export const CLOCKED_BOARDS: readonly BoardId[] = [...SKILLS, 'overall', 'questpoints'];

// Travel between two places: the world planner's walked tiles between the place hubs (ironman-travel.json, written by
// tools/ironman-travel.ts) times the measured ticks a tile, plus its fixed transport ticks. A place outside that file (a
// test fixture) pays the flat fallback.
const FALLBACK_TRAVEL_TICKS: Record<Mode, number> = { floor: 18, realistic: 32 };
const IRONMAN_TRAVEL_FILE = join(import.meta.dir, 'ironman-travel.json');
type TravelMatrix = { tiles: Record<string, Record<string, number>>; fixed: Record<string, Record<string, number>> };
let travelData: (TravelMatrix & {
    ticksPerTile: Record<Mode, number>;
    teleport: TravelMatrix & { laws: Record<string, Record<string, number>> };
    levels?: (TravelMatrix & { after: string[] })[];
}) | undefined;
// Law runes come only from kills (`lawRunes`): the Magic Guild law shelf reads empty in every live snapshot. Chaos druids
// also drop the earth and air runes (chaos_druid.rs2); the water or fire rune of a Falador, Varrock or Ardougne cast
// (at most 1 a law, magic_spells.dbrow) is bought at Aubury (varrock.inv, runes.obj cost 4), whose 140th unit sold costs
// floor((1000 + min(10 x 140, 5000)) x 4 / 1000) = 9 coins (shop.rs2 calc_shop_value).
export const TELEPORT_SHOP_COINS_PER_LAW = 10;
// The teleport matrix casts with every quest done and skills 99 (tools/ironman-travel.ts); its highest-level standard
// teleport is Trollheim, Magic 61 (magic_spells.dbrow).
export const TELEPORT_MAGIC_LEVEL = 61;
/**
 * Ticks and law runes from one place to another, walking or (teleport) with law and elemental runes held. With `done`, a walk
 * uses the highest `levels` matrix whose shortcut quests are all done; without it, the all-quest matrix.
 */
export function regionTravel(from: string, to: string, mode: Mode, teleport = false, done?: ReadonlySet<string>): { ticks: number; laws: number } {
    if (from === to) return { ticks: 0, laws: 0 };
    return travelIn(teleport ? loadTravel().teleport : walkMatrix(done), from, to, mode, teleport);
}
function loadTravel(): NonNullable<typeof travelData> {
    return travelData ??= JSON.parse(readFileSync(IRONMAN_TRAVEL_FILE, 'utf8'));
}
/** The matrix of a walk with `done` (regionTravel). It changes only when a step in a level's `after` list is done
 *  (levelQuestIds), so the simulator keeps it between steps. */
function walkMatrix(done: ReadonlySet<string> | undefined): TravelMatrix {
    const d = loadTravel();
    if (!done || !d.levels?.length) return d;
    let m: TravelMatrix = d.levels[0]!;
    for (const l of d.levels) if (l.after.every(id => done.has(id))) m = l;
    return m;
}
let levelQuestIdSet: ReadonlySet<string> | undefined;
function levelQuestIds(): ReadonlySet<string> {
    return levelQuestIdSet ??= new Set((loadTravel().levels ?? []).flatMap(l => l.after));
}
function travelIn(m: TravelMatrix, from: string, to: string, mode: Mode, teleport: boolean): { ticks: number; laws: number } {
    const tiles = m.tiles[from]?.[to];
    if (tiles === undefined) return { ticks: FALLBACK_TRAVEL_TICKS[mode], laws: 0 };
    return {
        ticks: Math.ceil(tiles * travelData!.ticksPerTile[mode] + (m.fixed[from]?.[to] ?? 0)),
        laws: teleport ? (travelData!.teleport.laws[from]?.[to] ?? 0) : 0,
    };
}
export function regionTravelTicks(from: string, to: string, mode: Mode, done?: ReadonlySet<string>): number {
    return regionTravel(from, to, mode, false, done).ticks;
}
const XP_LEVELS = Array.from({ length: 100 }, (_, i) => xpForLevel(i));
const STUN_HOST_MAX_DEAD_SHARE = 0.4;
const UNLOCK_WEIGHT_PER_DEP = 0.25;
const UNLOCK_WEIGHT_PER_QP = 0.05;
const MIN_ACTIVITY_VALUE = 0.15;
const UNRANKED_PENALTY = 22;
const BLOCK_SIZES = [3, 5] as const;
const MAX_SEARCH_PASSES = 20;
// The kick search (kickSearch): kicks, blocks moved a kick, how far a kicked block moves, how far a re-searched block
// moves, the radius re-searched around each moved position, and the fixed random seed.
const KICKS = 48;
const KICK_MOVES = 2;
const KICK_SPAN = 10;
const KICK_WINDOW = 12;
const KICK_MARK = 5;
const KICK_RANDOM_SEED = 12345;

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
    /** Foreground ticks a `train` step pays when it still has XP to gain (supply trips). A step with setup is never
     *  absorbed into an `inside` host, because its supplies arrive only after the host window. */
    setupTicks?: Range;
    evidence: Evidence;
    source: string;
    /** A strict solo route chain from a new account (scripts/measure/route-chain.ts) that ran this step at three seeds
     *  with no trade, helper or preset kit. MEASURED alone can be a bench from a kit preset. */
    strict?: StrictProof;
    /** Law runes this step's kills drop. Later moves may teleport (ironman-travel.json `teleport`) while they last. */
    lawRunes?: { count: number; evidence: Evidence; source: string };
    /** Coins: `cost` is spent at the start and the step waits until the account holds it; `gain` arrives at the end;
     *  `perTick` arrives for each foreground work tick. A strict account starts with none (strict-start.ts pack).
     *  `farm`: once the step is done, a later shortfall is farmed there at `perTick` before the costly step (the live
     *  Master Guide run pickpockets knights to a coin target, fastThieveKnight targetGp).
     *  `shelf`: units bought at the start, one for each `unitXp` of the train XP still to gain, so the cost follows the
     *  step's place in the schedule. Steps that name one shelf `id` share its sales: the k-th unit sold from it costs
     *  floor((1000 + min(10k, 5000)) x `cost` / 1000) (shop.rs2 calc_shop_value at sell 1000, delta 10; no restock).
     *  `back`: coins at the end, `each` for each `unitXp` of the train XP gained, for at most the units the `from` step
     *  made (its train XP gained / `fromUnitXp`). */
    coins?: {
        cost?: number;
        gain?: number;
        perTick?: number;
        source: string;
        farm?: boolean;
        shelf?: { id: string; cost: number; unitXp: number };
        back?: { unitXp: number; each: number; from: string; fromUnitXp: number };
    };
    /** Units of a producer step's output that a reserving step leaves over, used by this step. When `from` runs, it makes
     *  (train XP gained / unitXp) units; `reserve` keeps (its XP still to its toLevel / its unitXp) of them, or none once
     *  it is done. `from` pays `keepTicks` foreground ticks for each unit it keeps (bank trips): the reserve's units and
     *  the spare ones. This step pays `useTicks` and gains `xp` for each spare unit. A step with `spare` has no `ticks`,
     *  `train` or `xp` of its own. */
    spare?: {
        from: string;
        unitXp: number;
        reserve: { id: string; unitXp: number };
        keepTicks: Range;
        useTicks: Range;
        xp: Partial<Record<Skill, number>>;
    };
}

/** Spare units by user step id, set when their producer runs. */
interface SpareState {
    users: readonly IronmanActivity[];
    byId: ReadonlyMap<string, IronmanActivity>;
    done: ReadonlySet<string>;
    units: Map<string, number>;
}

const spareUsersCache = new WeakMap<ReadonlyMap<string, IronmanActivity>, readonly IronmanActivity[]>();
function spareState(byId: ReadonlyMap<string, IronmanActivity>, done: ReadonlySet<string>): SpareState {
    let users = spareUsersCache.get(byId);
    if (!users) {
        users = [...byId.values()].filter(a => a.spare);
        spareUsersCache.set(byId, users);
    }
    return { users, byId, done, units: new Map() };
}

export interface StrictProof {
    /** `<route> <nn>-<segment>` in scripts/measure/route-cases.ts. */
    segment: string;
    /** The hosted GitHub Actions run. */
    run: string;
    /** The segment's logged-in ticks at seeds 7, 8 and 9. */
    ticks: [number, number, number];
    /** Ticks of the segment's walk in from the row before, which the plan charges as travel, not as the row's ticks. */
    travel?: number;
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
    /** Boards whose clock this step moves: skills it gives XP below 99, and Quest Points while below the cap. */
    feeds: BoardId[];
    /** Later activities with a gate this step closes (a `requires` edge, a level or a QP threshold). */
    unlocks: string[];
    /** Weakest evidence among the step's ticks, rate and setup. */
    evidence: Evidence;
    /** A strict route chain ran this step from a new account. */
    strict: boolean;
    /** Coins held after the step. */
    coinsAfter: number;
    /** Ticks spent farming coins for this step's cost (with a travel leg to the farm when needed). */
    coinFarmTicks: number;
    downstreamBoards: number;
}

export interface BoardRuleAudit {
    travelLegs: number;
    travelTicks: number;
    idleTicks: number;
    /** Steps with foreground ticks that feed no board and unlock nothing. */
    deadSteps: string[];
    multiFeedSteps: number;
    unmeasured: string[];
    /** Foreground steps that no strict route chain from a new account has run. */
    notStrict: string[];
}

const EVIDENCE_STRENGTH: Record<Evidence, number> = { MEASURED: 2, 'CODE-READ': 1, ESTIMATE: 0 };

function stepEvidence(a: IronmanActivity): Evidence {
    const all = [a.evidence, a.train?.xpPerTick.evidence, a.setupTicks?.evidence]
        .filter((e): e is Evidence => e !== undefined);
    return all.reduce((w, e) => (EVIDENCE_STRENGTH[e] < EVIDENCE_STRENGTH[w] ? e : w), 'MEASURED' as Evidence);
}

/** Check a schedule against the board rules: no dead walks, no waiting, every step feeds or unlocks a board. */
export function auditBoardRules(schedule: IronmanScheduleResult): BoardRuleAudit {
    const foreground = (s: PlacedIronmanStep) => s.workTicks > 0;
    return {
        travelLegs: schedule.travelLegs,
        travelTicks: schedule.travelTicks,
        idleTicks: schedule.idleTicks,
        deadSteps: schedule.order.filter(s => foreground(s) && s.feeds.length === 0 && s.unlocks.length === 0).map(s => s.id),
        multiFeedSteps: schedule.order.filter(s => s.feeds.length >= 2).length,
        unmeasured: schedule.order.filter(s => foreground(s) && s.evidence !== 'MEASURED').map(s => s.id),
        notStrict: schedule.order.filter(s => foreground(s) && !s.strict).map(s => s.id),
    };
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
    unfinishedBoards: number;
    skillTickSum: number;
    boardTickSum: number;
    top21Count: number;
    top10Count: number;
    top5Count: number;
    rank1Count: number;
    rankSum: number;
    travelTicks: number;
    /** Region moves; each one is a walk that feeds no board. */
    travelLegs: number;
    absorbedTicks: number;
    /** Host dead ticks (stun windows) that no guest step filled: waiting. */
    idleTicks: number;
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
const BOARD_DISPLAY_MAP = new Map<BoardId, string>(
    Array.from(SNAPSHOT_BOARD_MAP, ([label, id]) => [id, label] as const),
);

// The highest level 1..99 whose XP the given XP reaches: a binary search over the rising XP_LEVELS (7 compares, not up
// to 99). Below level 1, levelForXp decides.
function fastLevelForXp(xp: number): number {
    if (xp < XP_LEVELS[1]!) return levelForXp(xp);
    let lo = 1, hi = 99;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (xp >= XP_LEVELS[mid]!) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

// Fresh characters spawn with Hitpoints 10 (XP_LEVELS[10]), matching server player initialization.
const STARTING_XP: Readonly<Record<Skill, number>> = { ...(Object.fromEntries(SKILLS.map(s => [s, 0])) as Record<Skill, number>), hitpoints: XP_LEVELS[10]! };
const NO_SKILL_FINISH: Readonly<Record<Skill, number | null>> = Object.fromEntries(SKILLS.map(s => [s, null])) as Record<Skill, number | null>;

function createStartingXp(): Record<Skill, number> {
    return { ...STARTING_XP };
}

// The search simulates each order about 100,000 times; the entries of an activity's skill maps are read once. Activity
// objects are not changed after they are loaded.
const NO_ENTRIES: readonly [Skill, number][] = [];
const entriesCache = new WeakMap<object, readonly [Skill, number][]>();
function skillEntries(o: Partial<Record<Skill, number>> | undefined): readonly [Skill, number][] {
    if (!o) return NO_ENTRIES;
    let e = entriesCache.get(o);
    if (!e) {
        e = Object.entries(o) as [Skill, number][];
        entriesCache.set(o, e);
    }
    return e;
}

function validateRangeBounds(id: string, field: string, r: Range, minValue: number, allowZero = true): void {
    for (const mode of ['floor', 'realistic'] as const) {
        const val = r[mode];
        if (!Number.isFinite(val) || (allowZero ? val < minValue : val <= minValue)) {
            throw new Error(`Activity ${id} has invalid ${field}.${mode}=${val}`);
        }
    }
}

/** Validate an array of Ironman activities for structural, numeric, and QP invariants. */
export function validateIronmanActivities(list: readonly IronmanActivity[], sourceLabel = 'activities'): void {
    if (list.length === 0) throw new Error(`No Ironman activities in ${sourceLabel}`);
    const ids = new Set<string>();
    let totalQp = 0;
    for (const a of list) {
        if (ids.has(a.id)) throw new Error(`Duplicate Ironman activity id: ${a.id}`);
        ids.add(a.id);
        totalQp += a.qp ?? 0;
        if (a.ticks) validateRangeBounds(a.id, 'ticks', a.ticks, 0, true);
        if (a.deadTicks) validateRangeBounds(a.id, 'deadTicks', a.deadTicks, 0, true);
        if (a.setupTicks) {
            if (!a.train) throw new Error(`Activity ${a.id} has setupTicks without train`);
            validateRangeBounds(a.id, 'setupTicks', a.setupTicks, 0, true);
        }
        if (a.train) {
            if (!Number.isInteger(a.train.toLevel) || a.train.toLevel < 1 || a.train.toLevel > 99) {
                throw new Error(`Activity ${a.id} has out-of-range train.toLevel=${a.train.toLevel}`);
            }
            validateRangeBounds(a.id, 'train.xpPerTick', a.train.xpPerTick, 0, false);
        }
        if (a.strict) {
            if (a.evidence !== 'MEASURED') throw new Error(`Activity ${a.id} has a strict proof but evidence ${a.evidence}`);
            // One segment ("ironman-strict 02-hetty") or a span of segments for a lump row ("route 03-rj..08-cog").
            if (!/^[a-z0-9-]+ \d{2}-[a-z0-9-]+(\.\.\d{2}-[a-z0-9-]+)?$/.test(a.strict.segment) || !/^\d+$/.test(a.strict.run)
                || a.strict.ticks.length !== 3 || a.strict.ticks.some(t => !Number.isInteger(t) || t <= 0)
                || (a.strict.travel !== undefined && (!Number.isInteger(a.strict.travel) || a.strict.travel < 0 || a.strict.travel >= Math.min(...a.strict.ticks)))) {
                throw new Error(`Activity ${a.id} has an invalid strict proof ${JSON.stringify(a.strict)}`);
            }
        }
        if (a.coins) {
            const { cost = 0, gain = 0, perTick = 0, source } = a.coins;
            if (![cost, gain, perTick].every(n => Number.isFinite(n) && n >= 0) || !source) {
                throw new Error(`Activity ${a.id} has invalid coins ${JSON.stringify(a.coins)}`);
            }
            const { shelf, back } = a.coins;
            if (shelf && (!a.train || !shelf.id || !(shelf.cost > 0) || !(shelf.unitXp > 0))) {
                throw new Error(`Activity ${a.id} has an invalid coins.shelf ${JSON.stringify(shelf)}`);
            }
            if (back && (!a.train || !(back.unitXp > 0) || !(back.each > 0) || !(back.fromUnitXp > 0)
                || !(a.requires ?? []).includes(back.from))) {
                throw new Error(`Activity ${a.id} has an invalid coins.back ${JSON.stringify(back)}`);
            }
        }
        if (a.spare) {
            const sp = a.spare;
            if (a.ticks || a.train || a.xp) throw new Error(`Activity ${a.id} has spare with its own ticks, train or xp`);
            if (!(sp.unitXp > 0) || !(sp.reserve.unitXp > 0) || Object.values(sp.xp).some(v => !(Number(v) >= 0))) {
                throw new Error(`Activity ${a.id} has invalid spare ${JSON.stringify(sp)}`);
            }
            validateRangeBounds(a.id, 'spare.keepTicks', sp.keepTicks, 0, true);
            validateRangeBounds(a.id, 'spare.useTicks', sp.useTicks, 0, true);
            if (!(a.requires ?? []).includes(sp.from)) throw new Error(`Activity ${a.id} spare.from ${sp.from} is not in requires`);
        }
    }
    const byId = new Map(list.map(a => [a.id, a]));
    for (const a of list) {
        if (!a.spare) continue;
        for (const id of [a.spare.from, a.spare.reserve.id]) {
            if (!byId.get(id)?.train) throw new Error(`Activity ${a.id} spare names ${id}, which is not a train step`);
        }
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
}

/** Load and validate the solo Ironman activity table from JSON. */
export function loadIronmanActivities(path = IRONMAN_BOARDS_FILE): IronmanActivity[] {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { activities?: IronmanActivity[] };
    const list = raw.activities ?? [];
    validateIronmanActivities(list, path);
    return list;
}

export const IRONMAN_SEEDS_FILE = join(import.meta.dir, 'ironman-seeds.json');

/** The best order each mode's optimizer found (`ironman-cli.ts --write-seed`), as an extra seed for the next search.
 *  Empty when the file or the mode is missing. */
export function loadIronmanSeeds(mode: Mode, path = IRONMAN_SEEDS_FILE): string[][] {
    if (!existsSync(path)) return [];
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { orders?: Partial<Record<Mode, string[]>> };
    const order = raw.orders?.[mode];
    return order ? [order] : [];
}

/** Store `order` as the mode's seed in the seeds file; the other mode's seed stays. */
export function writeIronmanSeed(mode: Mode, order: readonly string[], path = IRONMAN_SEEDS_FILE): void {
    const raw = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as { orders?: Partial<Record<Mode, string[]>> } : {};
    const out = {
        about: 'The best order each mode of the Ironman optimizer found (bun packages/planner/src/ironman-cli.ts --write-seed). optimizeIronmanSchedule searches it as an extra seed, so a data change cannot leave the plan worse than this order. Unknown ids are dropped and new rows go last in guide order before the search.',
        orders: { ...raw.orders, [mode]: [...order] },
    };
    writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
}

/** A stored order fitted to the current rows: unknown ids dropped, missing rows added in guide order, then slid to
 *  feasible. Null when the slide stalls. */
export function fitIronmanSeed(order: readonly string[], activities: readonly IronmanActivity[], byId: ReadonlyMap<string, IronmanActivity>, mode: Mode): string[] | null {
    const known = order.filter(id => byId.has(id));
    const have = new Set(known);
    const missing = guideStaticOrder(activities).filter(id => !have.has(id));
    return slideToFeasible([...known, ...missing], byId, mode);
}

/** Parse all top-21 rows for every clocked hiscore board from a snapshot JSON file. */
export function loadFullHiscoreBoards(snapshotPath = defaultHiscoresPath()): FullHiscoreSnapshot {
    const raw = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
        takenAt?: string;
        boards?: { board: string; rows: HiscoreEntry[] }[];
    };
    if (!Array.isArray(raw.boards) || raw.boards.length === 0) {
        throw new Error(`Hiscore snapshot at ${snapshotPath} contains no boards`);
    }
    const boards = new Map<BoardId, HiscoreEntry[]>();
    for (const entry of raw.boards) {
        const id = SNAPSHOT_BOARD_MAP.get(entry.board);
        if (!id) continue;
        boards.set(id, entry.rows.map(r => ({ ...r })));
    }
    if (boards.size === 0) {
        throw new Error(`Hiscore snapshot at ${snapshotPath} matched zero clocked boards`);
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
        out.push(next.id);
    }
    return out;
}

/** Shop shelf sales and each train step's XP gained, for `coins.shelf` and `coins.back`. */
export interface CoinState {
    sold: Map<string, number>;
    trained: Map<string, number>;
}

export const newCoinState = (): CoinState => ({ sold: new Map(), trained: new Map() });

/** The k-th unit sold from a shelf at sell 1000, delta 10 (shop.rs2 calc_shop_value). */
export function shelfUnitPrice(cost: number, k: number): number {
    return Math.floor(((1000 + Math.min(10 * k, 5000)) * cost) / 1000);
}

/** Cost of buying `units` units from a shop shelf starting at `k0` previous sales, matching `shelfUnitPrice`. */
export function shelfCostSpan(unitCost: number, k0: number, units: number): number {
    if (units <= 0) return 0;
    const kEnd = k0 + units;
    let cost = 0;
    const preCapEnd = Math.min(kEnd, 500);
    for (let k = k0; k < preCapEnd; k++) cost += shelfUnitPrice(unitCost, k);
    if (kEnd > 500) {
        const tailStart = Math.max(k0, 500);
        cost += (kEnd - tailStart) * Math.floor((6000 * unitCost) / 1000);
    }
    return cost;
}

/** A step's coins at its place in the schedule: `cost` at the start (fixed plus shelf units for the train XP still to
 *  gain) and `gain` at the end (fixed plus `back`). */
export function stepCoins(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    st: CoinState,
): { cost: number; gain: number; units: number } {
    const c = a.coins;
    let cost = c?.cost ?? 0;
    let gain = c?.gain ?? 0;
    let units = 0;
    const need = a.train ? Math.max(0, XP_LEVELS[a.train.toLevel]! - xp[a.train.skill]) : 0;
    if (c?.shelf && need > 0) {
        units = Math.ceil(need / c.shelf.unitXp);
        const k0 = st.sold.get(c.shelf.id) ?? 0;
        cost += shelfCostSpan(c.shelf.cost, k0, units);
    }
    if (c?.back && need > 0) {
        const made = Math.floor((st.trained.get(c.back.from) ?? 0) / c.back.fromUnitXp);
        gain += Math.min(Math.ceil(need / c.back.unitXp), made) * c.back.each;
    }
    return { cost, gain, units };
}

/** Record a step's shelf sales and train XP once it runs. */
function recordCoins(a: IronmanActivity, xp: Readonly<Record<Skill, number>>, st: CoinState, units: number) {
    if (a.coins?.shelf && units > 0) st.sold.set(a.coins.shelf.id, (st.sold.get(a.coins.shelf.id) ?? 0) + units);
    if (a.train) st.trained.set(a.id, Math.max(0, XP_LEVELS[a.train.toLevel]! - xp[a.train.skill]));
}

function canExecuteStep(
    a: IronmanActivity,
    done: ReadonlySet<string>,
    xp: Readonly<Record<Skill, number>>,
    qp: number,
    coins: number,
    farmRate = 0,
    cost = a.coins?.cost ?? 0,
): { ok: true } | { ok: false; reason: string } {
    for (const req of a.requires ?? []) {
        if (!done.has(req)) return { ok: false, reason: `${a.id} requires ${req} first` };
    }
    if (cost > coins && farmRate <= 0) {
        return { ok: false, reason: `${a.id} requires ${cost} coins (have ${Math.floor(coins)})` };
    }
    if ((a.minQp ?? 0) > qp) {
        return { ok: false, reason: `${a.id} requires ${a.minQp} QP (have ${qp})` };
    }
    for (const [sk, needLvl] of skillEntries(a.minLevel)) {
        const haveLvl = fastLevelForXp(xp[sk]);
        if (haveLvl < needLvl) {
            return { ok: false, reason: `${a.id} requires ${sk} ${needLvl} (have ${haveLvl})` };
        }
    }
    return { ok: true };
}

function stepDemandAndGain(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    mode: Mode,
    spare?: SpareState,
): { rawWork: number; setup: number; gained: Partial<Record<Skill, number>>; spareOut: [string, number][] } {
    let rawWork = a.ticks?.[mode] ?? 0;
    let setup = 0;
    const gained: Partial<Record<Skill, number>> = {};
    const spareOut: [string, number][] = [];

    if (a.train) {
        const targetXp = XP_LEVELS[a.train.toLevel]!;
        const need = Math.max(0, targetXp - xp[a.train.skill]);
        rawWork = need > 0 ? Math.ceil(need / a.train.xpPerTick[mode]) : 0;
        if (need > 0) {
            setup = a.setupTicks?.[mode] ?? 0;
            gained[a.train.skill] = need;
            for (const [sideSkill, mult] of skillEntries(a.train.side)) {
                gained[sideSkill] = (gained[sideSkill] ?? 0) + Math.round(need * mult);
            }
            for (const u of spare?.users ?? []) {
                const sp = u.spare!;
                if (sp.from !== a.id || spare!.done.has(u.id)) continue;
                const r = spare!.byId.get(sp.reserve.id)?.train;
                const kept = !r || spare!.done.has(sp.reserve.id) ? 0 : Math.max(0, XP_LEVELS[r.toLevel]! - xp[r.skill]) / sp.reserve.unitXp;
                const made = need / sp.unitXp;
                const units = Math.max(0, Math.floor(made - kept));
                setup += Math.ceil((units + Math.min(made, kept)) * sp.keepTicks[mode]);
                spareOut.push([u.id, units]);
            }
        }
    }

    if (a.spare) {
        const units = spare?.units.get(a.id) ?? 0;
        rawWork = Math.ceil(units * a.spare.useTicks[mode]);
        for (const [sk, per] of skillEntries(a.spare.xp)) {
            if (units > 0) gained[sk] = (gained[sk] ?? 0) + units * per;
        }
    }

    if (a.xp && (a.train === undefined || rawWork > 0)) {
        for (const [sk, amt] of skillEntries(a.xp)) {
            gained[sk] = (gained[sk] ?? 0) + amt;
        }
    }

    return { rawWork, setup, gained, spareOut };
}

/** Ids of pending activities with a gate (requires edge, level or QP) that this step closes. */
function unlockedBy(
    a: IronmanActivity,
    pending: readonly IronmanActivity[],
    xpBefore: Readonly<Record<Skill, number>>,
    xpAfter: Readonly<Record<Skill, number>>,
    qpBefore: number,
    qpAfter: number,
): string[] {
    const out: string[] = [];
    for (const p of pending) {
        if (p.id === a.id) continue;
        const edge = p.requires?.includes(a.id) ?? false;
        const level = (Object.entries(p.minLevel ?? {}) as [Skill, number][])
            .some(([sk, lvl]) => fastLevelForXp(xpBefore[sk]) < lvl && fastLevelForXp(xpAfter[sk]) >= lvl);
        const quest = p.minQp !== undefined && qpBefore < p.minQp && qpAfter >= p.minQp;
        if (edge || level || quest) out.push(p.id);
    }
    return out;
}

function computeBoardMetrics(
    skillFinish: Readonly<Record<Skill, number | null>>,
    overallFinish: number | null,
    qpFinish: number | null,
    snapshot: FullHiscoreSnapshot,
) {
    const boards: IronmanBoardOutcome[] = [];
    let unfinishedBoards = 0;
    let skillTickSum = 0;
    let boardTickSum = 0;
    let top21Count = 0;
    let top10Count = 0;
    let top5Count = 0;
    let rank1Count = 0;
    let rankSum = 0;

    for (const id of CLOCKED_BOARDS) {
        const finish = id === 'overall' ? overallFinish : id === 'questpoints' ? qpFinish : skillFinish[id as Skill];
        const projection = projectedBoardRank(snapshot.boards.get(id), finish);
        boards.push({ id, label: BOARD_DISPLAY_MAP.get(id) ?? id, finish, projection });
        if (finish === null) {
            unfinishedBoards++;
        } else {
            boardTickSum += finish;
            if (id !== 'overall' && id !== 'questpoints') skillTickSum += finish;
        }
        if (projection.rank !== null) {
            top21Count++;
            if (projection.rank <= 10) top10Count++;
            if (projection.rank <= 5) top5Count++;
            if (projection.rank === 1) rank1Count++;
            rankSum += projection.rank;
        } else {
            rankSum += UNRANKED_PENALTY;
        }
    }

    return { boards, unfinishedBoards, skillTickSum, boardTickSum, top21Count, top10Count, top5Count, rank1Count, rankSum };
}

/** The simulator's state before one step of an order. Nothing changes a state once it is recorded. */
interface SimState {
    xp: Record<Skill, number>;
    skillFinish: Record<Skill, number | null>;
    spareUnits: Map<string, number>;
    sold: Map<string, number>;
    trained: Map<string, number>;
    qp: number;
    laws: number;
    coins: number;
    farmRate: number;
    farmPlace: string | undefined;
    qpFinish: number | null;
    t: number;
    currentPlace: string | undefined;
    totalTravel: number;
    totalAbsorbed: number;
    travelLegs: number;
    idleTicks: number;
    prevStep: Omit<PlacedIronmanStep, 'downstreamBoards'> | null;
    prevHostDead: number;
}

/**
 * The states of one feasible order before each of its steps, and after the last. The search makes each candidate from
 * the current order, so the two share their first steps; a candidate simulated `from` these states starts at the first
 * step where it differs. The result is the same as a run from the first step (the state holds everything the steps
 * change), and a candidate that breaks a gate stops at once instead of after the steps before the change.
 */
interface SimCheckpoints {
    order: readonly string[];
    states: readonly SimState[];
    /** Every tick count of every state is a whole number, so a run shifted by whole ticks gives the same sums. */
    whole: boolean;
}

// A candidate's steps after its last changed step are the checkpointed order's steps. When its state before one of them
// equals the checkpointed state there, apart from a shift of whole ticks, the rest runs as it ran there, shifted: the
// candidate takes the end of the checkpointed run and stops simulating. The step right after the last change still
// follows a different step, so the match is tried from the second step on, before each step. An XP gap from the change
// often closes later, when a train step for that skill brings both runs to the same target.
const wholeTicks = (s: SimState) => Number.isInteger(s.t) && Number.isInteger(s.totalTravel) && Number.isInteger(s.totalAbsorbed)
    && Number.isInteger(s.travelLegs) && Number.isInteger(s.idleTicks) && (s.prevStep === null || Number.isInteger(s.prevStep.start))
    && (s.qpFinish === null || Number.isInteger(s.qpFinish)) && SKILLS.every(sk => s.skillFinish[sk] === null || Number.isInteger(s.skillFinish[sk]));
const checkpointsOf = (order: readonly string[], states: readonly SimState[]): SimCheckpoints =>
    ({ order, states, whole: states.every(wholeTicks) });
function sameMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
}

function simCheckpoints(
    order: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): SimCheckpoints | undefined {
    const states: SimState[] = [];
    return trySimulate(order, byId, snapshot, mode, false, undefined, states).ok ? checkpointsOf(order, states) : undefined;
}

function trySimulate(
    orderedIds: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    annotate = false,
    from?: SimCheckpoints,
    record?: SimState[],
): { ok: true; result: IronmanScheduleResult } | { ok: false; reason: string } {
    const all = annotate ? [...byId.values()] : [];
    if (orderedIds.length !== byId.size) {
        return { ok: false, reason: `Expected ${byId.size} activities, got ${orderedIds.length}` };
    }
    // The first step that differs from the checkpointed order. An annotated run keeps every placed step, so it starts
    // at the first step.
    let k0 = 0;
    if (from && !annotate) {
        const n = Math.min(orderedIds.length, from.order.length, from.states.length - 1);
        while (k0 < n && orderedIds[k0] === from.order[k0]) k0++;
    }
    const s0 = k0 > 0 ? from!.states[k0]! : undefined;
    const done = new Set<string>(s0 ? orderedIds.slice(0, k0) : []);
    const spare = spareState(byId, done);
    let walkM = walkMatrix(done);
    const walk = (from: string, to: string) => (from === to ? { ticks: 0, laws: 0 } : travelIn(walkM, from, to, mode, false));
    if (s0) spare.units = new Map(s0.spareUnits);
    const xp = s0 ? { ...s0.xp } : createStartingXp();
    const skillFinish: Record<Skill, number | null> = { ...(s0 ? s0.skillFinish : NO_SKILL_FINISH) };

    let qp = s0 ? s0.qp : 0;
    let laws = s0 ? s0.laws : 0;
    let coins = s0 ? s0.coins : 0;
    const coinState = s0 ? { sold: new Map(s0.sold), trained: new Map(s0.trained) } : newCoinState();
    const farm: { rate: number; place?: string } = s0 ? { rate: s0.farmRate, place: s0.farmPlace } : { rate: 0 };
    let qpFinish: number | null = s0 ? s0.qpFinish : null;
    let t = s0 ? s0.t : 0;
    let currentPlace: string | undefined = s0?.currentPlace;
    let totalTravel = s0 ? s0.totalTravel : 0;
    let totalAbsorbed = s0 ? s0.totalAbsorbed : 0;
    let travelLegs = s0 ? s0.travelLegs : 0;
    let idleTicks = s0 ? s0.idleTicks : 0;
    let prevStep: Omit<PlacedIronmanStep, 'downstreamBoards'> | null = s0 ? s0.prevStep : null;
    let prevHostDead = s0 ? s0.prevHostDead : 0;
    const rawOrder: Omit<PlacedIronmanStep, 'downstreamBoards'>[] = [];
    if (record && k0 > 0) record.push(...from!.states.slice(0, k0));
    const save = (): SimState => ({
        xp: { ...xp }, skillFinish: { ...skillFinish }, spareUnits: new Map(spare.units),
        sold: new Map(coinState.sold), trained: new Map(coinState.trained),
        qp, laws, coins, farmRate: farm.rate, farmPlace: farm.place, qpFinish, t, currentPlace,
        totalTravel, totalAbsorbed, travelLegs, idleTicks, prevStep, prevHostDead,
    });
    // The join: after the last step that differs from the checkpointed order, the state before step k
    // matches the checkpointed one apart from a whole-tick shift.
    const n = orderedIds.length;
    const tail = from && !annotate && !record && from.whole && from.states.length === n + 1 ? from : undefined;
    let kEnd = n;
    if (tail) while (kEnd > k0 && orderedIds[kEnd - 1] === tail.order[kEnd - 1]) kEnd--;
    const joins = (b: SimState): boolean => {
        const shift = t - b.t;
        if (!Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed) || !Number.isInteger(idleTicks)) return false;
        if (qp !== b.qp || laws !== b.laws || coins !== b.coins || prevHostDead !== b.prevHostDead || currentPlace !== b.currentPlace) return false;
        if (farm.rate !== b.farmRate || farm.place !== b.farmPlace || (qpFinish === null) !== (b.qpFinish === null)) return false;
        if ((prevStep === null) !== (b.prevStep === null)) return false;
        if (prevStep && (prevStep.id !== b.prevStep!.id || prevStep.workTicks !== b.prevStep!.workTicks || prevStep.start - b.prevStep!.start !== shift)) return false;
        for (const sk of SKILLS) if (xp[sk] !== b.xp[sk] || (skillFinish[sk] === null) !== (b.skillFinish[sk] === null)) return false;
        return sameMap(spare.units, b.spareUnits) && sameMap(coinState.sold, b.sold) && sameMap(coinState.trained, b.trained);
    };
    let joined: SimState | undefined;

    for (let k = k0; k < n; k++) {
        if (tail && k > kEnd && joins(tail.states[k]!)) { joined = tail.states[k]!; break; }
        if (record) record.push(save());
        const id = orderedIds[k]!;
        const a = byId.get(id);
        if (!a) return { ok: false, reason: `Unknown activity id ${id}` };
        if (done.has(id)) return { ok: false, reason: `Duplicate activity id ${id}` };

        const stepCoin = stepCoins(a, xp, coinState);
        const gate = canExecuteStep(a, done, xp, qp, coins, farm.rate, stepCoin.cost);
        if (!gate.ok) return gate;
        recordCoins(a, xp, coinState, stepCoin.units);
        let coinFarmTicks = 0;
        const shortfall = stepCoin.cost - coins;
        if (shortfall > 0) {
            const farmed = Math.ceil(shortfall / farm.rate);
            // The walk to the farm counts in the farm ticks, so the travel legs stay the steps' own moves.
            coinFarmTicks = farmed + (farm.place && currentPlace && currentPlace !== farm.place ? walk(currentPlace, farm.place).ticks : 0);
            if (farm.place) currentPlace = farm.place;
            t += coinFarmTicks;
            coins += farmed * farm.rate;
        }
        coins -= stepCoin.cost;

        const { rawWork, setup, gained, spareOut } = stepDemandAndGain(a, xp, mode, spare);
        for (const [uid, units] of spareOut) spare.units.set(uid, units);

        // Concurrent `inside` dead-tick absorption applies only while adjacent to its host window, and only when the
        // guest has no supply trip: setup runs after the host, so its supplies do not exist inside the host window.
        let absorbed = 0;
        let workTicks = rawWork;
        let hostStartForAbsorbed = t;
        let hostSpanForAbsorbed = 0;
        if (a.inside && setup === 0 && workTicks > 0 && prevStep?.id === a.inside && prevHostDead > 0) {
            absorbed = Math.min(workTicks, prevHostDead);
            workTicks -= absorbed;
            hostStartForAbsorbed = prevStep.start;
            hostSpanForAbsorbed = prevStep.workTicks;
        }
        idleTicks += prevHostDead - absorbed;
        workTicks += setup;

        const hasForeground = workTicks > 0 || (a.qp ?? 0) > 0;
        const needsMove = a.place && currentPlace && a.place !== currentPlace && hasForeground;
        let travelTicks = 0;
        if (needsMove) {
            const walked = walk(currentPlace!, a.place!);
            const canCast = laws > 0 && qp >= MAX_QP && levelForXp(xp.magic) >= TELEPORT_MAGIC_LEVEL;
            const tele = canCast ? regionTravel(currentPlace!, a.place!, mode, true) : walked;
            const teleCoins = tele.laws * TELEPORT_SHOP_COINS_PER_LAW;
            if (tele.ticks < walked.ticks && tele.laws <= laws && coins >= teleCoins) {
                travelTicks = tele.ticks;
                coins -= teleCoins;
                laws -= tele.laws;
            } else {
                travelTicks = walked.ticks;
            }
        }
        if (travelTicks > 0) {
            t += travelTicks;
            totalTravel += travelTicks;
            travelLegs++;
        }
        if (a.place && hasForeground) currentPlace = a.place;

        const start = t;
        const end = start + workTicks;
        t = end;
        totalAbsorbed += absorbed;

        const xpBefore = annotate ? { ...xp } : xp;
        const feeds: BoardId[] = [];
        const completedHere: Skill[] = [];
        for (const key in gained) {
            const sk = key as Skill;
            const delta = gained[sk]!;
            if (delta <= 0) continue;
            const before = xp[sk];
            if (before < XP99) feeds.push(sk);
            const after = before + delta;
            xp[sk] = after;
            if (before < XP99 && after >= XP99 && skillFinish[sk] === null) {
                const needed = XP99 - before;
                let doneAt: number;
                if (absorbed > 0 && needed <= (absorbed / Math.max(1, rawWork)) * delta) {
                    const absorbedShare = absorbed / Math.max(1, rawWork);
                    const fracInHost = (needed / delta) / absorbedShare;
                    doneAt = hostStartForAbsorbed + Math.min(hostSpanForAbsorbed, Math.ceil(fracInHost * hostSpanForAbsorbed));
                } else if (a.lump || workTicks === 0) {
                    doneAt = end;
                } else {
                    doneAt = start + Math.min(workTicks, Math.ceil((needed / delta) * workTicks));
                }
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
        if (qpDelta > 0 && qpBefore < MAX_QP) feeds.push('questpoints');
        const unlocks = annotate
            ? unlockedBy(a, all.filter(p => !done.has(p.id)), xpBefore, xp, qpBefore, qp)
            : [];

        coins += stepCoin.gain + (a.coins?.perTick ?? 0) * workTicks;
        if (a.coins?.farm && (a.coins.perTick ?? 0) > 0) { farm.rate = a.coins.perTick!; farm.place = a.place; }
        laws += a.lawRunes?.count ?? 0;
        done.add(id);
        if (levelQuestIds().has(id)) walkM = walkMatrix(done);
        const placed: Omit<PlacedIronmanStep, 'downstreamBoards'> = {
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
            feeds,
            unlocks,
            // The search compares only the board outcome; the annotated run fills the per-step detail.
            evidence: annotate ? stepEvidence(a) : 'MEASURED',
            strict: a.strict !== undefined,
            coinsAfter: Math.floor(coins),
            coinFarmTicks,
        };
        // Only an annotated run reads the placed steps (the search compares the board outcome alone).
        if (annotate) rawOrder.push(placed);
        prevStep = placed;
        prevHostDead = a.deadTicks && workTicks > 0
            ? (a.train ? Math.min(a.deadTicks[mode], Math.floor(workTicks * STUN_HOST_MAX_DEAD_SHARE)) : a.deadTicks[mode])
            : 0;
    }
    if (record) record.push(save());
    if (joined) {
        // The rest of the checkpointed run, shifted: its finishes after the join move by the shift, its sums add on.
        const end = tail!.states[n]!, shift = t - joined.t;
        for (const sk of SKILLS) {
            const f = end.skillFinish[sk];
            if (skillFinish[sk] === null && f !== null) skillFinish[sk] = f + shift;
            xp[sk] = end.xp[sk];
        }
        if (qpFinish === null && end.qpFinish !== null) qpFinish = end.qpFinish + shift;
        qp = end.qp;
        t = end.t + shift;
        totalTravel += end.totalTravel - joined.totalTravel;
        totalAbsorbed += end.totalAbsorbed - joined.totalAbsorbed;
        travelLegs += end.travelLegs - joined.travelLegs;
        idleTicks += end.idleTicks - joined.idleTicks;
        prevHostDead = end.prevHostDead;
    }
    idleTicks += prevHostDead;

    const overallFinish = SKILLS.every(sk => skillFinish[sk] !== null)
        ? Math.max(...SKILLS.map(sk => skillFinish[sk]!))
        : null;

    if (overallFinish !== null) {
        for (let i = rawOrder.length - 1; i >= 0; i--) {
            const step = rawOrder[i]!;
            if (step.skillsCompletedHere.length > 0 && step.start <= overallFinish && overallFinish <= step.end) {
                step.completedOverallHere = true;
                break;
            }
        }
    }

    const metrics = computeBoardMetrics(skillFinish, overallFinish, qpFinish, snapshot);
    const finiteFinishes = metrics.boards.map(b => b.finish).filter((f): f is number => f !== null);
    const order: PlacedIronmanStep[] = !annotate ? [] : rawOrder.map(step => ({
        ...step,
        downstreamBoards: finiteFinishes.filter(f => f > step.start).length,
    }));

    return {
        ok: true,
        result: {
            mode,
            order,
            ...metrics,
            skillsXp: xp,
            qp,
            endTick: t,
            overallFinish,
            qpFinish,
            travelTicks: totalTravel,
            travelLegs,
            absorbedTicks: totalAbsorbed,
            idleTicks,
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
    validateIronmanActivities(activities);
    const byId = new Map(activities.map(a => [a.id, a]));
    const sim = trySimulate(orderedIds, byId, snapshot, mode, true);
    if (!sim.ok) throw new Error(sim.reason);
    return sim.result;
}

/**
 * The search's run of `orderedIds`: resumed from the states of the feasible order `base` (SimCheckpoints) and ended by
 * the join, without the placed steps. Its result must equal a run from the first step in every field but `order`
 * (packages/planner/test/ironman-resume.test.ts).
 */
export function simulateResumed(
    orderedIds: readonly string[],
    base: readonly string[],
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): { ok: true; result: IronmanScheduleResult } | { ok: false; reason: string } {
    const byId = new Map(activities.map(a => [a.id, a]));
    const ck = simCheckpoints(base, byId, snapshot, mode);
    if (!ck) throw new Error('simulateResumed: the base order is not feasible');
    return trySimulate(orderedIds, byId, snapshot, mode, false, ck);
}

function compareSchedule(a: IronmanScheduleResult, b: IronmanScheduleResult): number {
    if (a.unfinishedBoards !== b.unfinishedBoards) return a.unfinishedBoards - b.unfinishedBoards;
    // The goal is the best rank on every one of the 21 boards at once (owner decision). The hiscores show 21 rows a
    // board, so the rank sum adds each board's rank, and UNRANKED_PENALTY for a board the account is not on. Board ticks
    // break ties: among schedules with the same ranks, the earliest finishes are closest to the next rank up.
    if (a.rankSum !== b.rankSum) return a.rankSum - b.rankSum;
    if (a.boardTickSum !== b.boardTickSum) return a.boardTickSum - b.boardTickSum;
    const sumA = (a.overallFinish ?? Number.POSITIVE_INFINITY) + (a.qpFinish ?? Number.POSITIVE_INFINITY);
    const sumB = (b.overallFinish ?? Number.POSITIVE_INFINITY) + (b.qpFinish ?? Number.POSITIVE_INFINITY);
    if (sumA !== sumB) return sumA - sumB;
    return a.endTick - b.endTick;
}

function smithScore(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    qp: number,
    prevId: string | undefined,
    dependents: ReadonlyMap<string, number>,
    mode: Mode,
    spare: SpareState,
): number {
    const { rawWork, setup, gained } = stepDemandAndGain(a, xp, mode, spare);
    let effectiveTicks = rawWork + setup;
    if (a.inside && setup === 0 && prevId === a.inside) effectiveTicks = 0;

    let boardsCompleted = 0;
    for (const [sk, amt] of Object.entries(gained) as [Skill, number][]) {
        if (xp[sk] < XP99 && xp[sk] + amt >= XP99) boardsCompleted++;
    }
    if (qp < MAX_QP && qp + (a.qp ?? 0) >= MAX_QP) boardsCompleted++;

    const unlockWeight = UNLOCK_WEIGHT_PER_DEP * (dependents.get(a.id) ?? 0) + (a.qp ?? 0) * UNLOCK_WEIGHT_PER_QP;
    return effectiveTicks / Math.max(MIN_ACTIVITY_VALUE, boardsCompleted + unlockWeight);
}

function buildGreedySmithOrder(activities: readonly IronmanActivity[], mode: Mode): string[] {
    const dependents = new Map<string, number>();
    for (const a of activities) {
        for (const r of a.requires ?? []) dependents.set(r, (dependents.get(r) ?? 0) + 1);
    }

    const done = new Set<string>();
    const spare = spareState(new Map(activities.map(a => [a.id, a])), done);
    const xp = createStartingXp();
    let qp = 0;
    let coins = 0;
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

        const scored = eligible.map(a => ({ a, score: smithScore(a, xp, qp, prevId, dependents, mode, spare) }));
        scored.sort((x, y) => x.score - y.score || x.a.guideOrder - y.a.guideOrder);

        const chosen = scored[0]!.a;
        const chosenCoin = stepCoins(chosen, xp, coinState);
        recordCoins(chosen, xp, coinState, chosenCoin.units);
        const { gained, rawWork, setup, spareOut } = stepDemandAndGain(chosen, xp, mode, spare);
        for (const [uid, units] of spareOut) spare.units.set(uid, units);
        done.add(chosen.id);
        out.push(chosen.id);
        prevId = chosen.id;
        qp += chosen.qp ?? 0;
        coins = Math.max(coins, chosenCoin.cost) - chosenCoin.cost + chosenCoin.gain + (chosen.coins?.perTick ?? 0) * (rawWork + setup);
        if (chosen.coins?.farm) farmRate = chosen.coins.perTick ?? 0;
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
    let qp = 0, coins = 0, farmRate = 0;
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
        const { gained, rawWork, setup, spareOut } = stepDemandAndGain(chosen, xp, mode, spare);
        for (const [uid, units] of spareOut) spare.units.set(uid, units);
        done.add(chosen.id);
        out.push(chosen.id);
        qp += chosen.qp ?? 0;
        coins = Math.max(coins, chosenCoin.cost) - chosenCoin.cost + chosenCoin.gain + (chosen.coins?.perTick ?? 0) * (rawWork + setup);
        if (chosen.coins?.farm) farmRate = chosen.coins.perTick ?? 0;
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
) {
    const N = activities.length;
    const S = SKILLS.length;
    const idToIdx = new Map<string, number>();
    for (let i = 0; i < N; i++) idToIdx.set(activities[i]!.id, i);

    const skillToIdx = new Map<Skill, number>();
    for (let s = 0; s < S; s++) skillToIdx.set(SKILLS[s]!, s);
    const MAGIC_IDX = skillToIdx.get('magic')!;
    const MAGIC_TELE_XP = XP_LEVELS[TELEPORT_MAGIC_LEVEL]!;

    // Board thresholds
    const boardCount = CLOCKED_BOARDS.length;
    const boardKind = new Int32Array(boardCount);
    const boardThresh: Float64Array[] = new Array(boardCount);
    for (let b = 0; b < boardCount; b++) {
        const id = CLOCKED_BOARDS[b]!;
        boardKind[b] = id === 'overall' ? -1 : id === 'questpoints' ? -2 : skillToIdx.get(id as Skill)!;
        const rows = snapshot.boards.get(id);
        if (!rows || rows.length === 0) {
            boardThresh[b] = new Float64Array(0);
        } else {
            let maxScore = 0;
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
        if (a.place && !placeToIdx.has(a.place)) {
            placeToIdx.set(a.place, places.length);
            places.push(a.place);
        }
    }
    const P = places.length;
    const travel = loadTravel();
    const rawLevels: TravelMatrix[] = travel.levels?.length ? travel.levels : [travel];
    const L = rawLevels.length;
    const walkTable = new Float64Array(L * P * P);
    const teleTicksTable = new Float64Array(P * P);
    const teleLawsTable = new Float64Array(P * P);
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
    const qpGain = new Float64Array(N);
    const minQp = new Float64Array(N);
    const minLvlSkills: Int32Array[] = new Array(N);
    const minLvlXp: Float64Array[] = new Array(N);
    const fixedRawWork = new Float64Array(N);
    const hasTrain = new Uint8Array(N);
    const trainSkill = new Int32Array(N);
    const trainTargetXp = new Float64Array(N);
    const trainXpPerTick = new Float64Array(N);
    const setupTicks = new Float64Array(N);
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
    insideHostIdx.fill(-1);
    const deadTicksRaw = new Float64Array(N);
    const deadMaxShare = new Uint8Array(N);
    const isLump = new Uint8Array(N);
    const lawGain = new Float64Array(N);

    const coinCostFixed = new Float64Array(N);
    const coinGainFixed = new Float64Array(N);
    const coinPerTick = new Float64Array(N);
    const coinFarm = new Uint8Array(N);
    const shelfIdx = new Int32Array(N);
    shelfIdx.fill(-1);
    const shelfUnitCost = new Float64Array(N);
    const shelfUnitXp = new Float64Array(N);
    const shelfMap = new Map<string, number>();
    const shelfPrefixes: Float64Array[] = new Array(N);
    const shelfPreCache = new Map<number, Float64Array>();

    const backTrainSlot = new Int32Array(N);
    backTrainSlot.fill(-1);
    const backUnitXp = new Float64Array(N);
    const backEach = new Float64Array(N);
    const backFromUnitXp = new Float64Array(N);

    for (let i = 0; i < N; i++) {
        const a = activities[i]!;
        placeIdx[i] = a.place ? placeToIdx.get(a.place)! : -1;
        qpGain[i] = a.qp ?? 0;
        minQp[i] = a.minQp ?? 0;
        const mls = skillEntries(a.minLevel);
        minLvlSkills[i] = Int32Array.from(mls.map(([sk]) => skillToIdx.get(sk)!));
        minLvlXp[i] = Float64Array.from(mls.map(([, lvl]) => (lvl > 99 ? Number.POSITIVE_INFINITY : lvl <= 1 ? Number.NEGATIVE_INFINITY : XP_LEVELS[lvl]!)));
        fixedRawWork[i] = a.ticks?.[mode] ?? 0;
        isLump[i] = a.lump ? 1 : 0;
        lawGain[i] = a.lawRunes?.count ?? 0;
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
            if (a.coins.farm && coinPerTick[i]! > 0) coinFarm[i] = 1;
            if (a.coins.shelf) {
                let sId = shelfMap.get(a.coins.shelf.id);
                if (sId === undefined) { sId = shelfMap.size; shelfMap.set(a.coins.shelf.id, sId); }
                shelfIdx[i] = sId;
                const unitCost = a.coins.shelf.cost;
                shelfUnitCost[i] = unitCost;
                shelfUnitXp[i] = a.coins.shelf.unitXp;
                let pre = shelfPreCache.get(unitCost);
                if (!pre) {
                    pre = new Float64Array(501);
                    for (let k = 0; k < 500; k++) pre[k + 1] = pre[k]! + shelfUnitPrice(unitCost, k);
                    shelfPreCache.set(unitCost, pre);
                }
                shelfPrefixes[i] = pre;
            }
        }
    }
    const shelfCount = shelfMap.size;
    for (let i = 0; i < N; i++) {
        const b = activities[i]!.coins?.back;
        if (b) {
            const fromIdx = idToIdx.get(b.from);
            backTrainSlot[i] = fromIdx !== undefined ? trainSlot[fromIdx]! : -1;
            backUnitXp[i] = b.unitXp;
            backEach[i] = b.each;
            backFromUnitXp[i] = b.fromUnitXp;
        }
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
    for (let s = 0; s < S; s++) startXp[s] = STARTING_XP[SKILLS[s]!]!;

    // Preallocated checkpoint structure + simulation scratch workspace
    type FastCheckpoints = {
        order: Int32Array;
        whole: boolean;
        valid: boolean;
        xp: Float64Array;
        skillFinish: Float64Array;
        spare: Float64Array;
        sold: Float64Array;
        trained: Float64Array;
        qp: Float64Array;
        laws: Float64Array;
        coins: Float64Array;
        farmRate: Float64Array;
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
        trained: new Float64Array((N + 1) * trainCount),
        qp: new Float64Array(N + 1),
        laws: new Float64Array(N + 1),
        coins: new Float64Array(N + 1),
        farmRate: new Float64Array(N + 1),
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
    const workTrained = new Float64Array(trainCount);
    const gainedAmt = new Float64Array(S);
    const gainedList = new Int32Array(S);

    let resUnfin = 0;
    let resRank = 0;
    let resBoard = 0;
    let resOverall = -1;
    let resQp = -1;
    let resEnd = 0;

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

    const runSim = (orderIdx: Int32Array, fromCk: FastCheckpoints | null, recordCk: FastCheckpoints | null): boolean => {
        if (orderIdx.length !== N) return false;
        let k0 = 0;
        if (fromCk && fromCk.valid && !recordCk) {
            const fOrd = fromCk.order;
            while (k0 < N && orderIdx[k0] === fOrd[k0]) k0++;
        }

        workDone.fill(0);
        let qp: number, laws: number, coins: number, farmRate: number, farmPlace: number;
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
            const trBase = k0 * trainCount;
            for (let j = 0; j < trainCount; j++) workTrained[j] = fromCk.trained[trBase + j]!;
            qp = fromCk.qp[k0]!;
            laws = fromCk.laws[k0]!;
            coins = fromCk.coins[k0]!;
            farmRate = fromCk.farmRate[k0]!;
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
            workTrained.fill(-1);
            qp = 0; laws = 0; coins = 0; farmRate = 0; farmPlace = -1;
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

        const saveState = (ck: FastCheckpoints, k: number) => {
            const sBase = k * S;
            for (let s = 0; s < S; s++) {
                ck.xp[sBase + s] = workXp[s]!;
                ck.skillFinish[sBase + s] = workSkillFinish[s]!;
            }
            const spBase = k * spareCount;
            for (let j = 0; j < spareCount; j++) ck.spare[spBase + j] = workSpare[j]!;
            const shBase = k * shelfCount;
            for (let j = 0; j < shelfCount; j++) ck.sold[shBase + j] = workSold[j]!;
            const trBase = k * trainCount;
            for (let j = 0; j < trainCount; j++) ck.trained[trBase + j] = workTrained[j]!;
            ck.qp[k] = qp; ck.laws[k] = laws; ck.coins[k] = coins;
            ck.farmRate[k] = farmRate; ck.farmPlace[k] = farmPlace; ck.qpFinish[k] = qpFinish;
            ck.t[k] = t; ck.currentPlace[k] = currentPlace; ck.walkLevel[k] = walkLevel;
            ck.totalTravel[k] = totalTravel; ck.totalAbsorbed[k] = totalAbsorbed;
            ck.travelLegs[k] = travelLegs; ck.idleTicks[k] = idleTicks;
            ck.prevIdIdx[k] = prevIdIdx; ck.prevWorkTicks[k] = prevWorkTicks;
            ck.prevStart[k] = prevStart; ck.prevHostDead[k] = prevHostDead;
        };

        let wholeAll = true;
        const checkWhole = () => {
            if (!Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed)
                || !Number.isInteger(travelLegs) || !Number.isInteger(idleTicks)
                || (prevIdIdx >= 0 && !Number.isInteger(prevStart))
                || (qpFinish >= 0 && !Number.isInteger(qpFinish))) return false;
            for (let s = 0; s < S; s++) if (workSkillFinish[s]! >= 0 && !Number.isInteger(workSkillFinish[s]!)) return false;
            return true;
        };

        const joinsAt = (ck: FastCheckpoints, k: number): boolean => {
            if (!Number.isInteger(t) || !Number.isInteger(totalTravel) || !Number.isInteger(totalAbsorbed) || !Number.isInteger(idleTicks)) return false;
            if (qp !== ck.qp[k]! || laws !== ck.laws[k]! || coins !== ck.coins[k]! || prevHostDead !== ck.prevHostDead[k]! || currentPlace !== ck.currentPlace[k]!) return false;
            if (farmRate !== ck.farmRate[k]! || farmPlace !== ck.farmPlace[k]! || (qpFinish < 0) !== (ck.qpFinish[k]! < 0)) return false;
            const cPrevId = ck.prevIdIdx[k]!;
            if ((prevIdIdx < 0) !== (cPrevId < 0)) return false;
            const shift = t - ck.t[k]!;
            if (prevIdIdx >= 0 && (prevIdIdx !== cPrevId || prevWorkTicks !== ck.prevWorkTicks[k]! || prevStart - ck.prevStart[k]! !== shift)) return false;
            const sBase = k * S;
            for (let s = 0; s < S; s++) {
                if (workXp[s]! !== ck.xp[sBase + s]! || (workSkillFinish[s]! < 0) !== (ck.skillFinish[sBase + s]! < 0)) return false;
            }
            const spBase = k * spareCount;
            for (let j = 0; j < spareCount; j++) if (workSpare[j]! !== ck.spare[spBase + j]!) return false;
            const shBase = k * shelfCount;
            for (let j = 0; j < shelfCount; j++) if (workSold[j]! !== ck.sold[shBase + j]!) return false;
            const trBase = k * trainCount;
            for (let j = 0; j < trainCount; j++) if (workTrained[j]! !== ck.trained[trBase + j]!) return false;
            return true;
        };

        let joinedK = -1;
        for (let k = k0; k < N; k++) {
            if (tail && k > kEnd && joinsAt(tail, k)) { joinedK = k; break; }
            if (recordCk) {
                saveState(recordCk, k);
                if (wholeAll && !checkWhole()) wholeAll = false;
            }
            const u = orderIdx[k]!;
            if (u < 0 || u >= N || workDone[u]!) return false;

            // Prerequisite check
            const reqs = reqIds[u]!;
            for (let r = 0; r < reqs.length; r++) if (!workDone[reqs[r]!]!) return false;

            // stepCoins
            let cost = coinCostFixed[u]!;
            let coinGain = coinGainFixed[u]!;
            let shelfUnits = 0;
            const trSk = trainSkill[u]!;
            const hasTr = hasTrain[u]!;
            const need = hasTr ? Math.max(0, trainTargetXp[u]! - workXp[trSk]!) : 0;
            const sIdx = shelfIdx[u]!;
            if (sIdx >= 0 && need > 0) {
                shelfUnits = Math.ceil(need / shelfUnitXp[u]!);
                const kSold0 = workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0;
                const kEndSold = kSold0 + shelfUnits;
                if (kEndSold <= 500) {
                    const pre = shelfPrefixes[u]!;
                    cost += pre[kEndSold]! - pre[kSold0]!;
                } else {
                    const pre = shelfPrefixes[u]!;
                    if (kSold0 < 500) cost += pre[500]! - pre[kSold0]!;
                    const tailStart = kSold0 > 500 ? kSold0 : 500;
                    cost += (kEndSold - tailStart) * Math.floor((6000 * shelfUnitCost[u]!) / 1000);
                }
            }
            const bTrSlot = backTrainSlot[u]!;
            if (bTrSlot >= 0 && need > 0) {
                const trVal = workTrained[bTrSlot]! >= 0 ? workTrained[bTrSlot]! : 0;
                const made = Math.floor(trVal / backFromUnitXp[u]!);
                coinGain += Math.min(Math.ceil(need / backUnitXp[u]!), made) * backEach[u]!;
            }

            if (cost > coins && farmRate <= 0) return false;
            if (minQp[u]! > qp) return false;
            const mlSkills = minLvlSkills[u]!;
            const mlXp = minLvlXp[u]!;
            for (let m = 0; m < mlSkills.length; m++) {
                if (workXp[mlSkills[m]!]! < mlXp[m]!) return false;
            }

            // recordCoins
            if (sIdx >= 0 && shelfUnits > 0) workSold[sIdx] = (workSold[sIdx]! >= 0 ? workSold[sIdx]! : 0) + shelfUnits;
            if (hasTr) workTrained[trainSlot[u]!] = need;

            const shortfall = cost - coins;
            if (shortfall > 0) {
                const farmed = Math.ceil(shortfall / farmRate);
                const farmWalk = farmPlace >= 0 && currentPlace >= 0 && currentPlace !== farmPlace
                    ? walkTable[(walkLevel * P + currentPlace) * P + farmPlace]!
                    : 0;
                if (farmPlace >= 0) currentPlace = farmPlace;
                t += farmed + farmWalk;
                coins += farmed * farmRate;
            }
            coins -= cost;

            // stepDemandAndGain
            let rawWork = fixedRawWork[u]!;
            let setup = 0;
            let gainedLen = 0;
            const addGain = (sk: number, amt: number) => {
                if (gainedAmt[sk]! === 0) gainedList[gainedLen++] = sk;
                gainedAmt[sk]! += amt;
            };
            if (hasTr) {
                rawWork = need > 0 ? Math.ceil(need / trainXpPerTick[u]!) : 0;
                if (need > 0) {
                    setup = setupTicks[u]!;
                    addGain(trSk, need);
                    const sSkills = trainSideSkills[u]!;
                    const sMults = trainSideMults[u]!;
                    for (let j = 0; j < sSkills.length; j++) addGain(sSkills[j]!, Math.round(need * sMults[j]!));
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
                    for (let j = 0; j < spSk.length; j++) addGain(spSk[j]!, units * spAmt[j]!);
                }
            }
            const fSk = fixedXpSkills[u]!;
            if (fSk.length > 0 && (!hasTr || rawWork > 0)) {
                const fAmt = fixedXpAmts[u]!;
                for (let j = 0; j < fSk.length; j++) addGain(fSk[j]!, fAmt[j]!);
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

            const qpDelta = qpGain[u]!;
            const hasForeground = workTicks > 0 || qpDelta > 0;
            const actPlace = placeIdx[u]!;
            if (actPlace >= 0 && currentPlace >= 0 && actPlace !== currentPlace && hasForeground) {
                const baseOff = currentPlace * P + actPlace;
                const walkedTicks = walkTable[walkLevel * P * P + baseOff]!;
                let travelTicks = walkedTicks;
                if (laws > 0 && qp >= MAX_QP && workXp[MAGIC_IDX]! >= MAGIC_TELE_XP) {
                    const tTicks = teleTicksTable[baseOff]!;
                    const tLaws = teleLawsTable[baseOff]!;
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
            if (actPlace >= 0 && hasForeground) currentPlace = actPlace;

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
            if (qpBefore < MAX_QP && qp >= MAX_QP && qpFinish < 0) qpFinish = end;

            coins += coinGain + coinPerTick[u]! * workTicks;
            if (coinFarm[u]!) { farmRate = coinPerTick[u]!; farmPlace = actPlace; }
            laws += lawGain[u]!;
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
            saveState(recordCk, N);
            if (wholeAll && !checkWhole()) wholeAll = false;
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
        let rankSum = 0;
        for (let b = 0; b < boardCount; b++) {
            const kind = boardKind[b]!;
            const finish = kind === -1 ? overallFinish : kind === -2 ? qpFinish : workSkillFinish[kind]!;
            if (finish < 0) {
                unfinishedBoards++;
                rankSum += UNRANKED_PENALTY;
            } else {
                boardTickSum += finish;
                const th = boardThresh[b]!;
                let r = UNRANKED_PENALTY;
                for (let i = 0; i < th.length; i++) {
                    if (finish < th[i]!) { r = i + 1; break; }
                }
                rankSum += r;
            }
        }
        resUnfin = unfinishedBoards;
        resRank = rankSum;
        resBoard = boardTickSum;
        resOverall = overallFinish;
        resQp = qpFinish;
        resEnd = t;
        return true;
    };

    const isBetter = (
        uA: number, rA: number, bA: number, oA: number, qA: number, eA: number,
        uB: number, rB: number, bB: number, oB: number, qB: number, eB: number,
    ): boolean => {
        if (uA !== uB) return uA < uB;
        if (rA !== rB) return rA < rB;
        if (bA !== bB) return bA < bB;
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
        let bUnfin = resUnfin, bRank = resRank, bBoard = resBoard, bOverall = resOverall, bQp = resQp, bEnd = resEnd;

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
                        for (let j = minJ; j <= maxJ; j++) {
                            if (j === i) continue;
                            if (j > 0) candBuf.set(restBuf.subarray(0, j), 0);
                            candBuf.set(order.subarray(i, i + len), j);
                            if (j < restLen) candBuf.set(restBuf.subarray(j, restLen), j + len);
                            if (runSim(candBuf, ckA, null) && isBetter(resUnfin, resRank, resBoard, resOverall, resQp, resEnd, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                                bUnfin = resUnfin; bRank = resRank; bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    if (bestPos !== -1) {
                        for (let k = 0; k < len; k++) candBuf[k] = order[i + k]!;
                        if (bestPos > 0) order.set(restBuf.subarray(0, bestPos), 0);
                        for (let k = 0; k < len; k++) order[bestPos + k] = candBuf[k]!;
                        if (bestPos < restLen) order.set(restBuf.subarray(bestPos, restLen), bestPos + len);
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
                    if (j > 0) candBuf.set(order.subarray(0, j), 0);
                    candBuf.set(pulledBuf.subarray(0, pLen), j);
                    candBuf[j + pLen] = id;
                    if (nmLen > 0) candBuf.set(nonMarkedBuf.subarray(0, nmLen), j + pLen + 1);
                    if (i + 1 < N) candBuf.set(order.subarray(i + 1, N), i + 1);
                    if (runSim(candBuf, ckA, null) && isBetter(resUnfin, resRank, resBoard, resOverall, resQp, resEnd, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                        bUnfin = resUnfin; bRank = resRank; bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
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
                    if (i > 0) candBuf.set(order.subarray(0, i), 0);
                    if (nmLen > 0) candBuf.set(nonMarkedBuf.subarray(0, nmLen), i);
                    candBuf[i + nmLen] = id;
                    candBuf.set(pulledBuf.subarray(0, psLen), i + nmLen + 1);
                    if (j + 1 < N) candBuf.set(order.subarray(j + 1, N), j + 1);
                    if (runSim(candBuf, ckA, null) && isBetter(resUnfin, resRank, resBoard, resOverall, resQp, resEnd, bUnfin, bRank, bBoard, bOverall, bQp, bEnd)) {
                        bUnfin = resUnfin; bRank = resRank; bBoard = resBoard; bOverall = resOverall; bQp = resQp; bEnd = resEnd;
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
            let fUnfin = resUnfin, fRank = resRank, fBoard = resBoard, fOverall = resOverall, fQp = resQp, fEnd = resEnd;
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
                        for (let j = minJ; j <= maxJ; j++) {
                            if (j === i) continue;
                            if (j > 0) candBuf.set(restBuf.subarray(0, j), 0);
                            candBuf.set(workOrder.subarray(i, i + len), j);
                            if (j < restLen) candBuf.set(restBuf.subarray(j, restLen), j + len);
                            if (runSim(candBuf, ckFocus, null) && isBetter(resUnfin, resRank, resBoard, resOverall, resQp, resEnd, fUnfin, fRank, fBoard, fOverall, fQp, fEnd)) {
                                fUnfin = resUnfin; fRank = resRank; fBoard = resBoard; fOverall = resOverall; fQp = resQp; fEnd = resEnd;
                                bestPos = j;
                            }
                        }
                    }
                    if (bestPos !== -1) {
                        for (let c = 0; c < len; c++) candBuf[c] = workOrder[i + c]!;
                        if (bestPos > 0) workOrder.set(restBuf.subarray(0, bestPos), 0);
                        for (let c = 0; c < len; c++) workOrder[bestPos + c] = candBuf[c]!;
                        if (bestPos < restLen) workOrder.set(restBuf.subarray(bestPos, restLen), bestPos + len);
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
            rankSum: resRank,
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
): FastScore {
    return compileFastSim(activities, snapshot, mode).evalForTest(orderedIds, baseIds);
}

/**
 * Minimize the 21-board rank sum, then board ticks: seed orders improved by DAG-valid block relocation local search,
 * then the kick search from the best of them.
 */
export function optimizeIronmanSchedule(
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    seeds: readonly (readonly string[])[] = [],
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
            const relaxedSim = compileFastSim(relaxed, snapshot, mode);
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

    const sim = compileFastSim(activities, snapshot, mode);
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

    const annotated = trySimulate(sim.idsOf(kicked), byId, snapshot, mode, true);
    if (!annotated.ok) throw new Error(annotated.reason);
    return annotated.result;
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

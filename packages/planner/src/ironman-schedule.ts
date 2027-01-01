import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pinnedSource } from '../../core/src/release-pin-load';
import { levelForXp, xpForLevel } from './curve';
import { defaultHiscoresPath } from './haggis/boards';
import {
    MAX_QP, RELOG_PENALTY_TICKS, SKILLS, XP99, type Evidence, type Mode, type Range,
} from './haggis/model';
import publicHiscores from './public-hiscores.json';

const publicTraining = { slayer: 'slayer-99' } as const;
export type IronmanSkill = typeof SKILLS[number] | keyof typeof publicTraining;
export type IronmanBoardId = IronmanSkill | 'overall' | 'questpoints';
type Skill = IronmanSkill;
type BoardId = IronmanBoardId;
export const IRONMAN_BOARDS_FILE = join(import.meta.dir, 'ironman-boards.json');
export const CLOCKED_BOARDS: readonly BoardId[] = [...SKILLS, 'overall', 'questpoints'];
const publicSkills = publicHiscores.categoriesAfterOverall.flatMap(name => {
    if (name === null) return [];
    const id = name.toLowerCase();
    if (!(SKILLS as readonly string[]).includes(id) && !Object.hasOwn(publicTraining, id))
        throw new Error(`Public skill ${name} has no Ironman training row`);
    return [id as Skill];
});
function publicSkillFor(row: string): keyof typeof publicTraining {
    for (const id of publicSkills) if (Object.hasOwn(publicTraining, id) && publicTraining[id as keyof typeof publicTraining] === row)
        return id as keyof typeof publicTraining;
    throw new Error(`Public hiscores have no skill for ${row}`);
}
const publicBoards: readonly BoardId[] = [...publicSkills, 'overall', 'questpoints'];
const historical = { skills: SKILLS, boards: CLOCKED_BOARDS, maxQp: MAX_QP };
/**
 * The Quest Points at which our score closes the board. WeeHaggis ended with all 147 points of its game version, and the
 * score of a later run stays comparable only at the same target. The points of LATE_QUESTS stand apart from the score.
 * The public board does not stop there: it ranks by points first, and each new point sets its time again (LoginServer.ts
 * updateQuestHiscore).
 */
export const SCORED_QUEST_POINTS = 147;
const expanded = { skills: publicSkills, boards: publicBoards, maxQp: SCORED_QUEST_POINTS };

// A snapshot changes rank projections only. The rows decide which clocks actually run.
export function ironmanTarget(byId: ReadonlyMap<string, IronmanActivity>) {
    return byId.has(publicTraining.slayer) ? expanded : historical;
}

// Travel between two places: the world planner's walked tiles between the place hubs (ironman-travel.json, written by
// tools/ironman-travel.ts) times the measured ticks a tile, plus its fixed transport ticks. A place outside that file (a
// test fixture) pays the flat fallback.
const FALLBACK_TRAVEL_TICKS: Record<Mode, number> = { floor: 18, realistic: 32 };
const IRONMAN_TRAVEL_FILE = join(import.meta.dir, 'ironman-travel.json');
export type TravelMatrix = { tiles: Record<string, Record<string, number>>; fixed: Record<string, Record<string, number>>; laws?: Record<string, Record<string, number>> };
let travelData: (TravelMatrix & {
    ticksPerTile: Record<Mode, number>;
    teleport: TravelMatrix & { laws: Record<string, Record<string, number>> };
    teleportEarly?: TravelMatrix & { laws: Record<string, Record<string, number>> };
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
// Before every quest is done, a move casts the standard teleports that need no quest (ironman-travel.json
// teleportEarly): Varrock, Lumbridge, Falador and Camelot, the highest Camelot at Magic 45 (magic_spells.dbrow). The
// Lundail row (plan-stages.ts LUNDAIL_FLOAT_STEP) buys its runes only at Magic 45.
export const EARLY_TELEPORT_MAGIC_LEVEL = 45;
/**
 * Ticks and law runes from one place to another, walking or (teleport) with law and elemental runes held. With `done`, a walk
 * uses the highest `levels` matrix whose shortcut quests are all done; without it, the all-quest matrix.
 */
export function regionTravel(from: string, to: string, mode: Mode, teleport = false, done?: ReadonlySet<string>, early = false): { ticks: number; laws: number } {
    if (from === to) return { ticks: 0, laws: 0 };
    return travelIn(teleport ? teleportMatrix(early) : walkMatrix(done), from, to, mode, teleport);
}
/** The teleport matrix: every quest done, or (early) none done (EARLY_TELEPORT_MAGIC_LEVEL). */
export function teleportMatrix(early: boolean): TravelMatrix {
    const d = loadTravel();
    return early ? d.teleportEarly ?? d.teleport : d.teleport;
}
export function loadTravel(): NonNullable<typeof travelData> {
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
export function levelQuestIds(): ReadonlySet<string> {
    return levelQuestIdSet ??= new Set((loadTravel().levels ?? []).flatMap(l => l.after));
}
export function travelIn(m: TravelMatrix, from: string, to: string, mode: Mode, teleport: boolean): { ticks: number; laws: number } {
    const tiles = m.tiles[from]?.[to];
    if (tiles === undefined) return { ticks: FALLBACK_TRAVEL_TICKS[mode], laws: 0 };
    return {
        ticks: Math.ceil(tiles * travelData!.ticksPerTile[mode] + (m.fixed[from]?.[to] ?? 0)),
        laws: teleport ? (m.laws?.[from]?.[to] ?? 0) : 0,
    };
}
export function regionTravelTicks(from: string, to: string, mode: Mode, done?: ReadonlySet<string>): number {
    return regionTravel(from, to, mode, false, done).ticks;
}
/** The laws held after a step: its kills add `lawRunes.count`, and a shop float (`float`) tops the laws up to it. */
export function lawsAfter(laws: number, a: Pick<IronmanActivity, 'lawRunes'>): number {
    const l = a.lawRunes;
    return !l ? laws : l.float ? Math.max(laws, l.count) : laws + l.count;
}
export const XP_LEVELS = Array.from({ length: 100 }, (_, i) => xpForLevel(i));
export const STUN_HOST_MAX_DEAD_SHARE = 0.4;
export const UNLOCK_WEIGHT_PER_DEP = 0.25;
export const UNLOCK_WEIGHT_PER_QP = 0.05;
export const MIN_ACTIVITY_VALUE = 0.15;
export const UNRANKED_PENALTY = 22;
export const BLOCK_SIZES = [3, 5] as const;
export const MAX_SEARCH_PASSES = 20;
// The kick search (kickSearch): kicks, blocks moved a kick, how far a kicked block moves, how far a re-searched block
// moves, the radius re-searched around each moved position, and the fixed random seed.
export const KICKS = 48;
export const KICK_MOVES = 2;
export const KICK_SPAN = 10;
export const KICK_WINDOW = 12;
export const KICK_MARK = 5;
export const KICK_RANDOM_SEED = 12345;

export type ActivityKind = 'quest' | 'prep' | 'skill';

export interface IronmanActivity {
    id: string;
    label: string;
    guideOrder: number;
    kind: ActivityKind;
    place?: string;
    /** Where the step leaves the account, when that is not `place`: the next step's travel starts here. */
    endPlace?: string;
    qp?: number;
    /** The part of `qp` above SCORED_QUEST_POINTS, from quests that no planner row has (LATE_QUESTS). */
    extraQp?: number;
    requires?: string[];
    minLevel?: Partial<Record<Skill, number>>;
    minQp?: number;
    /** The least combat level (combatLevel) the step runs at: an aggressive NPC on its path that attacks weaker
     *  accounts stops hunting above twice its vislevel (Npc.ts huntAll, check_nottoostrong). */
    minCombat?: number;
    ticks?: Range;
    train?: { skill: Skill; toLevel: number; xpPerTick: Range; side?: Partial<Record<Skill, number>> };
    xp?: Partial<Record<Skill, number>>;
    lump?: boolean;
    deadTicks?: Range;
    inside?: string;
    /** Foreground ticks a `train` step pays when it still has XP to gain (supply trips). A step with setup is never
     *  absorbed into an `inside` host, because its supplies arrive only after the host window. */
    setupTicks?: Range;
    /** Ticks after the last board of the row (LATE_QUESTS). They delay the next rows and no board of this one. */
    lateTicks?: number;
    evidence: Evidence;
    source: string;
    /** A strict solo route chain from a new account (scripts/measure/route-chain.ts) that ran this step at three seeds
     *  with no trade, helper or preset kit. MEASURED alone can be a bench from a kit preset. */
    strict?: StrictProof;
    /** The measured work of the step from a route chain log (tools/ironman-calibrate.ts). The simulation multiplies the
     *  step's work ticks (its `ticks`, train work, spare use and setup) by `factor` in each mode, so the step's travel
     *  and work at its chain place add up to the measured row ticks. Relogs stay `relogs`. */
    calibration?: WorkCalibration;
    /** Tools other rows make that speed this row's work (the Dragon Slayer mithril axe and the rune axe for
     *  wc-3t-draynor). Once any of a tool's `rows` is done, the tool is held. The step's work ticks are multiplied by
     *  the smallest `factor` of the held tools, before `calibration`. A calibration measured with a tool held divides
     *  it out: its plan work is the simulation's, with the tool. */
    tools?: IronmanTool[];
    /** Relogs the step makes (a stun relog for each pickpocket fail). Each charges RELOG_PENALTY_TICKS on every open
     *  board, so the step pays them before its work (stepRelogs). `count`: a fixed number; `xpPerRelog`: one for each
     *  this much `train` XP. A coin farm at the step relogs at its rate per work tick (farmRelogTicks). */
    relogs?: { count?: Range; xpPerRelog?: number; evidence: Evidence; source: string };
    /** Law runes this step's kills drop. Later moves may teleport (ironman-travel.json `teleport`) while they last. */
    lawRunes?: { count: number; evidence: Evidence; source: string; /** A shop float: the step tops the laws held up to `count`. */ float?: boolean };
    /** Other `train` rows whose kills can also drop this row's item. The live runner skips a row whose `items` are
     *  owned (plan-row-live.ts itemOnlySatisfied). Each supplier that ran earlier makes one try for each `unitXp` of
     *  its train XP after its first `ownedXp` (XP from owned supplies, no kill), at most `maxTries`; each try drops the
     *  item at `chance`. This row's own ticks are paid only when every try misses: ticks x (1 - chance)^tries
     *  (supplyMissChance). `requires` edges stay hard: a row that requires this one still waits for it. */
    suppliedBy?: SupplyAlternative[];
    /** Coins: `cost` is spent at the start and the step waits until the account holds it (a `train` step with no XP
     *  left spends none); `gain` arrives at the end;
     *  `perTick` arrives for each foreground work tick. A strict account starts with none (strict-start.ts pack).
     *  `farm`: once the step is done, a later shortfall is farmed there at `farmPerTick` (default `perTick`) before the
     *  costly step (the live row runner pickpockets knights to a coin target, plan-row-live.ts coinFarmStep).
     *  `farmPerTick`: the coins a tick of that later farm, when the skill the step ends at earns more than its own
     *  ticks did.
     *  `shelf`: units bought at the start, one for each `unitXp` of the train XP still to gain, so the cost follows the
     *  step's place in the schedule. Steps that name one shelf `id` share its sales: the k-th unit sold from it costs
     *  floor((1000 + min(delta x k, 5000)) x `cost` / 1000) (shop.rs2 calc_shop_value at sell 1000; `delta` the shop's
     *  shop_delta, 10 when not given; no restock). A shelf with a `stock` sells at most that many units in the whole
     *  schedule: a step trains only the XP its remaining units give, and none once the shelf is empty.
     *  A list of shelves buys from each (a spell with two rune kinds). A shelf with `units` in place of `unitXp` buys
     *  that many units when the step trains, whatever its train XP: a speed-up item the step can do without, such as
     *  the Superheat natures (the step smelts the rest at a furnace). Those units do not cap the train XP; with a
     *  `stock`, the step buys at most the units left. `gives` is the XP each such unit gives (a cast for each rune).
     *  A shelf with `restockTicks` gets one unit back for each that many logged-in ticks since its last sale or restock
     *  (shop.rs2 restock; the plan counts no logged-out time, so it counts fewer units back than the shop gives).
     *  `back`: coins at the end, `each` for each `unitXp` of the train XP gained, for at most the units the `from` step
     *  made (its train XP gained / `fromUnitXp`), plus the units of each `alsoFrom` step that ran. */
    coins?: {
        cost?: number;
        gain?: number;
        perTick?: number;
        farmPerTick?: number;
        source: string;
        farm?: boolean;
        shelf?: CoinShelf | CoinShelf[];
        back?: { unitXp: number; each: number; from: string; fromUnitXp: number; alsoFrom?: { from: string; fromUnitXp: number }[] };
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
export interface SpareState {
    users: readonly IronmanActivity[];
    byId: ReadonlyMap<string, IronmanActivity>;
    done: ReadonlySet<string>;
    units: Map<string, number>;
}

const spareUsersCache = new WeakMap<ReadonlyMap<string, IronmanActivity>, readonly IronmanActivity[]>();
export function spareState(byId: ReadonlyMap<string, IronmanActivity>, done: ReadonlySet<string>): SpareState {
    let users = spareUsersCache.get(byId);
    if (!users) {
        users = [...byId.values()].filter(a => a.spare);
        spareUsersCache.set(byId, users);
    }
    return { users, byId, done, units: new Map() };
}

/** A shop shelf of `coins.shelf`: one unit for each `unitXp` of train XP, or a fixed count of `units`. */
export interface CoinShelf {
    id: string;
    cost: number;
    unitXp?: number;
    units?: number;
    delta?: number;
    stock?: number;
    restockTicks?: number;
    gives?: Partial<Record<Skill, number>>;
}

/** The units a step buys from `s` when it trains `need` XP with `sold` units of the shelf already sold. */
export function shelfUnits(s: CoinShelf, need: number, sold: number): number {
    if (need <= 0) return 0;
    if (s.units === undefined) return Math.ceil(need / s.unitXp!);
    return s.stock === undefined ? s.units : Math.min(s.units, Math.max(0, s.stock - sold));
}

/** The units the `back` coins of a step can pay for: the units its `from` and `alsoFrom` steps made. */
export function backUnitsMade(back: NonNullable<NonNullable<IronmanActivity['coins']>['back']>, trained: (id: string) => number): number {
    let made = Math.floor(trained(back.from) / back.fromUnitXp);
    for (const b of back.alsoFrom ?? []) made += Math.floor(trained(b.from) / b.fromUnitXp);
    return made;
}

/** The coins a tick of a later farm at a `coins.farm` step. */
export const farmRateOf = (c: { perTick?: number; farmPerTick?: number }): number => c.farmPerTick ?? c.perTick ?? 0;

/** The shelves of a step's `coins.shelf`, as a list. */
export function coinShelves(a: IronmanActivity): readonly CoinShelf[] {
    const s = a.coins?.shelf;
    return s === undefined ? [] : Array.isArray(s) ? s : [s];
}

/** A `train` row whose kills can also drop a row's item (IronmanActivity.suppliedBy). */
export interface SupplyAlternative {
    id: string;
    /** The drop chance of one try (one kill). */
    chance: number;
    /** Train XP of the supplier for each try. */
    unitXp: number;
    /** Train XP the supplier gains before its first try. */
    ownedXp?: number;
    /** The most tries the supplier makes. */
    maxTries?: number;
    source: string;
}

/** The tries a supplier makes when it trained `trainedXp` (SupplyAlternative). */
export function supplyTries(s: SupplyAlternative, trainedXp: number): number {
    return Math.min(s.maxTries ?? Number.POSITIVE_INFINITY, Math.max(0, Math.floor((trainedXp - (s.ownedXp ?? 0)) / s.unitXp)));
}

/** The chance that no supplier of `a` that already ran dropped its item; 1 with none. `trained(id)` is the train XP
 *  the supplier gained, or undefined while it has not run. */
export function supplyMissChance(a: IronmanActivity, trained: (id: string) => number | undefined): number {
    let miss = 1;
    for (const s of a.suppliedBy ?? []) {
        const xp = trained(s.id);
        if (xp !== undefined) miss *= (1 - s.chance) ** supplyTries(s, xp);
    }
    return miss;
}

/** A row's own ticks after its suppliers' tries: its ticks x the miss chance, rounded to whole ticks. */
export const suppliedWork = (rawWork: number, miss: number): number => (miss >= 1 ? rawWork : Math.round(rawWork * miss));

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

/**
 * A route chain row's measured work. A chain row runs from the receipt of the row before it to its own receipt
 * (scripts/measure/route-chain.ts sessionRowTicks), so its ticks hold the walk in from the row before: the plan
 * charges that walk as `travelTicks` and the rest as work. At each seed the work is the row ticks less the plan's travel
 * at the row's chain place; `factor` is the mean seed work (realistic) or the least (floor) over the plan's work there.
 */
export interface WorkCalibration {
    factor: { floor: number; realistic: number };
    /** The hosted GitHub Actions run of the route chain. */
    run: string;
    seeds: number[];
    /** The row's logged-in ticks at each seed (ROUTE_CHAIN_ROW). */
    ticks: number[];
    /** The plan's travel and uncalibrated work ticks at the row's chain place, in each mode. */
    travel: { floor: number; realistic: number };
    planWork: { floor: number; realistic: number };
}

/** The work ticks of a step after its tools and its calibration: `work` x the best held tool's factor (heldToolFactor)
 *  x the calibration factor of the mode, at least 1 tick when `work` > 0. */
export function calibratedWork(
    a: Pick<IronmanActivity, 'calibration' | 'tools'>, mode: Mode, work: number, done: (id: string) => boolean = () => false,
): number {
    const t = heldToolFactor(a, mode, done);
    const f = a.calibration?.factor[mode];
    if (work <= 0 || (t === undefined && f === undefined)) return work;
    return Math.max(1, Math.round(work * (t ?? 1) * (f ?? 1)));
}

export interface IronmanTool { rows: string[]; factor: { floor: number; realistic: number }; source: string }

/** The work factor of the best tool held, or undefined with none held. */
export function heldToolFactor(a: Pick<IronmanActivity, 'tools'>, mode: Mode, done: (id: string) => boolean): number | undefined {
    let best: number | undefined;
    for (const t of a.tools ?? []) if (t.rows.some(done) && (best === undefined || t.factor[mode] < best)) best = t.factor[mode];
    return best;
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
    /** Ticks spent farming coins for this step's cost (with a travel leg to the farm when needed), relog charge included. */
    coinFarmTicks: number;
    /** Relogs of the step and of its coin farm; `start` follows their RELOG_PENALTY_TICKS charge. */
    relogs: number;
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
    ...publicSkills.map(s => [`${s[0]!.toUpperCase()}${s.slice(1)}`, s] as const),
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

/** The combat level of an account with `xpOf` XP in each skill (Player.ts getCombatLevel). */
export function combatLevel(xpOf: (s: typeof sideSkills[number]) => number): number {
    const lv = (s: typeof sideSkills[number]) => fastLevelForXp(xpOf(s));
    const base = 0.25 * (lv('defence') + lv('hitpoints') + Math.floor(lv('prayer') / 2));
    const melee = 0.325 * (lv('attack') + lv('strength'));
    const range = 0.325 * (Math.floor(lv('ranged') / 2) + lv('ranged'));
    const magic = 0.325 * (Math.floor(lv('magic') / 2) + lv('magic'));
    return Math.floor(base + Math.max(melee, range, magic));
}

// A new account holds 25 coins: the tutorial banks them (tutorial.rs2 inv_add(bank, coins, 25)); HaggisIron held
// 205 after its first Doric's Quest reward of 180.
export const START_COINS = 25;

// Fresh characters spawn with Hitpoints 10 (XP_LEVELS[10]), matching server player initialization.
export const STARTING_XP: Readonly<Record<Skill, number>> = { ...(Object.fromEntries(publicSkills.map(s => [s, 0])) as Record<Skill, number>), hitpoints: XP_LEVELS[10]! };
const NO_SKILL_FINISH: Readonly<Record<Skill, number | null>> = Object.fromEntries(publicSkills.map(s => [s, null])) as Record<Skill, number | null>;

export function createStartingXp(): Record<Skill, number> {
    return { ...STARTING_XP };
}

// The search simulates each order about 100,000 times; the entries of an activity's skill maps are read once. Activity
// objects are not changed after they are loaded.
const NO_ENTRIES: readonly [Skill, number][] = [];
const entriesCache = new WeakMap<object, readonly [Skill, number][]>();
export function skillEntries(o: Partial<Record<Skill, number>> | undefined): readonly [Skill, number][] {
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
    // Steps that name one shelf share its sales, so they must agree on its price, stock and restock.
    const shelfShop = new Map<string, string>();
    for (const a of list) for (const s of coinShelves(a)) {
        const shop = JSON.stringify([s.cost, s.delta ?? 10, s.stock ?? null, s.restockTicks ?? null]);
        const seen = shelfShop.get(s.id);
        if (seen !== undefined && seen !== shop) throw new Error(`Activity ${a.id} prices shelf ${s.id} as ${shop}, another step as ${seen}`);
        shelfShop.set(s.id, shop);
    }
    const ids = new Set<string>();
    let totalQp = 0;
    for (const a of list) {
        if (ids.has(a.id)) throw new Error(`Duplicate Ironman activity id: ${a.id}`);
        ids.add(a.id);
        totalQp += a.qp ?? 0;
        if (a.endPlace !== undefined && (!a.place || a.endPlace === a.place)) {
            throw new Error(`Activity ${a.id} has endPlace ${a.endPlace} without a different place`);
        }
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
        if (a.minCombat !== undefined && !(Number.isInteger(a.minCombat) && a.minCombat >= 3 && a.minCombat <= 126)) {
            throw new Error(`Activity ${a.id} has out-of-range minCombat=${a.minCombat}`);
        }
        if (a.calibration) {
            const c = a.calibration;
            const pair = (r: { floor: number; realistic: number } | undefined, positive: boolean) =>
                !!r && [r.floor, r.realistic].every(v => Number.isFinite(v) && (positive ? v > 0 : v >= 0));
            if (!pair(c.factor, true) || !pair(c.travel, false) || !pair(c.planWork, true) || !/^\d+$/.test(c.run)
                || !Array.isArray(c.seeds) || c.seeds.length === 0 || !Array.isArray(c.ticks) || c.ticks.length !== c.seeds.length
                || [...c.seeds, ...c.ticks].some(v => !Number.isInteger(v) || v < 0)) {
                throw new Error(`Activity ${a.id} has an invalid calibration ${JSON.stringify(c)}`);
            }
        }
        if (a.tools !== undefined && (!Array.isArray(a.tools) || a.tools.length === 0)) {
            throw new Error(`Activity ${a.id} has invalid tools ${JSON.stringify(a.tools)}`);
        }
        for (const t of a.tools ?? []) {
            if (!Array.isArray(t.rows) || t.rows.length === 0 || t.rows.some(r => typeof r !== 'string' || r === a.id) || !t.source
                || ![t.factor?.floor, t.factor?.realistic].every(v => Number.isFinite(v) && v! > 0)) {
                throw new Error(`Activity ${a.id} has an invalid tool ${JSON.stringify(t)}`);
            }
        }
        if (a.coins) {
            const { cost = 0, gain = 0, perTick = 0, farmPerTick = 0, source } = a.coins;
            if (![cost, gain, perTick, farmPerTick].every(n => Number.isFinite(n) && n >= 0) || !source) {
                throw new Error(`Activity ${a.id} has invalid coins ${JSON.stringify(a.coins)}`);
            }
            const { shelf, back } = a.coins;
            const shelves = coinShelves(a);
            if (shelf && (!a.train || shelves.length === 0 || new Set(shelves.map(s => s.id)).size !== shelves.length
                || shelves.some(s => !s.id || !(s.cost > 0)
                    || (s.units === undefined ? !(s.unitXp! > 0) : !(Number.isInteger(s.units) && s.units > 0) || s.unitXp !== undefined)
                    || (s.restockTicks !== undefined && !(Number.isInteger(s.restockTicks) && s.restockTicks > 0 && s.stock !== undefined))
                    || (s.gives !== undefined && (s.units === undefined
                        || Object.entries(s.gives).some(([sk, v]) => !(SKILLS as readonly string[]).includes(sk) || !(Number(v) > 0))))
                    || (s.delta !== undefined && !(Number.isInteger(s.delta) && s.delta > 0))
                    || (s.stock !== undefined && !(Number.isInteger(s.stock) && s.stock > 0))))) {
                throw new Error(`Activity ${a.id} has an invalid coins.shelf ${JSON.stringify(shelf)}`);
            }
            if (back && (!a.train || !(back.unitXp > 0) || !(back.each > 0) || !(back.fromUnitXp > 0)
                || !(a.requires ?? []).includes(back.from)
                || (back.alsoFrom ?? []).some(b => !b.from || b.from === back.from || !(b.fromUnitXp > 0)))) {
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
        if (!a.suppliedBy) continue;
        // Only the row's own ticks follow the miss chance, so a supply row gains nothing else.
        if (a.train || a.spare || a.xp || a.qp || a.coins || !a.ticks) {
            throw new Error(`Activity ${a.id} has suppliedBy but is not a fixed-ticks row with no train, spare, xp, qp or coins`);
        }
        for (const s of a.suppliedBy) {
            if (s.id === a.id || !byId.get(s.id)?.train) throw new Error(`Activity ${a.id} suppliedBy names ${s.id}, which is not another train step`);
            if (!(s.chance > 0 && s.chance < 1) || !(s.unitXp > 0) || !(Number.isFinite(s.ownedXp ?? 0) && (s.ownedXp ?? 0) >= 0)
                || (s.maxTries !== undefined && !(Number.isInteger(s.maxTries) && s.maxTries > 0)) || !s.source) {
                throw new Error(`Activity ${a.id} has an invalid suppliedBy ${JSON.stringify(s)}`);
            }
        }
    }
    for (const a of list) {
        for (const req of a.requires ?? []) {
            if (!ids.has(req)) throw new Error(`Activity ${a.id} references unknown prerequisite ${req}`);
        }
        if (a.inside && !ids.has(a.inside)) {
            throw new Error(`Activity ${a.id} references unknown host ${a.inside}`);
        }
        for (const r of (a.tools ?? []).flatMap(t => t.rows)) {
            if (!ids.has(r)) throw new Error(`Activity ${a.id} references unknown tool row ${r}`);
        }
    }
    const { maxQp } = ironmanTarget(byId);
    if (ids.has(publicTraining.slayer) !== ids.has('qp-fenkenstrain')) throw new Error('Public Ironman requires both Slayer and Creature of Fenkenstrain');
    if (ids.has(publicTraining.slayer)) {
        const train = byId.get(publicTraining.slayer)!.train;
        if (train?.skill !== publicSkillFor(publicTraining.slayer) || train.toLevel !== 99 || (byId.get('qp-fenkenstrain')!.qp ?? 0) < 2) throw new Error('Expected Slayer 99 and two Fenkenstrain quest points');
    }
    const above = [...byId.values()].reduce((sum, a) => sum + (a.extraQp ?? 0), 0);
    if (totalQp - above !== maxQp) {
        throw new Error(`Ironman quest QP sum ${totalQp - above} does not equal ${maxQp}`);
    }
}

/** Load and validate the solo Ironman activity table from JSON. */
export function loadIronmanActivities(path = IRONMAN_BOARDS_FILE): IronmanActivity[] {
    const raw = JSON.parse(pinnedSource(path)) as { activities?: IronmanActivity[] };
    const list = raw.activities ?? [];
    validateIronmanActivities(list, path);
    return list;
}

// Include task changes, equipment and travel inside each row. The planner adds hub travel and relog charges.
type RowMeasurement = { source: string; coins: number; relogs: Range };
const sideSkills = ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'magic', 'prayer'] as const;
export type PublicIronmanMeasurements = {
    fenkenstrain: RowMeasurement & { ticks: Range };
    slayer: RowMeasurement & {
        xpPerTick: Range;
        endPlace: string;
        /** Combat XP earned per point of Slayer XP, both after the server multipliers. */
        side?: Partial<Record<typeof sideSkills[number], number>>;
    };
};

/** Add the two public rows without overwriting the stored practice table or its seeds. */
export function withPublicIronmanActivities(base: readonly IronmanActivity[], measurements: PublicIronmanMeasurements): IronmanActivity[] {
    const { fenkenstrain, slayer } = measurements;
    for (const [id, row] of Object.entries({ fenkenstrain, slayer })) {
        if (typeof row?.source !== 'string' || !row.source.trim() || !Number.isSafeInteger(row.coins) || row.coins < 0)
            throw new Error(`Missing source or invalid coin cost for ${id}`);
        for (const mode of ['floor', 'realistic'] as const) {
            const n = row.relogs?.[mode];
            if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid ${id} relogs.${mode}`);
        }
    }
    if (fenkenstrain.coins < 50) throw new Error('Fenkenstrain needs at least 50 coins for the brain');
    for (const n of [fenkenstrain.ticks?.floor, fenkenstrain.ticks?.realistic]) {
        if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Missing or invalid Fenkenstrain ticks');
    }
    if (!slayer.xpPerTick) throw new Error('Missing Slayer XP rate');
    if (typeof slayer.endPlace !== 'string' || !Object.hasOwn(loadTravel().tiles, slayer.endPlace))
        throw new Error('Slayer needs a measured end region in the travel matrix');
    for (const [key, value] of Object.entries(slayer.side ?? {})) {
        if (!sideSkills.some(s => s === key) || !Number.isFinite(value) || value < 0)
            throw new Error(`Invalid Slayer side XP for ${key}`);
    }
    const measured = (row: RowMeasurement) => ({
        source: row.source, evidence: 'MEASURED' as const, coins: { cost: row.coins, source: row.source },
        relogs: { count: row.relogs, source: row.source, evidence: 'MEASURED' as const },
    });
    const list: IronmanActivity[] = [
        ...base
            .filter(a => a.id !== 'qp-fenkenstrain' && a.id !== publicTraining.slayer)
            .map(a => {
                // Lowe can supply the whole shortfall. Only crafting arrows earns Fletching XP.
                if (a.id === 'arrows-own') return { ...a, xp: { ...a.xp, fletching: 0 } };
                // The measured alchemy rate spends strung longbows once the iron platebodies run out.
                if (a.id === 'magic-alch-lundail') return { ...a, requires: [...new Set([...(a.requires ?? []), 'fletch-willow'])] };
                return a;
            }),
        {
            id: 'qp-fenkenstrain', label: 'Creature of Fenkenstrain', kind: 'quest', guideOrder: 57,
            place: 'morytania', requires: ['qp-morytania-chain'], minLevel: { crafting: 20, thieving: 25 },
            // fenk_fenkenstrain.rs2 grants 10,000 tenths of Thieving XP at 25x.
            qp: 2, xp: { thieving: 25_000 }, lump: true, ticks: fenkenstrain.ticks, ...measured(fenkenstrain),
        },
        {
            id: publicTraining.slayer, label: 'Slayer to 99', kind: 'skill', guideOrder: 58, place: 'falador',
            endPlace: slayer.endPlace === 'falador' ? undefined : slayer.endPlace,
            // The Slayer guard can eat the cooked Shilo fish, not the cakes kept for quest fights.
            requires: ['monkey-madness', 'cook-catherby'], minCombat: 70, minLevel: { attack: 60, strength: 60, prayer: 43 },
            train: { skill: publicSkillFor(publicTraining.slayer), toLevel: 99, xpPerTick: slayer.xpPerTick, side: slayer.side }, ...measured(slayer),
        },
    ];
    validateIronmanActivities(list);
    return list;
}

export const IRONMAN_CANDIDATES_FILE = join(import.meta.dir, 'ironman-candidates.json');

/** The activity table plus the candidate rows (ironman-candidates.json): priced options with no stage and no strict
 *  proof, for the optimizer to weigh. An order with a candidate must not become the live seed. */
export function loadIronmanActivitiesWithCandidates(path = IRONMAN_BOARDS_FILE, candidatesPath = IRONMAN_CANDIDATES_FILE): IronmanActivity[] {
    const raw = JSON.parse(readFileSync(candidatesPath, 'utf8')) as { activities?: IronmanActivity[] };
    const list = [...loadIronmanActivities(path), ...(raw.activities ?? [])];
    validateIronmanActivities(list, candidatesPath);
    return list;
}

export const IRONMAN_SEEDS_FILE = join(import.meta.dir, 'ironman-seeds.json');

/** The best order each mode's optimizer found (`ironman-cli.ts --write-seed`), as an extra seed for the next search.
 *  Empty when the file or the mode is missing. */
export function loadIronmanSeeds(mode: Mode, path = IRONMAN_SEEDS_FILE): string[][] {
    if (!existsSync(path)) return [];
    const raw = JSON.parse(pinnedSource(path)) as { orders?: Partial<Record<Mode, string[]>> };
    const order = raw.orders?.[mode];
    return order ? [order] : [];
}

/** New runs that play the stored order of an older run. An entry of the account's own wins. */
export const IRONMAN_ORDER_OF: Readonly<Record<string, string>> = { HaggisBTW: 'HaggisAgain', HaggisNew: 'HaggisAgain', WeeHaggis: 'HardRockCafe', HaggisLuck: 'NextSafe', HaggisUnluck: 'NextSafe', HaggisIronSm: 'SmithOnly', HaggisIronPr: 'PrayOnly', HaggisIronSl: 'SlayOnly', HaggisFeSlay: 'SlayOnly', HaggisIronRc: 'RuneOnly', HaggisIronCk: 'CookOnly', HaggisIronFi: 'FishOnly', HaggisIronAt: 'AttackOnly', HaggisSneak: 'SneakOnly', HaggisIronDf: 'DefenceOnly', HaggisIronSt: 'StrengthOnly', HaggisFeWood: 'WoodOnly', HaggisFeMine: 'MineOnly', HaggisIronMa: 'MagicOnly', HaggisIronRa: 'RangeOnly', HaggisIronHe: 'HerbOnly', HaggisIronFm: 'FireOnly', HaggisIronAg: 'AgilityOnly', HaggisIronFl: 'FletchOnly', HaggisFletch: 'FletchOnly', HaggisIronCr: 'CraftOnly', HaggisFeGem: 'CraftOnly' };

/** The name in the seeds file whose order and cuts `account` plays. Its practice proof in ready-rows.json has this name too. */
export function ironmanOrderName(account: string, path = IRONMAN_SEEDS_FILE): string {
    const raw = JSON.parse(pinnedSource(path)) as { accounts?: Record<string, string[]> };
    return raw.accounts?.[account] ? account : IRONMAN_ORDER_OF[account] ?? account;
}

/** The realistic order one live account plays (the seeds file's `accounts`): the shared order with the rows it has
 *  played kept in place and the rest ordered from its own state. Undefined when the account has none. */
export function loadIronmanAccountOrder(account: string, path = IRONMAN_SEEDS_FILE): string[] | undefined {
    if (!existsSync(path)) return undefined;
    const raw = JSON.parse(pinnedSource(path)) as { accounts?: Record<string, string[]> };
    const order = raw.accounts?.[ironmanOrderName(account, path)];
    return order ? [...order] : undefined;
}

/** The name whose cuts `account` plays: its own when the seeds file has a list for it, else the name of its order. */
export function ironmanCutsName(account: string, path = IRONMAN_SEEDS_FILE): string {
    const raw = JSON.parse(pinnedSource(path)) as { cuts?: Record<string, string[]> };
    return raw.cuts?.[account] ? account : ironmanOrderName(account, path);
}

/** The cuts of `account`'s order (the seeds file's `cuts`, keys of ORDER_CUTS); none for an account that names none. */
export function loadIronmanAccountCuts(account: string | undefined, path = IRONMAN_SEEDS_FILE): string[] {
    if (!account || !existsSync(path)) return [];
    const raw = JSON.parse(pinnedSource(path)) as { cuts?: Record<string, string[]> };
    return [...raw.cuts?.[ironmanCutsName(account, path)] ?? []];
}

/** The fresh order uses a separate cut list. The dollar sign cannot occur in an account name. */
export const loadIronmanNextCuts = (path = IRONMAN_SEEDS_FILE): string[] => loadIronmanAccountCuts('$next', path);

/** The best realistic order for a fresh account (the seeds file's `next`); undefined when the file has none. */
export function loadIronmanNextOrder(path = IRONMAN_SEEDS_FILE): string[] | undefined {
    if (!existsSync(path)) return undefined;
    const raw = JSON.parse(pinnedSource(path)) as { next?: string[] };
    return raw.next ? [...raw.next] : undefined;
}

export const IRONMAN_SEEDS_ABOUT = 'orders: the best order each mode of the Ironman optimizer found (bun packages/planner/src/ironman-cli.ts --write-seed). optimizeIronmanSchedule searches it as an extra seed, so a data change cannot leave the plan worse than this order. Unknown ids are dropped and new rows go last in guide order before the search. accounts: the realistic order of one live account (scripts/ironman-live-run/plan-stages.ts planOrder, chosen by live-runner.ts --account), with the rows the account played at the same index as in orders.realistic. cuts: the changes of rows that one account order plays (ORDER_CUTS in ironman-schedule.ts). next: the best realistic order for a fresh account.';

/** Store `order` as the mode's seed in the seeds file; the other mode's seed, the account orders and the next order stay. */
export function writeIronmanSeed(mode: Mode, order: readonly string[], path = IRONMAN_SEEDS_FILE): void {
    const raw = existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8')) as { orders?: Partial<Record<Mode, string[]>>; accounts?: Record<string, string[]>; cuts?: Record<string, string[]>; next?: string[] }
        : {};
    const out = {
        about: IRONMAN_SEEDS_ABOUT,
        orders: { ...raw.orders, [mode]: [...order] },
        ...(raw.accounts ? { accounts: raw.accounts } : {}),
        ...(raw.cuts ? { cuts: raw.cuts } : {}),
        ...(raw.next ? { next: raw.next } : {}),
    };
    writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
}

/** Store `order` as one live account's order (`ironman-cli.ts --account <name> --keep <n> --write-account`), or as the
 *  next order when `account` is undefined; everything else in the seeds file stays. */
export function writeIronmanAccountOrder(account: string | undefined, order: readonly string[], path = IRONMAN_SEEDS_FILE): void {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { orders?: Partial<Record<Mode, string[]>>; accounts?: Record<string, string[]>; cuts?: Record<string, string[]>; next?: string[] };
    const out = {
        about: IRONMAN_SEEDS_ABOUT,
        orders: raw.orders ?? {},
        accounts: account === undefined ? raw.accounts : { ...raw.accounts, [account]: [...order] },
        ...(raw.cuts ? { cuts: raw.cuts } : {}),
        next: account === undefined ? [...order] : raw.next,
    };
    writeFileSync(path, JSON.stringify(out, null, 2) + '\n');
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

/** The ranks a projection counts: the all-players snapshot holds the top 21 of a board, the Iron Man one every row. */
export const RANKED_ROWS = 21;

// The public target can exceed every row in a pre-expansion snapshot.
export function publicBoardLevel(id: BoardId): number {
    return id === 'overall' ? publicSkills.length * 99 : id === 'questpoints' ? expanded.maxQp : 99;
}

/** Project where `finishTicks` at max level/QP places against a board's top-21 rows. A board of fewer than 21 rows
 *  ranks a finish after all of them just below them, inside the top 21. */
export function projectedBoardRank(allRows: readonly HiscoreEntry[] | undefined, finishTicks: number | null, targetLevel?: number): ProjectedRank {
    const rows = allRows?.slice(0, RANKED_ROWS);
    if (!rows || rows.length === 0 || finishTicks === null) {
        return {
            rank: null,
            top21: false,
            leaderTicks: rows?.[0]?.ticks ?? null,
            top10Ticks: rows?.[9]?.ticks ?? null,
            top21Ticks: rows?.[RANKED_ROWS - 1]?.ticks ?? null,
            gapTo1: null,
            gapTo10: null,
            gapTo21: null,
        };
    }
    const maxScore = targetLevel ?? rows.reduce((m, r) => Math.max(m, r.level), 0);
    // A row below the board's top level is an account still training: its ticks are not a finish time.
    const finished = (row: HiscoreEntry | undefined) => (row && row.level === maxScore ? row : undefined);
    const leaderTicks = finished(rows[0])?.ticks ?? null;
    const top10Row = finished(rows[9]);
    const top21Row = finished(rows[RANKED_ROWS - 1]);
    let rank: number | null = null;
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        if (row.level < maxScore || finishTicks < row.ticks) {
            rank = i + 1;
            break;
        }
    }
    if (rank === null && rows.length < RANKED_ROWS) rank = rows.length + 1;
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
    /** For a shelf with restockTicks and units sold: the tick its restock count starts from. */
    restockAt: Map<string, number>;
}

export const newCoinState = (): CoinState => ({ sold: new Map(), trained: new Map(), restockAt: new Map() });

/** Give a step's shelves with restockTicks the units restocked by tick `t`. */
export function restockShelves(a: IronmanActivity, st: CoinState, t: number): void {
    for (const s of coinShelves(a)) {
        if (!s.restockTicks) continue;
        const sold = st.sold.get(s.id) ?? 0;
        const at = st.restockAt.get(s.id);
        if (sold <= 0 || at === undefined) continue;
        const back = Math.floor((t - at) / s.restockTicks);
        if (back <= 0) continue;
        st.sold.set(s.id, Math.max(0, sold - back));
        st.restockAt.set(s.id, at + back * s.restockTicks);
    }
}

/** The k-th unit sold from a shelf at sell 1000 and shop_delta `delta` (shop.rs2 calc_shop_value). */
export function shelfUnitPrice(cost: number, k: number, delta = 10): number {
    return Math.floor(((1000 + Math.min(delta * k, 5000)) * cost) / 1000);
}

/** The first sale index at the price cap (delta x k >= 5000): from there each unit costs floor(6000 x cost / 1000). */
export function shelfCapStart(delta = 10): number {
    return Math.ceil(5000 / delta);
}

/** Cost of buying `units` units from a shop shelf starting at `k0` previous sales, matching `shelfUnitPrice`. */
export function shelfCostSpan(unitCost: number, k0: number, units: number, delta = 10): number {
    if (units <= 0) return 0;
    const cap = shelfCapStart(delta);
    const kEnd = k0 + units;
    let cost = 0;
    const preCapEnd = Math.min(kEnd, cap);
    for (let k = k0; k < preCapEnd; k++) cost += shelfUnitPrice(unitCost, k, delta);
    if (kEnd > cap) {
        const tailStart = Math.max(k0, cap);
        cost += (kEnd - tailStart) * Math.floor((6000 * unitCost) / 1000);
    }
    return cost;
}

/** The train XP a step still gains: up to its toLevel, and no more than the units left on its shelves with a `stock`
 *  give. */
export function trainNeed(a: IronmanActivity, xp: Readonly<Record<Skill, number>>, st: CoinState): number {
    if (!a.train) return 0;
    let need = Math.max(0, XP_LEVELS[a.train.toLevel]! - xp[a.train.skill]);
    for (const s of coinShelves(a)) {
        if (s.stock !== undefined && s.units === undefined) need = Math.min(need, Math.max(0, s.stock - (st.sold.get(s.id) ?? 0)) * s.unitXp!);
    }
    return need;
}

/** A step's coins at its place in the schedule: `cost` at the start (fixed plus shelf units for the train XP still to
 *  gain) and `gain` at the end (fixed plus `back`); `need` the train XP it gains (trainNeed). */
export function stepCoins(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    st: CoinState,
): { cost: number; gain: number; units: number; need: number; gives: Partial<Record<Skill, number>> } {
    const c = a.coins;
    const gives: Partial<Record<Skill, number>> = {};
    const need = trainNeed(a, xp, st);
    // A train row with no XP left skips its steps (plan-row-live.ts rowIdle), so it buys nothing.
    let cost = a.train && need <= 0 ? 0 : c?.cost ?? 0;
    let gain = c?.gain ?? 0;
    let units = 0;
    if (need > 0) {
        for (const s of coinShelves(a)) {
            const n = shelfUnits(s, need, st.sold.get(s.id) ?? 0);
            units += n;
            for (const [sk, v] of Object.entries(s.gives ?? {}) as [Skill, number][]) gives[sk] = (gives[sk] ?? 0) + n * v;
            cost += shelfCostSpan(s.cost, st.sold.get(s.id) ?? 0, n, s.delta);
        }
    }
    if (c?.back && need > 0) {
        const made = backUnitsMade(c.back, id => st.trained.get(id) ?? 0);
        gain += Math.min(Math.ceil(need / c.back.unitXp), made) * c.back.each;
    }
    return { cost, gain, units, need, gives };
}

/** Record a step's shelf sales and train XP once it runs at tick `t` (the start of a restock count). */
export function recordCoins(a: IronmanActivity, xp: Readonly<Record<Skill, number>>, st: CoinState, units: number, t = 0) {
    if (!a.train) return;
    const need = trainNeed(a, xp, st);
    if (units > 0) {
        for (const s of coinShelves(a)) {
            const sold = st.sold.get(s.id) ?? 0;
            const n = shelfUnits(s, need, sold);
            if (s.restockTicks && sold <= 0 && n > 0) st.restockAt.set(s.id, t);
            st.sold.set(s.id, sold + n);
        }
    }
    st.trained.set(a.id, need);
}

export function canExecuteStep(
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
    if ((a.minQp ?? 0) > qp) {
        return { ok: false, reason: `${a.id} requires ${a.minQp} QP (have ${qp})` };
    }
    for (const [sk, needLvl] of skillEntries(a.minLevel)) {
        const haveLvl = fastLevelForXp(xp[sk]);
        if (haveLvl < needLvl) {
            return { ok: false, reason: `${a.id} requires ${sk} ${needLvl} (have ${haveLvl})` };
        }
    }
    if (a.minCombat !== undefined) {
        const have = combatLevel(sk => xp[sk]);
        if (have < a.minCombat) return { ok: false, reason: `${a.id} requires combat ${a.minCombat} (have ${have})` };
    }
    // The coin cost is checked last: a missing quest, QP or level gate is the cause to report first.
    if (cost > coins && farmRate <= 0) {
        return { ok: false, reason: `${a.id} requires ${cost} coins (have ${Math.floor(coins)})` };
    }
    return { ok: true };
}

export function stepDemandAndGain(
    a: IronmanActivity,
    xp: Readonly<Record<Skill, number>>,
    mode: Mode,
    spare?: SpareState,
    trainXp?: number,
    trainedBy?: ReadonlyMap<string, number>,
): { rawWork: number; setup: number; gained: Partial<Record<Skill, number>>; spareOut: [string, number][]; trainXp: number } {
    let rawWork = a.ticks?.[mode] ?? 0;
    // `trainedBy`: each train step that ran and its train XP (CoinState.trained), for the row's suppliers.
    if (a.suppliedBy && trainedBy) rawWork = suppliedWork(rawWork, supplyMissChance(a, id => trainedBy.get(id)));
    let trained = 0;
    let setup = 0;
    const gained: Partial<Record<Skill, number>> = {};
    const spareOut: [string, number][] = [];

    if (a.train) {
        // `trainXp`: the XP stepCoins allows (trainNeed); without it, the XP up to toLevel.
        const need = trainXp ?? Math.max(0, XP_LEVELS[a.train.toLevel]! - xp[a.train.skill]);
        rawWork = need > 0 ? Math.ceil(need / a.train.xpPerTick[mode]) : 0;
        trained = need;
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

    return { rawWork, setup, gained, spareOut, trainXp: trained };
}

/** The relogs a step makes when it runs with `trainXp` XP of its train skill to gain (Activity.relogs). */
export function stepRelogs(a: IronmanActivity, mode: Mode, trainXp: number): number {
    const r = a.relogs;
    if (!r) return 0;
    return (r.count?.[mode] ?? 0) + (r.xpPerRelog && trainXp > 0 ? Math.ceil(trainXp / r.xpPerRelog) : 0);
}

/** Charged ticks for each tick of coin farming at `a` (its relogs per work tick x RELOG_PENALTY_TICKS). */
export function farmRelogTicks(a: IronmanActivity, mode: Mode): number {
    const per = a.relogs?.xpPerRelog && a.train ? a.train.xpPerTick[mode] / a.relogs.xpPerRelog : 0;
    return per * RELOG_PENALTY_TICKS;
}

/** The relogs of `farmed` farm ticks at `perTickCharge` charged ticks a tick, and their charge. */
export function farmRelogs(farmed: number, perTickCharge: number): { relogs: number; ticks: number } {
    const relogs = Math.round((farmed * perTickCharge) / RELOG_PENALTY_TICKS);
    return { relogs, ticks: relogs * RELOG_PENALTY_TICKS };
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
        const combat = p.minCombat !== undefined && combatLevel(sk => xpBefore[sk]) < p.minCombat && combatLevel(sk => xpAfter[sk]) >= p.minCombat;
        if (edge || level || quest || combat) out.push(p.id);
    }
    return out;
}

function computeBoardMetrics(
    target: ReturnType<typeof ironmanTarget>,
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

    for (const id of target.boards) {
        const finish = id === 'overall' ? overallFinish : id === 'questpoints' ? qpFinish : skillFinish[id as Skill];
        const projection = projectedBoardRank(snapshot.boards.get(id), finish, target === expanded ? publicBoardLevel(id) : undefined);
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
export interface SimState {
    xp: Record<Skill, number>;
    skillFinish: Record<Skill, number | null>;
    spareUnits: Map<string, number>;
    sold: Map<string, number>;
    trained: Map<string, number>;
    restockAt: Map<string, number>;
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
export interface SimCheckpoints {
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
    && (s.qpFinish === null || Number.isInteger(s.qpFinish)) && publicSkills.every(sk => s.skillFinish[sk] === null || Number.isInteger(s.skillFinish[sk]));
export const checkpointsOf = (order: readonly string[], states: readonly SimState[]): SimCheckpoints =>
    ({ order, states, whole: states.every(wholeTicks) });
function sameMap(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
}

export function simCheckpoints(
    order: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
): SimCheckpoints | undefined {
    const states: SimState[] = [];
    return trySimulate(order, byId, snapshot, mode, false, undefined, states).ok ? checkpointsOf(order, states) : undefined;
}

/**
 * A live account's own state after its first `at` rows (liveStartFromStatus): its skill XP, coins and law runes. A
 * run with it takes these in place of the simulated ones before row `at`, so the rows after it are priced from what the
 * account holds, not from a new account that played the same rows. A skill at 99 keeps the simulated finish tick, or
 * takes tick `at` when the simulation had not finished it.
 */
export interface LiveStart {
    at: number;
    xp: Partial<Record<Skill, number>>;
    coins: number;
    laws?: number;
}

export function trySimulate(
    orderedIds: readonly string[],
    byId: ReadonlyMap<string, IronmanActivity>,
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    annotate = false,
    from?: SimCheckpoints,
    record?: SimState[],
    live?: LiveStart,
): { ok: true; result: IronmanScheduleResult } | { ok: false; reason: string } {
    const all = annotate ? [...byId.values()] : [];
    const target = ironmanTarget(byId);
    const { skills, maxQp } = target;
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
    let coins = s0 ? s0.coins : START_COINS;
    const coinState: CoinState = s0 ? { sold: new Map(s0.sold), trained: new Map(s0.trained), restockAt: new Map(s0.restockAt) } : newCoinState();
    const farm: { rate: number; place?: string } = s0 ? { rate: s0.farmRate, place: s0.farmPlace } : { rate: 0 };
    // The farm step relogs as it farms. Only a farm step sets farm.rate, so its rate names it.
    const farmCharge = new Map<number, number>();
    for (const f of byId.values()) if (f.coins?.farm && farmRateOf(f.coins) > 0) farmCharge.set(farmRateOf(f.coins), farmRelogTicks(f, mode));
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
        sold: new Map(coinState.sold), trained: new Map(coinState.trained), restockAt: new Map(coinState.restockAt),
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
        for (const sk of skills) if (xp[sk] !== b.xp[sk] || (skillFinish[sk] === null) !== (b.skillFinish[sk] === null)) return false;
        if (coinState.restockAt.size !== b.restockAt.size) return false;
        for (const [id, at] of coinState.restockAt) if (b.restockAt.get(id) !== at - shift) return false;
        return sameMap(spare.units, b.spareUnits) && sameMap(coinState.sold, b.sold) && sameMap(coinState.trained, b.trained);
    };
    let joined: SimState | undefined;
    const applyLive = (l: LiveStart) => {
        for (const sk of skills) {
            const v = l.xp[sk];
            if (v === undefined) continue;
            xp[sk] = v;
            skillFinish[sk] = v >= XP99 ? (skillFinish[sk] ?? t) : null;
        }
        coins = l.coins;
        if (l.laws !== undefined) laws = l.laws;
    };

    for (let k = k0; k < n; k++) {
        if (live && k === live.at) applyLive(live);
        if (tail && k > kEnd && joins(tail.states[k]!)) { joined = tail.states[k]!; break; }
        if (record) record.push(save());
        const id = orderedIds[k]!;
        const a = byId.get(id);
        if (!a) return { ok: false, reason: `Unknown activity id ${id}` };
        if (done.has(id)) return { ok: false, reason: `Duplicate activity id ${id}` };

        restockShelves(a, coinState, t);
        const stepCoin = stepCoins(a, xp, coinState);
        const gate = canExecuteStep(a, done, xp, qp, coins, farm.rate, stepCoin.cost);
        if (!gate.ok) return gate;
        recordCoins(a, xp, coinState, stepCoin.units, t);
        let coinFarmTicks = 0;
        let relogs = 0;
        const shortfall = stepCoin.cost - coins;
        if (shortfall > 0) {
            const farmed = Math.ceil(shortfall / farm.rate);
            const farmRelog = farmRelogs(farmed, farmCharge.get(farm.rate) ?? 0);
            relogs += farmRelog.relogs;
            // The walk to the farm counts in the farm ticks, so the travel legs stay the steps' own moves.
            coinFarmTicks = farmed + farmRelog.ticks + (farm.place && currentPlace && currentPlace !== farm.place ? walk(currentPlace, farm.place).ticks : 0);
            if (farm.place) currentPlace = farm.place;
            t += coinFarmTicks;
            coins += farmed * farm.rate;
        }
        coins -= stepCoin.cost;

        const { rawWork, setup, gained, spareOut, trainXp } = stepDemandAndGain(a, xp, mode, spare, stepCoin.need, coinState.trained);
        for (const [sk, v] of Object.entries(stepCoin.gives) as [Skill, number][]) gained[sk] = (gained[sk] ?? 0) + v;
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
        // Coins per tick follow the step's actions (its uncalibrated ticks); the clock follows the measured work.
        const actionTicks = workTicks;
        workTicks = calibratedWork(a, mode, workTicks, id => done.has(id));

        const hasForeground = workTicks > 0 || (a.qp ?? 0) > 0;
        const needsMove = a.place && currentPlace && a.place !== currentPlace && hasForeground;
        let travelTicks = 0;
        if (needsMove) {
            const walked = walk(currentPlace!, a.place!);
            const early = qp < maxQp;
            const canCast = laws > 0 && levelForXp(xp.magic) >= (early ? EARLY_TELEPORT_MAGIC_LEVEL : TELEPORT_MAGIC_LEVEL);
            const tele = canCast ? regionTravel(currentPlace!, a.place!, mode, true, undefined, early) : walked;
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
        if (a.place && hasForeground) currentPlace = a.endPlace ?? a.place;
        const ownRelogs = hasForeground ? stepRelogs(a, mode, trainXp) : 0;
        relogs += ownRelogs;
        t += ownRelogs * RELOG_PENALTY_TICKS;

        const start = t;
        const end = start + workTicks, lateTicks = a.lateTicks ?? 0;
        t = end + lateTicks;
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
        if (qpBefore < maxQp && qp >= maxQp && qpFinish === null) {
            qpFinish = end;
            completedQpHere = true;
        }
        if (qpDelta > 0 && qpBefore < maxQp) feeds.push('questpoints');
        const unlocks = annotate
            ? unlockedBy(a, all.filter(p => !done.has(p.id)), xpBefore, xp, qpBefore, qp)
            : [];

        coins += stepCoin.gain + (a.coins?.perTick ?? 0) * actionTicks;
        if (a.coins?.farm && farmRateOf(a.coins) > 0) { farm.rate = farmRateOf(a.coins); farm.place = a.place; }
        laws = lawsAfter(laws, a);
        done.add(id);
        if (levelQuestIds().has(id)) walkM = walkMatrix(done);
        const placed: Omit<PlacedIronmanStep, 'downstreamBoards'> = {
            id: a.id,
            label: a.label,
            kind: a.kind,
            place: a.place,
            start,
            end: t,
            workTicks: workTicks + lateTicks,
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
            relogs,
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
        for (const sk of skills) {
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

    const overallFinish = skills.every(sk => skillFinish[sk] !== null)
        ? Math.max(...skills.map(sk => skillFinish[sk]!))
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

    const metrics = computeBoardMetrics(target, skillFinish, overallFinish, qpFinish, snapshot);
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

/**
 * One quest that another row plays in an order that plays the quests of no open skill late (questsLate). Legends'
 * Quest needs 107 Quest Points, so the rows before it hold the quests with the most points a tick, and a quest that
 * trains no open skill waits: Romeo & Juliet gives 5 points in about 360 ticks, Throne of Miscellania 1 in about 1,200
 * (whole-route practice run 51630491033). Nature Spirit, In Search of the Myreque and Haunted Mine give 6 points in about
 * 3,600 ticks with their kit and meals. Ernest the Chicken and Black Knight's Fortress give 7 in about 1,000. `first`: the quest opens its new row.
 */
export interface QuestMove { quest: string; qp: number; ticks: number; from: string; to: string; first?: true; /** The XP that moves with the quest. */ xp?: Partial<Record<Skill, number>> }
export const SKILLS_FIRST_MOVES: readonly QuestMove[] = [
    // Family Crest ends in Varrock and Priest in Peril starts there.
    { quest: 'Romeo & Juliet', qp: 5, ticks: 360, from: 'qp-free-late', to: 'family-crest' },
    // Rune Mysteries ends at the Wizards' Tower, beside Draynor Manor.
    { quest: 'Ernest the Chicken', qp: 4, ticks: 570, from: 'qp-free-late', to: 'rune-mysteries' },
    { quest: "Black Knight's Fortress", qp: 3, ticks: 430, from: 'qp-early-late', to: 'rune-mysteries' },
    { quest: 'Nature Spirit', qp: 2, ticks: 1_100, from: 'qp-morytania-chain', to: 'qp-fenkenstrain', first: true },
    { quest: 'In Search of the Myreque', qp: 2, ticks: 1_000, from: 'qp-morytania-chain', to: 'qp-fenkenstrain', first: true },
    { quest: 'Haunted Mine', qp: 2, ticks: 1_500, from: 'qp-morytania-chain', to: 'qp-fenkenstrain', first: true },
    { quest: 'Throne of Miscellania', qp: 1, ticks: 1_200, from: 'qp-frem-ikov-misc', to: 'qp-mid-late' },
];

/**
 * A change of rows that one account's order plays (ironman-seeds.json `cuts`). An order without cuts keeps every row, so a
 * new cut leaves the runs in play as they are. scripts/ironman-live-run/plan-stages.ts CUT_ROWS has the steps of each cut.
 * The quests that a cut moves to qp-mid-late open it, in the order of the cuts: Tai Bwo Wannai Trio in that row ends with a
 * staff in the hand when the pack holds no blade, and Horror from the Deep and the wolves of Big Chompy Bird Hunting need one
 * (hosted runs 51764164067 and 51764167670). Throne of Miscellania closes the row: with 1,920 coins in the pack and the bank
 * it spends them all on flowers, and Big Chompy Bird Hunting then has none for its feathers (stop tests of run 51782009217).
 */
export interface OrderCut {
    /** Quests that another row plays. They stand before the SKILLS_FIRST_MOVES of the same row and replace a move of the same quest. */
    moves?: readonly QuestMove[];
    /** The planner rows that the cut changes, after the moves. */
    rows?: Readonly<Record<string, (row: IronmanActivity) => IronmanActivity>>;
}
/** The Ranged XP of the root hunt of Temple of Ikov with a magic shortbow: about 116 hobgoblins and ice spiders shot
 *  instead of cut (frem-ikov-misc-prep.ts). The hunt shoots when arrows-own stands before qp-frem-ikov-misc. */
export const BOW_HUNT_RANGED_XP = 351_000;
/** The XP that the Fremennik Trials give in each of ten skills (quest_viking.rs2). Agility alone is below 99 by then. */
export const TRIALS_XP = 70_310;
/** The XP of Horror from the Deep in Ranged, Magic and Strength (quest_horror.rs2), and the ticks of 72 High Alchemy casts
 *  (1,625 XP, 5 ticks) for the Magic part. */
export const HORROR_XP = 116_550;
const HORROR_ALCH_TICKS = 360;
/** The way from Lundail's hut to the Wilderness Agility course and four laps of it. Five laps took 475, 510 and 501 ticks
 *  (extra:lundail-wild-laps against extra:lundail-laws-pack-coins, hosted run 51763087306), and a lap takes 66. */
const WILD_LAPS_TICKS = 430;
/** The bars and tips that `small-reserve` does not make: 73 fewer bars at 11.8 ticks and 43 fewer bars of tips at 4.3,
 *  less 17 more platebodies at 8.8 for the XP (planSmithFurnaceLoop from 573,122 XP). From a lower start the row takes 1,745,
 *  1,789 and 2,303 ticks less (extra:smith-small-reserve against extra:smith-steel-kit-off, hosted run 51766232902). */
const SMALL_RESERVE_TICKS = 950;
/** One lap of the Wilderness course, with its falls. */
const WILD_LAP_TICKS = 67;
/** One skill pick of Irena (irena.rs2 irena_xpreward). */
const TOURIST_TRAP_PICK_XP = 116_250;
/** The planner restocks Lundail's natures from the Superheat row on, one in 300 ticks, and that row is now shorter. A run
 *  has the full shelf at the alch row (248 natures bought), because lundail-runes bought the natures of the Superheat row. */
const SHORT_ROW_CASTS = 20;
/** The gnome course from level 1 to 25 inside The Grand Tree, with its way in and out: 1,740, 1,655 and 1,718 ticks against
 *  1,498, 1,577 and 1,553 (extra:sweep-grandtree-course-laps against extra:sweep-grandtree-course, hosted run 51776904956). */
const GNOME_25_TICKS = 162;
/** The strings of the 474 willow longbows from Fletching 40 to 99 (1,037.5 XP for the cut and for the string), and the 2 that the willow row leaves. */
export const ALL_BOW_STRINGS = 476;
/** 128 more strings at the Gnome Stronghold: 3,531, 3,546 and 3,549 ticks for 476 (hosted runs 51776887548 and 51776897765)
 *  against 2,580 for 348. At Seers' Village extra:flax-bowstrings-476 takes 961, 964 and 964 more than
 *  extra:flax-bowstrings-348 (hosted run 51771335400). And the pace of the willow row with a string for each bow. */
const ALL_STRINGS_TICKS = 960, ALL_STRINGS_WILLOW_PACE = 1.27;
/** The Lumbridge and Varrock Teleports of the ring trip and the anvil walk (extra:smith-forging-teleport against
 *  extra:smith-forging-walk, hosted run 51275484044). */
const FORGING_LAWS_TICKS = 279;
/** The steel for 38 nails and a warhammer in the Superheat row: 710, 306 and 33 ticks (extra:smith-steel-kit against
 *  extra:smith-steel-kit-off, hosted run 51735232701, seeds 7, 8, 9). */
const STEEL_KIT_TICKS = 350;
export interface LateQuest { /** The worker's key (quest/chain.ts). */ quest: string; qp: number; ticks: number; xp: Partial<Record<Skill, number>>; /** The planner rows and the levels that its script asks for. */ requires?: readonly string[]; minLevel?: Partial<Record<Skill, number>> }
/** Quests that no planner row has. The cut of this name plays one at the end of lateQuestRow, and only an account order with the cut has its points.
 *  They come after 99 in the skills that they train, so their points move the Quest Points board alone. */
export const LATE_QUESTS: Readonly<Record<string, LateQuest>> = {
    // From Varrock to the reward and out of Tirannwn: 1,760, 1,775 and 1,753 ticks (extra:roving-full, hosted run 52660643578, seeds 7, 8, 9).
    'roving-elves': { quest: 'roving', qp: 1, ticks: 1_763, xp: { strength: 250_000 }, requires: ['regicide', 'waterfall'], minLevel: { agility: 56 } },
    // From Varrock to the rune pickaxe and back to Camelot: 2,719, 2,783 and 2,836 ticks (extra:dwarfrock-full, hosted run 52660643578, seeds 7, 8, 9).
    'between-a-rock': { quest: 'dwarfrock', qp: 2, ticks: 2_779, xp: { defence: 125_000, mining: 125_000, smithing: 125_000 } },
    // From the shore of Karamja to Ali Morrisane: 936, 993 and 1,057 ticks (extra:feud-full, hosted run 52650142009, seeds 7, 8, 9).
    // Its Thieving XP saves 573 ticks of thieve-knights. Before Thieving 99 the rest would cost each open board.
    'the-feud': { quest: 'feud', qp: 1, ticks: 993, xp: { thieving: 375_000 }, minLevel: { thieving: 30 } },
    // From the shore of Karamja to the last word at Uzer: 904, 904 and 902 ticks (extra:golem-full, hosted run 52639755898).
    'the-golem': { quest: 'golem', qp: 1, ticks: 904, xp: { crafting: 25_000, thieving: 25_000 }, minLevel: { crafting: 20, thieving: 25 } },
    // From Fenkenstrain's castle to the reward with the kit from the shops and fields: 2,268, 2,341 and 2,376 ticks (extra:ahoy-gather, hosted run 52651242720).
    'ghosts-ahoy': { quest: 'ahoy', qp: 2, ticks: 2_330, xp: { prayer: 60_000, agility: 2_250 } },
    // From Catherby to the reward, the kit from the shop and the spawn included: 1,919, 1,927 and 1,910 ticks (extra:mdaughter-gather, hosted run 52655670847).
    'mountain-daughter': { quest: 'mdaughter', qp: 2, ticks: 1_919, xp: { prayer: 50_000, attack: 25_000 } },
    // The coins, the goods of plan-stages.ts TREASURE_GOODS and the quest: 10,603, 10,687, 10,625, 12,767, 11,039 and 10,744 ticks
    // (extra:treasure-row, hosted runs 52680116564, 52680468512, 52679678856, 52680812073, 52681149010 and 52681497040, seeds 7 to 12).
    'desert-treasure': { quest: 'treasure', qp: 3, ticks: 10_716, xp: { magic: 500_172, thieving: 3_750 } },
};
/** The Quest Points of One Small Favour, which the cut favour-runecraft plays. */
const FAVOUR_POINTS = 2;
/** The points above SCORED_QUEST_POINTS of the quests that `cuts` name. */
export const lateQuestPoints = (cuts: readonly string[]): number => cuts.reduce((sum, cut) => sum + (LATE_QUESTS[cut]?.qp ?? 0) + (cut === 'favour-runecraft' ? FAVOUR_POINTS : 0), 0);
/** The number of those quests. */
export const lateQuestCount = (cuts: readonly string[]): number => cuts.filter(cut => cut === 'favour-runecraft' || Object.hasOwn(LATE_QUESTS, cut)).length;
const setup = (ticks: number) => (row: IronmanActivity): IronmanActivity => {
    const { floor, realistic, ...rest } = row.setupTicks!;
    return { ...row, setupTicks: { ...rest, floor: Math.max(0, floor + ticks), realistic: Math.max(0, realistic + ticks) } };
};
const work = (ticks: number) => (row: IronmanActivity): IronmanActivity => {
    const { floor, realistic, ...rest } = row.ticks!;
    return { ...row, ticks: { ...rest, floor: floor + ticks, realistic: realistic + ticks } };
};
const moreXp = (skill: Skill, xp: number) => (row: IronmanActivity): IronmanActivity => ({ ...row, xp: { ...row.xp, [skill]: (row.xp?.[skill] ?? 0) + xp } });
/** A quest that no planner row has, played at the end of this row. */
const addQuest = ({ qp, ticks, xp, requires = [], minLevel = {} }: LateQuest) => (row: IronmanActivity): IronmanActivity =>
    (Object.entries(xp) as [Skill, number][]).reduce<IronmanActivity>((r, [skill, n]) => moreXp(skill, n)(r), {
        ...row, lateTicks: (row.lateTicks ?? 0) + ticks, qp: (row.qp ?? 0) + qp, extraQp: (row.extraQp ?? 0) + qp, requires: [...new Set([...row.requires ?? [], ...requires])],
        minLevel: (Object.entries(minLevel) as [Skill, number][]).reduce((least, [skill, n]) => ({ ...least, [skill]: Math.max(least[skill] ?? 1, n) }), row.minLevel ?? {}),
    });
const skillsOf = (skills: readonly Skill[], xp: number): Partial<Record<Skill, number>> => Object.fromEntries(skills.map(s => [s, xp]));
/** The row fish-3t-shilo at the Lumbridge river. The Shilo proof and its calibration do not count for it. */
const riverFish = ({ strict: _strict, calibration: _calibration, ...row }: IronmanActivity): IronmanActivity => ({
    ...row,
    label: 'Loop C2: 3-Tick Fly Fishing and fires of its own at the Lumbridge river -> Fishing 99 and Cooking 99',
    place: 'lumbridge', minLevel: { fishing: 20, cooking: 25 }, requires: ['sea-slug'],
    coins: { cost: 4612, source: 'extra:river-order-kit at seeds 7, 8 and 9: 20,708 coins before the kit and 16,296 after it, for the two boats to Port Sarim (60), the fly fishing rod and 596 feathers at Gerrant (hosted run 51752929176), and 200 for the steel axe of Bob (hosted run 52640624325)' },
    train: {
        skill: 'fishing', toLevel: 99, side: { cooking: 1.2101 },
        xpPerTick: {
            floor: 204.72, realistic: 203.05, evidence: 'MEASURED',
            source: "extra:river-order-kit, hosted lockstep run 52640624325: the fish step takes 4,096, 4,183 and 4,090 ticks at seeds 7, 8 and 9 from the Wizards' Tower, for 819,083 Fishing XP (74 to 99) and Cooking 30 to 99. Rate = train XP / (step ticks - 89 ticks of travel from Draynor to Lumbridge); realistic the pooled seeds, floor the best seed.",
        },
    },
    setupTicks: {
        floor: 30, realistic: 31, evidence: 'MEASURED',
        source: 'The kit on the way to Imp Catcher (hosted runs 52640624325 and 52641524760): the kit step and the Imp Catcher step of extra:river-order-kit take 384, 387 and 384 ticks, the Imp Catcher step of extra:river-order-plain 354, 355 and 354.',
    },
    evidence: 'MEASURED',
    source: 'extra:fish-cook-lumbridge-fire 4,125/4,127/4,130 ticks against extra:fish-cook-shilo-fire 4,265/4,135/4,283 at seeds 7/8/9 (hosted run 52640624325)',
});
/** A quest of qp-early-late that gives its points before Legends' Quest, for the points of the quests that wait. */
const early = (quest: string, qp: number, ticks: number, to: string): OrderCut => ({ moves: [{ quest, qp, ticks, from: 'qp-early-late', to }] });
/** The coins of plan-stages.ts EARLY_LUNDAIL_BUY from a full shelf, less the runes of the tutorial. */
const EARLY_LUNDAIL_COINS = 14_054;
/** The coins of the 56 laws that plan-stages.ts TUTAB_CUT_LUNDAIL_LAWS takes off that buy, from a full shelf. */
const TUTAB_LAWS_LUNDAIL_COINS = 6_619;
/** The coins of the 95 laws that Monkey Madness then buys at Tutab, with 14 left at its start (mm-helpers.ts tutabLawPlan). */
export const TUTAB_LAWS_MM_COINS = 5_624;
/** Raw sardines from Gerrant for Cooking 1 -> 15 on the river fire before trout and salmon (cook-late: pooled 9-seed delta +41 t on fish-3t-shilo across runs 52277427238/52277432963, 52281247341/52281252473, and 52284935581/52284940779). */
const COOK_LATE_SARDINE_TICKS = 41, COOK_LATE_SARDINE_COINS = 180;
/** extra:mortton-ectofuntus-before against -none (hosted run 52622729978): 461, 453 and 458 ticks more at seeds 7, 8 and 9. */
const ECTO_TICKS = 460, ECTO_PRAYER_XP = 8 * (7_200 - 1_800);
/** The Slayer row with a dragon scimitar and no dagger against the dagger: 64,007 and 74,460 ticks at one mix of monsters
 *  (extra:slayer-row-lamps-runecraft and -scimitar, hosted runs 52645672342, 52652468642 and 52657721232). The trip to Daga takes
 *  364 and 415 ticks from East Ardougne to the Camelot bank (extra:atoll-scimitar and extra:slayer-row-buys-scimitar, run 52661987857). */
const SCIMITAR_PACE = 74_460 / 64_007, SCIMITAR_TRIP_TICKS = 390;
/** The 102,000 coins of the scimitar (mm-helpers.ts DRAGON_SCIMITAR_COINS) less the 30,500 of the dagger, and 2,250 for air runes (plan-row-live.ts SCIMITAR_AIR_COINS). */
export const SCIMITAR_EXTRA_COINS = 73_750;
/** Pirate's Treasure, Goblin Diplomacy, Ernest the Chicken and Black Knight's Fortress, which the row of Rune Mysteries leaves out. */
const SLAY_LATE_QUEST_TICKS = 2_270;
/** Lost City from Draynor after Monkey Madness (ESTIMATE). */
const LOST_CITY_TICKS = 900;
export const ORDER_CUTS: Readonly<Record<string, OrderCut>> = {
    // A dragon scimitar from Ape Atoll for the Slayer row in place of the dragon dagger: 71,500 coins more, and 2,250 for the 250 air runes of the grind.
    'slayer-scimitar': {
        rows: {
            'slayer-99': row => {
                const { xpPerTick, ...train } = row.train!, { floor, realistic, ...rest } = xpPerTick;
                return { ...row, setupTicks: { floor: SCIMITAR_TRIP_TICKS, realistic: SCIMITAR_TRIP_TICKS, evidence: 'MEASURED', source: 'hosted run 52661987857: 364 and 415 ticks' }, coins: { ...row.coins!, cost: (row.coins!.cost ?? 0) + SCIMITAR_EXTRA_COINS },
                    train: { ...train, xpPerTick: { ...rest, floor: floor * SCIMITAR_PACE, realistic: realistic * SCIMITAR_PACE } } };
            },
        },
    },
    // The bow hunt before the blue dragon camp, and a camp that ends at Ranged 99: 17 dragons instead of 50.
    'camp-99': { rows: { 'qp-frem-ikov-misc': moreXp('ranged', BOW_HUNT_RANGED_XP) } },
    // The Wilderness bone yard gives the Prayer XP that the shorter camp leaves, and Legends' Quest keeps its Herblore pick.
    'bone-yard': {},
    // Eight dragon bones of the camp at the Ectofuntus, in the Morytania chain: 7,200 Prayer XP each instead of 1,800.
    'ecto-bones': { rows: { 'qp-morytania-chain': row => work(ECTO_TICKS)(moreXp('prayer', ECTO_PRAYER_XP)(row)) } },
    // Three baby dragons give the Ranged XP after the bones of the camp (extra:ranged-dragons-whole-babies).
    'camp-babies': {},
    // The hunts pick up the herbs that a later quest of the order takes (HERB_RESERVE). It changes no kill and no travel.
    'quest-herbs': {},
    // The Lundail trip before Imp Catcher, with the runes of the Smithing rows. It needs no Magic: the rows after it cast.
    'early-lundail': { rows: { 'lundail-runes': ({ minLevel: { magic, ...minLevel } = {}, ...row }) => ({ ...row, minLevel, coins: { ...row.coins!, cost: EARLY_LUNDAIL_COINS } }) } },
    // The nails and the axe from the mine under the Grand Tree in place of the Mining Guild.
    'gnome-mine': {},
    // An account for the Ranged board alone: Hazeel Cult pays the arrows, the cows give Hitpoints 43, and the rock crabs give the rest (extra:iron-ranged-crabs-full-def30-cows).
    'ranged-board': { rows: {
        // The row after the crabs. The job of the account ends before it.
        'knight-coins': ({ coins: _, minLevel: _levels, ...row }) => ({ ...row, requires: [] }),
        waterfall: ({ coins: _, minLevel: _levels, ...row }) => row,
        'ranged-dragons': ({ minLevel: _levels, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], train: { ...row.train!, xpPerTick: { ...row.train!.xpPerTick, floor: 125, realistic: 115 } } }),
    } },
    // An account for the Attack board alone: Fight Arena comes last, because its fights end at the XP that its reward lacks.
    'attack-board': { rows: {
        waterfall: ({ coins: _, minLevel: _levels, ...row }) => row,
        'fight-arena': row => ({ ...row, xp: { ...row.xp, attack: 352_000 } }),
    } },
    // An account for the Thieving board alone: one script from the tutorial to Thieving 99 (extra:iron-thief-route).
    'thieving-board': { rows: {
        'thieve-knights': ({ minLevel: _levels, calibration: _calibration, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], coins: { ...row.coins!, cost: 0 }, train: { ...row.train!, xpPerTick: { ...row.train!.xpPerTick, floor: 460, realistic: 420 } } }),
    } },
    // An account for the Defence board alone: Attack and Strength from Waterfall Quest, then the rock crabs north of Rellekka to
    // level 99 (scripts/iron-crabs.ts).
    'defence-board': { rows: {
        waterfall: ({ coins: _, minLevel: _levels, ...row }) => ({ ...row, xp: { ...row.xp, defence: 1_000_000 } }),
        'merlins-crystal': ({ coins: _, minLevel: _levels, ...row }) => row,
        'holy-grail': ({ coins: _, minLevel: _levels, ...row }) => row,
        'pray-finish': row => ({ ...row, requires: ['holy-grail'] }),
    } },
    // An account for the Strength board alone: Attack and Strength from Waterfall Quest, then the rock crabs north of Rellekka to
    // level 99 (scripts/iron-crabs.ts).
    'strength-board': { rows: {
        waterfall: ({ coins: _, minLevel: _levels, ...row }) => ({ ...row, xp: { ...row.xp, strength: 1_000_000 } }),
        'merlins-crystal': ({ coins: _, minLevel: _levels, ...row }) => row,
        'holy-grail': ({ coins: _, minLevel: _levels, ...row }) => row,
        'pray-finish': row => ({ ...row, requires: ['holy-grail'] }),
    } },
    // An account for the Prayer board alone: The Restless Ghost, Waterfall Quest, Merlin's Crystal and Holy Grail pay for their
    // own kit, and the bone yard gives the rest (extra:solo-prayer-yard).
    'prayer-board': { rows: {
        waterfall: ({ coins: _, minLevel: _levels, ...row }) => row,
        'merlins-crystal': ({ coins: _, minLevel: _levels, ...row }) => row,
        'holy-grail': ({ coins: _, minLevel: _levels, ...row }) => row,
        'pray-finish': row => ({ ...row, requires: ['holy-grail'], train: { ...row.train!, xpPerTick: { ...row.train!.xpPerTick, floor: 31, realistic: 31 } } }),
    } },
    // An account for the Cooking board alone: one script from the tutorial to Cooking 99 (scripts/ironman-cooking-specialist.ts).
    'cooking-board': { rows: {
        'cook-catherby': ({ coins: _, calibration: _calibration, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], train: { ...row.train!, xpPerTick: { ...row.train!.xpPerTick, floor: 167, realistic: 160 } } }),
    } },
    // An account for the Fishing board alone: one script from the tutorial to Fishing 99 (extra:specialist-iron-fishing).
    'fishing-board': { rows: {
        'fish-3t-shilo': ({ minLevel: _levels, coins: _coins, calibration: _calibration, strict: _strict, setupTicks: _setup, train, ...row }) => ({
            ...row, requires: [], train: { skill: 'fishing', toLevel: 99, xpPerTick: { ...train!.xpPerTick, floor: 303, realistic: 293 } },
        }),
    } },
    // An account for the Magic board alone: the knights pay for Curse from 1 to 99 (extra:specialist-iron-magic).
    'magic-board': { rows: {
        'magic-curse-99': ({ minLevel: _levels, coins: _coins, calibration: _calibration, strict: _strict, setupTicks: _setup, train, ...row }) => ({
            ...row, requires: [], train: { skill: 'magic', toLevel: 99, xpPerTick: { ...train!.xpPerTick, floor: 76, realistic: 72 } },
        }),
    } },
    // An account for the Mining board alone: one script from the tutorial to Mining 99 (extra:iron-mining-solo).
    'mining-board': { rows: {
        'mine-zoo-iron': ({ minLevel: _levels, coins: _coins, calibration: _calibration, strict: _strict, setupTicks: _setup, train, ...row }) => ({
            ...row, requires: [], train: { skill: 'mining', toLevel: 99, xpPerTick: { ...train!.xpPerTick, floor: 254, realistic: 250 } },
        }),
    } },
    // An account for the Smithing board alone: the two lamps of One Small Favour and its weather vane in place of the iron
    // (plan-stages.ts smith-lamps). The rate is the XP that is left after the two desert picks over the ticks of the row.
    'smith-lamps': { rows: {
        'smith-iron-furnace': ({ setupTicks: _setup, ...row }) => ({ ...row, train: { ...row.train!, xpPerTick: { floor: 40, realistic: 38, evidence: 'ESTIMATE',
            source: 'extra:favour-iron-smith (hosted run 52912554287): 4,957 to 6,380 ticks for the quest, and about 6,000 on paper for the quests that open it' } } }),
    } },
    // An account for the Runecraft board alone (plan-stages.ts rune-board). The rate is the XP over the ticks of the row with its quests.
    'rune-board': { rows: {
        'rune-mysteries': row => ({ ...row, qp: 1, ticks: { ...row.ticks!, floor: 460, realistic: 500 } }),
        'family-crest': row => work(SLAY_LATE_QUEST_TICKS)({ ...row, qp: (row.qp ?? 0) + 14 }),
        'shilo-village': ({ minLevel: { agility: _, crafting: _own, ...minLevel } = {}, ...row }) => work(1_050)(moreXp('agility', xpForLevel(36))({ ...row, minLevel })),
        // Level 21 guards against an account with Defence 1 and food.
        'body-talisman': ({ minLevel: _, ...row }) => row,
        'rc-fire-yanille': ({ minLevel: _, ...row }) => ({
            ...row, requires: ['rune-mysteries', 'rune-pickaxe', 'body-talisman', 'plague-city', 'shilo-village', 'knights-sword'],
            train: { ...row.train!, xpPerTick: { floor: 34, realistic: 33, evidence: 'ESTIMATE', source: 'extra:rc-row (hosted run 52634466204) with 2,000 ticks for the troll quests, 1,000 for Magic 51 and 3,000 for low levels' } },
        }),
    } },
    // An account for the Slayer board alone: the quests that open One Small Favour, Monkey Madness and Lost City, then Slayer.
    // The river gives the food, so the row needs no Cooking 99.
    'slay-board': { rows: {
        'rune-mysteries': row => ({ ...row, qp: 1, ticks: { ...row.ticks!, floor: 460, realistic: 500 } }),
        'family-crest': row => work(SLAY_LATE_QUEST_TICKS)({ ...row, qp: (row.qp ?? 0) + 14 }),
        'slayer-99': row => ({ ...setup(LOST_CITY_TICKS)(row), requires: ['monkey-madness', 'shilo-village', 'knights-sword', 'rune-mysteries', 'wc-36-unlock', 'lundail-runes'] }),
    } },
    // An account for the Herblore board alone (plan-stages.ts herb-board): Druidic Ritual, Jungle Potion, then the wall.
    'herb-board': { rows: {
        'herb-druids': row => ({ ...row, requires: ['druidic-ritual'], setupTicks: { floor: 700, realistic: 900, evidence: 'ESTIMATE', source: 'Jungle Potion with the boat; the wall gives 62.3 XP a tick to a new account (hosted run 52924703032)' } }),
    } },
    // An account for the Woodcutting board alone (plan-stages.ts wood-board): the first row takes it from level 1 to 99, and it sells
    // bows for its axe. The rate is the XP over the ticks of the row.
    'wood-board': { rows: {
        'wc-3t-draynor': ({ coins: _, minLevel: _levels, strict: _strict, ...row }) => ({ ...row, requires: [], train: { skill: 'woodcutting', toLevel: 99, xpPerTick: {
            floor: 210, realistic: 205, evidence: 'ESTIMATE', source: 'extra:iron-woodcutting-solo' } } }),
    } },
    // An account for the Fletching board alone (plan-stages.ts fletch-board): the first row takes it from level 1 to 99 on oak longbows
    // cut beside the trees. The rate is the XP over the ticks of the row.
    'fletch-board': { rows: {
        'fletch-10-unlock': ({ coins: _, minLevel: _levels, calibration: _calibration, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], train: { skill: 'fletching', toLevel: 99, xpPerTick: {
            floor: 110, realistic: 100, evidence: 'ESTIMATE', source: 'extra:iron-fletching-solo' } } }),
    } },
    // An account for the Crafting board alone (plan-stages.ts craft-board): the first row takes it from level 1 to 99 with Sheep Shearer and
    // the emeralds of the gem trader. The rate is the XP over the ticks of the row.
    'craft-board': { rows: {
        'craft-flax': ({ coins: _, calibration: _calibration, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], train: { skill: 'crafting', toLevel: 99, xpPerTick: {
            floor: 1_050, realistic: 1_000, evidence: 'ESTIMATE', source: 'extra:iron-crafting-gems' } } }),
    } },
    // An account for the Firemaking board alone (plan-stages.ts fire-board): the first row takes it from level 1 to 99 on the logs
    // that lie in Lumbridge castle. The rate is the XP over the ticks of the row.
    'fire-board': { rows: {
        'fm-30-unlock': ({ coins: _, minLevel: _levels, calibration: _calibration, strict: _strict, setupTicks: _setup, ...row }) => ({ ...row, requires: [], train: { skill: 'firemaking', toLevel: 99, xpPerTick: {
            floor: 170, realistic: 160, evidence: 'ESTIMATE', source: 'extra:iron-firemaking-solo' } } }),
    } },
    // An account for the Agility board alone (plan-stages.ts agility-board): the start stage takes it from level 1 to 99, so no
    // row changes.
    'agility-board': {},
    // 38 laws at Lundail, and those of the later rows from Tutab inside Monkey Madness.
    'tutab-laws': { rows: { 'lundail-runes': row => ({ ...row, coins: { ...row.coins!, cost: Math.max(0, (row.coins!.cost ?? 0) - TUTAB_LAWS_LUNDAIL_COINS) } }),
        'monkey-madness': row => ({ ...row, coins: { ...row.coins!, cost: (row.coins!.cost ?? 0) + TUTAB_LAWS_MM_COINS } }) } },
    // The first rows take the kit of the later ones on their way.
    'first-quests-carry': {},
    // The Fremennik Trials wait for Throne of Miscellania, the one row that needs them. Laps of the Wilderness course on
    // the way from Lundail give the Agility XP in about an eighth of the ticks.
    'trials-late': {
        moves: [
            { quest: 'The Fremennik Trials', qp: 3, ticks: 3_150, from: 'qp-frem-ikov-misc', to: 'qp-mid-late', first: true,
                xp: skillsOf(['attack', 'defence', 'strength', 'hitpoints', 'woodcutting', 'fletching', 'fishing', 'crafting', 'agility', 'thieving'], TRIALS_XP) },
            { quest: 'Throne of Miscellania', qp: 1, ticks: 1_200, from: 'qp-frem-ikov-misc', to: 'qp-mid-late' },
        ],
        rows: { 'magic-alch-lundail': row => setup(WILD_LAPS_TICKS)(moreXp('agility', TRIALS_XP)(row)) },
    },
    // Horror from the Deep takes Gunnjorn's key inside the Barbarian Outpost, whose gate needs the Barcrawl of Scorpion
    // Catcher, so both wait. The alch row casts for the Magic XP of Horror, and the bow hunt and the camp give the Ranged XP.
    'horror-scorpion-late': {
        moves: [
            { quest: 'Scorpion Catcher', qp: 1, ticks: 2_125, from: 'qp-mid-skilling', to: 'qp-mid-late', first: true, xp: { strength: 165_625 } },
            { quest: 'Horror from the Deep', qp: 2, ticks: 985, from: 'qp-frem-ikov-misc', to: 'qp-mid-late', first: true, xp: skillsOf(['ranged', 'magic', 'strength'], HORROR_XP) },
        ],
        rows: { 'magic-alch-lundail': row => setup(HORROR_ALCH_TICKS)(moreXp('magic', HORROR_XP)(row)) },
    },
    // Big Chompy Bird Hunting is the one quest before Hero's Quest that needs Ranged 30. An order with this cut plays
    // ranged-30-unlock after Ranged 99, where the row skips itself.
    'chompy-late': {
        moves: [{ quest: 'Big Chompy Bird Hunting', qp: 2, ticks: 1_127, from: 'qp-mid-skilling', to: 'qp-mid-late', first: true, xp: { ranged: 18_375, fletching: 6_550, cooking: 36_750 } }],
        rows: { 'qp-mid-skilling': ({ minLevel: { ranged, ...minLevel } = {}, ...row }) => ({ ...row, minLevel, requires: row.requires?.filter(id => id !== 'ranged-30-unlock') }) },
    },
    // The bar tour of Scorpion Catcher buys the runes of Horror from the Deep and the feathers of Big Chompy Bird Hunting in Port
    // Sarim, for an order that plays the quests in one row.
    'sarim-shops': {},
    // The Superheat row banks 4 iron bars and 100 arrowtips for later rows, where it banked 119 and 750.
    'small-reserve': { rows: { 'smith-superheat-shop-99': setup(-SMALL_RESERVE_TICKS) } },
    // Tribal Totem's bank stop makes room for the lake, so the Agility potion of the next quest stays on Karamja.
    'karamja-visit': {},
    // Scorpion Catcher takes the toad's legs of the Agility potion beside the Grand Tree.
    'toad-legs-pass': {},
    // Scorpion Catcher takes the monk's robes beside the scorpion of the monastery. Slayer wears them for the Prayer bonus.
    'monk-robes': {},
    // One trip to the Law altar in front of the last quests, for an account that reaches them with few law runes.
    'law-batch': {},
    // The runner closes Magic with a few teleports before a row, when the row that trains it is far away (board-gap.ts).
    'edge-gap': {},
    // The steel nails and the warhammer of two quests after Herblore 99 are made right before those quests. With the kit the
    // Superheat row takes 700 ticks more at ten open boards, and the two quests take 1,240 less (hosted runs 51777681705 and
    // 51772684753, new order). So the cut pays with up to five boards open at those quests.
    'no-steel-kit': { rows: { 'smith-superheat-shop-99': setup(-STEEL_KIT_TICKS) } },
    // 476 bow strings, 17 loads of flax: fletch-willow strings each longbow that it cuts, where it dropped 45 of them and
    // 189 logs with 348 strings.
    'all-strings': {
        rows: {
            'flax-bowstrings': row => work(ALL_STRINGS_TICKS)(moreXp('crafting', (ALL_BOW_STRINGS - 348) * 375)(row)),
            'fletch-willow': row => {
                const { xpPerTick, ...train } = row.train!, { floor, realistic, ...rest } = xpPerTick;
                return { ...row, train: { ...train, xpPerTick: { ...rest, floor: floor * ALL_STRINGS_WILLOW_PACE, realistic: realistic * ALL_STRINGS_WILLOW_PACE } } };
            },
        },
    },
    // The row farms the coins of The Feud right before the quest, and only while it has not started (plan-stages.ts FEUD_COINS).
    'feud-coins': {},
    // A second try for a quest that can go on from its journal (plan-stages.ts questsAgain).
    'quest-again': {},
    // The rune visits before the last quests look at each rune of the teleports, not at the laws alone (plan-stages.ts withCasts).
    'late-casts': {},
    // The alch row waits logged out for the natures that Lundail lacks (plan-stages.ts NATURE_WAIT_TICKS).
    'nature-wait': {},
    // The knight farm waits logged out for the bakery, and thieve-knights starts with no bank trip (plan-stages.ts).
    'knight-food': {},
    // Ten meals from the river step of the troll row.
    'troll-meals': {},
    // plan-stages.ts looks for cakes when Scorpion Catcher ends hurt or poisoned (stall-cakes.ts hurtCakes).
    'horror-meals': {},
    // The scimitar of Zeke for the melee quest fights has a second choice (plan-stages.ts SECOND_MELEE_WEAPON_STEP).
    'steel-scimitar': {},
    // Two shop visits of the route also buy for the last quests: the runes of the nails (plan-stages.ts SLAYER_NAIL_RUNES) and the
    // thread of Creature of Fenkenstrain (ALL_THREAD, extra:qp-free-early-all-thread-dig-kit-buy).
    'late-supplies': {},
    // The limpwurt hunt picks its arrows up, so arrows-own buys fewer (plan-stages.ts HUNT_PICKUP_ARROWS).
    'hunt-arrows': {},
    // One Small Favour in the Runecraft row, with both lamps on Runecraft. The rate is the XP of level 99 over the row ticks.
    'favour-runecraft': {
        rows: {
            'rc-fire-yanille': row => ({
                ...row,
                // No planner row has this quest.
                qp: (row.qp ?? 0) + FAVOUR_POINTS, extraQp: (row.extraQp ?? 0) + FAVOUR_POINTS,
                train: {
                    ...row.train!,
                    xpPerTick: {
                        floor: 40.98, realistic: 40.63, evidence: 'MEASURED',
                        source: 'extra:rc-row with the quest and both lamps inside (hosted run 52634466204, seeds 7, 8 and 9): 24,404, 24,575 and 24,366 ticks from Runecraft 1 to 99',
                    },
                },
            }),
        },
    },
    // Two laws stay in the bank for the ring trip and the anvil walk of the Superheat row.
    'forging-laws': { rows: { 'smith-superheat-shop-99': setup(-FORGING_LAWS_TICKS) } },
    // Both picks of The Tourist Trap go to Smithing. The gnome course gives the Agility 25 that The Grand Tree needs, and
    // eight more laps of the Wilderness course give the rest of the Agility pick.
    'two-smithing-picks': {
        rows: {
            'tourist-trap': row => ({ ...row, xp: { smithing: 2 * TOURIST_TRAP_PICK_XP } }),
            // The gnome course opens both the tree and Digsite without a desert reward.
            'grand-tree': ({ minLevel: { agility, ...minLevel } = {}, requires, ...row }) =>
                work(GNOME_25_TICKS)(moreXp('agility', xpForLevel(25))({ ...row, minLevel, requires: requires?.filter(id => id !== 'tourist-trap') })),
            'magic-alch-lundail': row => setup(8 * WILD_LAP_TICKS + 5 * SHORT_ROW_CASTS)(
                moreXp('magic', SHORT_ROW_CASTS * 1_625)(moreXp('agility', TOURIST_TRAP_PICK_XP - xpForLevel(25))(row))),
        },
    },
    // The fish row plays at the Lumbridge river, with the cooks on the fire beside it: it needs no Shilo Village and ends
    // Cooking 99 too. Gerrant sells its rod and feathers on the way from the boat to the Wizards' Tower.
    'river-fish': { rows: { 'fish-3t-shilo': riverFish } },
    // Two more banked loads, which take 160, 208 and 223 ticks (seeds 14, 15, 16 of run 52685236220 against run 52685469996).
    // The bank then holds 33 to 36 salmon before Dragon Slayer, which steals no cakes: 332, 548 and 380 ticks in run 52677289004.
    'river-reserve': { rows: { 'fish-3t-shilo': setup(197), 'dragon-slayer': work(-420) } },
    // The glass row waits logged out for the seaweed: no Telekinetic Grab and no rune shop.
    'glass-relog': {
        rows: {
            'craft-flax': ({ minLevel: _minLevel, coins: _coins, tools: _tools, ...row }) => ({
                ...row,
                relogs: { xpPerRelog: 18_393, evidence: 'MEASURED', source: 'hosted run 51747257194 (extra:probe-live-new-88): 29 relogs for 533,375 Crafting XP at seeds 7, 8 and 9' },
                train: { ...row.train!, xpPerTick: { floor: 104.95, realistic: 104.91, evidence: 'MEASURED', source: 'hosted run 51747257194 (extra:probe-live-new-88): 533,375 Crafting XP in 5,082, 5,088 and 5,082 ticks at seeds 7, 8 and 9, without the relogs' } },
            }),
        },
    },
    'sheep-herder-early': early('Sheep Herder', 4, 760, 'qp-morytania-chain'),
    'monks-friend-early': early("Monk's Friend", 1, 200, 'qp-morytania-chain'),
    // Rune Mysteries ends at the Wizards' Tower, and Pirate's Treasure starts at Port Sarim beside it.
    'pirate-early': early("Pirate's Treasure", 2, 320, 'rune-mysteries'),
    // Goblin Diplomacy gives 5,000 Crafting XP, 47 ticks of flax, and its mail and dyes take 765 to 1,102 ticks (52294886748).
    // It waits for Black Knight's Fortress, beside the Goblin Village. Romeo & Juliet gives the same 5 points for Hero's Quest.
    'goblin-late': {
        moves: [
            { quest: 'Goblin Diplomacy', qp: 5, ticks: 950, from: 'qp-early-xp', to: 'rune-mysteries', xp: { crafting: 5_000 } },
            { quest: 'Romeo & Juliet', qp: 5, ticks: 360, from: 'qp-free-late', to: 'qp-early-xp' },
        ],
    },
    // Cook's Assistant runs after Family Crest (6 open boards instead of 22); Gerrant's raw sardines lift Cooking 1 -> 15
    // on the Lumbridge river fire before trout and salmon finish Cooking 99 in fish-3t-shilo.
    'cook-late': {
        rows: {
            'fish-3t-shilo': ({ minLevel: { cooking: _, ...minLevel } = {}, train, coins, ...row }) =>
                setup(COOK_LATE_SARDINE_TICKS)({
                    ...row,
                    minLevel,
                    ...(train ? { train: { ...train, side: { ...train.side, cooking: 1.22 } } } : {}),
                    ...(coins ? { coins: { ...coins, cost: (coins.cost ?? 0) + COOK_LATE_SARDINE_COINS } } : {}),
                }),
        },
    },
    // One visit for the laws, runes, coins and meals of all late quests, in front of the first (plan-stages.ts lateStockSteps). It costs no board a tick.
    'late-stock': {},
    // The stock takes its laws at Lundail first. The trip leaves the Wilderness for a player who can attack (lundail-laws.ts), and quest-again gives it three tries.
    'lundail-stock': {},
    // Their row depends on the order (withQuestMoves).
    ...Object.fromEntries(Object.keys(LATE_QUESTS).map(cut => [cut, {}])),
};

function orderCuts(cuts: readonly string[]): OrderCut[] {
    return cuts.map(id => {
        const cut = Object.hasOwn(ORDER_CUTS, id) ? ORDER_CUTS[id] : undefined;
        if (!cut) throw new Error(`unknown order cut ${id}; cuts: ${Object.keys(ORDER_CUTS).join(', ')}`);
        return cut;
    });
}

/**
 * Are the quests that train no open skill late in `order`? They start at qp-free-late, and they are late when Herblore
 * ends before it: the last skill with a row between Legends' Quest and Runecraft. From there Runecraft, Slayer, Quest
 * Points and Overall are open, and the quests can stand before, between or behind the Runecraft and Slayer rows.
 */
export function questsLate(order: readonly string[]): boolean {
    const herblore = order.indexOf('herb-druids');
    return herblore >= 0 && herblore < order.indexOf('qp-free-late');
}

/** The quest moves of `order`: SKILLS_FIRST_MOVES when its quests of no open skill are late, and the moves of its cuts. */
export function questMoves(order: readonly string[], cuts: readonly string[] = []): readonly QuestMove[] {
    const skillsFirst = questsLate(order) ? SKILLS_FIRST_MOVES : [];
    // Each quest moves once: the first cut that names it, then SKILLS_FIRST_MOVES.
    const own = orderCuts(cuts).flatMap(c => c.moves ?? []);
    if (!own.length) return skillsFirst;
    return [...own, ...skillsFirst].filter((m, i, all) => all.findIndex(o => o.quest === m.quest) === i);
}

/** The row that ends with the late quests of `order`: the last one that gives quest points or is the first way to 99 in a skill.
 *  There all 22 boards are done, so a late quest delays none of them. */
export function lateQuestRow(order: readonly string[], activities: readonly IronmanActivity[]): string | undefined {
    const byId = new Map(activities.map(a => [a.id, a])), at99 = new Set<Skill>();
    let last: string | undefined;
    for (const id of order) {
        const row = byId.get(id), skill = row?.train?.toLevel === 99 ? row.train.skill : undefined;
        if ((row?.qp ?? 0) > 0 || (skill && !at99.has(skill))) last = id;
        if (skill) at99.add(skill);
    }
    return last ?? order.at(-1);
}

const movedLists = new WeakSet<readonly IronmanActivity[]>();
/** `activities` with the points, ticks and XP of each moved quest in the row that plays it in `order`, and with the rows of its cuts. A second call changes nothing. */
export function withQuestMoves(order: readonly string[], activities: readonly IronmanActivity[], cuts: readonly string[] = []): readonly IronmanActivity[] {
    const moves = questMoves(order, cuts), changed = orderCuts(cuts).flatMap(c => (c.rows ? [c.rows] : []));
    const late = cuts.flatMap(cut => (Object.hasOwn(LATE_QUESTS, cut) ? [LATE_QUESTS[cut]!] : []));
    if ((!moves.length && !changed.length && !late.length) || movedLists.has(activities)) return activities;
    const moved = activities.map(a => {
        const own = (row: IronmanActivity) => changed.reduce((r, c) => c[a.id]?.(r) ?? r, row);
        const here = moves.filter(m => m.to === a.id || m.from === a.id);
        if (!here.length) return own(a);
        const share = (of: (m: QuestMove) => number) => here.reduce((n, m) => n + (m.to === a.id ? of(m) : -of(m)), 0);
        const ticks = share(m => m.ticks);
        const xp = { ...a.xp };
        for (const skill of new Set(here.flatMap(m => Object.keys(m.xp ?? {}) as Skill[]))) {
            const left = (xp[skill] ?? 0) + share(m => m.xp?.[skill] ?? 0);
            if (left > 0) xp[skill] = left; else delete xp[skill];
        }
        return own({
            ...a, qp: (a.qp ?? 0) + share(m => m.qp),
            ...(a.ticks ? { ticks: { ...a.ticks, floor: a.ticks.floor + ticks, realistic: a.ticks.realistic + ticks } } : {}),
            ...(here.some(m => m.xp) ? { xp } : {}),
        });
    });
    const end = late.length ? lateQuestRow(order, moved) : undefined;
    return asMoved(moved.map(a => (a.id === end ? late.reduce((row, q) => addQuest(q)(row), a) : a)));
}
/** Marks rows made from a result of withQuestMoves, so that a later call does not move their quests again. */
export function asMoved<T extends readonly IronmanActivity[]>(rows: T): T {
    movedLists.add(rows);
    return rows;
}

/** Validate prerequisites/levels/QP and simulate an explicit activity execution order. */
export function simulateIronmanSchedule(
    orderedIds: readonly string[],
    activities: readonly IronmanActivity[],
    snapshot: FullHiscoreSnapshot,
    mode: Mode,
    live?: LiveStart,
    cuts: readonly string[] = [],
): IronmanScheduleResult {
    validateIronmanActivities(activities);
    const byId = new Map(withQuestMoves(orderedIds, activities, cuts).map(a => [a.id, a]));
    const sim = trySimulate(orderedIds, byId, snapshot, mode, true, undefined, undefined, live);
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


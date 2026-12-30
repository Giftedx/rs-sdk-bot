// What each row of an Ironman order costs, from the last whole practice route (ironman-prices.json). The work in
// ironman-boards.json also feeds the row digests of a live account, so it keeps its value while that account plays. An order
// search needs the newest ticks, and it gets them here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RELOG_PENALTY_TICKS } from '../../core/src/relog-cost';
import { levelForXp } from './curve';
import {
    asMoved, createStartingXp, loadIronmanActivities, simulateIronmanSchedule, stepRelogs, questsLate, withQuestMoves,
    type FullHiscoreSnapshot, type IronmanActivity, type PlacedIronmanStep,
} from './ironman-schedule';

type Skill = keyof ReturnType<typeof createStartingXp>;

/** A row that a later run measured. */
export interface NewerPrice {
    row: string; run: string; source: string;
    /** The ticks of the whole row, of level 1 to 99 in a training row. */
    ticks?: number;
    /** Or the ticks that a change took off the row. */
    saves?: number;
    /** Only for an order with this cut. */
    cut?: string;
}
export interface IronmanPrices {
    /** The hosted run of the whole route. */
    run: string;
    /** The run of another whole route whose seeds stand in the rows that both orders play first. */
    also?: string;
    /** The cuts of its order. */
    cuts: string[];
    seeds: number[];
    /** The logged-in ticks of each row on each seed, in the order that the route played. A row can also have the seeds of another
     *  whole route behind them (tools/ironman-calibrate.ts --also). */
    rows: Record<string, number[]>;
    /** The row that reached the 147 points of the score, and its ticks after that point on each seed. The later quests of the
     *  row delay the next rows and not the board. */
    scored?: { row: string; after: number[] };
    /** The live ticks to expect of a row: the route plus what the newest live run that finished the row took above the route
     *  of its own code. */
    live: Record<string, number>;
    /** What a row takes live above the route when a later measurement is better than the last live run: `ticks`, or a `share` of the row.
     *  Each new route sets `live` from it. */
    liveGaps?: { row: string; ticks?: number; share?: number; source: string }[];
    /** `row` used goods or XP that `after` left, so its price holds only behind that row. */
    needs: { row: string; after: string; why: string }[];
    /** The quest rows with a fight, and the least combat levels at which an order that was played started each one: those of
     *  Haggisnt and WeeHaggis, and `next` on hosted run 52646147917. The levels are those of the planner. */
    fights: Record<string, Partial<Record<Skill, number>>>;
    newer: NewerPrice[];
    /** What an early law shelf costs that other players emptied. The practice server has one player, so `rows` has no such
     *  loss, and `live` has the whole of it. An order without `cut` pays `share` of the loss. */
    shortLaws: { cut: string; share: number; rows: Record<string, number>; source: string };
}
export const IRONMAN_PRICES_FILE = resolve(import.meta.dir, 'ironman-prices.json');
export const loadIronmanPrices = (): IronmanPrices => JSON.parse(readFileSync(IRONMAN_PRICES_FILE, 'utf8')) as IronmanPrices;

const NO_RANKS: FullHiscoreSnapshot = { takenAt: 'none', boards: new Map() };
const mean = (xs: readonly number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
/** From this many ticks a row shows its own pace of live against practice. */
export const LONG_ROW = 10_000;
/** The nature runes that the run bought at Lundail above the plan's shelf. Without them Magic stays 5 casts below 99. */
const MORE_NATURES = 10;

export interface PriceOptions {
    /** The ticks of a row: `mean` of the seeds to compare orders, `high` seed for the supplies that a row must not run out
     *  of, `live` for a forecast. A row with no live ticks, and a newer price, then take the pace of live against practice. */
    luck?: 'mean' | 'high' | 'live';
    /** Another Slayer rate than the measured one, in XP a tick from level 1. */
    slayerXpPerTick?: number;
    /** Lundail sells every law, as on the practice server. For a comparison with a practice route. */
    fullShelf?: boolean;
}

/** A row that is measured as one number of ticks. The others have a rate, a setup or spare work. */
const fixed = (row: IronmanActivity) => row.ticks !== undefined && !row.train && !row.spare;
const bare = (rows: readonly IronmanActivity[]) => rows.map(({ calibration: _, ...row }): IronmanActivity => row);
const allXp = 998_458;

/** The ticks of a row beside its work: travel, coin farm and the relogs of the farm. */
type Beside = ReadonlyMap<string, number>;
/** Rounds until the farm of each row fits the coins that the priced rows before it leave. A trip of 200 ticks can change its row
 *  until round 7 (the NextSafe route). */
const PRICE_ROUNDS = 8;

/**
 * The rows of `order` with `cuts` at the measured ticks. The run gives the work of a row as its ticks less what the plan
 * adds beside the work, so that the plan of the run's own order ends each row at the tick of the run (plus 6 for each relog
 * that the row makes itself). What a cut of `order` changes against the cuts of the run stays a difference of the plan's ticks.
 * A search keeps the kind of the order (questsLate), because the contents of the rows depend on it.
 */
export function pricedIronmanRows(
    order: readonly string[], cuts: readonly string[], options: PriceOptions = {},
    prices: IronmanPrices = loadIronmanPrices(), activities: readonly IronmanActivity[] = loadIronmanActivities(),
): IronmanActivity[] {
    const runOrder = Object.keys(prices.rows), alone = { ...prices, newer: [] }, atRun = { luck: options.luck, fullShelf: true };
    let beside = new Map<string, number>();
    for (let round = 0; round < PRICE_ROUNDS; round++) {
        const rows = priceRows(runOrder, prices.cuts, atRun, alone, activities, beside), byId = new Map(rows.map(row => [row.id, row])), next = new Map(beside);
        let end = 0;
        for (const step of simulateIronmanSchedule(runOrder, rows, NO_RANKS, 'realistic').order) {
            const row = byId.get(step.id)!, own = stepRelogs(row, 'realistic', row.train ? step.xpGained[row.train.skill] ?? 0 : 0) * RELOG_PENALTY_TICKS;
            next.set(step.id, (beside.get(step.id) ?? 0) + step.end - end - own - rowTicks(step.id, alone, options.luck) - shelfTicks(step.id, prices.cuts, alone, atRun));
            end = step.end;
        }
        beside = next;
    }
    return priceRows(order, cuts, options, prices, activities, beside);
}

const livePace = (rows: readonly string[], prices: IronmanPrices) => rows.reduce((sum, id) => sum + prices.live[id]!, 0) / rows.reduce((sum, id) => sum + mean(prices.rows[id]!), 0);
const usualPace = (prices: IronmanPrices, luck: PriceOptions['luck']) => luck === 'live' ? livePace(Object.keys(prices.live), prices) : 1;
/** The ticks of a row on the run. */
function rowTicks(id: string, prices: IronmanPrices, luck: PriceOptions['luck']): number {
    const seeds = prices.rows[id]!;
    return luck === 'high' ? Math.max(...seeds) : luck === 'live' ? prices.live[id] ?? mean(seeds) * usualPace(prices, luck) : mean(seeds);
}
/** The ticks that the law shelf of Lundail adds to a price of `rowTicks`. */
function shelfTicks(id: string, cuts: readonly string[], prices: IronmanPrices, { luck, fullShelf }: PriceOptions): number {
    const { cut, share, rows } = prices.shortLaws, lost = rows[id] ?? 0;
    return (fullShelf || cuts.includes(cut) ? 0 : share * lost) - (luck === 'live' && id in prices.live ? lost : 0);
}

function priceRows(
    order: readonly string[], cuts: readonly string[], { luck = 'mean', slayerXpPerTick, fullShelf }: PriceOptions,
    prices: IronmanPrices, activities: readonly IronmanActivity[], beside: Beside,
): IronmanActivity[] {
    const runOrder = Object.keys(prices.rows), late = questsLate(order);
    const played = bare(withQuestMoves(runOrder, activities, prices.cuts)), byId = new Map(played.map(row => [row.id, row]));
    const usual = usualPace(prices, luck);
    const steps = new Map<string, PlacedIronmanStep>(simulateIronmanSchedule(runOrder, played, NO_RANKS, 'realistic').order.map(step => [step.id, step]));
    const { scored } = prices, pointsBefore = (rows: readonly IronmanActivity[], list: readonly string[]) => {
        const qp = new Map(rows.map(row => [row.id, row.qp ?? 0]));
        return list.slice(0, list.indexOf(scored!.row)).reduce((sum, id) => sum + (qp.get(id) ?? 0), 0);
    };
    const own = bare(withQuestMoves(order, activities, cuts));
    // The point falls at the same place of the row only when the row starts with the points that it had on the run.
    const closes = scored && order.includes(scored.row) && pointsBefore(own, order) === pointsBefore(played, runOrder);
    return asMoved(own.map(row => {
        const seeds = prices.rows[row.id], ran = byId.get(row.id), step = steps.get(row.id);
        const gate = late && row.id === 'qp-free-late' ? 'herb-druids' : !late && row.id === 'herb-druids' ? 'qp-free-late' : undefined;
        const out: IronmanActivity = gate ? { ...row, requires: [...row.requires ?? [], gate] } : { ...row };
        if (closes && ran && row.id === scored.row) out.lateTicks = Math.max(0, Math.round(mean(scored.after)) + (row.lateTicks ?? 0) - (ran.lateTicks ?? 0));
        const shelves = [out.coins?.shelf ?? []].flat();
        if (shelves.length) out.coins = { ...out.coins!, shelf: shelves.map(s => s.id === 'lundail-nature' && s.stock ? { ...s, stock: s.stock + MORE_NATURES } : s) };
        if (!seeds || !ran || !step) return out;
        const newer = prices.newer.filter(n => n.row === row.id && (!n.cut || cuts.includes(n.cut)));
        const pace = luck !== 'live' ? 1 : row.id in prices.live && mean(seeds) >= LONG_ROW ? livePace([row.id], prices) : usual;
        const saves = newer.reduce((sum, n) => sum + (n.saves ?? 0), 0), whole = newer.findLast(n => n.ticks !== undefined)?.ticks;
        if (out.train && (whole !== undefined || (row.id === 'slayer-99' && slayerXpPerTick))) {
            const rate = row.id === 'slayer-99' && slayerXpPerTick ? slayerXpPerTick : allXp / (whole! * pace);
            const { setupTicks: _, ...rest } = out;
            return { ...rest, train: { ...out.train, xpPerTick: { ...out.train.xpPerTick, floor: rate, realistic: rate } } };
        }
        const measured = (whole !== undefined ? whole * pace : rowTicks(row.id, prices, luck) + shelfTicks(row.id, cuts, prices, { luck, fullShelf })) - saves - (beside.get(row.id) ?? 0);
        if (fixed(row)) {
            const change = whole !== undefined ? 0 : row.ticks!.realistic - (ran.ticks?.realistic ?? 0);
            if (measured > 0 && measured + change <= 0) throw new Error(`A cut of this order sets the ticks of ${row.id} below what run ${prices.run} can compare. Give the row a newer price with that cut.`);
            const ticks = Math.max(1, Math.round(measured + change));
            // The seeds hold the drops that an earlier row brought, so the plan's own chance of that drop would count them twice:
            // body-talisman went from 1,620 to 6,018 ticks behind a row with few giants, and took 1,010 on run 52646147917.
            const { tools: _, suppliedBy: __, ...rest } = out;
            return { ...rest, ticks: { ...row.ticks!, floor: ticks, realistic: ticks } };
        }
        if (step.workTicks <= 0) return out;
        // A row whose work another row did on the run costs 1 tick.
        const factor = Math.max(1, measured) / step.workTicks;
        if (out.train) {
            const { floor: _, realistic, ...rate } = out.train.xpPerTick;
            out.train = { ...out.train, xpPerTick: { ...rate, floor: realistic / factor, realistic: realistic / factor } };
        }
        const wasSetup = ran.setupTicks?.realistic ?? 0, setup = Math.max(0, Math.round(wasSetup * factor + (row.setupTicks?.realistic ?? 0) - wasSetup));
        if (row.setupTicks) out.setupTicks = { ...row.setupTicks, floor: setup, realistic: setup };
        if (row.spare) out.calibration = {
            factor: { floor: factor, realistic: factor }, run: prices.run, seeds: prices.seeds, ticks: seeds.slice(0, prices.seeds.length),
            travel: { floor: beside.get(row.id) ?? 0, realistic: beside.get(row.id) ?? 0 }, planWork: { floor: step.workTicks, realistic: step.workTicks },
        };
        return out;
    }));
}

/** Less XP than this changes the goods of a training row by about 1 %. */
const GOODS_XP = 10_000;
/** The highest start level that a gate asks for: fitIronmanSeed counts less shelf XP than the simulation and has to pass too. */
const TOP_START = 95;

/**
 * The rows with gates that keep each one where its price holds. A row that trains to 99 starts no lower than on the route or
 * in `order`, the stored order of the search: smith-superheat-shop-99 took 2,592 ticks from 750,810 Smithing XP and 5,146
 * from 634,560 (runs 52378149396 and 52646147917). The start counts the XP of `rows`, because a cut can move XP to another
 * quest. A row that trains and leaves goods starts no higher than on the route either: with more XP it ends sooner, and the goods
 * are short. Temple of Ikov gives 204,163 Fletching XP, and in front of the bows it leaves about 100 of the 474 longbows unmade. So
 * a row that gave this XP behind it stays there. An order search needs the gates. An order that was played does not.
 */
export function placedRows(rows: readonly IronmanActivity[], order: readonly string[], prices: IronmanPrices = loadIronmanPrices()): IronmanActivity[] {
    const byId = new Map(rows.map(row => [row.id, row])), start = new Map<string, number>(), behind = new Map<string, string[]>();
    const leavesGoods = new Set(prices.needs.map(n => n.after));
    for (const [route, played] of [Object.keys(prices.rows), order].map(list => list.filter(id => byId.has(id))).entries()) {
        const makers: { id: string; skill: Skill }[] = [];
        const xp = createStartingXp(), at = new Map(played.map((id, i) => [id, i]));
        const free = asMoved(rows.map(({ minLevel: _, minQp: __, minCombat: ___, ...row }): IronmanActivity => (
            { ...row, requires: (row.requires ?? []).filter(need => at.get(need)! < at.get(row.id)!) })));
        for (const step of simulateIronmanSchedule(played, free, NO_RANKS, 'realistic').order) {
            const train = byId.get(step.id)!.train;
            if (train?.toLevel === 99) start.set(step.id, Math.min(start.get(step.id) ?? TOP_START, levelForXp(xp[train.skill])));
            for (const maker of route === 0 ? makers : []) if ((step.xpGained[maker.skill] ?? 0) > GOODS_XP) behind.set(step.id, [...behind.get(step.id) ?? [], maker.id]);
            // The Magic row buys the runes that it leaves.
            if (train && train.skill !== 'magic' && leavesGoods.has(step.id)) makers.push({ id: step.id, skill: train.skill });
            for (const [skill, n] of Object.entries(step.xpGained) as [Skill, number][]) xp[skill] += n;
        }
    }
    // A row never waits for one that itself waits for it: Big Chompy Bird Hunting needs Ranged 30 in an order without chompy-late.
    const waitsFor = (id: string, target: string, seen = new Set<string>()): boolean => id === target || (byId.get(id)?.requires ?? []).some(need => !seen.has(need) && waitsFor(need, target, seen.add(need)));
    return asMoved(rows.map(row => {
        const after = [...prices.needs.filter(n => n.row === row.id).map(n => n.after), ...behind.get(row.id) ?? []].filter(id => byId.has(id) && !waitsFor(id, row.id)), minLevel = { ...row.minLevel };
        const least = start.has(row.id) ? { [row.train!.skill]: start.get(row.id)! } : prices.fights[row.id] ?? {};
        for (const [skill, level] of Object.entries(least) as [Skill, number][]) if (level > 1) minLevel[skill] = Math.max(minLevel[skill] ?? 1, level);
        return { ...row, ...(after.length ? { requires: [...new Set([...row.requires ?? [], ...after])] } : {}), ...(Object.keys(minLevel).length ? { minLevel } : {}) };
    }));
}

/** The rows of `order` that stand behind another row than on the route, with the run that gave the price of each. */
export function movedRows(order: readonly string[], cuts: readonly string[], prices: IronmanPrices = loadIronmanPrices()): { row: string; behind: string; was: string; run: string }[] {
    const runOrder = Object.keys(prices.rows), before = (list: readonly string[], row: string) => list[list.indexOf(row) - 1] ?? 'the start';
    return order.filter(row => runOrder.includes(row) && before(order, row) !== before(runOrder, row)).map(row => ({
        row, behind: before(order, row), was: before(runOrder, row),
        run: prices.newer.findLast(n => n.row === row && (!n.cut || cuts.includes(n.cut)))?.run ?? prices.run,
    }));
}

/** The runs in `later` that are newer than the run of the prices and not in them. The ids of GitHub runs only grow. */
export const newerRuns = (prices: Pick<IronmanPrices, 'run' | 'also'>, later: readonly string[]): string[] => later.filter(run => run !== prices.also && BigInt(run) > BigInt(prices.run));

/** The runs in a `gh run list --json databaseId,displayTitle,conclusion` that played the whole Ironman route and passed. */
export const wholeRoutes = (runs: readonly { databaseId: number; displayTitle: string; conclusion: string }[]): string[] =>
    runs.filter(r => r.conclusion === 'success' && /\broute=ironman-plan-stages\b/.test(r.displayTitle) && !/--probe\b/.test(r.displayTitle)).map(r => String(r.databaseId));

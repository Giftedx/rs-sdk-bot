// What each row of an Ironman order costs, from the last whole practice route (ironman-prices.json). The work in
// ironman-boards.json also feeds the row digests of a live account, so it keeps its value while that account plays. An order
// search needs the newest ticks, and it gets them here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { levelForXp } from './curve';
import {
    asMoved, createStartingXp, loadIronmanActivities, simulateIronmanSchedule, questsLate, withQuestMoves,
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
    /** The cuts of its order. */
    cuts: string[];
    seeds: number[];
    /** The logged-in ticks of each row on each seed, in the order that the route played. */
    rows: Record<string, number[]>;
    /** The logged-in ticks of a row in the newest live run that finished it. */
    live: Record<string, number>;
    /** `row` used goods or XP that `after` left, so its price holds only behind that row. */
    needs: { row: string; after: string; why: string }[];
    /** The quest rows with a fight, and the least combat levels at which an order that was played started each one: those of
     *  Haggisnt and WeeHaggis, and `next` on hosted run 52646147917. The levels are those of the planner. */
    fights: Record<string, Partial<Record<Skill, number>>>;
    newer: NewerPrice[];
}
export const IRONMAN_PRICES_FILE = resolve(import.meta.dir, 'ironman-prices.json');
export const loadIronmanPrices = (): IronmanPrices => JSON.parse(readFileSync(IRONMAN_PRICES_FILE, 'utf8')) as IronmanPrices;

const NO_RANKS: FullHiscoreSnapshot = { takenAt: 'none', boards: new Map() };
const mean = (xs: readonly number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
/** From this many ticks a row shows its own pace of live against practice. */
const LONG_ROW = 10_000;
/** The nature runes that the run bought at Lundail above the plan's shelf. Without them Magic stays 5 casts below 99. */
const MORE_NATURES = 10;

export interface PriceOptions {
    /** The ticks of a row: `mean` of the seeds to compare orders, `high` seed for the supplies that a row must not run out
     *  of, `live` for a forecast. A row with no live ticks, and a newer price, then take the pace of live against practice. */
    luck?: 'mean' | 'high' | 'live';
    /** Another Slayer rate than the measured one, in XP a tick from level 1. */
    slayerXpPerTick?: number;
}

/** A row that is measured as one number of ticks. The others have a rate, a setup or spare work. */
const fixed = (row: IronmanActivity) => row.ticks !== undefined && !row.train && !row.spare;
const bare = (rows: readonly IronmanActivity[]) => rows.map(({ calibration: _, ...row }): IronmanActivity => row);
const allXp = 998_458;

/**
 * The rows of `order` with `cuts` at the measured ticks. The run gives the work of a row as its ticks less the plan's
 * travel and coin farm. What a cut of `order` changes against the cuts of the run stays a difference of the plan's ticks.
 * A search keeps the kind of the order (questsLate), because the contents of the rows depend on it.
 */
export function pricedIronmanRows(
    order: readonly string[], cuts: readonly string[], { luck = 'mean', slayerXpPerTick }: PriceOptions = {},
    prices: IronmanPrices = loadIronmanPrices(), activities: readonly IronmanActivity[] = loadIronmanActivities(),
): IronmanActivity[] {
    const runOrder = Object.keys(prices.rows), late = questsLate(order);
    const played = bare(withQuestMoves(runOrder, activities, prices.cuts)), byId = new Map(played.map(row => [row.id, row]));
    const livePace = (rows: readonly string[]) => rows.reduce((sum, id) => sum + prices.live[id]!, 0) / rows.reduce((sum, id) => sum + mean(prices.rows[id]!), 0);
    const usual = luck === 'live' ? livePace(Object.keys(prices.live)) : 1;
    const steps = new Map<string, PlacedIronmanStep>(simulateIronmanSchedule(runOrder, played, NO_RANKS, 'realistic').order.map(step => [step.id, step]));
    return asMoved(bare(withQuestMoves(order, activities, cuts)).map(row => {
        const seeds = prices.rows[row.id], ran = byId.get(row.id), step = steps.get(row.id);
        const gate = late && row.id === 'qp-free-late' ? 'herb-druids' : !late && row.id === 'herb-druids' ? 'qp-free-late' : undefined;
        const out: IronmanActivity = gate ? { ...row, requires: [...row.requires ?? [], gate] } : { ...row };
        const shelves = [out.coins?.shelf ?? []].flat();
        if (shelves.length) out.coins = { ...out.coins!, shelf: shelves.map(s => s.id === 'lundail-nature' && s.stock ? { ...s, stock: s.stock + MORE_NATURES } : s) };
        if (!seeds || !ran || !step) return out;
        const newer = prices.newer.filter(n => n.row === row.id && (!n.cut || cuts.includes(n.cut)));
        const pace = luck !== 'live' ? 1 : row.id in prices.live && mean(seeds) >= LONG_ROW ? livePace([row.id]) : usual;
        const saves = newer.reduce((sum, n) => sum + (n.saves ?? 0), 0), whole = newer.findLast(n => n.ticks !== undefined)?.ticks;
        if (out.train && (whole !== undefined || (row.id === 'slayer-99' && slayerXpPerTick))) {
            const rate = row.id === 'slayer-99' && slayerXpPerTick ? slayerXpPerTick : allXp / (whole! * pace);
            const { setupTicks: _, ...rest } = out;
            return { ...rest, train: { ...out.train, xpPerTick: { ...out.train.xpPerTick, floor: rate, realistic: rate } } };
        }
        const measured = (whole !== undefined ? whole * pace : luck === 'high' ? Math.max(...seeds) : luck === 'live' ? prices.live[row.id] ?? mean(seeds) * usual : mean(seeds)) - saves - step.travelTicks - step.coinFarmTicks;
        if (fixed(row)) {
            const change = whole !== undefined ? 0 : row.ticks!.realistic - (ran.ticks?.realistic ?? 0);
            if (measured > 0 && measured + change <= 0) throw new Error(`A cut of this order sets the ticks of ${row.id} below what run ${prices.run} can compare. Give the row a newer price with that cut.`);
            const ticks = Math.max(1, Math.round(measured + change));
            const { tools: _, ...rest } = out;
            return { ...rest, ticks: { ...row.ticks!, floor: ticks, realistic: ticks } };
        }
        if (step.workTicks <= 0 || measured <= 0) return out;
        const factor = measured / step.workTicks;
        if (out.train) {
            const { floor: _, realistic, ...rate } = out.train.xpPerTick;
            out.train = { ...out.train, xpPerTick: { ...rate, floor: realistic / factor, realistic: realistic / factor } };
        }
        const wasSetup = ran.setupTicks?.realistic ?? 0, setup = Math.max(0, Math.round(wasSetup * factor + (row.setupTicks?.realistic ?? 0) - wasSetup));
        if (row.setupTicks) out.setupTicks = { ...row.setupTicks, floor: setup, realistic: setup };
        if (row.spare) out.calibration = {
            factor: { floor: factor, realistic: factor }, run: prices.run, seeds: prices.seeds, ticks: seeds,
            travel: { floor: step.travelTicks, realistic: step.travelTicks }, planWork: { floor: step.workTicks, realistic: step.workTicks },
        };
        return out;
    }));
}

/** The highest start level that a gate asks for: fitIronmanSeed counts less shelf XP than the simulation and has to pass too. */
const TOP_START = 95;

/**
 * The rows with gates that keep each one where its price holds. A row that trains to 99 starts no lower than on the route or
 * in `order`, the stored order of the search: smith-superheat-shop-99 took 2,592 ticks from 750,810 Smithing XP and 5,146
 * from 634,560 (runs 52378149396 and 52646147917). The start counts the XP of `rows`, because a cut can move XP to another
 * quest. An order search needs the gates. An order that was played does not.
 */
export function placedRows(rows: readonly IronmanActivity[], order: readonly string[], prices: IronmanPrices = loadIronmanPrices()): IronmanActivity[] {
    const byId = new Map(rows.map(row => [row.id, row])), start = new Map<string, number>();
    for (const played of [Object.keys(prices.rows), order].map(list => list.filter(id => byId.has(id)))) {
        const xp = createStartingXp(), at = new Map(played.map((id, i) => [id, i]));
        const free = asMoved(rows.map(({ minLevel: _, minQp: __, minCombat: ___, ...row }): IronmanActivity => (
            { ...row, requires: (row.requires ?? []).filter(need => at.get(need)! < at.get(row.id)!) })));
        for (const step of simulateIronmanSchedule(played, free, NO_RANKS, 'realistic').order) {
            const train = byId.get(step.id)!.train;
            if (train?.toLevel === 99) start.set(step.id, Math.min(start.get(step.id) ?? TOP_START, levelForXp(xp[train.skill])));
            for (const [skill, n] of Object.entries(step.xpGained) as [Skill, number][]) xp[skill] += n;
        }
    }
    // A row never waits for one that itself waits for it: Big Chompy Bird Hunting needs Ranged 30 in an order without chompy-late.
    const waitsFor = (id: string, target: string, seen = new Set<string>()): boolean => id === target || (byId.get(id)?.requires ?? []).some(need => !seen.has(need) && waitsFor(need, target, seen.add(need)));
    return asMoved(rows.map(row => {
        const after = prices.needs.filter(n => n.row === row.id && byId.has(n.after) && !waitsFor(n.after, row.id)).map(n => n.after), minLevel = { ...row.minLevel };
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

/** The runs in `later` that are newer than the run of the prices. The ids of GitHub runs only grow. */
export const newerRuns = (prices: Pick<IronmanPrices, 'run'>, later: readonly string[]): string[] => later.filter(run => BigInt(run) > BigInt(prices.run));

/** The runs in a `gh run list --json databaseId,displayTitle,conclusion` that played the whole Ironman route and passed. */
export const wholeRoutes = (runs: readonly { databaseId: number; displayTitle: string; conclusion: string }[]): string[] =>
    runs.filter(r => r.conclusion === 'success' && /\broute=ironman-plan-stages\b/.test(r.displayTitle) && !/--probe\b/.test(r.displayTitle)).map(r => String(r.databaseId));

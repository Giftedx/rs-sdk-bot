// Per-row work calibration of the Ironman planner (ironman-boards.json `calibration`) from a hosted route chain log.
// The log holds ROUTE_CHAIN_ROW lines (scripts/measure/route-chain.ts) of the ironman-plan-stages chain at each seed.
// A chain row runs from the receipt of the row before it to its own receipt, so its ticks hold the walk in from the row
// before. The tool simulates the chain's own order without any calibration, takes the plan's travel (and coin farm)
// ticks of each chain row away from the measured row ticks, and divides the rest by the plan's work ticks there:
// realistic by the mean seed, floor by the least. Relogs stay in each row's `relogs`: they are not playtime.
//
// Usage: bun tools/ironman-calibrate.ts --run <log> [--run-id <GitHub Actions run>] [--write]
// The run id defaults to the digits of a `run-<id>` folder in the log path. --write stores the calibration of every
// chain row in packages/planner/src/ironman-boards.json; the other rows keep theirs.
// --practice <account> --stages <folder> does another job: it stores what the Race view's forecast of that account needs, from
// a chain that ran the account's own order (`-f plan_account=<account>`), and no calibration. The run log gives the mean
// ticks of each row, and ironman-prices.json takes the ticks of each seed for the order search. --also <log> adds the seeds of
// another whole route to the rows that both orders play first, in the same places. The folder with the artifacts of the run (`gh run download <run> --dir <folder>`) has the stage
// receipts, and they give the row that closed each board. --without <cut,...> names the cuts that the account got after the run.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IRONMAN_PRICES_FILE, LONG_ROW, loadIronmanPrices, newerRuns, type IronmanPrices } from '../packages/planner/src/ironman-prices';
import { PRACTICE_CLOSES_FILE, PRACTICE_TICKS_FILE } from './race-read';
import { XP_99 } from '../scripts/ironman-live-run/stage-receipt';
import { boardIdOf, LIVE_MAX_QP, QP_CATEGORY } from '../packages/planner/src/ironman-hiscores';
import { defaultHiscoresPath } from '../packages/planner/src/haggis/boards';
import type { Mode } from '../packages/planner/src/haggis/model';
import type { QuestClock } from '../packages/practice/src/save-endpoint';
import {
    IRONMAN_BOARDS_FILE, loadFullHiscoreBoards, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanSeeds, simulateIronmanSchedule, validateIronmanActivities,
    type IronmanActivity, type PlacedIronmanStep, type WorkCalibration,
} from '../packages/planner/src/ironman-schedule';

export type ChainRow = { seed: number; row: string; ticks: number; logins: number; cached: boolean };

/** The ROUTE_CHAIN_ROW lines of a log, by seed in log order. */
export function parseChainRows(log: string): Map<number, ChainRow[]> {
    const bySeed = new Map<number, ChainRow[]>();
    for (const m of log.matchAll(/ROUTE_CHAIN_ROW (\{[^\r\n]*\})/g)) {
        const j = JSON.parse(m[1]!) as { seed: number; row: string; ticks: number; logins?: number; cached?: boolean };
        const list = bySeed.get(j.seed) ?? [];
        list.push({ seed: j.seed, row: j.row, ticks: j.ticks, logins: j.logins ?? 0, cached: j.cached === true });
        bySeed.set(j.seed, list);
    }
    return bySeed;
}

/** The mean ticks of each row over the seeds that ran it from its start, in the order of the log. */
export function practiceTicks(rows: ReadonlyMap<number, readonly ChainRow[]>): Record<string, number> {
    const byRow = Map.groupBy([...rows.values()].flat().filter(r => !r.cached), r => r.row);
    return Object.fromEntries([...byRow].map(([row, list]) => [row, Math.round(list.reduce((sum, r) => sum + r.ticks, 0) / list.length)]));
}

/**
 * The row that closed each board in a practice run. `logs` has the stage logs of each seed in chain order: the first
 * STAGE_STATE line that shows the skill at 99, or all Quest Points, names the row. The middle one of the seeds counts.
 */
export function closingRows(logs: ReadonlyMap<number, string>): Record<string, string> {
    const byBoard = new Map<string, { at: number; row: string }[]>();
    for (const log of logs.values()) {
        const closed = new Map<string, { at: number; row: string }>();
        for (const m of log.matchAll(/^STAGE_STATE (\{.*\})\r?$/gm)) {
            const j = JSON.parse(m[1]!) as { stage: string; qp: number; skills: Record<string, number> };
            const boards = Object.entries(j.skills).filter(([, xp]) => xp >= XP_99).map(([skill]) => skill.toLowerCase());
            if (j.qp >= LIVE_MAX_QP) boards.push(boardIdOf(QP_CATEGORY)!);
            for (const board of boards) if (!closed.has(board)) closed.set(board, { at: m.index, row: j.stage.replace(/^plan-\d+-/, '') });
        }
        for (const [board, c] of closed) byBoard.set(board, [...byBoard.get(board) ?? [], c]);
    }
    return Object.fromEntries([...byBoard].map(([board, list]) => [board, list.sort((a, b) => a.at - b.at)[Math.floor(list.length / 2)]!.row]));
}

/**
 * The row that reached the 147 points of the score, and its ticks after that point on each seed, from the quest clock of the
 * practice server (packages/practice/src/save-endpoint.ts). Null when a seed has no such change in its logs, or the seeds do not agree
 * on the row. `logs` has the stage logs of each seed in chain order.
 */
export function scoredPoint(logs: ReadonlyMap<number, string>, seeds: readonly number[]): IronmanPrices['scored'] | null {
    const found = seeds.map(seed => {
        for (const m of (logs.get(seed) ?? '').matchAll(/^SESSION_CHECKPOINT (\{.*\})\r?$/gm)) {
            const { stage, playtime, questClock } = JSON.parse(m[1]!) as { stage: string; playtime: number; questClock: QuestClock | null };
            const change = questClock && [...questClock.earlier ?? [], questClock].find(c => c.before < LIVE_MAX_QP && c.qp >= LIVE_MAX_QP);
            if (change) return { row: stage.replace(/^plan-\d+-/, ''), after: playtime - change.playtime };
        }
        return null;
    });
    const row = found[0]?.row;
    return row && found.every(f => f?.row === row) ? { row, after: found.map(f => f!.after) } : null;
}

/**
 * The prices of the order search from a new whole route: the ticks of each row on each seed that ran all of it from the
 * start, and the cuts of its order. A run that stopped early has fewer rows than `expected`, the order of the account, and is refused. The live
 * ticks keep what the live run took above its own route: a long row the share, and a short row the ticks. A row that was faster live keeps the share too, because the ticks can leave a shorter route with none. A single row that a run before this route measured is no longer newer, unless it is the price of a cut
 * that the route did not have. `also` is another whole route on the same code: the rows that both orders play first have the
 * same work, so its seeds count for them too.
 */
export function routePrices(before: IronmanPrices, run: string, cuts: readonly string[], rows: ReadonlyMap<number, readonly ChainRow[]>, expected: readonly string[], also?: { run: string; rows: ReadonlyMap<number, readonly ChainRow[]> }, logs?: ReadonlyMap<number, string>): IronmanPrices {
    const wholeOf = (chain: ReadonlyMap<number, readonly ChainRow[]>) => [...chain].filter(([, list]) => list.length > 1 && list.every(r => !r.cached)).sort(([a], [b]) => a - b);
    const whole = wholeOf(rows);
    if (!whole.length) throw new Error(`Run ${run} has no seed that ran each row from the start`);
    const order = expected;
    for (const [seed, list] of whole) {
        const ran = list.map(r => r.row).filter(row => row !== 'start'), at = order.findIndex((row, i) => row !== ran[i]);
        if (at >= 0 || ran.length !== order.length) throw new Error(`Seed ${seed} of run ${run} ran ${ran.length} of ${order.length} rows${at >= 0 ? `: ${ran[at] ?? 'nothing'} in the place of ${order[at]}` : ''}`);
    }
    const later = new Set(newerRuns({ run }, before.newer.map(n => n.run)));
    const shared = wholeOf(also?.rows ?? new Map()).map(([, list]) => list.filter(r => r.row !== 'start'));
    const ticksOf = (row: string, at: number) => [
        ...whole.map(([, list]) => list.find(r => r.row === row)!.ticks),
        ...shared.filter(list => order.slice(0, at + 1).every((id, i) => id === list[i]?.row)).map(list => list[at]!.ticks),
    ];
    const mean = (xs: readonly number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
    const now = Object.fromEntries(order.map((row, at) => [row, ticksOf(row, at)]));
    const live = Object.fromEntries(Object.entries(before.live).map(([row, ticks]) => {
        const was = before.rows[row], is = now[row];
        if (!was || !is) return [row, ticks];
        const share = mean(was) >= LONG_ROW || ticks < mean(was);
        return [row, Math.max(1, Math.round(share ? mean(is) * ticks / mean(was) : mean(is) + ticks - mean(was)))];
    }));
    for (const { row, ticks = 0, share = 0 } of before.liveGaps ?? []) if (now[row]) live[row] = Math.round(mean(now[row]) * (1 + share) + ticks);
    const scored = logs && scoredPoint(logs, whole.map(([seed]) => seed));
    return {
        run, ...(also ? { also: also.run } : {}), cuts: [...cuts], seeds: whole.map(([seed]) => seed),
        rows: now, ...(scored ? { scored } : {}), live, ...(before.liveGaps ? { liveGaps: before.liveGaps } : {}), needs: before.needs, fights: before.fights, shortLaws: before.shortLaws, newer: before.newer.filter(n => later.has(n.run) || (n.cut !== undefined && !cuts.includes(n.cut))),
    };
}

type Pair = { floor: number; realistic: number };
const MODES: readonly Mode[] = ['floor', 'realistic'];
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * The calibration of one row: `ticks` at each seed less the plan's travel (and coin farm) ticks at the row's chain
 * place, over the plan's work ticks there. Null with the reason when the plan has no work there or a seed's work is not
 * positive.
 */
export function calibrateRow(
    ticks: readonly number[], travel: Pair, planWork: Pair, run: string, seeds: readonly number[],
): { calibration: WorkCalibration } | { skip: string } {
    if (planWork.floor <= 0 || planWork.realistic <= 0) return { skip: `plan work ${planWork.floor}/${planWork.realistic}` };
    const work = (m: Mode) => ticks.map(t => t - travel[m]);
    if (MODES.some(m => work(m).some(w => w <= 0))) return { skip: `measured ${ticks.join('/')} is not above the plan travel ${travel.realistic}` };
    const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    return {
        calibration: {
            factor: { floor: round4(Math.min(...work('floor')) / planWork.floor), realistic: round4(mean(work('realistic')) / planWork.realistic) },
            run,
            seeds: [...seeds],
            ticks: [...ticks],
            travel: { ...travel },
            planWork: { ...planWork },
        },
    };
}

export type RowResult = {
    id: string;
    before?: WorkCalibration;
    after?: WorkCalibration;
    skip?: string;
    planRealistic: number;
    travelRealistic: number;
};

/**
 * The calibration of each chain row. `rows` by seed; the chain order is the first seed's activity rows, and the rest of
 * the plan follows in `restOrder`. The order is simulated in each mode with no calibration on any row.
 */
export function chainCalibrations(
    activities: readonly IronmanActivity[],
    rows: ReadonlyMap<number, readonly ChainRow[]>,
    restOrder: readonly string[],
    run: string,
    simulate: (order: string[], acts: IronmanActivity[], mode: Mode) => PlacedIronmanStep[],
): RowResult[] {
    const ids = new Set(activities.map(a => a.id));
    const seeds = [...rows.keys()].sort((a, b) => a - b);
    if (seeds.length === 0) throw new Error('No ROUTE_CHAIN_ROW lines');
    const chain = rows.get(seeds[0]!)!.map(r => r.row).filter(r => ids.has(r));
    for (const s of seeds) {
        const order = rows.get(s)!.map(r => r.row).filter(r => ids.has(r));
        if (order.join(',') !== chain.join(',')) throw new Error(`Seed ${s} ran rows ${order.join(',')}, seed ${seeds[0]} ${chain.join(',')}`);
    }
    const inChain = new Set(chain);
    const order = [...chain, ...restOrder.filter(id => !inChain.has(id) && ids.has(id))];
    for (const id of ids) if (!order.includes(id)) order.push(id);
    const bare = activities.map(({ calibration: _, ...a }) => a);
    const placed = Object.fromEntries(MODES.map(m => [m, new Map(simulate(order, bare, m).map(s => [s.id, s]))])) as Record<Mode, Map<string, PlacedIronmanStep>>;
    const byId = new Map(activities.map(a => [a.id, a]));
    return chain.map(id => {
        const step = (m: Mode) => placed[m].get(id)!;
        const base = { id, before: byId.get(id)!.calibration, planRealistic: step('realistic').workTicks, travelRealistic: step('realistic').travelTicks };
        const seedRows = seeds.map(s => rows.get(s)!.find(r => r.row === id)!);
        if (seedRows.some(r => r.cached)) return { ...base, skip: 'a cached segment' };
        // A coin farm runs inside the row's ticks; the plan keeps it apart from the work.
        const pair = (f: (s: PlacedIronmanStep) => number): Pair => ({ floor: f(step('floor')), realistic: f(step('realistic')) });
        const r = calibrateRow(seedRows.map(x => x.ticks), pair(s => s.travelTicks + s.coinFarmTicks), pair(s => s.workTicks), run, seeds);
        return 'skip' in r ? { ...base, skip: r.skip } : { ...base, after: r.calibration };
    });
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const logArg = args.includes('--run') ? args[args.indexOf('--run') + 1] : undefined;
    if (!logArg) throw new Error('Usage: bun tools/ironman-calibrate.ts --run <log> [--run-id <id>] [--write | --practice <account> --stages <folder> [--also <log>] [--without <cut,...>]]');
    const logPath = resolve(logArg);
    const run = args.includes('--run-id') ? args[args.indexOf('--run-id') + 1]! : /run-(\d+)/.exec(logPath)?.[1];
    if (!run || !/^\d+$/.test(run)) throw new Error('No run id: give --run-id <GitHub Actions run>');
    if (args.includes('--practice')) {
        const account = args[args.indexOf('--practice') + 1];
        if (!account || !loadIronmanAccountOrder(account)) throw new Error(`--practice needs an account with its own order, not ${account}`);
        const stages = args.includes('--stages') ? args[args.indexOf('--stages') + 1] : undefined;
        if (!stages) throw new Error(`--practice needs --stages <folder>: the artifacts of run ${run} (gh run download ${run} --dir <folder>)`);
        const logs = new Map<number, string>();
        for (const file of [...new Bun.Glob('**/seed-*/[0-9][0-9]-*.log').scanSync(stages)].filter(f => !f.endsWith('.bench.log')).sort()) {
            const seed = Number(/seed-(\d+)/.exec(file)![1]);
            logs.set(seed, `${logs.get(seed) ?? ''}${readFileSync(join(stages, file), 'utf8')}\n`);
        }
        const chain = parseChainRows(readFileSync(logPath, 'utf8')), ticks = practiceTicks(chain), closes = closingRows(logs), prices = loadIronmanPrices();
        const alsoLog = args.includes('--also') ? args[args.indexOf('--also') + 1] : undefined;
        const alsoRun = alsoLog ? /run-(\d+)/.exec(resolve(alsoLog))?.[1] : undefined;
        if (alsoLog && !alsoRun) throw new Error('--also needs a log in a folder run-<GitHub Actions run>');
        const also = alsoLog && alsoRun ? { run: alsoRun, rows: parseChainRows(readFileSync(resolve(alsoLog), 'utf8')) } : undefined;
        const store = (file: string, entry: object) => {
            const known = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
            writeFileSync(file, JSON.stringify({ ...known, [account]: { run, ...entry } }, null, 2) + '\n');
        };
        const unplayed = args.includes('--without') ? args[args.indexOf('--without') + 1]!.split(',') : [], played = loadIronmanAccountCuts(account).filter(cut => !unplayed.includes(cut));
        if (newerRuns(prices, [run]).length) {
            writeFileSync(IRONMAN_PRICES_FILE, JSON.stringify(routePrices(prices, run, played, chain, loadIronmanAccountOrder(account)!, also, logs), null, 2) + '\n');
            console.log(`The order search now takes its row prices from run ${run}`);
        }
        store(PRACTICE_TICKS_FILE, { ticks });
        store(PRACTICE_CLOSES_FILE, { closes });
        console.log(`Wrote ${Object.keys(ticks).length} rows and ${Object.keys(closes).length} closing rows of ${account} from ${logs.size} seeds to ${PRACTICE_TICKS_FILE} and ${PRACTICE_CLOSES_FILE}`);
        process.exit(0);
    }
    const raw = JSON.parse(readFileSync(IRONMAN_BOARDS_FILE, 'utf8')) as { activities: IronmanActivity[] };
    const activities = raw.activities;
    validateIronmanActivities(activities, IRONMAN_BOARDS_FILE);
    const snapshot = loadFullHiscoreBoards(defaultHiscoresPath());
    const rows = parseChainRows(readFileSync(logPath, 'utf8'));
    const results = chainCalibrations(activities, rows, loadIronmanSeeds('realistic')[0] ?? [], run,
        (order, acts, mode) => simulateIronmanSchedule(order, acts, snapshot, mode).order);
    const fmtF = (c?: WorkCalibration) => (c ? `${c.factor.floor}/${c.factor.realistic}` : '-');
    console.log(`Route chain run ${run}, seeds ${[...rows.keys()].sort((a, b) => a - b).join('/')}: ${results.length} chain rows`);
    console.log('| Row | Plan work | Plan travel | Measured row ticks | Factor before | Factor after (floor/realistic) | Work after | Change |');
    console.log('|---|---:|---:|---|---:|---:|---:|---:|');
    for (const r of results) {
        const work = r.after ? Math.round(r.planRealistic * r.after.factor.realistic) : r.planRealistic;
        console.log(`| ${r.id} | ${r.planRealistic} | ${r.travelRealistic} | ${r.after?.ticks.join('/') ?? r.skip} | ${fmtF(r.before)} | ${fmtF(r.after)} | ${work} | ${work - r.planRealistic} |`);
    }
    const chain = new Set(results.map(r => r.id));
    const others = activities.filter(a => !chain.has(a.id));
    console.log(`\nRows not in run ${run} (${others.length}), unmeasured since:`);
    for (const a of others) {
        const since = a.calibration ? `calibration run ${a.calibration.run}` : a.strict ? `strict run ${a.strict.run}` : (/\b(\d{11})\b/.exec(a.source)?.[1] ? `source run ${/\b(\d{11})\b/.exec(a.source)![1]}` : 'no run named');
        console.log(`- ${a.id}: ${since}`);
    }
    if (args.includes('--write')) {
        const byId = new Map(results.filter(r => r.after).map(r => [r.id, r.after!]));
        for (const a of activities) {
            const c = byId.get(a.id);
            if (c) a.calibration = c;
        }
        validateIronmanActivities(activities, IRONMAN_BOARDS_FILE);
        writeFileSync(IRONMAN_BOARDS_FILE, JSON.stringify(raw, null, 2) + '\n');
        console.log(`\nWrote ${byId.size} calibrations to ${join('packages', 'planner', 'src', 'ironman-boards.json')}`);
    }
}

// Compare the static Ironman Master Guide order against the optimized schedule.
// --public-measurements=<file> adds Slayer and Creature of Fenkenstrain using PublicIronmanMeasurements.
// Usage: bun packages/planner/src/ironman-cli.ts [snapshotPath] [--mode=realistic|floor] [--order] [--levers] [--json]
//        [--no-seed] [--write-seed] [--candidates] [--account <name> --keep <n> [--status <file> | --from-new] | --next]
//        [--write-account] [--stored-prices] [--slayer-rate=<XP a tick>] [--live-prices]
// The optimizer also searches the mode's stored best order (ironman-seeds.json); --no-seed leaves it out, and
// --write-seed stores this run's best order for the mode. --candidates adds the candidate rows (ironman-candidates.json)
// and also seeds the search with the best order found without them; it refuses --write-seed, because no stage plays a
// candidate row. --account searches from the account's live state: its status file (.practice/live/status/<name>.json,
// or --status <file>) gives the skill XP, coins and law runes after the kept rows. --from-new searches from a new account
// that played the kept rows; --write-account refuses that start without --from-new, because a new account's XP and coins
// can differ from the live account's and give it a worse order.
// Ranks: MoreHaggis, the official Iron Man, is listed only on the Iron Man boards, so with no snapshot path the ranks
// come from the swarm's Iron Man snapshot (ironman-hiscores.json beside the all-players hiscores.json), with a second
// table on the all-players boards, where HaggisIron and IronKilt are listed. --all-players ranks on those boards only.
// --account and --next search on the row prices of the last whole practice route (ironman-prices.ts), from many random
// starts. --stored-prices takes the work of ironman-boards.json, --live-prices the ticks of the live runs.
// The objective, the board tick sum, reads no snapshot; the ranks are only its tie-break.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { defaultHiscoresPath, LIVE_HISCORES_FILE, type Mode } from './haggis';
import { IRONMAN_HISCORES_FILE } from './ironman-hiscores';
import { loadIronmanPrices, movedRows, newerRuns, placedRows, pricedIronmanRows, wholeRoutes, type IronmanPrices } from './ironman-prices';
import { RELOG_PENALTY_TICKS } from './haggis/model';
import {
    trySimulate,
    auditBoardRules, guideStaticOrder, loadFullHiscoreBoards, loadIronmanActivities, loadIronmanActivitiesWithCandidates,
    withPublicIronmanActivities, ironmanTarget, type IronmanBoardId as BoardId,
    liveStartFromStatus, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanNextCuts, loadIronmanNextOrder, loadIronmanSeeds, optimizeIronmanSchedule, optimizeIronmanTail, withQuestMoves,
    rankOptimizationLevers, writeIronmanAccountOrder, writeIronmanSeed, simulateIronmanSchedule, type IronmanScheduleResult, type ProjectedRank,
} from './ironman-model';

const BOARD_SHORT: Partial<Record<BoardId, string>> = {
    attack: 'att', defence: 'def', strength: 'str', hitpoints: 'hp', ranged: 'rng', prayer: 'pray', magic: 'mag',
    cooking: 'cook', woodcutting: 'wc', fletching: 'fletch', fishing: 'fish', firemaking: 'fm', crafting: 'craft',
    smithing: 'smith', mining: 'mine', herblore: 'herb', agility: 'agil', thieving: 'thiev', runecraft: 'rc',
    questpoints: 'qp', slayer: 'slay',
};

const fmt = (n: number | null) => (n === null ? '-' : n.toLocaleString('en-US'));
const signed = (n: number | null) => (n === null ? '-' : `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`);
const signedDelta = (before: number | null, after: number | null) =>
    before === null || after === null ? '-' : signed(after - before);
const rankStr = (p: ProjectedRank) => (p.rank === null ? '>21' : `#${p.rank}`);

export function parseCliMode(args: readonly string[]): Mode {
    const modeArg = args.find(a => a.startsWith('--mode='))?.slice('--mode='.length);
    if (modeArg === undefined) return 'realistic';
    if (modeArg === 'floor' || modeArg === 'realistic') return modeArg;
    throw new Error(`Invalid --mode=${modeArg}; expected "floor" or "realistic"`);
}

/** The snapshot the ranks come from (`main`), which boards it holds, and the all-players snapshot of the second table. */
export function cliSnapshotPaths(args: readonly string[], allPlayersDefault: string, exists: (path: string) => boolean = existsSync):
    { main: string; board: 'Iron Man' | 'all players'; allPlayers: string | null } {
    const snapArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--account' && args[i - 1] !== '--keep' && args[i - 1] !== '--status');
    const boardOf = (path: string) => basename(path) === IRONMAN_HISCORES_FILE ? 'Iron Man' as const : 'all players' as const;
    // The all-players snapshot the swarm writes beside an Iron Man one (the same refresh, specialist-launch/).
    const beside = (iron: string) => { const all = join(dirname(iron), basename(LIVE_HISCORES_FILE)); return exists(all) ? all : null; };
    if (snapArg) {
        const main = resolve(snapArg);
        return { main, board: boardOf(snapArg), allPlayers: boardOf(snapArg) === 'Iron Man' && !args.includes('--all-players') ? beside(main) : null };
    }
    const iron = join(dirname(allPlayersDefault), IRONMAN_HISCORES_FILE);
    if (args.includes('--all-players') || !exists(iron)) return { main: allPlayersDefault, board: 'all players', allPlayers: null };
    return { main: iron, board: 'Iron Man', allPlayers: beside(iron) };
}

/** The search of an account's order: one random start can end thousands of board ticks above another. */
const ACCOUNT_SEARCH = { starts: 3, kickSeeds: [12345, 1, 2, 3, 4, 5], kicks: 100, slack: 5_000 };

/** What to say about the age of the prices: the whole routes on GitHub that are newer than their run. */
export function priceAge({ run, also }: Pick<IronmanPrices, 'run' | 'also'>, list: string | null): string {
    if (list === null) return `Row prices: run ${run}. GitHub gave no list of runs, so a newer whole route is not excluded.`;
    const newer = newerRuns({ run, also }, wholeRoutes(JSON.parse(list) as Parameters<typeof wholeRoutes>[0]));
    return newer.length
        ? `WARNING: the row prices are from run ${run}, and the whole route passed later in run ${newer.join(', ')}. Store the last one first: bun tools/ironman-calibrate.ts --run <log> --practice <account> --stages <folder>`
        : `Row prices: run ${run}, the last whole route that passed.`;
}

/**
 * The Quest Points board of the public list. Our score closes it at the points of the routed quests, and the list moves on
 * to the tick of the last point. `boardTickSum` is the sum of the 22 boards on that clock.
 */
export function publicQuestBoard(r: Pick<IronmanScheduleResult, 'order' | 'qp' | 'qpFinish' | 'boardTickSum'>): { qp: number; finish: number | null; boardTickSum: number | null } {
    const finish = r.qpFinish === null ? null : r.order.findLast(step => step.qpGained > 0)?.end ?? null;
    return { qp: r.qp, finish, boardTickSum: finish === null ? null : r.boardTickSum + finish - r.qpFinish! };
}

function summarize(name: string, r: IronmanScheduleResult) {
    return {
        name,
        mode: r.mode,
        overallFinish: r.overallFinish,
        qpFinish: r.qpFinish,
        publicQuestBoard: publicQuestBoard(r),
        boardTickSum: r.boardTickSum,
        skillTickSum: r.skillTickSum,
        top21Count: r.top21Count,
        top10Count: r.top10Count,
        top5Count: r.top5Count,
        rank1Count: r.rank1Count,
        rankSum: r.rankSum,
        travelTicks: r.travelTicks,
        absorbedTicks: r.absorbedTicks,
    };
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const mode = parseCliMode(args);
    const paths = cliSnapshotPaths(args, defaultHiscoresPath());
    const snapPath = paths.main;

    const withCandidates = args.includes('--candidates');
    if (withCandidates && args.includes('--write-seed')) {
        throw new Error('--write-seed refuses --candidates: no stage plays a candidate row (ironman-candidates.json)');
    }
    if (args.includes('--public-measurements')) throw new Error('Use --public-measurements=<file>');
    const input = args.find(a => a.startsWith('--public-measurements='));
    if (input && (args.includes('--write-seed') || args.includes('--write-account')))
        throw new Error('Cannot store public rows in the practice seeds');
    const measurements = input ? JSON.parse(readFileSync(input.slice('--public-measurements='.length), 'utf8')) : undefined;
    const rows = (candidates: boolean) => {
        const base = candidates ? loadIronmanActivitiesWithCandidates() : loadIronmanActivities();
        return input ? withPublicIronmanActivities(base, measurements) : base;
    };
    const activities = rows(withCandidates);
    const slayerRate = args.find(a => a.startsWith('--slayer-rate='))?.slice('--slayer-rate='.length);
    if (slayerRate !== undefined && !(Number(slayerRate) > 0)) throw new Error('Use --slayer-rate=<XP a tick>');
    const { skills, boards } = ironmanTarget(new Map(activities.map(a => [a.id, a])));
    const snapshot = loadFullHiscoreBoards(snapPath);
    const seeds = args.includes('--no-seed') ? [] : loadIronmanSeeds(mode);
    if (withCandidates) {
        const base = optimizeIronmanSchedule(rows(false), snapshot, mode, seeds);
        console.error(`Without candidates: ${boards.length}-board tick sum ${base.boardTickSum.toLocaleString('en-US')}`);
        seeds.push(base.order.map(s => s.id));
    }
    // --account <name> --keep <n>: the account's order (ironman-seeds.json accounts) with its first n rows kept in place,
    // the rest searched; --write-account stores it. --next --write-account searches and stores the fresh-account order.
    const account = args.includes('--account') ? args[args.indexOf('--account') + 1] : undefined;
    const keep = args.includes('--keep') ? Number(args[args.indexOf('--keep') + 1]) : 0;
    if (account !== undefined && (!/^[A-Za-z0-9_]+$/.test(account) || !Number.isInteger(keep) || keep < 1)) {
        throw new Error('Use --account <name> --keep <rows played, at least 1>');
    }
    const fromNew = args.includes('--from-new');
    let live: ReturnType<typeof liveStartFromStatus> | undefined;
    if (account !== undefined && !fromNew) {
        const statusFile = args.includes('--status')
            ? resolve(args[args.indexOf('--status') + 1] ?? '')
            : resolve(import.meta.dir, '..', '..', '..', '.practice', 'live', 'status', `${account}.json`);
        if (!existsSync(statusFile)) throw new Error(`No live status ${statusFile}: give --status <file>, or --from-new to search from a new account`);
        live = liveStartFromStatus(JSON.parse(readFileSync(statusFile, 'utf8')), keep, skills);
        console.error(`Live start: ${statusFile} after ${keep} rows: ${live.coins.toLocaleString('en-US')} coins, ${live.laws} laws`);
    }
    const own = account === undefined ? undefined : loadIronmanAccountOrder(account);
    const next = account === undefined && args.includes('--next') ? loadIronmanNextOrder() : undefined;
    const cuts = next ? loadIronmanNextCuts() : loadIronmanAccountCuts(account);
    const order = own ?? next, priced = order !== undefined && mode === 'realistic' && !input && !withCandidates && !args.includes('--stored-prices');
    if (priced) {
        const list = spawnSync('gh', ['run', 'list', '--workflow', 'CI', '--event', 'workflow_dispatch', '--status', 'success', '--limit', '200', '--json', 'databaseId,displayTitle,conclusion'],
            { encoding: 'utf8', timeout: 20_000, windowsHide: true });
        console.error(priceAge(loadIronmanPrices(), list.status === 0 ? list.stdout : null));
    } else if (slayerRate !== undefined || args.includes('--live-prices')) throw new Error('--slayer-rate and --live-prices need --next or --account in realistic mode, without --stored-prices');
    const atPrice = priced ? pricedIronmanRows(order!, cuts, { luck: args.includes('--live-prices') ? 'live' : 'mean', slayerXpPerTick: slayerRate === undefined ? undefined : Number(slayerRate) })
        : order ? withQuestMoves(order, activities, cuts) : activities;
    // A row costs what it cost only with the goods and the levels that it had. --any-place searches without that.
    const searched = priced && !args.includes('--any-place') ? placedRows(atPrice, order!) : atPrice;
    const { maxQp } = ironmanTarget(new Map(searched.map(a => [a.id, a])));
    const above = searched.reduce((sum, a) => sum + (a.extraQp ?? 0), 0);
    if (above) console.error(`The quests outside the planner rows give ${above} more Quest Points. The score closes the board at ${maxQp}, and the public list moves on to the last point.`);
    const guideOrder = guideStaticOrder(activities);
    const guide = simulateIronmanSchedule(guideOrder, priced ? pricedIronmanRows(guideOrder, []) : activities, snapshot, mode);
    const wide = order ? ACCOUNT_SEARCH : undefined;
    const optimized = account !== undefined
        ? optimizeIronmanTail(searched, snapshot, mode, own ?? seeds[0] ?? [], keep, seeds, live, wide)
        : optimizeIronmanSchedule(searched, snapshot, mode, next ? [...seeds, next] : seeds, undefined, wide);
    if (args.includes('--write-seed')) {
        const order = optimized.order.map(s => s.id);
        // The shared seed has no cuts. Check that it can play without the account's unlocks.
        if (cuts.length) simulateIronmanSchedule(order, activities, snapshot, mode);
        writeIronmanSeed(mode, order);
    }
    if (args.includes('--write-account')) {
        if (mode !== 'realistic' || withCandidates || (account === undefined && !args.includes('--next'))) {
            throw new Error('--write-account needs --account <name> --keep <n> or --next, in realistic mode, without --candidates');
        }
        writeIronmanAccountOrder(account, optimized.order.map(s => s.id));
    }
    const levers = rankOptimizationLevers(optimized, 15);
    // The same order ranked on the all-players boards: finishes do not depend on the snapshot, only the ranks.
    const allPlayers = paths.allPlayers === null ? null : (() => {
        const snap = loadFullHiscoreBoards(paths.allPlayers!);
        return { path: paths.allPlayers!, takenAt: snap.takenAt, result: simulateIronmanSchedule(optimized.order.map(s => s.id), searched, snap, mode, live) };
    })();

    if (args.includes('--json')) {
        console.log(JSON.stringify({
            snapshot: snapPath,
            rankBoards: paths.board,
            takenAt: snapshot.takenAt,
            mode,
            guide: summarize('guide-static', guide),
            optimized: summarize('multi-board-optimized', optimized),
            boards: optimized.boards.map((b, i) => ({
                id: b.id,
                guideFinish: guide.boards[i]!.finish,
                guideRank: guide.boards[i]!.projection.rank,
                optimizedFinish: b.finish,
                optimizedRank: b.projection.rank,
                delta: b.finish !== null && guide.boards[i]!.finish !== null ? b.finish - guide.boards[i]!.finish! : null,
                top1: b.projection.leaderTicks,
                top21: b.projection.top21Ticks,
            })),
            allPlayers: allPlayers && {
                snapshot: allPlayers.path,
                takenAt: allPlayers.takenAt,
                boards: allPlayers.result.boards.map(b => ({ id: b.id, optimizedFinish: b.finish, optimizedRank: b.projection.rank, top1: b.projection.leaderTicks, top21: b.projection.top21Ticks })),
            },
            order: optimized.order,
            ...(input && !withCandidates ? { publicPlan: { measurements, order: optimized.order.map(step => step.id), ...(cuts.length ? { cuts } : {}) } } : {}),
            audit: { guide: auditBoardRules(guide), optimized: auditBoardRules(optimized) },
            levers,
        }, null, 2));
        process.exit(0);
    }

    console.log(`# Strict Solo Ironman Multi-Board Optimizer (${mode} mode)`);
    console.log(`Ranks on the ${paths.board} boards: ${snapPath} (taken ${snapshot.takenAt})`);
    console.log('');
    console.log('| Metric | Guide Static | Multi-Board Optimized | Delta |');
    console.log('|---|---:|---:|---:|');
    console.log(`| ${boards.length}-Board Tick Sum (∑ T_b, the objective) | ${fmt(guide.boardTickSum)} | **${fmt(optimized.boardTickSum)}** | **${signedDelta(guide.boardTickSum, optimized.boardTickSum)}** |`);
    console.log(`| Rank Sum (tie-break; lower = higher ranks) | ${guide.rankSum} | ${optimized.rankSum} | ${signed(optimized.rankSum - guide.rankSum)} |`);
    console.log(`| ${skills.length}-Skill Tick Sum | ${fmt(guide.skillTickSum)} | ${fmt(optimized.skillTickSum)} | ${signedDelta(guide.skillTickSum, optimized.skillTickSum)} |`);
    console.log(`| Overall (${fmt(skills.length * 99)}) | ${fmt(guide.overallFinish)} (${rankStr(guide.boards.find(b => b.id === 'overall')!.projection)}) | ${fmt(optimized.overallFinish)} (${rankStr(optimized.boards.find(b => b.id === 'overall')!.projection)}) | ${signedDelta(guide.overallFinish, optimized.overallFinish)} |`);
    console.log(`| Quest Points (${maxQp} QP) | ${fmt(guide.qpFinish)} (${rankStr(guide.boards.find(b => b.id === 'questpoints')!.projection)}) | ${fmt(optimized.qpFinish)} (${rankStr(optimized.boards.find(b => b.id === 'questpoints')!.projection)}) | ${signedDelta(guide.qpFinish, optimized.qpFinish)} |`);
    const listed = { guide: publicQuestBoard(guide), optimized: publicQuestBoard(optimized) };
    console.log(`| Quest Points on the public list (last point, ${listed.guide.qp} and ${listed.optimized.qp} QP) | ${fmt(listed.guide.finish)} | ${fmt(listed.optimized.finish)} | ${signedDelta(listed.guide.finish, listed.optimized.finish)} |`);
    console.log(`| ${boards.length}-Board Tick Sum with the public Quest Points | ${fmt(listed.guide.boardTickSum)} | ${fmt(listed.optimized.boardTickSum)} | ${signedDelta(listed.guide.boardTickSum, listed.optimized.boardTickSum)} |`);
    console.log(`| Boards in Top 21 | ${guide.top21Count} / ${boards.length} | **${optimized.top21Count} / ${boards.length}** | ${signed(optimized.top21Count - guide.top21Count)} |`);
    console.log(`| Region Travel / Absorbed | ${fmt(guide.travelTicks)} / ${fmt(guide.absorbedTicks)} | ${fmt(optimized.travelTicks)} / ${fmt(optimized.absorbedTicks)} | - |`);
    const ga = auditBoardRules(guide);
    const oa = auditBoardRules(optimized);
    console.log(`| Dead Walks (legs / ticks) | ${ga.travelLegs} / ${fmt(ga.travelTicks)} | ${oa.travelLegs} / ${fmt(oa.travelTicks)} | ${signed(oa.travelTicks - ga.travelTicks)} |`);
    const relogs = (r: IronmanScheduleResult) => r.order.reduce((n, s) => n + s.relogs, 0);
    console.log(`| Relogs (${RELOG_PENALTY_TICKS} ticks each on every open board) | ${fmt(relogs(guide))} | ${fmt(relogs(optimized))} | ${signed(relogs(optimized) - relogs(guide))} |`);
    console.log(`| Waiting (unfilled stun ticks) | ${fmt(ga.idleTicks)} | ${fmt(oa.idleTicks)} | ${signed(oa.idleTicks - ga.idleTicks)} |`);
    console.log(`| Steps Feeding No Board | ${ga.deadSteps.length} | ${oa.deadSteps.length} | ${signed(oa.deadSteps.length - ga.deadSteps.length)} |`);
    console.log(`| Multi-Board Steps (2+ boards) | ${ga.multiFeedSteps} | ${oa.multiFeedSteps} | ${signed(oa.multiFeedSteps - ga.multiFeedSteps)} |`);
    console.log(`| Unmeasured Steps (ESTIMATE / CODE-READ) | ${ga.unmeasured.length} | ${oa.unmeasured.length} | - |`);
    console.log(`| Steps Without a Strict Chain Run | ${ga.notStrict.length} | ${oa.notStrict.length} | - |`);
    if (priced) {
        // The gain of a searched order is only as good as the price of each moved row, so one row must not carry most of it.
        const found = optimized.order.map(s => s.id), rows = movedRows(found, cuts), sum = (list: readonly string[]) => {
            const r = trySimulate(list, new Map(atPrice.map(a => [a.id, a])), snapshot, mode, false);
            return r.ok ? r.result.boardTickSum : null;
        };
        const cost = rows.map(m => {
            const rest = found.filter(id => id !== m.row), back = sum(rest.toSpliced(rest.indexOf(m.was) + 1, 0, m.row));
            return { ...m, cost: back === null ? null : back - optimized.boardTickSum };
        }).sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0));
        console.log('');
        console.log(`## Rows in Another Place Than on Run ${loadIronmanPrices().run} (${rows.length})`);
        console.log('');
        console.log('Prove a row that carries more than a third of the gain with one probe in its new place first.');
        console.log('');
        console.log('| Row | Now behind | On the run behind | Board ticks if it goes back alone | Price from run |');
        console.log('|---|---|---|---:|---|');
        for (const m of cost) console.log(`| ${m.row} | ${m.behind} | ${m.was} | ${m.cost === null ? 'not possible' : signed(m.cost)} | ${m.run} |`);
    }
    console.log('');
    console.log(`## All ${boards.length} Clocked Hiscore Boards (${paths.board})`);
    console.log('');
    console.log('| Board | #1 | #10 | #21 | Guide Finish (Rank) | Optimized Finish (Rank) | Delta |');
    console.log('|---|---:|---:|---:|---|---|---:|');
    for (let i = 0; i < optimized.boards.length; i++) {
        const ob = optimized.boards[i]!;
        const gb = guide.boards[i]!;
        console.log(`| ${ob.label} | ${fmt(ob.projection.leaderTicks)} | ${fmt(ob.projection.top10Ticks)} | ${fmt(ob.projection.top21Ticks)} | ${fmt(gb.finish)} (${rankStr(gb.projection)}) | **${fmt(ob.finish)} (${rankStr(ob.projection)})** | ${signedDelta(gb.finish, ob.finish)} |`);
    }

    if (allPlayers) {
        console.log('');
        console.log('## All-Players Boards (HaggisIron and IronKilt; MoreHaggis is not listed there)');
        console.log(`Snapshot: ${allPlayers.path} (taken ${allPlayers.takenAt})`);
        console.log('');
        console.log('| Board | #1 | #10 | #21 | Optimized Finish (Rank) |');
        console.log('|---|---:|---:|---:|---|');
        for (const b of allPlayers.result.boards) {
            console.log(`| ${b.label} | ${fmt(b.projection.leaderTicks)} | ${fmt(b.projection.top10Ticks)} | ${fmt(b.projection.top21Ticks)} | ${fmt(b.finish)} (${rankStr(b.projection)}) |`);
        }
    }

    if (args.includes('--order')) {
        console.log('\n## Optimized Execution Order\n');
        console.log('| # | Id | Place | Start | End | Ticks | Travel | Abs | Coins | Evidence | Feeds | Unlocks | Milestones |');
        console.log('|---:|---|---|---:|---:|---:|---:|---:|---:|---|---|---|---|');
        optimized.order.forEach((step, idx) => {
            const tags = [
                ...step.skillsCompletedHere.map(s => `${s}=99`),
                ...(step.completedOverallHere ? ['OVERALL'] : []),
                ...(step.completedQpHere ? [`${maxQp}QP`] : []),
            ].join(', ') || '-';
            const feeds = step.feeds.map(b => BOARD_SHORT[b] ?? b).join(' ') || '-';
            const unlocks = step.unlocks.join(' ') || '-';
            console.log(`| ${idx + 1} | ${step.id} | ${step.place ?? '-'} | ${fmt(step.start)} | ${fmt(step.end)} | ${fmt(step.workTicks)} | ${fmt(step.travelTicks)} | ${fmt(step.absorbedTicks)} | ${fmt(step.coinsAfter)}${step.coinFarmTicks ? ` (farm ${fmt(step.coinFarmTicks)}t)` : ''} | ${step.strict ? 'STRICT' : step.evidence} | ${feeds} | ${unlocks} | ${tags} |`);
        });
        if (oa.deadSteps.length > 0) console.log(`\nSteps feeding no board and unlocking nothing: ${oa.deadSteps.join(', ')}`);
        console.log(`\nUnmeasured steps to bench before a live run: ${oa.unmeasured.join(', ') || 'none'}`);
        console.log(`Evidence: STRICT = a strict route chain from a new account ran the step at seeds 7, 8, 9; MEASURED can be a bench from a kit preset. Steps with no strict chain run: ${oa.notStrict.length} of ${optimized.order.filter(s => s.workTicks > 0).length}.`);
    }

    if (args.includes('--levers')) {
        console.log(`\n## Top Engineering Levers Ranked by ${boards.length}-Board Leverage\n`);
        console.log('| Rank | Activity | Window | Foreground Ticks | Downstream Boards | 10% Speedup -> Board-Ticks Saved |');
        console.log('|---:|---|---|---:|---:|---:|');
        levers.forEach((lv, idx) => {
            console.log(`| ${idx + 1} | ${lv.id} | ${fmt(lv.start)}-${fmt(lv.end)} | ${fmt(lv.foregroundTicks)} | ${lv.downstreamBoards} | ${fmt(lv.boardTicksSaved10Pct)} |`);
        });
    }
}

import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { xpForLevel } from '../src/curve';
import { MAX_QP, SKILLS, XP99 } from '../src/haggis/model';
import { cliSnapshotPaths, parseCliMode } from '../src/ironman-cli';
import {
    auditBoardRules, coinShelves, fitIronmanSeed, gateChain, guideStaticOrder, ironmanTarget, loadFullHiscoreBoards, lawsAfter, loadIronmanActivities, loadIronmanSeeds, optimizeIronmanSchedule,
    projectedBoardRank, rankOptimizationLevers, regionTravel, regionTravelTicks, shelfUnitPrice, simulateIronmanSchedule, slideToFeasible,
    calibratedWork, compareSchedule, validateIronmanActivities,
    type HiscoreEntry, type IronmanActivity, type IronmanScheduleResult,
} from '../src/ironman-model';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test('schedule compares completion and board ticks before rank or last tick', () => {
    const base = { unfinishedBoards: 0, boardTickSum: 2100, rankSum: 42, overallFinish: 100, qpFinish: 100, endTick: 100 };
    // Save one tick on all boards and then spend ten on Overall alone.
    const faster = { ...base, boardTickSum: 2089, rankSum: 43, overallFinish: 109, qpFinish: 99, endTick: 109 };
    expect(compareSchedule(faster, base)).toBeLessThan(0);
    expect(compareSchedule({ ...faster, unfinishedBoards: 1 }, base)).toBeGreaterThan(0);
    expect(compareSchedule({ ...faster, boardTickSum: 2100 }, base)).toBeGreaterThan(0);
    expect(compareSchedule({ ...base, qpFinish: 99, endTick: 101 }, base)).toBeLessThan(0);
    expect(compareSchedule({ ...base, endTick: 101 }, base)).toBeGreaterThan(0);
    expect(compareSchedule(base, base)).toBe(0);
});

// One optimizer run per mode shared by every test that reads the optimized schedule. The optimizer searches 2 seeds x 2
// block sizes and the slid ungated seed, each with chain moves, then 48 kicks; a busy host needs the headroom.
const OPTIMIZER_TIMEOUT_MS = 120_000;
const optimizedByMode = new Map<'floor' | 'realistic', IronmanScheduleResult>();
function optimizedFrozen(mode: 'floor' | 'realistic'): IronmanScheduleResult {
    let r = optimizedByMode.get(mode);
    if (!r) {
        r = optimizeIronmanSchedule(loadIronmanActivities(), loadFullHiscoreBoards(FROZEN_HISCORES), mode);
        optimizedByMode.set(mode, r);
    }
    return r;
}

test('ironman-boards.json sums to exact 147 QP and reaches 20x99 (22 public boards) in both static and optimized schedules', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const target = ironmanTarget(new Map(activities.map(a => [a.id, a])));

    const questQp = activities.reduce((sum, a) => sum + (a.qp ?? 0), 0);
    expect(questQp).toBe(target.maxQp);
    expect(target.maxQp).toBe(147);
    expect(target.boards).toHaveLength(22);

    for (const mode of ['floor', 'realistic'] as const) {
        const guide = simulateIronmanSchedule(guideStaticOrder(activities), activities, snapshot, mode);
        const opt = optimizedFrozen(mode);

        expect(guide.qp).toBe(target.maxQp);
        expect(opt.qp).toBe(target.maxQp);
        expect(guide.unfinishedBoards).toBe(0);
        expect(opt.unfinishedBoards).toBe(0);
        expect(guide.overallFinish).not.toBeNull();
        expect(opt.overallFinish).not.toBeNull();
        expect(guide.qpFinish).not.toBeNull();
        expect(opt.qpFinish).not.toBeNull();

        for (const sk of target.skills) {
            expect(guide.skillsXp[sk]).toBeGreaterThanOrEqual(XP99);
            expect(opt.skillsXp[sk]).toBeGreaterThanOrEqual(XP99);
        }

        // The objective is the 22-board tick sum, then the rank sum (compareSchedule, owner decision OD-1).
        expect(opt.boardTickSum).toBeLessThan(guide.boardTickSum);
        expect(opt.skillTickSum).toBeLessThan(guide.skillTickSum);
    }
}, OPTIMIZER_TIMEOUT_MS);

test('simulateIronmanSchedule enforces prerequisite, minQp, and minLevel invariants', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = guideStaticOrder(activities);

    // 1. Prerequisite invariant
    const badReq = ['legends-quest', ...base.filter(id => id !== 'legends-quest')];
    expect(() => simulateIronmanSchedule(badReq, activities, snapshot, 'realistic')).toThrow(/requires/i);

    // 2. minQp invariant: dragon-slayer needs 32 QP even after The Restless Ghost meets its Prayer 43 gate
    const noEarlyQp = base.filter(id => id !== 'dragon-slayer');
    noEarlyQp.splice(noEarlyQp.indexOf('restless-ghost') + 1, 0, 'dragon-slayer');
    expect(() => simulateIronmanSchedule(noEarlyQp, activities, snapshot, 'realistic')).toThrow(/32 QP/i);

    // 3. minLevel invariant: sea-slug needs firemaking 30 before fm-30-unlock or fm-willows
    const earlySlug = ['sea-slug', ...base.filter(id => id !== 'sea-slug')];
    expect(() => simulateIronmanSchedule(earlySlug, activities, snapshot, 'realistic')).toThrow(/firemaking 30/i);
});

test('adjacent inside absorption reduces guest ticks, stamps inside host window, and refuses separated retroactive absorption', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const mini: IronmanActivity[] = [
        {
            id: 'host',
            label: 'Host',
            guideOrder: 1,
            kind: 'skill',
            ticks: { floor: 500, realistic: 500 },
            deadTicks: { floor: 100, realistic: 100 },
            evidence: 'ESTIMATE',
            source: 'test',
        },
        {
            id: 'spacer',
            label: 'Spacer',
            guideOrder: 2,
            kind: 'prep',
            ticks: { floor: 200, realistic: 200 },
            evidence: 'ESTIMATE',
            source: 'test',
        },
        {
            id: 'guest',
            label: 'Guest',
            guideOrder: 3,
            kind: 'skill',
            qp: MAX_QP,
            requires: ['host'],
            inside: 'host',
            ticks: { floor: 150, realistic: 150 },
            xp: Object.fromEntries(SKILLS.map(s => [s, XP99])),
            lump: true,
            evidence: 'ESTIMATE',
            source: 'test',
        },
    ];

    const adjacent = simulateIronmanSchedule(['host', 'guest', 'spacer'], mini, snapshot, 'realistic');
    expect(adjacent.order[1]!.absorbedTicks).toBe(100);
    expect(adjacent.order[1]!.workTicks).toBe(50);
    expect(adjacent.endTick).toBe(750);
    expect(adjacent.idleTicks).toBe(0);

    // Separated guest after spacer cannot retroactively consume deadTicks from host; the stun window is waiting.
    const separated = simulateIronmanSchedule(['host', 'spacer', 'guest'], mini, snapshot, 'realistic');
    expect(separated.order[2]!.absorbedTicks).toBe(0);
    expect(separated.order[2]!.workTicks).toBe(150);
    expect(separated.endTick).toBe(850);
    expect(separated.idleTicks).toBe(100);
});

test('spare units: the producer\'s output less the reserve\'s remaining need, kept by the producer and used later', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const rate = { floor: XP99 / 100, realistic: XP99 / 100 };
    const mini: IronmanActivity[] = [
        { id: 'quest', label: 'Quest', guideOrder: 1, kind: 'quest', qp: MAX_QP, ticks: { floor: 10, realistic: 10 }, xp: { woodcutting: 159_685 }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'wc', label: 'Wc', guideOrder: 2, kind: 'skill', train: { skill: 'woodcutting', toLevel: 99, xpPerTick: rate }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'fm', label: 'Fm', guideOrder: 3, kind: 'skill', requires: ['wc'], train: { skill: 'firemaking', toLevel: 99, xpPerTick: rate }, evidence: 'ESTIMATE', source: 'test' },
        {
            id: 'use', label: 'Use', guideOrder: 4, kind: 'skill', requires: ['wc'], evidence: 'ESTIMATE', source: 'test',
            spare: { from: 'wc', unitXp: 1687.5, reserve: { id: 'fm', unitXp: 2250 }, keepTicks: { floor: 1, realistic: 1 }, useTicks: { floor: 3, realistic: 3 }, xp: { fletching: 1037.5 } },
        },
    ];
    for (const [order, wcStart] of [[['wc', 'fm', 'use', 'quest'], 0], [['quest', 'wc', 'fm', 'use'], 159_685]] as const) {
        const r = simulateIronmanSchedule(order, mini, snapshot, 'realistic');
        const units = Math.floor((XP99 - wcStart) / 1687.5 - XP99 / 2250);
        const step = (id: string) => r.order.find(s => s.id === id)!;
        // The producer banks every unit it keeps: the reserve's and the spare ones, 1 tick each here.
        expect(step('wc').workTicks).toBe(100 - Math.floor(wcStart / rate.realistic) + Math.ceil(units + XP99 / 2250));
        expect(step('use').workTicks).toBe(units * 3);
        expect(step('use').xpGained.fletching).toBe(units * 1037.5);
    }
    // A reserve that is done before the producer keeps no units; a spare user needs its producer in requires.
    const early = simulateIronmanSchedule(['fm', 'wc', 'use', 'quest'], mini.map(a => (a.id === 'fm' ? { ...a, requires: [] } : a)), snapshot, 'realistic');
    expect(early.order.find(s => s.id === 'use')!.workTicks).toBe(Math.floor(XP99 / 1687.5) * 3);
    expect(() => validateIronmanActivities(mini.map(a => (a.id === 'use' ? { ...a, requires: [] } : a)))).toThrow(/not in requires/);
});

test('slideToFeasible keeps a seed order and moves each gated row to the first point its gates hold', () => {
    const rate = { floor: XP99 / 100, realistic: XP99 / 100 };
    const mini: IronmanActivity[] = [
        { id: 'chop', label: 'Chop', guideOrder: 1, kind: 'skill', minLevel: { mining: 70 }, train: { skill: 'woodcutting', toLevel: 99, xpPerTick: rate }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'quest', label: 'Quest', guideOrder: 2, kind: 'quest', qp: MAX_QP, ticks: { floor: 10, realistic: 10 }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'mine', label: 'Mine', guideOrder: 3, kind: 'skill', train: { skill: 'mining', toLevel: 99, xpPerTick: rate }, evidence: 'ESTIMATE', source: 'test' },
    ];
    const byId = new Map(mini.map(a => [a.id, a]));
    // The gated chop waits for mining; the quest keeps its place before them.
    expect(slideToFeasible(['chop', 'quest', 'mine'], byId, 'realistic')).toEqual(['quest', 'mine', 'chop']);
    expect(slideToFeasible(['quest', 'mine', 'chop'], byId, 'realistic')).toEqual(['quest', 'mine', 'chop']);
    // No row can run: null.
    const stuck = new Map([['chop', mini[0]!]]);
    expect(slideToFeasible(['chop'], stuck, 'realistic')).toBeNull();
});

test('slideToFeasible waits for the coins of a shelf purchase, as the simulator does', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const rate = { floor: XP99 / 100, realistic: XP99 / 100 };
    const mini: IronmanActivity[] = [
        { id: 'fund', label: 'Fund', guideOrder: 1, kind: 'quest', qp: MAX_QP, ticks: { floor: 10, realistic: 10 }, coins: { gain: 10, source: 'test' }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'buy', label: 'Buy', guideOrder: 2, kind: 'skill', train: { skill: 'fletching', toLevel: 99, xpPerTick: rate },
            coins: { shelf: { id: 'test-shelf', cost: 40, unitXp: XP99 }, source: 'test' }, evidence: 'ESTIMATE', source: 'test' } as IronmanActivity,
        { id: 'more', label: 'More', guideOrder: 3, kind: 'prep', ticks: { floor: 10, realistic: 10 }, coins: { gain: 10, source: 'test' }, evidence: 'ESTIMATE', source: 'test' },
    ];
    const byId = new Map(mini.map(a => [a.id, a]));
    // One 40-coin shelf item needs both 10-coin rewards on top of the 25 start coins.
    const slid = slideToFeasible(['fund', 'buy', 'more'], byId, 'realistic');
    expect(slid).toEqual(['fund', 'more', 'buy']);
    expect(() => simulateIronmanSchedule(slid!, mini, snapshot, 'realistic')).not.toThrow();
});

test('setupTicks add foreground ticks to a train step only while it has XP to gain, and block host absorption', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const train = { skill: 'fletching' as const, toLevel: 99, xpPerTick: { floor: XP99 / 100, realistic: XP99 / 100 } };
    const mini: IronmanActivity[] = [
        { id: 'host', label: 'Host', guideOrder: 1, kind: 'skill', qp: MAX_QP, ticks: { floor: 500, realistic: 500 }, deadTicks: { floor: 400, realistic: 400 }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'guest', label: 'Guest', guideOrder: 2, kind: 'skill', inside: 'host', train, setupTicks: { floor: 30, realistic: 30 }, evidence: 'ESTIMATE', source: 'test' },
        { id: 'again', label: 'Again', guideOrder: 3, kind: 'skill', train, setupTicks: { floor: 30, realistic: 30 }, evidence: 'ESTIMATE', source: 'test' },
    ];
    // The guest's supplies arrive only after its setup trip, so it cannot run inside the earlier host window.
    const r = simulateIronmanSchedule(['host', 'guest', 'again'], mini, snapshot, 'realistic');
    expect(r.order[1]!.absorbedTicks).toBe(0);
    expect(r.order[1]!.workTicks).toBe(130);
    expect(r.idleTicks).toBe(400);
    expect(r.order[2]!.workTicks).toBe(0);

    // Shipped Fletching row: willow longbows from logs the row chops itself, with no stun guest, no coins and no
    // arrows for Ranged (its ammunition comes from shops).
    const activities = loadIronmanActivities();
    const willow = activities.find(a => a.id === 'fletch-willow')!;
    expect(willow.inside).toBeUndefined();
    expect(willow.coins).toBeUndefined();
    expect(willow.requires).toContain('wc-3t-draynor');
    expect(activities.some(a => a.requires?.includes('fletch-arrows'))).toBe(false);
    const guide = simulateIronmanSchedule(guideStaticOrder(activities), activities, snapshot, 'realistic');
    const fletch = guide.order.find(s => s.id === 'fletch-willow')!;
    expect(fletch.absorbedTicks).toBe(0);
    expect(guide.boards.find(b => b.id === 'fletching')!.finish!).toBe(fletch.end);
    // The spare willow logs of wc-3t-draynor (its logs less those fm-willows still needs) are banked and cut at the
    // bank before fletch-willow. Each schedule has its own count: quests before wc-3t-draynor leave it fewer logs.
    const banked = activities.find(a => a.id === 'fletch-banked-willows')!;
    expect(willow.requires).toContain('fletch-banked-willows');
    expect(banked.spare).toMatchObject({ from: 'wc-3t-draynor', reserve: { id: 'fm-willows' } });
    // fm-willows burns those logs on the Draynor lines; its rate counts the bank trips (ironman-plan-stages fm-willows).
    expect(activities.find(a => a.id === 'fm-willows')).toMatchObject({ place: 'draynor', train: { xpPerTick: { floor: 438.7, realistic: 417.6, evidence: 'MEASURED' } } });
    for (const r of [guide, optimizedFrozen('realistic')]) {
        const wc = r.order.find(s => s.id === 'wc-3t-draynor')!, fm = r.order.find(s => s.id === 'fm-willows')!;
        const bankedStep = r.order.find(s => s.id === 'fletch-banked-willows')!;
        // fm-willows keeps the logs for the Firemaking XP it still needs when wc-3t-draynor runs. Rows between the two
        // that give Firemaking XP make fm-willows itself gain less than that, so its own gain is not the count.
        const wcAt = r.order.indexOf(wc);
        const fmBefore = r.order.slice(0, wcAt).reduce((sum, s) => sum + (s.xpGained.firemaking ?? 0), 0);
        const kept = r.order.indexOf(fm) < wcAt ? 0 : Math.max(0, XP99 - fmBefore) / 2250;
        const made = wc.xpGained.woodcutting! / 1687.5;
        const logs = Math.max(0, Math.floor(made - kept));
        // Each spare log is cut and strung (cut 1,037.5 + string 1,037.5).
        expect(bankedStep.xpGained.fletching).toBe(logs * 2075);
        expect(bankedStep.workTicks).toBe(Math.ceil(logs * 3.57));
        // wc-3t-draynor banks the logs fm-willows keeps and the spare ones.
        // Its route chain calibration scales the chop and bank ticks.
        const wcRow = activities.find(a => a.id === 'wc-3t-draynor')!;
        const chopTicks = Math.ceil(wc.xpGained.woodcutting! / wcRow.train!.xpPerTick.realistic);
        expect(wc.workTicks).toBe(calibratedWork(wcRow, 'realistic', chopTicks + Math.ceil((logs + Math.min(made, kept)) * 0.887),
            id => r.order.findIndex(s => s.id === id) < wcAt && r.order.some(s => s.id === id)));
        expect(bankedStep.end).toBeLessThanOrEqual(r.order.find(s => s.id === 'fletch-willow')!.start);
    }

    expect(() => validateIronmanActivities([
        { id: 'x', label: 'X', guideOrder: 1, kind: 'prep', qp: MAX_QP, setupTicks: { floor: 1, realistic: 1 }, evidence: 'ESTIMATE', source: 'test' },
    ])).toThrow(/setupTicks without train/);
});

test('fresh strict start: no early dragon bones, 3t Draynor uses the steel axe, Shilo is quest-gated', () => {
    const activities = loadIronmanActivities();
    const byId = new Map(activities.map(a => [a.id, a]));
    expect(byId.has('pray-43-unlock')).toBe(false);
    // The Restless Ghost alone meets every Prayer 43 gate.
    expect(byId.get('restless-ghost')!.xp!.prayer!).toBeGreaterThanOrEqual(xpForLevel(43));
    // The steel axe from Bob's on Fight Arena's coins. A smithed adamant axe chops faster, but its Mining 70 and Smithing
    // 71 gates move the row late in the realistic order (the row's source). No rune axe.
    expect(byId.get('wc-3t-draynor')!.requires).toEqual(['fight-arena']);
    expect(byId.get('wc-3t-draynor')!.coins!.cost).toBe(200);
    expect(byId.has('adamant-axe')).toBe(false);
    expect(byId.has('rune-axe-smith')).toBe(false);
    expect(byId.get('fish-3t-shilo')!.requires).toContain('shilo-village');
    // Mining 99 is the zoo iron with the knife reset, not the respawn-bound Shilo gem rocks. The knife makes any pickaxe
    // mine at the rune rate there (hosted run 47657537329), so the row needs only the knife (fletch-10-unlock takes it
    // from its spawn) and the steel rung is gone.
    expect(byId.get('mine-zoo-iron')!.requires).toEqual(['fletch-10-unlock']);
    expect(byId.has('pickaxe-upgrade')).toBe(false);
    // The row pays 32,000 banked coins for the pickaxe; plan-row-live.ts farms only a shortfall of that cost.
    expect(byId.get('rune-pickaxe')!.coins).toMatchObject({ cost: 32000 });
    expect(byId.get('rune-pickaxe')!.coins!.gain).toBeUndefined();
    expect(byId.has('mine-craft-shilo')).toBe(false);
    expect(byId.has('dueling-rings')).toBe(false);

    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const ids = optimizedFrozen('realistic').order.map(s => s.id);
    expect(ids.indexOf('fight-arena')).toBeLessThan(ids.indexOf('wc-3t-draynor'));
    expect(ids.indexOf('shilo-village')).toBeLessThan(ids.indexOf('fish-3t-shilo'));
}, OPTIMIZER_TIMEOUT_MS);

test('optimized schedule meets the board rules: every step feeds or unlocks a board, walks and waits are counted', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    for (const mode of ['floor', 'realistic'] as const) {
        const opt = optimizedFrozen(mode);
        const audit = auditBoardRules(opt);
        expect(audit.deadSteps).toEqual([]);
        expect(audit.travelLegs).toBe(opt.order.filter(s => s.travelTicks > 0).length);
        expect(audit.travelTicks).toBe(opt.order.reduce((sum, s) => sum + s.travelTicks, 0));
        expect(audit.notStrict).toEqual([]);
        // wc-36-unlock (an ESTIMATE rate) trains only when the order puts it before wc-3t-draynor (floor mode).
        // magic-curse-99 (an ESTIMATE setup) trains only the Magic that quest XP, the Superheat row and the capped alch
        // row leave: an optimum that runs smith-superheat-shop-99 before the alch row reaches 99 with no Curse casts,
        // and one that runs the alch row first leaves it the rest (973 ticks in the floor optimum, also feeding Runecraft).
        expect(audit.unmeasured.filter(id => id !== 'wc-36-unlock' && id !== 'magic-curse-99')).toEqual(['smith-15-unlock']);
        // No ordering rule for quests that feed only the QP board: travel is priced by distance (ironman-travel.json), so a
        // small quest done while the account is already at its place can beat a later trip back, even when it delays a
        // board that finishes before QP (Cook's Assistant before Legends' Quest in the realistic schedule).
    }
}, OPTIMIZER_TIMEOUT_MS);

test('validateIronmanActivities and parseCliMode fail fast on invalid rates or flags', () => {
    expect(() => parseCliMode(['--mode=bogus'])).toThrow(/Invalid --mode=bogus/);
    expect(parseCliMode(['--mode=floor'])).toBe('floor');
    expect(parseCliMode([])).toBe('realistic');

    expect(() => validateIronmanActivities([
        {
            id: 'bad-rate',
            label: 'Bad rate',
            guideOrder: 1,
            kind: 'skill',
            qp: MAX_QP,
            train: { skill: 'mining', toLevel: 99, xpPerTick: { floor: 0, realistic: 10 } },
            evidence: 'ESTIMATE',
            source: 'test',
        },
    ])).toThrow(/xpPerTick\.floor/);
});

test('projectedBoardRank places times strictly against top-21 rows and max-level ties', () => {
    const rows: HiscoreEntry[] = Array.from({ length: 21 }, (_, i) => ({
        rank: i + 1,
        name: `p${i + 1}`,
        level: i < 19 ? 99 : 98,
        ticks: 1000 + i * 500,
    }));

    expect(projectedBoardRank(rows, 999)).toMatchObject({ rank: 1, top21: true, gapTo1: -1 });
    expect(projectedBoardRank(rows, 1000)).toMatchObject({ rank: 2, top21: true, gapTo1: 0 });
    expect(projectedBoardRank(rows, 9900)).toMatchObject({ rank: 19, top21: true });
    expect(projectedBoardRank(rows, 12000)).toMatchObject({ rank: 20, top21: true });
    expect(projectedBoardRank(rows, null)).toMatchObject({ rank: null, top21: false });
});

test('projectedBoardRank ranks against the top 21 rows of a full Iron Man board and below a short board', () => {
    const maxed = (n: number): HiscoreEntry[] => Array.from({ length: n }, (_, i) => ({ rank: i + 1, name: `p${i + 1}`, level: 99, ticks: 1000 + i * 100 }));
    // A board of 10 players: a finish after all of them is #11, inside the top 21, and the board has no #21 time.
    expect(projectedBoardRank(maxed(10), 5000)).toMatchObject({ rank: 11, top21: true, top21Ticks: null, gapTo21: null });
    expect(projectedBoardRank(maxed(10), 999)).toMatchObject({ rank: 1, top21: true });
    // Every row of a 107-row board is read, and only the top 21 rank: a finish after #21 is outside the top 21.
    const full = maxed(107);
    expect(projectedBoardRank(full, 3050)).toMatchObject({ rank: null, top21: false, top21Ticks: 3000, gapTo21: 50 });
    expect(projectedBoardRank(full, 2950)).toMatchObject({ rank: 21, top21: true, top21Ticks: 3000 });
    // An Iron Man board lists accounts still training below the finished ones: their ticks are no #10 or #21 time.
    const training = [...maxed(3), ...Array.from({ length: 20 }, (_, i) => ({ rank: i + 4, name: `t${i}`, level: 60, ticks: 400 + i }))];
    expect(projectedBoardRank(training, 5000)).toMatchObject({ rank: 4, top21: true, leaderTicks: 1000, top10Ticks: null, top21Ticks: null });
});

test('cliSnapshotPaths ranks on the Iron Man boards first, the all-players boards second', () => {
    const iron = join('/live', 'ironman-hiscores.json'), all = join('/live', 'hiscores.json');
    const both = (p: string) => p === iron || p === all;
    // A checkout with no live snapshot falls back to research/hiscores-live.json; the Iron Man one is not beside it.
    expect(cliSnapshotPaths([], join('/repo', 'hiscores-live.json'), both)).toEqual({ main: join('/repo', 'hiscores-live.json'), board: 'all players', allPlayers: null });
    expect(cliSnapshotPaths([], all, both)).toEqual({ main: iron, board: 'Iron Man', allPlayers: all });
    expect(cliSnapshotPaths(['--all-players'], all, both)).toEqual({ main: all, board: 'all players', allPlayers: null });
    expect(cliSnapshotPaths([], all, p => p === all)).toEqual({ main: all, board: 'all players', allPlayers: null });
    expect(cliSnapshotPaths(['/x/ironman-hiscores.json', '--order'], all, both)).toMatchObject({ board: 'Iron Man', allPlayers: null });
    const elsewhere = resolve('/y/ironman-hiscores.json');
    expect(cliSnapshotPaths([elsewhere], all, p => p === join(dirname(elsewhere), 'hiscores.json')))
        .toEqual({ main: elsewhere, board: 'Iron Man', allPlayers: join(dirname(elsewhere), 'hiscores.json') });
    expect(cliSnapshotPaths(['/x/hiscores.json'], all, both)).toMatchObject({ board: 'all players', allPlayers: null });
});

test('rankOptimizationLevers weights early activities with high downstream board count above late grinds', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const opt = optimizedFrozen('realistic');
    const levers = rankOptimizationLevers(opt, 20);
    expect(levers.length).toBeGreaterThan(5);
    for (let i = 1; i < levers.length; i++) {
        expect(levers[i - 1]!.boardTicksSaved10Pct).toBeGreaterThanOrEqual(levers[i]!.boardTicksSaved10Pct);
    }
    // The Slayer and Runecraft tails and the long Fremennik row can lead; an early step that gates many boards stays near the top.
    expect(levers.slice(0, 4).some(l => l.downstreamBoards > 10)).toBe(true);
    expect(xpForLevel(99)).toBe(XP99);
}, OPTIMIZER_TIMEOUT_MS);

test('calibrated ironman-boards.json skill rates match the strict route chain segments and server XP bounds', () => {
    const byId = new Map(loadIronmanActivities().map(a => [a.id, a]));
    // A row priced from its strict segment: realistic = train XP / (segment ticks - walk-in - setupTicks) pooled over seeds
    // 7, 8, 9, so the plan gives the segment's measured total for the measured XP span; floor = the best seed.
    const strictRate = (id: string, xp: number[]) => {
        const a = byId.get(id)!;
        const work = a.strict!.ticks.map(t => t - (a.strict!.travel ?? 0) - (a.setupTicks?.realistic ?? 0));
        return Math.round(xp.reduce((x, y) => x + y, 0) / work.reduce((x, y) => x + y, 0) * 100) / 100;
    };
    // Trout 1,750 XP / Salmon 2,250 XP at 25x over 3.00t/fish -> max 750 XP/t pure Salmon.
    expect(byId.get('cook-catherby')?.train?.xpPerTick).toMatchObject({ floor: 624.23, realistic: 613.82, evidence: 'MEASURED' });
    expect(strictRate('cook-catherby', [917750, 918250, 917000])).toBe(613.82);
    expect(byId.get('cook-catherby')!.train!.xpPerTick.floor).toBeLessThan(750);
    // 28-essence Distentor trips and the fire craft on foot from Al Kharid.
    expect(byId.get('rc-fire-yanille')?.train?.xpPerTick).toMatchObject({ floor: 20.05, realistic: 20.01, evidence: 'MEASURED' });
    expect(strictRate('rc-fire-yanille', [920325, 917000, 918400])).toBe(20.01);
    // Zoo iron with the knife reset to Mining 99 (1,030 ores, 901,250 XP).
    expect(byId.get('mine-zoo-iron')?.train?.xpPerTick).toMatchObject({ floor: 267.83, realistic: 267.7, evidence: 'MEASURED' });
    // Steel axe, Woodcutting to 99 at Draynor with the willows burnt beside the trees; the 190-tick walk from Lumbridge
    // is the plan's travel.
    expect(byId.get('wc-3t-draynor')?.train).toMatchObject({ side: { firemaking: 1.00278 }, xpPerTick: { floor: 143.2, realistic: 141.08, evidence: 'MEASURED' } });
    expect(byId.get('wc-3t-draynor')?.strict?.travel).toBe(190);
    expect(strictRate('wc-3t-draynor', [989500, 989500, 989500])).toBe(141.08);
    // Banked fly fishing at Shilo with the feather reserve (Wave C code).
    expect(byId.get('fish-3t-shilo')?.train?.xpPerTick).toMatchObject({ floor: 243.11, realistic: 242.26, evidence: 'MEASURED' });
    // Thieving 57 to 99 on the strict route (880,935 XP) with a strict account's food, stalls and bank trips, under
    // the 722 XP/t of the Lv99 cold bench (PR #1757).
    expect(byId.get('thieve-knights')?.train?.xpPerTick).toMatchObject({ floor: 674.01, realistic: 654.32, evidence: 'MEASURED' });
    expect(strictRate('thieve-knights', [880935, 880935, 880935])).toBe(654.32);
    expect(byId.get('knight-coins')?.coins?.gain).toBe(1374);
    expect(byId.get('knight-coins')?.coins?.perTick).toBeUndefined();
    expect(byId.get('thieve-knights')!.train!.xpPerTick.floor).toBeLessThan(722);
    // The furnace loop with the account's Mining 99: 1,247 ores, 599 smelts, 96 platebodies, 119 bars banked.
    const smith = byId.get('smith-iron-furnace')?.train;
    expect(smith?.xpPerTick).toMatchObject({ floor: 32.43, realistic: 32.19, evidence: 'MEASURED' });
    expect(smith?.side).toEqual({ mining: 2.23964 });
    expect(strictRate('smith-iron-furnace', [487188, 487188, 487188])).toBe(32.19);
    // Walks Ardougne -> Draynor -> Al Kharid -> Varrock west.
    expect(byId.get('smith-iron-furnace')?.setupTicks).toMatchObject({ floor: 232 + 132 + 150, realistic: 234 + 204 + 152, evidence: 'MEASURED' });
    // The rate is the Yanille druid segment less its lockpick fetch (972 ticks, extra:lockpick-trip). The stage takes
    // goutweed, which needs no lockpick (no setupTicks), at 35.5 ticks a herb against the druids' 38.1-39.5 (hosted run
    // 50375250671, food and eating included).
    expect(byId.get('herb-druids')?.train?.xpPerTick).toMatchObject({ floor: 15.96, realistic: 15.29, evidence: 'MEASURED' });
    const druidWork = byId.get('herb-druids')!.strict!.ticks.map(t => t - 972);
    expect(Math.round((357018 + 358010 + 351362) / druidWork.reduce((x, y) => x + y, 0) * 100) / 100).toBe(15.29);
    expect(byId.get('herb-druids')?.setupTicks).toBeUndefined();
    expect(byId.get('herb-druids')?.lawRunes).toBeUndefined();
    expect(byId.get('herb-druids')?.minLevel).toEqual({ magic: 61 });
    // The goutweed trip runes (plan-stages.ts GOUTWEED_RUNES_STEP) after Eadgar's Ruse (qp-troll-chain).
    expect(byId.get('herb-druids')?.coins?.cost).toBe(22000);
    expect(byId.get('herb-druids')?.requires).toContain('qp-troll-chain');
    // Curse with the staff of earth on own body and water runes (tools/measure/ironman-own-runes.ts).
    expect(byId.get('magic-66-curse')?.train?.xpPerTick).toMatchObject({ floor: 25.08, realistic: 21.11, evidence: 'MEASURED' });
    // magic-curse-99 splashes every Curse on runes it crafts from essence it mines: Magic 93 to 99 in the strict chain.
    expect(byId.get('magic-curse-99')?.train).toMatchObject({ side: { runecraft: 0.26596 }, xpPerTick: { floor: 39.26, realistic: 38.74, evidence: 'MEASURED' } });
    expect(strictRate('magic-curse-99', [296150, 305950, 300150])).toBe(38.74);
    expect(byId.get('magic-curse-99')?.requires).toEqual(expect.arrayContaining(['smith-iron-furnace', 'ranged-dragons']));
    // Crafting 99 is bankless Entrana glassblowing (plan-stages.ts craft-flax), not flax spinning.
    expect(byId.get('craft-flax')).toMatchObject({ place: 'draynor', train: { xpPerTick: { floor: 60.56, realistic: 59.82 } } });
    expect(strictRate('craft-flax', [264625, 257875, 261500])).toBe(59.82);
    expect(byId.get('ranged-dragons')?.train?.xpPerTick).toMatchObject({ floor: 79.59, realistic: 77.21, evidence: 'MEASURED' });
    expect(byId.get('fletch-willow')?.train?.xpPerTick).toMatchObject({ floor: 311.79, realistic: 293.56, evidence: 'MEASURED' });
});

test('strict Magic and Smithing rows buy no runes: other bot farms empty the rune shops', () => {
    const activities = loadIronmanActivities();
    const byId = new Map(activities.map(a => [a.id, a]));
    for (const id of ['magic-66-curse', 'magic-curse-99', 'smith-iron-furnace']) {
        const a = byId.get(id)!;
        expect(a.coins?.shelf).toBeUndefined();
        expect(a.coins?.back).toBeUndefined();
    }
    // The runes are the account's own: both talismans come before the first cast.
    expect(byId.get('magic-66-curse')?.requires).toEqual(expect.arrayContaining(['curse-kit', 'water-talisman', 'body-talisman']));
    // The staff and the Runecraft 5 trip are a row of their own: quest XP can leave magic-66-curse nothing to train,
    // and a train step's setupTicks apply only while it trains.
    expect(byId.get('curse-kit')).toMatchObject({ kind: 'prep', requires: ['rune-mysteries'], ticks: { floor: 245, realistic: 246 } });
    expect(byId.get('magic-66-curse')?.setupTicks).toBeUndefined();
    expect(byId.get('magic-curse-99')?.requires).toContain('magic-66-curse');
    expect(activities.some(a => coinShelves(a).some(sh => sh.id === 'magic-guild-nature'))).toBe(false);
    // The one rune shelf: Lundail's natures (250 on every logged visit; the guild shelf read 0). The alch row and
    // Superheat share its one stock of 250 and its restock, and Superheat buys a fixed 120 (the alch row's need, less
    // the restock before it, stays on the shelf).
    const runeShelves = activities.flatMap(a => coinShelves(a).filter(sh => !sh.id.includes('staff')).map(sh => [a.id, sh.id, sh.stock, sh.restockTicks, sh.units]));
    expect(runeShelves.sort()).toEqual([
        ['magic-alch-lundail', 'lundail-nature', 250, 300, undefined],
        ['smith-superheat-shop-99', 'lundail-nature', 250, 300, 120],
    ]);
    // Superheat needs only its spell's Magic 43 (magic_spells.dbrow magic_spell_superheat), not the guild door's 66,
    // and each nature gives one cast of Magic XP.
    expect(byId.get('smith-superheat-shop-99')).toMatchObject({ minLevel: { magic: 43 }, train: { side: { mining: 2.0372 } } });
    expect(coinShelves(byId.get('smith-superheat-shop-99')!)[0]!.gives).toEqual({ magic: 1325 });
    // The fire quests fight in melee (packages/workers/src/quest/fire-spells.ts fireMelee): no Magic gate, no rune coins.
    for (const id of ['tree-gnome-village', 'fight-arena', 'grand-tree']) {
        const a = byId.get(id)!;
        expect(a.minLevel?.magic).toBeUndefined();
        expect(a.minLevel).toMatchObject({ attack: 83, strength: 83, prayer: 43 });
        expect(a.source).toContain('melee');
    }
    expect(byId.get('fight-arena')!.coins!.cost).toBe(5);
});

test('strict proofs: every activity has a strict proof from a new account and realistic + travel >= slowest seed', () => {
    const activities = loadIronmanActivities();
    const strict = activities.filter(a => a.strict).map(a => a.id).sort();
    expect(strict).toEqual(activities.map(a => a.id).sort());
    const schedRealistic = simulateIronmanSchedule(loadIronmanSeeds('realistic')[0]!, activities, loadFullHiscoreBoards(FROZEN_HISCORES), 'realistic');
    const schedWork = new Map(schedRealistic.order.map(s => [s.id, s.workTicks]));
    for (const a of activities.filter(x => x.strict)) {
        // The realistic row and the segment's walk in (charged as travel) are never faster than the slowest strict seed.
        // A train row from level 1: its setup ticks, the XP of its target level at its realistic rate, and the bank
        // trips (keepTicks) of each unit it makes for a spare row; a spare row uses its scheduled spare units.
        const made = (unitXp: number) => xpForLevel(a.train!.toLevel) / unitXp;
        const keep = a.train
            ? activities.filter(u => u.spare?.from === a.id)
                .reduce((n, u) => n + Math.ceil(made(u.spare!.unitXp) * u.spare!.keepTicks.realistic), 0)
            : 0;
        const realistic = a.ticks?.realistic
            ?? (a.spare
                ? schedWork.get(a.id)!
                : (a.setupTicks?.realistic ?? 0) + xpForLevel(a.train!.toLevel) / a.train!.xpPerTick.realistic + keep);
        expect(realistic + (a.strict!.travel ?? 0)).toBeGreaterThanOrEqual(Math.max(...a.strict!.ticks));
    }
    expect(() => validateIronmanActivities([{ ...activities.find(a => a.id === 'thieve-knights')!, strict: { segment: 'r 01-x', run: '1', ticks: [9, 9, 9], travel: 9 } }]))
        .toThrow(/invalid strict proof/);
    const audit = auditBoardRules(optimizedFrozen('realistic'));
    for (const id of strict) expect(audit.notStrict).not.toContain(id);
    expect(audit.notStrict).toEqual([]);

    const base = { label: 'X', guideOrder: 1, kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, source: 'test' };
    expect(() => validateIronmanActivities([{ ...base, id: 'x', evidence: 'ESTIMATE', strict: { segment: 'r 01-x', run: '1', ticks: [1, 1, 1] } }]))
        .toThrow(/strict proof but evidence ESTIMATE/);
    expect(() => validateIronmanActivities([{ ...base, id: 'x', evidence: 'MEASURED', strict: { segment: 'r 01-x', run: '1', ticks: [1, 1] as unknown as [number, number, number] } }]))
        .toThrow(/invalid strict proof/);
    // A lump row's proof may name a span of segments.
    expect(() => validateIronmanActivities([{ ...base, id: 'x', evidence: 'MEASURED', strict: { segment: 'r 03-a..08-b', run: '1', ticks: [1, 1, 1] } }])).not.toThrow();
    expect(() => validateIronmanActivities([{ ...base, id: 'x', evidence: 'MEASURED', strict: { segment: 'r 03-a..b', run: '1', ticks: [1, 1, 1] } }]))
        .toThrow(/invalid strict proof/);
}, OPTIMIZER_TIMEOUT_MS);

test('rows are never faster than a kit bench of the same work, which only skips the gathering', () => {
    const byId = new Map(loadIronmanActivities().map(a => [a.id, a]));
    // Kit benches (haggis-boards.json, research/quest-points-board.md) and the strict Rimmington gather plus hand-in.
    // qp-free-late: the six free-quest kit benches (2,903) less Shield of Arrav, at most its strict 228 ticks.
    const kitBest: Record<string, number> = { 'qp-free-late': 2903 - 228, 'legends-quest': 4085, watchtower: 1977, 'heroes-quest': 1526, 'dorics-quest': 239 + 18 };
    for (const [id, best] of Object.entries(kitBest)) expect(byId.get(id)!.ticks!.floor).toBeGreaterThanOrEqual(best);
});

test('coins: a step waits for its cost, quest rewards and knight income pay for it, and the balance never goes negative', () => {
    const activities = loadIronmanActivities();
    const byId = new Map(activities.map(a => [a.id, a]));
    // Heroes' Quest costs more than the strict start and the early free quests hold.
    expect(byId.get('heroes-quest')!.coins!.cost!).toBeGreaterThan(byId.get('qp-free-early')!.coins!.gain!);
    for (const mode of ['floor', 'realistic'] as const) {
        const opt = optimizedFrozen(mode);
        expect(opt.order.every(s => s.coinsAfter >= 0)).toBe(true);
        const pick = opt.order.findIndex(s => s.id === 'heroes-quest');
        // The coins held before it pay, or a farm at the knights (a done farm row) pays the shortfall first.
        const held = opt.order[pick - 1]!.coinsAfter >= byId.get('heroes-quest')!.coins!.cost!;
        const farmed = opt.order[pick]!.coinFarmTicks > 0 && opt.order.slice(0, pick).some(s => byId.get(s.id)!.coins?.farm);
        expect(held || farmed).toBe(true);
    }
    const base = { label: 'X', guideOrder: 1, kind: 'quest' as const, ticks: { floor: 1, realistic: 1 }, evidence: 'ESTIMATE' as const, source: 'test' };
    expect(() => validateIronmanActivities([{ ...base, id: 'x', qp: MAX_QP, coins: { cost: -1, source: 's' } }])).toThrow(/invalid coins/);
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    // A new account holds the 25 tutorial coins.
    const buy = { ...base, id: 'buy', qp: MAX_QP, coins: { cost: 30, source: 's' } };
    expect(() => simulateIronmanSchedule(['buy'], [buy], snapshot, 'realistic')).toThrow(/requires 30 coins \(have 25\)/);
});

test('coin farm: after a farm step, a shortfall is farmed at its rate before the costly step', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, kind: 'quest' as const, evidence: 'ESTIMATE' as const, source: 'test' };
    const farmStep = { ...base, id: 'farm', label: 'Farm', place: 'ardougne', ticks: { floor: 100, realistic: 100 }, coins: { perTick: 10, farm: true, source: 's' } };
    const buy = { ...base, id: 'buy', label: 'Buy', guideOrder: 2, place: 'ardougne', qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, coins: { cost: 1525, source: 's' } };
    const r = simulateIronmanSchedule(['farm', 'buy'], [farmStep, buy], snapshot, 'realistic');
    const step = r.order.find(s => s.id === 'buy')!;
    // The 25 start coins and 100 ticks of 1,000 coins; the other 500 take 50 more ticks at the farm before the purchase.
    expect(step.coinFarmTicks).toBe(50);
    expect(step.start).toBe(150);
    expect(step.coinsAfter).toBe(0);
    // With no farm step the purchase waits for coins that never come.
    expect(() => simulateIronmanSchedule(['buy', 'farm'], [farmStep, buy], snapshot, 'realistic')).toThrow(/requires 1525 coins/);
});

test('coins.shelf: units follow the XP still to gain on a shared shelf; coins.back stops at the units the producer made', () => {
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const base = { guideOrder: 1, evidence: 'ESTIMATE' as const, source: 'test' };
    const rate = { floor: 1000, realistic: 1000 };
    const bank = { ...base, id: 'bank', label: 'Bank', kind: 'quest' as const, qp: MAX_QP, ticks: { floor: 1, realistic: 1 }, coins: { gain: 1_000_000, source: 's' } };
    const make = { ...base, id: 'make', label: 'Make', kind: 'skill' as const, requires: ['bank'],
        train: { skill: 'smithing' as const, toLevel: 99, xpPerTick: rate }, coins: { cost: 500, shelf: { id: 'runes', cost: 20, unitXp: 2000 }, source: 's' } };
    const use = { ...base, id: 'use', label: 'Use', kind: 'skill' as const, requires: ['make'],
        train: { skill: 'magic' as const, toLevel: 99, xpPerTick: rate },
        coins: { shelf: { id: 'runes', cost: 20, unitXp: 5000 }, back: { unitXp: 5000, each: 336, from: 'make', fromUnitXp: 40_000 }, source: 's' } };
    const r = simulateIronmanSchedule(['bank', 'make', 'use'], [bank, make, use], snapshot, 'realistic');
    const at = (id: string) => r.order.find(s => s.id === id)!;
    const price = (from: number, n: number) => Array.from({ length: n }, (_, i) => shelfUnitPrice(20, from + i)).reduce((a, b) => a + b, 0);
    const made = Math.ceil(at('make').xpGained.smithing! / 2000);
    const casts = Math.ceil(at('use').xpGained.magic! / 5000);
    // The second step's runes continue up the shelf's curve; its coins back stop at the producer's 1 unit a 40,000 XP.
    expect(at('make').coinsAfter).toBe(at('bank').coinsAfter - 500 - price(0, made));
    const back = Math.min(casts, Math.floor(at('make').xpGained.smithing! / 40_000)) * 336;
    expect(back).toBeLessThan(casts * 336);
    expect(at('use').coinsAfter).toBe(at('make').coinsAfter - price(made, casts) + back);
    expect(shelfUnitPrice(20, 0)).toBe(20);
    expect(shelfUnitPrice(20, 500)).toBe(120);
    expect(shelfUnitPrice(20, 900)).toBe(120);
    expect(() => validateIronmanActivities([{ ...use, requires: [] }])).toThrow(/invalid coins.back/);
});

const IRONMAN_BOARDS_FILE_FOR_TEST = join(import.meta.dir, '..', 'src', 'ironman-boards.json');

test('travel between places comes from the world planner matrix, for every place pair the plan uses', () => {
    const boards = JSON.parse(readFileSync(IRONMAN_BOARDS_FILE_FOR_TEST, 'utf8')) as { places: Record<string, string> };
    const travel = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', 'ironman-travel.json'), 'utf8')) as { tiles: Record<string, Record<string, number>> };
    const places = Object.keys(boards.places);
    for (const a of places) for (const b of places) if (a !== b) expect(travel.tiles[a]?.[b]).toBeGreaterThan(0);
    // Falador to Varrock is 241 planner tiles each way; a running account covers about 2 tiles a tick.
    expect(regionTravelTicks('falador', 'varrock', 'floor')).toBe(121);
    expect(regionTravelTicks('falador', 'varrock', 'realistic')).toBe(128);
    expect(regionTravelTicks('falador', 'falador', 'realistic')).toBe(0);
    // A place outside the matrix (a test fixture) pays the flat fallback.
    expect(regionTravelTicks('nowhere', 'varrock', 'realistic')).toBe(32);
});

test('a move teleports with law runes: chaos druid kills drop them, and the Lundail and Regicide visits top them up to 24', () => {
    // Falador to Varrock: 241 walked tiles; with runes held the Varrock Teleport and a 37-tile walk.
    const walk = regionTravel('falador', 'varrock', 'realistic');
    const tele = regionTravel('falador', 'varrock', 'realistic', true);
    expect(walk).toEqual({ ticks: 128, laws: 0 });
    expect(tele.laws).toBe(1);
    expect(tele.ticks).toBeLessThan(walk.ticks / 3);
    // Varrock Teleport needs no quest, so the early caster (no quest done) casts it too.
    const early = regionTravel('falador', 'varrock', 'realistic', true, undefined, true);
    expect(early.laws).toBe(1);
    expect(early.ticks).toBeLessThan(walk.ticks / 3);
    // The Magic Guild law shelf reads empty live. herb-druids takes its herbs from goutweed, which spends laws and gives none;
    // the Lundail visits of lundail-runes and regicide buy laws up to 24 (a float).
    const sources = loadIronmanActivities().filter(a => a.lawRunes).map(a => [a.id, a.lawRunes!.count, !!a.lawRunes!.float]);
    expect(sources).toEqual([['lundail-runes', 24, true], ['regicide', 24, true]]);
    expect(lawsAfter(5, { lawRunes: { count: 24, float: true, evidence: 'CODE-READ', source: '' } })).toBe(24);
    expect(lawsAfter(30, { lawRunes: { count: 24, float: true, evidence: 'CODE-READ', source: '' } })).toBe(30);
    expect(lawsAfter(5, { lawRunes: { count: 140, evidence: 'CODE-READ', source: '' } })).toBe(145);
    expect(lawsAfter(5, {})).toBe(5);
    for (const mode of ['floor', 'realistic'] as const) {
        const opt = optimizedFrozen(mode);
        let place: string | undefined, farmPlace: string | undefined;
        let laws = 0, qp = 0;
        const done = new Set<string>();
        for (const s of opt.order) {
            const a = loadIronmanActivities().find(x => x.id === s.id)!;
            // A coin farm before the step (at the farm row's place) is where its move starts.
            if (s.coinFarmTicks > 0 && farmPlace) place = farmPlace;
            if (s.travelTicks > 0 && place && a.place) {
                const walkTicks = regionTravelTicks(place, a.place, mode, done);
                // With no laws every move walks, at the walking level of the shortcut quests done so far. With laws a
                // move teleports only when that is faster, and spends its laws: while quests are open, with the
                // teleports that need no quest (teleportEarly).
                if (laws === 0) expect(s.travelTicks).toBe(walkTicks);
                else if (s.travelTicks < walkTicks) {
                    const cast = regionTravel(place, a.place, mode, true, undefined, qp < MAX_QP);
                    expect(s.travelTicks).toBe(cast.ticks);
                    laws -= cast.laws;
                } else expect(s.travelTicks).toBe(walkTicks);
                expect(laws).toBeGreaterThanOrEqual(0);
            }
            if (a.place && (s.workTicks > 0 || (a.qp ?? 0) > 0)) place = a.endPlace ?? a.place;
            if (a.coins?.farm && (a.coins.perTick ?? 0) > 0) farmPlace = a.place;
            laws = lawsAfter(laws, a);
            qp += a.qp ?? 0;
            done.add(s.id);
        }
    }
}, OPTIMIZER_TIMEOUT_MS);

test('a row with an end place moves the account: the next row travels from where the row ends', () => {
    const activities = loadIronmanActivities();
    const boards = JSON.parse(readFileSync(IRONMAN_BOARDS_FILE_FOR_TEST, 'utf8')) as { places: Record<string, string> };
    // The live stages ended at these tiles: Imp Catcher at the Wizards' Tower (3104,3163), Black Knights' Fortress
    // (2959,3339), the Crandor landing (2856,3166), Shilo (2852,2955), the Varrock anvil (3188,3427).
    const ends = Object.fromEntries(activities.filter(a => a.endPlace).map(a => [a.id, a.endPlace]));
    expect(ends).toEqual({
        'smith-superheat-shop-99': 'varrock',
        'fm-30-unlock': 'draynor', 'qp-free-late': 'ardougne', 'imp-catcher': 'draynor', 'qp-early-xp': 'falador',
        'qp-early-late': 'falador', 'dragon-slayer': 'karamja', 'shilo-village': 'shilo', 'smith-iron-furnace': 'varrock',
        'rune-mysteries': 'draynor', 'qp-mid-skilling': 'lumbridge', 'qp-mid-late': 'karamja', 'slayer-99': 'ardougne',
    });
    for (const p of Object.values(ends)) expect(boards.places[p!]).toBeDefined();
    const snap = { takenAt: 'none', boards: new Map() };
    const order = loadIronmanSeeds('realistic')[0]!;
    const run = (acts: IronmanActivity[]) => simulateIronmanSchedule(order, acts, snap, 'realistic').order;
    const withEnd = run(activities);
    const placeOnly = run(activities.map(({ endPlace: _e, ...a }) => a));
    const step = (o: typeof withEnd, id: string) => o.find(s => s.id === id)!;
    // Collect the beads before the knights and leave Ardougne only after Thieving.
    expect(order.slice(order.indexOf('tree-gnome-village'), order.indexOf('witchs-house')+1)).toEqual([
        'tree-gnome-village', 'knight-coins', 'thieve-knights', 'imp-catcher', 'witchs-house',
    ]);
    expect(step(placeOnly, 'knight-coins').travelTicks).toBe(0);
    expect(step(withEnd, 'knight-coins').travelTicks).toBe(0);
    expect(step(placeOnly, 'witchs-house').travelTicks).toBe(regionTravelTicks('ardougne', 'falador', 'realistic', new Set(order.slice(0, order.indexOf('witchs-house')))));
    expect(step(withEnd, 'witchs-house').travelTicks).toBe(regionTravelTicks('draynor', 'falador', 'realistic', new Set(order.slice(0, order.indexOf('witchs-house')))));
    // fish-3t-shilo follows shilo-village, which ends at Shilo: no walk.
    expect(order[order.indexOf('shilo-village') + 1]).toBe('fish-3t-shilo');
    expect(step(placeOnly, 'fish-3t-shilo').travelTicks).toBeGreaterThan(0);
    expect(step(withEnd, 'fish-3t-shilo').travelTicks).toBe(0);
    // Lost City finishes in Lumbridge swamp. Price the glass bank from there, not from Karamja.
    const glass = order.indexOf('craft-flax');
    expect(order[glass - 1]).toBe('qp-mid-skilling');
    expect(step(withEnd, 'craft-flax').travelTicks).toBe(regionTravelTicks('lumbridge', 'draynor', 'realistic', new Set(order.slice(0, glass))));
    // An end place needs a different place to leave.
    const imp = activities.find(a => a.id === 'imp-catcher')!;
    expect(() => validateIronmanActivities(activities.map(a => (a.id === imp.id ? { ...a, endPlace: a.place } : a)))).toThrow(/endPlace/);
    expect(() => validateIronmanActivities(activities.map(a => (a.id === imp.id ? { ...a, place: undefined } : a)))).toThrow(/endPlace/);
});

test('a walk counts on a quest shortcut only once its quest is done', () => {
    // Al Kharid to Catherby: the all-quest route flies a gnome glider (The Grand Tree); with no quests it walks.
    const none = regionTravelTicks('al-kharid', 'catherby', 'realistic', new Set());
    const all = regionTravelTicks('al-kharid', 'catherby', 'realistic', new Set(['tree-gnome-village', 'grand-tree', 'shilo-village', 'qp-troll-chain']));
    expect(none).toBeGreaterThan(all * 2);
    // A later quest done out of order does not open the earlier levels' shortcuts.
    expect(regionTravelTicks('al-kharid', 'catherby', 'realistic', new Set(['grand-tree']))).toBe(none);
});

test('gateChain: the rows a level gate rests on stop where the skill reaches the gate level', () => {
    // tgv needs Prayer 43 (from ghost) and Magic 35 (from imp, which needs Attack 83 from water, which needs Prayer 43).
    // `extra` gives Prayer after Prayer is 43, so tgv does not rest on it; `filler` gives no XP.
    const row = (id: string, minLevel?: IronmanActivity['minLevel'], requires?: string[]) =>
        ({ id, guideOrder: 0, kind: 'quest', minLevel, requires }) as IronmanActivity;
    const rows = [row('filler'), row('ghost'), row('water', { prayer: 43 }), row('imp', { attack: 83 }), row('extra'),
        row('tgv', { prayer: 43, magic: 35 }), row('after', undefined, ['tgv'])];
    const byId = new Map(rows.map(r => [r.id, r]));
    const order = rows.map(r => r.id);
    const gained = new Map<string, Partial<Record<(typeof SKILLS)[number], number>>>([
        ['ghost', { prayer: xpForLevel(43) }], ['water', { attack: xpForLevel(83) }],
        ['imp', { magic: xpForLevel(35) }], ['extra', { prayer: 100 }], ['tgv', { attack: 10 }],
    ]);
    expect([...gateChain('tgv', order, byId, gained, 'up')].sort()).toEqual(['ghost', 'imp', 'water']);
    expect([...gateChain('ghost', order, byId, gained, 'down')].sort()).toEqual(['after', 'imp', 'tgv', 'water']);
    expect([...gateChain('extra', order, byId, gained, 'down')]).toEqual([]);
});

test('a stored seed fits the current rows, and the seeded optimizer is never worse than the seed', () => {
    const activities = loadIronmanActivities();
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const byId = new Map(activities.map(a => [a.id, a]));
    for (const mode of ['floor', 'realistic'] as const) {
        const seeds = loadIronmanSeeds(mode);
        expect(seeds.length).toBe(1);
        const fitted = fitIronmanSeed(seeds[0]!, activities, byId, mode);
        expect(fitted).not.toBeNull();
        expect(new Set(fitted).size).toBe(activities.length);
    }
    // A row the seed does not know goes last; an id the rows do not know is dropped.
    const seed = loadIronmanSeeds('realistic')[0]!;
    const fittedSeed = fitIronmanSeed(['no-such-row', ...seed.slice(1)], activities, byId, 'realistic')!;
    expect(fittedSeed).not.toContain('no-such-row');
    expect(new Set(fittedSeed).size).toBe(activities.length);

    const alone = simulateIronmanSchedule(fitIronmanSeed(seed, activities, byId, 'realistic')!, activities, snapshot, 'realistic');
    const searched = optimizeIronmanSchedule(activities, snapshot, 'realistic', [seed]);
    expect(searched.unfinishedBoards).toBeLessThanOrEqual(alone.unfinishedBoards);
    if (searched.unfinishedBoards === alone.unfinishedBoards) {
        expect(searched.boardTickSum).toBeLessThanOrEqual(alone.boardTickSum);
        if (searched.boardTickSum === alone.boardTickSum) expect(searched.rankSum).toBeLessThanOrEqual(alone.rankSum);
    }
}, OPTIMIZER_TIMEOUT_MS);

test('a row that takes items another row makes requires that row, so a search cannot move it ahead of them', () => {
    const byId = new Map(loadIronmanActivities().map(a => [a.id, a]));
    // smith-15-unlock smelts the two iron bars of The Knight's Sword and the five bronze bars of Tourist Trap
    // (plan-stages.ts smith-15-unlock; the strict segments of both quests take them from the bank).
    expect(byId.get('knights-sword')!.requires).toContain('smith-15-unlock');
    expect(byId.get('tourist-trap')!.requires).toContain('smith-15-unlock');
    // A row whose output feeds later rows names it: no row gives the plan nothing it can see.
    const required = new Set([...byId.values()].flatMap(a => [...(a.requires ?? []), ...(a.suppliedBy ?? []).map(s => s.id)]));
    const sparesFrom = new Set([...byId.values()].flatMap(a => (a.spare ? [a.spare.from] : [])));
    const nothing = [...byId.values()].filter(a => !a.train && !a.xp && !a.qp && !a.lawRunes && !required.has(a.id) && !sparesFrom.has(a.id)
        && !a.coins?.gain && !a.coins?.farm && !a.coins?.perTick).map(a => a.id);
    expect(nothing).toEqual([]);
});

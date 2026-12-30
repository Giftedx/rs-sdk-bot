import { expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countedTicks, countFile, countLog, countText, emptyCount, failedTries, joinLogs, stageLedger, stageLogNames, sumParts, withKeptCounts } from '../scripts/ironman-live-run/stage-clock';
import { RUNNER_SCRIPT } from './live-rows';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { boardIdOf, boardMax, IRONMAN_HISCORES_FILE, ironmanBoards, LIVE_MAX_QP } from '../packages/planner/src/ironman-hiscores';
import { loadIronmanAccountOrder } from '../packages/planner/src/ironman-schedule';
import { blockPasses, goldPasses, type Race, type RaceRun } from '../packages/planner/src/race-splits';
import {
    closedBoards, confirmedRows, lastLogTicks, loggedAt, missedTicks, orderOfPlay, ownOrderTicks, ownRate, PRACTICE_CLOSES_FILE, PRACTICE_TICKS_FILE, practiceFault, readRace, taskPace, usualTicks, withPracticeRows, xpLeftOf,
    type PracticeCloses, type PracticeTicks,
} from './race-read';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';
import { lostText, raceText } from './race';

const read = (text: string) => { const c = emptyCount(); countLog(c, text); return c; };
const head = (time: string, stage: string) => `=== [2026-12-17T${time}.000Z] START ${stage} account=Runner release=abc ===`;
const health = (tick: number) => `[LIVE_HEALTH] tick=${tick} x`;

test('the log count adds every attempt, a relog, and lines cut between two reads', () => {
    const log = [head('01:00:00', 'plan-02'), 'START 3222 3222 0', health(100), health(250), head('02:00:00', 'plan-02'), 'START 3000 3000 0', health(40), health(20), 'note [LIVE_HEALTH] nothing'].join('\r\n') + '\r\n';
    expect(countedTicks(read(log))).toBe(250 + 40 + 20);
    for (const cut of [5, 30, 90, 130, 180]) {
        const parts = read(log.slice(0, cut));
        countLog(parts, log.slice(cut));
        expect(parts).toEqual(read(log));
    }
});

test('a session total counts the ticks after the last health line', () => {
    const lines = [head('01:00:00', 'plan-02'), 'START 1 1 0', health(300), 'LOGOUT logged-out', 'LEDGER ticks=412 xp=1', 'START 1 1 0', health(90), 'LEDGER ticks=60 xp=1', health(60), ''];
    expect(countedTicks(read(lines.join('\n')))).toBe(412 + 90 + 60);
});

test('a health line that comes late, after the session total, starts no session', () => {
    const log = [head('01:00:00', 'plan-02'), 'START 1 1 0', health(100), health(12_006), 'LEDGER ticks=12018 xp=1', health(12_016), ''].join('\n');
    expect(countedTicks(read(log))).toBe(12_018);
});

test('a worker that logs in again and again hides its sessions: the line of its wrapper gives the ticks and the relogs', () => {
    const wrapped = (attempt: number, ticks: number, relogs: number, result = 'ok') => `RETRY_SAFE_STOP attempt=${attempt} RESULT ${result} ticks=${ticks} picks=468 coinsPerTick=13.57 idleTicks=0 hpMin=17 relogs=${relogs} relogFails=0`;
    const seen = [1, 8, 22, 11, 101, 1, 27].map(health);
    const thieve = read([head('01:00:00', 'plan-09'), ...seen, wrapped(1, 1511, 58), 'RESULT ok retry-safe-stop ticks=1511', 'PLAN_ROW_STEP {"step":"knights"}', ''].join('\n'));
    expect(countedTicks(thieve)).toBe(1_511);
    expect(joinLogs([{ stage: 'plan-09', count: thieve }]).clock).toBe(1_511 + 348);
    // A step before the wrapper keeps its session, and the shop after it is a new login.
    const coins = read([
        head('01:00:00', 'plan-08'), 'START 1 1 0', health(300), health(700), 'PLAN_ROW_STEP {"step":"beads"}', 'LOGOUT logged-out', 'LEDGER ticks=817 xp=1',
        health(3), health(40), wrapped(1, 300, 10, 'fail stopped'), health(9), wrapped(2, 200, 5), 'PLAN_ROW_STEP {"step":"knights"}', 'START 1 1 0', 'LEDGER ticks=97 xp=1', '',
    ].join('\n'));
    expect(countedTicks(coins)).toBe(817 + 300 + 200 + 97);
    expect(joinLogs([{ stage: 'plan-08', count: coins }]).clock).toBe(817 + 300 + 200 + 97 + 6 * (1 + 10 + 1 + 5 + 1));
    // A wrapper that never got in has no ticks.
    expect(countedTicks(read([head('01:00:00', 'plan-09'), 'RETRY_SAFE_STOP attempt=1 RESULT fail login: Error: paused', ''].join('\n')))).toBe(0);
});

test('the log tells the kills of each hunt for a drop: those of a quest, and those of a fighter', () => {
    const fighter = (held: boolean) => `RESULT ${held ? 'ok' : 'fail'} ticks=1467 kills=85 looted=1 bankTrips=2 walkTicks=261 hp=57 targetMet=${held} maximum=600 until=fire talisman held=${held} endTicks=0`;
    const { hunts } = read([
        head('01:00:00', 'plan-34'), 'QUEST_SWEEP_KILLS {"item":288,"fights":69,"kills":66,"drops":3,"ticks":782}', fighter(false), fighter(true),
        // The step line says the result again. A fight with no item to wait for is no hunt, and a cut line tells nothing.
        `PLAN_ROW_STEP {"step":"scripts/aio-fighter.ts","result":"${fighter(true)}"}`, 'RESULT ok ticks=500 kills=40 looted=9 bankTrips=0 walkTicks=10 hp=57 targetMet=true maximum=40', 'QUEST_SWEEP_KILLS {"item":288,"kil', '',
    ].join('\n'));
    // The walk of a fighter is no part of the hunt: it takes as long for 5 kills as for 85.
    expect(hunts).toEqual([{ item: 288, kills: 66, drops: 3, ticks: 782 }, ...[0, 1].map(drops => ({ item: 'fire talisman', kills: 85, drops, ticks: 1_206 }))]);
});

test('a step with quotes in its settings closes its own lost try when it passes', () => {
    const step = 'scripts/aio-fighter.ts ardougne_guard "UNTIL_ITEM=body talisman"';
    const lost = [head('01:00:00', 'plan-62'), 'START 1 1 0', health(300), '[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-62: ' + step + ': RESULT fail no route', ''];
    const passed = [head('01:10:00', 'plan-62'), 'START 1 1 0', health(200), 'PLAN_ROW_STEP ' + JSON.stringify({ stage: 'plan-62', step, result: 'RESULT ok ticks=200' }), ''];
    expect(failedTries(countText(lost.join('\n')).tries)?.open).toBe(true);
    expect(failedTries(countText([...lost, ...passed].join('\n')).tries)).toMatchObject({ tries: 1, open: false });
});

test('a board that a later row completed adds no missed ticks to the clock', () => {
    const boards = [{ time: 78_000, end: 77_000, ticks: 7_000 }, { time: 179_000, end: 105_000, ticks: 3_000 }, { time: 120_100, end: 119_000, ticks: 5_000 }];
    expect(missedTicks(boards)).toEqual([1_000, 1_100]);
});

test('a hiscore time that is later than the logs shows which rows miss ticks', () => {
    const rows: { end: number; times: number[]; confirmed: boolean }[] = [
        { end: 1_000, times: [1_010], confirmed: true },
        { end: 2_000, times: [], confirmed: true },
        // The row went on long after its board, so its time tells nothing.
        { end: 3_000, times: [2_100], confirmed: true },
        { end: 4_000, times: [2_500, 3_990], confirmed: true },
        // The logs miss 400 ticks in one of these two rows, and none after them.
        { end: 5_000, times: [], confirmed: false },
        { end: 6_000, times: [6_400], confirmed: false },
        { end: 7_000, times: [7_390], confirmed: true },
        // No board closed since then. A row with no log has no end.
        { end: 8_000, times: [], confirmed: false },
        { end: NaN, times: [8_000], confirmed: false },
    ];
    expect(confirmedRows(rows)).toEqual(rows.map(r => r.confirmed));
});

test('a passed row closes the boards that its receipt shows complete, whatever the plan says', () => {
    const order = [
        { id: 'legends', label: '', ticks: 1, boards: [], quests: true },
        { id: 'druids', label: '', ticks: 1, boards: ['herblore', 'magic'] },
        { id: 'last', label: '', ticks: 1, boards: ['questpoints', 'agility'], quests: true },
    ];
    const row = (at: number, state: { qp: number; skills: Record<string, number> } | null) => ({ at, state });
    const closed = (passes: Record<string, ReturnType<typeof row>>) =>
        Object.fromEntries(closedBoards(order, new Map(Object.entries(passes).map(([id, r]) => [id, { stage: `plan-${id}`, ...r }]))));
    const full = xpForLevel(99);
    // Herblore closes at Legends' Quest, the first receipt with 99. Magic is under 99 after its own row, so it stays open.
    expect(closed({
        druids: row(2, { qp: 100, skills: { herblore: full + 9, magic: full - 1 } }),
        legends: row(1, { qp: 100, skills: { herblore: full, magic: 5 } }),
    })).toEqual({ herblore: 'plan-legends' });
    expect(closed({ last: row(3, { qp: LIVE_MAX_QP, skills: { agility: full } }) })).toEqual({ agility: 'plan-last', questpoints: 'plan-last' });
    // With no receipt the plan says it, and Quest Points stay open while a quest row is left.
    expect(closed({ last: row(3, null) })).toEqual({ agility: 'plan-last' });
    expect(closed({ last: row(3, null), legends: row(1, null) })).toEqual({ agility: 'plan-last', questpoints: 'plan-last' });
});

test('a row to come closes the boards that it closed in practice, while it is still to play', () => {
    const order = [{ id: 'legends', boards: [] as string[] }, { id: 'druids', boards: ['herblore', 'magic'] }];
    const boards = (closes: Record<string, string>, ...passed: string[]) => withPracticeRows(order, closes, new Set(passed)).map(r => r.boards);
    expect(boards({ herblore: 'legends' })).toEqual([['herblore'], ['magic']]);
    expect(boards({ herblore: 'legends' }, 'legends')).toEqual([[], ['herblore', 'magic']]);
    expect(boards({ herblore: 'gone' })).toEqual([[], ['herblore', 'magic']]);
});

test('a row that the runner holds for a later place is forecast at that place', () => {
    const play = (...ids: string[]) => orderOfPlay(ids.map(id => ({ id }))).map(r => r.id);
    expect(play('rune-axe', 'biohazard', 'regicide', 'family-crest', 'legends-quest')).toEqual(['biohazard', 'regicide', 'rune-axe', 'family-crest', 'legends-quest']);
    // The willows come faster with the axe, so it does not wait before them.
    expect(play('rune-axe', 'fletch-willow', 'biohazard', 'family-crest')).toEqual(['rune-axe', 'fletch-willow', 'biohazard', 'family-crest']);
    expect(play('rune-axe', 'legends-quest')).toEqual(['rune-axe', 'legends-quest']);
    expect(play('rune-axe')).toEqual(['rune-axe']);
});

test('the usual ticks of a row are the middle one of its last three passes', () => {
    const pass = (row: string, ticks: number, at: number) => ({ row, ticks, at });
    expect(usualTicks([pass('a', 9_000, 1), pass('a', 500, 2), pass('a', 700, 4), pass('a', 600, 3), pass('b', 0, 1)])).toEqual(new Map([['a', 600], ['b', 0]]));
});

test('only a steady row with one skill and no quest counts its XP left', () => {
    const slayer = { qpGained: 0, skillsCompletedHere: ['slayer'] }, live = (xp: number) => [{ name: 'Attack', xp: 5 }, { name: 'Slayer', xp }], from = { slayer: 98_458 };
    expect(xpLeftOf(slayer, from, live(98_458))).toBe(1);
    expect(xpLeftOf(slayer, from, live(548_458))).toBe(0.5);
    expect(xpLeftOf(slayer, undefined, live(1_200_000))).toBe(0);
    for (const none of [
        xpLeftOf(slayer, from, []), xpLeftOf(undefined, from, live(1)), xpLeftOf({ ...slayer, qpGained: 2 }, from, live(1)),
        xpLeftOf({ ...slayer, skillsCompletedHere: ['slayer', 'attack'] }, from, live(1)), xpLeftOf({ ...slayer, skillsCompletedHere: ['attack'] }, {}, live(1)),
    ]) expect(none).toBeUndefined();
});

test('a run with its own practice expects the practice ticks, and its own pace only on the short rows', () => {
    const practice = { start: 3, quests: 9_000, dungeon: 8_000, skills: 3_000, slayer: 60_000, runes: 40_000, herbs: 1_000 };
    const expected = (pace: number) => new Map(Object.entries(practice).map(([row, ticks]) => [row, ticks < 10_000 ? Math.round(ticks * pace) : ticks]));
    expect(ownOrderTicks(practice, [])).toEqual(expected(1));
    // The login took 6 ticks and not 3. The other rows do not take double for that.
    expect(ownOrderTicks(practice, [{ row: 'start', ticks: 6 }]).get('quests')).toBe(9_001);
    // After 20,000 practice ticks at 20% more, half of that counts. The row `other` has no practice ticks, so it sets no pace.
    const slow = [{ row: 'quests', ticks: 10_800 }, { row: 'dungeon', ticks: 9_600 }, { row: 'skills', ticks: 3_600 }];
    expect(ownOrderTicks(practice, [...slow, { row: 'other', ticks: 9_000 }])).toEqual(expected(1.1));
    // A long row that ran at half the ticks says nothing about the short rows.
    expect(ownOrderTicks(practice, [...slow, { row: 'slayer', ticks: 30_000 }])).toEqual(expected(1.1));
    // The pace starts at that of our finished runs.
    expect(ownOrderTicks(practice, [], 1.05)).toEqual(expected(1.05));
    expect(ownOrderTicks(practice, slow, 1.05)).toEqual(expected(1.125));
});

test('a helper bot in the same log starts no session of the account', () => {
    const helper = ['START 9 9 0', 'LEDGER ticks=136 xp=1 bot=Helper', ''];
    const fresh = read([head('01:00:00', 'plan-02'), 'START 1 1 0', health(150), health(300), ...helper, health(450), 'LEDGER ticks=500 xp=1 bot=Runner', ''].join('\n'));
    expect(countedTicks(fresh)).toBe(500);
    // The session came from the stage before, so the only login line in this log is the helper's.
    const carried = read([head('02:00:00', 'plan-03'), ...helper, health(1500), health(1700), ''].join('\n'));
    expect(countedTicks(carried)).toBe(200);
    const before = read([head('01:00:00', 'plan-02'), 'START 1 1 0', health(100), health(1400), ''].join('\n'));
    expect(joinLogs([{ stage: 'plan-02', count: before }, { stage: 'plan-03', count: carried }]).clock).toBe(1700);
});

test('the clock at an earlier time is never above the ticks that can have passed', () => {
    const starts = [{ at: 1000, clock: 0 }, { at: 101_000, clock: 200 }];
    expect(loggedAt(starts, 500, 900)).toBe(0);
    expect(loggedAt(starts, 41_000, 900)).toBe(100);
    expect(loggedAt(starts, 99_000, 900)).toBe(200);
    expect(loggedAt(starts, 141_000, 900)).toBe(300);
    expect(loggedAt(starts, 9_000_000, 900)).toBe(900);
});

test('stages that share a session lose no ticks between their logs, in the order they were played', () => {
    // plan-09 was played before plan-03, in one session, and a later login played plan-04.
    const joined = joinLogs([
        { stage: 'plan-03', count: read([head('02:00:00', 'plan-03'), health(500), health(700), ''].join('\n')) },
        { stage: 'plan-04', count: read([head('03:00:00', 'plan-04'), 'START 1 1 0', health(90), ''].join('\n')) },
        { stage: 'plan-09', count: read([head('01:00:00', 'plan-09'), 'START 1 1 0', health(400), ''].join('\n')) },
    ]);
    expect(joined.stages.get('plan-09')).toMatchObject({ ticks: 400, relogs: 0, end: 400 });
    expect(joined.stages.get('plan-03')).toMatchObject({ ticks: 300, relogs: 0, end: 700 });
    // The second login costs 6.
    expect(joined.stages.get('plan-04')).toMatchObject({ ticks: 90, relogs: 1, end: 796 });
    expect(joined).toMatchObject({ clock: 796, last: 90 });
});

const total = (stage: string, ticks: number, bot = 'Runner') => `STAGE_LEDGER {"stage":"${stage}","bot":"${bot}","ticks":${ticks},"idle":3}`;
/** The stages of some logs, each with its log lines after the header. The logs start one hour after each other. */
const joinedStages = (...logs: [string, string[]][]) => {
    const { clock, stages } = joinLogs(logs.map(([stage, lines], i) => ({ stage, count: read([head(`0${i}:00:00`, stage), ...lines, ''].join('\n')) })));
    return { clock, of: (stage: string) => stages.get(stage)! };
};

test('the total of a stage tells the tick at which it hands its session on', () => {
    const { clock, of } = joinedStages(
        ['plan-01', ['START 1 1 0', health(150), total('plan-01', 270)]],
        ['plan-02', [health(301), health(451), total('plan-02', 330), health(599)]],
        ['plan-03', [health(601), health(751), 'LEDGER ticks=800 xp=1', total('plan-03', 200)]],
        // This stage never wrote a health line. Its session is a new one, because the session before it has ended.
        ['plan-04', [total('plan-04', 11)]],
    );
    expect(of('plan-01')).toMatchObject({ ticks: 270, end: 270, sure: true });
    expect(of('plan-02')).toMatchObject({ ticks: 330, end: 600, sure: true });
    // The session had 800 ticks. The total of the last stage comes after its end and adds nothing.
    expect(of('plan-03')).toMatchObject({ ticks: 200, end: 800, sure: true });
    expect(of('plan-04')).toMatchObject({ ticks: 11, relogs: 1, end: 817, sure: true });
    expect(clock).toBe(817);
    // The total of a helper is not of this run.
    expect(joinedStages(['plan-01', ['START 1 1 0', health(150), total('plan-01', 270, 'Helper')]]).clock).toBe(150);
});

/** A STAGE_LEDGER line as packages/core/src/ledger.ts stageLedgerLine writes it. */
const stageTotal = (stage: string, ticks: number, idle: number, move: number, idleBy: Record<string, number>, standStill?: number) =>
    `STAGE_LEDGER ${JSON.stringify({ stage, bot: 'Runner', ticks, idle, idlePct: 1, ...standStill === undefined ? {} : { standStill }, counts: { xp: 1, move, idle }, idleBy })}`;
const byStage = (logs: Parameters<typeof joinLogs>[0]) => [...Map.groupBy(joinLogs(logs).parts, p => p.stage)].map(([stage, parts]) => { const { ticks, logins, relogs, split } = sumParts(parts); return { stage, ticks, logins, relogs, split }; });

test('the lines of the logs tell what the ticks of each stage went to, also in a session of more stages', () => {
    const logs = [
        // The session goes on into the next stage, and the last part of it has the rest of its LEDGER line.
        { stage: 'plan-01', count: read([head('01:00:00', 'plan-01'), 'START 1 1 0', health(90), stageTotal('plan-01', 100, 30, 50, { combat: 20, 'after:walkTo': 10 }, 5), ''].join('\n')) },
        { stage: 'plan-02', count: read([head('02:00:00', 'plan-02'), health(150), 'LEDGER ticks=300 idle=90 move=110 xpGain=5 idleBy=combat:20,after:walkTo:70 standStill=45 standStillPct=1 bot=Runner', health(299), stageTotal('plan-02', 199, 60, 60, { 'after:walkTo': 60 }), ''].join('\n')) },
        // A login, a relog, and the total of the last session only.
        { stage: 'plan-03', count: read([head('03:00:00', 'plan-03'), 'START 1 1 0', health(40), 'LEDGER ticks=60 idle=6 move=20 idleBy=bank:6 standStill=6 bot=Runner', 'START 1 1 0', health(30), stageTotal('plan-03', 40, 4, 10, { bank: 4 }, 4), ''].join('\n')) },
        // The session ends in the first step of the next stage. The wrapped sessions of its second step have a sum of ticks and no split.
        { stage: 'plan-04', count: read([head('04:00:00', 'plan-04'), 'LEDGER ticks=50 idle=9 move=11 idleBy=bank:9 standStill=9 bot=Runner', 'PLAN_ROW_STEP {"step":"a"}', health(3), 'RETRY_SAFE_STOP attempt=1 RESULT ok ticks=500 relogs=2', ''].join('\n')) },
    ];
    expect(byStage(logs)).toEqual([
        { stage: 'plan-01', ticks: 100, logins: 1, relogs: 0, split: { ticks: 100, idle: 30, move: 50, standStill: 5, idleBy: { combat: 20, 'after:walkTo': 10 } } },
        // The line after the end of the session tells of the session that the stage took over. It has no standStill.
        { stage: 'plan-02', ticks: 200, logins: 0, relogs: 0, split: { ticks: 199, idle: 60, move: 60, idleBy: { 'after:walkTo': 60 } } },
        { stage: 'plan-03', ticks: 100, logins: 2, relogs: 2, split: { ticks: 100, idle: 10, move: 30, standStill: 10, idleBy: { bank: 10 } } },
        { stage: 'plan-04', ticks: 510, logins: 3, relogs: 3, split: { ticks: 10, idle: 5, move: 1, standStill: 5, idleBy: { bank: 5 } } },
    ]);
    const clock = joinLogs(logs);
    expect(clock.parts.reduce((n, p) => n + p.ticks + 6 * p.relogs, 0)).toBe(clock.clock);
    expect([stageLedger('STAGE_LEDGER {"stage":"plan-01","bot":"Runner","ticks":7,"id'), stageLedger('LEDGER ticks=7')]).toEqual([null, null]);
    expect(stageLedger('STAGE_LEDGER {"stage":"plan-01","bot":"Runner","ticks":7}')).toEqual({ stage: 'plan-01', bot: 'Runner', ticks: 7, split: null });
});

test('the ticks of a stage come from the clock of the session, not from the first and the last health line of its log', () => {
    const before = (tick: number) => ({ stage: 'plan-01', count: read([head('01:00:00', 'plan-01'), 'START 1 1 0', health(50), health(tick), total('plan-01', tick), ''].join('\n')) });
    const ticks = (lines: string[], from: number) => byStage([before(from), { stage: 'plan-02', count: read([head('02:00:00', 'plan-02'), ...lines, ''].join('\n')) }])[1];
    // The total goes past the last health line.
    expect(ticks([health(409), health(5_653), total('plan-02', 5_455)], 350)).toMatchObject({ ticks: 5_455, logins: 0 });
    // A health line after the LEDGER line does not hide the end of the session.
    expect(ticks([health(5_521), 'LEDGER ticks=7751 bot=Runner', health(7_751), total('plan-02', 2_422)], 5_329)).toMatchObject({ ticks: 2_422 });
    // The START line of a worker inside the session is no login, and a snapshot that comes late is no new session.
    expect(ticks(['START 1 1 0', health(3_351), 'START 1 1 0', health(3_505), health(4_705)], 5_000)).toMatchObject({ ticks: 4_705, logins: 1, relogs: 1 });
    expect(ticks(['START 1 1 0', health(120), health(22_590), health(22_623), 'LEDGER ticks=22973 bot=Runner', health(22_969)], 5_000)).toMatchObject({ ticks: 22_973, logins: 1 });
});

test('a shared log gives the sections of one account', () => {
    const log = [
        '=== [2026-12-16T05:00:00Z] START plan-07 account=OtherIron release=x ===', 'START 1 2 0', 'LEDGER ticks=9999 idle=1 move=1 standStill=1 bot=OtherIron',
        head('05:00:00', 'plan-07'), 'START 3 4 0', health(150), 'LEDGER ticks=400 idle=40 move=100 standStill=20 idleBy=bank:40 bot=Runner', 'LEDGER ticks=777 idle=7 move=7 standStill=7 bot=SomeAlt',
        '=== [2026-12-17T06:00:00Z] START plan-07 account=OtherIron release=x ===', health(900),
        head('07:00:00', 'plan-07'), 'START 5 6 0', health(80),
    ].join('\n');
    expect(byStage([{ stage: 'plan-07', count: countText(log, 'runner') }])).toEqual([{ stage: 'plan-07', ticks: 480, logins: 2, relogs: 1, split: { ticks: 400, idle: 40, move: 100, standStill: 20, idleBy: { bank: 40 } } }]);
    expect(countText(log, 'Nobody').spans).toEqual([]);
});

test('the ticks of a stage are not sure when a session broke off, or when only a health line shows its end', () => {
    const end = 'LEDGER ticks=400 xp=1', login = 'START 1 1 0';
    // The first session of plan-01 has no end line, so its ticks after the last health line are lost.
    const broken = joinedStages(['plan-01', [login, health(150), head('00:30:00', 'plan-01'), login, health(90), end]], ['plan-02', [login, health(150), end]]);
    expect([broken.of('plan-01').sure, broken.of('plan-02').sure]).toEqual([false, true]);
    // plan-02 goes on with the session of plan-01, and no line tells the tick between them.
    const shared = joinedStages(['plan-01', [login, health(150)]], ['plan-02', [health(301), end]], ['plan-03', [login, health(20), end]]);
    expect([shared.of('plan-01').sure, shared.of('plan-02').sure, shared.of('plan-03').sure]).toEqual([false, false, true]);
    // An attempt with no login takes no ticks: a start that failed, or a row that passed at once.
    const idle = joinedStages(['plan-01', ['ERROR no login', head('00:30:00', 'plan-01'), login, health(150), end]], ['plan-02', ['PLAN_ROW_IDLE {}']], ['plan-03', [login, end]], ['plan-04', ['PLAN_ROW_IDLE {}']]);
    expect(['plan-01', 'plan-02', 'plan-03', 'plan-04'].map(stage => [idle.of(stage).ticks, idle.of(stage).sure])).toEqual([[400, true], [0, true], [400, true], [0, true]]);
    // The run ends in a session with no end line.
    expect(joinedStages(['plan-01', [login, health(150)]]).of('plan-01').sure).toBe(false);
});

test('the text names each run, and says so when there is none', () => {
    const race: Race = { at: 0, snapshotAt: null, target: null, second: null, best: null, gold: null, finished: [], runs: [], faults: [] };
    expect(raceText(race)).toBe('No run is in play.');
    expect(raceText(race, 'Nobody')).toBe('No run has the name Nobody. Live: none. Finished: none.');
});

test('the forecast comes with its usual miss, and a lead inside the miss is level with rank 1', () => {
    const run = (overall: number, miss: number | null, state: 'open' | 'done' = 'open'): RaceRun => ({
        account: 'Runner', state: 'playing', note: null, clock: 100, stage: null, next: [], nextRows: [], done: 1, open: 21, score: null, delta: null, toBeat: overall - 1_000, miss, source: 'practice run 7', waiting: [], lost: [],
        splits: [{ id: 'overall', label: 'Overall', state, ticks: overall, delta: null, rank: null, leader: null }],
    });
    const say = (r: RaceRun) => raceText({ at: 0, snapshotAt: null, target: { name: 'rival', ticks: 1_000 }, second: null, best: null, gold: null, finished: [], runs: [r], faults: [] }).split('\n')[1];
    expect(say(run(700, 200))).toBe('  Overall forecast at 700, give or take 200: 300 ticks ahead of rank 1 rival (1,000)');
    expect(say(run(801, 200))).toBe('  Overall forecast at 801, give or take 200: level with rank 1 rival (1,000)');
    expect(say(run(1_150, 200))).toBe('  Overall forecast at 1,150, give or take 200: level with rank 1 rival (1,000)');
    expect(say(run(1_300, 200))).toBe('  Overall forecast at 1,300, give or take 200: 300 ticks behind rank 1 rival (1,000)');
    expect(say(run(900, null, 'done'))).toBe('  Overall at 900: 100 ticks ahead of rank 1 rival (1,000)');
    expect(say(run(1_000, null, 'done'))).toBe('  Overall at 1,000: level with rank 1 rival (1,000)');
});

test('a finished run shows its board times in the order it completed them, against our best run and rank 1', () => {
    const run = (account: string, overall: number) => ({ account, score: overall + 21 * 100, times: Object.fromEntries(ironmanBoards().map(b => [boardIdOf(b.category)!, b.board === 'Overall' ? overall : 100])) });
    const best = run('Best', 900), slow = run('Slow', 1_200);
    const race: Race = { at: 0, snapshotAt: null, target: { name: 'rival', ticks: 1_000 }, second: null, best, gold: null, finished: [best, slow], runs: [], faults: [] };
    const lines = raceText(race, 'slow').split('\n');
    expect(lines.slice(0, 2)).toEqual(['Slow  finished  score 3,300 (+300 against Best)', '  Overall at 1,200: 200 ticks behind rank 1 rival (1,000)']);
    expect(lines).toHaveLength(2 + 22);
    expect(lines.at(-1)).toMatch(/x Overall +1,200 +\+300$/);
    // Our best run is set against the next best: against itself each difference is 0.
    expect(raceText(race, 'Best')).toContain('(our best, -300 against Slow)\n  Overall at 900: 100 ticks ahead of rank 1 rival (1,000)');
    expect(raceText(race, 'Best')).toMatch(/x Overall +900 +-300$/);
    expect(raceText({ ...race, finished: [best] }, 'Best')).toMatch(/\(our best\)\n[^]*x Overall +900 *$/);
    // Our own run on rank 1 is not set against itself.
    expect(raceText({ ...race, target: { name: 'best', ticks: 900 }, second: { name: 'rival', ticks: 1_000 } }, 'Best')).toContain('\n  Overall at 900: rank 1, 100 ticks ahead of rank 2 rival (1,000)\n');
});

test('the stage logs come in plan order and without the logs of a helper', () => {
    expect(stageLogNames(['plan-14-witchs-house.log', 'notes.txt', 'plan-19-qp-free-early.partner-prestage.log', 'plan-01-cooks-assistant.log']))
        .toEqual(['plan-01-cooks-assistant.log', 'plan-14-witchs-house.log']);
});

test('readRace joins the job, the passed rows, the logs of all stages and the relogs into one clock', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), logs = join(live, 'logs', 'RaceTest');
        mkdirSync(logs, { recursive: true });
        mkdirSync(join(root, '.practice', 'live', 'status'), { recursive: true });
        const now = 1_800_000_000_000;
        // With no job and no hiscore snapshot there is no run, and nothing fails.
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [] }));
        expect(readRace(root, now)).toMatchObject({ runs: [], finished: [], best: null, snapshotAt: null });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ account: 'RaceTest', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'RaceTest'] }] }));
        writeFileSync(join(live, 'state-RaceTest-Mightyrod.json'), JSON.stringify({ stages: {
            'plan-01-cooks-assistant': { status: 'passed', startedAt: '2026-12-17T01:00:00.000Z' },
            'plan-14-witchs-house': { status: 'running', startedAt: '2026-12-17T02:00:00.000Z' },
        } }));
        writeFileSync(join(logs, 'plan-01-cooks-assistant.log'), 'START 1 1 0\n[LIVE_HEALTH] tick=300 x\n');
        writeFileSync(join(logs, 'plan-14-witchs-house.log'), 'START 1 1 0\n[LIVE_HEALTH] tick=100 x\n');
        writeFileSync(join(root, '.practice', 'live', 'status', 'RaceTest.json'), JSON.stringify({ at: now, started: now - 48_000, tick: 120, result: '' }));
        const [run] = readRace(root, now).runs;
        // 300 + 100 logged ticks, 20 since the last health line, and one relog of 6.
        expect(run).toMatchObject({ account: 'RaceTest', state: 'playing', clock: 426, done: 0 });
        // The relog is in this stage, so the stage took 6 board ticks more than its 120 logged-in ticks.
        expect(run!.stage).toMatchObject({ row: 'witchs-house', title: "Witch's House", ticks: 126, place: 2 });
        expect(run!.splits).toHaveLength(22);
        // Offline, the run keeps the clock of its last status.
        expect(readRace(root, now + 3_600_000).runs[0]).toMatchObject({ state: 'offline', clock: 426 });
        appendFileSync(join(logs, 'plan-14-witchs-house.log'), 'LEDGER ticks=120 bot=RaceTest\n');
        // A new login does not add the ticks of the session before it, which the status file still holds.
        const next = new Date(now + 1000).toISOString();
        writeFileSync(join(logs, 'plan-15-druidic-ritual.log'), `=== [${next}] START plan-15-druidic-ritual account=RaceTest ===\nSTART 1 1 0\n`);
        expect(readRace(root, now + 2000).runs[0]!.clock).toBe(300 + 120 + 12);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

/**
 * A run of a fake checkout. `stages` are its stages in the order played, one each hour; the last one runs when `running`
 * is set. A stage has its own log lines, or no log at all (null), else it takes 300 ticks of one session. `boards` are
 * its hiscore rows: a level and a time. `session` is the last session of its status file: its ticks and its milliseconds.
 * `rest` is the number of minutes that its last stage still waits logged out for runite.
 */
interface FakeRun { account: string; stages: { row: string; state?: object; log?: string[] | null; failed?: boolean }[]; running?: boolean; swarmLog?: string[]; session?: [ticks: number, ms: number]; rest?: number; boards?: Record<string, [level: number, ticks: number]> }
function withRuns<T>(runs: FakeRun[], use: (race: Race) => T): T {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), hiscores = join(root, '.practice', 'live', 'specialist-launch'), swarmLogs = join(root, '.practice', 'swarm-logs'), sessions = join(root, '.practice', 'live', 'status'), rests = join(root, '.practice', 'live', 'site-wait');
        const now = 1_800_000_000_000;
        for (const d of [hiscores, swarmLogs, sessions, rests]) mkdirSync(d, { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: runs.map(({ account }) => ({ account, script: RUNNER_SCRIPT, enabled: true, args: ['--account', account] })) }));
        for (const { account, stages, running, swarmLog, session, rest } of runs) {
            const logs = join(live, 'logs', account), time = (i: number, minutes = 0) => new Date(now - (stages.length - i) * 3_600_000 + minutes * 60_000).toISOString();
            const id = (i: number) => `plan-${String(i + 1).padStart(2, '0')}-${stages[i]!.row}`;
            mkdirSync(logs, { recursive: true });
            writeFileSync(join(live, `state-${account}-Mightyrod.json`), JSON.stringify({ stages: Object.fromEntries(stages.map((s, i) => [id(i), s.failed || running && i === stages.length - 1
                ? { status: s.failed ? 'failed' : 'running', startedAt: time(i) } : { status: 'passed', startedAt: time(i), finishedAt: time(i, 10), ...(s.state ? { receipt: { state: s.state } } : {}) }])) }));
            for (const [i, s] of stages.entries()) if (s.log !== null) writeFileSync(join(logs, `${id(i)}.log`), [`=== [${time(i)}] START ${id(i)} account=${account} ===`, ...s.log ?? [...i ? [] : ['START 1 1 0'], health(300 * i + 1), health(300 * (i + 1))], ''].join('\n'));
            writeFileSync(join(swarmLogs, `${account}.log`), (swarmLog ?? []).join('\n'));
            if (rest) writeFileSync(join(rests, `${account.toLowerCase()}.json`), JSON.stringify({ stage: id(stages.length - 1), result: 'RESULT fail runite: depleted after 0t wait_offline=1557 contested site=heroes-runite', untilMs: now + rest * 60_000 }));
            if (session) writeFileSync(join(sessions, `${account}.json`), JSON.stringify({ at: now, started: now - session[1], tick: session[0], result: '' }));
        }
        const boards = ironmanBoards().map(b => ({ board: b.board, category: b.category, rows: runs.flatMap(r => r.boards?.[b.board] ? [{ name: r.account.toLowerCase(), rank: 1, level: r.boards[b.board]![0], ticks: r.boards[b.board]![1] }] : []) }));
        writeFileSync(join(hiscores, IRONMAN_HISCORES_FILE), JSON.stringify({ takenAt: new Date(now).toISOString(), boards }));
        return use(readRace(root, now));
    } finally { rmSync(root, { recursive: true, force: true }); }
}
const withRun = <T>(account: string, stages: FakeRun['stages'], o: Omit<FakeRun, 'account' | 'stages'>, use: (race: Race) => T): T => withRuns([{ account, stages, ...o }], use);
const splitOf = (race: Race, id: string) => race.runs[0]!.splits.find(s => s.id === id)!;

test('Herblore 99 on the receipt of Legends\' Quest is a finished board there, also when the plan names another row and the hiscores are behind', () => {
    const full = xpForLevel(99), plan = accountPlanSchedule('RaceTest').order.find(r => r.skillsCompletedHere.includes('herblore'))!.id;
    expect(plan).not.toBe('legends-quest');
    const state = (herblore: number) => ({ qp: 100, skills: { Herblore: herblore } });
    withRun('RaceTest', [{ row: 'cooks-assistant', state: state(5) }, { row: 'legends-quest', state: state(full) }, { row: plan, state: state(full + 5) }], { boards: { Herblore: [97, 100] } },
        race => expect(splitOf(race, 'herblore')).toMatchObject({ state: 'done', ticks: 600 }));
    withRun('RaceTest', [{ row: 'cooks-assistant', state: state(5) }, { row: plan, state: state(full - 1) }], {}, race => expect(splitOf(race, 'herblore').state).not.toBe('done'));
});

test('a run that rests logged out for a contested place says why and until when', () => {
    const stages = [{ row: 'cooks-assistant' }, { row: 'rune-axe' }], now = new Date(1_800_000_000_000 + 9 * 60_000).toISOString().slice(11, 16);
    withRun('RaceTest', stages, { running: true, rest: 9 }, race => {
        expect(race.runs[0]!.waiting).toEqual([`Logged out on purpose until ${now} UTC. It waits for runite ore, and the clock stands.`]);
        expect(raceText(race)).toContain('It waits for runite ore');
    });
    // The rest is over, or it belongs to another stage: the record says nothing.
    withRun('RaceTest', stages, { running: true, rest: -1 }, race => expect(race.runs[0]!.waiting).toEqual([]));
});

test('a session of one tick took 21 s to log in, and that time adds no tick to the clock', () => {
    const stages = ['cooks-assistant', 'witchs-house', 'druidic-ritual', 'family-crest'].map(row => ({ row }));
    // The newest hiscore time is 1,150, and the logs hold 1,200 ticks: none is missing.
    withRun('RaceTest', stages, { session: [1, 21_420], boards: { Cooking: [50, 1_150] } }, race => expect(race.runs[0]!.clock).toBe(1_200));
});

test('the rune axe is not the next row while the runner holds it, and it waits in words when other players hold the rocks', () => {
    const title = 'Rune axe', order = accountPlanSchedule('RaceTest').order.map(r => r.id);
    const played = [...order.slice(0, order.indexOf('family-crest') - 2).filter(id => id !== 'rune-axe'), 'fletch-willow'].filter((id, i, all) => all.lastIndexOf(id) === i);
    const line = (o: object) => `[live-runner] ROW_DEFERRED ${JSON.stringify({ stage: 'plan-41-rune-axe', site: 'heroes-runite', crowded: false, lostRace: false, hold: false, resume: false, ...o })}`;
    const stages = played.map(row => ({ row }));
    withRun('RaceTest', stages, { running: true, swarmLog: [line({ crowded: true }), line({ hold: true }), 'x'] }, race => {
        expect(race.runs[0]!.next[0]).not.toBe(title);
        expect(race.runs[0]!.waiting).toEqual([]);
    });
    withRun('RaceTest', stages, { running: true, swarmLog: [line({ hold: true }), line({ crowded: true }), 'x'] }, race => {
        expect(race.runs[0]!.waiting).toEqual(['Rune axe waits: other players hold the rocks.']);
        expect(raceText(race)).toContain('Rune axe waits: other players hold the rocks.');
    });
    // The row that waited is played now, or has passed.
    withRun('RaceTest', [...stages, { row: 'rune-axe' }], { running: true, swarmLog: [line({ crowded: true })] }, race => expect(race.runs[0]!.waiting).toEqual([]));
});

test('a run names the source of its row ticks, and a run with its own order needs a practice run of that order', () => {
    const practice = JSON.parse(readFileSync(PRACTICE_TICKS_FILE, 'utf8')) as Record<string, { run: string }>;
    const [own] = Object.entries(practice)[0]! as [string, { run: string }];
    withRun(own, [{ row: 'cooks-assistant' }], {}, race => {
        expect(race.runs[0]!.source).toBe(`practice run ${practice[own]!.run}`);
        expect(race.faults).toEqual([]);
        expect(raceText(race)).toContain(`practice run ${practice[own]!.run}`);
    });
    withRun('RaceTest', [{ row: 'cooks-assistant' }], {}, race => expect([race.runs[0]!.source, race.faults]).toEqual(['our last three runs', []]));
    withRun('RaceTest', [], {}, race => expect(race.runs[0]!.source).toBe('the plan'));
    // HaggisLuck plays the order NextSafe, and the practice run has the name of the order.
    expect(practice.HaggisLuck).toBeUndefined();
    withRun('HaggisLuck', [{ row: 'restless-ghost' }], {}, race => expect([race.runs[0]!.source, race.faults]).toEqual([`practice run ${practice.NextSafe!.run}`, []]));
    // DeadHaggis has its own order in ironman-seeds.json and no practice run of it.
    expect(practice.DeadHaggis).toBeUndefined();
    withRun('DeadHaggis', [{ row: 'cooks-assistant' }], {}, race => {
        expect(race.runs[0]!.source).toBe('our last three runs');
        expect(race.faults).toEqual([expect.stringMatching(/^DeadHaggis plays its own order, and no practice run of it is stored/)]);
    });
    expect(practiceFault('A', ['x', 'y'], { run: '7', ticks: { start: 1, y: 2, x: 1 } })).toBeNull();
    expect(practiceFault('A', ['x', 'y'], { run: '7', ticks: { start: 1, x: 1, z: 2 } })).toBe('The practice run 7 of A has other rows than its order (not in practice: y; not in the order: z), so the forecast of those rows is not from practice.');
});

test('the pace of a new run starts at that of our finished run against its own practice', () => {
    const practice = JSON.parse(readFileSync(PRACTICE_TICKS_FILE, 'utf8')) as PracticeTicks, [done, next] = ['HaggisNew', 'WeeHaggis'] as const;
    const ticks = practice[done]!.ticks['cooks-assistant']!, stages = (n: number) => [{ row: 'cooks-assistant', log: ['START 1 1 0', health(50), `LEDGER ticks=${n} xp=1`] }];
    const boards = Object.fromEntries(ironmanBoards().map(b => [b.board, [boardMax(b.category), 90_000] as [number, number]]));
    const overall = (live: number) => withRuns([{ account: done, stages: stages(live), boards }, { account: next, stages: [] }], race => {
        expect([race.finished.map(f => f.account), race.runs.map(r => r.account)]).toEqual([[done], [next]]);
        return splitOf(race, 'overall').ticks;
    });
    // Overall ends with the last skill, so the rows after Slayer do not count.
    const rows = Object.entries(practice[next]!.ticks).filter(([row]) => row !== 'start'), sum = (pace: number) => rows.slice(0, rows.findIndex(([row]) => row === 'slayer-99') + 1)
        .reduce((n, [, x]) => n + (x < 10_000 ? x * pace : x), 0);
    expect([overall(ticks), overall(ticks * 2)]).toEqual([sum(1), sum(2)]);
});

test('each stored practice run has the rows of the order that its account plays, and its closing rows are of the same run', () => {
    const ticks = JSON.parse(readFileSync(PRACTICE_TICKS_FILE, 'utf8')) as PracticeTicks, closes = JSON.parse(readFileSync(PRACTICE_CLOSES_FILE, 'utf8')) as PracticeCloses;
    expect(Object.keys(closes)).toEqual(Object.keys(ticks));
    for (const [account, practice] of Object.entries(ticks)) {
        const order = loadIronmanAccountOrder(account)!;
        expect(practiceFault(account, order, practice)).toBeNull();
        expect(closes[account]!.run).toBe(practice!.run);
        // Overall closes with the last skill, so it has no row of its own.
        expect(Object.keys(closes[account]!.closes).sort()).toEqual(ironmanBoards().map(b => boardIdOf(b.category)!).filter(id => id !== 'overall').sort());
        expect(Object.values(closes[account]!.closes).filter(row => !order.includes(row))).toEqual([]);
    }
});

test('a damaged file hides only its own run and is named; damaged hiscores hide no run', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), hiscores = join(root, '.practice', 'live', 'specialist-launch');
        mkdirSync(live, { recursive: true });
        mkdirSync(hiscores, { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: ['Good', 'Bad'].map(account => ({ account, script: RUNNER_SCRIPT, enabled: true, args: ['--account', account] })) }));
        writeFileSync(join(live, 'state-Good-Mightyrod.json'), JSON.stringify({ stages: { 'plan-01-cooks-assistant': { status: 'passed' }, 'plan-02-x': null } }));
        for (const damaged of ['', 'null', '{"stages":{"plan-01']) {
            writeFileSync(join(live, 'state-Bad-Mightyrod.json'), damaged);
            const race = readRace(root, 1_800_000_000_000);
            expect(race.runs.map(r => r.account)).toEqual(['Good']);
            expect(race.faults).toEqual([expect.stringMatching(/^Bad is not shown: state-Bad-Mightyrod\.json /)]);
            expect(raceText(race)).toContain('WARN Bad is not shown');
        }
        writeFileSync(join(live, 'state-Bad-Mightyrod.json'), '{}');
        expect(readRace(root, 1_800_000_000_000)).toMatchObject({ faults: [], runs: [{}, {}] });
        for (const damaged of ['', 'null', '{"takenAt":"2026-10-01T00:00:00Z"}', '{"boards":[null]}',
            '{"boards":[{"category":0,"rows":[null]}]}', '{"boards":[{"category":0,"rows":[{"name":"good","level":1980,"ticks":"bad"}]}]}',
            '{"boards":[],"others":[null]}', '{"boards":[],"others":[{"name":"good","boards":[null]}]}']) {
            writeFileSync(join(hiscores, IRONMAN_HISCORES_FILE), damaged);
            const race = readRace(root, 1_800_000_000_000);
            expect(race.runs).toHaveLength(2);
            expect(race.faults).toEqual([expect.stringMatching(/^No hiscore times: /)]);
        }
        rmSync(join(hiscores, IRONMAN_HISCORES_FILE));
        writeFileSync(join(root, 'swarm.json'), '{"jobs":[{"acc');
        expect(readRace(root, 1_800_000_000_000)).toMatchObject({ runs: [], faults: [expect.stringMatching(/^No run is shown: the jobs in swarm\.json /)] });
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the race has the best clean pass of each row, and the rows that cost a run the most board ticks', () => {
    const full = xpForLevel(99), session = (ticks: number) => ['START 1 1 0', health(50), health(ticks - 10), `LEDGER ticks=${ticks} xp=1`];
    const cook = { row: 'cooks-assistant', state: { qp: 1, skills: {} } }, waterfall = { row: 'waterfall', state: { qp: 2, skills: {} } }, monkey = { row: 'monkey-madness', state: { qp: 5, skills: { Strength: full } } };
    // Each stage after the first one logs in again, so it takes 6 board ticks more. Strength 99 comes at the end of the last one.
    const best = (stages: FakeRun['stages'], strength: number): FakeRun => ({ account: 'Best', stages, boards: { Strength: [99, strength] } });
    const clean = [{ ...cook, log: session(300) }, { ...waterfall, log: session(500) }, { ...monkey, log: session(200) }];
    const mine: FakeRun = { account: 'RaceTest', running: true, stages: [{ ...cook, log: session(340) }, { ...waterfall, log: ['START 1 1 0', health(50), health(620)] }] };
    withRuns([best(clean, 1_012), mine], race => {
        expect(race.gold).toEqual({ ticks: 1_012, rows: { 'cooks-assistant': { ticks: 300, account: 'Best' }, waterfall: { ticks: 506, account: 'Best' }, 'monkey-madness': { ticks: 206, account: 'Best' } } });
        // The row that runs is over the best too.
        const cost = [
            { row: 'waterfall', title: 'Waterfall Quest', ticks: 626, best: 506, bestBy: 'Best', open: 22, cost: 120 * 22 },
            { row: 'cooks-assistant', title: "Cook's Assistant", ticks: 340, best: 300, bestBy: 'Best', open: 22, cost: 40 * 22 },
        ];
        expect(race.runs.map(r => [r.account, r.lost])).toEqual(expect.arrayContaining([['RaceTest', cost], ['Best', []]]));
        expect(lostText(race, 'racetest').split('\n')).toEqual([
            'RaceTest  the rows that cost the most board ticks (ticks over our best clean pass, without drop luck, x open boards)',
            '      2,640  Waterfall Quest                         626 ticks, 120 over Best (506), 22 boards open: waterfall',
            "        880  Cook's Assistant                        340 ticks, 40 over Best (300), 22 boards open: cooks-assistant",
            'The best clean pass of each row, all together: 1,012 ticks. A row with no such pass is in no list: bun scripts/ironman-live-run/stage-table.ts <account> shows each stage',
        ]);
        expect(lostText(race)).toContain('Best  no row took more ticks than our best clean pass\n');
        expect(lostText(race, 'Nobody')).toBe(raceText(race, 'Nobody'));
    });
    const rows = (run: FakeRun) => withRuns([run], race => Object.fromEntries(Object.entries(race.gold?.rows ?? {}).map(([row, g]) => [row, g.ticks])));
    // The hiscores show 400 ticks more than the logs, so no row is sure to have all of its ticks.
    expect(rows(best(clean, 1_412))).toEqual({});
    // The log of the second row starts long after the first receipt, inside a session: its first part is somewhere else.
    expect(rows(best([{ ...cook, log: ['START 1 1 0', health(290), total('plan-01-cooks-assistant', 300, 'Best')] }, { ...waterfall, log: [health(301), 'LEDGER ticks=800 xp=1'] }, clean[2]!], 1_006))).toEqual({ 'cooks-assistant': 300, 'monkey-madness': 206 });
    // A row with no log has no ticks, not zero ticks. Nothing shows that the first log of a folder is whole.
    expect(rows(best([{ ...cook, log: null }, ...clean.slice(1)], 706))).toEqual({ 'monkey-madness': 206 });
    // A row counts under each number that it had in the plan.
    expect(rows(best([clean[0]!, { ...waterfall, failed: true, log: session(90) }, ...clean.slice(1)], 1_108))).toEqual({ 'cooks-assistant': 300, waterfall: 602, 'monkey-madness': 206 });
});

test('race losses compare the ore and axe kept for later rows, including runs with no stock receipt', () => {
    const trip = (account: string, ticks: number, items?: Record<string, number>): FakeRun => ({
        account, boards: { Mining: [99, ticks + 106] },
        stages: [
            { row: 'knights-sword', state: { qp: 1, skills: {} }, log: ['START 1 1 0', health(90), 'LEDGER ticks=100 xp=1'] },
            { row: 'mine-zoo-iron', state: { qp: 1, skills: { Mining: xpForLevel(99) }, items },
                log: ['START 1 1 0', health(10), health(ticks - 10), `LEDGER ticks=${ticks} xp=1`] },
        ],
    });
    const mine = trip('Mine', 600, { 'Iron ore': 271, 'Adamant axe': 1 });
    const small = trip('Small', 300, { 'Iron ore': 24, 'Adamant axe': 1 });
    const axe = trip('Axe', 350, { 'Iron ore': 271, 'Mithril axe': 1 });
    const old = trip('Old', 250);
    const losses = (runs: FakeRun[]) => withRuns(runs, r => r.runs.find(a => a.account === 'Mine')!.lost);
    const damaged = trip('Damaged', 100, { 'Iron ore': 271, 'Adamant axe': 1, 'Dragon bones': -1 });
    for (const other of [small, axe, old, damaged]) expect(losses([other, mine])).toEqual([]);
    expect(losses([old, trip('Mine', 600)])).toMatchObject([{ bestBy: 'Old' }]);
    const peer = trip('Peer', 500, { 'iron ore': 266, 'ADAMANT AXE': 1 });
    expect(losses([small, trip('Common', 290, { 'Iron ore': 23, 'Adamant axe': 1 }), axe, old, peer, mine])).toMatchObject([{ bestBy: 'Peer', cost: 2_200 }]);
});

test('a Legends reward that finishes Prayer cannot price a trip that still needs bones', () => {
    const run = (account: string, prayer: number, ticks: number, bones = 0): FakeRun => ({
        account, boards: { Prayer: [99, ticks + (prayer + 573_750 >= xpForLevel(99) ? 106 : 212)] },
        stages: [
            { row: 'ranged-dragons', state: { qp: 1, skills: { Prayer: prayer }, items: { 'Dragon bones': bones }, quests: ['Watch Tower'] },
                log: ['START 1 1 0', health(90), 'LEDGER ticks=100 xp=1'] },
            { row: 'legends-quest', state: { qp: 5, skills: { Prayer: prayer + 573_750 } },
                log: ['START 1 1 0', health(10), health(ticks - 10), `LEDGER ticks=${ticks} xp=1`] },
            { row: 'pray-finish', state: { qp: 5, skills: { Prayer: xpForLevel(99) } },
                log: ['START 1 1 0', health(10), health(90), 'LEDGER ticks=100 xp=1'] },
        ],
    });
    const losses = (peer: FakeRun) => withRuns([peer, run('Mine', 391_100, 600)], r => r.runs.find(a => a.account === 'Mine')!.lost);
    expect(losses(run('Peer', 427_100, 300))).toEqual([]);
    expect(losses(run('Peer', 391_100, 300, 19))).toEqual([]);
    expect(losses(run('Peer', 391_100, 300))).toMatchObject([{ bestBy: 'Peer' }]);
});

test('each block of rows that share work has only rows of the plan', () => {
    for (const account of ['Runner', 'HaggisNew']) {
        const plan = accountPlanSchedule(account).order.map(row => row.id);
        const passes = plan.map(row => ({ account, row, ticks: 1, at: 0, open: 1, clean: true, work: { qp: 0, xp: {} } }));
        const rows = [...goldPasses(plan, blockPasses(passes)).keys()];
        expect(rows.flatMap(row => row.split('+')).sort()).toEqual(plan.sort());
        expect(rows.length).toBeLessThan(plan.length);
    }
});

test('the count of a finished log stays for the next run of the tool, until the log changes', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-counts-'));
    try {
        const now = 1_800_000_000_000, kept = join(root, 'cache', 'counts.json'), log = join(root, 'plan-01-cooks-assistant.log');
        const write = (ticks: number, minutesAgo: number) => { writeFileSync(log, `START 1 1 0\nLEDGER ticks=${ticks} xp=1\n`); utimesSync(log, new Date(now), new Date(now - minutesAgo * 60_000)); };
        const run = () => withKeptCounts(kept, now, () => countedTicks(countFile(log)));
        write(300, 60);
        expect(run()).toBe(300);
        // The next run takes the size and the time of the log for the same log, and does not read it.
        write(340, 60);
        expect(run()).toBe(300);
        write(340, 50);
        expect(run()).toBe(340);
        // The stage that runs still writes its log, so each run counts it again.
        write(350, 1);
        expect(run()).toBe(350);
        write(360, 1);
        expect(run()).toBe(360);
        // A damaged file, or a file of another version of the reader, costs one full count.
        write(370, 60);
        expect(run()).toBe(370);
        for (const text of ['{', JSON.stringify({ ...JSON.parse(readFileSync(kept, 'utf8')), source: 'other' })]) {
            writeFileSync(kept, text);
            write(380, 60);
            expect(run()).toBe(380);
            write(370, 60);
            expect(run()).toBe(380);
        }
    } finally { rmSync(root, { recursive: true, force: true }); }
});

/** Row slayer-99 of a live run in short: a failure in the training, one in a quest, and a third try that plays on. */
const SLAYER_LOG = `=== [2026-12-01T00:00:00.000Z] START plan-64-slayer-99 account=Haggis release=aaaa freeGB=9 ===
START 0 0 0
PLAN_ROW_SKIP {"stage":"plan-64-slayer-99","step":"scripts/route/slayer-training.ts 30","why":"Slayer 100000 XP >= level 30 (7345)"}
SLAYER_TASK_START {"task":"trolls","left":10,"site":[1,2],"others":0}
[LIVE_HEALTH] tick=100 pos=1,2,0
[LIVE_HEALTH] tick=800 pos=1,2,0
MILESTONE slayer task=trolls credited=10 xp=9000
SLAYER_TASK_TICKS {"task":"trolls","ticks":790,"at":790}
[LIVE_HEALTH] tick=1100 pos=1,2,0
[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-64-slayer-99: scripts/route/slayer-training.ts 99: RESULT fail Slayer Error: Slayer travel stopped
LEDGER ticks=1200 xp=1 inventory=1 move=1 idle=1 bot=Haggis
=== [2026-12-01T01:00:00.000Z] START plan-64-slayer-99 account=Haggis release=bbbb freeGB=9 ===
START 0 0 0
PLAN_ROW_SKIP {"stage":"plan-64-slayer-99","step":"scripts/route/slayer-training.ts 30","why":"Slayer 109000 XP >= level 30 (7345)"}
[LIVE_HEALTH] tick=300 pos=1,2,0
[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-64-slayer-99: scripts/generated/quest-favour.ts LAMP_SKILL=slayer: RESULT fail no guam  xp=magic=5 at=1,2,0 ticks=290
LEDGER ticks=300 xp=1 inventory=1 move=1 idle=1 bot=Haggis
`;
const THIRD_TRY = `=== [2026-12-01T02:00:00.000Z] START plan-64-slayer-99 account=Haggis release=cccc freeGB=9 ===
START 0 0 0
PLAN_ROW_SKIP {"stage":"plan-64-slayer-99","step":"scripts/route/slayer-training.ts 30","why":"Slayer 109000 XP >= level 30 (7345)"}
[LIVE_HEALTH] tick=400 pos=1,2,0
`;
const FAVOUR = `PLAN_ROW_STEP {"stage":"plan-64-slayer-99","step":"scripts/generated/quest-favour.ts LAMP_SKILL=slayer","result":"RESULT ok One Small Favour 285 xp=magic=5,slayer=200000 at=1,2,0 ticks=390"}
SLAYER_TASK_START {"task":"fire giants","left":50,"site":[1,2],"others":0}
[LIVE_HEALTH] tick=1400 pos=1,2,0
`;

test('the failed tries of a stage lose the ticks after the last step or task that each one finished', () => {
    const at = (text: string) => failedTries(countText(text).tries);
    // 1,200 ticks less the 800 at the end of the troll task, and then 300 with nothing finished.
    expect(at(SLAYER_LOG + THIRD_TRY)).toEqual({ tries: 2, ticks: 700, reason: 'no guam', open: true });
    // The step that failed has passed, so there is nothing to repair before the next try.
    expect(at(SLAYER_LOG + THIRD_TRY + FAVOUR)).toMatchObject({ tries: 2, open: false });
    // The last try tells its failure before its last line, and it counts at once.
    expect(at(SLAYER_LOG)).toMatchObject({ tries: 2, reason: 'no guam', open: true });
    // The ledger of the session can come after the failure, and it tells the last ticks.
    const [before, after] = SLAYER_LOG.trimEnd().split(/(?=LEDGER ticks=300)/).slice(-2) as [string, string];
    expect(at(before.replace('tick=300', 'tick=100') + after.replace('ticks=300', 'ticks=1500') + '\n')).toMatchObject({ tries: 2, ticks: 1_900 });
    expect(at(THIRD_TRY)).toBeNull();
    const counted = { ...emptyCount() };
    for (const part of (SLAYER_LOG + THIRD_TRY).match(/[\s\S]{1,97}/g)!) countLog(counted, part);
    expect(counted.tries).toEqual(countText(SLAYER_LOG + THIRD_TRY).tries);
    expect(countText(SLAYER_LOG).tries.map(t => t.release)).toEqual(['aaaa', 'bbbb']);
});

test('a report of counters gives the reason in its failure field', () => {
    const reason = (text: string) => countText(`=== [2026-12-01T00:00:00.000Z] START plan-63-x account=Haggis release=a ===\n[run-module] Stage failed: PLAN_ROW_STEP_FAILED plan-63-x: scripts/a.ts 9: RESULT fail ${text}`).tries[0]!.reason;
    expect(reason('rc-body-loop {"ok":false,"failure":"teleport did not land","batches":0}')).toBe('teleport did not land');
    expect(reason('kit ok=false ticks=0 failure=no laws: 5 short died=false')).toBe('no laws: 5 short');
});

test('the Slayer task of now: its kills from the XP, its ticks from the end of the task before, against the measured pace', () => {
    const paces = { trolls: { xp: 900, kill: 45, way: 250 }, 'fire giants': { xp: 1_110, kill: 60, way: 500 } }, { slayer } = countText(SLAYER_LOG + THIRD_TRY + FAVOUR);
    // The training starts at 109,000 XP and the lamps, and 22 giants are dead. The step before it ended at tick 1,200 + 300 + 400.
    expect(taskPace(slayer, 2_900, 309_000 + 22 * 1_110, paces)).toEqual({ task: { name: 'fire giants', ticks: 1_000, usual: 3_500, left: 28, of: 50 }, last: { name: 'trolls', ticks: 790, usual: 700 } });
    expect(taskPace(slayer, 2_900, undefined, {}).task).toEqual({ name: 'fire giants', ticks: 1_000, usual: null, left: null, of: 50 });
    expect(ownRate(slayer, 90_000)).toEqual({ share: 0.1, ticks: 790 });
});

test('a row with an earlier log counts the ticks of its task from the last log only', () => {
    const log = (ticks: number, relogs: number) => ({ from: 0, ticks, relogs }) as never;
    // 10,000 ticks in the log before with 1 relog, then 100 ticks in this log with 2 relogs.
    expect(lastLogTicks([log(10_000, 1), log(100, 2)], 10_000 + 6 + 100 + 12)).toBe(100);
    expect(lastLogTicks([log(100, 0)], 100)).toBe(100);
    expect(lastLogTicks([], 0)).toBe(0);
});

import { describe, expect, test } from 'bun:test';
import { BOARD_COUNT, formatQuestFinishes, formatStageTable, questFinishes, openBoards, parseStageFile, stageTable, XP_99 } from './stage-table';
import hiscores from '../../packages/planner/src/public-hiscores.json';

const skills = (at99: number) => Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`S${i}`, i < at99 ? XP_99 : 0]));
const receipt = (stage: string, finishedAt: string, at99: number, qp = 10) =>
    `STAGE_RECEIPT ${JSON.stringify({ stage, account: 'IronHaggis', finishedAt, state: { qp, skills: skills(at99) } })}`;
const ledger = (ticks: number, xpGain: number, at: number, bot = 'IronHaggis') =>
    `LEDGER ticks=${ticks} xp=1 inventory=0 move=0 anim=0 dialog=0 stun=0 idle=${Math.floor(ticks / 4)} idlePct=25.0 xpGain=${xpGain} longestIdle= idleBy=none:1 standStill=1 standStillPct=1.0 maxStandStill=0 script=x at=${at} bot=${bot}`;
const header = (time: string, stage: string) => `=== [${time}] START ${stage} account=IronHaggis release=a ===`;
const ms = (iso: string) => Date.parse(iso);

describe('stage table', () => {
    test('segments: a header names a runner attempt; PLAN_ROW_START or the file name names an output stage', () => {
        const planLog = [header('2026-12-09T13:00:00.000Z', 'plan-23-smith'), 'START 1 2 0', 'RESULT ok smith {"ticks":90}', 'RESULT ok smith {"ticks":90}', ledger(100, 0, ms('2026-12-09T13:01:00Z'))].join('\n');
        const segs = parseStageFile('plan-23-smith.log', planLog);
        expect(segs.map(s => [s.stage, s.account, s.events.map(e => e.kind)])).toEqual([['plan-23-smith', 'IronHaggis', ['login', 'result', 'ledger']]]);
        const out = ['START 2617 3332 0', ledger(27_102, 1_996_903, ms('2026-12-12T10:00:00Z'))].join('\n');
        expect(parseStageFile('manual-67-herb-edge.out', out).map(s => s.stage)).toEqual(['manual-67-herb-edge']);
        const resume = ['PLAN_ROW_START {"stage":"plan-63-watchtower"}', 'START 1 2 0', 'RESULT ok qp=4  xp= ticks=50', 'PLAN_ROW_START {"stage":"plan-64-body"}', 'RESULT ok body ticks=30', ledger(90, 0, ms('2026-12-12T11:00:00Z'))].join('\n');
        expect(parseStageFile('resume-claude.out', resume).map(s => s.stage)).toEqual(['plan-63-watchtower', 'plan-64-body']);
    });

    test('a session carried across stages counts once: its LEDGER divides by the stages\' RESULT ticks (10 + 20, LEDGER 30)', () => {
        const a = [header('2026-12-09T10:00:00.000Z', 'plan-01-a'), 'START 1 2 0', 'RESULT ok a ticks=10'].join('\n');
        const b = [header('2026-12-09T10:01:00.000Z', 'plan-02-b'), 'RESULT ok b ticks=20', ledger(30, 300, ms('2026-12-09T10:02:00Z'))].join('\n');
        const rows = stageTable([{ file: 'plan-01-a.log', text: a }, { file: 'plan-02-b.log', text: b }]);
        expect(rows.map(r => [r.stage, r.sessions, r.ticks, r.xpGain, r.resultTicks])).toEqual([
            ['plan-01-a', 1, 10, 100, 0],
            ['plan-02-b', 1, 20, 200, 0],
        ]);
        // Both rows are estimates, and the text says so.
        expect(formatStageTable(rows).split('\n')[0]).toBe('2 stages, 30 ticks + 6 x 0 relogs = 30 on the board clock. 2 rows are estimates, so the clock is one too');
        expect(formatStageTable(rows)).toContain('| plan-01-a | 10 | - | 22 | 220 | 100 | 2 | the RESULT lines divide its sessions: plan-01-a.log |');
        expect(formatStageTable(rows)).toContain('| **total** | 30 | 0 |');
    });

    test('the logs of an account folder give each tick to the stage that took it, and the rows add up to the clock of the race', () => {
        const own = (stage: string, ticks: number, idle: number) => `STAGE_LEDGER ${JSON.stringify({ stage, bot: 'IronHaggis', ticks, idle, counts: { move: 1 }, idleBy: {} })}`;
        const health = (tick: number) => `[LIVE_HEALTH] tick=${tick} pos=1,2,0`;
        const text = {
            // The RESULT ticks of the first stage are a small part of its ticks: a division by them moves the ticks to the second stage.
            'plan-01-a': [header('2026-12-09T10:00:00.000Z', 'plan-01-a'), 'START 1 2 0', health(100), 'RESULT ok a ticks=100', receipt('plan-01-a', '2026-12-09T10:15:20.000Z', 5), own('plan-01-a', 2_300, 460)],
            'plan-02-b': [header('2026-12-09T10:15:30.000Z', 'plan-02-b'), health(2_500), 'RESULT ok b ticks=1000', own('plan-02-b', 1_510, 200), receipt('plan-02-b', '2026-12-09T10:26:00.000Z', 6), ledger(3_822, 9_999, ms('2026-12-09T10:26:10Z'))],
            // A login after the first one costs 6 ticks on each open board. A session with no end line makes an estimate.
            'plan-03-c': [header('2026-12-09T11:00:00.000Z', 'plan-03-c'), 'START 1 2 0', health(90)],
        };
        const rows = stageTable(Object.entries(text).map(([stage, lines]) => ({ file: `IronHaggis/${stage}.log`, text: lines.join('\n') })), { account: 'IronHaggis' });
        expect(rows.map(r => [r.stage, r.ticks, r.relogs, r.idle, r.openBefore, r.boardTicks, r.estimate])).toEqual([
            ['plan-01-a', 2_300, 0, 460, 21, 48_300, undefined],
            ['plan-02-b', 1_522, 0, 200, 16, 24_352, undefined],
            ['plan-03-c', 90, 1, null, 15, 1_440, 'a session has no end line'],
        ]);
        expect(formatStageTable(rows).split('\n')[0]).toBe('3 stages, 3912 ticks + 6 x 1 relog = 3918 on the board clock. 1 row is an estimate, so the clock is one too');
        // Another account's folder has no part in the table.
        expect(stageTable([{ file: 'IrnBru/plan-01-a.log', text: text['plan-01-a'].join('\n') }], { account: 'IronHaggis' })).toEqual([]);
    });

    test('the Quest Points board has the tick of the 147 points and that of the last point', () => {
        const points = (before: number, qp: number, tick: number, bot = 'IronHaggis') => `QUEST_POINTS ${JSON.stringify({ bot, before, qp, tick })}`;
        const a = [header('2026-12-09T10:00:00.000Z', 'plan-01-a'), 'START 1 2 0', points(144, 145, 40), points(9, 200, 45, 'Helper'), ledger(100, 0, ms('2026-12-09T10:01:00Z')), receipt('plan-01-a', '2026-12-09T10:01:00.000Z', 5, 145)];
        const b = [header('2026-12-09T10:02:00.000Z', 'plan-02-b'), 'START 1 2 0', points(145, 147, 50), points(147, 149, 80), ledger(90, 0, ms('2026-12-09T10:03:00Z')), receipt('plan-02-b', '2026-12-09T10:03:00.000Z', 5, 149)];
        const files = (...logs: string[][]) => logs.map((lines, i) => ({ file: `IronHaggis/plan-0${i + 1}-${'ab'[i]}.log`, text: lines.join('\n') }));
        // The second login costs 6 ticks.
        const exact = questFinishes(files(a, b), 'IronHaggis');
        expect(exact).toEqual({ scored: { qp: 147, clock: 156, exact: true, stage: 'plan-02-b' }, last: { qp: 149, clock: 186, exact: true, stage: 'plan-02-b' } });
        expect(formatQuestFinishes(exact)).toBe('Quest Points on our score (147): at 156 in plan-02-b. On the public list: 149 points at 186 in plan-02-b.');
        // A log with no such line tells the points only at the end of a stage.
        const old = questFinishes(files(a, b.filter(line => !line.startsWith('QUEST_POINTS'))), 'IronHaggis');
        expect(formatQuestFinishes(old)).toBe('Quest Points on our score (147): no later than 196, the end of plan-02-b. On the public list: 149 points no later than 196, the end of plan-02-b.');
        expect(formatQuestFinishes(questFinishes(files(a), 'IronHaggis'))).toBe('Quest Points on our score (147): open. On the public list: 145 points at 40 in plan-01-a.');
        expect(formatQuestFinishes(questFinishes(files(a), 'IrnBru'))).toBe('Quest Points on our score (147): open. On the public list: no point yet.');
    });

    test('a session that ends at a new login with no LEDGER line counts its RESULT ticks', () => {
        const a = [header('2026-12-09T10:00:00.000Z', 'plan-01-a'), 'START 1 2 0', 'RESULT ok a {"ticks":22407}', 'RESULT ok a {"ticks":22407}'].join('\n');
        const b = [header('2026-12-09T17:00:00.000Z', 'plan-02-b'), 'START 1 2 0', 'RESULT ok b ticks=181', ledger(587, 6_647, ms('2026-12-09T17:10:00Z'))].join('\n');
        const rows = stageTable([{ file: 'plan-01-a.log', text: a }, { file: 'plan-02-b.log', text: b }]);
        expect(rows.map(r => [r.stage, r.ticks, r.resultTicks])).toEqual([
            ['plan-01-a', 22_407, 22_407],
            ['plan-02-b', 587, 0],
        ]);
    });

    test('a RESULT line after the LEDGER line reports the settled session and adds no ticks', () => {
        const out = ['START 1 2 0', ledger(647, 0, ms('2026-12-12T10:00:00Z')), 'RESULT fail mode=splash level=98 ticks=647 stop=stopped'].join('\n');
        expect(stageTable([{ file: 'finish-magic99.out', text: out }]).map(r => [r.stage, r.ticks, r.resultTicks])).toEqual([['finish-magic99', 647, 0]]);
    });

    test('Slayer and Overall stay open through 19 maxed skills and Fenkenstrain keeps Quest Points open', () => {
        const maxed = Object.fromEntries(hiscores.categoriesAfterOverall.flatMap(k => k ? [[k, XP_99]] : []));
        const pending = { ...maxed, Slayer: 0, Stat20: XP_99 };
        expect(BOARD_COUNT).toBe(22);
        expect(openBoards({ skills: pending, qp: 145 })).toBe(3);
        expect(openBoards({ skills: pending, qp: 147 })).toBe(2);
        expect(openBoards({ skills: maxed, qp: 146 })).toBe(1);
        expect(openBoards({ skills: maxed, qp: 147 })).toBe(0);
        expect(openBoards({ skills: maxed, qp: 145 }, 145)).toBe(0);
        const at = '2026-12-09T11:00:00.000Z';
        const row = (id: string, levels: Record<string, number>) => [
            header(at, id), 'START 1 2 0',
            'STAGE_RECEIPT ' + JSON.stringify({ stage: id, account: 'IronHaggis', finishedAt: at, state: { qp: 145, skills: levels } }),
            ledger(10, 0, ms(at)),
        ].join('\n');
        const files = [{ file: 'plan-01-a.log', text: [row('plan-01-a', pending), row('plan-02-b', maxed)].join('\n') }];
        expect(stageTable(files).map(r => r.boardTicks)).toEqual([220, 30]);
        const prior = { ...maxed };
        delete prior.Slayer;
        const old = { file: 'plan-00-start.log', text: row('plan-00-start', prior) };
        expect(stageTable([old, ...files]).map(r => r.boardTicks)).toEqual([210, 30, 30]);
    });

    test('open boards: 19 skills below 99, Overall until all 19 are 99, Quest Points below the cap', () => {
        expect(openBoards(undefined)).toBe(BOARD_COUNT);
        expect(openBoards({ skills: skills(5), qp: 10 })).toBe(16);
        expect(openBoards({ skills: skills(19), qp: 10 })).toBe(1);
        expect(openBoards({ skills: skills(19), qp: 145 })).toBe(0);
    });

    test('a stage that completes a board counts its ticks at the boards open before it, not after its receipt', () => {
        // Stage 1 leaves 5 skills at 99 (16 open). Stage 2 takes the last 14 skills and the Quest Points to the end, and
        // its receipt (0 open) comes before its LEDGER line.
        const one = [header('2026-12-09T10:00:00.000Z', 'plan-01-a'), 'START 1 2 0', ledger(100, 0, ms('2026-12-09T10:01:00Z')), receipt('plan-01-a', '2026-12-09T10:01:01.000Z', 5)].join('\n');
        const two = [header('2026-12-09T11:00:00.000Z', 'plan-02-last'), 'START 1 2 0', receipt('plan-02-last', '2026-12-09T11:05:00.000Z', 19, 145), ledger(1_000, 0, ms('2026-12-09T11:05:01Z'))].join('\n');
        const rows = stageTable([{ file: 'plan-01-a.log', text: one }, { file: 'plan-02-last.log', text: two }], { account: 'IronHaggis' });
        expect(rows.map(r => [r.stage, r.openBefore, r.boardTicks])).toEqual([
            ['plan-01-a', 21, 2_100],
            ['plan-02-last', 16, 16_000],
        ]);
    });

    test('with an account, another account\'s LEDGER lines do not count', () => {
        const out = ['PLAN_ROW_START {"stage":"plan-68-rune-pickaxe"}', 'START 1 2 0', ledger(16, 0, ms('2026-12-12T10:00:00Z')), 'START 1 2 0', ledger(50, 0, ms('2026-12-12T10:01:00Z'), 'IrnBru')].join('\n');
        const rows = stageTable([{ file: 'resume-claude7.out', text: out }], { account: 'IronHaggis' });
        expect(rows.map(r => [r.stage, r.ticks])).toEqual([['plan-68-rune-pickaxe', 16]]);
    });
});

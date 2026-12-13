import { describe, expect, test } from 'bun:test';
import { BOARD_COUNT, formatStageTable, openBoards, parseStageFile, stageTable, XP_99 } from './stage-table';

const skills = (at99: number) => Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`S${i}`, i < at99 ? XP_99 : 0]));
const receipt = (stage: string, finishedAt: string, at99: number, qp = 10) =>
    `STAGE_RECEIPT ${JSON.stringify({ stage, account: 'IronHaggis', finishedAt, state: { qp, skills: skills(at99) } })}`;
const ledger = (ticks: number, xpGain: number, at: number, bot = 'IronHaggis') =>
    `LEDGER ticks=${ticks} xp=1 inventory=0 move=0 anim=0 dialog=0 stun=0 idle=${Math.floor(ticks / 4)} idlePct=25.0 xpGain=${xpGain} longestIdle= idleBy=none:1 standStill=1 standStillPct=1.0 maxStandStill=0 script=x at=${at} bot=${bot}`;

// Stage 23 is a runner log with two attempts; the manual output of stage 67 has no header; a resume output names its
// stage with PLAN_ROW_START.
const t0 = Date.parse('2026-12-09T13:00:00Z');
const planLog = [
    '=== [2026-12-09T13:00:00.000Z] START plan-23-smith-iron-furnace account=IronHaggis release=a ===',
    ledger(100, 0, t0 + 60_000),
    '=== [2026-12-09T13:10:00.000Z] START plan-23-smith-iron-furnace account=IronHaggis release=a ===',
    ledger(22_407, 670_000, t0 + 9_000_000),
    receipt('plan-23-smith-iron-furnace', '2026-12-09T15:31:00.000Z', 5),
].join('\n');
const manualOut = ['START 2617 3332 0', 'HERBLORE_DRUIDS_RESULT {"ok":false}', ledger(27_102, 1_996_903, t0 + 20_000_000), 'RESULT fail stop file'].join('\n');
const resumeOut = [
    'PLAN_ROW_START {"stage":"plan-68-rune-pickaxe","row":"rune-pickaxe","steps":1}',
    'START 2602 9484 0',
    ledger(16, 0, t0 + 30_000_000),
    ledger(50, 0, t0 + 30_000_100, 'IrnBru'),
].join('\n');

describe('stage table', () => {
    test('a stage log names each session by its header; an output with no header by its PLAN_ROW_START or its file', () => {
        expect(parseStageFile('plan-23-smith-iron-furnace.log', planLog).sessions.map(s => [s.stage, s.ticks])).toEqual([
            ['plan-23-smith-iron-furnace', 100],
            ['plan-23-smith-iron-furnace', 22_407],
        ]);
        expect(parseStageFile('manual-67-herb-edge.out', manualOut).sessions.map(s => [s.stage, s.ticks, s.xpGain])).toEqual([['manual-67-herb-edge', 27_102, 1_996_903]]);
        expect(parseStageFile('resume-claude7.out', resumeOut).sessions.map(s => [s.stage, s.bot])).toEqual([
            ['plan-68-rune-pickaxe', 'IronHaggis'],
            ['plan-68-rune-pickaxe', 'IrnBru'],
        ]);
    });

    test('a runner attempt with no LEDGER line counts its distinct RESULT ticks', () => {
        const log = [
            '=== [2026-12-09T13:00:58.005Z] START plan-23-smith-iron-furnace account=IronHaggis release=b ===',
            'RESULT ok smith-iron-furnace {"ok":true,"ticks":22407}',
            'RESULT ok smith-iron-furnace {"ok":true,"ticks":22407}',
            'PLAN_ROW_STEP {"result":"RESULT ok smith-iron-furnace {\\"ticks\\":22407}"}',
            '=== [2026-12-09T16:00:00.000Z] START plan-24-druidic-ritual account=IronHaggis release=b ===',
            'RESULT ok qp=4  xp= at=1,2,0 ticks=181 hpMin=99',
            ledger(587, 6_647, Date.parse('2026-12-09T16:10:00Z')),
        ].join('\n');
        const s = parseStageFile('plan-23.log', log).sessions;
        expect(s.map(x => [x.stage, x.ticks, x.source, x.bot])).toEqual([
            ['plan-23-smith-iron-furnace', 22_407, 'result', 'IronHaggis'],
            ['plan-24-druidic-ritual', 587, 'ledger', 'IronHaggis'],
        ]);
    });

    test('open boards: 19 skills below 99, Overall until all 19 are 99, Quest Points below the cap', () => {
        expect(openBoards(undefined)).toBe(BOARD_COUNT);
        expect(openBoards({ skills: skills(5), qp: 10 })).toBe(16);
        expect(openBoards({ skills: skills(19), qp: 10 })).toBe(1);
        expect(openBoards({ skills: skills(19), qp: 145 })).toBe(0);
    });

    test('board-ticks use the boards open at each session from the last receipt before it; one account counts', () => {
        const rows = stageTable(
            [
                { file: 'manual-67-herb-edge.out', text: manualOut },
                { file: 'plan-23-smith-iron-furnace.log', text: planLog },
                { file: 'resume-claude7.out', text: resumeOut },
            ],
            { account: 'IronHaggis' },
        );
        expect(rows.map(r => [r.stage, r.sessions, r.ticks, r.openAtStart, r.boardTicks])).toEqual([
            ['plan-23-smith-iron-furnace', 2, 22_507, 21, 22_507 * 21],
            ['manual-67-herb-edge', 1, 27_102, 16, 27_102 * 16],
            ['plan-68-rune-pickaxe', 1, 16, 16, 16 * 16],
        ]);
        expect(formatStageTable(rows)).toContain('| **total** | | 49625 |');
    });
});

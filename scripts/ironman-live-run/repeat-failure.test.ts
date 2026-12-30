import { describe, expect, test } from 'bun:test';
import {
    REPEAT_FAILURE_LIMIT, RETRY_REPEAT_FLAG, attemptProgress, isRepeatFailure, nextFailureStreak, nextStallCount, normalizeFailure, repeatFailureBlock, repeatFailureResult,
    stageFailureText,
} from './repeat-failure';
import type { StageState } from './stage-receipt';

const STAGE = 'plan-54-qp-troll-chain';
// The two IronHaggis plan-54 attempts (logs/plan-54-qp-troll-chain.log): one cause, different counts.
const log = (required: number) => [
    `PLAN_ROW_START {"stage":"${STAGE}","row":"qp-troll-chain","steps":4}`,
    'START 2613 3091 0',
    `RESULT fail quest-sweep eadgar input capacity short: free 17, required ${required}`,
    `PLAN_ROW_STEP {"stage":"${STAGE}","step":"scripts/aio-quester.ts sweep eadgar","result":"RESULT fail quest-sweep eadgar input capacity short: free 17, required ${required}"}`,
    `RESULT fail Error: PLAN_ROW_STEP_FAILED ${STAGE}: scripts/aio-quester.ts sweep eadgar: RESULT fail quest-sweep eadgar input capacity short: free 17, required ${required}`,
    `[run-module] Stage failed: PLAN_ROW_STEP_FAILED ${STAGE}: scripts/aio-quester.ts sweep eadgar: RESULT fail quest-sweep eadgar input capacity short: free 17, required ${required}`,
].join('\n');

// An anomaly abort line as the IrnBru logs print it; the snapshot after " :: " differs on each abort.
const anomaly = (tick: number, combos: string) =>
    `[run-module] Stage failed: LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] STALL_HIGH_IDLE(idle=60/60t xp=0) :: tick=${tick} pos=2938,9884,0 hp=99/99 combos=[none:464 ${combos}]`;
const ledger = (xpGain: number) => `LEDGER ticks=31 xp=0 idle=5 idlePct=16.1 xpGain=${xpGain} script=loop bot=IronHaggis`;
const stepOk = (step: string) => `PLAN_ROW_STEP {"stage":"${STAGE}","step":"${step}","result":"RESULT ok qp=1 ticks=852"}`;

describe('repeat failures', () => {
    test('the failure text is the failed step, else the anomaly reason, else the last RESULT fail, else the fallback', () => {
        expect(stageFailureText(log(22), 'exited with code 1')).toBe(
            `${STAGE}: scripts/aio-quester.ts sweep eadgar: RESULT fail quest-sweep eadgar input capacity short: free 17, required 22`,
        );
        expect(stageFailureText('x\n[run-module] Stage failed: LIVE_ANOMALY_ABORT: STALL_HIGH_IDLE(idle 412 ticks)', 'f'))
            .toBe('STALL_HIGH_IDLE(idle 412 ticks)');
        expect(stageFailureText(anomaly(661, 'walkTo:101 interactLoc:18'), 'f')).toBe('[LIVE_ANOMALY] STALL_HIGH_IDLE(idle=60/60t xp=0)');
        expect(stageFailureText('RESULT fail first\nRESULT fail Failed to loot Dragon bones', 'f')).toBe('Failed to loot Dragon bones');
        expect(stageFailureText('nothing here', 'outputs not met: qp')).toBe('outputs not met: qp');
    });

    test('volatile numbers do not split one cause into two signatures', () => {
        expect(normalizeFailure(stageFailureText(log(22), ''))).toBe(normalizeFailure(stageFailureText(log(20), '')));
        expect(normalizeFailure('Error: bought 0 of 9 Law rune')).toBe('bought # of # Law rune');
        expect(normalizeFailure('walk to varrock')).not.toBe(normalizeFailure('walk to port sarim'));
    });

    test('the same failure twice in a row stops the stage; a different failure starts a new streak', () => {
        const first = nextFailureStreak(undefined, stageFailureText(log(22), ''), '8c60f5ced506aaaa', 't1');
        expect(first.count).toBe(1);
        expect(isRepeatFailure(first)).toBe(false);
        expect(repeatFailureBlock(STAGE, first, [])).toBeNull();

        const second = nextFailureStreak(first, stageFailureText(log(20), ''), '19c96f81707b', 't2');
        expect(second.count).toBe(REPEAT_FAILURE_LIMIT);
        expect(second.release).toBe('19c96f81707b');
        expect(isRepeatFailure(second)).toBe(true);

        const block = repeatFailureBlock(STAGE, second, ['--resume']);
        expect(block).toStartWith(`RESULT fail REPEAT_FAILURE ${STAGE}: the same failure 2 times in a row with no progress: `);
        expect(block).toContain('input capacity short: free 17, required 20');
        expect(block).toContain(`${RETRY_REPEAT_FLAG} ${STAGE}`);

        const other = nextFailureStreak(second, 'quest-sweep eadgar walk to burthorpe failed', 'r', 't3');
        expect(other.count).toBe(1);
        expect(repeatFailureBlock(STAGE, other, [])).toBeNull();
    });

    test('the retry flag lets only the named stage log in again', () => {
        const a = nextFailureStreak(undefined, 'same cause 1', 'r', 't1');
        const b = nextFailureStreak(a, 'same cause 2', 'r', 't2');
        expect(repeatFailureBlock(STAGE, b, [RETRY_REPEAT_FLAG, STAGE])).toBeNull();
        expect(repeatFailureBlock(STAGE, b, [RETRY_REPEAT_FLAG, 'plan-55-other'])).not.toBeNull();
        expect(repeatFailureBlock(STAGE, b, [RETRY_REPEAT_FLAG])).not.toBeNull();
    });

    test('two identical anomaly aborts with progress in each attempt do not stop the stage', () => {
        const a1 = [ledger(0), stepOk('scripts/aio-quester.ts sweep death'), anomaly(661, 'walkTo:101')].join('\n');
        const a2 = [ledger(41_250), anomaly(3757, 'walkTo:572 interactNpc:9')].join('\n');
        const p1 = attemptProgress(a1, null, undefined);
        expect(p1).toEqual({ progressed: true, evidence: ['1 row step(s) finished'], steps: ['scripts/aio-quester.ts sweep death'] });
        const s1 = nextFailureStreak(undefined, stageFailureText(a1, ''), 'r1', 't1', p1);
        const p2 = attemptProgress(a2, null, s1.state);
        expect(p2).toEqual({ progressed: true, evidence: ['xpGain=41250'] });
        const s2 = nextFailureStreak(s1, stageFailureText(a2, ''), 'r1', 't2', p2);
        expect(s2.signature).toBe(s1.signature);
        expect(s2.count).toBe(1);
        expect(s2.progress).toEqual(['xpGain=41250']);
        expect(repeatFailureBlock(STAGE, s2, [])).toBeNull();
    });

    test('two identical PLAN_ROW_STEP_FAILED attempts with no progress stop the stage', () => {
        // The wait-offline settle line is a RESULT ok but not a finished step.
        const attempt = (required: number) => [ledger(0), 'RESULT ok wait-offline logout (plan-54-qp-troll-chain)', log(required)].join('\n');
        const p1 = attemptProgress(attempt(22), null, undefined);
        expect(p1.progressed).toBe(false);
        const s1 = nextFailureStreak(undefined, stageFailureText(attempt(22), ''), 'r1', 't1', p1);
        const s2 = nextFailureStreak(s1, stageFailureText(attempt(20), ''), 'r2', 't2', attemptProgress(attempt(20), null, s1.state));
        expect(s2.count).toBe(2);
        expect(repeatFailureBlock(STAGE, s2, [])).toContain('2 times in a row with no progress');
    });

    test('a recorded account state counts as progress only when it grew since the attempt before', () => {
        const before = { qp: 100, completedQuests: 40, skills: { Attack: 1000 }, source: 'STAGE_STATE' as const, items: { 'Law rune': 0 } };
        const same = { ...before, items: { ...before.items } };
        expect(attemptProgress('', same, before).progressed).toBe(false);
        expect(attemptProgress('', { ...before, qp: 101 }, before).evidence).toEqual(['qp 100->101']);
        expect(attemptProgress('', { ...before, skills: { Attack: 1500 } }, before).evidence).toEqual(['state xp +500']);
        expect(attemptProgress('', { ...before, items: { 'Law rune': 3 } }, before).evidence).toEqual(['items gained: Law rune']);
        expect(attemptProgress('', { ...before, qp: 101 }, undefined).progressed).toBe(false);
        const s = nextFailureStreak(undefined, 'x', 'r', 't', { progressed: false, evidence: [] }, before);
        expect(s.state).toEqual(before);
        expect(nextFailureStreak(s, 'x', 'r', 't2').state).toEqual(before);
    });
});

// The live IronKilt plan-44 logins (.practice/swarm-logs/IronKilt.log): each login finished the shark prep step again,
// then the viking sweep failed with 0 XP. The prep step reset the streak, so 5 logins of 15 to 36 ticks ran.
test('a step that the attempt before also finished does not reset the streak (live viking replay)', () => {
    const viking = 'plan-44-qp-frem-ikov-misc';
    const attempt = (ticks: number) => [
        `PLAN_ROW_START {"stage":"${viking}","row":"qp-frem-ikov-misc","steps":9}`,
        `PLAN_ROW_SKIP {"stage":"${viking}","step":"scripts/aio-quester.ts sweep horror","why":"Horror from the Deep complete"}`,
        'RESULT ok frem-ikov-misc-prep sharks ok',
        `PLAN_ROW_STEP {"stage":"${viking}","step":"scripts/route/frem-ikov-misc-prep.ts sharks","result":"RESULT ok frem-ikov-misc-prep sharks ok"}`,
        'QUEST_SWEEP_ENTRY {"quest":"viking","journal":"started","questPoints":96,"entry":"resume"}',
        'RESULT fail quest-sweep viking Error: viking stage unobserved within deadline',
        `PLAN_ROW_STEP {"stage":"${viking}","step":"scripts/aio-quester.ts sweep viking","result":"RESULT fail quest-sweep viking Error: viking stage unobserved within deadline"}`,
        `LEDGER ticks=${ticks} xp=0 inventory=0 move=0 idle=${ticks} idlePct=100.0 xpGain=0 script=frem-ikov-misc-prep bot=IronKilt`,
        `RESULT fail Error: PLAN_ROW_STEP_FAILED ${viking}: scripts/aio-quester.ts sweep viking: RESULT fail quest-sweep viking Error: viking stage unobserved within deadline`,
    ].join('\n');
    const runs: Array<[number, string]> = [[36, '5ceda18dc313'], [16, '9bf97bd3c1ab'], [15, '9bf97bd3c1ab'], [15, '9bf97bd3c1ab'], [15, '9bf97bd3c1ab']];
    let streak: ReturnType<typeof nextFailureStreak> | undefined;
    let logins = 0;
    for (const [i, [ticks, release]] of runs.entries()) {
        if (repeatFailureBlock(viking, streak, [])) break;
        logins++;
        const text = attempt(ticks);
        streak = nextFailureStreak(streak, stageFailureText(text, ''), release, `t${i}`,
            attemptProgress(text, null, streak?.state, streak?.steps), null);
    }
    // The first login finished the prep step (progress); the second finished only the same step: a repeat.
    expect(logins).toBe(2);
    expect(streak!.count).toBe(REPEAT_FAILURE_LIMIT);
    expect(streak!.steps).toEqual(['scripts/route/frem-ikov-misc-prep.ts sharks']);
    expect(repeatFailureBlock(viking, streak, [])).toContain('viking stage unobserved within deadline');
    // A deploy since the last failure is not a repair: only a mark starts the third login.
    expect(repeatFailureBlock(viking, streak, [RETRY_REPEAT_FLAG, viking])).toBeNull();
    // A new step finished after the same failure is progress.
    const more = attempt(15).replace('RESULT fail quest-sweep viking Error', 'x').concat(
        `\nPLAN_ROW_STEP {"stage":"${viking}","step":"scripts/aio-quester.ts sweep misc","result":"RESULT ok qp=2"}`);
    expect(attemptProgress(more, null, undefined, streak!.steps).evidence).toEqual(['1 row step(s) finished']);
});

test('a worker stopped by a moved release never builds a repeat streak', () => {
    const text = 'plan-40-rune-axe: scripts/route/rune-axe.ts CAP=5000: RESULT fail script threw: Error: no worker progress: release source changed; live starts paused';
    const first = nextFailureStreak(undefined, text, 'e669ac96ab68', 't1');
    const second = nextFailureStreak(first, text, '0ef59a5c83b9', 't2');
    expect(second.count).toBe(1);
    expect(isRepeatFailure(second)).toBe(false);
});

test('the supervisor ends a repeat-failure stop as blocked, before another login', async () => {
    const { failedRunEnd } = await import('../../packages/practice/src/supervise');
    const streak = { signature: 'x', count: REPEAT_FAILURE_LIMIT, sample: 'quest-sweep viking Error: viking stage unobserved within deadline', release: 'r', at: 't' };
    const line = repeatFailureResult('plan-44-qp-frem-ikov-misc', streak);
    expect(failedRunEnd(line, { died: false, hpFloor: false })).toBe('blocked');
});

// Live HaggisIron plan-61-legends-quest: the same walk failure on releases 8945b951d800 and 07ac23524226. Each deploy
// changed files the stage loads (legends-prep.ts, prep-utils.ts), and each gave the stage one more login.
test('a release change never starts a repeat failure again, and a mark starts it once', () => {
    const legends = 'plan-61-legends-quest';
    const walk = `${legends}: scripts/aio-quester.ts legends solo LEG_SOLO=1 LEG_TRAIN=Prayer,Prayer,Prayer,Prayer: RESULT fail walk travel legends solo start bank: quest corridor exhausted bounded retries; the routed walk to its start did not arrive  xp= at=2788,9296,0 ticks=15`;
    const first = nextFailureStreak(undefined, walk, '8945b951d800', 't1');
    const second = nextFailureStreak(first, walk.replace('ticks=15', 'ticks=7'), '07ac23524226', 't2');
    expect(isRepeatFailure(second)).toBe(true);
    const block = repeatFailureBlock(legends, second, ['--account', 'HaggisIron', '--resume']);
    expect(block).toContain(`REPEAT_FAILURE ${legends}`);
    expect(block).toContain(`rerun with ${RETRY_REPEAT_FLAG} ${legends})`);

    // The coordinator marks the repair: one login. The attempt fails again and spends the mark.
    const marked = ['--resume', RETRY_REPEAT_FLAG, legends];
    expect(repeatFailureBlock(legends, second, marked)).toBeNull();
    const third = nextFailureStreak(second, walk, '07ac23524226', 't3', undefined, undefined, legends);
    expect(third.spentMark).toBe(legends);
    const spent = repeatFailureBlock(legends, third, marked);
    expect(spent).toContain(`${RETRY_REPEAT_FLAG} ${legends} is spent`);
    expect(spent).toContain(`rerun with ${RETRY_REPEAT_FLAG} ${legends}:2;`);
    // A later failure with no mark keeps the spent mark, so the stale flag stays spent.
    expect(nextFailureStreak(third, 'another cause', 'r', 't4').spentMark).toBe(legends);
    // A new mark is a new repair.
    expect(repeatFailureBlock(legends, third, ['--resume', RETRY_REPEAT_FLAG, `${legends}:2`])).toBeNull();
    // A mark of another stage, or a stage whose name starts the same, is not this stage's mark.
    expect(repeatFailureBlock(legends, second, [RETRY_REPEAT_FLAG, 'plan-61-legends'])).not.toBeNull();
});

test('a stop file is no fault, so two stops in one step do not block the stage', () => {
    const step = 'PLAN_ROW_STEP_FAILED plan-47-x: scripts/route/frem-ikov-misc-prep.ts ikov: RESULT fail ';
    for (const stop of [`${step}stop file`, `${step}stop file  at=3093,3493,0 ticks=40`, `${step}script threw: Error: live admission paused by stop file`, 'RESULT fail stop file']) {
        const text = stageFailureText(stop, ''), first = nextFailureStreak(undefined, text, 'r', 't1');
        expect([stop, isRepeatFailure(nextFailureStreak(first, text, 'r', 't2'))]).toEqual([stop, false]);
    }
    const other = 'quest-sweep ikov Error: the clerk took no stop file';
    expect(isRepeatFailure(nextFailureStreak(nextFailureStreak(undefined, other, 'r', 't1'), other, 'r', 't2'))).toBe(true);
    // A stop between two equal failures does not hide them.
    const door = nextFailureStreak(undefined, 'door shut', 'r', 't1');
    const stopped = nextFailureStreak(door, stageFailureText(`${step}stop file`, ''), 'r', 't2');
    expect(isRepeatFailure(nextFailureStreak(stopped, 'door shut', 'r', 't3'))).toBe(true);
});

describe('a row that meets more than one silence of the server', () => {
    const stall = '[run-module] Stage failed: PLAN_ROW_STALLED plan-73-slayer-99: tick stream stalled: no new game tick for 12000ms';
    const play = (logs: string[], allowed = 2, ofServer = true, states: (StageState | null)[] = []): boolean[] => {
        let count: ReturnType<typeof nextStallCount> | undefined;
        return logs.map((log, i) => (count = nextStallCount(count, { allowed, ofServer }, log, states[i])).again);
    };
    test('a silence after XP is the first one again', () => {
        const worked = `LEDGER ticks=20000 xpGain=1340161 idle=1\n${stall}`;
        expect(play([worked, worked, worked, worked, worked])).toEqual([true, true, true, true, true]);
    });
    test('three silences with no work between them hold the row', () => {
        expect(play([stall, stall, stall])).toEqual([true, true, false]);
        // A prep step that each login plays again is no work.
        const prep = `PLAN_ROW_STEP {"step":"bank-all","result":"RESULT ok"}\n${stall}`;
        expect(play([prep, prep, prep])).toEqual([true, true, false]);
        const other = prep.replace('bank-all', 'shop');
        expect(play([prep, other, prep, other])).toEqual([true, true, true, false]);
        // An item that is lost and bought again.
        const state = (items: Record<string, number>) => ({ qp: 10, completedQuests: 2, skills: {}, items }) as unknown as StageState;
        expect(play([stall, stall, stall], 2, true, [state({}), state({ rope: 1 }), state({ rope: 2 })])).toEqual([true, true, false]);
    });
    test('a stand gets no new count, whatever its fight gained', () => {
        const stand = 'LEDGER ticks=900 xpGain=50\nRESULT fail stand: 100 ticks at 3200,3200,0';
        expect(play([stand, stand, stand], 2, false)).toEqual([true, true, false]);
        expect(play([stand, stand], 1, false)).toEqual([true, false]);
    });
});

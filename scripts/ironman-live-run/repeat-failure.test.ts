import { describe, expect, test } from 'bun:test';
import {
    REPEAT_FAILURE_LIMIT, RETRY_REPEAT_FLAG, isRepeatFailure, nextFailureStreak, normalizeFailure, repeatFailureBlock, stageFailureText,
} from './repeat-failure';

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

describe('repeat failures', () => {
    test('the failure text is the failed step, else the anomaly reason, else the last RESULT fail, else the fallback', () => {
        expect(stageFailureText(log(22), 'exited with code 1')).toBe(
            `${STAGE}: scripts/aio-quester.ts sweep eadgar: RESULT fail quest-sweep eadgar input capacity short: free 17, required 22`,
        );
        expect(stageFailureText('x\n[run-module] Stage failed: LIVE_ANOMALY_ABORT: STALL_HIGH_IDLE(idle 412 ticks)', 'f'))
            .toBe('STALL_HIGH_IDLE(idle 412 ticks)');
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
        expect(block).toStartWith(`RESULT fail REPEAT_FAILURE ${STAGE}: the same failure 2 times in a row: `);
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
});

// A stage that fails twice in a row with the same cause stops: the runner refuses a third login for it until a person
// fixes the cause while the account is logged out (research/ironman-run-lessons.md fix 5). Each logged-in tick of a
// repeated failure costs one tick on every open board. An attempt that made progress (attemptProgress) does not count
// toward the streak, so a long stage that stalls at a new place after each gain keeps going. A step that the attempt
// before also finished is not progress: live IronKilt plan-44 finished its shark prep step on each of 5 logins, then
// failed `viking stage unobserved within deadline` with 0 XP, and each login reset the streak.

import { RETRY_REPEAT_FLAG, nextRetryRepeatMark, retryRepeatMark } from '../../packages/core/src/ironman-accounts';
import type { StageState } from './stage-receipt';

/** Failures in a row with one signature that end the stage's retries. */
export const REPEAT_FAILURE_LIMIT = 2;

/** The flag that lets the runner start a stage blocked by a repeat failure, after a person fixed its cause. */
export { RETRY_REPEAT_FLAG };

export interface FailureStreak {
    /** The normalized failure text. */
    signature: string;
    /** Failures in a row with this signature. */
    count: number;
    /** The raw failure text of the last failure, for the RESULT line. */
    sample: string;
    release: string;
    at: string;
    /** The account state the failed attempt recorded (STAGE_STATE or CHECKPOINT), for the next attempt's comparison. */
    state?: StageState;
    /** Why the last attempt counted as progress, when it did. */
    progress?: string[];
    /** The row steps the last attempt finished (PLAN_ROW_STEP with RESULT ok), for the next attempt's comparison. */
    steps?: string[];
    /** The `--retry-repeat` mark that an attempt of this stage ran with. It does not start the stage again. */
    spentMark?: string;
}

export interface AttemptProgress {
    progressed: boolean;
    evidence: string[];
    /** The row steps this attempt finished, in log order. */
    steps?: string[];
}

const xpTotal = (s: StageState) => Object.values(s.skills).reduce((a, b) => a + b, 0);

/**
 * Whether a failed attempt moved the account, from what its log already records:
 * - a row step that finished (`PLAN_ROW_STEP` with a `RESULT ok` result, plan-row-live.ts runStep) and that the
 *   attempt before did not finish (`prevSteps`): a prep step that runs again on each login moves nothing;
 * - XP gained (`LEDGER ... xpGain=<n>` with n > 0, packages/core/src/ledger.ts);
 * - an account state (STAGE_STATE or CHECKPOINT, stage-receipt.ts parseStageState) with more QP, quests, XP or
 *   items than the state of the attempt before.
 * The wait-offline settle line `RESULT ok wait-offline logout` is not a finished step and does not count.
 */
export function attemptProgress(
    log: string,
    state: StageState | null | undefined,
    prev: StageState | null | undefined,
    prevSteps: readonly string[] = [],
): AttemptProgress {
    const evidence: string[] = [];
    const steps: string[] = [];
    let xp = 0;
    for (const raw of log.split(/\r?\n/)) {
        const line = raw.trim();
        const step = /^PLAN_ROW_STEP\s+(\{.*\})$/.exec(line);
        if (step) {
            try {
                const row = JSON.parse(step[1]!) as { step?: unknown; result?: unknown };
                if (/^RESULT ok\b/.test(String(row.result ?? ''))) steps.push(String(row.step ?? ''));
            } catch { /* a truncated line is not evidence */ }
            continue;
        }
        const ledger = /^LEDGER\b.*\bxpGain=(\d+)/.exec(line);
        if (ledger) xp += Number(ledger[1]);
    }
    const fresh = steps.filter(step => !prevSteps.includes(step)).length;
    if (fresh > 0) evidence.push(`${fresh} row step(s) finished`);
    if (xp > 0) evidence.push(`xpGain=${xp}`);
    if (state && prev) {
        if (state.qp > prev.qp) evidence.push(`qp ${prev.qp}->${state.qp}`);
        if (state.completedQuests > prev.completedQuests) evidence.push(`quests ${prev.completedQuests}->${state.completedQuests}`);
        if (xpTotal(state) > xpTotal(prev)) evidence.push(`state xp +${xpTotal(state) - xpTotal(prev)}`);
        const gained = Object.entries(state.items ?? {}).filter(([k, n]) => n > (prev.items?.[k] ?? 0)).map(([k]) => k);
        if (gained.length > 0) evidence.push(`items gained: ${gained.slice(0, 5).join(', ')}`);
    }
    return { progressed: evidence.length > 0, evidence, ...(steps.length ? { steps } : {}) };
}

/** The reruns of one row after a fault of the server (stage-receipt.ts stallRerunsOf). */
export interface StallCount { reruns: number; again: boolean; state?: StageState; steps?: string[] }

/**
 * The count after one more fault of a row that may run again `allowed` times. An attempt that made progress before a fault
 * `ofServer` (a silence or a lost connection) starts the count anew: a row of 60,000 ticks meets more than two of them, and none
 * needs a person. A stand gets no new count, because the script can stand at the same place after the same fight each time.
 * Progress is XP, a quest, or a step that no attempt since the first fault finished. An item is none: it can be lost and bought again.
 */
export function nextStallCount(prev: StallCount | undefined, o: { allowed: number; ofServer: boolean }, log: string, state?: StageState | null): StallCount {
    const bare = state ? { ...state, items: undefined } : prev?.state;
    const now = attemptProgress(log, bare, prev?.state, prev?.steps);
    const reruns = o.ofServer && now.progressed ? 0 : prev?.reruns ?? 0;
    return { reruns: reruns + 1, again: reruns < o.allowed, state: bare, steps: [...new Set([...prev?.steps ?? [], ...now.steps ?? []])] };
}

/** The failure text with volatile numbers (counts, ticks, tiles) replaced, so one cause gives one signature. */
export function normalizeFailure(text: string): string {
    return text
        .replace(/^(?:Error:\s*)+/, '')
        .replace(/\d+/g, '#')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 300);
}

/**
 * The failure text of a stage log: the failed step's result, else the anomaly abort reason, else the last RESULT fail
 * line, else the run-module failure line, else `fallback`.
 */
export function stageFailureText(log: string, fallback: string): string {
    const lines = log.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const last = (re: RegExp): string | undefined => {
        for (let i = lines.length - 1; i >= 0; i--) {
            const m = re.exec(lines[i]!);
            if (m) return m[1]!.trim();
        }
        return undefined;
    };
    return last(/PLAN_ROW_STEP_FAILED\s+(.*)$/)
        // An anomaly line ends with " :: tick=... pos=... combos=[...]", a snapshot that differs on every abort.
        ?? last(/LIVE_ANOMALY_ABORT:\s*(.*?)(?:\s+::\s.*)?$/)
        ?? last(/^RESULT fail\s+(.*)$/)
        ?? last(/^\[run-module\] Stage failed:\s*(.*)$/)
        ?? fallback;
}

/**
 * The streak after a failure with `text`: one more when the signature matches the last failure and the attempt made
 * no progress, else a new streak of one.
 */
const RELEASE_MOVED = /release source changed; live starts paused/;
/** A step or a login that ended on a stop file. */
const STOPPED = /(?:^|RESULT fail )(?:script threw: )?(?:Error: )?(?:live admission paused by )?stop file\b/;
export const isStopFileEnd = (text: string): boolean => STOPPED.test(text);

export function nextFailureStreak(
    prev: FailureStreak | undefined,
    text: string,
    release: string,
    at: string,
    progress: AttemptProgress = { progressed: false, evidence: [] },
    state?: StageState | null,
    mark?: string,
): FailureStreak {
    // A stop tells nothing about the stage: the streak and its mark stand as the attempt before left them.
    if (prev && !progress.progressed && STOPPED.test(text)) return prev;
    const signature = normalizeFailure(text);
    // A worker that refuses to start on a moved release (worker-release/peers.ts) did not try the game: a deploy, not a
    // fault, so it never builds a streak. Live IronKilt plan-40 was blocked after two deploys in a row.
    const count = !progress.progressed && prev && prev.signature === signature && !RELEASE_MOVED.test(text) ? prev.count + 1 : 1;
    // The mark of this attempt, else the mark an earlier attempt spent: a stale mark never starts the stage again.
    const spentMark = mark ?? prev?.spentMark;
    return {
        signature, count, sample: text.slice(0, 300), release: release.slice(0, 12), at,
        ...(state ? { state } : prev?.state ? { state: prev.state } : {}),
        ...(progress.progressed ? { progress: progress.evidence } : {}),
        ...(progress.steps?.length ? { steps: progress.steps } : {}),
        ...(spentMark ? { spentMark } : {}),
    };
}

export const isRepeatFailure = (streak: FailureStreak | undefined): boolean =>
    !!streak && streak.count >= REPEAT_FAILURE_LIMIT;

/** The RESULT line of a stage stopped by a repeat failure. */
export function repeatFailureResult(stageId: string, streak: FailureStreak): string {
    const spent = streak.spentMark ? `; ${RETRY_REPEAT_FLAG} ${streak.spentMark} is spent` : '';
    return `RESULT fail REPEAT_FAILURE ${stageId}: the same failure ${streak.count} times in a row with no progress: ${streak.sample} `
        + `(fix the cause while logged out, then rerun with ${RETRY_REPEAT_FLAG} ${nextRetryRepeatMark(stageId, streak.spentMark)}${spent})`;
}

/**
 * Whether the runner may log in for a stage: not after a repeat failure, unless the operator marks the repair with
 * `--retry-repeat <stage>` (ironman-accounts.ts retryRepeatMark). A release change alone is not a repair: live
 * HaggisIron plan-61-legends-quest failed on each of 3 deploys, and each deploy changed files the stage loads. A mark
 * that an earlier attempt of the stage ran with is spent and does not start the stage again.
 */
export function repeatFailureBlock(
    stageId: string,
    streak: FailureStreak | undefined,
    args: readonly string[],
): string | null {
    if (!isRepeatFailure(streak)) return null;
    const mark = retryRepeatMark(args, stageId);
    if (mark && mark !== streak!.spentMark) return null;
    return repeatFailureResult(stageId, streak!);
}

/** The step of the first death of a row whose last entry ended for a cause outside the row, by stage. */
export type RowDeathNotes = Record<string, string>;
/** The runner hands a row its note, so the next death ends the row (row-death.ts deathBefore). */
export const ROW_DEATH_ENV = 'IRONMAN_ROW_DEATH';
/** Notes the first death in the output of a row entry, from its report line (row-death.ts deathReport). With none, the older note stays. */
export function noteRowDeath(notes: RowDeathNotes, stage: string, text: string): void {
    for (const [, json] of text.matchAll(/^DEATH row (\{.*\})\s*$/gm)) {
        try {
            const line = JSON.parse(json!) as { stage?: string; step?: string };
            if (line.stage === stage && line.step) { notes[stage] = line.step; return; }
        } catch { /* a cut line names no step */ }
    }
}

// A stage that fails twice in a row with the same cause stops: the runner refuses a third login for it until a person
// fixes the cause while the account is logged out (research/ironman-run-lessons.md fix 5). Each logged-in tick of a
// repeated failure costs one tick on every open board.

/** Failures in a row with one signature that end the stage's retries. */
export const REPEAT_FAILURE_LIMIT = 2;

/** The flag that lets the runner start a stage blocked by a repeat failure, after a person fixed its cause. */
export const RETRY_REPEAT_FLAG = '--retry-repeat';

export interface FailureStreak {
    /** The normalized failure text. */
    signature: string;
    /** Failures in a row with this signature. */
    count: number;
    /** The raw failure text of the last failure, for the RESULT line. */
    sample: string;
    release: string;
    at: string;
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
        ?? last(/LIVE_ANOMALY_ABORT:\s*(.*)$/)
        ?? last(/^RESULT fail\s+(.*)$/)
        ?? last(/^\[run-module\] Stage failed:\s*(.*)$/)
        ?? fallback;
}

/** The streak after a failure with `text`: one more when the signature matches the last failure, else a new streak. */
export function nextFailureStreak(prev: FailureStreak | undefined, text: string, release: string, at: string): FailureStreak {
    const signature = normalizeFailure(text);
    const count = prev && prev.signature === signature ? prev.count + 1 : 1;
    return { signature, count, sample: text.slice(0, 300), release: release.slice(0, 12), at };
}

export const isRepeatFailure = (streak: FailureStreak | undefined): boolean =>
    !!streak && streak.count >= REPEAT_FAILURE_LIMIT;

/** The RESULT line of a stage stopped by a repeat failure. */
export function repeatFailureResult(stageId: string, streak: FailureStreak): string {
    return `RESULT fail REPEAT_FAILURE ${stageId}: the same failure ${streak.count} times in a row: ${streak.sample} `
        + `(fix the cause while logged out, then rerun with ${RETRY_REPEAT_FLAG} ${stageId})`;
}

/** Whether the runner may log in for a stage: not after a repeat failure, unless the operator names it with the flag. */
export function repeatFailureBlock(
    stageId: string,
    streak: FailureStreak | undefined,
    args: readonly string[],
): string | null {
    if (!isRepeatFailure(streak)) return null;
    const i = args.indexOf(RETRY_REPEAT_FLAG);
    if (i >= 0 && args[i + 1] === stageId) return null;
    return repeatFailureResult(stageId, streak!);
}

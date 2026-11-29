// Structured RunOutcome stdout emission preserving backward-compatible RESULT lines.
import type { RunOutcome } from '../contracts';

export function formatRunOutcomeLine(outcome: RunOutcome): string {
    return `RUN_OUTCOME ${JSON.stringify(outcome)}`;
}

export function runOutcomeToResultLine(outcome: RunOutcome): string {
    if (outcome.kind === 'target_met') {
        const detail = outcome.summary?.trim() || `${outcome.activityId} ticks=${outcome.ticksElapsed}`;
        return `RESULT ok ${detail}`;
    }
    if (outcome.kind === 'missing_supply') {
        const summary = outcome.summary?.trim();
        if (summary) return `RESULT fail ${summary}`;
        const first = outcome.missing[0];
        const detail = first
            ? `next acquisition: ${first.itemName ?? `item ${first.itemId}`} (${first.itemId}) needs ${first.required}, available ${first.available}`
            : 'next acquisition: missing supply';
        return `RESULT fail ${detail}`;
    }
    if (outcome.kind === 'death') {
        const detail = outcome.detail ?? outcome.summary ?? 'died';
        return `RESULT fail ${detail.startsWith('died') ? detail : `died ${detail}`}`;
    }
    const detail = ('detail' in outcome && outcome.detail) || outcome.summary || outcome.kind;
    return `RESULT fail ${detail}`;
}

export function emitRunOutcome(
    outcome: RunOutcome,
    opts: { emitResult?: boolean; write?: (line: string) => void } = {},
): RunOutcome {
    const write = opts.write ?? (line => console.log(line));
    write(formatRunOutcomeLine(outcome));
    if (opts.emitResult) {
        write(runOutcomeToResultLine(outcome));
    }
    return outcome;
}

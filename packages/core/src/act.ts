import { executionContext, executionWait } from '../../../vendor/rs-sdk/sdk/execution-context';
import { onSessionEnd, type TickSource } from './ticks';
import { watchTickStream } from './tick-stream';
import { countWhere } from './inventory-count';

export type Outcome =
    | { ok: true; ticks: number }
    | { ok: false; reason: 'precondition' | 'rejected' | 'timeout' | 'aborted'; detail: string; ticks: number; offPlan?: true };

export type Effect = (before: any, now: any) => boolean;

export interface CheckedSpec {
    name: string;
    pre?: (st: any) => string | null;
    send: () => Promise<unknown>;
    effect: Effect;
    timeoutTicks: number;
    signal?: AbortSignal;
    // Default true: a silent server refusal ends the action. Walk legs turn it off, because bot.walkTo already
    // handles a refused step (it opens the shut door and walks on); stopping on the refusal cut that short.
    rejectOnFeedback?: boolean;
    // When set: after the send has settled, the action ends as `rejected` ("stalled") once the player has stood still
    // this many ticks (standingStill) with no effect. The server can drop an op with no message and leave the player
    // idle, and the action then waited its whole timeout.
    stallTicks?: number;
}

/**
 * Whether the player stood still from one tick to the next: the same tile and plane, no animation, and no dialog or
 * modal open that waits for an answer. A climb plays an animation in its delay, so its ticks do not count.
 */
export const standingStill = (prev: any, now: any): boolean => {
    const a = prev?.player, b = now?.player;
    return !!a && !!b && a.worldX === b.worldX && a.worldZ === b.worldZ && a.level === b.level
        && (b.animId ?? -1) === -1 && !now?.dialog?.isOpen && !now?.modalOpen;
};

const rejectedCount = (st: any): number => st?.opFeedback?.opRejectedCount ?? 0;

// Sends once, then watches each tick for the effect. A rise in opFeedback.opRejectedCount with no effect
// usually means the server refused the op silently (UNSET_MAP_FLAG, no message), so it ends early as `rejected`.
// An accepted op that runs p_stopaction (burying, agility, firemaking, teleports) raises the count too, so those
// callers set rejectOnFeedback false.
export async function checked(s: TickSource, spec: CheckedSpec): Promise<Outcome> {
    if (executionContext.getStore()?.signal.aborted) return new Promise(() => {});
    const before = s.sdk.getState();
    const why = spec.pre?.(before) ?? null;
    if (why) return { ok: false, reason: 'precondition', detail: why, ticks: 0 };
    if (spec.signal?.aborted) return { ok: false, reason: 'aborted', detail: String(spec.signal.reason ?? 'aborted'), ticks: 0 };

    const base = rejectedCount(before);
    let ticks = 0, settled = false, still = 0, prev = before;
    let finish: (o: Outcome) => void = () => {};
    const result = executionWait<Outcome>(resolve => {
        let done = false;
        let off = () => {}, cancelEnd = () => {};
        const cleanup = () => { done = true; off(); cancelEnd(); spec.signal?.removeEventListener('abort', onAbort); };
        finish = (o: Outcome) => { if (!done) { cleanup(); resolve(o); } };
        const onAbort = () => finish({ ok: false, reason: 'aborted', detail: String(spec.signal?.reason ?? 'aborted'), ticks });
        spec.signal?.addEventListener('abort', onAbort);
        cancelEnd = onSessionEnd(s, e => finish({ ok: false, reason: 'aborted', detail: `${spec.name}: session ended (${e.reason})`, ticks }));
        off = watchTickStream(s, () => {
            if (done) return;
            ticks++;
            try {
                const now = s.sdk.getState();
                if (spec.effect(before, now)) return finish({ ok: true, ticks });
                if (spec.rejectOnFeedback !== false && rejectedCount(now) > base) return finish({ ok: false, reason: 'rejected', detail: `${spec.name}: server refused the op`, ticks });
                still = settled && standingStill(prev, now) ? still + 1 : 0;
                prev = now;
                if (spec.stallTicks !== undefined && still >= spec.stallTicks) return finish({ ok: false, reason: 'rejected', detail: `${spec.name}: stalled ${still} ticks with no effect`, ticks });
                if (ticks >= spec.timeoutTicks) return finish({ ok: false, reason: 'timeout', detail: `${spec.name}: no effect in ${ticks} ticks`, ticks });
            } catch (error) {
                finish({ ok: false, reason: 'rejected', detail: `${spec.name}: ${String(error)}`, ticks });
            }
        }, error => finish({ ok: false, reason: 'rejected', detail: `${spec.name}: ${error.message}`, ticks }));
        return cleanup;
    });
    // The send runs alongside the tick watch and is never awaited here: a long bot.walkTo must not hold back an
    // outcome the ticks already decided. A reply with success=false (e.g. "I can't reach that!") or a throw
    // ends the action now, with its message.
    void Promise.resolve()
        .then(() => spec.send())
        .then((reply: any) => {
            settled = true;
            if (reply && typeof reply === 'object' && reply.success === false) {
                finish({ ok: false, reason: 'rejected', detail: `${spec.name}: ${reply.message ?? reply.reason ?? 'failed'}`, ticks });
            }
        })
        .catch(e => finish({ ok: false, reason: 'rejected', detail: `${spec.name}: ${String(e)}`, ticks }));
    return result;
}

const skillXp = (st: any, skill: string): number =>
    (st?.skills ?? []).find((k: any) => k.name.toLowerCase() === skill.toLowerCase())?.experience ?? 0;
const countMatching = (st: any, re: RegExp): number =>
    countWhere((st?.inventory ?? []), (i: any) => re.test(i.name));

export const xpGained = (skill: string): Effect => (b, n) => skillXp(n, skill) > skillXp(b, skill);
export const invGained = (re: RegExp): Effect => (b, n) => countMatching(n, re) > countMatching(b, re);
export const levelIs = (level: number): Effect => (_b, n) => n?.player?.level === level;
export const atTile = (x: number, z: number, level: number, tol: number): Effect => (_b, n) => {
    const p = n?.player;
    return !!p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
};

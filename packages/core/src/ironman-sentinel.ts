// Reads the account's Iron Man status from the server while it plays, a few seconds after each ground action and on a
// fixed period. The server answers `/api/ironman` from the live player (ironman-status.ts), so a loss shows within
// seconds, with the ground actions just before it. The stage then stops at once, and the log names the action.
import type { GroundOpEvent } from './ironman-ground-gate';
import { ironmanVerdict, type IronmanStatus } from './ironman-status';

export interface IronmanSentinelOptions {
    account: string;
    atStart: IronmanStatus | null;
    read: () => Promise<IronmanStatus | null>;
    onLost: (status: IronmanStatus, recentOps: readonly (GroundOpEvent & { at: number })[]) => void;
    log?: (line: string) => void;
    /** Read this long after a ground action. */
    afterOpMs?: number;
    /** Read at least this often. */
    periodMs?: number;
    /** Ground actions kept for the loss report. */
    keepOps?: number;
    now?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
}

export interface IronmanSentinel {
    noteGroundOp(e: GroundOpEvent): void;
    /** Reads the status now. Resolves to the verdict. */
    check(): Promise<ReturnType<typeof ironmanVerdict>>;
    stop(): void;
}

export function startIronmanSentinel(o: IronmanSentinelOptions): IronmanSentinel {
    const log = o.log ?? (line => console.log(line));
    const now = o.now ?? Date.now;
    const setTimer = o.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t; });
    const clearTimer = o.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>));
    const afterOpMs = o.afterOpMs ?? 3_000;
    const periodMs = o.periodMs ?? 60_000;
    const keep = o.keepOps ?? 20;
    const recent: (GroundOpEvent & { at: number })[] = [];
    let stopped = false;
    let lost = false;
    let opTimer: unknown = null;
    let periodTimer: unknown = null;
    let inFlight: Promise<ReturnType<typeof ironmanVerdict>> | null = null;

    const check = (): Promise<ReturnType<typeof ironmanVerdict>> => {
        if (inFlight) return inFlight;
        inFlight = (async () => {
            const status = await o.read().catch(() => null);
            const verdict = ironmanVerdict(o.atStart, status);
            if (verdict === 'lost' && status && !lost && !stopped) {
                lost = true;
                log(`IRONMAN_LOST_LIVE ${JSON.stringify({ account: o.account, reason: status.reason, recentGroundOps: recent })}`);
                o.onLost(status, [...recent]);
            }
            return verdict;
        })().finally(() => { inFlight = null; });
        return inFlight;
    };

    const schedulePeriod = () => {
        if (stopped) return;
        periodTimer = setTimer(() => { void check().finally(schedulePeriod); }, periodMs);
    };
    schedulePeriod();

    return {
        noteGroundOp(e) {
            if (stopped) return;
            recent.push({ ...e, at: now() });
            if (recent.length > keep) recent.splice(0, recent.length - keep);
            if (opTimer !== null) return;
            opTimer = setTimer(() => { opTimer = null; void check(); }, afterOpMs);
        },
        check,
        stop() {
            stopped = true;
            if (opTimer !== null) clearTimer(opTimer);
            if (periodTimer !== null) clearTimer(periodTimer);
            opTimer = periodTimer = null;
        },
    };
}

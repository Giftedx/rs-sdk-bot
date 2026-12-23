// Zero-brain stop-file and end-record helpers shared across fleet daemons without pulling in swarm.ts or Brain.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RefusalCause } from '../../core/src/order-refusal';
import type { LiveRepairKind } from './live-repair';
import { failedStageVerdict, RETRY_REPEAT_FLAG } from '../../core/src/ironman-accounts';
import { stopFilePaths } from '../../core/src/practice-paths';
import { successfulEnd } from '../../core/src/session-admission';
import { isAutoStopText, swarmWroteStop } from '../../core/src/stop-text';

export { isAutoStopText, SWARM_STOP, swarmWroteStop } from '../../core/src/stop-text';

const ACCOUNT = /^[A-Za-z0-9_ -]{1,12}$/;

export type EndRecord = {
    at: number;
    reason: string;
    revision?: string;
    release?: string;
    marketItemId?: number;
    marketVenue?: string;
    marketRefusal?: RefusalCause;
    /** For an enabled live Ironman job that ended for good: retry or hold, and why (live-repair.ts). */
    repair?: { kind: LiveRepairKind; retry: boolean; why: string; attempts: number; stage?: string };
    /** For a --ready-only live Ironman run that stopped logged out before a row that was not ready (ready-gate.ts). */
    readyStop?: { stage: string; row: string };
};

export function persistentEnd(reason: string): boolean {
    return /^(?:died|blocked|gave-up)(?:\b|$)/.test(reason);
}

export function writeSwarmStop(file: string, reason: string): void {
    try { writeFileSync(file, reason, { flag: 'wx' }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
}

export function clearSwarmStop(file: string): boolean {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { return false; }
    if (!swarmWroteStop(text)) return false;
    rmSync(file, { force: true });
    return true;
}

export function clearAutoStop(file: string): boolean {
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { return false; }
    if (!isAutoStopText(text)) return false;
    rmSync(file, { force: true });
    return true;
}

export function clearAccountSwarmStops(account: string, root: string): boolean {
    let cleared = false;
    for (const file of stopFilePaths(account, root)) {
        if (clearSwarmStop(file)) cleared = true;
    }
    return cleared;
}

export function clearAccountAutoStops(account: string, root: string): boolean {
    let cleared = false;
    for (const file of stopFilePaths(account, root)) {
        if (clearAutoStop(file)) cleared = true;
    }
    return cleared;
}

export function endedForGood(end: { reason: string } | undefined, repeat: boolean | undefined): boolean {
    return !!end && (!repeat || !successfulEnd(end.reason));
}

export function setEndedCaseInsensitive(ended: Map<string, EndRecord>, account: string, record: EndRecord): Map<string, EndRecord> {
    const lower = account.toLowerCase();
    for (const existing of [...ended.keys()]) {
        if (existing !== account && existing.toLowerCase() === lower) ended.delete(existing);
    }
    return ended.set(account, record);
}

export function dedupeEnded(ended: ReadonlyMap<string, EndRecord>): Map<string, EndRecord> {
    const out = new Map<string, EndRecord>();
    const byLower = new Map<string, { key: string; at: number }>();
    for (const [name, end] of ended) {
        const lower = name.toLowerCase();
        const prev = byLower.get(lower);
        if (prev) {
            if (end.at < prev.at) continue;
            out.delete(prev.key);
        }
        byLower.set(lower, { key: name, at: end.at });
        out.set(name, end);
    }
    return out;
}

export function loadEnded(file: string): Map<string, EndRecord> {
    if (!existsSync(file)) return new Map();
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid swarm end-state object');
    const entries = Object.entries(raw) as [string, EndRecord][];
    const out = new Map<string, EndRecord>();
    const byLower = new Map<string, { key: string; at: number }>();
    for (const [name, end] of entries) {
        if (
            !ACCOUNT.test(name) || !end || !Number.isFinite(end.at) || end.at < 0
            || typeof end.reason !== 'string' || !end.reason.trim() || (end.revision !== undefined && typeof end.revision !== 'string')
        ) throw new Error('invalid swarm end-state record');
        const lower = name.toLowerCase();
        const prev = byLower.get(lower);
        if (prev) {
            if (end.at < prev.at) continue;
            out.delete(prev.key);
        }
        byLower.set(lower, { key: name, at: end.at });
        out.set(name, end);
    }
    return out;
}

export const scriptKey = (script: string) => script.trim().replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();

export function failedScript(end: EndRecord): string | null {
    try {
        const r = JSON.parse(end.revision ?? '');
        return Array.isArray(r) && typeof r[0] === 'string' && r[0].trim() ? scriptKey(r[0]) : null;
    } catch { return null; }
}

// The script of a missionSignature() revision, and whether a brain plan built the job (brainJobFor sets
// BRAIN_ACTIVITY_ID; no swarm.json job sets it). Null when the revision is not a signature.
function revisionJob(revision: string | undefined): { script: string; brain: boolean } | null {
    try {
        const r = JSON.parse(revision ?? '');
        if (!Array.isArray(r) || typeof r[0] !== 'string' || !r[0].trim()) return null;
        const env: unknown[] = Array.isArray(r[3]) ? r[3] : [];
        return { script: scriptKey(r[0]), brain: env.some(e => Array.isArray(e) && e[0] === 'BRAIN_ACTIVITY_ID') };
    } catch { return null; }
}

/** The args of a missionSignature() revision (session-mission.ts: field 5 when the job has args), else []. */
export function revisionArgs(revision: string | undefined): string[] {
    try {
        const r = JSON.parse(revision ?? '');
        const args: unknown = Array.isArray(r) ? r[5] : undefined;
        return Array.isArray(args) ? args.filter((a): a is string => typeof a === 'string') : [];
    } catch { return []; }
}

// True when the end belongs to a different job than the one the account has now: another script, or a brain
// job while the brain does not manage the account. That end does not hold the new job.
function foreignEnd(revision: string | undefined, current: string | undefined, brainManaged: boolean): boolean {
    if (!revision || !current || revision === current) return false;
    const ended = revisionJob(revision), now = revisionJob(current);
    return !!ended && !!now && (ended.script !== now.script || (ended.brain && !brainManaged));
}

export const RELEASE_PAUSE_BASE_MS = 15_000;
export const RELEASE_PAUSE_MAX_MS = 60_000;

export function releasePauseBackoffMs(streak: number): number {
    const step = Math.max(1, Math.floor(streak));
    return Math.min(RELEASE_PAUSE_MAX_MS, RELEASE_PAUSE_BASE_MS * 2 ** Math.min(step - 1, 4));
}

export function releasePauseWaitMs(
    end: Pick<EndRecord, 'at' | 'reason'> | undefined,
    streak: number,
    now: number,
): number {
    if (!end || !/^release-paused\b/.test(end.reason) || !Number.isFinite(end.at)) return 0;
    const wait = end.at + releasePauseBackoffMs(streak) - now;
    return wait > 0 ? wait : 0;
}

/** Whether the job has a repair mark that the stopped run did not have. A stop file ends a run for a repair, and the new mark starts it. */
export function stoppedMarkAdded(end: { reason: string; revision?: string } | undefined, revision: string | undefined): boolean {
    if (!end || !/^stopped after \d+ runs$/.test(end.reason)) return false;
    const had = revisionArgs(end.revision);
    return revisionArgs(revision).some((v, i, args) => args[i - 1] === RETRY_REPEAT_FLAG && !had.includes(v));
}

/** The end record fields that startable reads. */
type StartEnd = {
    reason: string; at?: number; revision?: string; release?: string;
    repair?: { kind: string; why: string; stage?: string };
    readyStop?: { stage: string; row: string };
};

export function startable(
    accounts: string[],
    repeat: boolean | undefined,
    ended: Map<string, StartEnd>,
    statusAge: (a: string) => number,
    statusStarted?: (a: string) => number | undefined,
    revision?: string,
    stopped?: (a: string) => boolean,
    brainManaged?: (a: string) => boolean,
    release?: string,
    releasePauseWait?: (a: string) => number,
    noOpHold?: (a: string) => string | undefined,
    readyRow?: (row: string) => boolean,
): { start: string[]; blocked: Record<string, string> } {
    const start: string[] = [];
    const blocked: Record<string, string> = {};
    let lowerMap: Map<string, StartEnd> | null = null;
    for (const a of accounts) {
        let end = ended.get(a);
        if (end === undefined && ended.size > 0) {
            if (!lowerMap) {
                lowerMap = new Map();
                for (const [name, rec] of ended) lowerMap.set(name.toLowerCase(), rec);
            }
            end = lowerMap.get(a.toLowerCase());
        }
        const newMission = !!end?.revision && !!revision && end.revision !== revision
            && (/^done(?: after \d+ runs)?$/.test(end.reason) || (!/^died\b/.test(end.reason) && foreignEnd(end.revision, revision, !!brainManaged?.(a))));
        const brainSwitched = !!brainManaged?.(a) && !!end?.revision && !!revision && end.revision !== revision && !/^died\b/.test(end.reason);
        // A failed Iron Man stage resumes only on a new repair mark, never on a release change (ironman-accounts.ts).
        const stageVerdict = end && !newMission ? failedStageVerdict(end.repair, revisionArgs(revision), revisionArgs(end.revision)) : undefined;
        const releaseChanged = !stageVerdict && !!end?.release && !!release && end.release !== release && !/^died\b/.test(end.reason) && !successfulEnd(end.reason);
        const releaseWait = end && /^release-paused\b/.test(end.reason) ? (releasePauseWait?.(a) ?? 0) : 0;
        // A run that stopped logged out before a row that was not ready starts again once the ready list holds the row.
        const readyStop = end?.readyStop && successfulEnd(end.reason) ? end.readyStop : undefined;
        const readyNow = !!readyStop && !!readyRow?.(readyStop.row);
        const resumable = !!end && (
            (/^refused\b/.test(end.reason) && !!end.revision && !!revision && end.revision !== revision)
            || (/^release-paused\b/.test(end.reason) && releaseWait <= 0)
            || /^released\b/.test(end.reason)
            || brainSwitched || releaseChanged || stoppedMarkAdded(end, revision) || stageVerdict?.act === 'resume' || readyNow
        );
        if (stopped?.(a)) blocked[a] = 'paused: stop file';
        else {
            const noOp = noOpHold?.(a);
            if (noOp) blocked[a] = noOp;
            else if (stageVerdict?.act === 'hold') blocked[a] = `held: ${stageVerdict.why}`;
            else if (releaseWait > 0) {
                blocked[a] = `paused: worker release backoff (${Math.ceil(releaseWait / 1000)}s)`;
            } else if (endedForGood(end, repeat) && !newMission && !resumable) {
                blocked[a] = /^release-paused\b/.test(end!.reason) ? 'paused: worker release'
                    : readyStop ? `waiting offline: ready stop before ${readyStop.stage}: row ${readyStop.row} is not in the ready list`
                    : `ended: ${end!.reason}`;
            } else if (statusAge(a) < 30_000) {
                let started: number | undefined;
                try { started = statusStarted?.(a); } catch { /* unknown remains external */ }
                if (end && /^done(?: after \d+ runs)?$/.test(end.reason) && Number.isFinite(end.at) && Number.isFinite(started) && started! > 0 && started! <= end.at!) {
                    start.push(a);
                } else {
                    blocked[a] = 'external (status fresh, not started by swarm)';
                }
            } else start.push(a);
        }
    }
    return { start, blocked };
}

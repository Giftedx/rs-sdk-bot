// Repair of an enabled live Ironman job that ended for good. The live runner runs with maxRestarts 0, so a failure
// ends its supervisor gave-up or blocked after one run, and the swarm does not start a non-standing job again after
// such an end (swarm-stop.ts startable). Live HaggisIron sat offline after a release refusal until the owner saw it.
// The end alert (packages/dashboard alerts, kind `ended`) names the end. This module decides what the controller does
// next from the run's last RESULT line and its last `[live-runner]` line:
// - a cause that clears by itself (a release refusal or reload, a refused login, the route service, a held lease, low
//   free RAM, an offline wait cut short) gets a new run after a bounded backoff;
// - every other cause (a death, an owner hold, a repeated failure, a gameplay failure, an unknown end) holds, with
//   the reason in the SWARM log line and in the end record.

import { FAILED_STAGE_KINDS, failedStageOf } from '../../core/src/ironman-accounts';
import { isWorkerReleaseHold } from '../../core/src/worker-release';

/** The live runner script of the strict Ironman accounts. */
export const LIVE_IRONMAN_SCRIPT = 'scripts/ironman-live-run/live-runner.ts';
// The same key as swarm-stop.ts scriptKey. swarm-stop.ts imports this module, so this module does not import it.
export const isLiveIronmanScript = (script: string | undefined): boolean =>
    !!script && script.trim().replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() === LIVE_IRONMAN_SCRIPT;

export type LiveRepairKind =
    | 'release-refusal' | 'release-reload' | 'login-refused' | 'route-service' | 'lease-held' | 'low-ram' | 'offline-wait' | 'transient-stage'
    | 'owner-hold' | 'died' | 'repeat-failure' | 'stage-failure' | 'partner-recovery' | 'unknown';

export interface LiveRepair {
    kind: LiveRepairKind;
    retry: boolean;
    why: string;
    /** The failed stage of a stage-failure or repeat-failure end, when its text names one. */
    stage?: string;
}

/** The new runs one streak of repairs may start. A run that made progress starts a new streak. */
export const LIVE_REPAIR_MAX_ATTEMPTS = 5;
export const LIVE_REPAIR_BASE_MS = 60_000;
export const LIVE_REPAIR_MAX_MS = 15 * 60_000;

/** The wait before repair `attempt` (1 = the first retry): 1, 2, 4, 8 minutes, then 15 minutes. */
export function liveRepairBackoffMs(attempt: number): number {
    const step = Math.max(1, Math.floor(attempt));
    return Math.min(LIVE_REPAIR_MAX_MS, LIVE_REPAIR_BASE_MS * 2 ** (step - 1));
}

const RETRY: ReadonlyArray<[LiveRepairKind, RegExp]> = [
    // A settle before a stage, then a throw (live-runner.ts): the new process loads the new release.
    ['release-reload', /^RESULT ok release changed before \S+|release moved from \w+ to \w+; a new runner process/],
    ['low-ram', /^RESULT ok low free RAM before \S+|Aborted before \S+: free RAM [\d.]+ GiB < [\d.]+ GiB/],
    // plan-row-live.ts logs out for an offline wait; a last RESULT line of that settle means the run ended in the wait.
    ['offline-wait', /^RESULT ok wait-offline logout \(/],
    ['route-service', /Ironman route service (?:unavailable|could not plan the first walk) before login|route-service (?:timeout|unavailable)/i],
    ['lease-held', /\blease\b.*\b(?:held|refus|active|present)|fleet account claim held|recovery lease/i],
    ['login-refused', /\blogin(?: refused|: | failed| timed? ?out)|already logged in|ECONNREFUSED|ECONNRESET|connect(?:ion)? (?:refused|timed? ?out|failed)/i],
];

// An owner stop and a repeated failure hold before any retry rule.
const OWNER: ReadonlyArray<[LiveRepairKind, RegExp]> = [
    ['owner-hold', /stop file present|^RESULT ok held before \S+|^RESULT fail stop file\b|Aborted before \S+: .*\b(?:hold|paused)\b/i],
    ['repeat-failure', /\bREPEAT_FAILURE\b/],
];

// live-runner.ts liveHold before a stage: `stop file present at <path>` for an account stop file (`stop-<account>`,
// no extension). Another stop file (a chain stop, a `.held` file) has no account to check, so it holds as before.
const PRE_STAGE_STOP = /stop file present at .*[\\/]stop-[A-Za-z0-9_ ]{1,12}\s*$/;

/**
 * True when a stop file holds `account` or a partner that its live-runner job names (ironman-accounts.ts
 * ironmanPartners: partner name, lower case, to the Iron Man accounts that name it).
 */
export function liveStopFile(
    account: string,
    partners: ReadonlyMap<string, readonly string[]>,
    stopped: (name: string) => boolean,
): boolean {
    if (stopped(account)) return true;
    const lower = account.toLowerCase();
    for (const [partner, owners] of partners) {
        if (owners.some(o => o.toLowerCase() === lower) && stopped(partner)) return true;
    }
    return false;
}

// The runner's own verdict on a failed stage (live-runner.ts, stage-receipt.ts isTransientStageFailure): a stage that
// failed for a cause that clears by itself retries, every other failed stage holds.
const TRANSIENT_STAGE = /Stage \S+ failed \(.*\); transient launch failure, safe to retry/;

/** The same verdict as the whole last line of the runner. */
const TRANSIENT_LINE = /^\[live-runner\] Stage \S+ failed \(.*\); transient launch failure, safe to retry\.?\s*$/;

const HOLD: ReadonlyArray<[LiveRepairKind, RegExp]> = [
    // live-runner.ts stops before a partner stage whose partner needs an authenticated session recovery
    // (owner-hold.ts partnerClaimHold). A retry logs the main in again and stops at the same claim.
    ['partner-recovery', /\bpartner \S+ needs a session recovery\b/],
    ['stage-failure', /PLAN_ROW_STEP_FAILED|LIVE_ANOMALY_ABORT|IRONMAN_LOST|Stage \S+ failed/],
];

/**
 * What the controller does after an enabled live Ironman job ended for good. `reason` is the supervisor end
 * (`gave-up after 1 runs`), `result` the run's last RESULT line, `runnerLine` its last `[live-runner]` line (a run
 * that threw before a RESULT line leaves only that).
 */
export function classifyLiveEnd(o: { reason: string; result?: string; runnerLine?: string }): LiveRepair {
    // The supervisor names each run `died` that holds a death of an open row. The runner tells what ended the row: after the
    // first death a row goes on, and a server restart, a moved release or a refused login can end it then.
    if (/^died\b/.test(o.reason) && o.runnerLine && TRANSIENT_LINE.test(o.runnerLine)) return { kind: 'transient-stage', retry: true, why: o.runnerLine.slice(0, 200) };
    if (/^died\b/.test(o.reason)) return { kind: 'died', retry: false, why: 'the account died; the route or the food plan needs a repair' };
    const texts = [o.result, o.runnerLine].filter((t): t is string => !!t && t.trim() !== '');
    // A stop that did not end (packages/core/src/bot/settle.ts): a new login can stand online in the same way.
    const overdue = texts.find(text => /\bstop overdue\b/.test(text));
    if (overdue) return failedStageRepair({ kind: 'stage-failure', retry: false, why: overdue.slice(0, 200) }, texts);
    for (const text of texts) {
        for (const [kind, re] of OWNER) {
            if (!re.test(text)) continue;
            const repair = failedStageRepair({ kind, retry: false, why: text.slice(0, 200) }, texts);
            // A stop file that the runner saw before a stage (its own or a partner's) failed no stage: the run starts
            // again once no stop file of the main or its partners is present (liveRepairStep stopFile). A partner's
            // stop file ended live MoreHaggis "gave-up" before plan-19, and the end held after the file was removed.
            return kind === 'owner-hold' && !repair.stage && PRE_STAGE_STOP.test(text) ? { ...repair, retry: true } : repair;
        }
    }
    for (const text of texts) {
        if (TRANSIENT_STAGE.test(text)) return { kind: 'transient-stage', retry: true, why: text.slice(0, 200) };
    }
    for (const text of texts) {
        for (const [kind, re] of HOLD) if (re.test(text)) return failedStageRepair({ kind, retry: false, why: text.slice(0, 200) }, texts);
    }
    for (const text of texts) {
        if (isWorkerReleaseHold(text) || /no worker progress: (?:release source changed|active legacy\/different release)/.test(text)) {
            return { kind: 'release-refusal', retry: true, why: text.slice(0, 200) };
        }
        for (const [kind, re] of RETRY) if (re.test(text)) return { kind, retry: true, why: text.slice(0, 200) };
    }
    for (const text of texts) {
        if (/\bStopped before [\w.-]+:/.test(text)) {
            return failedStageRepair({ kind: 'stage-failure', retry: false, why: text.slice(0, 200) }, texts);
        }
    }
    return { kind: 'unknown', retry: false, why: texts[0]?.slice(0, 200) ?? `no RESULT line (${o.reason})` };
}

function failedStageRepair(repair: LiveRepair, texts: readonly string[]): LiveRepair {
    if (!FAILED_STAGE_KINDS.has(repair.kind)) return repair;
    const stage = texts.map(failedStageOf).find(Boolean);
    return stage ? { ...repair, stage } : repair;
}

export type LiveRepairStep =
    | { act: 'retry'; attempt: number }
    | { act: 'wait'; ms: number }
    | { act: 'hold'; why: string };

/**
 * The logout state of an account's last session for a repair: the proof state (session-lifecycle.ts readLogoutProof),
 * or `dropped` for a held proof of a session that the server dropped (`ended disconnected`).
 */
export type LiveRepairLogout = 'confirmed' | 'held' | 'dropped' | 'none' | 'invalid';

/** The repair logout state of a logout proof. */
export const liveRepairLogout = (proof: { state: 'confirmed' | 'held' | 'none' | 'invalid'; reason?: string }): LiveRepairLogout =>
    proof.state === 'held' && proof.reason === 'ended disconnected' ? 'dropped' : proof.state;

/**
 * The repair logout state of `account`, read on the server that its bot.env names (ironman-status.ts accountServer), or
 * on `fallback` when it names none. The session lifecycle keys each proof by the server of the login: live HaggisIron
 * logs in to rs-sdk.maxbittker.com, and a read on rs-sdk-demo.fly.dev found no proof and held every end of the run.
 */
export function liveRepairLogoutOf(account: string, o: {
    serverOf: (account: string) => string | null;
    fallback: string;
    read: (account: string, server: string) => { state: 'confirmed' | 'held' | 'none' | 'invalid'; reason?: string };
    below?: (account: string, server: string) => { end: 'logged-out' | 'disconnected' } | null;
}): LiveRepairLogout {
    try {
        const server = o.serverOf(account) ?? o.fallback, logout = liveRepairLogout(o.read(account, server));
        if (logout !== 'held' || !o.below) return logout;
        // The newest attempts opened no game socket and their owners are gone (session-admission.ts
        // sessionBelowDeadPreConnects): the account is as the session below them left it, and the swarm start admits it.
        const below = o.below(account, server);
        return below ? (below.end === 'disconnected' ? 'dropped' : 'confirmed') : logout;
    } catch { return 'invalid'; }
}

/**
 * The next step for an ended job with repair `repair`, after `attempts` repair runs in this streak. A retry needs no
 * owner stop file and a session that the server confirmed logged out. A failed connect leaves the proof held
 * (session-lifecycle.ts attemptOutcome): the server can have logged the account in. The session recovery confirms the
 * logout, and the step is a retry at the next check after that. The first retry of a dropped session has no backoff:
 * the server keeps the player in the world while the board clock runs, and the next login of the run takes the player
 * over (fleet-trade-claim.ts droppedOwnSession). The retries after it wait: with no internet each one ends in seconds,
 * and the player has left the world after 500 ticks.
 */
export function liveRepairStep(o: {
    repair: LiveRepair;
    attempts: number;
    endedAt: number;
    now: number;
    stopFile: boolean;
    logout: LiveRepairLogout;
    /** True when the account has never logged in (no status file); lets a pre-stage owner-hold retry once stop files clear. */
    neverLoggedIn?: boolean;
}): LiveRepairStep {
    if (!o.repair.retry) return { act: 'hold', why: `${o.repair.kind}: ${o.repair.why}` };
    if (o.stopFile) return { act: 'hold', why: 'stop file present' };
    if (o.attempts >= LIVE_REPAIR_MAX_ATTEMPTS) {
        return { act: 'hold', why: `${o.repair.kind}: ${o.attempts} repair runs in a row ended the same way: ${o.repair.why}` };
    }
    if (o.logout === 'dropped') {
        const left = o.attempts ? o.endedAt + liveRepairBackoffMs(o.attempts) - o.now : 0;
        return left > 0 ? { act: 'wait', ms: left } : { act: 'retry', attempt: o.attempts + 1 };
    }
    if (o.logout === 'held') return { act: 'hold', why: 'logout held: the retry waits for the session recovery to confirm the logout' };
    const freshOwnerHold = o.logout === 'none' && o.neverLoggedIn === true && o.repair.kind === 'owner-hold';
    if (o.logout !== 'confirmed' && !freshOwnerHold) return { act: 'hold', why: 'no confirmed logout proof for the last session' };
    const wait = o.endedAt + liveRepairBackoffMs(o.attempts + 1) - o.now;
    if (wait > 0) return { act: 'wait', ms: wait };
    return { act: 'retry', attempt: o.attempts + 1 };
}

/** True for a run line that shows game progress: a passed stage or a finished row step. A new repair streak starts. */
export const liveProgressLine = (line: string): boolean =>
    /^\[live-runner\] <<< Stage \S+ PASSED\b/.test(line) || /^PLAN_ROW_STEP \{.*"result":"RESULT ok\b/.test(line);

/** The repair an end record keeps, or undefined: only an enabled live Ironman job's end for good gets one. */
export function liveRepairRecord(o: {
    endReason: string;
    script: string | undefined;
    result?: string;
    runnerLine?: string;
    attempts: number;
}): (LiveRepair & { attempts: number }) | undefined {
    if (!/^(?:died|blocked|gave-up)(?:\b|$)/.test(o.endReason) || !isLiveIronmanScript(o.script)) return undefined;
    return { ...classifyLiveEnd({ reason: o.endReason, result: o.result, runnerLine: o.runnerLine }), attempts: o.attempts };
}

/** The repair step of each account of a live Ironman job whose end record holds a repair. */
export function liveRepairSteps(o: {
    accounts: readonly string[];
    end: (account: string) => { at: number; repair?: LiveRepair & { attempts: number } } | undefined;
    now: number;
    stopFile: (account: string) => boolean;
    logout: (account: string) => LiveRepairLogout;
    neverLoggedIn?: (account: string) => boolean;
}): { account: string; step: LiveRepairStep }[] {
    const out: { account: string; step: LiveRepairStep }[] = [];
    for (const account of o.accounts) {
        const end = o.end(account);
        if (!end?.repair) continue;
        out.push({ account, step: liveRepairStep({
            repair: end.repair, attempts: end.repair.attempts, endedAt: end.at, now: o.now,
            stopFile: o.stopFile(account), logout: o.logout(account),
            neverLoggedIn: o.neverLoggedIn?.(account),
        }) });
    }
    return out;
}

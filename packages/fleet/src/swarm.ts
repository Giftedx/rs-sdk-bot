// Swarm process controller: drains Brain OperatorCommands, runs Brain scheduling cycles
// (publishing .practice/live/fleet-state.json), admits and supervises bounded workers,
// handles session-recovery dispatches, and maintains .practice/swarm-state.json + swarm-owner.json.
// Usage: bun packages/fleet/src/swarm.ts [plan.json] [--nonce=<id>] [--watch-id=<uuid>]
import { LIVE_BASE, LIVE_SERVER, LIVE_TICK_MS } from '../../core/src/websocket-proxy';
import { createHash, randomUUID } from 'node:crypto';
import {
    appendFileSync, closeSync, existsSync, mkdirSync, openSync,
    readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync,
} from 'node:fs';
import { spawn as spawnChild } from 'node:child_process';
import { freemem, hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { defaultActivityCatalog, createRateStore, OutcomeClassifier, type AccountActiveJob, type AccountPlan, type PlannedStep } from '../../brain/src/index';
import { writeActivityView } from '../../brain/src/activity-view';
import { warmStaticBotTables } from '../../core/src/bot';
import { DEFAULT_MARKET_COOLDOWN_MS, isClaimHeldResult, shopRestockCooldownMs, shopStockWaitText } from '../../brain/src/outcome-classifier';
import { fencedInAt, isStrandedPosition } from '../../brain/src/snapshot';
import { bankAllReceipt, noOpRunsFile, NoOpRunGuard, statusFingerprint, type RunFingerprint } from '../../core/src/noop-runs';
import { accountClassLevels, defectBlocksAccount } from '../../brain/src/planner';
import { COOKED_FOOD_BASE_IDS, COOKED_FOOD_IDS, payoutWaiting, type DemandNear } from '../../core/src/bank-demand';
import { cargoAccountServer } from '../../core/src/cargo';
import { hostPoolBunEnv, leanBunEnv, stripHostPoolOverrides } from '../../core/src/lean-bun-env';
import { parseStep, tokenizeStep, type Step } from '../../core/src/chain-step';
import { controllerNamed, releaseLease, renewLease, saveLaunch, takeLease } from '../../core/src/controllers';
import { FLEET_DIR, loadOwners, mySide, sideOf, type Owner } from '../../core/src/fleet';
import {
    acquireFleetLease,
    commitFleetGitRecordAsync,
    FLEET_LEASE_RENEW_MS,
    FLEET_LEASE_RETRY_MS,
    FLEET_LEASE_TTL_MS,
    fleetCheckoutId,
    fleetGitRetryable,
    fleetGitWindow,
    fleetGitWindowAsync,
    fleetLeaseAllowsWorker,
    fleetPushRetryable,
    pushFleetGitRecordAsync,
    readFleetGitRefsAsync,
    writeFence,
} from '../../core/src/fleet-lease';
import { jobLogStart } from '../../core/src/job-log';
import { reloadDue, respawnDaemon } from '../../core/src/live-reload';
import { rotateLog } from '../../core/src/log-rotate';
import { FREE_FLOOR_GB } from '../../core/src/memory';
import { STABLE_CAUSES, unplacedCause, type RefusalCause } from '../../core/src/order-refusal';
import { atomicJson, ownerPlanPath } from '../../core/src/plan-lock';
import { hasStopFile, lifecycleReadRoots, liveRoot, operatorCommandsDir, practiceRoot, readStopFile, repoRoot, statusReadDirs, stopFilePaths } from '../../core/src/practice-paths';
import { laterProcessHolds, PID_START_SLACK_MS, processInfoBatchAsync, processMatchesRecentAsync, processStartTimes, processStartTimesAsync } from '../../core/src/proc';
import { ensureLiveProcessPriority } from '../../core/src/process-priority';
import {
    BOOTSTRAP_STATUS_AGE_MS, DROPPED_SESSION_REASON, SessionAdmissionError, deadProtectedIronmanSession,
    liveAccountServer, missionSignature as sharedMissionSignature, readAdmissionStatus,
    sessionBelowDeadPreConnects, successfulEnd, withSessionAdmission, type LiveAdmissionOptions, type SessionBelowDeadPreConnects,
} from '../../core/src/session-admission';
import {
    listAttempts, readLogoutProof, resolveLifecycleRoot, verifyLegacyLogout,
    type LegacyLogoutClaim, type LegacyLogoutProof, type LogoutProof,
} from '../../core/src/session-lifecycle';
import { createRecoveryDispatch } from '../../core/src/session-recovery-dispatch';
import { assertNoRecoveryLease, heldRecoveryOwners, releaseExpiredRecoveryLeases } from '../../core/src/session-recovery-permit';
import { savedProcessAlive, type ProcessStarts } from '../../core/src/session-takeover';
import { isActiveSpecialist, RESERVED_ACCOUNTS, SPECIALIST_BOARDS } from '../../core/src/specialist-boards';
import { renameRetry } from '../../core/src/status';
import { ownedAccounts } from '../../core/src/tradeguard';
import { assertWorkerRelease, cachedLaunchRevision, cachedReleaseFor, cachedReleaseForAsync, ironmanJobAccount, workerEntries } from '../../core/src/worker-release';
import { trimBrainResult, type BrainStatusSnapshot, type BrainWorkerRequest, type BrainWorkerResponse, type RetainedBrainResult } from './brain-worker-protocol';
import { DRAIN_STOP_MS, DRAIN_STOP_TEXT, drainedFiles, pendingUpdateReader, type PendingUpdate } from './live-update/pending';
import {
    captureRunBaseline,
    drainWorkerOutcomeInbox,
    extractWorkerOutcomeInput,
    recordWorkerOutcome,
    gateHeldRunEnd,
    runBrainCycle,
    type BrainCycleResult,
    type RunTelemetryBaseline,
} from './brain-runtime';
import { chainRoundsForSteps, dispatchAccountPlan, type DispatchedAccountPlan } from './worker-dispatch';
import { courierDeliveryWaiting, deliveryResume, foodDeficit, selectFoodSource } from './courier-admission';
import { InfraCircuitBreaker, classifyInfraFault } from './infra-circuit-breaker';
import {
    clearAccountAutoStops,
    clearAccountSwarmStops,
    clearAutoStop,
    clearSwarmStop,
    dedupeEnded,
    endedForGood,
    failedScript,
    isAutoStopText,
    loadEnded,
    persistentEnd,
    RELEASE_PAUSE_BASE_MS,
    RELEASE_PAUSE_MAX_MS,
    releasePauseBackoffMs,
    releasePauseWaitMs,
    revisionArgs,
    scriptKey,
    startable,
    SWARM_STOP,
    swarmWroteStop,
    writeSwarmStop,
    type EndRecord,
} from './swarm-stop';
import { askWorkersToLogOut } from './worker-stop';
import { RETRY_REPEAT_FLAG, failedStageVerdict, ironmanPartners, isProtectedIronmanName } from '../../core/src/ironman-accounts';
import { readyRowCheck, readyStopOf } from '../../core/src/ironman-ready-rows';
import { LIVE_REPAIR_MAX_ATTEMPTS, isLiveIronmanScript, liveProgressLine, liveRepairLogoutOf, liveRepairRecord, liveRepairSteps, liveStopFile } from './live-repair';

export {
    clearAccountAutoStops,
    clearAccountSwarmStops,
    clearAutoStop,
    clearSwarmStop,
    endedForGood,
    failedScript,
    isAutoStopText,
    loadEnded,
    persistentEnd,
    RELEASE_PAUSE_BASE_MS,
    RELEASE_PAUSE_MAX_MS,
    releasePauseBackoffMs,
    releasePauseWaitMs,
    scriptKey,
    startable,
    SWARM_STOP,
    swarmWroteStop,
    writeSwarmStop,
    type EndRecord,
};

export type Job = {
    autopilot?: string;
    template?: string;
    account?: string;
    accounts?: string[];
    host?: boolean;
    orchestrate?: boolean;
    args?: string[];
    maxRestarts?: number;
    standingRetry?: boolean;
    standing?: boolean;
    script: string;
    role?: string;
    goal?: string;
    env?: Record<string, string>;
    envByAccount?: Record<string, Record<string, string>>;
    enabled: boolean;
    repeat?: boolean;
    note?: string;
    whenCargoFrom?: string[];
    demandNear?: { x: number; z: number; radius: number };
    whenFoodLowFrom?: string[];
    foodLowBelow?: number;
    foodSourceAccount?: string;
    foodSourceAccounts?: string[];
    sourceFoodMinimum?: number;
    activityId?: string;
    outcomeActivityId?: string;
    isMultiStepChain?: boolean;
    // The activity of each chain step in order ('' for a step with none), so a failed chain charges the step that failed.
    chainActivityIds?: string[];
    marketItemId?: number;
    marketVenue?: string;
    demandId?: string;
    // The brain plan starts with a location recovery: an ok end at a tile that is not stranded ends its stranded hold.
    locationRecovery?: boolean;
};

type Plan ={ maxBots: number; minFreeGB: number; jobs: Job[]; boundedRecovery?: boolean; boundedInspection?: boolean };

type Run = {
    pid: number;
    started: number;
    accounts: string[];
    revision: string;
    host?: boolean;
    poolId?: string;
    poolStarted?: number;
    poolAttached?: boolean;
    log: string;
    offset: number;
    activityId?: string;
    outcomeActivityId?: string;
    isMultiStepChain?: boolean;
    chainActivityIds?: string[];
    marketItemId?: number;
    marketVenue?: string;
    demandId?: string;
    workerRelease?: string;
    // The worker entry files whose release the run pinned (workerEntries): a repeat-fault hold is lifted when it changes.
    workerEntries?: string[];
    baseline?: RunTelemetryBaseline;
    // The brain plan started this run. `finite` marks a brain job with a restart limit (quest, market, chain, walk).
    brain?: boolean;
    finite?: boolean;
    locationRecovery?: boolean;
    // The account state at the start (noop-runs.ts statusFingerprint) and a short name of the job.
    fingerprint?: RunFingerprint;
    label?: string;
};

export type SavedRun = Run & { key: string };
export type ParsedJob = { key: string; accounts: string[]; host: boolean; job: Job };

export type SelectedBrainDispatch =
    | { readonly mode: 'none' }
    | { readonly mode: 'session_recovery' }
    | { readonly mode: 'fleet_trade' }
    | {
          readonly mode: 'worker';
          readonly step: Step;
          readonly displayActivityId?: string;
          readonly attributedActivityId?: string;
          readonly isMultiStepChain: boolean;
          readonly chainActivityIds?: readonly string[];
          readonly marketItemId?: number;
          readonly marketVenue?: string;
      };

// The result a run log line gives, and the last full worker RESULT line. The supervisor echoes each run's result cut
// to 200 characters ("SUPERVISE run N exit C: <result>"); when the worker printed that result in full, the full line
// keeps its tail (the chain summary, the cause). A crash result exists only in the echo.
export function resultLineOf(line: string, result: string, lastFull: string | undefined): [string, string | undefined] {
    if (!/^SUPERVISE run \d+ exit /.test(line)) return [result, result];
    return [lastFull !== undefined && lastFull.startsWith(result) ? lastFull : result, lastFull];
}

// The activity a finished run is charged to. A one-round chain stops at its first failed step and ends with
// "chain rounds=1 ok=N failed=1" (packages/core/src/chain-step.ts), so step N failed and takes the outcome, not the
// first work step after it. A failed step with no activity (a walk to the spot) charges none.
export function chainOutcomeActivity(chainActivityIds: readonly string[] | undefined, lastResultLine: string | undefined, fallback: string | undefined): string | undefined {
    if (!chainActivityIds?.length || lastResultLine === undefined) return fallback;
    const m = /\bchain rounds=1 ok=(\d+) failed=1\b/.exec(lastResultLine);
    if (!m) return fallback;
    const index = Number(m[1]);
    if (index >= chainActivityIds.length) return fallback;
    return chainActivityIds[index] || undefined;
}

export function selectBrainDispatchStep(
    dispatched: DispatchedAccountPlan,
    accountSteps: readonly PlannedStep[] = [],
): SelectedBrainDispatch {
    const first = dispatched.steps[0];
    if (!first) return { mode: 'none' };
    if (first.executionMode === 'session_recovery') return { mode: 'session_recovery' };

    const firstTradeIdx = dispatched.steps.findIndex((s) => s.executionMode === 'fleet_trade');
    if (firstTradeIdx === 0) return { mode: 'fleet_trade' };

    const execSteps = firstTradeIdx > 0 ? dispatched.steps.slice(0, firstTradeIdx) : dispatched.steps;
    if (execSteps.length === 0) return { mode: 'none' };

    const isMultiStepChain = execSteps.length > 1;
    const chainRounds = isMultiStepChain ? chainRoundsForSteps(execSteps, accountSteps.slice(0, execSteps.length)) : 1;
    const step: Step = isMultiStepChain
        ? {
              script: 'scripts/chain.ts',
              args: execSteps.map((s) => s.chainStepText),
              env: { ROUNDS: String(chainRounds) },
          }
        : execSteps[0]!.step;

    const firstWork = accountSteps.find((s) => s.stepKind === 'work');
    const firstActivityStep = accountSteps.find((s) => 'activityId' in s && typeof s.activityId === 'string');
    const firstStepActivityId = accountSteps[0] && 'activityId' in accountSteps[0] && typeof accountSteps[0].activityId === 'string'
        ? accountSteps[0].activityId
        : undefined;
    const displayActivityId = firstWork?.stepKind === 'work'
        ? firstWork.activityId
        : (firstActivityStep && 'activityId' in firstActivityStep ? firstActivityStep.activityId : firstStepActivityId);
    const attributedActivityId = !isMultiStepChain ? firstStepActivityId : undefined;
    // dispatched.steps maps accountSteps one to one (resolveAccountWorkerPlan), and execSteps is their prefix.
    const chainActivityIds = isMultiStepChain
        ? execSteps.map((_, i) => { const s = accountSteps[i]; return s && 'activityId' in s && typeof s.activityId === 'string' ? s.activityId : ''; })
        : undefined;

    let marketItemId: number | undefined;
    let marketVenue: string | undefined;
    const marketIdx = execSteps.findIndex((s) => s.family === 'market');
    if (marketIdx >= 0) {
        const marketExec = execSteps[marketIdx]!;
        const marketRoute = dispatched.route?.steps?.[marketIdx];
        const rawItemId = marketRoute?.config?.itemId ?? Number(marketExec.step.env?.ITEM_ID);
        if (Number.isSafeInteger(rawItemId)) {
            const mode = marketRoute?.config?.mode ?? marketExec.step.args[0];
            const shopId = marketRoute?.config?.shopId ?? marketExec.step.args[1];
            if (mode === 'shop-buy' && typeof shopId === 'string' && shopId.length > 0) {
                marketItemId = Number(rawItemId);
                marketVenue = `shop:${shopId}`;
            } else if (mode === 'ge-buy') {
                marketItemId = Number(rawItemId);
                marketVenue = 'ge';
            }
        }
    }

    return {
        mode: 'worker',
        step,
        ...(displayActivityId ? { displayActivityId } : {}),
        ...(attributedActivityId ? { attributedActivityId } : {}),
        isMultiStepChain,
        ...(chainActivityIds ? { chainActivityIds } : {}),
        ...(marketItemId !== undefined ? { marketItemId } : {}),
        ...(marketVenue ? { marketVenue } : {}),
    };
}

// The swarm job of one brain plan: the dispatch mode, and for a worker step the job that the tick runs.
export function brainJobFor(
    account: string,
    dispatched: DispatchedAccountPlan,
    accountSteps: readonly PlannedStep[],
    role?: string,
): { selected: SelectedBrainDispatch; job?: Job } {
    const selected = selectBrainDispatchStep(dispatched, accountSteps);
    if (selected.mode !== 'worker') return { selected };
    if (dispatched.preflight && !dispatched.preflight.ok) {
        return { selected: { mode: 'none' } };
    }
    const isFiniteBrainJob = selected.isMultiStepChain
        || selected.step.script === 'scripts/aio-market.ts'
        || selected.step.script === 'scripts/aio-quester.ts'
        || (selected.step.script === 'scripts/aio-logistics.ts' && selected.step.args[0] === 'walk-to');
    const outcomeActivityId = selected.displayActivityId ?? selected.attributedActivityId;
    return {
        selected,
        job: {
            account,
            script: selected.step.script,
            args: [...selected.step.args],
            env: {
                ...selected.step.env,
                ...(selected.displayActivityId ? { BRAIN_ACTIVITY_ID: selected.displayActivityId } : {}),
                ...(dispatched.demandId ? { BRAIN_DEMAND_ID: dispatched.demandId } : {}),
            },
            enabled: true,
            repeat: true,
            ...(isFiniteBrainJob ? { maxRestarts: 2 } : {}),
            role,
            goal: dispatched.demandId ?? selected.displayActivityId,
            ...(selected.attributedActivityId ? { activityId: selected.attributedActivityId } : {}),
            ...(outcomeActivityId ? { outcomeActivityId } : {}),
            ...(selected.isMultiStepChain ? { isMultiStepChain: true } : {}),
            ...(selected.chainActivityIds ? { chainActivityIds: [...selected.chainActivityIds] } : {}),
            ...(selected.marketItemId !== undefined ? { marketItemId: selected.marketItemId } : {}),
            ...(selected.marketVenue ? { marketVenue: selected.marketVenue } : {}),
            ...(dispatched.demandId ? { demandId: dispatched.demandId } : {}),
            ...(isLocationRecoveryStep(accountSteps[0]) ? { locationRecovery: true } : {}),
        },
    };
}

const isLocationRecoveryStep = (s: PlannedStep | undefined): boolean => s?.stepKind === 'recover' && s.recoveryKind === 'location';

const isPlainTile = (v: unknown): v is { x: number; z: number; level: number } =>
    typeof v === 'object' && v !== null && [(v as any).x, (v as any).z, (v as any).level].every(Number.isFinite);

// The tile where a run ended: the "at=x,z,level" of its RESULT line (logistics walk-to and others).
export function resultEndTile(line: string | undefined): { x: number; z: number; level: number } | undefined {
    const m = line ? /\bat=(\d+),(\d+),(\d+)\b/.exec(line) : null;
    return m ? { x: Number(m[1]), z: Number(m[2]), level: Number(m[3]) } : undefined;
}

// True when a location recovery run ended ok at a tile where the account is not stranded.
export function locationRecoveryArrived(endReason: string, tile: { x: number; z: number; level: number } | undefined): boolean {
    return successfulEnd(endReason) && !!tile && !isStrandedPosition(tile) && !fencedInAt(tile);
}

export const BRAIN_RECOVERY_WAIT = 'waiting: standalone session recovery';

// The reason the swarm will not start the job of a brain plan, or undefined when it will. startable() rules on the
// job that the tick builds from the plan, against the account's end record: the same job as an ended run stays
// ended, and a changed job starts. The standalone recovery queue starts no swarm job. The planner gives such a plan
// no slot (FleetSchedulerInput.heldPlan). The planner recomputes a market order's quantity each pass, so a changed
// signature alone does not start a buy at the venue whose empty stock ended the last run: that plan waits until the
// venue's stock-out hold passes.
export function needsReleaseCheck(
    accounts: readonly string[],
    endedByLower: ReadonlyMap<string, [string, EndRecord]>,
    jobSig: string,
    brainManaged: (a: string) => boolean,
): boolean {
    for (const a of accounts) {
        const end = endedByLower.get(a.toLowerCase())?.[1];
        if (!end?.release || /^died\b/.test(end.reason) || successfulEnd(end.reason)) continue;
        if (brainManaged(a) && !!end.revision && end.revision !== jobSig) continue;
        return true;
    }
    return false;
}

export function brainPlanHold(
    built: { selected: SelectedBrainDispatch; job?: Job },
    ended: Map<string, EndRecord>,
    statusAge: (a: string) => number,
    statusStarted?: (a: string) => number | undefined,
    now = Date.now(),
    releaseOf?: (job: Job) => string | undefined,
    noOpHold?: (account: string, signature: string) => string | undefined,
    releasePauseWait?: (account: string) => number,
    endedLower: Map<string, [string, EndRecord]> = endedMapByLower(ended),
): string | undefined {
    if (built.selected.mode === 'session_recovery') return BRAIN_RECOVERY_WAIT;
    if (!built.job) return undefined;
    const p = parseJob(built.job);
    if ('error' in p || p.accounts.length !== 1) return undefined;
    const jobSig = missionSignature(p.job);
    const jobRelease = releaseOf && needsReleaseCheck(p.accounts, endedLower, jobSig, () => true) ? releaseOf(p.job) : undefined;
    const noOp = noOpHold?.(p.accounts[0]!, jobSig);
    const why = startable(
        p.accounts,
        p.job.repeat,
        ended,
        statusAge,
        statusStarted,
        jobSig,
        undefined,
        () => true,
        jobRelease,
        releasePauseWait,
        noOp !== undefined ? () => noOp : undefined,
    ).blocked[p.accounts[0]!];
    if (why && ((noOp !== undefined && why === noOp) || why.startsWith('ended: ') || why.startsWith('paused: worker release backoff'))) return why;
    const { selected } = built;
    if (selected.mode !== 'worker' || selected.marketItemId === undefined || !selected.marketVenue) return undefined;
    const end = endedLower.get(p.accounts[0]!.toLowerCase())?.[1];
    if (!end || end.marketItemId !== selected.marketItemId || end.marketVenue !== selected.marketVenue) return undefined;
    const until = end.at + stockOutHoldMs(selected.marketItemId, selected.marketVenue);
    const cause = end.marketRefusal ? `refused item ${selected.marketItemId} (${end.marketRefusal})` : `out of stock for item ${selected.marketItemId}`;
    return now < until ? `ended: ${selected.marketVenue} ${cause} until ${new Date(until).toISOString()}` : undefined;
}

// A campaign is ready only with a hiscore margin under 1 h old (brain/src/contracts.ts MAX_CAMPAIGN_HISCORE_AGE_MS).
// The swarm starts a board refresh at most each 10 min, and the refresh fetches only when the snapshot is 50 min old.
// It writes the live path, not the one that tools/specialist-launch.ts writes per account.
export const HISCORE_REFRESH_INTERVAL_MS = 10 * 60_000;
export const HISCORE_SNAPSHOT_MAX_AGE_MS = 50 * 60_000;

export function hiscoreRefreshDue(o: { now: number; lastAt: number; running: boolean }): boolean {
    return !o.running && o.now - o.lastAt >= HISCORE_REFRESH_INTERVAL_MS;
}

export function hiscoreRefreshCommand(root: string): { cmd: string[]; out: string; log: string } {
    const dir = join(liveRoot(root), 'specialist-launch');
    const out = join(dir, 'hiscores.json');
    return {
        // The Iron Man boards file name is IRONMAN_HISCORES_FILE (packages/planner/src/ironman-hiscores.ts); tools/now.ts reads it.
        cmd: [process.execPath, join(root, 'packages', 'planner', 'src', 'scout-cli.ts'), `--out=${out}`, `--max-age-ms=${HISCORE_SNAPSHOT_MAX_AGE_MS}`, `--ironman-out=${join(dir, 'ironman-hiscores.json')}`],
        out,
        log: join(dir, 'scout-refresh.log'),
    };
}

// Starts the refresh child and does not wait for it. onEnd runs once when the child exits or fails to start.
export function startHiscoreRefresh(root: string, onEnd: () => void, spawnFn: typeof spawnChild = spawnChild): void {
    const { cmd, log } = hiscoreRefreshCommand(root);
    mkdirSync(join(log, '..'), { recursive: true });
    rotateLog(log);
    const fd = openSync(log, 'a');
    let ended = false;
    const end = () => { if (!ended) { ended = true; onEnd(); } };
    try {
        const child = spawnFn(cmd[0]!, ['--smol', ...cmd.slice(1)], { cwd: root, env: leanBunEnv(process.env), windowsHide: true, stdio: ['ignore', fd, fd] });
        child.on('exit', end);
        child.on('error', end);
    } catch (error) {
        end();
        throw error;
    } finally { closeSync(fd); }
}

export { PID_START_SLACK_MS };

export function adoptedRunAlive(
    run: { pid: number; started: number },
    alive: (pid: number) => boolean,
    starts: ReadonlyMap<number, number> | null,
): boolean {
    return alive(run.pid) && !laterProcessHolds(run.pid, run.started, starts);
}

const ACCOUNT = /^[A-Za-z0-9_ -]{1,12}$/;
// Measured standalone/pool process base is ~116-130 MB private (~76 MB WS); 0.25 GiB (~256 MB) gives ~2x headroom.
export const START_BUDGET_MB = 250;
export const START_BUDGET_GB = START_BUDGET_MB / 1000;
// Measured marginal live session cost inside a shared host pool is ~1.4 MB private (~0.93 MB WS / ~0.53 MB heap);
// 0.025 GiB (~25.6 MB) leaves >18x headroom while keeping the 4 GiB FREE_FLOOR_GB inviolate.
export const POOL_ATTACH_BUDGET_MB = 25;
export const POOL_ATTACH_BUDGET_GB = POOL_ATTACH_BUDGET_MB / 1000;
export const POOL_MAX_BOTS = 4;
export const POOL_MAX_LAUNCHES = 128;
export const MAX_CONCURRENT_RECOVERIES = 3;
export const POOL_IDLE_EXIT_MS = 30_000;
// Stop attaching new bots halfway through the pool's idle exit window so a start command cannot race pool shutdown.
export const POOL_IDLE_DRAIN_MS = POOL_IDLE_EXIT_MS / 2;
// Bound new bot launches per 2 s swarm tick so cold-start and post-reload bursts ramp smoothly without stampeding pools or Git claims.
export const MAX_STARTS_PER_TICK = 3;
export const MAX_RECOVERY_DISPATCHES_PER_TICK = 1;
export const burstStartAllowed = (startedThisTick: number, cap = MAX_STARTS_PER_TICK): boolean => startedThisTick < cap;
const START_RESERVE_MS = 30_000;

// Shared host pools run multiple live bots in one Bun process; clear inherited controller LEAN_BUN_ENV overrides and
// delegate to hostPoolBunEnv(env, POOL_MAX_BOTS) so pools receive concurrent GC (2 markers), DFG JIT, MiniVM=0,
// 4 libuv threads, and a bounded RAM cap (768 MiB for 4 bots) instead of an unbounded or tight heap.
export function hostPoolEnv<T extends Record<string, string | undefined>>(env: T): Record<string, string | undefined> {
    return hostPoolBunEnv(stripHostPoolOverrides(env), POOL_MAX_BOTS);
}

export const FLEET_LEASE_RETRY_MAX_MS = 60_000;
// On a full CPU one lease push takes 31 s (gh.exe, which gives Git the credential, starts twice). With a budget of 20 s
// each renewal of eight minutes failed, the lease ended and all five live Ironman runs logged out. A renewal does not
// block the swarm loop, and the lease deadline still ends it, so the long budget costs nothing.
export const FLEET_LEASE_GIT_BUDGET_MS = 60_000;
export function leaseRetryDelayMs(consecutiveFailures: number, random: () => number = Math.random): number {
    const base = Math.min(FLEET_LEASE_RETRY_MAX_MS, FLEET_LEASE_RETRY_MS * 2 ** Math.min(Math.max(0, consecutiveFailures - 1), 2));
    const jitter = 0.8 + 0.4 * Math.min(1, Math.max(0, random()));
    return Math.min(FLEET_LEASE_RETRY_MAX_MS, Math.max(1_000, Math.round(base * jitter)));
}

// A pooled worker can be waiting logged out with no session monitor to read a stop file.
// Deliver the same per-account cancel as a plan stop before the lease-loss tick returns.
export function requestLeaseStops<T extends Pick<Run, 'accounts' | 'poolId'>>(
    runs: Iterable<T>, recovery: Iterable<string>, stop: (account: string) => void,
    cancel: (run: T, account: string) => void,
): number {
    const accounts = new Set<string>();
    for (const run of runs) {
        for (const account of run.accounts) {
            accounts.add(account);
            if (run.poolId) cancel(run, account);
        }
    }
    for (const account of recovery) accounts.add(account);
    for (const account of accounts) stop(account);
    return accounts.size;
}

export type TickSample = {
    totalMs: number;
    brainMs: number;
    scanMs: number;
    startMs: number;
    writeMs: number;
};

export type TickStatsSummary = {
    count: number;
    slowCount: number;
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
    last: TickSample | null;
};

export function createTickProfiler(windowSize = 60, slowThresholdMs = 2000) {
    const samples: TickSample[] = [];
    let totalCount = 0;
    let slowCount = 0;
    const pct = (sorted: number[], p: number): number => {
        if (!sorted.length) return 0;
        const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
        return Math.round(sorted[idx]!);
    };
    return {
        record(sample: TickSample): { slow: boolean; summaryLine: string | null } {
            totalCount++;
            if (sample.totalMs > slowThresholdMs) slowCount++;
            samples.push(sample);
            if (samples.length > windowSize) samples.shift();
            const slow = sample.totalMs > slowThresholdMs;
            let summaryLine: string | null = null;
            if (totalCount % windowSize === 0) {
                const st = this.summary();
                summaryLine = `SWARM tick stats n=${st.count} slow=${st.slowCount} p50=${st.p50Ms}ms p95=${st.p95Ms}ms max=${st.maxMs}ms`;
            }
            return { slow, summaryLine };
        },
        summary(): TickStatsSummary {
            const totals = samples.map(s => s.totalMs).sort((a, b) => a - b);
            return {
                count: samples.length,
                slowCount,
                p50Ms: pct(totals, 50),
                p95Ms: pct(totals, 95),
                maxMs: totals.length ? Math.round(totals[totals.length - 1]!) : 0,
                last: samples.length ? samples[samples.length - 1]! : null,
            };
        },
    };
}

export async function refreshProcessStartsAsync(pids: readonly number[]): Promise<Map<number, number> | null> {
    const ids = [...new Set(pids.filter(p => Number.isSafeInteger(p) && p > 0))];
    if (!ids.length) return new Map();
    if (process.platform !== 'win32') return processStartTimes(ids);
    return processStartTimesAsync(ids);
}

const LEASE_DRAIN_MS = 2 * 60_000;
const LEASE_REF_CHECK_MS = 15_000;
export type AsyncFleetLease = {
    readonly holder: string;
    allows(): boolean;
    renewAsync(): Promise<void>;
    readonly consecutiveFailures: number;
};

/**
 * The lease claim of a controller start. A network fault says nothing about the lease, so the claim is tried again for
 * two minutes: a controller that ends here stays down until the next five-minute turn of the watchdog task. Any other
 * failure (another holder, a rejected push) ends the start at once.
 */
export async function claimLeaseAtStart<T>(claim: () => Promise<T>, pause: (ms: number) => Promise<unknown> = (ms) => Bun.sleep(ms), budgetMs = 120_000): Promise<T> {
    for (let waited = 0; ; waited += START_CLAIM_PAUSE_MS) {
        try { return await claim(); }
        catch (error) {
            if (waited >= budgetMs || !fleetGitRetryable(error)) throw error;
            console.log(`SWARM start claim again in ${START_CLAIM_PAUSE_MS / 1000} s: ${String(error)}`);
            await pause(START_CLAIM_PAUSE_MS);
        }
    }
}
const START_CLAIM_PAUSE_MS = 10_000;

// Async lease wrapper using fleet-lease.ts's non-blocking Git primitives so 3-minute renewals never block swarm.ts's
// 2 s heartbeat loop and transient git/network timeouts retry with bounded jitter instead of losing the lease early.
export async function acquireAsyncFleetLease(
    root: string,
    side: string,
    opts: {
        now?: () => number;
        perfNow?: () => number;
        window?: typeof fleetGitWindowAsync;
        acquireInitial?: typeof acquireFleetLease;
    } = {},
): Promise<AsyncFleetLease> {
    const now = opts.now ?? Date.now;
    const perfNow = opts.perfNow ?? (() => performance.now());
    const windowFn = opts.window ?? fleetGitWindowAsync;
    // The default budget of a sync window is 11 s: on a full CPU the first push failed and the controller stayed down.
    const startWindow: typeof fleetGitWindow = (dir, authority, budgetMs = FLEET_LEASE_GIT_BUDGET_MS, run) => fleetGitWindow(dir, authority, budgetMs, run);
    const initial = (opts.acquireInitial ?? acquireFleetLease)(root, side, now, startWindow);
    const workerHolder = initial.holder;
    const epoch = workerHolder.slice(workerHolder.indexOf(':') + 1);
    const holder = fleetCheckoutId(root);
    const host = hostname();
    const pid = process.pid;
    const ref = 'refs/heads/fleet-lease/' + side;

    const initGit = windowFn(root, 'fleet controller lease authority', FLEET_LEASE_GIT_BUDGET_MS);
    let head = (await readFleetGitRefsAsync(initGit, [ref])).get(ref);
    const tree = await initGit(['hash-object', '-w', '-t', 'tree', '--stdin'], '');
    let at = now();
    let deadline = perfNow() + FLEET_LEASE_TTL_MS - LEASE_DRAIN_MS;
    let lost = false;
    let failures = 0;

    type Proposal = { at: number; deadline: number; commit: string };
    const unseen = new Map<string, Proposal>();

    const allows = () =>
        !lost
        && perfNow() < deadline
        && now() < at + FLEET_LEASE_TTL_MS - LEASE_DRAIN_MS
        && fleetLeaseAllowsWorker(root, workerHolder, now());

    const confirm = (p: Proposal) => {
        writeFence(root, workerHolder, p.at + FLEET_LEASE_TTL_MS - LEASE_DRAIN_MS);
        head = p.commit;
        at = p.at;
        deadline = p.deadline;
        failures = 0;
    };

    const lose = () => {
        lost = true;
        try { writeFence(root, workerHolder, 0); } catch { /* expiry remains the fence */ }
    };

    return {
        holder: workerHolder,
        allows,
        get consecutiveFailures() { return failures; },
        async renewAsync(): Promise<void> {
            if (!allows()) { lose(); throw Error('fleet controller lease expired'); }
            let sent: Proposal | undefined;
            try {
                const runGit = windowFn(root, 'fleet controller lease authority', FLEET_LEASE_GIT_BUDGET_MS);
                const proposed = now();
                const proposedDeadline = perfNow() + FLEET_LEASE_TTL_MS - LEASE_DRAIN_MS;
                const record = { side, host, holder, epoch, pid, at: proposed };
                const commit = await commitFleetGitRecordAsync(runGit, head, tree, JSON.stringify(record));
                sent = { at: proposed, deadline: proposedDeadline, commit };
                await pushFleetGitRecordAsync(runGit, ref, sent.commit);
                confirm(sent);
                unseen.clear();
            } catch (error) {
                let remote: string | undefined | null;
                try { remote = (await readFleetGitRefsAsync(windowFn(root, undefined, LEASE_REF_CHECK_MS), [ref])).get(ref); } catch { remote = null; }
                const pending = Error('fleet controller lease renewal did not land; the lease stands until its deadline: ' + String((error as Error)?.message ?? error));
                if (sent && remote === sent.commit) {
                    try { confirm(sent); unseen.clear(); return; } catch { /* fence write failed */ }
                } else if (typeof remote === 'string' && unseen.has(remote)) {
                    try {
                        confirm(unseen.get(remote)!);
                        unseen.clear();
                        if (allows()) { failures++; throw pending; }
                    } catch (e) { if (e === pending) throw e; }
                } else if (allows() && (remote === null || remote === head || fleetPushRetryable(error))) {
                    if (sent) unseen.set(sent.commit, sent);
                    failures++;
                    throw pending;
                }
                lose();
                throw error;
            }
        },
    };
}

export function activeExternalLive(statuses: readonly any[], managed: readonly string[], now: number): string[] {
    const ours = new Set(managed.map(a => a.toLowerCase()));
    const active = new Map<string, string>();
    for (const s of statuses) {
        if (
            !s || typeof s.name !== 'string' || !ACCOUNT.test(s.name) || s.server !== LIVE_SERVER
            || !Number.isFinite(s.at) || now - s.at < 0 || now - s.at >= 30_000 || s.result
        ) continue;
        const key = s.name.toLowerCase();
        if (!ours.has(key) && !active.has(key)) active.set(key, s.name);
    }
    return [...active.values()];
}

export function ownedPayoutWaiting(
    statuses: readonly any[],
    near?: DemandNear,
    owned: ReadonlySet<string> = ownedAccounts(LIVE_SERVER),
    check: typeof payoutWaiting = payoutWaiting,
    now = Date.now(),
): boolean {
    const names = activeExternalLive(statuses, [], now).filter(name => owned.has(name.toLowerCase()));
    return names.length > 0 && check(names, near);
}

function foodCourierRoute(step: { script: string; args?: readonly string[] }, depth = 0): boolean {
    if (depth > 8) return false;
    const script = step.script.replace(/\\/g, '/').replace(/^\.\//, ''), args = step.args ?? [];
    if (script === 'scripts/chain.ts') return args.map(parseStep).some(s => foodCourierRoute(s, depth + 1));
    if (script === 'scripts/aio-logistics.ts') return args[0]?.toLowerCase().replace(/^--role=/, '') === 'food-courier';
    if (script !== 'scripts/aio.ts') return false;
    const category = args[0]?.toLowerCase().replace(/^--category=/, '');
    if (category === 'logistics') return foodCourierRoute({ script: 'scripts/aio-logistics.ts', args: args.slice(1) }, depth + 1);
    if (category !== 'pipeline') return false;
    const steps = args.slice(1).map(text => {
        const [head, ...rest] = tokenizeStep(text);
        return { script: 'scripts/aio.ts', args: [...(head?.split(':') ?? []), ...rest] };
    });
    return steps.some(s => foodCourierRoute(s, depth + 1));
}

export function foodSupplyServer(job: Job, serverFor: (account: string) => string = cargoAccountServer): string | null {
    const parsed = parseJob(job);
    if ('error' in parsed || job.orchestrate) return null;
    try {
        const servers = parsed.accounts.map(serverFor);
        return servers.length && servers.every(s => typeof s === 'string' && s.length > 0 && s === servers[0]) ? servers[0]! : null;
    } catch {
        return null;
    }
}

export function foodSupplyDemand(
    job: Job,
    statuses: readonly any[],
    owned?: ReadonlySet<string>,
    now = Date.now(),
    endpoint?: string | null,
): boolean {
    try { if (!foodCourierRoute(job)) return false; } catch { return false; }
    if (!Array.isArray(job.whenFoodLowFrom) || job.whenFoodLowFrom.length === 0 || job.orchestrate) return false;
    const parsed = parseJob(job);
    if ('error' in parsed) return false;
    const server = endpoint === undefined ? (owned ? LIVE_SERVER : foodSupplyServer(job)) : endpoint;
    if (!server) return false;
    const ownership = owned ?? ownedAccounts(server);
    const below = job.foodLowBelow ?? 80, minimum = job.sourceFoodMinimum ?? 100;
    const sources = job.foodSourceAccounts ?? (job.foodSourceAccount ? [job.foodSourceAccount] : []);
    if (
        !Number.isSafeInteger(below) || below < 1 || !Number.isSafeInteger(minimum) || minimum < 1 || !Array.isArray(sources) || !sources.length
        || sources.some(n => typeof n !== 'string' || !ACCOUNT.test(n) || !ownership.has(n.toLowerCase()))
    ) return false;
    const validRows = (rows: any) => Array.isArray(rows) && rows.every(i => Number.isSafeInteger(i?.id) && i.id >= 0 && Number.isSafeInteger(i.count) && i.count > 0);
    const source = selectFoodSource(sources, statuses, ownership, now, minimum, server);
    const allReady = parsed.accounts.every(account => {
        const courier = ownership.has(account.toLowerCase())
            ? statuses.find(s => typeof s?.name === 'string' && s.name.toLowerCase() === account.toLowerCase() && s.server === server)
            : undefined;
        const held = courier && Number.isFinite(courier.at) && courier.at > 0 && courier.at <= now && validRows(courier.inventory)
            ? courier.inventory.reduce((n: number, i: any) => n + (COOKED_FOOD_IDS.has(i.id) && !COOKED_FOOD_BASE_IDS.has(i.id) ? i.count : 0), 0)
            : 0;
        return !!source || !!deliveryResume(courier?.pos ? { worldX: courier.pos.x, worldZ: courier.pos.z, level: courier.pos.level } : undefined, held, job.whenFoodLowFrom!.length);
    });
    if (!allReady) return false;
    return job.whenFoodLowFrom.some(name => {
        if (typeof name !== 'string' || !ACCOUNT.test(name) || !ownership.has(name.toLowerCase())) return false;
        const farm = statuses.find(s => typeof s?.name === 'string' && s.name.toLowerCase() === name.toLowerCase() && s.server === server);
        const deficit = foodDeficit(name, farm, now, below, server);
        return deficit !== undefined && deficit > 0;
    });
}

export function pendingStartupStats(
    runs: readonly { started: number; accounts: readonly string[]; host?: boolean; poolAttached?: boolean }[],
    now: number,
    extraStandalone = 0,
): { pendingStarts: number; pendingReserveMB: number; pendingReserveGB: number; pendingStartupUnits: number } {
    let pendingStarts = Math.max(0, Math.trunc(extraStandalone));
    let pendingReserveMB = pendingStarts * START_BUDGET_MB;
    const seen = new Set<string>();
    for (const r of runs) {
        if (now - r.started >= 0 && now - r.started < START_RESERVE_MS) {
            if (r.poolAttached) {
                pendingStarts += 1;
                pendingReserveMB += POOL_ATTACH_BUDGET_MB;
            } else if (r.host) {
                pendingStarts += 1;
                pendingReserveMB += START_BUDGET_MB;
            } else {
                for (const a of r.accounts) {
                    if (!seen.has(a.toLowerCase())) {
                        seen.add(a.toLowerCase());
                        pendingStarts += 1;
                        pendingReserveMB += START_BUDGET_MB;
                    }
                }
            }
        }
    }
    const roundedMB = Math.round(pendingReserveMB);
    return {
        pendingStarts,
        pendingReserveMB: roundedMB,
        pendingReserveGB: roundedMB / 1000,
        pendingStartupUnits: Math.round((roundedMB / START_BUDGET_MB) * 1000) / 1000,
    };
}

export function pendingStartupCount(runs: readonly { started: number; accounts: readonly string[]; host?: boolean; poolAttached?: boolean }[], now: number): number {
    return pendingStartupStats(runs, now).pendingStartupUnits;
}

export function startReserve(p: { host: boolean; job: Job }, accounts: number, attachingToPool = false): number {
    if (attachingToPool) return POOL_ATTACH_BUDGET_MB / START_BUDGET_MB;
    return p.host || p.job.orchestrate ? 1 : accounts;
}

export function admissionDecision(v: {
    running: number;
    external: number;
    starting: number;
    startingReserve?: number;
    pending: number;
    pendingReserveMB?: number;
    freeGB: number;
    minFreeGB: number;
    maxBots: number;
}) {
    const floorGB = Math.max(FREE_FLOOR_GB, v.minFreeGB);
    const pendingMB = v.pendingReserveMB ?? Math.round(v.pending * START_BUDGET_MB);
    const startingMB = Math.round((v.startingReserve ?? v.starting) * START_BUDGET_MB);
    const reserveGB = Math.round(pendingMB + startingMB) / 1000;
    const projectedFreeGB = v.freeGB - reserveGB;
    const reason = Object.values(v).some(n => n !== undefined && (!Number.isFinite(n) || n < 0)) ? 'invalid'
        : v.running + v.external + v.starting > v.maxBots ? 'maxBots'
        : projectedFreeGB < floorGB ? 'memory' : null;
    return { allowed: reason === null, reason, floorGB, reserveGB, projectedFreeGB };
}

export function admitRecovery(
    v: { account: string; active: readonly string[]; running: number; external: number; pending: number; freeGB: number; minFreeGB: number; maxBots: number },
    release: () => void = () => { assertWorkerRelease(); },
) {
    if (v.active.some(a => a.toLowerCase() === v.account.toLowerCase())) throw Error('recovery account still active');
    const decision = admissionDecision({ running: v.running, external: v.external, pending: v.pending, starting: 1, startingReserve: 1, freeGB: v.freeGB, minFreeGB: v.minFreeGB, maxBots: v.maxBots });
    if (!decision.allowed) throw Error('recovery admission waiting: ' + decision.reason);
    release();
}

// The controller's own release pin, which admitRecovery and the inherited recoveries read (assertWorkerRelease): the
// launch source it starts on. A restart from the launch record carries none (LAUNCH_ENV keeps no pin: a saved one goes
// stale), and a live-reload respawn carries the old one, so the controller always pins the source it loaded. A later
// source change still pauses its recovery admissions ('release source changed').
export function pinControllerRelease(env: Record<string, string | undefined>, source: string): void {
    env.WORKER_RELEASE = source;
    delete env.WORKER_ENTRY;
}

export const RECOVERY_SLOT_HOLD_MS = 30_000;
export const RECOVERY_SLOT_WAIT_MS = 600_000;
export const RECOVERY_LEASE_MAX_MS = RECOVERY_SLOT_WAIT_MS + 300_000;
export type RecoverySlot = { until: number; account?: string };

export function recoveryLeaseHeld(
    file: string,
    now: number,
    alive: (pid: number) => boolean = pid => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; } },
    starts: ProcessStarts = processStartTimes,
): boolean {
    let mtimeMs: number;
    try { mtimeMs = statSync(file).mtimeMs; } catch { return false; }
    if (now - mtimeMs >= RECOVERY_LEASE_MAX_MS) return false;
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (Number.isSafeInteger(parsed?.pid) && parsed.pid > 0) {
            const at = Number.isFinite(parsed.at) ? parsed.at : mtimeMs;
            return savedProcessAlive(parsed.pid, at, starts, alive);
        }
    } catch {
        // Non-JSON lease content falls back to mtime window.
    }
    return true;
}

export function recoverySlot(slot: RecoverySlot, v: { leaseHeld: boolean; recovering?: string; started: readonly string[]; now: number }): RecoverySlot {
    const prior = v.recovering ?? slot.account;
    const jobStarted = prior !== undefined && !v.recovering && v.started.some(a => a.toLowerCase() === prior.toLowerCase());
    if (v.leaseHeld || v.recovering) return { until: v.now + RECOVERY_SLOT_HOLD_MS, ...(prior !== undefined && !jobStarted ? { account: prior } : {}) };
    return slot.until > v.now && !jobStarted ? slot : { until: 0 };
}

export function recoverySlotReserve(slot: RecoverySlot, v: { recovering: boolean; accounts: readonly string[]; now: number }): number {
    if (v.recovering || slot.until <= v.now) return 0;
    return slot.account !== undefined && v.accounts.some(a => a.toLowerCase() === slot.account!.toLowerCase()) ? 0 : 1;
}

export function isReservation(job: Job): boolean {
    return !!job && typeof job.account === 'string' && !job.accounts && !job.script;
}

export function otherSideAccount(
    accounts: readonly string[],
    side: string,
    owners: ReadonlyMap<string, Owner>,
): { account: string; side: string } | undefined {
    for (const a of accounts) {
        const s = sideOf(a, owners as Map<string, Owner>);
        if (s !== side) return { account: a, side: s };
    }
    return undefined;
}

export function parseJob(job: Job): ParsedJob | { error: string } {
    if (!job || typeof job.script !== 'string' || !job.script) return { error: 'no script' };
    if (job.orchestrate !== undefined && typeof job.orchestrate !== 'boolean') return { error: 'bad orchestrate mode' };
    if (job.args !== undefined && (!Array.isArray(job.args) || job.args.some(a => typeof a !== 'string'))) return { error: 'args must be strings' };
    if (job.maxRestarts !== undefined && (!Number.isSafeInteger(job.maxRestarts) || job.maxRestarts < 0)) return { error: 'bad maxRestarts' };
    if (job.standingRetry !== undefined && typeof job.standingRetry !== 'boolean') return { error: 'bad standingRetry' };
    if (job.orchestrate) {
        if (job.host) return { error: 'orchestrate cannot use host mode' };
        if (job.account !== undefined) return { error: 'orchestrator has both account and accounts' };
        const list = job.accounts;
        if (!Array.isArray(list) || list.length < 2) return { error: 'orchestrator needs at least two accounts' };
        if (list.some(a => typeof a !== 'string' || !ACCOUNT.test(a))) return { error: 'bad account name in accounts' };
        if (new Set(list.map(a => a.toLowerCase())).size !== list.length) return { error: 'account listed twice' };
        return { key: `order:${list.join('+')}`, accounts: [...list], host: false, job };
    }
    if (job.host) {
        const list = job.accounts;
        if (!Array.isArray(list) || list.length === 0) return { error: 'host job needs a non-empty "accounts" list' };
        if (job.account) return { error: 'host job has both "account" and "accounts"' };
        if (list.some(a => typeof a !== 'string' || !ACCOUNT.test(a))) return { error: 'bad account name in "accounts"' };
        if (new Set(list.map(a => a.toLowerCase())).size !== list.length) return { error: 'account listed twice' };
        const per = job.envByAccount;
        if (per !== undefined) {
            if (typeof per !== 'object' || per === null || Array.isArray(per)) return { error: '"envByAccount" must map an account to its env' };
            for (const [a, e] of Object.entries(per)) {
                if (!list.includes(a)) return { error: `envByAccount names ${a}, which is not in "accounts"` };
                if (typeof e !== 'object' || e === null || Array.isArray(e) || Object.values(e).some(v => typeof v !== 'string')) return { error: `envByAccount for ${a} must map KEY to a string` };
            }
        }
        return { key: `host:${list.join('+')}`, accounts: [...list], host: true, job };
    }
    if (job.accounts) return { error: '"accounts" needs "host": true' };
    if (job.envByAccount) return { error: '"envByAccount" needs "host": true' };
    if (typeof job.account !== 'string' || !ACCOUNT.test(job.account)) return { error: 'no account' };
    return { key: job.account, accounts: [job.account], host: false, job };
}

export const botCountEnv = (accounts: readonly string[]) => ({ SWARM_BOTS: String(accounts.length) });

// Delegate pathfinding to the shared route-service for swarm workers unless ROUTE_SERVICE=0 is set explicitly.
export function workerRouteServiceEnv(
    baseEnv: Record<string, string | undefined> = process.env,
    overrideEnv?: Record<string, string | undefined>,
): { ROUTE_SERVICE: '0' | '1' } {
    const raw = overrideEnv?.ROUTE_SERVICE !== undefined ? overrideEnv.ROUTE_SERVICE : baseEnv.ROUTE_SERVICE;
    return { ROUTE_SERVICE: raw === '0' ? '0' : '1' };
}

export function writeStateFile(
    file: string,
    text: string,
    write: (path: string, data: string) => void = writeFileSync,
    rename: (from: string, to: string) => void = renameRetry,
): void {
    const temporary = `${file}.tmp-${process.pid}`;
    try { write(temporary, text); rename(temporary, file); } catch (error) { rmSync(temporary, { force: true }); throw error; }
}

export function supervisorCommand(parsed: ParsedJob, accounts: string[]): string[] {
    const job = parsed.job, maxRestarts = String(job.maxRestarts ?? (job.orchestrate ? 0 : 20));
    return parsed.host
        ? [
            'bun', 'packages/practice/src/supervise-host.ts', job.script, maxRestarts, ...accounts,
            ...(job.args ?? []).flatMap(a => ['--arg', a]),
            ...accounts.flatMap(a => Object.entries(job.envByAccount?.[a] ?? {}).flatMap(([k, v]) => ['--env', a, `${k}=${v}`])),
        ]
        : ['bun', '--smol', 'packages/practice/src/supervise.ts', accounts[0]!, job.script, maxRestarts, ...(job.orchestrate ? accounts.slice(1) : []), ...(job.args ?? [])];
}

// Scripts that run other workers in-process and give each its own process.argv (live-runner.ts installs a getter that
// a pool host's context shadows, so a quest step read '--pool' as its account). They run in their own supervise.ts.
export const OWN_PROCESS_SCRIPTS: ReadonlySet<string> = new Set(['scripts/ironman-live-run/live-runner.ts']);

export function hostPoolEnabled(env: Record<string, string | undefined> = process.env): boolean {
    return env.SWARM_HOST_POOL !== '0';
}

// Single-account non-standing, non-orchestrate, non-PvP, non-reserved jobs share dynamic host pools so the fleet avoids
// per-bot supervise.ts processes and duplicate Bun/WebClient/LocIndex/SDK runtimes.
export function canUseHostPool(parsed: ParsedJob, env: Record<string, string | undefined> = process.env): boolean {
    if (!hostPoolEnabled(env)) return false;
    if (parsed.host || parsed.job.orchestrate || parsed.job.standing || parsed.accounts.length !== 1) return false;
    const account = parsed.accounts[0]!.toLowerCase();
    if (PROTECTED_ACCOUNTS.includes(account) || isActiveSpecialist(account)) return false;
    if (PVP_DEATH_SCRIPTS.has(scriptKey(parsed.job.script)) || OWN_PROCESS_SCRIPTS.has(scriptKey(parsed.job.script))) return false;
    return true;
}

export function poolCommand(poolId: string, source: string, opts: { maxBots?: number; maxLaunches?: number; idleExitMs?: number } = {}): string[] {
    return [
        'bun', 'packages/practice/src/supervise-host.ts',
        '--pool', poolId,
        '--max-bots', String(opts.maxBots ?? POOL_MAX_BOTS),
        '--max-launches', String(opts.maxLaunches ?? POOL_MAX_LAUNCHES),
        '--idle-exit-ms', String(opts.idleExitMs ?? POOL_IDLE_EXIT_MS),
        ...(source ? ['--source', source] : []),
    ];
}

export type HostPoolSlot = {
    id: string;
    pid: number;
    started: number;
    source: string;
    launches: number;
    draining: boolean;
    idleSince?: number;
};

// Tracks how long a pool has held zero active bots and returns true once it enters the pre-exit drain margin.
export function poolIdleExpired(pool: HostPoolSlot, active: number, now: number, drainMs = POOL_IDLE_DRAIN_MS): boolean {
    if (active > 0) {
        pool.idleSince = undefined;
        return false;
    }
    if (pool.idleSince === undefined) {
        pool.idleSince = now;
        return false;
    }
    return now - pool.idleSince >= drainMs;
}

// Picks the fullest eligible live pool matching `source` so active bots pack into fewer processes and idle pools drain out.
export function selectHostPool(
    pools: Iterable<HostPoolSlot>,
    activeCount: (poolId: string) => number,
    alive: (pool: HostPoolSlot) => boolean,
    source: string,
    maxBots = POOL_MAX_BOTS,
    maxLaunches = POOL_MAX_LAUNCHES,
    now = Date.now(),
    idleDrainMs = POOL_IDLE_DRAIN_MS,
): HostPoolSlot | null {
    let best: HostPoolSlot | null = null;
    let bestActive = -1;
    for (const pool of pools) {
        if (pool.draining || pool.source !== source || pool.launches >= maxLaunches || !alive(pool)) continue;
        const n = activeCount(pool.id);
        if (n >= maxBots) continue;
        if (n === 0 && pool.idleSince !== undefined && now - pool.idleSince >= idleDrainMs) continue;
        if (n > bestActive) {
            best = pool;
            bestActive = n;
        }
    }
    return best;
}

function swarmPoolDir(root: string, poolId: string): string {
    return join(root, '.practice', 'host-pools', poolId);
}

function sendPoolCommand(root: string, poolId: string, cmd: Record<string, unknown>): void {
    const inbox = join(swarmPoolDir(root, poolId), 'inbox');
    mkdirSync(inbox, { recursive: true });
    const id = String(cmd.id ?? randomUUID()).replace(/[^A-Za-z0-9_.-]/g, '_');
    const file = join(inbox, `${String(Date.now()).padStart(13, '0')}-${id}.json`);
    writeStateFile(file, JSON.stringify(cmd));
}

export function completeJobCandidates(
    parsed: ParsedJob,
    selection: { start: string[]; blocked: Record<string, string> },
): { start: string[]; blocked: Record<string, string> } {
    if (!parsed.job.orchestrate || selection.start.length === parsed.accounts.length) return selection;
    const blocked = { ...selection.blocked };
    for (const name of selection.start) blocked[name] = 'waiting: all orchestrator participants required';
    return { start: [], blocked };
}

const VOLATILE_BRAIN_ENV_KEYS = new Set(['BATCH_UNITS', 'DEMAND_ID', 'BRAIN_DEMAND_ID']);

function stripVolatileEnv(env: Record<string, string> | undefined): Record<string, string> | undefined {
    if (!env) return undefined;
    let changed = false;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
        if (VOLATILE_BRAIN_ENV_KEYS.has(k)) {
            changed = true;
            continue;
        }
        out[k] = v;
    }
    return changed ? out : env;
}

export function missionSignature(job: Job): string {
    const env = stripVolatileEnv(job.env);
    let envByAccountChanged = false;
    let strippedByAccount: Record<string, Record<string, string>> | undefined;
    if (job.envByAccount) {
        strippedByAccount = {};
        for (const [acct, acctEnv] of Object.entries(job.envByAccount)) {
            const clean = stripVolatileEnv(acctEnv);
            if (clean !== acctEnv) envByAccountChanged = true;
            strippedByAccount[acct] = clean ?? {};
        }
    }
    if (env === job.env && !envByAccountChanged) return sharedMissionSignature(job);
    return sharedMissionSignature({
        ...job,
        ...(env !== undefined ? { env } : {}),
        ...(envByAccountChanged && strippedByAccount ? { envByAccount: strippedByAccount } : {}),
    });
}

export function endedMapByLower(ended: ReadonlyMap<string, EndRecord>): Map<string, [string, EndRecord]> {
    const byLower = new Map<string, [string, EndRecord]>();
    for (const [name, end] of ended) byLower.set(name.toLowerCase(), [name, end]);
    return byLower;
}

export function foreignRun(
    planned: readonly ParsedJob[],
    p: ParsedJob,
    run: { revision: string },
    signatures?: ReadonlyMap<ParsedJob, string>,
): boolean {
    const sigOf = (item: ParsedJob) => signatures?.get(item) ?? missionSignature(item.job);
    if (run.revision === sigOf(p)) return false;
    return planned.some(q => q !== p && sigOf(q) === run.revision);
}

export function overlappingRun<T extends { accounts: readonly string[] }>(runs: Iterable<T>, accounts: readonly string[]): T | undefined {
    const names = new Set<string>();
    for (let i = 0; i < accounts.length; i++) names.add(accounts[i]!.toLowerCase());
    for (const r of runs) {
        for (let i = 0; i < r.accounts.length; i++) {
            if (names.has(r.accounts[i]!.toLowerCase())) return r;
        }
    }
    return undefined;
}

// The same out-of-stock text that sets a venue cooldown (brain/src/outcome-classifier.ts MARKET_UNAVAILABLE_RE and
// SHOP_STOCK_WAIT_RE, brain-runtime.ts extractWorkerOutcomeInput).
const STOCK_OUT_RE = /market.?unavailable|out of stock|no ge offers|ge.*unavailable|shop.*empty|buy limit|no sellers|not sold here|\bboughtTotal=0\b[\s\S]*\bstop=stock-wait\b|\bstop=stock-wait\b[\s\S]*\bboughtTotal=0\b/i;

// The market venue of a failed run that the venue's empty stock ended, or that a stable buy refusal ended, or of a
// shop run that ended "done" with nothing bought, for its end record.
export function stockOutEnd(
    run: { marketItemId?: number; marketVenue?: string },
    reason: string,
    lastResultLine: string | undefined,
): { marketItemId: number; marketVenue: string; marketRefusal?: RefusalCause } | undefined {
    if (run.marketItemId === undefined || !run.marketVenue || /^died\b/.test(reason)) return undefined;
    // A shop run that bought nothing ends "done": its venue still failed.
    if (successfulEnd(reason)) {
        return lastResultLine !== undefined && shopStockWaitText(lastResultLine) ? { marketItemId: run.marketItemId, marketVenue: run.marketVenue } : undefined;
    }
    const refusal = lastResultLine !== undefined ? unplacedCause(lastResultLine) : undefined;
    if (refusal !== undefined && STABLE_CAUSES.includes(refusal)) return { marketItemId: run.marketItemId, marketVenue: run.marketVenue, marketRefusal: refusal };
    return STOCK_OUT_RE.test(`${reason}\n${lastResultLine ?? ''}`) ? { marketItemId: run.marketItemId, marketVenue: run.marketVenue } : undefined;
}

// How long a venue stays empty after a stock-out end: the venue cooldown, or the shop's restock time when longer.
export function stockOutHoldMs(itemId: number, venue: string): number {
    return Math.max(DEFAULT_MARKET_COOLDOWN_MS, shopRestockCooldownMs(itemId, venue));
}

export const BRAIN_RUN_MIN_MS = 10 * 60_000;
export const BRAIN_DROP_CYCLES = 2;

// The reason the swarm keeps a brain-started run that the current brain plan gives no worker job, or undefined when
// the swarm stops it. A brain cycle can empty a running account's plan for one cycle (slot pressure, saturated demand,
// a spot cap, a re-plan with other acquire sources); a stop then throws away the work done. A finite job runs to its
// end. A repeating job is stopped only after it ran BRAIN_RUN_MIN_MS and BRAIN_DROP_CYCLES brain cycles in a row
// dropped it. A stop of all runs, a disabled brain, a hand job, an open hold, an end record, a session recovery or a
// fleet trade for the account, or an idle reason that brainSoftIdle refuses (death, owner pause, trade, protection, a
// system hold) stops the run as before.
export const BRAIN_SOFT_IDLE: ReadonlySet<string> = new Set([
    'max_bots_limit', 'spot_capacity_full', 'demand_saturated', 'idle', 'no_matching_demand_or_activity', 'missing_food_supply',
]);
// Planner blocker reasons: the re-plan of a running account excludes hub_banker supply, so it can fail to rebuild the
// plan that started the run. These reasons say nothing about the safety of the running worker. A combat floor
// (combat_survivability:*) is the blocker of the last candidate the re-plan tried, often a fight the account does not
// run; the running worker keeps its own eat and flee guards. A location recovery run is never rebuilt (a running
// account is no longer in needs_location_recovery), so its re-plan always ends at such a blocker.
const BRAIN_BLOCKER_PREFIXES = [
    'unresolvable_supply:', 'missing_coins:', 'missing_quest_unlock:', 'quest_unlock_blocked:', 'combat_survivability:',
    'missing_skill_unlock:', 'unlock_inputs_unavailable:', 'unreachable_tile:', 'worker preflight blocked:',
] as const;
// A planner blocker: the re-plan found no candidate for the account. The planner names the blocker that stopped the
// most candidates (planner.ts dominantBlocker), often a goal that the running job does not serve.
export function brainPlannerBlocker(reason: string | undefined): boolean {
    return reason === 'no_matching_demand_or_activity' || reason === 'missing_food_supply'
        || (reason !== undefined && (BRAIN_BLOCKER_PREFIXES.some(p => reason.startsWith(p)) || /:exceeds_(?:\d+_|max_)steps$/.test(reason)));
}
export function brainSoftIdle(reason: string | undefined): boolean {
    return reason === undefined || BRAIN_SOFT_IDLE.has(reason) || brainPlannerBlocker(reason);
}
// A repeating run whose re-plan ends at a planner blocker keeps running while its own demand is open and its activity
// holds no defect for the account (ownJobOpen): a stop gives the slot to no work. The blocker is often a supply of
// another goal.
export function brainDropKeep(o: {
    run: Pick<Run, 'accounts' | 'started' | 'brain' | 'finite'>;
    ownJobOpen?: (account: string) => boolean;
    now: number;
    dropCycles: number;
    stopAll: boolean;
    brainActive: boolean;
    handAccount: (account: string) => boolean;
    held: (account: string) => boolean;
    ended: (account: string) => boolean;
    replacement: (account: string) => SelectedBrainDispatch['mode'] | undefined;
    idleReason: (account: string) => string | undefined;
}): string | undefined {
    if (!o.run.brain || o.stopAll || !o.brainActive) return undefined;
    for (const a of o.run.accounts) {
        if (o.handAccount(a) || o.held(a) || o.ended(a)) return undefined;
        const mode = o.replacement(a);
        if (mode === 'session_recovery' || mode === 'fleet_trade') return undefined;
        if (!brainSoftIdle(o.idleReason(a))) return undefined;
    }
    if (o.run.finite) return 'finite job runs to its end';
    if (o.ownJobOpen && o.run.accounts.every(a => brainPlannerBlocker(o.idleReason(a)) && o.ownJobOpen!(a))) {
        return 'its demand is open and the plan has no other work';
    }
    if (o.now - o.run.started < BRAIN_RUN_MIN_MS) return `run younger than ${BRAIN_RUN_MIN_MS / 60_000} min`;
    if (o.dropCycles < BRAIN_DROP_CYCLES) return `dropped for ${o.dropCycles} of ${BRAIN_DROP_CYCLES} brain cycles`;
    return undefined;
}

// The demand of a brain run is active with work left in the brain goals, and no defect holds its activity for the account.
export function brainJobOpen(
    brain: {
        readonly fleetState: {
            readonly goals: readonly { readonly id: string; readonly active: boolean; readonly remaining: number }[];
            readonly quarantinedDefects: BrainCycleResult['fleetState']['quarantinedDefects'];
        };
        readonly world: { readonly accounts: Readonly<Record<string, Pick<BrainCycleResult['world']['accounts'][string], 'skills'>>> };
    },
    run: Pick<Run, 'activityId' | 'demandId'>,
    account: string,
    now: number,
): boolean {
    if (!run.activityId || !run.demandId) return false;
    const goal = brain.fleetState.goals.find(g => g.id === run.demandId);
    if (!goal || !goal.active || goal.remaining <= 0) return false;
    const acct = brain.world.accounts[account.toLowerCase()];
    const levels = acct ? accountClassLevels(acct) : undefined;
    return !brain.fleetState.quarantinedDefects.some(d => d.activityId === run.activityId && defectBlocksAccount(d, account, now, levels));
}

// Counts the brain cycles in a row that dropped each run. A run that the plan holds again, or that ended, leaves the map.
export function countBrainDrops(
    drops: Map<string, { cycles: number; cycleAt: number }>,
    droppedKeys: ReadonlySet<string>,
    cycleAt: number,
): void {
    for (const key of [...drops.keys()]) if (!droppedKeys.has(key)) drops.delete(key);
    for (const key of droppedKeys) {
        const d = drops.get(key);
        if (!d) drops.set(key, { cycles: 1, cycleAt });
        else if (d.cycleAt !== cycleAt) { d.cycles++; d.cycleAt = cycleAt; }
    }
}

// The end of a brain run that a stop file ended. When the swarm wrote that stop (it dropped the run from the plan, or a
// live-update drain), or the stop is gone, the end is `released`: startable resumes it, so the next plan of the same job
// starts. A plain `stopped` end with the same revision held the account for good. An owner's stop file keeps `stopped`,
// and so do the stops that need a resupply or a heal first (no food, a flee), which do not print "stop file".
export function brainStopEnd(own: string, lastResultLine: string | undefined, stopText: string | undefined): string {
    if (!/^stopped\b/.test(own) || !/\bstop file\b|\bcargo stopped\b/i.test(lastResultLine ?? '')) return own;
    return stopText === undefined || swarmWroteStop(stopText) ? `released: ${own}` : own;
}

// The swarm's exit on a signal. Active session-recovery children are attached and die with the swarm, so they are
// asked to log out and given the grace to end first (worker-stop.ts).
export async function recoveryLogOutThenExit(
    active: { readonly account: string; readonly pid: number } | readonly { readonly account: string; readonly pid: number }[] | undefined,
    alive: (pid: number) => boolean,
    writeStop: (account: string) => void,
    o: { graceMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; exit?: (code: number) => void; log?: (line: string) => void } = {},
): Promise<void> {
    const log = o.log ?? console.log;
    const list = !active ? [] : Array.isArray(active) ? active : [active];
    if (list.length > 0) {
        log(`SWARM signal: asking recovery ${list.map(a => a.account).join(',')} to log out before exit`);
        const left = await askWorkersToLogOut(list.map(a => ({ account: a.account, ended: () => !alive(a.pid) })), { writeStop, graceMs: o.graceMs, now: o.now, sleep: o.sleep });
        if (left.length > 0) log(`SWARM signal: recovery ${left.join(',')} did not end in the grace; it ends with this process`);
    }
    (o.exit ?? process.exit)(0);
}

// The swarm's signal stop. `stopping` is true from the first signal, before the recovery logout wait, so the tick starts
// nothing during the wait. Runs that already run are detached and stay as they are. A second signal exits at once.
export function swarmSignalStop(o: {
    active: () => { readonly account: string; readonly pid: number } | readonly { readonly account: string; readonly pid: number }[] | undefined;
    alive: (pid: number) => boolean;
    writeStop: (account: string) => void;
    graceMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; exit?: (code: number) => void; log?: (line: string) => void;
}): { readonly stopping: boolean; onSignal: () => void } {
    let stopping = false;
    return {
        get stopping() { return stopping; },
        onSignal: () => {
            if (stopping) { (o.exit ?? process.exit)(0); return; }
            stopping = true;
            void recoveryLogOutThenExit(o.active(), o.alive, o.writeStop, o);
        },
    };
}

const statusDataCache = new Map<string, { mtimeMs: number; size: number; ino: number; data: any }>();

function readCachedStatusData(filePath: string, nowWall: number): { mtimeMs: number; data: any } | null {
    try {
        const st = statSync(filePath);
        const hit = statusDataCache.get(filePath);
        if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) {
            return { mtimeMs: st.mtimeMs, data: hit.data };
        }
        const data = JSON.parse(readFileSync(filePath, 'utf8'));
        if (statusDataCache.size >= 512) statusDataCache.clear();
        statusDataCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, data });
        return { mtimeMs: st.mtimeMs, data };
    } catch {
        statusDataCache.delete(filePath);
        return null;
    }
}

function findAccountStatusFile(root: string, account: string): string | null {
    const lower = `${account.toLowerCase()}.json`;
    for (const dir of statusReadDirs(root)) {
        if (!existsSync(dir)) continue;
        const exact = join(dir, `${account}.json`);
        const lowerPath = join(dir, lower);
        let target: string | null = existsSync(exact) ? exact : (exact !== lowerPath && existsSync(lowerPath) ? lowerPath : null);
        if (!target) {
            try {
                const match = readdirSync(dir).find(f => f.toLowerCase() === lower);
                if (match) target = join(dir, match);
            } catch { /* unreadable status dir */ }
        }
        if (target) return target;
    }
    return null;
}

function readAccountStatusData(
    root: string,
    account: string,
): { file: string; mtimeMs: number; data: any } | null {
    const target = findAccountStatusFile(root, account);
    if (!target) return null;
    const hit = readCachedStatusData(target, Date.now());
    return hit ? { file: target, mtimeMs: hit.mtimeMs, data: hit.data } : null;
}

export function readAccountStatus(
    root: string,
    account: string,
): { file: string; mtimeMs: number; raw: Buffer; data: any } | null {
    const target = findAccountStatusFile(root, account);
    if (!target) return null;
    try {
        const st = statSync(target);
        const raw = readFileSync(target);
        const data = JSON.parse(raw.toString('utf8'));
        if (statusDataCache.size >= 512) statusDataCache.clear();
        statusDataCache.set(target, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, data });
        return { file: target, mtimeMs: st.mtimeMs, raw, data };
    } catch {
        statusDataCache.delete(target);
        return null;
    }
}

function readAllStatusEntries(root: string): { statuses: unknown[]; byLower: Map<string, { file: string; mtimeMs: number; data: any }> } {
    const statuses: unknown[] = [];
    const byLower = new Map<string, { file: string; mtimeMs: number; data: any }>();
    const seen = new Set<string>();
    const seenPaths = new Set<string>();
    const nowWall = Date.now();
    for (const dir of statusReadDirs(root)) {
        if (!existsSync(dir)) continue;
        let files: string[] = [];
        try { files = readdirSync(dir); } catch { continue; }
        for (const file of files) {
            const key = file.toLowerCase();
            if (!key.endsWith('.json') || seen.has(key)) continue;
            seen.add(key);
            const filePath = join(dir, file);
            seenPaths.add(filePath);
            const hit = readCachedStatusData(filePath, nowWall);
            if (!hit) continue;
            statuses.push(hit.data);
            const stem = key.slice(0, -5);
            const rowKey = typeof hit.data?.name === 'string' && hit.data.name ? hit.data.name.toLowerCase() : stem;
            if (!byLower.has(rowKey)) byLower.set(rowKey, { file: filePath, mtimeMs: hit.mtimeMs, data: hit.data });
            if (!byLower.has(stem)) byLower.set(stem, { file: filePath, mtimeMs: hit.mtimeMs, data: hit.data });
        }
    }
    for (const cachedPath of statusDataCache.keys()) {
        if (!seenPaths.has(cachedPath)) statusDataCache.delete(cachedPath);
    }
    return { statuses, byLower };
}

export function readAllStatuses(root: string): unknown[] {
    return readAllStatusEntries(root).statuses;
}

export function shouldSwarmReload(opts: {
    root: string;
    startedAt: number;
    recoveryActive: boolean;
    stopAll: boolean;
    check?: (root: string, name: string, startedAt: number) => boolean;
}): boolean {
    if (opts.recoveryActive || opts.stopAll) return false;
    return (opts.check ?? reloadDue)(opts.root, 'swarm', opts.startedAt);
}

export function swarmReloadArgs(root: string, planFile: string, watchId?: string, nonce = randomUUID()): string[] {
    return [
        join(root, 'scripts', 'swarm.ts'),
        planFile,
        `--nonce=${nonce}`,
        ...(watchId ? [`--watch-id=${watchId}`] : []),
    ];
}

export const DEFAULT_BRAIN_CYCLE_MS = 15_000;

export function brainCycleDue(v: {
    hasCached: boolean;
    dirty: boolean;
    now: number;
    lastAt: number;
    intervalMs: number;
    hasPendingCommands: boolean;
    planMtime: number;
    lastPlanMtime: number;
}): boolean {
    if (!v.hasCached || v.dirty || v.hasPendingCommands) return true;
    if (v.planMtime !== v.lastPlanMtime) return true;
    return v.now - v.lastAt >= v.intervalMs;
}

export function runningJobState(
    parsed: ParsedJob,
    run: Pick<Run, 'accounts' | 'started' | 'revision'>,
    ended: ReadonlyMap<string, EndRecord>,
    pendingResume: ReadonlySet<string>,
    stopAll: boolean,
    stopFile: (account: string) => string,
): Record<string, string> {
    const state: Record<string, string> = {}, stop = !parsed.job.enabled || stopAll;
    for (const account of parsed.accounts) {
        if (!run.accounts.some(name => name.toLowerCase() === account.toLowerCase())) state[account] = 'waiting: current mission still running';
        else if (ended.has(account) && ended.get(account)!.at >= run.started) state[account] = `ended: ${ended.get(account)!.reason}`;
        else if (stop) { writeSwarmStop(stopFile(account), SWARM_STOP.job); state[account] = 'stopping'; }
        else state[account] = pendingResume.has(account.toLowerCase()) ? 'stopping; resume queued'
            : run.revision !== missionSignature(parsed.job) ? 'running; updated mission queued' : 'running';
    }
    return state;
}

export function supplyExhaustedResult(result?: string, env?: Record<string, string>): boolean {
    if (typeof result !== 'string') return false;
    if (/^(?:RESULT )?fail no food\b/.test(result) || /\bstop"?[=:]"?(?:supplies|input-insufficient)\b/.test(result)) return true;
    const reserve = env?.BONE_RESERVE;
    if (reserve !== undefined && /^\d+$/.test(reserve)) {
        const match = result.match(/^(?:RESULT )?fail mode=prayer\b.*\bok=false\b.*\bburied=0\b.*\battempts=0\b.*\bboneBank=(\d+)\b.*\bheldBones=0\b/);
        if (match && Number(match[1]) <= Number(reserve)) return true;
    }
    return false;
}

export function standingRetryable(reason: string, result?: string, retry?: boolean, env?: Record<string, string>): boolean {
    if (retry === false) return false;
    if (/^stopped after \d+ runs$/.test(reason)) return typeof result === 'string' && !supplyExhaustedResult(result, env);
    return /^(?:blocked|gave-up)\b|^exit unknown$/.test(reason) && !supplyExhaustedResult(result, env);
}

export function standingEndRetryable(
    end: Pick<EndRecord, 'reason' | 'revision'>,
    job: Pick<Job, 'standingRetry' | 'env'>,
    revision: string,
    result?: string,
): boolean {
    const sameMission = !end.revision || end.revision === revision;
    const retry = !sameMission && /^stopped after \d+ runs$/.test(end.reason) ? undefined : job.standingRetry;
    return standingRetryable(end.reason, result, retry, job.env);
}

export function standingRetryDue(status: { server?: string; result?: string; at?: number } | undefined, settled: boolean, now: number): boolean {
    if (!status) return settled;
    return status.server === LIVE_SERVER && (settled || (!!status.result && Number.isFinite(status.at) && now - status.at! >= BOOTSTRAP_STATUS_AGE_MS));
}

export { LIVE_SERVER };
export type ProducerProofRef = { kind: 'producer'; attemptId: string };
export type EndRepairRequest = { account: string; endedAt: number; server: string; proof: ProducerProofRef | LegacyLogoutClaim };
export type ScriptQualificationRequest = {
    kind: 'script-qualified'; account: string; script: string; holdAt: number; server: string; proof: ProducerProofRef | LegacyLogoutClaim;
    qualification: { receiptPath: string; receiptSha256: string; at: number };
};
export type ScriptHold = {
    account: string; script: string; at: number; reason: string; revision?: string; heldAt: number;
    qualified?: { at: number; receiptPath: string; receiptSha256: string; recordedAt: number };
    restored?: { at: number; receiptPath: string; receiptSha256: string; recordedAt: number };
};
export type RepairProofs = {
    readProof: (account: string, server: string) => LogoutProof;
    verifyLegacy: (claim: unknown) => LegacyLogoutProof;
    now?: () => number;
    status?: (account: string) => { server?: unknown; started?: unknown; sessionAttemptId?: unknown } | undefined;
    statusSha256?: (account: string) => string | undefined;
};

export const defaultRepairProofs: RepairProofs = {
    readProof: (a, s) => {
        if (ACCOUNT.test(a)) assertNoRecoveryLease(a, repoRoot);
        return readLogoutProof(a, s);
    },
    verifyLegacy: c => verifyLegacyLogout(c),
};

export function currentLogout(request: any, proofs: RepairProofs): { ok: true; label: string; attemptId?: string } | { ok: false; reason: string } {
    if (request.server !== LIVE_SERVER) return { ok: false, reason: 'repair server is not the live server' };
    const p = request.proof;
    if (p?.kind === 'producer') {
        if (typeof p.attemptId !== 'string') return { ok: false, reason: 'invalid producer proof' };
        let now: LogoutProof;
        try { now = proofs.readProof(request.account, request.server); } catch { return { ok: false, reason: 'logout proof unavailable or recovery lease held' }; }
        if (now.state === 'none') return { ok: false, reason: 'no producer logout proof' };
        if (now.state === 'invalid') return { ok: false, reason: `invalid logout proof: ${now.reason}` };
        if (now.attemptId !== p.attemptId) return { ok: false, reason: 'logout proof superseded by a newer attempt' };
        if (now.state !== 'confirmed') return { ok: false, reason: `logout not confirmed: ${now.reason}` };
        if (now.account.toLowerCase() !== request.account.toLowerCase() || now.server !== request.server) return { ok: false, reason: 'logout proof identity mismatch' };
        let st: ReturnType<NonNullable<RepairProofs['status']>>;
        try { st = proofs.status?.(request.account); } catch { return { ok: false, reason: 'status unreadable' }; }
        if (st && st.server === request.server && (
            (Number.isFinite(st.started) && (st.started as number) > now.loggedOutAt)
            || (typeof st.sessionAttemptId === 'string' && st.sessionAttemptId !== now.attemptId && !(Number.isFinite(st.started) && (st.started as number) <= now.loggedOutAt))
        )) return { ok: false, reason: 'status shows a session the logout proof does not cover' };
        return { ok: true, label: `producer ${now.attemptId}`, attemptId: now.attemptId };
    }
    if (p?.kind === 'legacy-logout') {
        if (typeof p.account !== 'string' || p.account.toLowerCase() !== request.account.toLowerCase() || p.server !== request.server) {
            return { ok: false, reason: 'legacy proof identity mismatch' };
        }
        const legacy = proofs.verifyLegacy(p);
        return legacy.state === 'legacy-confirmed' ? { ok: true, label: `legacy ${legacy.statusSha256}` } : { ok: false, reason: `legacy proof refused: ${legacy.reason}` };
    }
    if (p?.kind === 'settled-status') {
        let st: any;
        try { st = proofs.status?.(request.account); } catch { return { ok: false, reason: 'status unreadable' }; }
        const now = proofs.now?.() ?? Date.now();
        if (!st || st.server !== request.server || typeof st.result !== 'string' || !st.result) return { ok: false, reason: 'status shows no finished session' };
        if (!Number.isFinite(st.at) || now - st.at < BOOTSTRAP_STATUS_AGE_MS) return { ok: false, reason: 'status changed in the last 15 minutes' };
        return { ok: true, label: `settled status at ${st.at}` };
    }
    if (p?.kind === 'unregistered-specialist') {
        const key = request.account.toLowerCase();
        if (!Object.hasOwn(SPECIALIST_BOARDS, key)) return { ok: false, reason: 'unregistered-specialist proof is reserved for specialist accounts' };
        if (
            p.account !== key || typeof p.snapshotPath !== 'string' || !/^[a-f0-9]{64}$/.test(p.snapshotSha256 ?? '')
            || !Number.isFinite(p.profileAt) || p.profileAt < request.endedAt
        ) return { ok: false, reason: 'invalid unregistered-specialist proof' };
        let current: LogoutProof;
        try { current = proofs.readProof(request.account, request.server); } catch { return { ok: false, reason: 'logout proof unavailable or recovery lease held' }; }
        if (current.state !== 'none') return { ok: false, reason: `producer logout state is ${current.state}` };
        let st: ReturnType<NonNullable<RepairProofs['status']>>;
        try { st = proofs.status?.(request.account) ?? (key !== request.account ? proofs.status?.(key) : undefined); }
        catch { return { ok: false, reason: 'status unreadable' }; }
        if (st !== undefined) return { ok: false, reason: 'status file exists for specialist account' };
        let raw: Buffer, snap: any;
        try { raw = readFileSync(p.snapshotPath); snap = JSON.parse(raw.toString('utf8')); }
        catch { return { ok: false, reason: 'specialist snapshot missing or malformed' }; }
        if (createHash('sha256').update(raw).digest('hex') !== p.snapshotSha256) return { ok: false, reason: 'specialist snapshot hash changed' };
        const profiles = Array.isArray(snap?.profiles) ? snap.profiles.filter((x: any) => x?.name === key) : [];
        const profile = profiles[0], now = proofs.now?.() ?? Date.now();
        if (
            snap?.base !== LIVE_BASE || snap?.tickMs !== LIVE_TICK_MS || profiles.length !== 1 || profile?.status !== 404
            || profile.at !== p.profileAt || profile.at > now || now - profile.at >= 3_600_000
        ) return { ok: false, reason: 'specialist snapshot lacks fresh 404 profile' };
        return { ok: true, label: `unregistered specialist 404 at ${profile.at}` };
    }
    return { ok: false, reason: 'missing logout proof' };
}

export function applyEndRepair(request: any, ended: Map<string, EndRecord>, active: readonly string[], proofs: RepairProofs, holds: ScriptHold[] = []) {
    if (!request || typeof request.account !== 'string' || !ACCOUNT.test(request.account) || !Number.isFinite(request.endedAt) || request.endedAt < 0) {
        return { changed: false, reason: 'invalid repair request' };
    }
    const key = request.account.toLowerCase();
    if (active.some(a => a.toLowerCase() === key)) return { changed: false, reason: 'account still active' };
    const entry = [...ended].find(([name]) => name.toLowerCase() === key);
    if (!entry) return { changed: false, reason: 'already clear' };
    if (entry[1].at !== request.endedAt) return { changed: false, reason: 'end record changed' };
    if (successfulEnd(entry[1].reason)) return { changed: false, reason: 'completed work needs a new mission' };
    const script = failedScript(entry[1]);
    const dead = /^died\b/.test(entry[1].reason);
    if (dead && !script) return { changed: false, reason: 'failed script unknown; hold cannot be kept' };
    const logout = currentLogout(request, proofs);
    if (!logout.ok) return { changed: false, reason: logout.reason };
    if (dead) {
        holds.push({
            account: entry[0], script: script!, at: entry[1].at, reason: entry[1].reason,
            ...(entry[1].revision !== undefined ? { revision: entry[1].revision } : {}), heldAt: (proofs.now ?? Date.now)(),
        });
    }
    ended.delete(entry[0]);
    return { changed: true, reason: `repaired failure cleared (${logout.label})` };
}

const PROTECTED_ACCOUNTS = [...RESERVED_ACCOUNTS, 'afknight'];

export function lifecycleAccounts(dir: string): string[] {
    let names: string[];
    try { names = readdirSync(dir); } catch { return []; }
    return names.flatMap(n => {
        try {
            const a = JSON.parse(readFileSync(join(dir, n, 'latest.json'), 'utf8')).account;
            return typeof a === 'string' && ACCOUNT.test(a) ? [a] : [];
        } catch { return []; }
    });
}

const replaceablePriorEnd = (reason: string) =>
    successfulEnd(reason)
    || (reason !== 'stopped by owner' && /^(?:stopped|blocked|gave-up|release-paused)(?:\b|$)/.test(reason));

// A held proof of a session that the server dropped (session-admission.ts DROPPED_SESSION_REASON), on an account whose
// enabled live Ironman job the swarm starts again: the next login of that job takes the player over (live-repair.ts
// liveRepairStep), and the swarm start admits that proof (withSessionAdmission `dropped`). An `exit orphaned` end on such
// an account holds the job with no repair, and the standalone recovery refuses an enabled job
// (session-recovery-permit/authority.ts). So the orphan scan records no end for it, and clears such an end.
const droppedRetry = (p: LogoutProof, account: string, retries: (a: string) => boolean): boolean =>
    p.state === 'held' && p.reason === DROPPED_SESSION_REASON && retries(account);

// A held proof whose newest attempts opened no game socket and have dead owners (session-admission.ts
// sessionBelowDeadPreConnects), above a logout or above a dropped session that the swarm retries. The swarm start admits
// it as it admits that end, so the orphan scan treats it as that end. Returns the session below, or null.
type SettledBelow = (a: string) => SessionBelowDeadPreConnects | null;
function settledRetry(account: string, retries: (a: string) => boolean, settledBelow: SettledBelow): SessionBelowDeadPreConnects | null {
    const below = settledBelow(account);
    return below && (below.end === 'logged-out' || retries(account)) ? below : null;
}

/** The accounts of the enabled, non-standing live Ironman jobs, lower case: the swarm retries their dropped sessions. */
export function droppedSessionRetries(planned: readonly ParsedJob[]): Set<string> {
    return new Set(planned.filter(p => p.job.enabled === true && !p.job.standing && isLiveIronmanScript(p.job.script))
        .flatMap(p => p.accounts.map(a => a.toLowerCase())));
}

/** The session admission of a swarm start: a live Ironman job takes over a session that the server dropped. */
export const swarmStartAdmission = (job: Pick<Job, 'script'>): LiveAdmissionOptions => ({ dropped: isLiveIronmanScript(job.script) });

export function orphanedSessionEnds(
    accounts: readonly string[],
    ended: ReadonlyMap<string, EndRecord>,
    busy: readonly string[],
    proof: (a: string) => LogoutProof,
    producer: (a: string, attemptId: string) => { pid: number; createdAt: number; updatedAt: number } | undefined,
    alive: (pid: number) => boolean,
    starts: (pids: readonly number[]) => ReadonlyMap<number, number> | null = () => null,
    retriesDropped: (a: string) => boolean = () => false,
    settledBelow: SettledBelow = () => null,
    reclaimableIronman: (a: string) => string | null = () => null,
): [string, string][] {
    const found: { end: [string, string]; pid: number; createdAt: number; answers: boolean }[] = [], seen = new Set<string>();
    for (const a of accounts) {
        const key = a.toLowerCase();
        if (PROTECTED_ACCOUNTS.includes(key) || seen.has(key) || busy.some(b => b.toLowerCase() === key)) continue;
        seen.add(key);
        let p: LogoutProof;
        try { p = proof(a); } catch { continue; }
        if (p.state !== 'held' || droppedRetry(p, a, retriesDropped) || settledRetry(a, retriesDropped, settledBelow)
            || (retriesDropped(a) && reclaimableIronman(a) === p.attemptId)) continue;
        const receipt = producer(a, p.attemptId);
        if (!receipt || !Number.isSafeInteger(receipt.pid) || receipt.pid < 1 || !Number.isFinite(receipt.createdAt) || !Number.isFinite(receipt.updatedAt)) continue;
        const prior = [...ended].find(([name]) => name.toLowerCase() === key);
        const orphan = prior?.[1].reason.startsWith('exit orphaned: attempt '), unknown = prior?.[1].reason === 'exit unknown';
        if (prior && !unknown && !(orphan ? receipt.updatedAt > prior[1].at : replaceablePriorEnd(prior[1].reason) && receipt.createdAt > prior[1].at)) continue;
        found.push({ end: [prior?.[0] ?? a, `exit orphaned: attempt ${p.attemptId} owner ${receipt.pid} gone`], pid: receipt.pid, createdAt: receipt.createdAt, answers: alive(receipt.pid) });
    }
    const answering = found.filter(f => f.answers).map(f => f.pid), table = answering.length ? starts(answering) : null;
    return found.filter(f => !f.answers || laterProcessHolds(f.pid, f.createdAt, table)).map(f => f.end);
}

// An `exit orphaned` end waits for proof that the orphaned session ended. Session recovery runs only while the proof
// is held (session-recovery.ts assessRecoveryEligibility). A later session that logs in and out cleanly, such as a
// fleet-agent trade, leaves a confirmed proof, so recovery refuses the account and nothing else clears the end: the
// swarm never starts its job again (endedForGood), and the brain keeps the account's plan slot (scheduler.ts
// max_bots_limit). The server holds one session for each account, so a logout confirmed after the orphaned attempt
// started shows that no session is open. ORPHAN_SETTLE_MS leaves the logout time to settle, as a standing retry does.
// Returns each such end with the attempt whose logout is confirmed, and each end of a dropped session that the swarm
// retries (droppedSessionRetries) with that attempt.
export const ORPHAN_SETTLE_MS = 15_000;
export function resolvedOrphanEnds(
    ended: ReadonlyMap<string, EndRecord>,
    busy: readonly string[],
    proof: (a: string) => LogoutProof,
    now: number,
    retriesDropped: (a: string) => boolean = () => false,
    settledBelow: SettledBelow = () => null,
    reclaimableIronman: (a: string) => string | null = () => null,
): { account: string; reason: string; confirmed: string; dropped?: true }[] {
    const out: { account: string; reason: string; confirmed: string; dropped?: true }[] = [], busyKeys = new Set(busy.map(b => b.toLowerCase()));
    for (const [account, end] of ended) {
        const named = /^exit orphaned: attempt (\S+) /.exec(end.reason)?.[1], key = account.toLowerCase();
        if (!named || PROTECTED_ACCOUNTS.includes(key) || busyKeys.has(key)) continue;
        let p: LogoutProof;
        try { p = proof(account); } catch { continue; }
        if (p.state === 'held' && p.attemptId === named && droppedRetry(p, account, retriesDropped)) {
            out.push({ account, reason: end.reason, confirmed: p.attemptId, dropped: true });
            continue;
        }
        if (p.state === 'held' && p.attemptId === named && retriesDropped(account) && reclaimableIronman(account) === named) {
            out.push({ account, reason: end.reason, confirmed: p.attemptId, dropped: true });
            continue;
        }
        // The named attempt is the settled session or one of the dead pre-connect attempts above it.
        const below = p.state === 'held' ? settledRetry(account, retriesDropped, settledBelow) : null;
        if (below && named >= below.attemptId) {
            out.push({ account, reason: end.reason, confirmed: below.attemptId, ...(below.end === 'disconnected' ? { dropped: true as const } : {}) });
            continue;
        }
        if (p.state !== 'confirmed' || !Number.isFinite(p.loggedOutAt) || now - p.loggedOutAt < ORPHAN_SETTLE_MS) continue;
        const started = /^\d{13}-/.test(named) ? Number(named.slice(0, 13)) : end.at;
        if (p.loggedOutAt <= started) continue;
        out.push({ account, reason: end.reason, confirmed: p.attemptId });
    }
    return out;
}

// A live update lands only when no live run loads its files, and a new live login refuses while a peer runs an older
// release (worker-release/peers.ts assertCompatibleWorkers), so the update cannot land under a long run either. A
// drain that has waited DRAIN_STOP_MS (from the mark's `since`) asks the swarm's own runs that hold it to log out
// with DRAIN_STOP_TEXT. The supervisor ends such a job as release-paused, and the swarm starts it again on the new
// code. Trades end within their order window, a host run ends per account, a standing job is not drained, and a
// recovery or a protected account is never stopped here. Runs of other controllers and manual runs are not the
// swarm's, so they are left as they are.
// `trade` comes from the job's script. An aio-logistics job can run a brain mission instead of a trade; the live
// update reads the run's own work entry and lists such a run in the mark's `others`, so a listed run is drained.
// `ironman`: a job of the Ironman live runner is not drained. It holds no update (its sessions name no work entry), it
// runs its pinned release through a pull (packages/core/src/release-pin-load.ts) and takes the new one at its next stage
// edge, so a drain stop would only end a plan row.
export type DrainRun = { accounts: readonly string[]; host: boolean; standing: boolean; trade: boolean; drained: readonly string[]; ironman?: boolean };
export function drainStopAccounts(pending: PendingUpdate | null, now: number, runs: readonly DrainRun[], busy: readonly string[]): string[] {
    if (!pending || now - (pending.since ?? pending.at) < DRAIN_STOP_MS) return [];
    const skip = new Set(busy.map(b => b.toLowerCase())), nonTrade = new Set((pending.others ?? []).map(o => o.toLowerCase())), out: string[] = [];
    for (const r of runs) {
        const trade = r.trade && !r.accounts.some(a => nonTrade.has(a.toLowerCase()));
        if (r.host || r.standing || r.ironman || trade || !r.drained.length) continue;
        if (r.accounts.some(a => PROTECTED_ACCOUNTS.includes(a.toLowerCase()) || skip.has(a.toLowerCase()))) continue;
        out.push(...r.accounts);
    }
    return out;
}

// Removes each drain stop (DRAIN_STOP_TEXT) whose account no run holds. Other stop texts stay.
export function clearDrainStops(dirs: readonly string[], running: ReadonlySet<string>): string[] {
    const cleared: string[] = [];
    for (const dir of dirs) {
        let names: string[];
        try { names = readdirSync(dir); } catch { continue; }
        for (const name of names) {
            if (!name.toLowerCase().startsWith('stop-')) continue;
            const account = name.slice(5), file = join(dir, name);
            if (running.has(account.toLowerCase())) continue;
            let text: string;
            try { text = readFileSync(file, 'utf8'); } catch { continue; }
            if (text.trim() !== DRAIN_STOP_TEXT) continue;
            try { rmSync(file, { force: true }); cleared.push(account); } catch { /* kept until the next tick */ }
        }
    }
    return cleared;
}

export function applyScriptQualification(request: any, holds: ScriptHold[], active: readonly string[], proofs: RepairProofs) {
    if (
        !request || request.kind !== 'script-qualified' || typeof request.account !== 'string' || !ACCOUNT.test(request.account)
        || typeof request.script !== 'string' || !Number.isFinite(request.holdAt) || !request.qualification
    ) return { changed: false, reason: 'invalid qualification request' };
    const key = request.account.toLowerCase(), script = scriptKey(request.script), q = request.qualification;
    if (active.some(a => a.toLowerCase() === key)) return { changed: false, reason: 'account still active' };
    const hold = holds.find(h => h.account.toLowerCase() === key && scriptKey(h.script) === script && h.at === request.holdAt);
    if (!hold) return { changed: false, reason: 'no matching open hold' };
    if (typeof q.receiptPath !== 'string' || !/^[0-9a-f]{64}$/.test(q.receiptSha256 ?? '') || !Number.isFinite(q.at) || q.at <= hold.at) {
        return { changed: false, reason: 'qualification is not newer than the failure' };
    }
    let receipt: any;
    try {
        const raw = readFileSync(q.receiptPath);
        if (createHash('sha256').update(raw).digest('hex') !== q.receiptSha256) return { changed: false, reason: 'qualification receipt hash changed' };
        receipt = JSON.parse(raw.toString('utf8'));
    } catch { return { changed: false, reason: 'qualification receipt missing or malformed' }; }
    if (
        receipt?.ok !== true || typeof receipt.script !== 'string' || scriptKey(receipt.script) !== script || receipt.at !== q.at
        || typeof receipt.account !== 'string' || receipt.account.toLowerCase() !== key
    ) return { changed: false, reason: 'qualification receipt is not a same-script success for this account' };
    if (request.proof?.kind !== 'producer' || receipt.attemptId !== request.proof.attemptId) return { changed: false, reason: 'qualification is not bound to the current producer logout' };
    const logout = currentLogout(request, proofs);
    if (!logout.ok) return { changed: false, reason: logout.reason };
    return { changed: false, reason: 'script qualification unsupported: caller receipt has no producer-bound work result' };
}

export const PVP_DEATH_SCRIPTS: ReadonlySet<string> = new Set([
    'scripts/aio-pvp.ts', 'scripts/pk-squad.ts', 'scripts/pk-hunt.ts', 'scripts/pk-roam.ts', 'scripts/pk-army.ts',
]);
export const KIT_RECEIPT_MAX_AGE_MS = 15 * 60_000;

export function applyKitRestored(request: any, holds: ScriptHold[], active: readonly string[], proofs: RepairProofs) {
    const q = request?.kit;
    if (
        !request || request.kind !== 'kit-restored' || typeof request.account !== 'string' || !ACCOUNT.test(request.account)
        || typeof request.script !== 'string' || !Number.isFinite(request.holdAt) || !q || typeof q.receiptPath !== 'string'
        || !/^[0-9a-f]{64}$/.test(q.receiptSha256 ?? '') || !Number.isFinite(q.at)
    ) return { changed: false, reason: 'invalid kit-restored request' };
    const key = request.account.toLowerCase(), script = scriptKey(request.script);
    if (active.some(a => a.toLowerCase() === key)) return { changed: false, reason: 'account still active' };
    const hold = holds.find(h => h.account.toLowerCase() === key && scriptKey(h.script) === script && h.at === request.holdAt);
    if (!hold) return { changed: false, reason: 'no matching open hold' };
    if (hold.restored) return { changed: false, reason: 'hold already restored' };
    if (!PVP_DEATH_SCRIPTS.has(script) || !/^died\b/.test(hold.reason)) return { changed: false, reason: 'not the hold of a PvP death' };
    const now = (proofs.now ?? Date.now)();
    if (q.at <= hold.at) return { changed: false, reason: 'kit receipt is not newer than the death' };
    if (now - q.at > KIT_RECEIPT_MAX_AGE_MS || q.at > now) return { changed: false, reason: 'kit receipt is stale' };
    let receipt: any;
    try {
        const raw = readFileSync(q.receiptPath);
        if (createHash('sha256').update(raw).digest('hex') !== q.receiptSha256) return { changed: false, reason: 'kit receipt hash changed' };
        receipt = JSON.parse(raw.toString('utf8'));
    } catch { return { changed: false, reason: 'kit receipt missing or malformed' }; }
    if (
        receipt?.schema !== 'squad-ready/1' || receipt.ok !== true || receipt.at !== q.at
        || typeof receipt.account !== 'string' || receipt.account.toLowerCase() !== key
        || typeof receipt.rule !== 'string' || !/^[0-9a-f]{64}$/.test(receipt.statusSha256 ?? '')
    ) return { changed: false, reason: 'kit receipt is not a passing squad-ready check of this account' };
    const snapshot = proofs.statusSha256?.(request.account);
    if (snapshot === undefined || snapshot !== receipt.statusSha256) return { changed: false, reason: 'kit receipt does not match the current status snapshot' };
    const logout = currentLogout(request, proofs);
    if (!logout.ok) return { changed: false, reason: logout.reason };
    hold.restored = { at: q.at, receiptPath: q.receiptPath, receiptSha256: q.receiptSha256, recordedAt: now };
    return { changed: true, reason: `PvP death hold cleared, kit restored (${logout.label})` };
}

export function openHold(holds: readonly ScriptHold[], account: string, script: string): ScriptHold | undefined {
    const key = account.toLowerCase(), s = scriptKey(script);
    return holds.find(h => h.account.toLowerCase() === key && scriptKey(h.script) === s && !h.restored);
}

export function holdCandidates(
    selection: { start: string[]; blocked: Record<string, string> }, script: string, holds: readonly ScriptHold[],
    partnerOf?: (account: string) => readonly string[] | undefined,
) {
    const start: string[] = [], blocked = { ...selection.blocked };
    for (const a of selection.start) {
        const h = openHold(holds, a, script);
        const runs = partnerOf?.(a);
        // A protected Iron Man account runs only its live-runner job: any other job (a Fleet Brain job, a trade, a
        // walk) starts nothing. The login gate (ironman-accounts.ts) refuses such a login as well.
        if (isProtectedIronmanName(a) && !isLiveIronmanScript(script)) blocked[a] = `refused: Iron Man account ${a} runs only the Iron Man live-runner`;
        // A partner of an Iron Man run (ironman-accounts.ts ironmanPartners) logs in only from that run's live-runner,
        // which starts its sessions itself: the swarm starts no job on it.
        else if (runs?.length) blocked[a] = `refused: ${a} is the Iron Man partner of ${runs.join(', ')}; only that live-runner logs it in`;
        else if (h) blocked[a] = `held: failed ${h.script} (${h.reason} at ${h.at}) needs same-script qualification`;
        else start.push(a);
    }
    return { start, blocked };
}

export function loadHolds(file: string): ScriptHold[] {
    if (!existsSync(file)) return [];
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (
        !Array.isArray(raw) || !raw.every(h => h && typeof h.account === 'string' && ACCOUNT.test(h.account)
        && typeof h.script === 'string' && h.script && Number.isFinite(h.at) && typeof h.reason === 'string' && Number.isFinite(h.heldAt))
    ) throw new Error('invalid swarm script-hold history');
    return raw;
}

export function syncDeathHolds(
    holdsFile: string,
    holds: ScriptHold[],
    prev: { mtimeMs: number; size: number },
    nowWall = Date.now(),
): { mtimeMs: number; size: number } {
    try {
        const st = statSync(holdsFile);
        if (nowWall - st.mtimeMs > 1000 && st.mtimeMs === prev.mtimeMs && st.size === prev.size) {
            return prev;
        }
        holds.splice(0, holds.length, ...loadHolds(holdsFile).filter(h => /^died\b/.test(h.reason)));
        return { mtimeMs: st.mtimeMs, size: st.size };
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            holds.length = 0;
            return { mtimeMs: 0, size: 0 };
        }
        return prev;
    }
}

// The swarm does not start with an unreadable hold or end-state file, so both reach the disk before the rename: a power
// cut after a rename with no flush can leave an empty file under the final name.
export function persistHolds(file: string, holds: readonly ScriptHold[]): void {
    const temporary = `${file}.tmp-${process.pid}`;
    try { writeFileSync(temporary, JSON.stringify(holds, null, 1), { flush: true }); renameRetry(temporary, file); }
    catch (e) { try { rmSync(temporary, { force: true }); } catch { /* retain the original error */ } throw e; }
}

export function persistEnded(file: string, ended: ReadonlyMap<string, EndRecord>): void {
    const temporary = `${file}.tmp-${process.pid}`;
    const normalized = dedupeEnded(ended);
    try { writeFileSync(temporary, JSON.stringify(Object.fromEntries(normalized), null, 1), { flush: true }); renameRetry(temporary, file); }
    catch (e) { try { rmSync(temporary, { force: true }); } catch { /* retain the original error */ } throw e; }
}

export function enabledByAccount(planned: readonly ParsedJob[]): Map<string, boolean> {
    const out = new Map<string, boolean>();
    for (const p of planned) for (const a of p.accounts) { const k = a.toLowerCase(); out.set(k, (out.get(k) ?? false) || p.job.enabled === true); }
    return out;
}

export function observeEnabled(accounts: readonly string[], enabled: boolean, previous: Map<string, boolean>, pending: Set<string>): void {
    for (const a of accounts) {
        const key = a.toLowerCase();
        if (enabled && previous.get(key) === false) pending.add(key);
        if (!enabled) pending.delete(key);
        previous.set(key, enabled);
    }
}

export function applyResume(
    accounts: readonly string[],
    active: boolean,
    ended: Map<string, EndRecord>,
    pending: Set<string>,
    clearStop: (a: string) => void,
    endedByLower?: ReadonlyMap<string, [string, EndRecord]>,
): boolean {
    if (active) return false;
    let changed = false;
    let lowerMap = endedByLower;
    for (const a of accounts) {
        const key = a.toLowerCase();
        if (!pending.delete(key)) continue;
        lowerMap ??= endedMapByLower(ended);
        const entry = lowerMap.get(key);
        if (entry && (persistentEnd(entry[1].reason) || successfulEnd(entry[1].reason))) continue;
        clearStop(a);
        if (entry) ended.delete(entry[0]);
        changed = true;
    }
    return changed;
}

export function supervisorEndLine(line: string): string | undefined {
    return line.match(/^SUPERVISE end ([\w-]+ after \d+ runs)\s*$/)?.[1];
}

export function diedAccountsOf(line: string): string[] | undefined {
    const m = line.match(/\bRESULT fail died .*?\bdiedAccounts=([A-Za-z0-9_,-]+)(?= \w+=)/);
    return m ? m[1]!.split(',').filter(Boolean) : undefined;
}

const accountKey = (a: string) => a.toLowerCase().replace(/ /g, '_');

export function endsOfRun(accounts: readonly string[], reason: string, died: readonly string[] | undefined): Map<string, string> {
    const named = new Set((died ?? []).map(accountKey));
    const split = /^died\b/.test(reason) && accounts.some(a => named.has(accountKey(a)));
    const released = `released${reason.slice('died'.length)}`;
    return new Map(accounts.map(a => [a, split && !named.has(accountKey(a)) ? released : reason]));
}

export function demandCandidates(
    selection: ReturnType<typeof startable>,
    waiting: () => string | null,
): ReturnType<typeof startable> {
    if (!selection.start.length) return selection;
    const reason = waiting();
    return reason ? { start: [], blocked: { ...selection.blocked, ...Object.fromEntries(selection.start.map(a => [a, reason])) } } : selection;
}

export function observeSwarmInfraFault(breaker: InfraCircuitBreaker, errorOrText: unknown): boolean {
    const kind = classifyInfraFault(errorOrText);
    if (!kind) return false;
    breaker.recordFailure(errorOrText, kind);
    return true;
}

/** A failed swarm start. One account's admission refusal holds that account only (its row shows the refusal); it never
 * opens the shared infra circuit, which holds every account's start. */
export function observeSwarmStartFailure(breaker: InfraCircuitBreaker, error: unknown): boolean {
    return error instanceof SessionAdmissionError ? false : observeSwarmInfraFault(breaker, error);
}

export async function runSwarmCli(argv: readonly string[] = process.argv.slice(2), root = repoRoot): Promise<void> {
    const infraBreaker = new InfraCircuitBreaker({ stateFile: join(liveRoot(root), 'infra-circuit-breaker.json') });
    const positional = argv.filter(a => !a.startsWith('--'));
    const planFile = resolve(positional[0] ?? process.env.SWARM_PLAN ?? join(root, 'swarm.json'));
    const nonce = argv.find(a => a.startsWith('--nonce='))?.slice('--nonce='.length) || process.env.SWARM_OWNER_NONCE || randomUUID();
    const watchId = argv.find(a => a.startsWith('--watch-id='))?.slice('--watch-id='.length) || process.env.CLOUD_WATCH_ID;
    const prac = join(root, '.practice');
    const liveDir = liveRoot(root);
    const side = mySide();
    const startedAt = Date.now();
    const logDir = join(prac, 'swarm-logs');
    mkdirSync(logDir, { recursive: true });
    mkdirSync(liveDir, { recursive: true });
    if (process.env.DEMO_OK !== '1') { console.log('swarm: set DEMO_OK=1 (live server)'); process.exit(2); }

    const lockFile = join(root, controllerNamed('swarm').lease);
    const skipLock = process.env.SWARM_NO_LOCK === '1';
    if (!skipLock && !takeLease(lockFile, process.pid)) {
        console.log('swarm: another swarm controller holds ' + lockFile);
        process.exit(2);
    }
    const releaseSwarmLock = () => { if (!skipLock) releaseLease(lockFile); };
    // The watchdog task starts this controller below normal (watchdog-install.ts); each bot it starts inherits that.
    ensureLiveProcessPriority();

    let lease: AsyncFleetLease;
    try { lease = await claimLeaseAtStart(() => acquireAsyncFleetLease(root, side)); infraBreaker.recordSuccess('remote_git_claim'); }
    catch (error) { releaseSwarmLock(); observeSwarmInfraFault(infraBreaker, error); console.log('SWARM ' + String(error)); process.exit(2); }
    process.env.SWARM_LEASE_HOLDER = lease.holder;
    let renewAt = performance.now() + FLEET_LEASE_RENEW_MS;
    let renewInFlight = false;
    const assertLease = () => { if (!lease.allows()) throw Error('fleet controller lease unavailable'); };

    if (!skipLock) {
        saveLaunch(join(root, controllerNamed('swarm').launch), [planFile]);
    }
    const ownerFile = join(liveDir, 'swarm-owner.json');
    const startSource = cachedLaunchRevision(root);
    pinControllerRelease(process.env, startSource);
    atomicJson(ownerFile, {
        pid: process.pid,
        nonce,
        source: startSource,
        plan: planFile,
        side,
        at: Date.now(),
        ...(watchId ? { watchId } : {}),
    });

    const cleanupOwner = () => {
        releaseSwarmLock();
        try {
            const cur = JSON.parse(readFileSync(ownerFile, 'utf8'));
            if (cur?.pid === process.pid && cur?.nonce === nonce) rmSync(ownerFile, { force: true });
        } catch { /* ignore */ }
    };
    process.on('exit', cleanupOwner);

    const knowledgeRoot = existsSync(join(root, 'knowledge', 'items.json')) ? root : repoRoot;
    void warmStaticBotTables().catch(() => {});
    const catalog = defaultActivityCatalog(knowledgeRoot);
    try { writeActivityView(root, catalog); } catch (e) { console.log(`SWARM the dashboard keeps its old activity list: ${String(e)}`); }
    const getCatalog = () => catalog;
    const rateStore = createRateStore({ catalog, root, persist: true });
    const classifier = new OutcomeClassifier({ rateStore, root, persist: true });
    const brainCycleMsRaw = Number(process.env.BRAIN_CYCLE_MS);
    const brainCycleMs = Number.isFinite(brainCycleMsRaw) && brainCycleMsRaw >= 1000 ? brainCycleMsRaw : DEFAULT_BRAIN_CYCLE_MS;
    const BRAIN_WORKER_HREF = new URL('./brain-cycle-worker.ts', import.meta.url).href;
    let brainWorker: Worker | null = null;
    let brainWorkerInFlight = false;
    let brainWorkerSeq = 0;
    const stopBrainWorker = () => {
        if (!brainWorker) return;
        try { void brainWorker.terminate(); } catch { /* ignore */ }
        brainWorker = null;
    };
    process.on('exit', stopBrainWorker);
    const deferredOutcomeTasks: (() => void)[] = [];
    const enqueueOrRunOutcome = (fn: () => void) => {
        if (brainWorkerInFlight) {
            deferredOutcomeTasks.push(fn);
        } else {
            fn();
        }
    };
    const flushDeferredOutcomes = (reloadOutcomeState: boolean) => {
        if (reloadOutcomeState) {
            try { classifier.load(); } catch { /* ignore */ }
        }
        while (deferredOutcomeTasks.length > 0) {
            const task = deferredOutcomeTasks.shift()!;
            try { task(); } catch { /* ignore */ }
        }
    };
    let lastBrainResult: RetainedBrainResult | null = null;
    let lastBrainAt = 0;
    // Accounts whose brain run this swarm stopped, and when. For two brain cycles such an account is no hub-trade
    // party, unless the stop was the planned fleet_trade handoff: a trade that names a just-stopped account is the
    // plan flapping, and its partner then waits the whole trade window for "partner failed: no trade".
    const brainDropAt = new Map<string, number>();
    const transferPartyHold = (account: string): string | undefined => {
        const at = brainDropAt.get(account.toLowerCase());
        return at !== undefined && Date.now() - at < 2 * brainCycleMs ? `swarm stopped its run ${Math.round((Date.now() - at) / 1000)}s ago` : undefined;
    };
    let hiscoreRefreshAt = 0, hiscoreRefreshRunning = false;
    // The accounts of the current tick's brain jobs (start() marks their runs) and the drop count of each brain run.
    let brainDispatchedNow: ReadonlySet<string> = new Set();
    const brainDrops = new Map<string, { cycles: number; cycleAt: number }>();
    let lastBrainPlanMtime = -1;
    let brainDirty = true;

    const runs = new Map<string, Run>();
    const recoveryDispatch = createRecoveryDispatch({ base: root, server: LIVE_SERVER, maxConcurrent: MAX_CONCURRENT_RECOVERIES });
    const repairSlotsDir = join(prac, 'swarm-repair-slots');
    let inheritedRecoveries: ReturnType<typeof heldRecoveryOwners> = [];
    let heldSlot: RecoverySlot = { until: 0 };
    let orphanScanAt = 0;
    const leaseRefusals = new Map<string, string>();
    const releasePauseStreaks = new Map<string, number>();
    // The repair runs in a row of each live Ironman account (live-repair.ts); a run with game progress resets it.
    const liveRepairAttempts = new Map<string, number>();
    const liveRepairHoldsLogged = new Set<string>();
    // The ready list that the --ready-only live-runner reads (ready-gate.ts): a ready stop starts again when it holds the row.
    const readyRowNow = readyRowCheck(join(root, 'scripts', 'ironman-live-run', 'ready-rows.json'),
        why => console.log(`SWARM ready list unreadable: ${why}; every ready stop waits offline`));
    const readyStopsLogged = new Set<string>();
    const previousEnabled = new Map<string, boolean>();
    const pendingResume = new Set<string>();
    const deathsFile = join(prac, 'swarm-deaths.json');
    const repairFile = join(prac, 'swarm-repair.json');
    const ended = loadEnded(deathsFile);
    const tickProfiler = createTickProfiler();
    let lastSwarmStateDoc: Record<string, unknown> | null = null;
    let lastSwarmStateAt = 0;
    const writeSwarmState = (doc: Record<string, unknown>) => {
        const at = Date.now();
        const next = { ...doc, at };
        lastSwarmStateDoc = next;
        lastSwarmStateAt = at;
        writeStateFile(join(prac, 'swarm-state.json'), JSON.stringify(next));
    };
    const refreshSwarmHeartbeat = () => {
        if (!lastSwarmStateDoc || Date.now() - lastSwarmStateAt < 1_500) return;
        try { writeSwarmState(lastSwarmStateDoc); } catch { /* main tick will rewrite */ }
    };
    const releasePauseWait = (account: string): number => {
        const lower = account.toLowerCase();
        const end = ended.get(account) ?? [...ended].find(([name]) => name.toLowerCase() === lower)?.[1];
        return releasePauseWaitMs(end, releasePauseStreaks.get(lower) ?? 1, Date.now());
    };
    const noOpGuard = new NoOpRunGuard(noOpRunsFile(liveRoot(root)));
    const noOpHold = (account: string, signature: string): string | undefined =>
        noOpGuard.hold(account, signature, statusFingerprint(statusHit(account)?.data));
    const holdsFile = join(prac, 'swarm-script-holds.json');
    const holds: ScriptHold[] = [];
    let holdsStamp = syncDeathHolds(holdsFile, holds, { mtimeMs: -1, size: -1 });
    const setEnded = ended.set.bind(ended);
    ended.set = (a, r) => {
        const lower = a.toLowerCase();
        for (const existing of [...ended.keys()]) {
            if (existing !== a && existing.toLowerCase() === lower) ended.delete(existing);
        }
        setEnded(a, r);
        persistEnded(deathsFile, ended);
        return ended;
    };
    // An operator resume_account removes the account's end record here, in the map that each persist writes back
    // (brain-runtime.ts applyCommand): an end that is not a death always, and a death only with clearDead.
    const clearDeath = (account: string, death = true): number => {
        const key = account.toLowerCase();
        const gone = [...ended].filter(([name, r]) => name.toLowerCase() === key && (death || !/^died\b/i.test(r.reason.trim())));
        for (const [name] of gone) ended.delete(name);
        if (gone.length) persistEnded(deathsFile, ended);
        return gone.length;
    };
    const stopFile = (a: string) => join(prac, `stop-${a}`);
    let tickStatusByLower: Map<string, { file: string; mtimeMs: number; data: any }> | null = null;
    const statusHit = (a: string) => tickStatusByLower?.get(a.toLowerCase()) ?? readAccountStatusData(root, a);
    const statusAge = (a: string) => {
        const hit = statusHit(a);
        if (!hit || hit.data?.server !== LIVE_SERVER) return Infinity;
        return Date.now() - hit.mtimeMs;
    };
    const statusStarted = (a: string): number | undefined => {
        const s = statusHit(a)?.data;
        return s && typeof s.name === 'string' && s.name.toLowerCase() === a.toLowerCase()
            && s.server === LIVE_SERVER && Number.isFinite(s.started) ? s.started : undefined;
    };
    const botsRunning = () => [...runs.values()].reduce((n, r) => n + r.accounts.length, 0) + recoveryDispatch.activeList.length + inheritedRecoveries.length;
    const pendingStats = () => {
        const now = Date.now();
        const extra = recoveryDispatch.activeList.filter(r => now - r.started < 30_000).length
            + inheritedRecoveries.filter(r => now - r.started < 30_000).length;
        return pendingStartupStats([...runs.values()], now, extra);
    };
    const pendingCount = () => pendingStats().pendingStartupUnits;

    const runsFile = join(prac, 'swarm-runs.json');
    const adopted = new Set<Run>();
    let pidStarts: ReturnType<typeof processStartTimes> = null, pidStartsAt = 0;
    let pidStartsRefreshing = false;
    const orphanPidStarts = new Map<number, number>();
    let orphanPidRefreshing = false;
    const refreshPidStartsAsync = () => {
        if (pidStartsRefreshing) return;
        const pids = [...adopted].map(r => r.pid);
        if (!pids.length) { pidStarts = null; pidStartsAt = Date.now(); return; }
        pidStartsRefreshing = true;
        void refreshProcessStartsAsync(pids).then(table => {
            pidStarts = table;
            pidStartsAt = Date.now();
        }).catch(() => { /* keep previous table */ }).finally(() => { pidStartsRefreshing = false; });
    };
    const pidAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ESRCH'; } };
    // Runs are detached and outlive this process. The session-recovery children are attached and die with it, so a signal
    // asks them to log out first (worker-stop.ts).
    const signalStop = swarmSignalStop({
        active: () => recoveryDispatch.activeList,
        alive: pidAlive,
        writeStop: a => writeSwarmStop(stopFile(a), SWARM_STOP.recovery),
    });
    process.on('SIGINT', signalStop.onSignal);
    process.on('SIGTERM', signalStop.onSignal);
    const saveRuns = () => {
        try {
            const tmp = `${runsFile}.tmp-${process.pid}`;
            writeFileSync(tmp, JSON.stringify([...runs].map(([key, r]) => ({ key, ...r })), null, 1));
            renameRetry(tmp, runsFile);
        } catch (e) { console.log(`SWARM runs file not saved: ${String(e)}`); }
    };

    const pools = new Map<string, HostPoolSlot>();
    const poolExited = new Set<string>();
    const canceledPooled = new Set<string>();
    const poolActiveCount = (poolId: string): number => {
        let count = 0;
        for (const r of runs.values()) if (r.poolId === poolId) count += r.accounts.length;
        return count;
    };
    const poolSlotAlive = (pool: HostPoolSlot): boolean =>
        !poolExited.has(pool.id) && adoptedRunAlive({ pid: pool.pid, started: pool.started }, pidAlive, pidStarts);
    const drainPool = (pool: HostPoolSlot) => {
        if (pool.draining) return;
        pool.draining = true;
        try { sendPoolCommand(root, pool.id, { op: 'drain', id: `drain-${randomUUID().slice(0, 8)}` }); } catch { /* pool may already be gone */ }
    };
    const cancelPooledBot = (run: Run, account: string) => {
        if (!run.poolId) return;
        const token = `${run.poolId}:${account.toLowerCase()}`;
        if (canceledPooled.has(token)) return;
        canceledPooled.add(token);
        try { sendPoolCommand(root, run.poolId, { op: 'cancel', id: `cancel-${account}-${randomUUID().slice(0, 6)}`, bot: account, reason: 'stop file' }); }
        catch { /* stop file still ends the bot */ }
    };
    const spawnHostPool = (source: string): HostPoolSlot => {
        const poolId = `pool-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
        const poolLogPath = join(logDir, `${poolId}.log`);
        rotateLog(poolLogPath);
        const out = openSync(poolLogPath, 'a');
        let child: ReturnType<typeof spawnChild>;
        try {
            const cmd = poolCommand(poolId, source);
            child = spawnChild(cmd[0]!, cmd.slice(1), {
                cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, out],
                env: hostPoolEnv({
                    ...process.env,
                    ...workerRouteServiceEnv(process.env),
                    SWARM_BOTS: String(POOL_MAX_BOTS),
                    SWARM_LEASE_HOLDER: lease.holder,
                    WORKER_RELEASE: source,
                    DEMO_OK: '1',
                }),
            });
        } finally { closeSync(out); }
        if (!child.pid) throw Error('host pool did not start');
        child.unref();
        const slot: HostPoolSlot = { id: poolId, pid: child.pid, started: Date.now(), source, launches: 0, draining: false };
        pools.set(poolId, slot);
        child.on('exit', () => { poolExited.add(poolId); pools.delete(poolId); });
        console.log(`SWARM start host-pool ${poolId} pid=${child.pid} maxBots=${POOL_MAX_BOTS}`);
        return slot;
    };

    const follow = (key: string, run: Run, child?: { on(e: 'exit', f: (code: number | null) => void): unknown }) => {
        let tail = '', currentEnd: string | undefined, diedNames: string[] | undefined, lastResultLine: string | undefined, exitCode: number | null | undefined, done = false;
        let lastFullResult: string | undefined, lastRunnerLine: string | undefined, progressed = false;
        const consume = (line: string) => {
            observeSwarmInfraFault(infraBreaker, line);
            if (line.startsWith('[live-runner] ')) lastRunnerLine = line;
            if (!progressed && liveProgressLine(line)) progressed = true;
            const resMatch = line.match(/(?:^|\s)(RESULT\s+(?:ok|fail)\s+.*)$/);
            if (resMatch) [lastResultLine, lastFullResult] = resultLineOf(line, resMatch[1]!, lastFullResult);
            if (!run.host) { currentEnd = supervisorEndLine(line) ?? currentEnd; diedNames = diedAccountsOf(line) ?? diedNames; return; }
            const m = line.match(/^SUPERVISE-HOST account (.+?) ([\w-]+) after \d+ runs/);
            if (m) { ended.set(m[1]!, { at: Date.now(), reason: m[2]!, revision: run.revision }); console.log(`SWARM end ${m[1]} ${m[2]} (host)`); }
        };
        const read = () => {
            let size = 0;
            try { size = statSync(run.log).size; } catch { return; }
            if (size <= run.offset) return;
            const fd = openSync(run.log, 'r');
            try {
                const buf = Buffer.alloc(size - run.offset);
                run.offset += readSync(fd, buf, 0, buf.length, run.offset);
                const lines = (tail + buf.toString('utf8')).split(/\r?\n/);
                tail = lines.pop() ?? '';
                for (const line of lines) consume(line);
            } finally { closeSync(fd); }
        };
        const finish = () => {
            if (done) return;
            done = true; clearInterval(timer);
            brainDirty = true;
            read(); if (tail) consume(tail);
            runs.delete(key); adopted.delete(run);
            if (run.poolId) for (const a of run.accounts) canceledPooled.delete(`${run.poolId}:${a.toLowerCase()}`);
            saveRuns();
            const code = exitCode === undefined ? 'unknown' : exitCode;
            if (!run.host) {
                const reason = currentEnd ?? `exit ${code}`;
                const ends = endsOfRun(run.accounts, reason, diedNames);
                const clearTransientEnded = (acctName: string, runStarted: number, runRevision: string) => {
                    releasePauseStreaks.delete(acctName.toLowerCase());
                    const existingEntry = [...ended.entries()].find(([n]) => n.toLowerCase() === acctName.toLowerCase());
                    if (existingEntry && existingEntry[1].revision === runRevision && existingEntry[1].at >= runStarted) {
                        ended.delete(existingEntry[0]);
                        persistEnded(deathsFile, ended);
                    }
                };
                for (const account of run.accounts) {
                    const own = ends.get(account)!;
                    const diedRun = /^died\b/i.test(own);
                    let keepEnded = true;
                    const gateHeld = gateHeldRunEnd(own, lastResultLine);
                    if (gateHeld && !diedRun && !successfulEnd(own) && !/^stopped\b|^release-paused\b/i.test(own)
                        && lastResultLine !== undefined && isClaimHeldResult(lastResultLine)) {
                        try {
                            if (readLogoutProof(account, liveAccountServer(account, root), { base: root }).state !== 'held') keepEnded = false;
                        } catch { /* keep ended on unreadable proof */ }
                    }
                    const outcomeActId = chainOutcomeActivity(run.chainActivityIds, lastResultLine, run.activityId ?? run.outcomeActivityId);
                    if (outcomeActId && run.accounts.length === 1 && !gateHeld) {
                        try {
                            const raw = extractWorkerOutcomeInput({
                                root,
                                account,
                                activityId: outcomeActId,
                                server: LIVE_SERVER,
                                startedAt: run.started,
                                finishedAt: Date.now(),
                                exitCode: typeof exitCode === 'number' ? exitCode : undefined,
                                endReason: own,
                                successful: successfulEnd(own),
                                died: diedRun,
                                lastResultLine,
                                logPath: run.log,
                                workerRelease: run.workerRelease,
                                baseline: run.baseline,
                                ...(run.isMultiStepChain ? { skipRateSample: true } : {}),
                                ...(run.marketItemId !== undefined ? { marketItemId: run.marketItemId } : {}),
                                ...(run.marketVenue ? { marketVenue: run.marketVenue } : {}),
                            });
                            let syncPhaseComplete = false;
                            enqueueOrRunOutcome(() => {
                                const outcomeRes = recordWorkerOutcome({
                                    root, catalog: getCatalog(), rateStore, classifier, domain: 'live',
                                    ...(run.workerRelease ? { workerRelease: run.workerRelease } : {}),
                                    ...(run.workerEntries?.length ? { workerEntries: run.workerEntries } : {}),
                                    raw,
                                });
                                if (outcomeRes.outcome.kind === 'infra_fault' && !diedRun && !successfulEnd(own)) {
                                    try {
                                        if (readLogoutProof(account, liveAccountServer(account, root), { base: root }).state !== 'held') {
                                            keepEnded = false;
                                            if (syncPhaseComplete) {
                                                clearTransientEnded(account, run.started, run.revision);
                                                console.log(`SWARM infra-fault exit ${account} ${own} (deferred logout clean; retry allowed after backoff)`);
                                            }
                                        }
                                    } catch { /* keep ended on unreadable proof */ }
                                }
                            });
                            syncPhaseComplete = true;
                        } catch { /* outcome persistence errors never stop controller */ }
                    }
                    if (run.accounts.length === 1) {
                        try {
                            const endStatus = readAccountStatusData(root, account)?.data;
                            // A recovery run has no activity, so no outcome above ends its stranded hold. The end tile
                            // of its RESULT line is where it stands now; the status file is the fallback.
                            const endTile = resultEndTile(lastResultLine) ?? (isPlainTile(endStatus?.pos) ? endStatus.pos : undefined);
                            if (run.locationRecovery && locationRecoveryArrived(own, endTile)) {
                                enqueueOrRunOutcome(() => {
                                    if (classifier.clearLocationRecovery(account)) {
                                        console.log(`SWARM recovery done ${account} at ${endTile!.x},${endTile!.z},${endTile!.level}: stranded hold cleared`);
                                    }
                                });
                            }
                            const job = run.label ?? run.revision.slice(0, 120);
                            const held = noOpGuard.note({
                                account, signature: run.revision, job, ok: successfulEnd(own),
                                bankAllComplete: bankAllReceipt(account, job, run.started, endStatus, lastResultLine),
                                before: run.fingerprint, after: statusFingerprint(endStatus), now: Date.now(),
                            });
                            if (held) console.log(`SWARM no-op hold ${account} after ${held.runs} ok runs with no change at ${held.fingerprint.pos}: ${held.job}`);
                        } catch { /* a no-op note never stops the controller */ }
                    }
                    if (keepEnded) {
                        const endReason = run.brain ? brainStopEnd(own, lastResultLine, readStopFile(account, root)) : own;
                        const acctLower = account.toLowerCase();
                        if (/^release-paused\b/.test(endReason)) {
                            releasePauseStreaks.set(acctLower, (releasePauseStreaks.get(acctLower) ?? 0) + 1);
                        } else {
                            releasePauseStreaks.delete(acctLower);
                        }
                        // An enabled live Ironman job that ended for good: retry a cause that clears by itself, else hold.
                        if (progressed) liveRepairAttempts.delete(acctLower);
                        const repair = liveRepairRecord({
                            endReason, script: failedScript({ at: 0, reason: endReason, revision: run.revision }) ?? undefined,
                            result: lastResultLine, runnerLine: lastRunnerLine, attempts: liveRepairAttempts.get(acctLower) ?? 0,
                        });
                        if (!repair) liveRepairAttempts.delete(acctLower);
                        const repairRecord = repair ? { repair } : {};
                        // A --ready-only run that stopped before a row that was not ready waits offline for that row.
                        const readyStop = /^done\b/.test(endReason) && isLiveIronmanScript(failedScript({ at: 0, reason: endReason, revision: run.revision }) ?? undefined)
                            ? readyStopOf(lastResultLine) : undefined;
                        const readyStopRecord = readyStop ? { readyStop } : {};
                        ended.set(account, { at: Date.now(), reason: endReason, revision: run.revision, ...(run.workerRelease ? { release: run.workerRelease } : {}), ...stockOutEnd(run, own, lastResultLine), ...repairRecord, ...readyStopRecord });
                        console.log(`SWARM end ${account} ${endReason}`);
                        if (repair) console.log(`SWARM live repair ${account} ${repair.kind} ${repair.retry ? 'retry' : 'hold'}: ${repair.why}`);
                    } else {
                        releasePauseStreaks.delete(account.toLowerCase());
                        const existingKey = [...ended.keys()].find(n => n.toLowerCase() === account.toLowerCase());
                        if (existingKey) {
                            ended.delete(existingKey);
                            persistEnded(deathsFile, ended);
                        }
                        console.log(`SWARM ${gateHeld ? 'claim-held' : 'infra-fault'} exit ${account} ${own} (logout clean; retry allowed after backoff)`);
                    }
                }
            } else {
                for (const a of run.accounts) {
                    if ((ended.get(a)?.at ?? 0) >= run.started) continue;
                    ended.set(a, { at: Date.now(), reason: `exit ${code}`, revision: run.revision, ...(run.workerRelease ? { release: run.workerRelease } : {}) });
                    console.log(`SWARM end ${a} exit ${code} (host)`);
                }
            }
        };
        const timer = setInterval(() => {
            const before = run.offset;
            read();
            if (run.offset !== before) saveRuns();
            if (run.poolId && currentEnd) {
                exitCode = /^done\b/.test(currentEnd) ? 0 : 1;
                finish();
                return;
            }
            const livenessRun = run.poolId ? { pid: run.pid, started: run.poolStarted ?? run.started } : run;
            if (!child && ((run.poolId && poolExited.has(run.poolId)) || !adoptedRunAlive(livenessRun, pidAlive, pidStarts))) finish();
        }, 2000);
        child?.on('exit', code => { exitCode = code; finish(); });
    };

    for (const saved of (() => { try { return JSON.parse(readFileSync(runsFile, 'utf8')) as SavedRun[]; } catch { return []; } })()) {
        if (!saved?.key || !Number.isSafeInteger(saved.pid) || !Array.isArray(saved.accounts) || runs.has(saved.key)) continue;
        const { key, ...run } = saved;
        runs.set(key, run); adopted.add(run);
    }
    pidStartsAt = Date.now();
    pidStarts = adopted.size ? await refreshProcessStartsAsync([...adopted].map(r => r.pid)) : null;
    for (const [key, run] of runs) {
        const livenessRun = run.poolId ? { pid: run.pid, started: run.poolStarted ?? run.started } : run;
        const aliveNow = adoptedRunAlive(livenessRun, pidAlive, pidStarts);
        const state = !pidAlive(run.pid) ? ' (ended)' : aliveNow ? '' : ' (ended: a later process holds the pid)';
        console.log(`SWARM adopt ${run.poolId ? `pooled ${run.accounts[0]} (${run.poolId})` : run.host ? `host ${run.accounts.join(',')}` : run.accounts[0]} pid ${run.pid}${state}`);
        if (run.poolId && aliveNow && !pools.has(run.poolId)) {
            let metaSource = '', metaStarted = run.poolStarted ?? run.started;
            try {
                const meta = JSON.parse(readFileSync(join(swarmPoolDir(root, run.poolId), 'meta.json'), 'utf8'));
                if (typeof meta?.source === 'string') metaSource = meta.source;
                if (Number.isFinite(meta?.startedAt)) metaStarted = meta.startedAt;
            } catch { /* missing meta drains safely */ }
            const slot: HostPoolSlot = {
                id: run.poolId,
                pid: run.pid,
                started: metaStarted,
                source: metaSource,
                launches: poolActiveCount(run.poolId),
                draining: !metaSource || metaSource !== startSource,
            };
            pools.set(run.poolId, slot);
            if (slot.draining) {
                try { sendPoolCommand(root, slot.id, { op: 'drain', id: `drain-adopt-${randomUUID().slice(0, 6)}` }); } catch { /* ignore */ }
            }
        }
        follow(key, run);
    }
    saveRuns();

    const start = (p: ParsedJob, accounts: string[]) => withSessionAdmission(accounts, root, () => {
        const job = p.job;
        const revision = missionSignature(job);
        const logName = p.host ? `host-${accounts[0]}.log` : `${accounts[0]}.log`, logPath = join(logDir, logName);
        rotateLog(logPath);
        const offset = existsSync(logPath) ? statSync(logPath).size : 0, out = openSync(logPath, 'a');
        const fingerprint = accounts.length === 1 && !p.host ? statusFingerprint(readAccountStatusData(root, accounts[0]!)?.data) : undefined;
        const baseline = accounts.length === 1 && job.activityId
            ? captureRunBaseline(root, accounts[0]!, LIVE_SERVER) ?? undefined
            : undefined;
        const usePool = canUseHostPool(p) && accounts.length === 1;
        let child: ReturnType<typeof spawnChild> | undefined;
        let poolSlot: HostPoolSlot | undefined;
        let poolAttached = false;
        let workRelease: string | undefined;
        let workEntries: string[] = [];
        try {
            const entries = workerEntries(job.script, job.args ?? [], root);
            workEntries = entries;
            workRelease = requestAsyncRelease(entries) ?? cachedReleaseFor(entries, root, { ttlMs: 5_000 });
            assertLease();
            writeSync(out, jobLogStart(job));
            const sharedBotEnv: Record<string, string> = {
                ...(job.env ?? {}),
                ...workerRouteServiceEnv(process.env, job.env),
                SWARM_LEASE_HOLDER: lease.holder,
                SWARM_MISSION_HASH: createHash('sha256').update(revision).digest('hex'),
                WORKER_RELEASE: workRelease,
                WORKER_ENTRY: entries.join(','),
                DEMO_OK: '1',
                BOT_ROLE: job.role ?? '',
                BOT_GOAL: job.goal ?? '',
                STANDING: job.standing ? '1' : '',
            };
            if (usePool) {
                const existing = selectHostPool(pools.values(), poolActiveCount, poolSlotAlive, startSource);
                poolSlot = existing ?? spawnHostPool(startSource);
                poolAttached = existing !== null;
                poolSlot.idleSince = undefined;
                poolSlot.launches++;
                sendPoolCommand(root, poolSlot.id, {
                    op: 'start',
                    id: `start-${accounts[0]}-${randomUUID().slice(0, 6)}`,
                    bot: accounts[0]!,
                    script: job.script,
                    args: job.args ?? [],
                    maxRestarts: job.maxRestarts ?? 20,
                    env: { ...sharedBotEnv, SWARM_BOTS: String(POOL_MAX_BOTS) },
                    logPath,
                });
            } else {
                const cmd = supervisorCommand(p, accounts);
                child = spawnChild(cmd[0]!, cmd.slice(1), {
                    cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, out],
                    env: leanBunEnv({
                        ...process.env, ...sharedBotEnv, ...botCountEnv(accounts),
                    }),
                });
            }
        } finally { closeSync(out); }
        const pid = poolSlot ? poolSlot.pid : child?.pid;
        if (!pid) throw Error('supervisor did not start');
        child?.unref();
        const run: Run = {
            pid, started: Date.now(), accounts, revision, host: p.host, log: logPath, offset,
            ...(poolSlot ? { poolId: poolSlot.id, poolStarted: poolSlot.started, poolAttached } : {}),
            ...(job.activityId ? { activityId: job.activityId } : {}),
            ...(job.outcomeActivityId ? { outcomeActivityId: job.outcomeActivityId } : {}),
            ...(job.isMultiStepChain ? { isMultiStepChain: true } : {}),
            ...(job.chainActivityIds ? { chainActivityIds: job.chainActivityIds } : {}),
            ...(job.marketItemId !== undefined ? { marketItemId: job.marketItemId } : {}),
            ...(job.marketVenue ? { marketVenue: job.marketVenue } : {}),
            ...(job.demandId ? { demandId: job.demandId } : {}),
            ...(workRelease ? { workerRelease: workRelease } : {}),
            ...(workEntries.length ? { workerEntries: workEntries } : {}),
            ...(baseline ? { baseline } : {}),
            ...(fingerprint ? { fingerprint } : {}),
            ...(job.locationRecovery ? { locationRecovery: true } : {}),
            label: job.outcomeActivityId ?? job.activityId ?? [job.script, ...(job.args ?? [])].join(' ').slice(0, 120),
            ...(brainDispatchedNow.has(accounts[0]!.toLowerCase())
                ? { brain: true, ...(job.maxRestarts !== undefined ? { finite: true } : {}) }
                : {}),
        };
        runs.set(p.key, run); saveRuns();
        console.log(`SWARM start ${poolSlot ? `pooled ${accounts[0]} (${poolSlot.id})` : p.host ? `host ${accounts.join(',')}` : accounts[0]} ${job.script} ${JSON.stringify(job.env ?? {})}`);
        follow(p.key, run, child);
    }, swarmStartAdmission(p.job));

    // The release a start of the job would pin (the run start's workRelease); undefined when its entries do not resolve.
    const asyncReleaseCache = new Map<string, { value: string; at: number }>();
    const asyncReleasePending = new Set<string>();
    const requestAsyncRelease = (entries: readonly string[]): string | undefined => {
        if (!entries.length) return undefined;
        const key = entries.join('\0');
        const hit = asyncReleaseCache.get(key);
        const nowMs = Date.now();
        if ((!hit || nowMs - hit.at >= 5_000) && !asyncReleasePending.has(key)) {
            asyncReleasePending.add(key);
            void cachedReleaseForAsync(entries, root, { ttlMs: 5_000 })
                .then((rel) => { asyncReleaseCache.set(key, { value: rel, at: Date.now() }); })
                .catch(() => { /* retry on next tick */ })
                .finally(() => { asyncReleasePending.delete(key); });
        }
        return hit?.value;
    };
    const tickReleaseCache = new Map<string, string | undefined>();
    const jobReleaseOf = (job: Job): string | undefined => {
        try {
            const entries = workerEntries(job.script, job.args ?? [], root);
            const key = entries.join('\0');
            if (tickReleaseCache.has(key)) return tickReleaseCache.get(key);
            const rel = requestAsyncRelease(entries);
            if (rel !== undefined) tickReleaseCache.set(key, rel);
            return rel;
        } catch { return undefined; }
    };
    const readPendingUpdateMark = pendingUpdateReader(root);
    const updateDrainOf = (pending: PendingUpdate | null, job: Job): string[] => {
        if (!pending) return [];
        try { return drainedFiles(pending, workerEntries(job.script, job.args ?? [], root), root); } catch { return []; }
    };
    let cachedPlan: { mtimeMs: number; size: number; data: Plan } | null = null;
    let cachedOwners: { file: string; mtimeMs: number; size: number; owners: Map<string, Owner> } | null = null;
    const prewarmedRecoveryPids = new Map<string, number>();
    const prewarmingRecoveryPids = new Set<string>();
    const orphanStartsLookup = (pids: readonly number[]): Map<number, number> | null => {
        const out = new Map<number, number>();
        const missing: number[] = [];
        for (const pid of pids) {
            const cached = orphanPidStarts.get(pid);
            if (cached !== undefined) out.set(pid, cached);
            else missing.push(pid);
        }
        if (missing.length > 0 && !orphanPidRefreshing) {
            orphanPidRefreshing = true;
            void refreshProcessStartsAsync(missing).then(table => {
                if (table) {
                    for (const [pid, at] of table) orphanPidStarts.set(pid, at);
                    for (const pid of missing) if (!table.has(pid)) orphanPidStarts.delete(pid);
                }
            }).catch(() => { /* retry next scan */ }).finally(() => { orphanPidRefreshing = false; });
        }
        return out.size > 0 ? out : null;
    };

    const tick = () => {
        const tickT0 = performance.now();
        let brainMs = 0, scanMs = 0, startMs = 0, writeMs = 0;
        tickReleaseCache.clear();
        if (!skipLock && !renewLease(lockFile)) {
            console.log('SWARM lost local controller lease; exiting to avoid split-brain');
            process.exit(2);
        }
        if (adopted.size && Date.now() - pidStartsAt >= 60_000) refreshPidStartsAsync();
        if (!renewInFlight && performance.now() >= renewAt && lease.allows()) {
            renewInFlight = true;
            void lease.renewAsync()
                .then(() => {
                    infraBreaker.recordSuccess('remote_git_claim');
                    renewAt = performance.now() + FLEET_LEASE_RENEW_MS;
                })
                .catch(error => {
                    // Decouple transient lease-renewal retries from bot-level remote_git_claim circuit backoff so
                    // controller lease renewal and fleet-agent sync are not starved; trip breaker only if lease is lost.
                    if (!lease.allows()) observeSwarmInfraFault(infraBreaker, error);
                    console.log('SWARM ' + String(error));
                    renewAt = performance.now() + (lease.allows() ? leaseRetryDelayMs(lease.consecutiveFailures) : FLEET_LEASE_RENEW_MS);
                })
                .finally(() => {
                    renewInFlight = false;
                });
        }
        // While a signal waits for the recovery logout, the swarm keeps its leases and starts nothing.
        if (signalStop.stopping) return;
        if (!lease.allows()) {
            const recovery = [...recoveryDispatch.activeList, ...heldRecoveryOwners(root)].map(rec => rec.account);
            const count = requestLeaseStops(runs.values(), recovery, account => {
                try { writeSwarmStop(stopFile(account), SWARM_STOP.lease); }
                catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') console.log('SWARM could not request lease-loss logout for ' + account);
                }
            }, cancelPooledBot);
            if (!count) { console.log('SWARM stopped (fleet controller lease unavailable)'); process.exit(2); }
            return;
        }
        const nowWall = Date.now();
        let plan: Plan;
        let planMtime = 0;
        try {
            const pst = statSync(planFile);
            planMtime = pst.mtimeMs;
            if (cachedPlan && nowWall - pst.mtimeMs > 1000 && cachedPlan.mtimeMs === pst.mtimeMs && cachedPlan.size === pst.size) {
                plan = cachedPlan.data;
            } else {
                plan = JSON.parse(readFileSync(planFile, 'utf8'));
                cachedPlan = { mtimeMs: pst.mtimeMs, size: pst.size, data: plan };
            }
        } catch (e) { console.log(`SWARM bad plan: ${String(e)}`); return; }
        holdsStamp = syncDeathHolds(holdsFile, holds, holdsStamp, nowWall);
        if (!Array.isArray(plan.jobs) || !Number.isFinite(plan.maxBots) || plan.maxBots < 1 || !Number.isFinite(plan.minFreeGB)) {
            console.log('SWARM bad plan shape'); return;
        }

        // Run Brain cycle on normal swarm controllers (local and cloud sides) to drain OperatorCommands,
        // publish FleetState, and plan autonomous jobs for accounts not governed by explicit hand jobs.
        const combinedJobs: Job[] = [...plan.jobs];
        const brainRecoveryRows: Record<string, unknown>[] = [];
        const brainDispatchedAccounts = new Set<string>();
        brainDispatchedNow = brainDispatchedAccounts;
        const brainModes = new Map<string, SelectedBrainDispatch['mode']>();
        const brainEnabled = !plan.boundedRecovery && !plan.boundedInspection;
        if (brainEnabled && hiscoreRefreshDue({ now: Date.now(), lastAt: hiscoreRefreshAt, running: hiscoreRefreshRunning })) {
            hiscoreRefreshAt = Date.now();
            hiscoreRefreshRunning = true;
            try {
                startHiscoreRefresh(root, () => { hiscoreRefreshRunning = false; });
            } catch (error) {
                // A log or spawn error before the child exists gives no exit event; the next interval tries again.
                hiscoreRefreshRunning = false;
                console.log(`SWARM hiscore refresh did not start: ${String(error).slice(0, 160)}`);
            }
        }
        const brainT0 = performance.now();
        if (brainEnabled) {
            try {
                const nowMs = Date.now();
                // Outcomes that the fleet agent queued (a trade with no route) go into this controller's classifier,
                // which owns outcome-state.json.
                if (!brainWorkerInFlight) {
                    const queued = drainWorkerOutcomeInbox(root, raw => {
                        recordWorkerOutcome({ root, catalog: getCatalog(), rateStore, classifier, domain: 'live', raw });
                    });
                    if (queued > 0) brainDirty = true;
                }
                const cmdDir = operatorCommandsDir(root);
                let hasPendingCommands = false;
                try {
                    hasPendingCommands = existsSync(cmdDir) && readdirSync(cmdDir).some(f => f.endsWith('.json'));
                } catch { /* ignore */ }

                if (!brainWorkerInFlight && brainCycleDue({
                    hasCached: lastBrainResult !== null,
                    dirty: brainDirty,
                    now: nowMs,
                    lastAt: lastBrainAt,
                    intervalMs: brainCycleMs,
                    hasPendingCommands,
                    planMtime,
                    lastPlanMtime: lastBrainPlanMtime,
                })) {
                    const activeAccounts: [string, AccountActiveJob][] = [];
                    for (const run of runs.values()) {
                        for (const acct of run.accounts) {
                            activeAccounts.push([acct.toLowerCase(), {
                                activityId: run.activityId ?? run.outcomeActivityId ?? 'hand:swarm',
                                demandId: run.demandId ?? 'hand:swarm',
                                startedAt: run.started,
                            }]);
                        }
                    }
                    const statusSnapshots: Record<string, BrainStatusSnapshot> = {};
                    if (tickStatusByLower) {
                        for (const [lower, hit] of tickStatusByLower) {
                            statusSnapshots[lower] = {
                                ageMs: hit.data?.server === LIVE_SERVER ? Math.max(0, nowMs - hit.mtimeMs) : Infinity,
                                startedAt: typeof hit.data?.startedAt === 'number' && Number.isFinite(hit.data.startedAt) ? hit.data.startedAt : undefined,
                                fingerprint: statusFingerprint(hit.data),
                            };
                        }
                    }
                    const req: BrainWorkerRequest = {
                        seq: ++brainWorkerSeq,
                        root,
                        side,
                        server: LIVE_SERVER,
                        maxBots: plan.maxBots,
                        now: nowMs,
                        planMtime,
                        brainCycleMs,
                        activeAccounts,
                        endedEntries: [...ended.entries()],
                        releasePauseStreaksEntries: [...releasePauseStreaks.entries()],
                        brainDropAtEntries: [...brainDropAt.entries()],
                        statusSnapshots,
                        prewarmedReleases: [...asyncReleaseCache].map(([k, v]) => [k, v.value]),
                        infraSnapshot: infraBreaker.snapshot(),
                    };

                    const ensureBrainWorker = (): Worker | null => {
                        if (brainWorker) return brainWorker;
                        try {
                            const w = new Worker(BRAIN_WORKER_HREF);
                            w.onmessage = (e: MessageEvent<BrainWorkerResponse>) => {
                                brainWorkerInFlight = false;
                                const msg = e.data;
                                if (msg?.ok && msg.result) {
                                    lastBrainResult = msg.result;
                                    lastBrainAt = msg.nowMs;
                                    lastBrainPlanMtime = msg.planMtime;
                                    brainDirty = false;
                                    for (const d of msg.clearedDeaths ?? []) clearDeath(d.account, d.death);
                                    for (const [k, at] of brainDropAt) if (msg.nowMs - at >= 2 * brainCycleMs) brainDropAt.delete(k);
                                    if (deferredOutcomeTasks.length > 0) {
                                        flushDeferredOutcomes(Boolean(msg.outcomeStateModified));
                                        brainDirty = true;
                                    } else if (msg.outcomeStateModified) {
                                        try { classifier.load(); } catch { /* ignore */ }
                                    }
                                } else {
                                    console.log(`SWARM brain cycle failed, last plan kept: ${msg?.error ?? 'unknown worker error'}`);
                                    flushDeferredOutcomes(false);
                                }
                            };
                            w.onerror = (err: ErrorEvent) => {
                                brainWorkerInFlight = false;
                                console.log(`SWARM brain worker error, respawning next cycle: ${err.message}`);
                                try { void w.terminate(); } catch { /* ignore */ }
                                if (brainWorker === w) brainWorker = null;
                                flushDeferredOutcomes(false);
                            };
                            brainWorker = w;
                            return w;
                        } catch {
                            return null;
                        }
                    };

                    const worker = ensureBrainWorker();
                    if (worker) {
                        brainWorkerInFlight = true;
                        try {
                            worker.postMessage(req);
                        } catch (postError) {
                            brainWorkerInFlight = false;
                            stopBrainWorker();
                            console.log(`SWARM brain worker post failed, last plan kept: ${String(postError)}`);
                        }
                    } else {
                        const endedLower = endedMapByLower(ended);
                        const heldPlan = (account: string, accountPlan: AccountPlan): string | undefined =>
                            endedLower.has(account.toLowerCase()) || accountPlan.steps[0]?.stepKind === 'recover'
                                ? brainPlanHold(brainJobFor(account, dispatchAccountPlan(accountPlan, { catalog: getCatalog() }), accountPlan.steps), ended, statusAge, statusStarted, Date.now(), jobReleaseOf, noOpHold, releasePauseWait, endedLower)
                                : undefined;
                        try {
                            const rawBrain = runBrainCycle({
                                root, side, server: LIVE_SERVER, maxBots: plan.maxBots,
                                catalog: getCatalog(), rateStore, classifier, infraBreaker,
                                activeAccounts: new Map(activeAccounts), persist: true, consumeCommands: true,
                                heldPlan, clearDeath, transferPartyHold,
                            });
                            lastBrainResult = trimBrainResult(rawBrain);
                            lastBrainAt = nowMs;
                            lastBrainPlanMtime = planMtime;
                            brainDirty = false;
                            for (const [k, at] of brainDropAt) if (nowMs - at >= 2 * brainCycleMs) brainDropAt.delete(k);
                        } catch (error) {
                            console.log(`SWARM brain cycle failed, last plan kept: ${String(error)}`);
                        }
                    }
                }

                const brainResult = lastBrainResult;
                if (brainResult) {
                    const handAccountSet = new Set(
                        plan.jobs.flatMap(j => j.accounts ?? (j.account ? [j.account] : [])).map(a => a.toLowerCase()),
                    );
                    for (const [acctName, dispatched] of Object.entries(brainResult.dispatchedPlans)) {
                        if (handAccountSet.has(acctName.toLowerCase())) continue;
                        const acctState = brainResult.world.accounts[acctName.toLowerCase()];
                        const accountSteps = brainResult.fleetPlan.accountPlans[acctName]?.steps ?? [];
                        const { selected, job: brainJob } = brainJobFor(acctName, dispatched, accountSteps, acctState?.role);
                        brainModes.set(acctName.toLowerCase(), selected.mode);
                        if (selected.mode === 'session_recovery') {
                            brainRecoveryRows.push({
                                account: acctName,
                                script: '',
                                role: acctState?.role,
                                goal: 'session recovery',
                                enabled: false,
                                repeat: false,
                                state: BRAIN_RECOVERY_WAIT,
                                since: null,
                            });
                            continue;
                        }
                        if (selected.mode === 'fleet_trade') {
                            brainRecoveryRows.push({
                                account: acctName,
                                script: '',
                                role: acctState?.role,
                                goal: dispatched.demandId ?? 'fleet trade',
                                enabled: false,
                                repeat: false,
                                state: 'waiting: fleet-agent trade',
                                since: null,
                            });
                            continue;
                        }
                        if (!brainJob) continue;
                        brainDispatchedAccounts.add(acctName.toLowerCase());
                        combinedJobs.push(brainJob);
                    }
                    for (const [acctName, acctPlan] of Object.entries(brainResult.fleetPlan.accountPlans)) {
                        if (handAccountSet.has(acctName.toLowerCase())) continue;
                        if (acctPlan.idleReason === 'recovery_budget_exhausted') {
                            const acctState = brainResult.world.accounts[acctName.toLowerCase()];
                            brainRecoveryRows.push({
                                account: acctName,
                                script: '',
                                role: acctState?.role,
                                goal: 'session recovery',
                                enabled: false,
                                repeat: false,
                                state: 'paused: recovery_budget_exhausted',
                                since: null,
                            });
                        }
                    }
                }
            } catch (error) {
                console.log(`SWARM brain cycle skipped: ${String(error)}`);
            }
        }
        brainMs = performance.now() - brainT0;

        const scanT0 = performance.now();
        const stopFlagsPresent = new Set<string>();
        for (const dir of [liveDir, prac]) {
            if (!existsSync(dir)) continue;
            try {
                for (const f of readdirSync(dir)) {
                    if (f.length > 5 && f.slice(0, 5).toLowerCase() === 'stop-') {
                        stopFlagsPresent.add(f.slice(5).toLowerCase());
                    }
                }
            } catch { /* unreadable */ }
        }
        const stopAll = stopFlagsPresent.has('swarm');
        const activeRecoveryAccounts = recoveryDispatch.activeList.map(r => r.account);
        inheritedRecoveries = heldRecoveryOwners(root, activeRecoveryAccounts, pidAlive, nowWall, orphanStartsLookup);
        if (shouldSwarmReload({
            root,
            startedAt,
            recoveryActive: activeRecoveryAccounts.length > 0 || inheritedRecoveries.length > 0,
            stopAll: stopAll || stopFlagsPresent.has('coordinator'),
        })) {
            saveRuns();
            cleanupOwner();
            try {
                const pid = respawnDaemon(root, swarmReloadArgs(root, planFile, watchId), join(logDir, `daemon-${Date.now()}.out.log`));
                if (!pid) throw Error('successor pid unavailable');
                console.log(`SWARM reload after live-update: successor pid ${pid}`);
                process.exit(0);
            } catch (err) {
                console.log(`SWARM reload respawn failed: ${String(err)}`);
                process.exit(2);
            }
        }
        if (stopAll) {
            for (const rec of recoveryDispatch.activeList) {
                writeSwarmStop(stopFile(rec.account), SWARM_STOP.recovery);
                stopFlagsPresent.add(rec.account.toLowerCase());
            }
            for (const held of inheritedRecoveries) {
                writeSwarmStop(stopFile(held.account), SWARM_STOP.inherited);
                stopFlagsPresent.add(held.account.toLowerCase());
            }
        }
        const planned: ParsedJob[] = [];
        const parsedByRow: (ParsedJob | { error: string })[] = new Array(combinedJobs.length);
        for (let i = 0; i < combinedJobs.length; i++) {
            const j = combinedJobs[i]!;
            if (isReservation(j)) {
                parsedByRow[i] = { error: '' };
                continue;
            }
            const p = parseJob(j);
            parsedByRow[i] = p;
            if (!('error' in p)) planned.push(p);
        }
        const jobSignatures = new Map<ParsedJob, string>();
        for (const p of planned) jobSignatures.set(p, missionSignature(p.job));
        const accountEnabled = enabledByAccount(planned);

        if (Date.now() - orphanScanAt >= 60_000) {
            orphanScanAt = Date.now();
            for (const r of releaseExpiredRecoveryLeases(root, activeRecoveryAccounts)) {
                if (leaseRefusals.get(r.account) !== r.reason) console.log(`SWARM recovery lease ${r.account}: ${r.reason}`);
                if (r.released) leaseRefusals.delete(r.account); else leaseRefusals.set(r.account, r.reason);
            }
            const busy = [...runs.values()].flatMap(r => r.accounts).concat(inheritedRecoveries.map(r => r.account), activeRecoveryAccounts);
            // Each account's receipts sit under the server of its login (session-admission.ts liveAccountServer).
            const servers = new Map<string, string>();
            const serverOf = (a: string) => servers.get(a) ?? servers.set(a, liveAccountServer(a, root)).get(a)!;
            const producer = (a: string, id: string) => {
                const receipt = listAttempts(a, serverOf(a), { base: root }).find(x => x.attemptId === id)?.receipt;
                return receipt ? { pid: receipt.owner.pid, createdAt: receipt.createdAt, updatedAt: receipt.updatedAt } : undefined;
            };
            const accounts = planned.flatMap(p => p.accounts).concat(
                lifecycleReadRoots(root).flatMap(lcRoot => lifecycleAccounts(join(lcRoot, 'live', LIVE_SERVER))),
            );
            const dropRetries = droppedSessionRetries(planned), retriesDropped = (a: string) => dropRetries.has(a.toLowerCase());
            const nowOrphan = Date.now();
            const proofOf = (a: string) => readLogoutProof(a, serverOf(a), { base: root });
            const settledBelow = (a: string) => sessionBelowDeadPreConnects(a, serverOf(a), { base: root }, pidAlive, nowOrphan);
            const reclaimableIronman = (a: string): string | null => {
                let status: any = null;
                try { status = readAdmissionStatus(a, root, nowOrphan); } catch { return null; }
                return deadProtectedIronmanSession(
                    a, serverOf(a), resolveLifecycleRoot(a, serverOf(a), root), status, pidAlive, nowOrphan,
                )?.attemptId ?? null;
            };
            for (const [a, reason] of orphanedSessionEnds(accounts, ended, busy, proofOf, producer, pidAlive, orphanStartsLookup, retriesDropped, settledBelow, reclaimableIronman)) {
                ended.set(a, { at: Date.now(), reason });
                console.log(`SWARM end ${a} ${reason}`);
            }
            const resolved = resolvedOrphanEnds(ended, busy, proofOf, nowOrphan, retriesDropped, settledBelow, reclaimableIronman);
            for (const r of resolved) {
                ended.delete(r.account);
                console.log(`SWARM end ${r.account} cleared: ${r.reason}; ${r.dropped ? 'the server dropped' : 'logout confirmed for'} attempt ${r.confirmed}`);
            }
            if (resolved.length) persistEnded(deathsFile, ended);
        }

        const droppedRuns = new Set<string>();
        for (const [key, r] of runs) if (r.brain && !overlappingRun(planned, r.accounts)) droppedRuns.add(key);
        countBrainDrops(brainDrops, droppedRuns, lastBrainAt);
        const handAccounts = new Set(plan.jobs.flatMap(j => j.accounts ?? (j.account ? [j.account] : [])).map(a => a.toLowerCase()));
        const brainIdle = (a: string): string | undefined => {
            const plans = lastBrainResult?.fleetPlan.accountPlans ?? {}, lower = a.toLowerCase();
            return (plans[a] ?? Object.entries(plans).find(([n]) => n.toLowerCase() === lower)?.[1])?.idleReason;
        };
        for (const [key, r] of runs) {
            if (!overlappingRun(planned, r.accounts) || stopAll) {
                const kept = stopAll ? undefined : brainDropKeep({
                    run: r, now: Date.now(), dropCycles: brainDrops.get(key)?.cycles ?? 0, stopAll,
                    brainActive: brainEnabled && lastBrainResult !== null,
                    handAccount: a => handAccounts.has(a.toLowerCase()),
                    held: a => holds.some(h => h.account.toLowerCase() === a.toLowerCase() && !h.restored),
                    ended: a => { const end = endedMapByLower(ended).get(a.toLowerCase())?.[1]; return !!end && end.at >= r.started; },
                    replacement: a => brainModes.get(a.toLowerCase()),
                    idleReason: brainIdle,
                    ...(lastBrainResult ? { ownJobOpen: (a: string) => brainJobOpen(lastBrainResult!, r, a, Date.now()) } : {}),
                });
                if (kept) {
                    for (const a of r.accounts) {
                        brainRecoveryRows.push({
                            account: a, script: '', goal: r.demandId ?? r.activityId, enabled: true, repeat: !r.finite,
                            state: `running; brain plan dropped it, kept: ${kept}`, since: r.started,
                        });
                    }
                    continue;
                }
                for (const a of r.accounts) {
                    if (r.brain && !stopAll && !existsSync(stopFile(a))) {
                        const mode = brainModes.get(a.toLowerCase());
                        console.log(`SWARM drop ${a} ${mode && mode !== 'none' ? mode : brainIdle(a) ?? 'no brain plan'} after ${Math.round((Date.now() - r.started) / 1000)}s`);
                        if (mode !== 'fleet_trade') brainDropAt.set(a.toLowerCase(), Date.now());
                    }
                    writeSwarmStop(stopFile(a), SWARM_STOP.removed);
                    cancelPooledBot(r, a);
                    stopFlagsPresent.add(a.toLowerCase());
                }
            }
        }
        const statusEntries = readAllStatusEntries(root);
        const statuses = statusEntries.statuses;
        tickStatusByLower = statusEntries.byLower;
        try {
        let endStateOk = inheritedRecoveries.every(r => r.source === process.env.WORKER_RELEASE);
        const repairFileSet = new Set<string>([repairFile]);
        if (existsSync(repairSlotsDir)) {
            try {
                for (const f of readdirSync(repairSlotsDir)) {
                    if (f.endsWith('.json')) repairFileSet.add(join(repairSlotsDir, f));
                    else if (f.endsWith('.json.processing')) repairFileSet.add(join(repairSlotsDir, f.slice(0, -'.processing'.length)));
                }
            } catch { /* ignore unreadable slot dir */ }
        }
        const repairFilesToDrain = [...repairFileSet];
        let recoveryDispatchedThisTick = 0;
        try {
            const drainedRepairs: { claimedRepair: string; raw: string; request: any; warmKey?: string }[] = [];
            const batchPrewarm: { taskPid: number; runId: string; warmKey: string }[] = [];
            const nowWarm = Date.now();
            for (const reqFile of repairFilesToDrain) {
                const claimedRepair = `${reqFile}.processing`;
                if (!existsSync(claimedRepair) && existsSync(reqFile)) renameSync(reqFile, claimedRepair);
                if (!existsSync(claimedRepair)) continue;
                const raw = readFileSync(claimedRepair, 'utf8');
                let request: any;
                try { request = JSON.parse(raw); } catch { /* retained in the receipt */ }
                let warmKey: string | undefined;
                if (process.platform === 'win32' && request?.kind === 'session-recovery' && typeof request.runId === 'string' && request.runId) {
                    let taskPid = 0;
                    try {
                        const taskOwner = JSON.parse(readFileSync(join(liveDir, 'fleet-runs', request.runId, 'owner.json'), 'utf8'));
                        if (Number.isSafeInteger(taskOwner?.pid) && taskOwner.pid > 0) taskPid = taskOwner.pid;
                    } catch { /* let permit authority handle missing owner */ }
                    if (taskPid > 0) {
                        warmKey = `${process.pid}:${taskPid}:${request.runId}`;
                        const warmAt = prewarmedRecoveryPids.get(warmKey) ?? 0;
                        if (nowWarm - warmAt >= 6_000) {
                            if (!prewarmingRecoveryPids.has(warmKey)) {
                                prewarmingRecoveryPids.add(warmKey);
                                batchPrewarm.push({ taskPid, runId: request.runId, warmKey });
                            }
                        }
                    }
                }
                drainedRepairs.push({ claimedRepair, raw, request, ...(warmKey ? { warmKey } : {}) });
            }
            if (batchPrewarm.length > 0) {
                const uniquePids = [process.pid, ...new Set(batchPrewarm.map(b => b.taskPid))];
                void processInfoBatchAsync(uniquePids)
                    .then(() => Promise.all([
                        processMatchesRecentAsync(process.pid, nonce),
                        ...batchPrewarm.map(b => processMatchesRecentAsync(b.taskPid, b.runId)),
                    ]))
                    .then(() => {
                        const doneAt = Date.now();
                        for (const b of batchPrewarm) prewarmedRecoveryPids.set(b.warmKey, doneAt);
                    })
                    .catch(() => {
                        const doneAt = Date.now();
                        for (const b of batchPrewarm) prewarmedRecoveryPids.set(b.warmKey, doneAt);
                    })
                    .finally(() => {
                        for (const b of batchPrewarm) prewarmingRecoveryPids.delete(b.warmKey);
                    });
            }
            for (const { claimedRepair, raw, request, warmKey } of drainedRepairs) {
                let result = { changed: false, reason: 'invalid repair JSON' };
                if (request?.kind === 'session-recovery') {
                    if (recoveryDispatchedThisTick >= MAX_RECOVERY_DISPATCHES_PER_TICK) continue;
                    if (warmKey && Date.now() - (prewarmedRecoveryPids.get(warmKey) ?? 0) >= 6_000) {
                        continue;
                    }
                    // Refresh swarm-state.json right before permit issuance/child spawn so a slow brain cycle cannot
                    // age the controller heartbeat past FLEET_HEARTBEAT_MAX_MS before the recovery child reads it.
                    refreshSwarmHeartbeat();
                    const beforeActive = recoveryDispatch.activeList.length;
                    recoveryDispatch.handle(raw, _req => {
                        assertLease();
                        const active = [...runs.values()].flatMap(r => r.accounts).concat(
                            recoveryDispatch.activeList.map(r => r.account),
                            activeExternalLive(statuses, [], Date.now()),
                        );
                        admitRecovery({
                            account: request.account, active, running: botsRunning(),
                            external: activeExternalLive(statuses, [...runs.values()].flatMap(r => r.accounts).concat(
                                recoveryDispatch.activeList.map(r => r.account),
                                inheritedRecoveries.map(r => r.account),
                            ), Date.now()).length,
                            pending: pendingCount(), freeGB: freemem() / 2 ** 30, minFreeGB: plan.minFreeGB, maxBots: plan.maxBots,
                        });
                    }, claimedRepair);
                    if (recoveryDispatch.activeList.length > beforeActive) recoveryDispatchedThisTick++;
                    continue;
                }
                if (!recoveryDispatch.handle(raw, _req => {
                    assertLease();
                    const active = [...runs.values()].flatMap(r => r.accounts).concat(
                        recoveryDispatch.activeList.map(r => r.account),
                        activeExternalLive(statuses, [], Date.now()),
                    );
                    admitRecovery({
                        account: request.account, active, running: botsRunning(),
                        external: activeExternalLive(statuses, [...runs.values()].flatMap(r => r.accounts).concat(
                            recoveryDispatch.activeList.map(r => r.account),
                            inheritedRecoveries.map(r => r.account),
                        ), Date.now()).length,
                        pending: pendingCount(), freeGB: freemem() / 2 ** 30, minFreeGB: plan.minFreeGB, maxBots: plan.maxBots,
                    });
                }, claimedRepair)) {
                    const before = new Map(ended), holdsBefore = structuredClone(holds);
                    const active = [...runs.values()].flatMap(r => r.accounts).concat(activeExternalLive(statuses, [], Date.now()));
                    const proofs: RepairProofs = {
                        ...defaultRepairProofs,
                        status: a => statusHit(a)?.data,
                        statusSha256: a => {
                            const hit = readAccountStatus(root, a);
                            return hit ? createHash('sha256').update(hit.raw).digest('hex') : undefined;
                        },
                    };
                    if (request) {
                        result = request.kind === 'script-qualified' ? applyScriptQualification(request, holds, active, proofs)
                            : request.kind === 'kit-restored' ? applyKitRestored(request, holds, active, proofs)
                            : applyEndRepair(request, ended, active, proofs, holds);
                    }
                    if (result.changed) {
                        try { persistHolds(holdsFile, holds); persistEnded(deathsFile, ended); }
                        catch (e) {
                            Map.prototype.clear.call(ended);
                            for (const [name, end] of before) Map.prototype.set.call(ended, name, end);
                            holds.splice(0, holds.length, ...holdsBefore);
                            try { persistHolds(holdsFile, holds); } catch { /* retain original */ }
                            throw e;
                        }
                    }
                    appendFileSync(`${repairFile}.results.jsonl`, JSON.stringify({ at: Date.now(), raw, result }) + '\n');
                    rmSync(claimedRepair);
                    console.log(`SWARM repair ${request?.account ?? '?'}: ${result.reason}`);
                }
            }
        } catch (e) { endStateOk = false; console.log(`SWARM repair unavailable; new starts paused: ${String(e)}`); }

        let cachedExternalCount: number | null = null;
        const externalCount = () => {
            if (cachedExternalCount === null) {
                const known: string[] = [];
                for (const r of runs.values()) for (const a of r.accounts) known.push(a);
                for (const rec of recoveryDispatch.activeList) known.push(rec.account);
                for (const r of inheritedRecoveries) known.push(r.account);
                cachedExternalCount = activeExternalLive(statuses, known, Date.now()).length;
            }
            return cachedExternalCount;
        };
        const startedAccounts: string[] = [];
        for (const r of runs.values()) for (const a of r.accounts) startedAccounts.push(a);
        const nowForSlot = Date.now();
        let anySlotLeaseHeld = recoveryLeaseHeld(`${repairFile}.lease`, nowForSlot, pidAlive, orphanStartsLookup);
        if (!anySlotLeaseHeld && existsSync(repairSlotsDir)) {
            try {
                for (const f of readdirSync(repairSlotsDir)) {
                    if (f.endsWith('.json.lease') && recoveryLeaseHeld(join(repairSlotsDir, f), nowForSlot, pidAlive, orphanStartsLookup)) {
                        anySlotLeaseHeld = true;
                        break;
                    }
                }
            } catch { /* ignore */ }
        }
        heldSlot = recoverySlot(heldSlot, {
            leaseHeld: anySlotLeaseHeld,
            recovering: recoveryDispatch.active?.account,
            started: startedAccounts,
            now: nowForSlot,
        });
        const state: Record<string, unknown>[] = [...brainRecoveryRows];
        let owners: Map<string, Owner>;
        try {
            const ownersPath = join(FLEET_DIR(), 'owners.json');
            if (existsSync(ownersPath)) {
                const ost = statSync(ownersPath);
                if (cachedOwners && cachedOwners.file === ownersPath && Date.now() - ost.mtimeMs > 1000 && cachedOwners.mtimeMs === ost.mtimeMs && cachedOwners.size === ost.size) {
                    owners = cachedOwners.owners;
                } else {
                    owners = loadOwners(ownersPath);
                    cachedOwners = { file: ownersPath, mtimeMs: ost.mtimeMs, size: ost.size, owners };
                }
            } else {
                owners = new Map();
            }
        } catch (e) { console.log(`SWARM owners unreadable; new starts paused: ${String(e)}`); return; }

        let endedByLower = endedMapByLower(ended);
        const buildLocked = existsSync(join(liveDir, 'build-lock.json'));
        const pendingUpdate = readPendingUpdateMark();
        // Prune dead pools and drain pools on live update, stop-swarm, launch cap, or halfway through idle timeout.
        for (const [id, pool] of [...pools]) {
            if (!poolSlotAlive(pool)) { pools.delete(id); continue; }
            const idleExpired = poolIdleExpired(pool, poolActiveCount(id), nowWall);
            if (pendingUpdate || stopAll || pool.launches >= POOL_MAX_LAUNCHES || idleExpired) drainPool(pool);
        }
        if (poolExited.size > 0) {
            for (const id of [...poolExited]) {
                if (!pools.has(id) && poolActiveCount(id) === 0) poolExited.delete(id);
            }
        }
        if (pendingUpdate) {
            const drainRuns: DrainRun[] = [...runs].map(([key, run]) => {
                const p = planned.find(x => x.key === key);
                return {
                    accounts: run.accounts, host: !!run.host, standing: !!p?.job.standing,
                    trade: !!p && /(?:^|\/)aio-logistics\.ts$/.test(p.job.script), drained: p ? updateDrainOf(pendingUpdate, p.job) : [],
                    ironman: !!p && ironmanJobAccount(p.job) !== null,
                };
            });
            const busyRecovery = [...recoveryDispatch.activeList.map(r => r.account), ...inheritedRecoveries.map(r => r.account)];
            for (const a of drainStopAccounts(pendingUpdate, Date.now(), drainRuns, busyRecovery)) {
                if (hasStopFile(a, root)) continue;
                writeSwarmStop(stopFile(a), SWARM_STOP.drain);
                const ownerRun = overlappingRun(runs.values(), [a]);
                if (ownerRun) cancelPooledBot(ownerRun, a);
                console.log(`SWARM drain stop ${a}: the live update to ${pendingUpdate.target.slice(0, 10)} has waited ${Math.round((Date.now() - (pendingUpdate.since ?? pendingUpdate.at)) / 60_000)} min`);
            }
        }
        for (const a of clearDrainStops([liveDir, prac], new Set([...runs.values()].flatMap(r => r.accounts.map(n => n.toLowerCase()))))) {
            console.log(`SWARM drain stop cleared ${a}: its run has ended`);
        }
        scanMs = performance.now() - scanT0;

        const startT0 = performance.now();
        let startsThisTick = 0;
        // The partners that the enabled Iron Man live-runner jobs name: the swarm starts no job on them.
        const ironPartners = ironmanPartners(plan);
        for (let rowIdx = 0; rowIdx < combinedJobs.length; rowIdx++) {
            const raw = combinedJobs[rowIdx]!;
            if (isReservation(raw)) {
                state.push({ account: raw.account, script: '', role: raw.role, goal: raw.goal, enabled: false, repeat: false, note: raw.note, state: 'reserved', since: null });
                continue;
            }
            const p = parsedByRow[rowIdx]!;
            if ('error' in p) {
                state.push({ account: raw.account ?? (raw.accounts ?? []).join('+'), script: raw.script, enabled: raw.enabled, state: `bad job: ${p.error}` });
                continue;
            }
            const job = p.job;
            const jobSig = jobSignatures.get(p) ?? missionSignature(job);
            const foreign = otherSideAccount(p.accounts, side, owners);
            if (foreign) {
                state.push({ account: raw.account ?? p.accounts.join('+'), script: raw.script, enabled: raw.enabled, state: `other side: ${foreign.account} belongs to ${foreign.side}` });
                continue;
            }
            if (!job.standing && buildLocked) {
                state.push({ account: raw.account, accounts: raw.accounts, script: raw.script, standing: false, state: 'waiting: release build owns runtime build' });
                continue;
            }
            for (const a of p.accounts) observeEnabled([a], accountEnabled.get(a.toLowerCase()) === true, previousEnabled, pendingResume);
            if (stopAll) {
                for (const a of p.accounts) {
                    writeSwarmStop(stopFile(a), SWARM_STOP.all);
                    stopFlagsPresent.add(a.toLowerCase());
                }
            }
            const r = overlappingRun(runs.values(), p.accounts);
            if (!stopAll && endStateOk && applyResume(p.accounts, !!r, ended, pendingResume, a => {
                if (clearAccountSwarmStops(a, root) && !hasStopFile(a, root)) stopFlagsPresent.delete(a.toLowerCase());
            }, endedByLower)) {
                endedByLower = endedMapByLower(ended);
                persistEnded(deathsFile, ended);
            }
            const st: Record<string, string> = {};
            if (r && foreignRun(planned, p, r, jobSignatures) && !stopAll) {
                for (const a of p.accounts) st[a] = 'waiting: another job of this account is running';
            } else if (r) {
                Object.assign(st, runningJobState(p, r, ended, pendingResume, stopAll, stopFile));
                if (r.poolId && (!p.job.enabled || stopAll)) {
                    for (const a of p.accounts) if (st[a] === 'stopping') cancelPooledBot(r, a);
                }
            } else if (!job.enabled || stopAll) {
                for (const a of p.accounts) st[a] = 'disabled';
            } else if (!endStateOk) {
                for (const a of p.accounts) st[a] = 'paused: repair or source ownership unresolved';
            } else {
                if (job.standing) {
                    for (const a of p.accounts) {
                        const hit = endedByLower.get(a.toLowerCase()), key = hit?.[0], end = hit?.[1];
                        if (!end) continue;
                        const s = statusHit(a)?.data;
                        if (!standingEndRetryable(end, job, jobSig, s?.result)) continue;
                        let settled = false;
                        try { const lp = readLogoutProof(a, liveAccountServer(a, root), { base: root }); settled = lp.state === 'confirmed' && Date.now() - lp.loggedOutAt >= 120_000; } catch { /* ignore */ }
                        if (!standingRetryDue(s, settled, Date.now())) continue;
                        ended.delete(key!);
                        endedByLower.delete(a.toLowerCase());
                        for (let i = holds.length - 1; i >= 0; i--) if (holds[i]!.account.toLowerCase() === a.toLowerCase()) holds.splice(i, 1);
                        persistEnded(deathsFile, ended); persistHolds(holdsFile, holds);
                        console.log(`SWARM standing retry ${a} after ${end.reason}`);
                    }
                }
                if (!job.standing && isLiveIronmanScript(job.script)) {
                    const steps = liveRepairSteps({
                        accounts: p.accounts, end: a => endedByLower.get(a.toLowerCase())?.[1], now: Date.now(),
                        stopFile: a => liveStopFile(a, ironPartners, n => stopFlagsPresent.has(n.toLowerCase()) || hasStopFile(n, root)),
                        logout: a => liveRepairLogoutOf(a, {
                            serverOf: acc => liveAccountServer(acc, root), fallback: LIVE_SERVER, read: (acc, server) => readLogoutProof(acc, server, { base: root }),
                            below: (acc, server) => sessionBelowDeadPreConnects(acc, server, { base: root }, pidAlive, Date.now()),
                        }),
                        neverLoggedIn: a => !statusHit(a),
                    });
                    for (const { account: a, step } of steps) {
                        const hit = endedByLower.get(a.toLowerCase()), key = hit![0], end = hit![1];
                        if (step.act === 'hold') {
                            // A failed stage holds across release changes until a new repair mark (ironman-accounts.ts).
                            const verdict = failedStageVerdict(end.repair, job.args ?? [], revisionArgs(end.revision));
                            const why = verdict?.act === 'resume' ? `resumes: ${RETRY_REPEAT_FLAG} ${verdict.mark} marks the repair`
                                : verdict ? verdict.why : step.why;
                            const note = `${a.toLowerCase()}@${end.at}:${why}`;
                            if (!liveRepairHoldsLogged.has(note)) {
                                liveRepairHoldsLogged.add(note);
                                console.log(`SWARM live repair ${verdict?.act === 'resume' ? 'resume' : 'hold'} ${a} after ${end.reason}: ${why}`);
                            }
                            continue;
                        }
                        if (step.act !== 'retry') continue;
                        liveRepairAttempts.set(a.toLowerCase(), step.attempt);
                        ended.delete(key);
                        endedByLower.delete(a.toLowerCase());
                        persistEnded(deathsFile, ended);
                        console.log(`SWARM live repair retry ${a} ${end.repair!.kind} ${step.attempt}/${LIVE_REPAIR_MAX_ATTEMPTS} after ${end.reason}`);
                    }
                    for (const a of p.accounts) {
                        const end = endedByLower.get(a.toLowerCase())?.[1];
                        if (!end?.readyStop || !/^done\b/.test(end.reason)) continue;
                        const ready = readyRowNow(end.readyStop.row), note = `${a.toLowerCase()}@${end.at}:${ready}`;
                        if (readyStopsLogged.has(note)) continue;
                        readyStopsLogged.add(note);
                        console.log(ready
                            ? `SWARM ready stop resume ${a}: row ${end.readyStop.row} is in the ready list; the run starts at ${end.readyStop.stage}`
                            : `SWARM ready stop ${a} before ${end.readyStop.stage}: waiting offline until row ${end.readyStop.row} is in the ready list`);
                    }
                }
                if (!stopAll) {
                    for (const a of p.accounts) {
                        const lower = a.toLowerCase();
                        if (brainDispatchedAccounts.has(lower) && stopFlagsPresent.has(lower)) {
                            if (clearAccountAutoStops(a, root) && !hasStopFile(a, root)) stopFlagsPresent.delete(lower);
                        }
                    }
                }
                const jobRelease = needsReleaseCheck(p.accounts, endedByLower, jobSig, a => brainDispatchedAccounts.has(a.toLowerCase()))
                    ? jobReleaseOf(job)
                    : undefined;
                const { start: go, blocked } = completeJobCandidates(p, demandCandidates(holdCandidates(
                    startable(
                        p.accounts,
                        job.repeat,
                        ended,
                        statusAge,
                        statusStarted,
                        jobSig,
                        a => stopFlagsPresent.has(a.toLowerCase()),
                        a => brainDispatchedAccounts.has(a.toLowerCase()),
                        jobRelease,
                        releasePauseWait,
                        a => noOpHold(a, jobSig),
                        readyRowNow,
                    ),
                    job.script, holds, a => ironPartners.get(a.toLowerCase()),
                ), () =>
                    job.whenFoodLowFrom !== undefined && !foodSupplyDemand(job, statuses)
                        ? 'waiting offline: no fresh low-food farm or dated source food stock'
                        : job.whenCargoFrom && !courierDeliveryWaiting(job.whenCargoFrom, job.demandNear, combinedJobs) && !ownedPayoutWaiting(statuses, job.demandNear)
                          ? 'waiting offline: no nearby owned cargo or payout'
                          : null));
                Object.assign(st, blocked);
                const drained = go.length > 0 && !job.standing ? updateDrainOf(pendingUpdate, job) : [];
                if (drained.length > 0) {
                    for (const a of go) st[a] = `waiting: live update to ${pendingUpdate!.target.slice(0, 10)} drains ${drained.slice(0, 2).join(', ')}${drained.length > 2 ? ` and ${drained.length - 2} more` : ''}`;
                } else if (go.length > 0) {
                    const proxyCheck = infraBreaker.canProceed('proxy');
                    const drainCheck = infraBreaker.canProceed('server_drain');
                    const infraCheck = !proxyCheck.allowed ? proxyCheck : drainCheck;
                    if (!infraCheck.allowed) {
                        for (const a of go) st[a] = `waiting: infra circuit backoff (${infraCheck.kind})`;
                    } else {
                        const held = recoverySlotReserve(heldSlot, { recovering: recoveryDispatch.activeList.length > 0, accounts: p.accounts, now: Date.now() });
                        const attachingToPool = canUseHostPool(p) && go.length === 1
                            && selectHostPool(pools.values(), poolActiveCount, poolSlotAlive, startSource) !== null;
                        const pStats = pendingStats();
                        const admission = admissionDecision({
                            running: botsRunning(), external: externalCount(), starting: go.length + held,
                            startingReserve: startReserve(p, go.length, attachingToPool),
                            pending: pStats.pendingStartupUnits, pendingReserveMB: pStats.pendingReserveMB,
                            freeGB: freemem() / 2 ** 30, minFreeGB: plan.minFreeGB, maxBots: plan.maxBots,
                        });
                        if (!admission.allowed) {
                            for (const a of go) {
                                st[a] = admission.reason === 'maxBots'
                                    ? 'waiting: maxBots'
                                    : `waiting: projected ${admission.projectedFreeGB.toFixed(1)} GB free after ${admission.reserveGB} GB startup reserve < ${admission.floorGB} GB floor`;
                            }
                        } else if (!burstStartAllowed(startsThisTick)) {
                            for (const a of go) st[a] = 'waiting: start stagger';
                        } else if (jobReleaseOf(job) === undefined) {
                            for (const a of go) st[a] = 'waiting: resolving worker release';
                        } else {
                            try {
                                start(p, go);
                                startsThisTick += go.length;
                                cachedExternalCount = null;
                                infraBreaker.recordSuccess('proxy');
                                infraBreaker.recordSuccess('server_drain');
                                for (const a of go) st[a] = 'starting';
                            } catch (e) {
                                observeSwarmStartFailure(infraBreaker, e);
                                for (const a of go) st[a] = `paused: ${String(e)}`;
                            }
                        }
                    }
                }
            }
            const run = runs.get(p.key);
            for (const a of p.accounts) {
                const endedEntry = endedByLower.get(a.toLowerCase())?.[1];
                state.push({
                    account: a, script: job.script, role: job.role, goal: job.goal, enabled: job.enabled, repeat: !!job.repeat, note: job.note,
                    ...(p.host ? { host: p.key } : {}), state: st[a],
                    since: (run && run.accounts.some(n => n.toLowerCase() === a.toLowerCase()) ? run.started : undefined) ?? endedEntry?.at ?? null,
                });
            }
        }
        startMs = performance.now() - startT0;

        const writeT0 = performance.now();
        const pending = pendingStats();
        const infraStatus = infraBreaker.canProceed();
        writeSwarmState({
            controllerPid: process.pid, release: process.env.WORKER_RELEASE, freeGB: freemem() / 2 ** 30,
            running: botsRunning(), recovery: recoveryDispatch.active ?? null, activeRecoveries: recoveryDispatch.activeList,
            recoverySlot: heldSlot.until > Date.now() ? heldSlot : null,
            inheritedRecoveries, externalRunning: externalCount(),
            pendingStartup: pending.pendingStartupUnits,
            pendingStarts: pending.pendingStarts,
            pendingReserveGB: pending.pendingReserveGB,
            minFreeGB: Math.max(FREE_FLOOR_GB, plan.minFreeGB), maxBots: plan.maxBots,
            infraBreaker: infraStatus,
            tickStats: tickProfiler.summary(),
            jobs: state,
        });
        writeMs = performance.now() - writeT0;
        const totalMs = performance.now() - tickT0;
        const tickSample = tickProfiler.record({ totalMs, brainMs, scanMs, startMs, writeMs });
        if (tickSample.slow) {
            console.log(`SWARM tick slow totalMs=${Math.round(totalMs)} brainMs=${Math.round(brainMs)} scanMs=${Math.round(scanMs)} startMs=${Math.round(startMs)} writeMs=${Math.round(writeMs)}`);
        }
        if (tickSample.summaryLine) console.log(tickSample.summaryLine);
        if (stopAll && runs.size === 0 && recoveryDispatch.activeList.length === 0 && !inheritedRecoveries.length) {
            stopBrainWorker();
            console.log('SWARM stopped (stop-swarm)');
            process.exit(0);
        }
        } finally {
            tickStatusByLower = null;
        }
    };

    // Publish an initial controller heartbeat before the cold first tick so recovery children and status readers
    // observe the new controllerPid and fresh timestamp immediately during startup.
    try {
        writeSwarmState({
            controllerPid: process.pid, release: process.env.WORKER_RELEASE, freeGB: freemem() / 2 ** 30,
            running: botsRunning(), recovery: null, activeRecoveries: [], recoverySlot: null,
            inheritedRecoveries: [], externalRunning: 0, pendingStartup: 0, pendingStarts: 0, pendingReserveGB: 0,
            minFreeGB: FREE_FLOOR_GB, maxBots: 0, infraBreaker: infraBreaker.canProceed(),
            tickStats: tickProfiler.summary(), jobs: [],
        });
    } catch { /* first tick will rewrite */ }
    console.log(`SWARM plan ${planFile}`);
    tick();
    setInterval(tick, 2000);
}

if (import.meta.main) {
    await runSwarmCli(process.argv.slice(2));
}

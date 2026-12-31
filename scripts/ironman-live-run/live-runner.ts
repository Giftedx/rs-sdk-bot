// Runs the strict Ironman live stages in order for one account and partner, prewarms route searches via
// route-service + route-prewarm, shares one continuous session across safe consecutive single-session rows,
// watches each stage for anomalies, and records a stage receipt (stage-receipt.ts) for each stage.

import { accountServer, fetchIronmanStatus, ironmanStatusUrl, ironmanVerdict, type IronmanStatus } from '../../packages/core/src/ironman-status';
import { ironmanShopLedgerPath, writeIronmanShopSaving } from '../../packages/workers/src/market/ironman-shop-guard';
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import { IRONMAN_RUN_ACCOUNT_ENV, retryRepeatMark } from '../../packages/core/src/ironman-accounts';
import { droppedSessionAt, readLogoutProof } from '../../packages/core/src/session-lifecycle';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants as osConstants, freemem, setPriority } from 'node:os';
import { join, relative, resolve } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerOf, releaseCheckPauseMs, setSessionLog, warmStaticBotTables } from '../../packages/core/src/bot';
import { EMPTY_LEDGER_READING, readLedger, stageLedgerLine } from '../../packages/core/src/ledger';
import { writeAtomicFile } from '../../packages/core/src/atomic-file';
import { createBufferedLogWriter } from '../../packages/core/src/host';
import { appendLog, optionalWrite } from '../../packages/core/src/log-rotate';
import { anyPlannedLowHp } from '../../packages/core/src/hp-floor';
import { FREE_FLOOR_GB, freeCommitGB, waitFreeMemory } from '../../packages/core/src/memory';
import { pathfindingDataKey } from '../../packages/core/src/pathcache';
import {
    checkoutRev, launchService, NO_ENV_FILE, readServiceInfo, routeServiceEnv, routeServiceRev, usableService,
} from '../../packages/core/src/route-service';
import { ownedAccounts } from '../../packages/core/src/tradeguard';
import { stageRowId } from '../../packages/core/src/tick-record';
import { assertLiveWorkerReleaseAsync, cachedReleaseForAsync, isWorkerReleaseHold } from '../../packages/core/src/worker-release';
import { activePin, createReleasePin, installReleasePin, pinnedEnv } from '../../packages/core/src/release-pin';
import { analyzeLiveStatus, shouldAbortForAnomalies, stageStatusRole, type LiveWatchSnapshot } from './live-watch';
import { PERSON_STEPS_ENV, personSteps, STAGE_GUARDS, stageGameplay, assertStageGuards, cutOrder, orderPlays, orderRefusal, parseStagePlan, planGaps, planRowInfo, planRowTicks, planStages, stageTable, usePlanAccount } from './plan-stages';
import { STEP_RELEASE_HOLD, carriesSessionInto, inProcessStartLine, keepsPinnedRelease, keepsSessionAfter, partnerWaitLogsOut, releaseMovedSinceStart, runsInProcess, setLoadedRelease, sessionQuestAfter, stepReleaseHold, installLiveStepArgvGetter } from './session-plan';
export { canShareLiveSession, installLiveStepArgvGetter } from './session-plan';
import { abortFlagPath, plannedLowHpPath } from './live-flags';
import { runStageModule } from './run-module';
import { liveHold, livePair, partnerClaimHold, partnerPrestages, prestageStageEnv, prestageVerdict, stageAlt, type PartnerPrestage } from './owner-hold';
import { canRestoreSessionEater } from '../../packages/core/src/sustain';
import { RETRY_REPEAT_FLAG, ROW_DEATH_ENV, noteRowDeath, attemptProgress, isRepeatFailure, nextFailureStreak, nextStallCount, type StallCount, repeatFailureBlock, repeatFailureResult, stageFailureText, type RowDeathNotes, type FailureStreak } from './repeat-failure';
import {
    EXIT_TRANSIENT, buildReceipt, isDroppedSession, isServerStall, isSessionStand, isTransientStageFailure, stallRerunsOf, loadKeyedState, parseStageState, resumeStages, sourceRevisionAsync, stateFileFor,
    type SourceRevision, type StageDef, type StageReceipt,
} from './stage-receipt';
import { listStageLogFiles, stageLogDir, stageLogPath, stageLogsRoot } from './stage-logs';
import { afterLostRace, DEFER_SITE_ENV, deferSiteOf, deferTarget, hardNeedsMet, holdsRow, isRowContested, partWayStage, readSiteMemory, siteDefers, SPEED_ONLY_REQUIRES, waitsOutCrowd, STAGE_OUTPUTS_ENV, stageOutputsEnv, withoutWaiting, writeSiteMemory } from './contested-defer';
import { READY_ONLY_FLAG, READY_ROWS_FILE, loadReadyRows, readyCut, readyStopLines } from './ready-gate';

const ROUTE_PREWARM_FREE_GB = FREE_FLOOR_GB + 3; // matches tools/route-prewarm.ts PREWARM_FREE_GB (4 GiB floor + route world + margin)
export const ROUTE_PREWARM_BUDGET_MS = 300_000;
// The rows whose walks a login prewarms from any account's stage logs: one login runs several rows in one session.
export const PREWARM_NEXT_ROWS = 5;
const ROOT = resolve(import.meta.dir, '..', '..');
const LIVE_DIR = join(ROOT, '.practice', 'ironman-live-run');
// Each account's stage logs go to their own folder (stage-logs.ts); the prewarm also reads the shared logs of earlier runs.
const LOGS_DIR = stageLogsRoot(LIVE_DIR);
const RECEIPTS_DIR = join(LIVE_DIR, 'receipts');
const DISCREPANCIES_PATH = join(LIVE_DIR, 'discrepancies-live.jsonl');
const TELEMETRY_PATH = join(LIVE_DIR, 'telemetry.jsonl');
const SHOP_MEMORY_PATH = join(LIVE_DIR, 'shop-drained.json');

class StageFailure extends Error {
    constructor(message: string, readonly transient: boolean) { super(message); }
}

export function liveStageEnv(
    stage: Pick<StageDef, 'needsAlt' | 'extraEnv' | 'args'>,
    baseEnv: Readonly<Record<string, string | undefined>>,
    release: string,
    discrepanciesPath: string = DISCREPANCIES_PATH,
): Record<string, string | undefined> {
    return {
        ...baseEnv,
        DEMO_OK: '1',
        FLEET_SIDE: 'local',
        WORKER_RELEASE: release,
        ...stageGameplay(!!stage.needsAlt, baseEnv, stage.args?.[1]),
        FLEE_GUARD: baseEnv.FLEE_GUARD === '0' ? '0' : STAGE_GUARDS.FLEE_GUARD,
        SHOP_MEMORY_FILE: baseEnv.SHOP_MEMORY_FILE ?? SHOP_MEMORY_PATH,
        DISCREPANCIES_FILE: discrepanciesPath,
        ...stage.extraEnv,
        // The per-tick run record (tick-record.ts) of each live stage: each command and its result, for the stage review.
        TICK_RECORD: baseEnv.TICK_RECORD ?? '1',
        IRONMAN_LIVE_STAGE: '1',
        // Practice plays each row with this value. A worker that sets it by itself fails the profile check of its login without it.
        IRONMAN_ELIGIBLE: baseEnv.IRONMAN_ELIGIBLE ?? '1',
        SIM_LOCKSTEP: undefined,
        SIM_DET: undefined,
        WORKER_ENTRY: undefined,
    };
}

// The stages run the launch release (no WORKER_ENTRY, as liveStageEnv sets). A swarm job's WORKER_ENTRY names only this
// runner's import closure, so the check before a stage drops it; with it, the check compares another file set and fails.
export function releaseCheckEnv(
    base: Readonly<Record<string, string | undefined>>,
    release: string,
): Record<string, string | undefined> {
    return { ...base, WORKER_RELEASE: release, WORKER_ENTRY: undefined };
}

// A log in the folder or in one of its account folders (stage-logs.ts).
export function hasAnyLogFile(dir: string): boolean {
    try {
        return listStageLogFiles(dir, { match: f => f.endsWith('.log') && !f.startsWith('host-') }).length > 0;
    } catch {
        return false;
    }
}

export interface RoutePrewarmStartupOptions {
    root?: string;
    env?: Record<string, string | undefined>;
    logsDir?: string;
    swarmLogsDir?: string;
    waitServiceMs?: number;
    deadline?: number;
    prewarmBudgetMs?: number;
    /** The account that logs in next: the prewarm plans its walks with this account's skills and bank. */
    account?: string;
    /** The planner rows the account runs next: their walks from any account's stage logs are prewarmed too. */
    rows?: readonly string[];
    /** The logout proof state of the account's last session (session-lifecycle.ts readLogoutProof). */
    lastLogout?: () => 'confirmed' | 'held' | 'none' | 'invalid';
    log?: (line: string) => void;
    deps?: {
        readServiceInfo?: typeof readServiceInfo;
        usableService?: typeof usableService;
        routeServiceRev?: typeof routeServiceRev;
        pathfindingDataKey?: typeof pathfindingDataKey;
        launchService?: typeof launchService;
        healthCheck?: (port: number) => Promise<boolean>;
        checkoutRev?: typeof checkoutRev;
        freeGB?: () => number;
        sleep?: (ms: number) => Promise<void>;
        runPrewarm?: (args: string[], env: Record<string, string | undefined>, timeoutMs: number) => Promise<number>;
    };
}

/**
 * Ensures the shared `route-service` process is running and runs `tools/route-prewarm.ts` (bounded) before the
 * first live login so cold walk searches (25-53 live playtime ticks) are prewarmed in the shared leg store.
 */
export async function ensureLiveRouteServiceAndPrewarm(
    opts: RoutePrewarmStartupOptions = {},
): Promise<{ serviceReady: boolean; prewarmed: boolean; skipped?: string }> {
    const root = opts.root ?? ROOT;
    const env = opts.env ?? process.env;
    const log = opts.log ?? ((line: string) => console.log(line));
    if (env.ROUTE_SERVICE === '0') return { serviceReady: false, prewarmed: false, skipped: 'ROUTE_SERVICE=0' };

    const d = opts.deps ?? {};
    const readInfo = d.readServiceInfo ?? readServiceInfo;
    const usable = d.usableService ?? usableService;
    const svcRev = d.routeServiceRev ?? routeServiceRev;
    const dataKey = d.pathfindingDataKey ?? pathfindingDataKey;
    const launch = d.launchService ?? launchService;
    const healthCheck = d.healthCheck ?? (async (port: number) =>
        fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_500) }).then(r => r.ok, () => false));
    const freeGB = d.freeGB ?? (() => freemem() / 2 ** 30);
    const sleep = d.sleep ?? (ms => Bun.sleep(ms));

    const rev = svcRev(root);
    const key = dataKey();
    const usableHealthy = async () => {
        const cand = usable(readInfo(), rev, key);
        return cand && (await healthCheck(cand.port)) ? cand : null;
    };
    let info = await usableHealthy();
    if (!info) {
        launch(root);
        const deadline = Date.now() + (opts.waitServiceMs ?? 10_000);
        while (!info && Date.now() < deadline) {
            await sleep(200);
            info = await usableHealthy();
        }
        log(`[live-runner] route-service ready=${!!info}${info ? ` port=${info.port}` : ''}`);
    }
    const serviceReady = !!info;

    if (env.ROUTE_PREWARM === '0') return { serviceReady, prewarmed: false, skipped: 'ROUTE_PREWARM=0' };
    // The prewarm is free only while the account is offline. A last session with no confirmed logout (the server dropped
    // it) can leave the player in the world for 500 ticks: live HaggisIron ran 300 s prewarms there after a disconnect.
    // The login then comes at once and takes the player over.
    const lastLogout = opts.lastLogout?.();
    if (lastLogout === 'held' || lastLogout === 'invalid') {
        log(`[live-runner] Skipping route-prewarm: the last session has no confirmed logout (${lastLogout}), so the account can be in the world`);
        return { serviceReady, prewarmed: false, skipped: 'in-world' };
    }
    const gb = freeGB();
    if (gb < ROUTE_PREWARM_FREE_GB) {
        log(`[live-runner] Skipping route-prewarm: free RAM ${gb.toFixed(1)} GiB < ${ROUTE_PREWARM_FREE_GB} GiB`);
        return { serviceReady, prewarmed: false, skipped: 'low-ram' };
    }

    const liveLogs = opts.logsDir ?? join(root, '.practice', 'ironman-live-run', 'logs');
    const swarmLogs = opts.swarmLogsDir ?? join(root, '.practice', 'swarm-logs');
    const chosenLogs = hasAnyLogFile(liveLogs) ? liveLogs : (hasAnyLogFile(swarmLogs) ? swarmLogs : null);
    if (!chosenLogs) return { serviceReady, prewarmed: false, skipped: 'no-logs' };

    // The account is offline here (a confirmed logout or no session), so the prewarm costs no board ticks: the budget covers the slow walks of the last
    // run (15 to 45 s each in the route service), slowest first. --min-ms takes every WALK_PLAN_SLOW line (goto.ts
    // SLOW_PLAN_MS). The tool skips a run done on this HEAD after the newest log (route-prewarm.ts prewarmCurrent).
    const budgetMs = opts.prewarmBudgetMs ?? ROUTE_PREWARM_BUDGET_MS;
    // The account's own walks and its next rows' walks: live HaggisIron waited two 300 s prewarms of 240 walks, most of
    // them IronKilt's from rows it would not run.
    const prewarmArgs = [join(root, 'tools', 'route-prewarm.ts'), '--logs', chosenLogs, '--budget-ms', String(budgetMs), '--min-ms', '2000',
        ...(opts.account ? ['--bot', opts.account] : []), ...(opts.rows?.length ? ['--rows', opts.rows.join(',')] : [])];
    const prewarmEnv = routeServiceEnv({ ...env, ROUTE_SERVICE: '1' });
    const runPrewarm = d.runPrewarm ?? (async (args, procEnv, timeoutMs) => {
        const proc = Bun.spawn(['bun', NO_ENV_FILE, ...args], {
            cwd: root,
            env: procEnv,
            stdout: 'inherit',
            stderr: 'inherit',
            windowsHide: true,
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const code = await Promise.race([
            proc.exited,
            new Promise<number>(r => {
                timer = setTimeout(() => { try { proc.kill(); } catch { /* ignore */ } r(124); }, timeoutMs);
            }),
        ]).finally(() => { if (timer) clearTimeout(timer); });
        return code;
    });

    log(`[live-runner] Running route-prewarm (logs=${chosenLogs}, budgetMs=${budgetMs})...`);
    // The last walk may start just before the budget ends and run to its client timeout (route-plan.ts planClientTimeoutMs).
    const code = await runPrewarm(prewarmArgs, prewarmEnv, budgetMs + 45_000).catch(() => 1);
    return { serviceReady, prewarmed: code === 0, ...(code === 0 ? {} : { skipped: `exit-${code}` }) };
}

const STAGE_FREE_GB = FREE_FLOOR_GB + 0.5;
const LOW_MEMORY_WAIT_MS = 10 * 60_000;
const LOW_MEMORY_READ_MS = 5_000;

/**
 * The free memory in GiB before a stage. Under the floor the account logs out and this process waits for the memory: a
 * short dip (a type check, a browser) then costs the relog, and not a new process with its own start. Logged-out time
 * costs no board tick. It throws when the memory stays low, or when a hold comes.
 */
export async function freeMemoryForStage(
    stage: string, logOut: () => Promise<void>, held: () => string | null,
    read: () => number = () => freemem() / 2 ** 30, pause: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms),
): Promise<number> {
    const first = read();
    if (first >= STAGE_FREE_GB) return first;
    await logOut();
    const say = (event: string, freeGB: number) =>
        console.log(`[live-runner] ${event} ${JSON.stringify({ stage, freeGB: Number(freeGB.toFixed(2)), needGB: STAGE_FREE_GB, maxWaitSec: LOW_MEMORY_WAIT_MS / 1000 })}`);
    say('LOW_MEMORY_WAIT', first);
    const freeGB = await waitFreeMemory(STAGE_FREE_GB, read, pause, LOW_MEMORY_WAIT_MS, LOW_MEMORY_READ_MS, () => !!held());
    say('LOW_MEMORY_WAIT_END', freeGB);
    const hold = held();
    if (hold) throw new Error(`Aborted before ${stage}: ${hold}`);
    if (freeGB < STAGE_FREE_GB) throw new Error(`Aborted before ${stage}: free RAM ${freeGB.toFixed(2)} GiB < ${STAGE_FREE_GB.toFixed(2)} GiB`);
    return freeGB;
}

// A healthy HTTP listener can still have a cold route worker. Exercise the first
// Lumbridge walk offline, before the two-second gameplay deadline applies.
export async function prepareIronmanRoutes(options: RoutePrewarmStartupOptions = {}): Promise<void> {
    const env = options.env ?? process.env;
    if (env.ROUTE_SERVICE === '0') return;
    const ready = await ensureLiveRouteServiceAndPrewarm(options);
    const info = readServiceInfo();
    if (!ready.serviceReady || !info) throw Error('Ironman route service unavailable before login');
    const response = await fetch(`http://127.0.0.1:${info.port}/plan`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(Math.min(60_000, Math.max(0, (options.deadline ?? Infinity) - Date.now()))),
        body: JSON.stringify({ from: { x: 3222, z: 3222, level: 0 }, to: { x: 3255, z: 3263, level: 0 },
            acct: { skills: {}, varps: {}, items: [] }, priority: 'low' }),
    });
    if (!response.ok || !(await response.json() as { plan?: unknown }).plan) {
        throw Error('Ironman route service could not plan the first walk before login');
    }
    console.log('IRONMAN_ROUTE_READY first walk planned offline');
}

interface StageTelemetry {
    ledgers: Array<Record<string, string | number>>;
    results: Array<Record<string, string | number | boolean>>;
    warnCount: number;
    warnSample: string[];
    discrepancyCount: number;
}

interface StageRecord {
    status: 'pending' | 'running' | 'passed' | 'failed';
    startedAt?: string;
    finishedAt?: string;
    /** Logged-in ticks of every entry of the stage. */
    ticks?: number;
    exitCode?: number | null;
    wallSec?: number;
    logPath?: string;
    release?: string;
    checkpoint?: unknown;
    loopMarkers?: Record<string, unknown>;
    telemetry?: StageTelemetry;
    receipt?: StageReceipt;
    error?: string;
}

interface RunnerState {
    account: string;
    alt: string;
    updatedAt?: string;
    stages: Record<string, StageRecord>;
    /** The last failure streak of each stage (repeat-failure.ts); a pass clears it. */
    failures?: Record<string, FailureStreak>;
    /** The first death of a row that ended for a cause outside it, for its next entry (row-death.ts). A pass or a held failure clears it. */
    deaths?: RowDeathNotes;
}

function flagValue(args: readonly string[], flag: string): string | undefined {
    const idx = args.indexOf(flag);
    if (idx < 0) return undefined;
    const val = args[idx + 1];
    if (!val || val.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    return val;
}

// One state file per account and partner (stage-receipt.ts stateFileFor). The shared state.json of earlier runs is
// read only with --accept-legacy-state, for the same account and partner.
function loadState(account: string, alt: string, acceptLegacy: boolean): RunnerState {
    const { state, legacy } = loadKeyedState(LIVE_DIR, account, alt, acceptLegacy);
    if (legacy.length > 0) console.log(`[live-runner] Accepted legacy state.json passes without receipts: ${legacy.join(', ')}`);
    return state as RunnerState;
}

// Each save writes the whole state, with the receipts in it, so the next save repairs one that a full disk refused.
// main() makes one more save at the run end when the last one was lost.
let stateLost = false;
export function saveState(state: RunnerState, dir = LIVE_DIR): void {
    state.updatedAt = new Date().toISOString();
    const file = stateFileFor(dir, state.account, state.alt);
    stateLost = !optionalWrite(file, () => writeAtomicFile(file, JSON.stringify(state, null, 2) + '\n'));
}

export function writeReceipt(receipt: StageReceipt, dir = RECEIPTS_DIR): string {
    const file = join(dir, receipt.account, `${receipt.stage}-${receipt.finishedAt.replace(/[:.]/g, '-')}.json`);
    optionalWrite(file, () => writeAtomicFile(file, JSON.stringify(receipt, null, 2) + '\n', { ensureDir: true }));
    appendLog(join(dir, 'receipts.jsonl'), JSON.stringify(receipt) + '\n');
    return file;
}

function parseStageMarkers(logText: string): { checkpoint?: unknown; loopMarkers?: Record<string, unknown> } {
    let checkpoint: unknown;
    const loopMarkers: Record<string, unknown> = {};
    for (const line of logText.split(/\r?\n/)) {
        const cp = /^CHECKPOINT_S\d+\s+(\{.*\})$/.exec(line.trim());
        if (cp) {
            try { checkpoint = JSON.parse(cp[1]!); } catch { /* ignore */ }
            continue;
        }
        const lm = /^(LOOP_[A-Z0-9_]+)\s+(\{.*\})$/.exec(line.trim());
        if (lm) {
            try { loopMarkers[lm[1]!] = JSON.parse(lm[2]!); } catch { /* ignore */ }
        }
    }
    return {
        checkpoint,
        loopMarkers: Object.keys(loopMarkers).length > 0 ? loopMarkers : undefined,
    };
}

function parseKvFields(rest: string, allowKeys: ReadonlySet<string>): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    for (const token of rest.trim().split(/\s+/)) {
        const eq = token.indexOf('=');
        if (eq <= 0) continue;
        const key = token.slice(0, eq);
        if (!allowKeys.has(key)) continue;
        const val = token.slice(eq + 1);
        if (val === 'true' || val === 'false') {
            out[key] = val === 'true';
        } else if (/^-?\d+(\.\d+)?$/.test(val)) {
            out[key] = Number(val);
        } else {
            out[key] = val;
        }
    }
    return out;
}

function parseStageTelemetry(logText: string): StageTelemetry {
    const ledgerKeys = new Set(['ticks', 'idle', 'idlePct', 'xpGain', 'standStill', 'standStillPct', 'longestIdle', 'idleBy', 'script', 'bot']);
    const resultKeys = new Set(['ticks', 'hpMin', 'eats', 'walkTicks', 'retries', 'died', 'at']);
    const ledgers: Array<Record<string, string | number>> = [];
    const results: Array<Record<string, string | number | boolean>> = [];
    const warnSample: string[] = [];
    let warnCount = 0;
    let discrepancyCount = 0;

    for (const raw of logText.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('LEDGER ')) {
            ledgers.push(parseKvFields(line.slice(7), ledgerKeys) as Record<string, string | number>);
        } else if (/^RESULT\s+(ok|fail)\b/.test(line)) {
            const m = /^RESULT\s+(ok|fail)\s+(.*)$/.exec(line)!;
            const tail = m[2]!;
            const tailStart = tail.search(/\b(ticks|hpMin|eats|walkTicks|retries|died|at)=/);
            const kvPart = tailStart >= 0 ? tail.slice(tailStart) : '';
            results.push({ outcome: m[1]!, ...parseKvFields(kvPart, resultKeys) });
        } else if (line.startsWith('WARN ')) {
            warnCount++;
            if (warnSample.length < 5) warnSample.push(line.slice(0, 160));
        } else if (line.startsWith('[DISCREPANCY]')) {
            discrepancyCount++;
        }
    }
    return { ledgers, results, warnCount, warnSample, discrepancyCount };
}

// A partner pre-stage runs in its own process, with its own log, beside the main account's stage. Its output stays out
// of the runner's stdout: the swarm log of the main account holds only the main account's lines.
async function runPartnerPrestage(
    pre: PartnerPrestage, env: Record<string, string | undefined>, logPath: string,
): Promise<{ code: number; text: string }> {
    const line = `PARTNER_PRESTAGE start ${JSON.stringify(pre)}`;
    console.log(`[live-runner] ${line}`);
    appendLog(logPath, `\n=== [${new Date().toISOString()}] ${line} ===\n`);
    try {
        const proc = Bun.spawn(['bun', resolve(ROOT, pre.argv[0]!), ...pre.argv.slice(1)], {
            cwd: ROOT, env, stdout: 'pipe', stderr: 'pipe', windowsHide: true,
        });
        const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
        appendLog(logPath, out + err);
        return { code, text: out + err };
    } catch (e) {
        appendLog(logPath, `PARTNER_PRESTAGE error ${String(e)}\n`);
        return { code: -1, text: String(e) };
    }
}

export async function waitForChildOutput(proc: ReturnType<typeof Bun.spawn>, logPath: string): Promise<{ code: number; text: string }> {
    const chunks: string[] = [];
    const pump = async (readable: ReadableStream<Uint8Array> | null, prefix: string, target: NodeJS.WriteStream) => {
        if (!readable) return;
        const reader = readable.getReader();
        const dec = new TextDecoder();
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                const text = dec.decode(value, { stream: true });
                chunks.push(text);
                appendLog(logPath, text);
                target.write(prefix ? text : text);
            }
            const tail = dec.decode();
            if (tail) {
                chunks.push(tail);
                appendLog(logPath, tail);
                target.write(tail);
            }
        } finally {
            reader.releaseLock();
        }
    };
    const [, , code] = await Promise.all([
        pump(proc.stdout as ReadableStream<Uint8Array> | null, '', process.stdout),
        pump(proc.stderr as ReadableStream<Uint8Array> | null, '', process.stderr),
        proc.exited,
    ]);
    return { code, text: chunks.join('') };
}

function selectStages(args: readonly string[], state: RunnerState, stages: readonly StageDef[] = planStages()): StageDef[] {
    const single = flagValue(args, '--stage');
    if (single) {
        const found = stages.find(s => s.id === single);
        if (!found) throw new Error(`Unknown stage: ${single}`);
        return [found];
    }
    const resume = args.includes('--resume');
    const fromArg = flagValue(args, '--from');
    const toArg = flagValue(args, '--to');

    let startIdx = 0;
    let resumed: Set<string> | null = null;
    if (resume) {
        const pair = livePair(args);
        const ids = resumeStages(stages, state, state.account, state.alt, 'arravAlt' in pair ? pair.arravAlt : undefined).map(s => s.id);
        if (ids.length === 0) {
            console.log('[live-runner] Every stage has a passing receipt for this account.');
            return [];
        }
        resumed = new Set(ids);
        startIdx = stages.findIndex(s => s.id === ids[0]);
    } else if (fromArg) {
        startIdx = stages.findIndex(s => s.id === fromArg);
        if (startIdx < 0) throw new Error(`Unknown --from stage: ${fromArg}`);
    }

    let endIdx = stages.length - 1;
    if (toArg) {
        endIdx = stages.findIndex(s => s.id === toArg);
        if (endIdx < 0) throw new Error(`Unknown --to stage: ${toArg}`);
    }
    if (endIdx < startIdx) throw new Error(`Invalid stage range ${startIdx}..${endIdx}`);
    // --resume leaves out a later stage whose row passed under another stage number.
    return stages.slice(startIdx, endIdx + 1).filter(s => !resumed || resumed.has(s.id));
}

// A stage past this many times its planner ticks prints STAGE_OVERRUN once: live IronKilt's body talisman stage took about
// 2750 logged-in ticks against a benched 1264, and only a person reading LIVE_HEALTH lines could see it.
export const STAGE_OVERRUN_FACTOR = 2;

/**
 * Adds up a stage's logged-in ticks from status ticks; a lower tick is a new session, which counts from 0. `total` holds
 * the ticks of the stage's earlier entries: a row that a stop ends is entered again.
 */
export function stageTickCounter(total = 0): (tick: number) => number {
    let last: number | undefined;
    return tick => {
        if (last !== undefined) total += tick >= last ? tick - last : tick;
        last = tick;
        return total;
    };
}

/** The STAGE_OVERRUN line once a stage passes STAGE_OVERRUN_FACTOR times its planner ticks, else null. */
export function stageOverrunLine(stageId: string, ticks: number, planned: number | undefined): string | null {
    if (!planned || planned <= 0 || ticks <= STAGE_OVERRUN_FACTOR * planned) return null;
    return `STAGE_OVERRUN ${JSON.stringify({ stage: stageId, ticks, planned, ratio: Math.round(ticks / planned * 10) / 10 })}`;
}

function startAnomalyWatch(
    stageId: string,
    account: string,
    logPath: string,
    startMs: number,
    record: StageRecord,
): ReturnType<typeof setInterval> {
    const statusPath = join(ROOT, '.practice', 'live', 'status', `${account}.json`);
    const abortEnabled = process.env.ANOMALY_ABORT !== '0';
    let prevWatch: LiveWatchSnapshot | null = null;
    let consecutiveAnomalies = 0;
    let pollCount = 0;
    let abortWritten = false;
    const stageTicks = stageTickCounter(record.ticks);
    const planned = planRowTicks(stageId.replace(/^plan-\d+-/, ''));
    let overrunWritten = false;
    return setInterval(() => {
        if (!existsSync(statusPath)) return;
        try {
            const raw = JSON.parse(readFileSync(statusPath, 'utf8'));
            if (!raw || typeof raw.tick !== 'number') return;
            const role = stageStatusRole(raw, startMs);
            if (role === 'stale') return;
            if (role !== 'carried') record.ticks = stageTicks(raw.tick);
            const overrun = role === 'carried' ? null : stageOverrunLine(stageId, record.ticks ?? 0, planned);
            if (overrun && !overrunWritten) {
                overrunWritten = true;
                const line = `[live-runner][${stageId}] WARN ${overrun}`;
                process.stdout.write(line + '\n');
                appendLog(logPath, line + '\n');
            }
            if (role === 'carried' && !prevWatch) {
                prevWatch = analyzeLiveStatus(raw, null).snapshot;
                return;
            }
            if (prevWatch && raw.tick === prevWatch.tick && Date.now() - startMs < 40_000) return;
            const report = analyzeLiveStatus(raw, prevWatch);
            prevWatch = report.snapshot;
            pollCount++;
            if (!report.ok) {
                consecutiveAnomalies++;
                const line = `[live-runner][${stageId}] ${report.summaryLine}`;
                process.stdout.write(line + '\n');
                appendLog(logPath, line + '\n');
                if (abortEnabled && !abortWritten && shouldAbortForAnomalies(report, consecutiveAnomalies, { plannedLowHp: existsSync(plannedLowHpPath(account)) || anyPlannedLowHp() })) {
                    writeFileSync(abortFlagPath(account), report.summaryLine + '\n');
                    abortWritten = true;
                    const snap = report.snapshot;
                    const posStr = snap.pos ? `${snap.pos.x},${snap.pos.z},${snap.pos.level}` : '?,?,?';
                    const hpStr = `${snap.hpNow ?? '?'}/${snap.hpMax ?? '?'}`;
                    const combosStr = Object.entries(snap.combos)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, v]) => `${k}:${v}`)
                        .join(' ');
                    const anomaliesStr = report.anomalies.map(a => `${a.code}(${a.detail})`).join(' | ');
                    const detailLine = `[live-runner][${stageId}] ANOMALY_ABORT_SUMMARY anomalies=[${anomaliesStr}] tick=${snap.tick} hp=${hpStr} pos=${posStr} progressTick=${snap.progressTick} combos=[${combosStr}]`;
                    process.stdout.write(detailLine + '\n');
                    appendLog(logPath, detailLine + '\n');
                    const msg = `[live-runner][${stageId}] Wrote ${abortFlagPath(account)}: ${report.summaryLine}`;
                    process.stdout.write(msg + '\n');
                    appendLog(logPath, msg + '\n');
                }
            } else {
                consecutiveAnomalies = 0;
                if (pollCount % 3 === 0) {
                    const line = `[live-runner][${stageId}] ${report.summaryLine}`;
                    process.stdout.write(line + '\n');
                    appendLog(logPath, line + '\n');
                }
            }
        } catch {
            // Ignore transient JSON write race
        }
    }, 20_000);
}

/** Restores stage env overrides; keeps WORKER_RELEASE/WORKER_ENTRY intact while a carried session stays open. */
export function restoreInProcessEnv(
    target: Record<string, string | undefined>,
    prevEnv: ReadonlyMap<string, string | undefined>,
    keepSessionOpen: boolean,
): void {
    for (const [k, v] of prevEnv) {
        if (keepSessionOpen && (k === 'WORKER_RELEASE' || k === 'WORKER_ENTRY')) continue;
        if (v === undefined) delete target[k];
        else target[k] = v;
    }
}

export async function runInProcessStage(
    stage: StageDef,
    account: string,
    alt: string,
    env: Record<string, string | undefined>,
    logPath: string,
    carriedSession: Session | null,
    keepSessionOpen: boolean,
    onSession?: (s: Session) => void,
    source?: Promise<SourceRevision>,
): Promise<{ code: number; text: string; session: Session | null; usedQuest: boolean }> {
    installLiveStepArgvGetter();
    const log = createBufferedLogWriter(logPath);
    const lines: string[] = [];
    const onLine = (line: string) => {
        lines.push(line);
        log.write(line);
        process.stdout.write(line + '\n');
    };
    // The settlement lines of a carried session (LOGOUT, LEDGER, RESULT) go to the stage that settles it.
    if (carriedSession) setSessionLog(carriedSession, onLine);
    // The ledger of a carried session at the stage start: STAGE_LEDGER gives the stage its own ticks.
    const startLedger = carriedSession ? ledgerOf(carriedSession) : undefined;
    const before = startLedger ? readLedger(startLedger) : EMPTY_LEDGER_READING;
    const prevEnv = new Map<string, string | undefined>();
    for (const [k, v] of Object.entries(env)) {
        prevEnv.set(k, process.env[k]);
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    const moduleArgs = [
        '--script', stage.script,
        '--account', account,
        ...(stage.needsAlt ? ['--alt', alt] : []),
        ...(stage.isLoop ? ['--is-loop'] : []),
        ...(stage.args ?? []),
    ];
    let code = 0;
    let nextSession: Session | null = null;
    let usedQuest = false;
    try {
        const res = await runStageModule({
            args: moduleArgs,
            session: carriedSession,
            keepSessionOpen,
            onLine,
            skipProcessHooks: true,
            onSession,
            source,
        });
        code = res.ok ? 0 : 1;
        nextSession = res.session;
        usedQuest = res.usedQuest;
    } catch (err) {
        code = 1;
        const msg = `[run-module] Stage failed: ${err instanceof Error ? err.message : String(err)}`;
        onLine(msg);
    } finally {
        restoreInProcessEnv(process.env, prevEnv, nextSession !== null);
        // A session that crosses a stage edge: its LEDGER line at the session end holds more than this stage.
        const endLedger = (nextSession ? ledgerOf(nextSession) : undefined) ?? startLedger;
        if (endLedger) onLine(stageLedgerLine(stage.id, account, endLedger === startLedger ? before : EMPTY_LEDGER_READING, readLedger(endLedger)));
        await log.flush();
        log.close();
        // The stage's log writer is closed now. A session kept open past the stage writes to its log file until the next
        // stage takes it, so a settlement between stages (settleCarried) still lands in a stage log.
        if (nextSession) setSessionLog(nextSession, line => { appendLog(logPath, line + '\n'); process.stdout.write(line + '\n'); });
    }
    return { code, text: lines.join('\n'), session: nextSession, usedQuest };
}

/**
 * Pins this process to the release it loaded (packages/core/src/release-pin.ts): from here on each module that a stage
 * imports comes from the snapshot of that release, and each child process and Worker thread takes the same pin. A pull
 * in the middle of a plan row then stops no step (plan-row-live.ts holdIfReleaseMoved); the runner takes the new release
 * at a later stage edge (main, session-plan.ts keepsPinnedRelease). A release that moved while the snapshot was read ends
 * the run before any login, as release-paused, so that the swarm starts it again on the new code. ready-rows.json is read
 * only before the first login.
 */
export async function pinLoadedRelease(
    release: string,
    deps: {
        create?: typeof createReleasePin;
        current?: () => Promise<string>;
        install?: (manifest: string) => unknown;
        env?: Record<string, string | undefined>;
    } = {},
): Promise<string> {
    const manifest = (deps.create ?? createReleasePin)(release, ROOT, { startOnly: [relative(ROOT, READY_ROWS_FILE).replaceAll('\\', '/')] });
    if (await (deps.current ?? (() => cachedReleaseForAsync([], ROOT)))() !== release) throw Error(STEP_RELEASE_HOLD);
    (deps.install ?? installReleasePin)(manifest);
    const env = deps.env ?? process.env, pinned = pinnedEnv(env, manifest);
    env.RELEASE_PIN = pinned.RELEASE_PIN;
    env.BUN_OPTIONS = pinned.BUN_OPTIONS;
    return manifest;
}

/**
 * The site of the row at `idx` and the place of the row to play first when other players hold that site, or null when
 * the row needs no such site, no later row can go first, or a long grind would (contested-defer.ts waitsOutCrowd). `hold` is true when that row goes first also at a free site. `stages` is the whole planned order.
 * `partWay` is the stage that the run stopped in (contested-defer.ts partWayStage): it goes first when its order is valid.
 */
export function rowDeferral(plan: readonly StageDef[], idx: number, stages: readonly StageDef[], partWay: string | null = null) {
    const stage = plan[idx]!, spec = planRowInfo(stage.id)?.spec;
    const site = spec && 'steps' in spec ? deferSiteOf(spec.steps.map(s => s.text)) : null;
    if (!site) return null;
    const ids = new Set(plan.map(s => s.id)), last = Math.max(...stages.map((s, i) => ids.has(s.id) ? i : -1));
    const rows = (list: readonly StageDef[]) => list.map(s => stageRowId(s.id));
    const around = { before: rows(stages.slice(0, last).filter(s => !ids.has(s.id))), after: rows(stages.slice(last + 1)) };
    const plays = (order: string[]) => hardNeedsMet(order) && orderPlays(order, SPEED_ONLY_REQUIRES);
    const started = partWay === null ? -1 : plan.findIndex((s, i) => i > idx && s.id === partWay);
    if (started > 0) {
        const row = rows(plan)[started]!;
        if (deferTarget(rows(plan), idx, order => order[around.before.length + idx] === row && plays(order), around) === started) return { site, target: started, hold: true, resume: true };
    }
    const target = deferTarget(rows(plan), idx, plays, around);
    return target < 0 || waitsOutCrowd(rows(plan), idx, target, planRowTicks) ? null : { site, target, hold: holdsRow(rows(plan), idx, target), resume: false };
}

async function main(): Promise<void> {
    if (process.env.IRONMAN_PUBLIC_PLAN) throw Error('Public route rehearsals are practice only');
    // The release of the modules this process loaded: the static imports above loaded them before main() ran. Hash it
    // now, before the route prewarm (up to minutes). A hash taken after the prewarm missed a deploy that landed during
    // it: live IronKilt plan-60 then loaded the new sweep.ts beside the old sweep-plan.ts and threw
    // "Export named 'netBankPass' not found".
    const loadedRelease = cachedReleaseForAsync([], ROOT);
    loadedRelease.catch(() => {}); // --help returns before the await below; the await still sees a failure
    const args = process.argv.slice(2);
    // --plan optimized (default): one stage for each row of the planner's optimized order (plan-stages.ts).
    const stagePlan = parseStagePlan(args);
    const pair = livePair(args);
    const { account, alt } = pair;
    // The account's own order (ironman-seeds.json accounts) when it has one; the stage processes inherit the choice.
    usePlanAccount(account);
    // The login gate lets a protected Iron Man account in only from this runner or its stage processes (ironman-accounts.ts).
    process.env[IRONMAN_RUN_ACCOUNT_ENV] = account;
    const stages = stageTable(stagePlan);
    if (args.includes('--help') || args.includes('-h')) {
        console.log(`Usage: bun scripts/ironman-live-run/live-runner.ts [--account IrnBru] [--alt Mightyrod] [--plan optimized] [--stage <id> | --from <id> --to <id> | --resume] [--accept-legacy-state] [${RETRY_REPEAT_FLAG} <stage id>] [${READY_ONLY_FLAG}]`);
        console.log(`${READY_ONLY_FLAG}: stop, logged out, before the first stage whose plan row is not in scripts/ironman-live-run/ready-rows.json`);
        console.log('Stages:', stages.map(s => s.id).join(', '));
        return;
    }

    const noOrder = orderRefusal(account, args.includes(READY_ONLY_FLAG));
    if (noOrder) throw Error(noOrder);
    for (const stage of stages) assertStageGuards(liveStageEnv(stage, process.env, 'preflight'));
    const arravAlt = 'arravAlt' in pair ? pair.arravAlt : undefined;
    const altOf = (stage: StageDef) => stageAlt(stage, alt, arravAlt);
    const hold = liveHold(account);
    if (hold) throw Error(hold);
    mkdirSync(stageLogDir(LIVE_DIR, account), { recursive: true });
    const state = loadState(account, alt, args.includes('--accept-legacy-state'));
    state.account = account;
    state.alt = alt;
    let plan = selectStages(args, state, stages);
    if (plan.length === 0) return;
    // --ready-only: the run plays only the stages before the first whose row is not in ready-rows.json (ready-gate.ts).
    // The cut is made before any login, so the last ready stage logs out as a run end does; a stop with no ready stage
    // left ends here, before the route prewarm and the login.
    let readyStop: ReturnType<typeof readyCut>['stop'] = null;
    if (args.includes(READY_ONLY_FLAG)) {
        const cut = readyCut(plan, loadReadyRows(), cutOrder());
        plan = cut.run;
        readyStop = cut.stop;
        if (plan.length === 0) {
            for (const line of readyStopLines(readyStop!, 0)) console.log(line);
            return;
        }
        if (readyStop) console.log(`[live-runner] ${READY_ONLY_FLAG}: ${plan.length} ready stage(s), then a stop before ${readyStop.stage} (row ${readyStop.row})`);
    }
    // The steps that a person put before one row. A setting that cannot play ends the run here, before a login, and a new mark starts it again.
    let asked: ReturnType<typeof personSteps>;
    try { asked = personSteps(process.env[PERSON_STEPS_ENV]); } catch (e) { throw Error(`Stopped before ${plan[0]!.id}: ${(e as Error).message}`); }
    if (asked) console.log(`[live-runner] ${PERSON_STEPS_ENV} ${JSON.stringify({ stage: asked.stage, asked: 'by a person', steps: asked.steps.map(s => s.text), inThisRun: plan.some(s => s.id === asked.stage) })}`);
    // The server's Iron Man status, read before the run and after each stage. A run that loses it stops at once.
    const ironServer = accountServer(account);
    const ironmanNow = async (when: string): Promise<IronmanStatus | null> => {
        const status = ironServer ? await fetchIronmanStatus(ironmanStatusUrl(ironServer, account)) : null;
        console.log(`[live-runner] IRONMAN_STATUS ${when} ${JSON.stringify(status)}`);
        // The next stage end reads the server's count again. A buy that cannot write its own saving is refused (ironman-shop-guard.ts).
        if (status && status.shopAdvantageGp > 0) optionalWrite(ironmanShopLedgerPath(account), () => writeIronmanShopSaving(account, status.shopAdvantageGp));
        return status;
    };
    const ironAtStart = await ironmanNow('start');
    if (plan.some(stage => stage.needsAlt)) {
        for (const partner of new Set(plan.map(altOf).filter((a): a is string => !!a))) {
            const pairHold = liveHold(account, partner);
            if (pairHold) throw Error(pairHold);
        }
    }

    // The release of the modules this process loaded (loadedRelease). settleCarried resets initialRelease: this one never changes.
    const startRelease = await loadedRelease;
    setLoadedRelease(startRelease);
    const pinManifest = await pinLoadedRelease(startRelease);
    console.log(`[live-runner] RELEASE_PIN ${JSON.stringify({ release: startRelease.slice(0, 12), manifest: relative(ROOT, pinManifest).replaceAll('\\', '/') })}`);

    await warmStaticBotTables();
    await prepareIronmanRoutes({
        root: ROOT, logsDir: LOGS_DIR, account, rows: plan.slice(0, PREWARM_NEXT_ROWS).map(s => s.id.replace(/^plan-\d+-/, '')),
        lastLogout: () => readLogoutProof(account, ironServer ?? LIVE_SERVER).state,
    });

    console.log(`[live-runner] Account=${account} Alt=${alt}${arravAlt ? ` ArravAlt=${arravAlt}` : ''} Plan=${stagePlan} Stages=${plan.map(s => s.id).join(' -> ')}`);
    const gaps = new Map(planGaps().map(g => [g.stage, g.reason]));

    let carriedSession: Session | null = null;
    let sessionUsedQuest = false;
    let initialRelease: string | null = null;
    let prevStage: StageDef | null = null;
    // Stages played on the pinned release since the checkout moved, and the commit of that release.
    let stagesKept = 0;
    let releaseSource: ReturnType<typeof sourceRevisionAsync> | null = null;
    const origWorkerRelease = process.env.WORKER_RELEASE;
    const origWorkerEntry = process.env.WORKER_ENTRY;
    const restoreReleaseEnv = () => {
        if (origWorkerRelease === undefined) delete process.env.WORKER_RELEASE;
        else process.env.WORKER_RELEASE = origWorkerRelease;
        if (origWorkerEntry === undefined) delete process.env.WORKER_ENTRY;
        else process.env.WORKER_ENTRY = origWorkerEntry;
    };

    const settleCarried = async (ok: boolean, detail: string) => {
        if (!carriedSession) {
            restoreReleaseEnv();
            return;
        }
        const s = carriedSession;
        carriedSession = null;
        sessionUsedQuest = false;
        initialRelease = null;
        const { safeSettleSessions } = await import('./session-safety');
        try {
            const settled = await safeSettleSessions([s], ok, detail);
            if (ok && !settled) throw new StageFailure(`Unconfirmed session settlement for ${s.name}: ${detail}`, false);
        } finally {
            restoreReleaseEnv();
        }
    };

    const { installSafeProcessHooks } = await import('./session-safety');
    // The stage's own sessions count from login on: carriedSession is set only when the stage returns.
    const stageSessions = new Set<Session>();
    installSafeProcessHooks(() => [...new Set([...stageSessions, ...(carriedSession ? [carriedSession] : [])])]);

    const prestages = new Map<string, Promise<{ code: number; text: string }>>();
    const prestagesDone = new Set<string>();
    try {
        const stallReruns = new Map<string, StallCount>();
        const lostRace = new Set<string>();
        for (let idx = 0; idx < plan.length; idx++) {
            // A row whose resource other players hold waits, and so does a row with a cheaper later place: a later row that
            // does not need it goes first, and the next stage edge looks again (contested-defer.ts). With no such row left the
            // row plays at once, with no look: its worker then waits logged out for the respawn, for
            // a day at most (OFFLINE_CONTESTED_MAX_TICKS), and the stage fails after that.
            const deferral = rowDeferral(plan, idx, stages, partWayStage(state.stages));
            let deferSite = deferral?.site;
            if (deferral) {
                const contested = plan[idx]!, lost = lostRace.delete(contested.id);
                const crowded = !lost && !deferral.hold && await siteDefers({ stage: contested.id, site: deferral.site, account, server: ironServer ?? undefined, owned: ownedAccounts, readAgain: !carriedSession });
                if (lost || deferral.hold || crowded) {
                    const [next] = plan.splice(deferral.target, 1);
                    plan.splice(idx, 0, next!);
                    deferSite = undefined;
                    console.log(`[live-runner] ROW_DEFERRED ${JSON.stringify({ stage: contested.id, site: deferral.site, crowded, lostRace: lost, hold: deferral.hold, resume: deferral.resume, next: next!.id })}`);
                }
            }
            const stage = withoutWaiting(plan[idx]!, stages, plan.slice(idx + 1));
            // A planner row with no strict worker ends the run before any login for it.
            const gap = gaps.get(stage.id);
            if (gap) {
                await settleCarried(true, `stopped before gap ${stage.id}`);
                throw new Error(`Stopped before ${stage.id}: no worker plays this planner row yet (${gap})`);
            }
            const stageHold = liveHold(account, altOf(stage));
            if (stageHold) {
                await settleCarried(true, `held before ${stage.id}`);
                throw new Error(`Aborted before ${stage.id}: ${stageHold}`);
            }

            // The same failure twice in a row stops the stage before another login (repeat-failure.ts).
            const repeatBlock = repeatFailureBlock(stage.id, state.failures?.[stage.id], args);
            if (repeatBlock) {
                await settleCarried(true, `repeat failure before ${stage.id}`);
                console.log(repeatBlock);
                appendLog(stageLogPath(LIVE_DIR, account, stage.id), `${repeatBlock}\n`);
                throw new StageFailure(`Stopped before ${stage.id}: ${repeatBlock}`, false);
            }

            const freeGB = await freeMemoryForStage(stage.id,
                () => settleCarried(true, `low free RAM before ${stage.id}`), () => liveHold(account, altOf(stage)));

            const canCarryOn = (release: string) => carriesSessionInto(prevStage, stage, {
                carried: !!carriedSession,
                inProcess: runsInProcess(stage, release, initialRelease),
                releaseMatches: release === initialRelease,
                sessionUsedQuest,
                eatGuardRestorable: !!carriedSession && canRestoreSessionEater(carriedSession.sdk),
            });
            // A pull since the start: the stages so far ran the pinned release, and only a new runner process runs the new
            // one. The runner logs out here and ends; the supervisor's next start refuses on the moved release
            // (packages/practice/src/supervise.ts, release-paused), and the swarm starts the run again with --resume on the
            // new code. That costs one relog when the session was carried, so such a session first goes on with the pinned
            // release (session-plan.ts keepsPinnedRelease).
            let release = await cachedReleaseForAsync([], ROOT);
            const moved = releaseMovedSinceStart(release, startRelease);
            if (moved) {
                const pin = activePin();
                const keep = pin?.release === startRelease && keepsPinnedRelease(stage, {
                    carried: canCarryOn(startRelease), stagesKept,
                    hold: stepReleaseHold(startRelease, release, pin.drift()), changed: of => pin.changed(of),
                });
                if (!keep) {
                    await settleCarried(true, `release changed before ${stage.id}`);
                    throw new Error(`Stopped before ${stage.id}: release moved from ${startRelease.slice(0, 12)} to ${release.slice(0, 12)}; `
                        + 'a new runner process (--resume) loads it');
                }
                console.log(`[live-runner] RELEASE_KEPT ${JSON.stringify({ stage: stage.id, pinned: startRelease.slice(0, 12), checkout: release.slice(0, 12), stages: stagesKept + 1 })}`);
            }
            stagesKept = moved ? stagesKept + 1 : 0;
            for (let attempt = 1; ; attempt++) {
                release = moved ? startRelease : await cachedReleaseForAsync([], ROOT);
                try {
                    await assertLiveWorkerReleaseAsync(LIVE_SERVER, releaseCheckEnv(process.env, release));
                    break;
                } catch (e) {
                    const droppedAt = carriedSession ? null : droppedSessionAt(account, ironServer ?? LIVE_SERVER);
                    const wait = String(e).includes('release peer state unknown') ? releaseCheckPauseMs(attempt, droppedAt, Date.now()) : null;
                    if (wait === null || (attempt >= 6 && liveHold(account, altOf(stage)))) {
                        await settleCarried(false, `release check failed before ${stage.id}`);
                        throw e;
                    }
                    console.log(`[live-runner] Transient peer-state lag before ${stage.id} (attempt ${attempt}); retrying in ${wait / 1000}s...`);
                    await Bun.sleep(wait);
                }
            }
            initialRelease ??= release;

            const useInProcess = runsInProcess(stage, release, initialRelease);
            if (carriedSession && !canCarryOn(release)) {
                await settleCarried(true, `session boundary before ${stage.id}`);
            }

            // Partner pre-stages (owner-hold.ts partnerPrestages) start while the main account plays the stages before
            // and finish before the partner stage logs the main in. A carried session goes on into the partner stage only
            // when its pre-stage has finished, so the wait for one costs no logged-in tick (session-plan.ts partnerWaitLogsOut).
            for (const pre of partnerPrestages(plan, idx, alt, arravAlt)) {
                if (prestages.has(pre.stageId) || liveHold(account, pre.alt)) continue;
                const target = plan.find(s => s.id === pre.stageId)!;
                // Its own program loads the checkout, so it gets the release of the checkout and not a pinned one.
                const run = runPartnerPrestage(pre, liveStageEnv(target, process.env, await cachedReleaseForAsync([], ROOT)),
                    stageLogPath(LIVE_DIR, account, pre.stageId, '.partner-prestage.log'));
                prestages.set(pre.stageId, run);
                void run.finally(() => prestagesDone.add(pre.stageId)).catch(() => {});
            }
            const prestage = prestages.get(stage.id);
            let prestagedEnv: Record<string, string> = {};
            if (prestage) {
                if (partnerWaitLogsOut(!!carriedSession, prestagesDone.has(stage.id))) await settleCarried(true, `partner pre-stage before ${stage.id}`);
                const waitStart = Date.now();
                const { code: preCode, text: preText } = await prestage;
                const verdict = prestageVerdict(preCode, preText);
                console.log(`[live-runner] PARTNER_PRESTAGE ${JSON.stringify({ stage: stage.id, code: preCode, waitMs: Date.now() - waitStart, ...verdict })}`);
                if (verdict.block) throw new StageFailure(`Stopped before ${stage.id}: ${verdict.reason}`, false);
                prestagedEnv = prestageStageEnv(stage, preCode, preText);
            }
            if (stage.altPrepEnv && Object.entries(stage.altPrepEnv).some(([key, value]) => prestagedEnv[key] !== value)) {
                throw new StageFailure(`Stopped before ${stage.id}: partner preparation does not match the rehearsed start`, false);
            }

            // A partner whose last session never confirmed its logout needs a session recovery first (owner-hold.ts
            // partnerClaimHold): the run stops here, logged out, instead of a login that the partner's claim refuses.
            const partner = altOf(stage);
            const partnerHold = partner ? await partnerClaimHold(partner) : undefined;
            if (partnerHold) {
                await settleCarried(true, `partner claim before ${stage.id}`);
                throw new StageFailure(`Stopped before ${stage.id}: ${partnerHold}`, false);
            }

            // The release check and session settlement can both wait across an owner pause.
            const launchHold = liveHold(account, altOf(stage));
            if (launchHold) throw new Error(`Aborted before ${stage.id}: ${launchHold}`);
            const logPath = stageLogPath(LIVE_DIR, account, stage.id);
            const startMs = Date.now();
            // The revision of the code this stage loads, read now without blocking a carried session's event loop. A stage on
            // the pinned release after a pull keeps the revision of the stage before.
            const sourceAtStart: ReturnType<typeof sourceRevisionAsync> = (moved ? releaseSource : null) ?? sourceRevisionAsync(ROOT);
            releaseSource = sourceAtStart;
            appendLog(logPath, `\n=== [${new Date(startMs).toISOString()}] START ${stage.id} account=${account} release=${release.slice(0, 12)} freeGB=${freeGB.toFixed(2)} commitGB=${freeCommitGB()?.toFixed(2) ?? '-'} ===\n`);

            const record: StageRecord = state.stages[stage.id] = {
                status: 'running',
                startedAt: new Date(startMs).toISOString(),
                logPath,
                release: release.slice(0, 12),
                ticks: state.stages[stage.id]?.ticks,
            };
            saveState(state);

            const env = { ...liveStageEnv(stage, process.env, release, DISCREPANCIES_PATH), ...prestagedEnv, [DEFER_SITE_ENV]: deferSite, [ROW_DEATH_ENV]: state.deaths?.[stage.id], [STAGE_OUTPUTS_ENV]: stageOutputsEnv(stage, plan[idx]!) };

            const nextStage = idx + 1 < plan.length ? plan[idx + 1] : undefined;
            const nextStop = nextStage ? liveHold(account, altOf(nextStage)) : null;
            const nextGap = nextStage ? gaps.has(nextStage.id) : false;
            // The session to keep is checked again at the next stage edge (canCarryOn), once it exists.
            const keepOpenAfter: boolean = keepsSessionAfter(stage, nextStage, {
                inProcess: useInProcess,
                releaseMatches: release === initialRelease,
                sessionUsedQuest,
                nextHasGap: nextGap,
                nextHasStopFile: !!nextStop,
            });

            rmSync(abortFlagPath(account), { force: true });
            rmSync(plannedLowHpPath(account), { force: true });

            const watchTimer = startAnomalyWatch(stage.id, account, logPath, startMs, record);
            let code: number;
            let text: string;
            try {
                if (useInProcess) {
                    console.log(`\n[live-runner] ${inProcessStartLine(stage.id, !!carriedSession, keepOpenAfter)}`);
                    const res = await runInProcessStage(stage, account, altOf(stage) ?? alt, env, logPath, carriedSession, keepOpenAfter, s => stageSessions.add(s), sourceAtStart)
                        .finally(() => stageSessions.clear());
                    code = res.code;
                    text = res.text;
                    carriedSession = res.session;
                    sessionUsedQuest = sessionQuestAfter(sessionUsedQuest, keepOpenAfter, res.usedQuest);
                } else {
                    const cmd = stage.kind === 'standalone'
                        ? ['bun', resolve(ROOT, stage.script), account, ...(stage.needsAlt ? [altOf(stage)!] : []), ...(stage.args ?? [])]
                        : [
                            'bun',
                            join(import.meta.dir, 'run-module.ts'),
                            '--script', stage.script,
                            '--account', account,
                            ...(stage.needsAlt ? ['--alt', altOf(stage)!] : []),
                            ...(stage.isLoop ? ['--is-loop'] : []),
                            ...(stage.args ?? []),
                        ];
                    console.log(`\n[live-runner] >>> Starting ${stage.id}: ${cmd.join(' ')}`);
                    const proc = Bun.spawn(cmd, {
                        cwd: ROOT,
                        env,
                        stdout: 'pipe',
                        stderr: 'pipe',
                        windowsHide: true,
                    });
                    ({ code, text } = await waitForChildOutput(proc, logPath));
                }
            } finally {
                clearInterval(watchTimer);
                rmSync(abortFlagPath(account), { force: true });
                rmSync(plannedLowHpPath(account), { force: true });
            }

            prevStage = stage;
            const markers = parseStageMarkers(text);
            const telemetry = parseStageTelemetry(text);
            const finishedAt = new Date().toISOString();
            const wallSec = Number(((Date.now() - startMs) / 1000).toFixed(1));
            // The receipt decides the pass: a zero exit code also needs the stage's saved outputs (stage-receipt.ts).
            const receipt = buildReceipt({
                stage, account, alt: altOf(stage) ?? alt, source: await sourceAtStart, release, exitCode: code,
                startedAt: new Date(startMs).toISOString(), finishedAt, state: parseStageState(text),
            });
            const receiptPath = writeReceipt(receipt);
            console.log(`[live-runner] Receipt ${stage.id}: pass=${receipt.pass}${receipt.evaluation.missing.length ? ` missing=${receipt.evaluation.missing.join('; ')}` : ''} -> ${receiptPath}`);
            const status: StageRecord['status'] = receipt.pass ? 'passed' : 'failed';
            const ironNow = await ironmanNow(stage.id);
            if (ironmanVerdict(ironAtStart, ironNow) === 'lost') {
                const line = `IRONMAN_LOST ${JSON.stringify({ stage: stage.id, reason: ironNow!.reason, pvpXp: ironNow!.pvpXp, shopAdvantageGp: ironNow!.shopAdvantageGp })}`;
                console.log(line);
                appendLog(logPath, `${line}\n`);
                await settleCarried(false, `stage ${stage.id} lost Iron Man status`);
                throw new StageFailure(`Stage ${stage.id}: ${line}`, false);
            }

            appendLog(
                TELEMETRY_PATH,
                JSON.stringify({
                    timestamp: finishedAt,
                    stage: stage.id,
                    status,
                    exitCode: code,
                    wallSec,
                    release: release.slice(0, 12),
                    checkpoint: markers.checkpoint,
                    loopMarkers: markers.loopMarkers,
                    telemetry,
                }) + '\n',
            );

            if (!receipt.pass) {
                await settleCarried(false, `stage ${stage.id} failed`);
                const why = code !== 0 ? `exited with code ${code}` : `outputs not met: ${receipt.evaluation.missing.join('; ')}`;
                state.stages[stage.id] = {
                    ...state.stages[stage.id],
                    status: 'failed',
                    finishedAt,
                    exitCode: code,
                    wallSec,
                    ...markers,
                    telemetry,
                    receipt,
                    error: `${why}; see ${logPath}`,
                };
                noteRowDeath(state.deaths ??= {}, stage.id, text);
                // The respawn race went to another player: play another row now. This is no fault and no repeat.
                if (isRowContested(text)) {
                    lostRace.add(stage.id);
                    if (deferSite) writeSiteMemory(deferSite, afterLostRace(readSiteMemory(deferSite), text, deferSite, Date.now()));
                    saveState(state);
                    idx--;
                    continue;
                }
                const transient = isTransientStageFailure(code, text);
                // A server stall, a dropped session or a session stand has no repair, and a stand of the script can end with
                // a new login: the stage runs again at once, and its finished steps are skipped (stallRerunsOf). The two kinds
                // count apart: a lost connection does not take the one rerun of a stand.
                const allowed = transient ? 0 : stallRerunsOf(code, text), rerunKey = `${stage.id}:${allowed}`;
                const stalled = allowed ? nextStallCount(stallReruns.get(rerunKey), { allowed, ofServer: !isSessionStand(code, text) && (isServerStall(code, text) || isDroppedSession(code, text)) }, text, receipt.state) : null;
                if (stalled?.again) {
                    stallReruns.set(rerunKey, stalled);
                    saveState(state);
                    const line = `[live-runner] STALL_RERUN ${stage.id} ${stalled.reruns}/${allowed}: ${stageFailureText(text, why).slice(0, 160)}`;
                    console.log(line);
                    appendLog(logPath, `${line}\n`);
                    idx--;
                    continue;
                }
                // A transient launch failure never reached play, so it does not count toward a repeat; neither does an
                // attempt that made progress (repeat-failure.ts attemptProgress).
                const prevStreak = state.failures?.[stage.id];
                const streak = transient ? prevStreak : nextFailureStreak(
                    prevStreak, stageFailureText(text, why), release, finishedAt,
                    attemptProgress(text, receipt.state, prevStreak?.state, prevStreak?.steps), receipt.state,
                    retryRepeatMark(args, stage.id),
                );
                if (streak) (state.failures ??= {})[stage.id] = streak;
                if (!transient) delete state.deaths[stage.id];
                saveState(state);
                if (!transient && isRepeatFailure(streak)) {
                    const line = repeatFailureResult(stage.id, streak!);
                    console.log(line);
                    appendLog(logPath, `${line}\n`);
                    throw new StageFailure(`Stage ${stage.id} failed (${why}); ${line}`, false);
                }
                throw new StageFailure(
                    `Stage ${stage.id} failed (${why})${transient ? '; transient launch failure, safe to retry' : '; trace and repair on practice before a retry'}.`,
                    transient,
                );
            }

            state.stages[stage.id] = {
                ...state.stages[stage.id],
                status: 'passed',
                finishedAt,
                exitCode: 0,
                wallSec,
                ...markers,
                telemetry,
                receipt,
            };
            if (state.failures) delete state.failures[stage.id];
            if (state.deaths) delete state.deaths[stage.id];
            saveState(state);
            console.log(`[live-runner] <<< Stage ${stage.id} PASSED.`);
        }
    } finally {
        if (stateLost) saveState(state);
        await settleCarried(true, 'live-runner complete');
    }

    if (readyStop) {
        for (const line of readyStopLines(readyStop, plan.length)) console.log(line);
        return;
    }
    console.log('\n[live-runner] ALL REQUESTED STAGES COMPLETED SUCCESSFULLY.');
}

/**
 * The RESULT line a runner failure prints, or null. A release refusal ends the run as release-paused only through a
 * RESULT line (packages/practice/src/supervise.ts failedRunEnd). Without one the run ends gave-up, which the swarm
 * never restarts: live HaggisIron stayed offline after IronKilt's older release refused its start.
 */
export function runnerFailureResult(err: unknown): string | null {
    const line = `RESULT fail ${err instanceof Error ? err.message : String(err)}`;
    return isWorkerReleaseHold(line) ? line : null;
}

/**
 * Raises the live runner above normal CPU priority. The fleet watchdog is a scheduled task at Windows priority 7
 * (below normal), and every child inherits it, so a live HaggisIron runner ran below agents' test runs: 3-tick
 * fishing logged LOOP_LAG severe stalls of 2.5-3.2 s at 79% CPU. A stage process that the runner starts does not inherit
 * this class: it raises itself (process-priority.ts liveCpuPriority).
 */
export function raiseLivePriority(set: (pid: number, priority: number) => void = setPriority, pid = process.pid): string {
    try {
        set(pid, osConstants.priority.PRIORITY_ABOVE_NORMAL);
        return 'LIVE_PRIORITY above-normal';
    } catch (err) {
        return `LIVE_PRIORITY unchanged: ${err instanceof Error ? err.message : String(err)}`;
    }
}

if (import.meta.main) {
    console.log(raiseLivePriority());
    await main().catch((err: unknown) => {
        console.error('[live-runner]', err instanceof Error ? err.message : err);
        const result = runnerFailureResult(err);
        if (result) console.log(result);
        process.exit(err instanceof StageFailure && err.transient ? EXIT_TRANSIENT : 1);
    });
}

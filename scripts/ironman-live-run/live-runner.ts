// Runs the strict Ironman live stages in order for one account and partner, watches each stage for anomalies, and
// records a stage receipt (stage-receipt.ts) for each stage.

import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { join, resolve } from 'node:path';
import { FREE_FLOOR_GB } from '../../packages/core/src/memory';
import { assertLiveWorkerReleaseAsync, launchRevision } from '../../packages/core/src/worker-release';
import { analyzeLiveStatus, shouldAbortForAnomalies, type LiveWatchSnapshot } from './live-watch';
import { parseStagePlan, planGaps, stageTable } from './plan-stages';
import {
    EXIT_TRANSIENT, STAGES, buildReceipt, isTransientStageFailure, loadKeyedState, parseStageState, resumeIndex, sourceRevision, stateFileFor,
    type StageDef, type StageReceipt,
} from './stage-receipt';

const ROOT = resolve(import.meta.dir, '..', '..');
const LIVE_DIR = join(ROOT, '.practice', 'ironman-live-run');
const LOGS_DIR = join(LIVE_DIR, 'logs');
const RECEIPTS_DIR = join(LIVE_DIR, 'receipts');
const DISCREPANCIES_PATH = join(LIVE_DIR, 'discrepancies-live.jsonl');
const TELEMETRY_PATH = join(LIVE_DIR, 'telemetry.jsonl');
const ABORT_FLAG_PATH = join(LIVE_DIR, 'graceful-abort.flag');
const PLANNED_LOW_HP_PATH = join(LIVE_DIR, 'planned-low-hp.flag');

class StageFailure extends Error {
    constructor(message: string, readonly transient: boolean) { super(message); }
}

// The stage table, with each stage's required outputs, lives in stage-receipt.ts.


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

function saveState(state: RunnerState): void {
    state.updatedAt = new Date().toISOString();
    writeFileSync(stateFileFor(LIVE_DIR, state.account, state.alt), JSON.stringify(state, null, 2) + '\n');
}

function writeReceipt(receipt: StageReceipt): string {
    const dir = join(RECEIPTS_DIR, receipt.account);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${receipt.stage}-${receipt.finishedAt.replace(/[:.]/g, '-')}.json`);
    writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n');
    appendFileSync(join(RECEIPTS_DIR, 'receipts.jsonl'), JSON.stringify(receipt) + '\n');
    return file;
}

function checkStopFiles(account: string, alt?: string): string | null {
    const checks = ['stop-all', 'stop-swarm', `stop-${account}`, ...(alt ? [`stop-${alt}`] : [])];
    for (const name of checks) {
        const p = join(ROOT, '.practice', name);
        if (existsSync(p)) return p;
    }
    return null;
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

async function waitForChildOutput(proc: ReturnType<typeof Bun.spawn>, logPath: string): Promise<{ code: number; text: string }> {
    const stream = createWriteStream(logPath, { flags: 'a' });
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
                stream.write(text);
                target.write(prefix ? text : text);
            }
            const tail = dec.decode();
            if (tail) {
                chunks.push(tail);
                stream.write(tail);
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
    await new Promise<void>(r => stream.end(r));
    return { code, text: chunks.join('') };
}

function selectStages(args: readonly string[], state: RunnerState, stages: readonly StageDef[] = STAGES): StageDef[] {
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
    if (resume) {
        const idx = resumeIndex(stages, state, state.account, state.alt);
        if (idx < 0) {
            console.log('[live-runner] Every stage has a passing receipt for this account.');
            return [];
        }
        startIdx = idx;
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
    return stages.slice(startIdx, endIdx + 1);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    // --plan guide: the Master Guide stages (STAGES); --plan optimized: one stage for each row of the planner's
    // optimized order (plan-stages.ts). Both keep their receipts in the account's one state file, under their own ids.
    const stagePlan = parseStagePlan(args);
    const stages = stageTable(stagePlan);
    if (args.includes('--help') || args.includes('-h')) {
        console.log('Usage: bun scripts/ironman-live-run/live-runner.ts [--account IrnBru] [--alt Mightyrod] [--plan guide|optimized] [--stage <id> | --from <id> --to <id> | --resume] [--accept-legacy-state]');
        console.log('Stages:', stages.map(s => s.id).join(', '));
        return;
    }

    mkdirSync(LOGS_DIR, { recursive: true });
    const account = flagValue(args, '--account') ?? 'IrnBru';
    const alt = flagValue(args, '--alt') ?? 'Mightyrod';
    const state = loadState(account, alt, args.includes('--accept-legacy-state'));
    state.account = account;
    state.alt = alt;
    const plan = selectStages(args, state, stages);
    if (plan.length === 0) return;

    console.log(`[live-runner] Account=${account} Alt=${alt} Plan=${stagePlan} Stages=${plan.map(s => s.id).join(' -> ')}`);
    const gaps = new Map(stagePlan === 'optimized' ? planGaps().map(g => [g.stage, g.reason]) : []);

    for (const stage of plan) {
        // A planner row with no strict worker ends the run before any login for it.
        const gap = gaps.get(stage.id);
        if (gap) throw new Error(`Stopped before ${stage.id}: no worker plays this planner row yet (${gap})`);
        const stopFile = checkStopFiles(account, stage.needsAlt ? alt : undefined);
        if (stopFile) {
            throw new Error(`Aborted before ${stage.id}: stop file present at ${stopFile}`);
        }

        const freeGB = freemem() / 2 ** 30;
        const requiredGB = FREE_FLOOR_GB + 0.5;
        if (freeGB < requiredGB) {
            throw new Error(`Aborted before ${stage.id}: free RAM ${freeGB.toFixed(2)} GiB < ${requiredGB.toFixed(2)} GiB`);
        }

        let release = launchRevision(ROOT);
        for (let attempt = 1; ; attempt++) {
            release = launchRevision(ROOT);
            try {
                await assertLiveWorkerReleaseAsync('rs-sdk-demo.fly.dev', {
                    ...process.env,
                    WORKER_RELEASE: release,
                });
                break;
            } catch (e) {
                if (attempt >= 6 || !String(e).includes('release peer state unknown')) throw e;
                console.log(`[live-runner] Transient peer-state lag before ${stage.id} (attempt ${attempt}/6); retrying in 10s...`);
                await Bun.sleep(10_000);
            }
        }

        const logPath = join(LOGS_DIR, `${stage.id}.log`);
        const startMs = Date.now();
        appendFileSync(logPath, `\n=== [${new Date(startMs).toISOString()}] START ${stage.id} account=${account} release=${release.slice(0, 12)} freeGB=${freeGB.toFixed(2)} ===\n`);

        state.stages[stage.id] = {
            status: 'running',
            startedAt: new Date(startMs).toISOString(),
            logPath,
            release: release.slice(0, 12),
        };
        saveState(state);

        const env: Record<string, string | undefined> = {
            ...process.env,
            DEMO_OK: '1',
            FLEET_SIDE: 'local',
            WORKER_RELEASE: release,
            Q_BURST: '1',
            RANDOM_EVENTS: '1',
            LOOT_WATCH: '0',
            PRAYER_GUARD: '1',
            EAT_GUARD: '1',
            DEATH_RECOVERY: '1',
            FLEE_GUARD: '1',
            VALUE_GUARD: '0',
            STALL_TICKS: '1200',
            LIVE_SHOP_WAIT: '1',
            DISCREPANCIES_FILE: DISCREPANCIES_PATH,
            ...stage.extraEnv,
        };
        delete env.SIM_LOCKSTEP;
        delete env.SIM_DET;
        delete env.WORKER_ENTRY;

        const cmd = stage.kind === 'standalone'
            ? ['bun', resolve(ROOT, stage.script), account, ...(stage.needsAlt ? [alt] : []), ...(stage.args ?? [])]
            : [
                'bun',
                join(import.meta.dir, 'run-module.ts'),
                '--script', stage.script,
                '--account', account,
                ...(stage.needsAlt ? ['--alt', alt] : []),
                ...(stage.isLoop ? ['--is-loop'] : []),
                ...(stage.args ?? []),
            ];

        rmSync(ABORT_FLAG_PATH, { force: true });
        rmSync(PLANNED_LOW_HP_PATH, { force: true });
        console.log(`\n[live-runner] >>> Starting ${stage.id}: ${cmd.join(' ')}`);
        const proc = Bun.spawn(cmd, {
            cwd: ROOT,
            env,
            stdout: 'pipe',
            stderr: 'pipe',
            windowsHide: true,
        });

        const statusPath = join(ROOT, '.practice', 'live', 'status', `${account}.json`);
        const abortEnabled = process.env.ANOMALY_ABORT !== '0';
        let prevWatch: LiveWatchSnapshot | null = null;
        let consecutiveAnomalies = 0;
        let pollCount = 0;
        let abortWritten = false;
        const watchTimer = setInterval(() => {
            if (!existsSync(statusPath)) return;
            try {
                const raw = JSON.parse(readFileSync(statusPath, 'utf8'));
                if (!raw || typeof raw.tick !== 'number') return;
                if (prevWatch && raw.tick === prevWatch.tick && Date.now() - startMs < 40_000) return;
                const report = analyzeLiveStatus(raw, prevWatch);
                prevWatch = report.snapshot;
                pollCount++;
                if (!report.ok) {
                    consecutiveAnomalies++;
                    const line = `[live-runner][${stage.id}] ${report.summaryLine}`;
                    console.log(line);
                    appendFileSync(logPath, line + '\n');
                    if (abortEnabled && !abortWritten && shouldAbortForAnomalies(report, consecutiveAnomalies, { plannedLowHp: existsSync(PLANNED_LOW_HP_PATH) })) {
                        abortWritten = true;
                        const snap = report.snapshot;
                        const posStr = snap.pos ? `${snap.pos.x},${snap.pos.z},${snap.pos.level}` : '?,?,?';
                        const hpStr = `${snap.hpNow ?? '?'}/${snap.hpMax ?? '?'}`;
                        const combosStr = Object.entries(snap.combos)
                            .sort((a, b) => b[1] - a[1])
                            .map(([k, v]) => `${k}:${v}`)
                            .join(' ');
                        const anomaliesStr = report.anomalies.map(a => `${a.code}(${a.detail})`).join(' | ');
                        const detailLine = `[live-runner][${stage.id}] ANOMALY_ABORT_SUMMARY anomalies=[${anomaliesStr}] tick=${snap.tick} hp=${hpStr} pos=${posStr} progressTick=${snap.progressTick} combos=[${combosStr}]`;
                        console.log(detailLine);
                        appendFileSync(logPath, detailLine + '\n');
                        writeFileSync(ABORT_FLAG_PATH, report.summaryLine + '\n');
                        const msg = `[live-runner][${stage.id}] Wrote graceful-abort.flag: ${report.summaryLine}`;
                        console.log(msg);
                        appendFileSync(logPath, msg + '\n');
                    }
                } else {
                    consecutiveAnomalies = 0;
                    if (pollCount % 3 === 0) {
                        const line = `[live-runner][${stage.id}] ${report.summaryLine}`;
                        console.log(line);
                        appendFileSync(logPath, line + '\n');
                    }
                }
            } catch {
                // Ignore transient JSON write race
            }
        }, 20_000);

        let code: number;
        let text: string;
        try {
            ({ code, text } = await waitForChildOutput(proc, logPath));
        } finally {
            clearInterval(watchTimer);
            rmSync(ABORT_FLAG_PATH, { force: true });
            rmSync(PLANNED_LOW_HP_PATH, { force: true });
        }
        const markers = parseStageMarkers(text);
        const telemetry = parseStageTelemetry(text);
        const finishedAt = new Date().toISOString();
        const wallSec = Number(((Date.now() - startMs) / 1000).toFixed(1));
        // The receipt decides the pass: a zero exit code also needs the stage's saved outputs (stage-receipt.ts).
        const receipt = buildReceipt({
            stage, account, alt, source: sourceRevision(ROOT), release, exitCode: code,
            startedAt: new Date(startMs).toISOString(), finishedAt, state: parseStageState(text),
        });
        const receiptPath = writeReceipt(receipt);
        console.log(`[live-runner] Receipt ${stage.id}: pass=${receipt.pass}${receipt.evaluation.missing.length ? ` missing=${receipt.evaluation.missing.join('; ')}` : ''} -> ${receiptPath}`);
        const status: StageRecord['status'] = receipt.pass ? 'passed' : 'failed';

        appendFileSync(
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
            saveState(state);
            const transient = isTransientStageFailure(code, text);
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
        saveState(state);
        console.log(`[live-runner] <<< Stage ${stage.id} PASSED.`);
    }

    console.log('\n[live-runner] ALL REQUESTED STAGES COMPLETED SUCCESSFULLY.');
}

if (import.meta.main) {
    await main().catch((err: unknown) => {
        console.error('[live-runner]', err instanceof Error ? err.message : err);
        process.exit(err instanceof StageFailure && err.transient ? EXIT_TRANSIENT : 1);
    });
}

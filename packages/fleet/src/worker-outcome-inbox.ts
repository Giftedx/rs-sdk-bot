// Zero-brain worker outcome inbox & extraction helpers so fleet-agent never pulls in brain-runtime or Brain catalog/planner.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicJson } from '../../core/src/plan-lock';
import { liveRoot, statusReadDirs } from '../../core/src/practice-paths';
import { isWorkerReleaseHold } from '../../core/src/worker-release';
import { parseNoRoute, standsAt } from '../../brain/src/no-route';
import type { RawWorkerExitInput } from '../../brain/src/outcome-classifier';
import { isClaimHeldResult, isStopResult, shopStockWaitText } from '../../brain/src/outcome-text';
import { isWorkerTile, type WorkerTile } from '../../workers/src/contracts';

const DEFAULT_LIVE_SERVER = 'rs-sdk-demo.fly.dev';

const OUTCOME_UNIT_COUNTER_KEYS = [
    'output',
    'units',
    'crafted',
    'cooked',
    'caught',
    'mined',
    'chopped',
    'kills',
    'laps',
    'buried',
    'casts',
    'bought',
    'stole',
    'stolen',
] as const;

export interface RunTelemetryBaseline {
    readonly observedAt: number;
    readonly skillsXp: Readonly<Record<string, number>>;
    readonly coins: number | null;
    readonly bankTrusted: boolean;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readJsonSafe(file: string): unknown {
    if (!existsSync(file)) return undefined;
    try {
        return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
        return undefined;
    }
}

function readAccountStatusFile(root: string, account: string, server = DEFAULT_LIVE_SERVER): Record<string, any> | null {
    const lower = account.toLowerCase();
    const serverLower = server.toLowerCase();
    for (const dir of statusReadDirs(root)) {
        if (!existsSync(dir)) continue;
        const exact = join(dir, `${account}.json`);
        const candidates = existsSync(exact)
            ? [exact]
            : (() => {
                  try {
                      const match = readdirSync(dir).find((f) => f.toLowerCase() === `${lower}.json`);
                      return match ? [join(dir, match)] : [];
                  } catch {
                      return [];
                  }
              })();
        for (const file of candidates) {
            const parsed = readJsonSafe(file);
            if (
                isPlainRecord(parsed)
                && typeof parsed.name === 'string'
                && parsed.name.toLowerCase() === lower
                && typeof parsed.server === 'string'
                && parsed.server.toLowerCase() === serverLower
            ) {
                return parsed;
            }
        }
    }
    return null;
}

function sumContainerCoins(raw: unknown): number {
    if (!Array.isArray(raw)) return 0;
    let total = 0;
    for (const item of raw) {
        if (!isPlainRecord(item)) continue;
        const id = item.baseId ?? item.id;
        if (id === 995 && typeof item.count === 'number' && Number.isFinite(item.count) && item.count > 0) {
            total += Math.floor(item.count);
        }
    }
    return total;
}

function readStatusSkillsXp(raw: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (!Array.isArray(raw)) return out;
    for (const sk of raw) {
        if (!isPlainRecord(sk) || typeof sk.name !== 'string') continue;
        const xp = typeof sk.xp === 'number' && Number.isFinite(sk.xp) && sk.xp >= 0
            ? sk.xp
            : typeof sk.experience === 'number' && Number.isFinite(sk.experience) && sk.experience >= 0
                ? sk.experience
                : undefined;
        if (xp !== undefined) out[sk.name] = xp;
    }
    return out;
}

// The base Hitpoints and Defence in a status file's skills (DefectRecord.deathLevels).
export function statusDeathLevels(raw: unknown): { hitpoints: number; defence: number } | undefined {
    if (!Array.isArray(raw)) return undefined;
    const level = (name: string): number | undefined => {
        const row = raw.find(sk => isPlainRecord(sk) && sk.name === name) as Record<string, unknown> | undefined;
        const n = row?.level;
        return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined;
    };
    const hitpoints = level('Hitpoints');
    return hitpoints === undefined ? undefined : { hitpoints, defence: level('Defence') ?? 1 };
}

export function captureRunBaseline(
    root: string,
    account: string,
    server = DEFAULT_LIVE_SERVER,
): RunTelemetryBaseline | null {
    const status = readAccountStatusFile(root, account, server);
    if (!status) return null;
    const hasBank = Array.isArray(status.bank) && typeof status.bankAt === 'number' && Number.isFinite(status.bankAt) && status.bankAt > 0;
    const invCoins = sumContainerCoins(status.inventory);
    const bankCoins = hasBank ? sumContainerCoins(status.bank) : 0;
    return {
        observedAt: typeof status.at === 'number' && Number.isFinite(status.at) ? status.at : Date.now(),
        skillsXp: readStatusSkillsXp(status.skills),
        coins: hasBank ? invCoins + bankCoins : null,
        bankTrusted: hasBank,
    };
}

export function gateHeldRunEnd(endReason: string, lastResultLine?: string): boolean {
    if (/^release-paused\b/.test(endReason)) return true;
    if (lastResultLine !== undefined && (isWorkerReleaseHold(lastResultLine) || isClaimHeldResult(lastResultLine))) return true;
    if (!/^stopped\b/.test(endReason)) return false;
    return lastResultLine === undefined || isStopResult(lastResultLine);
}

export function extractWorkerOutcomeInput(params: {
    readonly root: string;
    readonly account: string;
    readonly activityId: string;
    readonly server?: string;
    readonly startedAt: number;
    readonly finishedAt: number;
    readonly exitCode?: number | null;
    readonly endReason: string;
    readonly successful: boolean;
    readonly died?: boolean;
    readonly lastResultLine?: string;
    readonly logPath: string;
    readonly workerRelease?: string;
    readonly baseline?: RunTelemetryBaseline | null;
    readonly marketItemId?: number;
    readonly marketVenue?: string;
    readonly skipRateSample?: boolean;
}): RawWorkerExitInput {
    const server = params.server ?? DEFAULT_LIVE_SERVER;
    const status = readAccountStatusFile(params.root, params.account, server);
    const statusAt = status && typeof status.at === 'number' && Number.isFinite(status.at) ? status.at : 0;
    const statusStarted = status && typeof status.started === 'number' && Number.isFinite(status.started) ? status.started : undefined;
    const matchesThisRun = Boolean(
        status
        && statusAt >= params.startedAt
        && (statusStarted === undefined || statusStarted >= params.startedAt - 15_000),
    );

    let ticksElapsed: number | undefined;
    let xpGained: Record<string, number> | undefined;
    let unitsCompleted: number | undefined;
    let coinsDelta: number | undefined;
    let pos: WorkerTile | undefined;

    if (matchesThisRun && status) {
        if (typeof status.tick === 'number' && Number.isFinite(status.tick) && status.tick > 0) {
            ticksElapsed = Math.round(status.tick);
        }
        if (params.baseline) {
            const postSkills = readStatusSkillsXp(status.skills);
            const deltas: Record<string, number> = {};
            for (const [sk, postXp] of Object.entries(postSkills)) {
                const delta = postXp - (params.baseline.skillsXp[sk] ?? 0);
                if (delta > 0) deltas[sk] = Math.round(delta);
            }
            if (Object.keys(deltas).length > 0) xpGained = deltas;
        }
        if (isPlainRecord(status.counters)) {
            for (const key of OUTCOME_UNIT_COUNTER_KEYS) {
                const v = status.counters[key];
                if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
                    unitsCompleted = v;
                    break;
                }
            }
        }
        const postHasBank = Array.isArray(status.bank)
            && typeof status.bankAt === 'number'
            && Number.isFinite(status.bankAt)
            && status.bankAt >= params.startedAt - 15_000;
        if (params.baseline?.bankTrusted && params.baseline.coins !== null && postHasBank) {
            const postCoins = sumContainerCoins(status.inventory) + sumContainerCoins(status.bank);
            coinsDelta = Math.trunc(postCoins - params.baseline.coins);
        } else if (isPlainRecord(status.counters)) {
            const c = status.counters.coins ?? status.counters.gp ?? status.counters.coinsGained;
            if (typeof c === 'number' && Number.isFinite(c)) {
                coinsDelta = Math.trunc(c);
            }
        }
        if (isWorkerTile(status.pos)) {
            pos = { x: status.pos.x, z: status.pos.z, level: status.pos.level };
        }
    }

    const stdoutParts = [
        params.lastResultLine,
        matchesThisRun && typeof status?.result === 'string' ? status.result : undefined,
    ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    const stdout = stdoutParts.length > 0 ? stdoutParts.join('\n') : undefined;
    const died = params.died === true || /^died\b/i.test(params.endReason);
    const deathLevels = died ? statusDeathLevels(status?.skills) : undefined;
    const signalText = [params.endReason, stdout].filter(Boolean).join('\n');
    const isMarketUnavailable = !died && (
        (!params.successful
            && /market.?unavailable|out of stock|no ge offers|ge.*unavailable|shop.*empty|buy limit|no sellers|not sold here/i.test(signalText))
        || shopStockWaitText(signalText)
    );

    return {
        activityId: params.activityId,
        account: params.account,
        exitCode: typeof params.exitCode === 'number' ? params.exitCode : undefined,
        status: params.successful ? 'ok' : 'fail',
        reason: params.endReason,
        ...(!params.successful && params.lastResultLine?.trim() ? { detail: params.lastResultLine.trim() } : {}),
        durationMs: Math.max(0, params.finishedAt - params.startedAt),
        ...(ticksElapsed !== undefined ? { ticksElapsed } : {}),
        ...(xpGained ? { xpGained } : {}),
        ...(unitsCompleted !== undefined ? { unitsCompleted } : {}),
        ...(coinsDelta !== undefined ? { coinsDelta } : {}),
        ...(pos ? { pos } : {}),
        ...(stdout ? { stdout } : {}),
        ...(died ? { died: true } : {}),
        ...(died && deathLevels ? { deathLevels } : {}),
        ...(isMarketUnavailable && params.marketItemId !== undefined ? { marketItemId: params.marketItemId } : {}),
        ...(isMarketUnavailable && params.marketVenue ? { marketVenue: params.marketVenue } : {}),
        ...(params.skipRateSample ? { skipRateSample: true } : {}),
        logPath: params.logPath,
    };
}

export const workerOutcomeInboxDir = (root: string): string => join(liveRoot(root), 'outcome-inbox');

export function queueWorkerOutcome(root: string, raw: RawWorkerExitInput, now = Date.now()): string {
    const dir = workerOutcomeInboxDir(root);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${now}-${raw.account.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')}-${Math.random().toString(36).slice(2, 8)}.json`);
    atomicJson(file, raw);
    return file;
}

export function drainWorkerOutcomeInbox(root: string, apply: (raw: RawWorkerExitInput) => void): number {
    const dir = workerOutcomeInboxDir(root);
    let files: string[];
    try {
        files = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).sort() : [];
    } catch {
        return 0;
    }
    let applied = 0;
    for (const f of files) {
        const file = join(dir, f);
        try {
            const raw = readJsonSafe(file);
            if (isPlainRecord(raw) && typeof raw.activityId === 'string' && raw.activityId.trim() && typeof raw.account === 'string' && raw.account.trim()
                && (raw.status === 'ok' || raw.status === 'fail')) {
                apply(raw as unknown as RawWorkerExitInput);
                applied++;
            }
        } catch { /* a bad outcome is dropped */ }
        try { rmSync(file, { force: true }); } catch { /* the next drain retries the remove */ }
    }
    return applied;
}

export function tradeNoRouteOutcome(params: {
    readonly root: string;
    readonly account: string;
    readonly resultLine: string;
    readonly startedAt: number;
    readonly finishedAt: number;
    readonly logPath: string;
    readonly server?: string;
}): RawWorkerExitInput | null {
    if (!/\bno route to\b/.test(params.resultLine)) return null;
    const raw = extractWorkerOutcomeInput({
        root: params.root,
        account: params.account,
        activityId: 'logistics:trade',
        server: params.server ?? DEFAULT_LIVE_SERVER,
        startedAt: params.startedAt,
        finishedAt: params.finishedAt,
        endReason: 'fail',
        successful: false,
        lastResultLine: params.resultLine,
        logPath: params.logPath,
        skipRateSample: true,
    });
    if (!raw.pos) return null;
    const searched = parseNoRoute(params.resultLine, raw.pos);
    return searched && standsAt(raw.pos, searched.from) ? raw : null;
}

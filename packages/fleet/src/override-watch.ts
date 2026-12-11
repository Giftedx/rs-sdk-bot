// Override watch: a live run doing other work than the operator override names for its account.
// Pocketpython, overridden to logistics:bank-all for the Varrock West muster, was fishing; nothing reported it.
// scripts/fleet-health.ts reads overrideMismatchesFromRoot and pauses such a run (pause_looping): the account then
// waits for its override (brain-runtime applyActivityOverridesToPlan holds it idle while the override is blocked).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActivityCatalog } from '../../brain/src/catalog';
import { ledgerScriptId } from '../../core/src/ledger';
import { LIVE_ROW_MS, liveRunLogs } from './walk-loop';

export type OverrideMismatch = { activityId: string; running: string; detail: string };
// The run id (releaseActivity form) that the dispatcher starts for an activity id, or null when it does not resolve.
export type RunIdFor = (activityId: string) => string | null;
type OverrideRow = { activityId?: string | null; expiresAt?: number };

// Runs that may interrupt an override: a fleet trade ends in its order window, a session recovery logs out.
const ALLOWED = /^(?:logistics:fleet-trade|session-recovery)\b/;

const scriptRunId = (scriptId: string): string => scriptId.replace(/^aio-/, '').replaceAll('/', ':');

// The worker of a run from its RELEASE line ("RELEASE <hash> script=aio-skiller:fishing/catherby"), as an activity id.
export function releaseActivity(lines: readonly string[]): string | null {
    for (let i = lines.length - 1; i >= 0; i--) {
        const m = /^RELEASE \S+ script=(\S+)/.exec(lines[i]!);
        if (m) return scriptRunId(m[1]!);
    }
    return null;
}

// Catalog ids and RELEASE script ids are different names: gather:fishing-raw-shark runs as aio-skiller:fishing/shark.
// This resolves an activity the way the Brain dispatches it (worker-dispatch dispatchPlannedStep, then the openBot
// RELEASE line from ledgerScriptId).
export function catalogRunIds(catalog: ActivityCatalog): RunIdFor {
    const { dispatchPlannedStep } = require('./worker-dispatch') as typeof import('./worker-dispatch');
    const memo = new Map<string, string | null>();
    return (activityId) => {
        if (memo.has(activityId)) return memo.get(activityId)!;
        let id: string | null = null;
        const act = catalog.get(activityId);
        if (act) {
            try {
                const inv = dispatchPlannedStep('override-watch', {
                    stepKind: 'work',
                    activityId,
                    demandId: 'override-watch',
                    workerId: act.workerId,
                    batchUnits: Math.max(1, act.baselineRate.minBatchUnits),
                    estimatedTicks: 1,
                    expectedValuePerHour: 0,
                    config: act.config ?? {},
                }, { catalog });
                const scriptId = ledgerScriptId(inv.step.script, inv.step.args);
                id = scriptId ? scriptRunId(scriptId) : null;
            } catch { id = null; }
        }
        memo.set(activityId, id);
        return id;
    };
}

// True when the running worker is the override's work: one id is the other or a prefix of it at a ':' boundary.
export function sameWork(activityId: string, running: string): boolean {
    const a = activityId.toLowerCase(), r = running.toLowerCase();
    return a === r || a.startsWith(`${r}:`) || r.startsWith(`${a}:`);
}

export function detectOverrideMismatch(activityId: string | null | undefined, lines: readonly string[], runIdFor: RunIdFor = () => null): OverrideMismatch | null {
    if (!activityId) return null;
    const running = releaseActivity(lines);
    if (!running || ALLOWED.test(running) || sameWork(activityId, running)) return null;
    const runId = runIdFor(activityId);
    if (runId && sameWork(runId, running)) return null;
    return { activityId, running, detail: `override ignored: the override is ${activityId} but the run is ${running}` };
}

// The catalog loads only when a run does not match its override id by name.
function defaultRunIds(root: string): RunIdFor {
    let resolve: RunIdFor | undefined;
    return (activityId) => {
        if (!resolve) {
            try {
                const { defaultActivityCatalog } = require('../../brain/src/catalog') as typeof import('../../brain/src/catalog');
                resolve = catalogRunIds(defaultActivityCatalog(root));
            } catch { resolve = () => null; }
        }
        return resolve(activityId);
    };
}

export function overrideMismatchesFromRoot(root: string, rows: readonly any[], now = Date.now(), runIdFor: RunIdFor = defaultRunIds(root)): Map<string, OverrideMismatch> {
    const out = new Map<string, OverrideMismatch>();
    let overrides: Record<string, OverrideRow> = {};
    try { overrides = JSON.parse(readFileSync(join(root, '.practice', 'live', 'account-overrides.json'), 'utf8')); } catch { return out; }
    const logFor = liveRunLogs(root);
    for (const row of rows) {
        if (typeof row?.name !== 'string' || row.result || !Number.isFinite(row.at) || now - row.at > LIVE_ROW_MS) continue;
        const key = row.name.toLowerCase(), ov = overrides[key];
        if (!ov?.activityId || !(Number(ov.expiresAt) > now)) continue;
        const file = logFor(row.name, Number(row.started) || 0);
        if (!file) continue;
        // The newest RELEASE line names the run on now (currentRunLines would cut it off).
        const m = detectOverrideMismatch(ov.activityId, readFileSync(file, 'utf8').slice(-400_000).split(/\r?\n/), runIdFor);
        if (m) out.set(key, m);
    }
    return out;
}

// Persistent Worker entrypoint that executes runBrainCycle off swarm.ts's main event loop.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
    createRateStore,
    defaultActivityCatalog,
    OutcomeClassifier,
    type AccountActiveJob,
    type AccountPlan,
    type ActivityCatalog,
} from '../../brain/src/index';
import { refreshScoreboard } from '../../brain/src/scoreboard';
import { isLocalServer } from '../../core/src/localserver';
import { noOpRunsFile, NoOpRunGuard } from '../../core/src/noop-runs';
import { liveRoot, repoRoot } from '../../core/src/practice-paths';
import { cachedReleaseFor, workerEntries } from '../../core/src/worker-release';
import { phaseTimer, runBrainCycle } from './brain-runtime';
import { dispatchAccountPlan } from './worker-dispatch';
import { InfraCircuitBreaker } from './infra-circuit-breaker';
import { releasePauseWaitMs } from './swarm-stop';
import { brainJobFor, brainPlanHold, endedMapByLower, type EndRecord, type Job } from './swarm';
import {
    trimBrainResult,
    type BrainWorkerRequest,
    type BrainWorkerResponse,
} from './brain-worker-protocol';

export {
    trimBrainResult,
    type BrainStatusSnapshot,
    type BrainWorkerRequest,
    type BrainWorkerResponse,
    type RetainedBrainResult,
} from './brain-worker-protocol';

const catalogCache = new Map<string, ActivityCatalog>();

function getCatalog(knowledgeRoot: string): ActivityCatalog {
    let cat = catalogCache.get(knowledgeRoot);
    if (!cat) {
        cat = defaultActivityCatalog(knowledgeRoot);
        catalogCache.set(knowledgeRoot, cat);
    }
    return cat;
}

export interface BrainCycleSample {
    readonly totalMs: number;
    readonly phaseMs: Readonly<Record<string, number>>;
}
export const BRAIN_STATS_EVERY = 20;
export const LIFT_RECHECK_MS = 60_000;
// The release check of the hold lift (OutcomeClassifier.liftChangedReleaseHolds). check(entries, ttlMs) is
// cachedReleaseFor: a full check stats each release file (about 60 ms for one release), unless a check in the last
// ttlMs answers. While a check from the last LIFT_RECHECK_MS matches the hold, the hold stays with no new full check,
// so a lift waits at most that long. A release that differs is checked again before it lifts the hold, so a stale
// value never lifts one.
export function liftReleaseOf(
    prewarmed: ReadonlyMap<string, string>,
    check: (entries: readonly string[], ttlMs: number) => string | undefined,
): (entries: readonly string[], heldRelease?: string) => string | undefined {
    return (entries, heldRelease) => {
        const known = prewarmed.get(entries.join('\0'));
        if (known !== undefined) return known;
        if (heldRelease !== undefined && check(entries, LIFT_RECHECK_MS) === heldRelease) return heldRelease;
        return check(entries, 5_000);
    };
}
// One log line for a window of cycles: the spread of the cycle wall times, the mean wall time of each phase, and
// the phases of the slowest cycle (a rare slow cycle hides in the means).
export function brainStatsLine(samples: readonly BrainCycleSample[]): string {
    const totals = samples.map(s => s.totalMs).sort((a, b) => a - b);
    const at = (q: number) => Math.round(totals[Math.min(totals.length - 1, Math.floor(q * totals.length))] ?? 0);
    const sums = new Map<string, number>();
    for (const s of samples) for (const [k, v] of Object.entries(s.phaseMs)) sums.set(k, (sums.get(k) ?? 0) + v);
    const phases = [...sums].map(([k, v]) => `${k}=${Math.round(v / samples.length)}`).join(' ');
    const slowest = samples.reduce<BrainCycleSample | undefined>((a, s) => (!a || s.totalMs > a.totalMs ? s : a), undefined);
    const slow = slowest ? Object.entries(slowest.phaseMs).map(([k, v]) => `${k}=${Math.round(v)}`).join(' ') : '';
    return `SWARM brain stats n=${samples.length} p50=${at(0.5)}ms p95=${at(0.95)}ms max=${at(1)}ms mean ${phases}; slowest ${slow}`;
}
const brainSamples: BrainCycleSample[] = [];

export function executeBrainWorkerRequest(req: BrainWorkerRequest): BrainWorkerResponse {
    const phaseMs: Record<string, number> = {};
    const phase = phaseTimer(phaseMs);
    const startedAt = performance.now();
    try {
        const knowledgeRoot = existsSync(join(req.root, 'knowledge', 'items.json')) ? req.root : repoRoot;
        const catalog = getCatalog(knowledgeRoot);
        const rateStore = createRateStore({ catalog, root: req.root, persist: false });
        const classifier = new OutcomeClassifier({ rateStore, root: req.root, persist: true });
        const infraBreaker = new InfraCircuitBreaker({
            now: () => req.now,
            initialSnapshot: req.infraSnapshot,
        });
        const ended = new Map<string, EndRecord>(req.endedEntries);
        const endedLower = endedMapByLower(ended);
        const releasePauseStreaks = new Map<string, number>(req.releasePauseStreaksEntries);
        const brainDropAt = new Map<string, number>(req.brainDropAtEntries);
        const activeMap = new Map<string, AccountActiveJob>(req.activeAccounts);
        const prewarmedMap = new Map<string, string>(req.prewarmedReleases);
        const noOpGuard = new NoOpRunGuard(noOpRunsFile(liveRoot(req.root)));
        phase('setup');

        const statusAge = (a: string): number => req.statusSnapshots[a.toLowerCase()]?.ageMs ?? Infinity;
        const statusStarted = (a: string): number | undefined => req.statusSnapshots[a.toLowerCase()]?.startedAt;
        const noOpHold = (account: string, signature: string): string | undefined =>
            noOpGuard.hold(account, signature, req.statusSnapshots[account.toLowerCase()]?.fingerprint);
        const releasePauseWait = (account: string): number => {
            const lower = account.toLowerCase();
            const end = ended.get(account) ?? endedLower.get(lower)?.[1];
            return releasePauseWaitMs(end, releasePauseStreaks.get(lower) ?? 1, req.now);
        };
        const transferPartyHold = (account: string): string | undefined => {
            const at = brainDropAt.get(account.toLowerCase());
            return at !== undefined && req.now - at < 2 * req.brainCycleMs
                ? `swarm stopped its run ${Math.round((req.now - at) / 1000)}s ago`
                : undefined;
        };
        const releaseCache = new Map<string, string | undefined>();
        const jobReleaseOf = (job: Job): string | undefined => {
            try {
                const entries = workerEntries(job.script, job.args ?? [], req.root);
                const key = entries.join('\0');
                if (releaseCache.has(key)) return releaseCache.get(key);
                const rel = prewarmedMap.get(key) ?? cachedReleaseFor(entries, req.root, { ttlMs: 5_000, now: req.now });
                releaseCache.set(key, rel);
                return rel;
            } catch {
                return undefined;
            }
        };
        const heldPlan = (account: string, accountPlan: AccountPlan): string | undefined =>
            endedLower.has(account.toLowerCase()) || accountPlan.steps[0]?.stepKind === 'recover'
                ? brainPlanHold(
                    brainJobFor(account, dispatchAccountPlan(accountPlan, { catalog }), accountPlan.steps),
                    ended,
                    statusAge,
                    statusStarted,
                    req.now,
                    jobReleaseOf,
                    noOpHold,
                    releasePauseWait,
                    endedLower,
                )
                : undefined;
        const clearedDeaths: { account: string; death: boolean }[] = [];
        const clearDeath = (account: string, death = true): number => {
            const lower = account.toLowerCase();
            let count = 0;
            for (const [name, rec] of [...ended]) {
                if (name.toLowerCase() === lower && (death || !/^died\b/i.test(rec.reason.trim()))) {
                    ended.delete(name);
                    endedLower.delete(lower);
                    count++;
                }
            }
            if (count > 0) clearedDeaths.push({ account, death });
            return count;
        };

        const rawBrain = runBrainCycle({
            root: req.root,
            side: req.side,
            server: req.server,
            maxBots: req.maxBots,
            now: req.now,
            catalog,
            rateStore,
            classifier,
            infraBreaker,
            activeAccounts: activeMap,
            persist: true,
            consumeCommands: true,
            heldPlan,
            clearDeath,
            transferPartyHold,
            releaseOf: liftReleaseOf(prewarmedMap, (entries, ttlMs) => cachedReleaseFor(entries, req.root, { ttlMs, now: req.now })),
            phaseMs,
        });
        // runBrainCycle adds its own phases; this mark only moves the timer past them.
        phase('cycle');
        delete phaseMs.cycle;
        const result = trimBrainResult(rawBrain);
        phase('trim');
        brainSamples.push({ totalMs: performance.now() - startedAt, phaseMs });
        if (brainSamples.length >= BRAIN_STATS_EVERY) console.log(brainStatsLine(brainSamples.splice(0)));

        return {
            seq: req.seq,
            ok: true,
            nowMs: req.now,
            planMtime: req.planMtime,
            result,
            clearedDeaths,
            outcomeStateModified: rawBrain.appliedCommands.length > 0 || rawBrain.fleetState.quarantinedDefects.length > 0,
        };
    } catch (error) {
        return {
            seq: req.seq,
            ok: false,
            nowMs: req.now,
            planMtime: req.planMtime,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

// The owner-goal scoreboard (.practice/live/scoreboard.json) for tools/now.ts and the dashboard. It runs after the
// cycle answer is posted, so a rebuild (about 0.1 to 0.3 s every SCOREBOARD_MAX_AGE_MS) does not delay the swarm.
let lastScoreboardError = '';
export function refreshScoreboardAfterCycle(req: Pick<BrainWorkerRequest, 'root' | 'server' | 'now'>, refresh: (root: string, now: number) => unknown = refreshScoreboard): void {
    if (isLocalServer(req.server)) return;
    try {
        refresh(req.root, req.now);
        lastScoreboardError = '';
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message !== lastScoreboardError) console.log(`brain worker: scoreboard not written: ${message}`);
        lastScoreboardError = message;
    }
}

if (!Bun.isMainThread && typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
    const workerSelf = self as unknown as {
        onmessage: ((e: MessageEvent<BrainWorkerRequest>) => void) | null;
        postMessage(msg: BrainWorkerResponse): void;
    };
    workerSelf.onmessage = (e: MessageEvent<BrainWorkerRequest>) => {
        workerSelf.postMessage(executeBrainWorkerRequest(e.data));
        refreshScoreboardAfterCycle(e.data);
    };
}

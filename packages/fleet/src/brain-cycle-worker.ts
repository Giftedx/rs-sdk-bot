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
import { noOpRunsFile, NoOpRunGuard } from '../../core/src/noop-runs';
import { liveRoot, repoRoot } from '../../core/src/practice-paths';
import { cachedReleaseFor, workerEntries } from '../../core/src/worker-release';
import { runBrainCycle } from './brain-runtime';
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

export function executeBrainWorkerRequest(req: BrainWorkerRequest): BrainWorkerResponse {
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
            releaseOf: (entries) => {
                const key = entries.join('\0');
                return prewarmedMap.get(key) ?? cachedReleaseFor(entries, req.root, { ttlMs: 5_000, now: req.now });
            },
        });

        return {
            seq: req.seq,
            ok: true,
            nowMs: req.now,
            planMtime: req.planMtime,
            result: trimBrainResult(rawBrain),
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

if (!Bun.isMainThread && typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
    const workerSelf = self as unknown as {
        onmessage: ((e: MessageEvent<BrainWorkerRequest>) => void) | null;
        postMessage(msg: BrainWorkerResponse): void;
    };
    workerSelf.onmessage = (e: MessageEvent<BrainWorkerRequest>) => {
        workerSelf.postMessage(executeBrainWorkerRequest(e.data));
    };
}

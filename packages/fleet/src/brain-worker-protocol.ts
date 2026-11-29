// Protocol types and result trimming shared between swarm.ts and the brain-cycle Worker without cycles.
import type { AccountActiveJob } from '../../brain/src/index';
import type { RunFingerprint } from '../../core/src/noop-runs';
import type { BrainCycleResult } from './brain-runtime';
import type { InfraCircuitSnapshot } from './infra-circuit-breaker';
import type { EndRecord } from './swarm-stop';

export interface RetainedBrainResult {
    readonly dispatchedPlans: BrainCycleResult['dispatchedPlans'];
    readonly world: {
        readonly accounts: Record<string, Pick<BrainCycleResult['world']['accounts'][string], 'name' | 'role' | 'skills'>>;
    };
    readonly fleetPlan: {
        readonly accountPlans: Record<string, Pick<BrainCycleResult['fleetPlan']['accountPlans'][string], 'steps' | 'idleReason'>>;
    };
    readonly fleetState: {
        readonly goals: readonly Pick<BrainCycleResult['fleetState']['goals'][number], 'id' | 'active' | 'remaining'>[];
        readonly quarantinedDefects: BrainCycleResult['fleetState']['quarantinedDefects'];
    };
}

export interface BrainStatusSnapshot {
    readonly ageMs: number;
    readonly startedAt?: number;
    readonly fingerprint?: RunFingerprint;
}

export interface BrainWorkerRequest {
    readonly seq: number;
    readonly root: string;
    readonly side: string;
    readonly server: string;
    readonly maxBots: number;
    readonly now: number;
    readonly planMtime: number;
    readonly brainCycleMs: number;
    readonly activeAccounts: readonly [string, AccountActiveJob][];
    readonly endedEntries: readonly [string, EndRecord][];
    readonly releasePauseStreaksEntries: readonly [string, number][];
    readonly brainDropAtEntries: readonly [string, number][];
    readonly statusSnapshots: Readonly<Record<string, BrainStatusSnapshot>>;
    readonly prewarmedReleases: readonly [string, string][];
    readonly infraSnapshot: InfraCircuitSnapshot;
}

export interface BrainWorkerResponse {
    readonly seq: number;
    readonly ok: boolean;
    readonly nowMs: number;
    readonly planMtime: number;
    readonly result?: RetainedBrainResult;
    readonly clearedDeaths?: readonly { readonly account: string; readonly death: boolean }[];
    readonly outcomeStateModified?: boolean;
    readonly error?: string;
}

export function trimBrainResult(rawBrain: BrainCycleResult): RetainedBrainResult {
    const slimAccounts: Record<string, Pick<BrainCycleResult['world']['accounts'][string], 'name' | 'role' | 'skills'>> = {};
    for (const [k, a] of Object.entries(rawBrain.world.accounts)) {
        slimAccounts[k] = { name: a.name, role: a.role, skills: a.skills };
    }
    const slimPlans: Record<string, Pick<BrainCycleResult['fleetPlan']['accountPlans'][string], 'steps' | 'idleReason'>> = {};
    for (const [k, p] of Object.entries(rawBrain.fleetPlan.accountPlans)) {
        slimPlans[k] = { steps: p.steps, ...(p.idleReason !== undefined ? { idleReason: p.idleReason } : {}) };
    }
    return {
        dispatchedPlans: rawBrain.dispatchedPlans,
        world: { accounts: slimAccounts },
        fleetPlan: { accountPlans: slimPlans },
        fleetState: {
            goals: rawBrain.fleetState.goals.map(g => ({ id: g.id, active: g.active, remaining: g.remaining })),
            quarantinedDefects: rawBrain.fleetState.quarantinedDefects,
        },
    };
}

// Brain runtime bridge for fleet controllers: drains OperatorCommands cleanly,
// loads WorldSnapshot + DemandEngine + AccountPlanner + FleetScheduler,
// applies short-TTL account overrides, and publishes validated FleetState JSON.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { mySide } from '../../core/src/fleet';
import { PVP_DEATH_SCHEMA } from '../../core/src/pvp-deaths';
import { MAX_ORDER_LINES, tradeSettlement, validOrder, type Order, type Receipt } from '../../core/src/fleet-trade-settlement';
import { atomicJson } from '../../core/src/plan-lock';
import {
    findStopFile,
    fleetStateFile,
    liveRoot,
    operatorCommandsDir,
    practiceRoot,
    repoRoot,
    statusReadDirs,
    stopFilePaths,
} from '../../core/src/practice-paths';
import { readLogoutProof, type LogoutProof } from '../../core/src/session-lifecycle';
import { cachedReleaseFor, isWorkerReleaseHold, workerEntries } from '../../core/src/worker-release';
import { isClaimHeldResult, isStopResult, shopStockWaitText } from '../../brain/src/outcome-classifier';
import { parseNoRoute, standsAt } from '../../brain/src/no-route';
import { isWorkerTile, type TrustTier, type WorkerTile } from '../../workers/src/contracts';
import {
    DEFAULT_RETENTION_MARGIN_RATIO,
    HUB_BANKER_LOCATIONS,
    MAX_CONCURRENT_TRADE_SLOTS,
    OutcomeClassifier,
    activityPreflightFromConfig,
    buildFleetState,
    canProtectedAccountLaunch,
    createActivityCatalog,
    createDemandEngine,
    createRateStore,
    defaultActivityCatalog,
    defectBlocksAccount,
    inspectWorldSnapshot,
    isProtectedAccountName,
    loadCampaignManifests,
    loadItemsMap,
    loadMarketQuotesFromRoot,
    loadMissionManifests,
    planAccount,
    scheduleFleet,
    validateCampaign,
    validateFleetState,
    validateMission,
    validateOperatorCommand,
    type AccountActiveJob,
    type AccountPlan,
    type AccountRole,
    type ActivityCatalog,
    type ActivityDefinition,
    type Campaign,
    type DemandEngine,
    type FleetPlan,
    type FleetSchedulerInput,
    type FleetState,
    type HubBankId,
    type InfraCircuitBreakerState,
    type MarketQuotesMap,
    type Mission,
    type OperatorCommand,
    type OutcomeClassificationResult,
    type RateStore,
    type RawWorkerExitInput,
    type TransferOrder,
    type WorldSnapshot,
    type WorldSnapshotDiagnostics,
} from '../../brain/src/index';
import { InfraCircuitBreaker } from './infra-circuit-breaker';
import { recoveryBudgetExhaustedAccounts } from './session-recovery';
import { dispatchAccountPlan, dispatchPlannedStep, type DispatchedAccountPlan } from './worker-dispatch';
import {
    captureRunBaseline,
    drainWorkerOutcomeInbox,
    extractWorkerOutcomeInput,
    gateHeldRunEnd,
    queueWorkerOutcome,
    statusDeathLevels,
    tradeNoRouteOutcome,
    workerOutcomeInboxDir,
    type RunTelemetryBaseline,
} from './worker-outcome-inbox';

export {
    captureRunBaseline,
    drainWorkerOutcomeInbox,
    extractWorkerOutcomeInput,
    gateHeldRunEnd,
    queueWorkerOutcome,
    statusDeathLevels,
    tradeNoRouteOutcome,
    workerOutcomeInboxDir,
    type RunTelemetryBaseline,
};

export interface AccountOverrideRecord {
    readonly account: string;
    readonly activityId?: string | null;
    readonly role?: AccountRole;
    readonly issuedAt: number;
    readonly expiresAt: number;
    readonly reason?: string;
}

export interface OperatorCommandApplyResult {
    readonly id: string;
    readonly file: string;
    readonly kind?: string;
    readonly applied: boolean;
    readonly duplicate?: boolean;
    readonly error?: string;
    readonly at: number;
}

export interface BrainCycleOptions {
    // The release that a start of these worker entry files would pin (default: cachedReleaseFor in this root). A
    // repeat-fault hold whose release differs is lifted (OutcomeClassifier.liftChangedReleaseHolds).
    readonly releaseOf?: (entries: readonly string[], heldRelease?: string) => string | undefined;
    readonly root?: string;
    readonly now?: number;
    readonly side?: string;
    readonly server?: string;
    readonly fleetDir?: string;
    readonly maxBots?: number;
    readonly ignoreSideStop?: boolean;
    readonly minTrust?: TrustTier;
    readonly allowExperimentalFallback?: boolean;
    readonly persist?: boolean;
    readonly consumeCommands?: boolean;
    readonly activeAccounts?: ReadonlySet<string> | ReadonlyMap<string, AccountActiveJob>;
    readonly activeTransfers?: readonly TransferOrder[];
    readonly recentTransfers?: readonly TransferOrder[];
    readonly catalog?: ActivityCatalog;
    readonly rateStore?: RateStore;
    readonly classifier?: OutcomeClassifier;
    readonly infraBreaker?: InfraCircuitBreaker;
    readonly marketQuotes?: MarketQuotesMap;
    readonly stationedHubBankers?: Readonly<Partial<Record<HubBankId, string>>>;
    readonly recoveryBudgetExhaustedAccounts?: ReadonlySet<string>;
    readonly heldPlan?: FleetSchedulerInput['heldPlan'];
    /** A reason to keep an account out of hub trades as donor and recipient (scheduler.ts), or undefined. */
    readonly transferPartyHold?: FleetSchedulerInput['transferPartyHold'];
    /** Removes an account's death end record from the caller's in-memory map. The swarm holds that map and
     * writes all of it back on each persist, so a file-only clear of swarm-deaths.json does not last. */
    readonly clearDeath?: (account: string, death?: boolean) => number;
    /** When given, each phase of the cycle adds its wall time in ms here (phaseTimer). */
    readonly phaseMs?: Record<string, number>;
}

export interface BrainCycleResult {
    readonly fleetState: FleetState;
    readonly fleetPlan: FleetPlan;
    readonly world: WorldSnapshot;
    readonly diagnostics: WorldSnapshotDiagnostics;
    readonly appliedCommands: readonly OperatorCommandApplyResult[];
    readonly dispatchedPlans: Readonly<Record<string, DispatchedAccountPlan>>;
    readonly overrides: Readonly<Record<string, AccountOverrideRecord>>;
}

const DEFAULT_LIVE_SERVER = 'rs-sdk-demo.fly.dev';
const SAFE_OPERATOR_COMMAND_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const BLOCKED_OVERRIDE_REASON_RE =
    /^(?:protected_clock|campaign_|system_hold:|paused_owner|dead|in_trade|all_candidates_quarantined|quarantined)|:(?:protected_clock|max_level_cap|cooldown_active|capacity_full|invalid_config)\b/;
const SWARM_AUTO_STOP_RE =
    /^(?:fleet-health auto-paused:|swarm stopped|swarm plan removed or stopped|swarm recovery stopped|inherited recovery stopped|fleet controller lease unavailable|swarm(?::\s.*)?)$/i;

export function isSafeOperatorCommandId(id: unknown): id is string {
    return typeof id === 'string' && SAFE_OPERATOR_COMMAND_ID_RE.test(id) && !id.includes('..');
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

// Compact packed "<mtimeMs>\t<size>\t<end>" keyed by filename so expired historical orders hold minimal heap.
const expiredOrderStampCache = new Map<string, string>();
const activeOrderJsonCache = new Map<string, { mtimeMs: number; size: number; value: unknown }>();
const activeReceiptJsonCache = new Map<string, { mtimeMs: number; size: number; value: unknown }>();

function readCachedActiveJson(
    cache: Map<string, { mtimeMs: number; size: number; value: unknown }>,
    file: string,
    nowWall: number,
): unknown {
    try {
        const st = statSync(file);
        const hit = cache.get(file);
        if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
            return hit.value;
        }
        const value = JSON.parse(readFileSync(file, 'utf8'));
        cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, value });
        return value;
    } catch {
        cache.delete(file);
        return undefined;
    }
}

export function accountOverridesFile(root = repoRoot): string {
    return join(liveRoot(root), 'account-overrides.json');
}

export function campaignOverridesFile(root = repoRoot): string {
    return join(liveRoot(root), 'campaigns.json');
}

export function missionOverridesFile(root = repoRoot): string {
    return join(liveRoot(root), 'missions.json');
}

export function readAccountOverrides(root = repoRoot, now = Date.now()): Record<string, AccountOverrideRecord> {
    const raw = readJsonSafe(accountOverridesFile(root));
    if (!isPlainRecord(raw)) return {};
    const out: Record<string, AccountOverrideRecord> = {};
    for (const [key, value] of Object.entries(raw)) {
        if (!isPlainRecord(value)) continue;
        if (typeof value.account !== 'string' || typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)) {
            continue;
        }
        if (value.expiresAt <= now) continue;
        out[key.toLowerCase()] = {
            account: value.account,
            ...(value.activityId !== undefined ? { activityId: value.activityId as string | null } : {}),
            ...(typeof value.role === 'string' ? { role: value.role as AccountRole } : {}),
            issuedAt: typeof value.issuedAt === 'number' && Number.isFinite(value.issuedAt) ? value.issuedAt : now,
            expiresAt: value.expiresAt,
            ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
        };
    }
    return out;
}

export function writeAccountOverrides(
    root: string,
    overrides: Readonly<Record<string, AccountOverrideRecord>>,
    now?: number,
): void {
    if (now === undefined) {
        atomicJson(accountOverridesFile(root), overrides);
        return;
    }
    const active: Record<string, AccountOverrideRecord> = {};
    for (const [k, v] of Object.entries(overrides)) {
        if (v && Number.isFinite(v.expiresAt) && v.expiresAt > now) {
            active[k] = v;
        }
    }
    atomicJson(accountOverridesFile(root), active);
}

function upsertManifestOverride<T extends { readonly id: string }>(
    file: string,
    key: 'campaigns' | 'missions',
    validateItem: (v: unknown) => string[],
    entry: T,
): void {
    const raw = readJsonSafe(file);
    const list = Array.isArray(raw)
        ? raw
        : isPlainRecord(raw) && Array.isArray(raw[key])
          ? (raw[key] as unknown[])
          : [];
    const byId = new Map<string, T>();
    for (const item of list) {
        if (isPlainRecord(item) && typeof item.id === 'string' && validateItem(item).length === 0) {
            byId.set(item.id, item as unknown as T);
        }
    }
    byId.set(entry.id, entry);
    atomicJson(file, [...byId.values()]);
}

function writeOperatorStop(flag: string, text: string, root: string): boolean {
    const existingPath = findStopFile(flag, root);
    if (existingPath) {
        let existing = '';
        try {
            existing = readFileSync(existingPath, 'utf8').trim();
        } catch {
            return false;
        }
        // Empty stop files are manual owner pauses and must never be overwritten.
        if (!existing || !SWARM_AUTO_STOP_RE.test(existing)) {
            return false;
        }
    }
    for (const candidate of stopFilePaths(flag, root)) {
        if (!existsSync(candidate)) continue;
        try {
            const cur = readFileSync(candidate, 'utf8').trim();
            if (!cur || !SWARM_AUTO_STOP_RE.test(cur)) return false;
            rmSync(candidate, { force: true });
        } catch {
            return false;
        }
    }
    const target = join(practiceRoot(root), `stop-${flag}`);
    mkdirSync(practiceRoot(root), { recursive: true });
    // Prevent operator pause reasons from matching controller auto-stop markers cleared by hygiene or snapshot.
    const safeText = SWARM_AUTO_STOP_RE.test(text.trim()) ? `operator pause: ${text.trim()}` : text;
    try {
        writeFileSync(target, safeText, { encoding: 'utf8', flag: 'wx' });
        return true;
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw err;
    }
}

function hasPersistedDeathRecord(account: string, root: string): boolean {
    const key = account.toLowerCase();
    for (const file of [join(liveRoot(root), 'swarm-deaths.json'), join(practiceRoot(root), 'swarm-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!isPlainRecord(parsed)) continue;
        for (const [name, entry] of Object.entries(parsed)) {
            if (name.toLowerCase() === key && isPlainRecord(entry) && typeof entry.reason === 'string' && /^died\b/i.test(entry.reason.trim())) {
                return true;
            }
        }
    }
    for (const file of [join(liveRoot(root), 'pvp-deaths.json'), join(practiceRoot(root), 'pvp-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!Array.isArray(parsed)) continue;
        for (const entry of parsed) {
            if (
                isPlainRecord(entry)
                && entry.schema === PVP_DEATH_SCHEMA
                && typeof entry.account === 'string'
                && entry.account.toLowerCase() === key
            ) {
                return true;
            }
        }
    }
    return false;
}

function clearPersistedDeathRecords(account: string, root: string): number {
    const key = account.toLowerCase();
    let cleared = 0;
    for (const file of [join(liveRoot(root), 'swarm-deaths.json'), join(practiceRoot(root), 'swarm-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!isPlainRecord(parsed)) continue;
        const next: Record<string, unknown> = {};
        let fileChanged = false;
        for (const [name, entry] of Object.entries(parsed)) {
            if (name.toLowerCase() === key && isPlainRecord(entry) && typeof entry.reason === 'string' && /^died\b/i.test(entry.reason.trim())) {
                fileChanged = true;
                continue;
            }
            next[name] = entry;
        }
        if (fileChanged) {
            atomicJson(file, next);
            cleared += 1;
        }
    }
    for (const file of [join(liveRoot(root), 'pvp-deaths.json'), join(practiceRoot(root), 'pvp-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!Array.isArray(parsed)) continue;
        const next = parsed.filter((entry) => !(
            isPlainRecord(entry)
            && entry.schema === PVP_DEATH_SCHEMA
            && typeof entry.account === 'string'
            && entry.account.toLowerCase() === key
        ));
        if (next.length !== parsed.length) {
            atomicJson(file, next);
            cleared += 1;
        }
    }
    return cleared;
}

function clearOperatorStops(flag: string, root: string): number {
    let removed = 0;
    const variants = [...new Set([flag, flag.toLowerCase()])];
    for (const v of variants) {
        for (const p of stopFilePaths(v, root)) {
            if (existsSync(p)) {
                rmSync(p, { force: true });
                removed += 1;
            }
        }
    }
    return removed;
}

function applyCommand(
    cmd: OperatorCommand,
    opts: {
        readonly root: string;
        readonly now: number;
        readonly side: string;
        readonly classifier: OutcomeClassifier;
        readonly demandEngine: DemandEngine;
        readonly clearDeath?: (account: string, death?: boolean) => number;
    },
): boolean {
    const { root, now, side, classifier, demandEngine } = opts;
    switch (cmd.kind) {
        case 'pause_account':
            writeOperatorStop(cmd.account, cmd.reason ?? 'dashboard operator pause', root);
            return true;
        case 'resume_account': {
            const overlay = classifier.snapshotState(now).accountOverlays[cmd.account.toLowerCase()];
            if ((overlay?.lifecycleOverride === 'dead' || hasPersistedDeathRecord(cmd.account, root)) && cmd.clearDead !== true) {
                return false;
            }
            const removed = clearOperatorStops(cmd.account, root);
            // A resume also clears the swarm's end record of the account (an end like "stopped after 1 runs" holds the
            // same job for good); a death only with clearDead.
            const clearedEnds = opts.clearDeath?.(cmd.account, cmd.clearDead === true) ?? 0;
            const clearedDeaths = clearedEnds + (cmd.clearDead === true ? clearPersistedDeathRecords(cmd.account, root) : 0);
            const cleared = classifier.applyOperatorCommand(cmd, now);
            return cleared || removed > 0 || clearedDeaths > 0 || overlay === undefined;
        }
        case 'pause_side':
            if (cmd.side !== side) return false;
            writeOperatorStop('swarm', cmd.reason ?? `operator pause_side ${cmd.side}`, root);
            return true;
        case 'resume_side':
            if (cmd.side !== side) return false;
            clearOperatorStops('swarm', root);
            return true;
        case 'clear_defect':
            return classifier.applyOperatorCommand(cmd, now);
        case 'override_account': {
            if (cmd.expiresAt <= now) return false;
            const current = readAccountOverrides(root, now);
            const key = cmd.account.toLowerCase();
            if (cmd.activityId === null && cmd.role === undefined) {
                delete current[key];
            } else {
                current[key] = {
                    account: cmd.account,
                    ...(cmd.activityId !== undefined ? { activityId: cmd.activityId } : {}),
                    ...(cmd.role !== undefined ? { role: cmd.role } : {}),
                    issuedAt: cmd.issuedAt,
                    expiresAt: cmd.expiresAt,
                    ...(cmd.reason ? { reason: cmd.reason } : {}),
                };
            }
            writeAccountOverrides(root, current, now);
            return true;
        }
        case 'set_campaign_state': {
            const updated = demandEngine.applyOperatorCommand(cmd);
            const target = demandEngine.campaigns().find((c) => c.id === cmd.campaignId);
            if (target) {
                upsertManifestOverride<Campaign>(
                    campaignOverridesFile(root),
                    'campaigns',
                    validateCampaign,
                    target,
                );
            }
            return updated;
        }
        case 'upsert_campaign': {
            const updated = demandEngine.applyOperatorCommand(cmd);
            upsertManifestOverride<Campaign>(
                campaignOverridesFile(root),
                'campaigns',
                validateCampaign,
                cmd.campaign,
            );
            return updated;
        }
        case 'set_mission_state': {
            const updated = demandEngine.applyOperatorCommand(cmd);
            const target = demandEngine.missions().find((m) => m.id === cmd.missionId);
            if (target) {
                upsertManifestOverride<Mission>(
                    missionOverridesFile(root),
                    'missions',
                    validateMission,
                    target,
                );
            }
            return updated;
        }
        case 'upsert_mission': {
            const updated = demandEngine.applyOperatorCommand(cmd);
            upsertManifestOverride<Mission>(
                missionOverridesFile(root),
                'missions',
                validateMission,
                cmd.mission,
            );
            return updated;
        }
    }
}

export function drainOperatorCommands(opts: {
    readonly root?: string;
    readonly now?: number;
    readonly side?: string;
    readonly classifier: OutcomeClassifier;
    readonly demandEngine: DemandEngine;
    readonly clearDeath?: (account: string, death?: boolean) => number;
}): OperatorCommandApplyResult[] {
    const root = resolve(opts.root ?? repoRoot);
    const now = opts.now ?? Date.now();
    const side = opts.side ?? mySide();
    const dir = operatorCommandsDir(root);
    if (!existsSync(dir)) return [];

    const appliedDir = join(dir, 'applied');
    const rejectedDir = join(dir, 'rejected');
    const entries = readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isFile() && d.name.endsWith('.json'))
        .map((d) => d.name)
        .sort();

    const parsedItems: { file: string; path: string; parsed: unknown }[] = [];
    for (const file of entries) {
        const filePath = join(dir, file);
        const parsed = readJsonSafe(filePath);
        if (parsed === undefined) {
            atomicJson(join(rejectedDir, file), { file, error: 'malformed JSON', rejectedAt: now });
            rmSync(filePath, { force: true });
            continue;
        }
        const errors = validateOperatorCommand(parsed);
        const safeId = isPlainRecord(parsed) && isSafeOperatorCommandId(parsed.id) ? parsed.id : undefined;
        if (errors.length === 0 && isPlainRecord(parsed) && !safeId) {
            errors.push('OperatorCommand.id must match /^[A-Za-z0-9._-]{1,128}$/ without ".."');
        }
        if (errors.length > 0) {
            const rejectName = safeId ? `${safeId}.json` : file;
            atomicJson(join(rejectedDir, rejectName), { file, errors, rejectedAt: now, payload: parsed });
            rmSync(filePath, { force: true });
            continue;
        }
        parsedItems.push({ file, path: filePath, parsed });
    }

    parsedItems.sort((a, b) => {
        const ca = a.parsed as OperatorCommand;
        const cb = b.parsed as OperatorCommand;
        return ca.issuedAt - cb.issuedAt || ca.id.localeCompare(cb.id) || a.file.localeCompare(b.file);
    });

    const results: OperatorCommandApplyResult[] = [];
    for (const item of parsedItems) {
        const cmd = item.parsed as OperatorCommand;
        const receiptPath = join(appliedDir, `${cmd.id}.json`);
        const rejectedReceiptPath = join(rejectedDir, `${cmd.id}.json`);
        if (existsSync(receiptPath) || existsSync(rejectedReceiptPath)) {
            rmSync(item.path, { force: true });
            results.push({ id: cmd.id, file: item.file, kind: cmd.kind, applied: false, duplicate: true, at: now });
            continue;
        }
        try {
            const applied = applyCommand(cmd, {
                root,
                now,
                side,
                classifier: opts.classifier,
                demandEngine: opts.demandEngine,
                clearDeath: opts.clearDeath,
            });
            atomicJson(receiptPath, { ...cmd, appliedAt: now, applied });
            rmSync(item.path, { force: true });
            results.push({ id: cmd.id, file: item.file, kind: cmd.kind, applied, at: now });
        } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            atomicJson(rejectedReceiptPath, { file: item.file, command: cmd, error, rejectedAt: now });
            rmSync(item.path, { force: true });
            results.push({ id: cmd.id, file: item.file, kind: cmd.kind, applied: false, error, at: now });
        }
    }
    return results;
}

const catalogSpotMapCache = new WeakMap<ActivityCatalog, Map<string, string>>();
function spotMapForCatalog(catalog: ActivityCatalog): Map<string, string> {
    let hit = catalogSpotMapCache.get(catalog);
    if (!hit) {
        hit = new Map<string, string>();
        for (const act of catalog.list()) {
            if (act.spotId) hit.set(act.id, act.spotId);
        }
        catalogSpotMapCache.set(catalog, hit);
    }
    return hit;
}

function loadConfirmedLogoutProofs(diagnostics: WorldSnapshotDiagnostics): Map<string, LogoutProof> {
    const out = new Map<string, LogoutProof>();
    const world = diagnostics.snapshot;
    const existingLcRoots = diagnostics.readRoots.lifecycleRoots.filter((r) => existsSync(r));
    if (existingLcRoots.length === 0) return out;
    for (const acct of Object.values(world.accounts)) {
        if (acct.side !== world.side || acct.lifecycle !== 'idle') continue;
        if (diagnostics.accounts[acct.name.toLowerCase()]?.logoutState !== 'confirmed') continue;
        for (const lcRoot of existingLcRoots) {
            const proof = readLogoutProof(acct.name, world.server, { root: lcRoot });
            if (proof.state === 'confirmed') {
                out.set(acct.name.toLowerCase(), proof);
                break;
            }
        }
    }
    return out;
}

function resolveSwarmMaxBots(root: string, explicit?: number): number {
    if (explicit !== undefined && Number.isSafeInteger(explicit) && explicit >= 0) return explicit;
    const planFile = resolve(process.env.SWARM_PLAN ?? join(root, 'swarm.json'));
    const raw = readJsonSafe(planFile);
    if (isPlainRecord(raw) && typeof raw.maxBots === 'number' && Number.isSafeInteger(raw.maxBots) && raw.maxBots >= 0) {
        return raw.maxBots;
    }
    return 25;
}

function combineInfraState(
    classifier: OutcomeClassifier,
    infraBreaker: InfraCircuitBreaker,
    now: number,
): InfraCircuitBreakerState {
    const cls = classifier.canProceedInfra(now);
    const proxyCheck = infraBreaker.canProceed('proxy');
    const drainCheck = infraBreaker.canProceed('server_drain');
    const gitCheck = infraBreaker.canProceed('remote_git_claim');
    // Local scheduling and non-trade bot starts must not freeze on transient remote_git_claim faults;
    // only trip scheduleFleet on proxy/server_drain or sustained remote_git_claim (>= 3 faults).
    const clsTransientGit = !cls.allowed
        && cls.state.reason?.startsWith('claim_authority:')
        && cls.state.consecutiveFaults < 3;
    const clsOpen = !cls.allowed && !clsTransientGit;
    const brkOpen = !proxyCheck.allowed || !drainCheck.allowed;
    if (!clsOpen && !brkOpen) {
        return {
            open: false,
            consecutiveFaults: Math.max(
                clsOpen ? cls.state.consecutiveFaults : 0,
                proxyCheck.consecutiveFailures,
                drainCheck.consecutiveFailures,
                gitCheck.consecutiveFailures,
            ),
        };
    }
    const retryCandidates = [
        clsOpen ? cls.state.retryAt ?? now + cls.waitMs : 0,
        !proxyCheck.allowed ? proxyCheck.openUntil : 0,
        !drainCheck.allowed ? drainCheck.openUntil : 0,
    ];
    const retryAt = Math.max(...retryCandidates);
    const reasons = [
        clsOpen ? cls.state.reason : undefined,
        !proxyCheck.allowed ? proxyCheck.reason : undefined,
        !drainCheck.allowed ? drainCheck.reason : undefined,
    ].filter((r): r is string => Boolean(r));
    return {
        open: true,
        trippedAt: cls.state.trippedAt ?? now,
        retryAt,
        consecutiveFaults: Math.max(
            clsOpen ? cls.state.consecutiveFaults : 0,
            proxyCheck.consecutiveFailures,
            drainCheck.consecutiveFailures,
            1,
        ),
        ...(reasons.length > 0 ? { reason: reasons.join('; ') } : {}),
    };
}

function applyAccountOverridesToWorld(
    world: WorldSnapshot,
    overrides: Readonly<Record<string, AccountOverrideRecord>>,
): WorldSnapshot {
    if (Object.keys(overrides).length === 0) return world;
    const nextAccounts = { ...world.accounts };
    for (const [name, acct] of Object.entries(world.accounts)) {
        if (acct.protectedClock || acct.role === 'main') continue;
        const ov = overrides[name.toLowerCase()];
        if (ov?.role && ov.role !== 'main' && ov.role !== acct.role) {
            nextAccounts[name] = { ...acct, role: ov.role };
        }
    }
    return { ...world, accounts: nextAccounts };
}

export function applyActivityOverridesToPlan(
    plan: FleetPlan,
    input: {
        readonly world: WorldSnapshot;
        readonly overrides: Readonly<Record<string, AccountOverrideRecord>>;
        readonly catalog: ActivityCatalog;
        readonly demands: readonly ReturnType<DemandEngine['activeDemands']>[number][];
        readonly campaigns: readonly Campaign[];
        readonly defects: readonly ReturnType<OutcomeClassifier['quarantinedDefects']>[number][];
        readonly rateStore: RateStore;
        readonly marketQuotes: MarketQuotesMap;
        readonly minTrust: TrustTier;
        readonly allowExperimentalFallback: boolean;
        readonly ignoreSideStop?: boolean;
        readonly infraCircuitBreaker?: InfraCircuitBreakerState;
        readonly runningTradeAccounts?: ReadonlySet<string>;
    },
): FleetPlan {
    if (Object.keys(input.overrides).length === 0) return plan;
    const sideStopped = input.world.fleetSides?.[input.world.side]?.stopped === true && !input.ignoreSideStop;
    const infraOpen = input.infraCircuitBreaker?.open === true
        && (input.infraCircuitBreaker.retryAt === undefined || input.world.at < input.infraCircuitBreaker.retryAt);
    if (sideStopped || infraOpen) return plan;

    const nextAccountPlans: Record<string, AccountPlan> = { ...plan.accountPlans };
    const nextSpotAllocations: Record<string, string[]> = {};
    for (const [spot, accts] of Object.entries(plan.spotAllocations)) {
        nextSpotAllocations[spot] = [...accts];
    }
    const spotForPlan = (p: AccountPlan | undefined): string | undefined => {
        const work = p?.steps.find((s) => s.stepKind === 'work');
        return work?.stepKind === 'work' ? input.catalog.get(work.activityId)?.spotId : undefined;
    };
    const removeAccountFromSpots = (account: string) => {
        const lower = account.toLowerCase();
        for (const [spot, accts] of Object.entries(nextSpotAllocations)) {
            const filtered = accts.filter((a) => a.toLowerCase() !== lower);
            if (filtered.length > 0) nextSpotAllocations[spot] = filtered;
            else delete nextSpotAllocations[spot];
        }
    };
    const spotHasCapacity = (act: ActivityDefinition, account: string): boolean => {
        if (!act.spotId || !act.maxConcurrentAccounts) return true;
        const lower = account.toLowerCase();
        const remote = input.world.spotOccupancy?.[act.spotId] ?? 0;
        const local = (nextSpotAllocations[act.spotId] ?? []).filter((a) => a.toLowerCase() !== lower).length;
        return remote + local < act.maxConcurrentAccounts;
    };
    const recordAccountSpot = (act: ActivityDefinition, account: string) => {
        removeAccountFromSpots(account);
        if (!act.spotId) return;
        const list = nextSpotAllocations[act.spotId] ?? [];
        if (!list.some((a) => a.toLowerCase() === account.toLowerCase())) list.push(account);
        nextSpotAllocations[act.spotId] = list;
    };

    const worldAccountList = Object.values(input.world.accounts);
    const worldAccountByLower = new Map<string, (typeof worldAccountList)[number]>();
    const inTradeAccounts = new Set<string>();
    for (const a of worldAccountList) {
        const lower = a.name.toLowerCase();
        worldAccountByLower.set(lower, a);
        if (
            a.side === input.world.side
            && a.lifecycle === 'in_trade'
            && canProtectedAccountLaunch(a, input.campaigns, input.world).allowed
        ) {
            inTradeAccounts.add(lower);
        }
    }
    const collectAssignedIdleDonors = (orders: readonly TransferOrder[]): Set<string> => {
        const donors = new Set<string>();
        for (const ord of orders) {
            const lower = ord.from.toLowerCase();
            const donorAcct = worldAccountByLower.get(lower);
            if (
                donorAcct
                && donorAcct.side === input.world.side
                && !inTradeAccounts.has(lower)
                && (nextAccountPlans[donorAcct.name]?.steps.length ?? 0) === 0
            ) {
                donors.add(lower);
            }
        }
        return donors;
    };
    const assignedIdleDonors = collectAssignedIdleDonors(plan.transferOrders);
    const quarantinedFor = (activityId: string, account: string): boolean =>
        input.defects.some((d) => d.activityId === activityId && defectBlocksAccount(d, account, input.world.at));
    const reservedInTradeCount = input.runningTradeAccounts !== undefined
        ? [...inTradeAccounts].filter((lower) => input.runningTradeAccounts!.has(lower)).length
        : Math.min(inTradeAccounts.size, MAX_CONCURRENT_TRADE_SLOTS);
    const reservedSlotCount = reservedInTradeCount + assignedIdleDonors.size;
    const nextHeld: Record<string, string> = { ...plan.heldAccounts };
    const plansInSlots = () => Object.values(nextAccountPlans).filter((p) => p.steps.length > 0 && !(p.account in nextHeld)).length;
    let usedSlots = reservedSlotCount + plansInSlots();
    const overriddenRecipients = new Set<string>();
    let changed = false;

    for (const acct of worldAccountList) {
        if (acct.side !== input.world.side) continue;
        const ov = input.overrides[acct.name.toLowerCase()];
        if (!ov || !ov.activityId) continue;
        if (
            acct.lifecycle === 'paused_owner'
            || acct.lifecycle === 'reserved'
            || acct.lifecycle === 'dead'
            || acct.lifecycle === 'in_trade'
            || assignedIdleDonors.has(acct.name.toLowerCase())
        ) continue;
        if (acct.lifecycle === 'needs_logout_recovery' || acct.lifecycle === 'needs_location_recovery') continue;
        if (!canProtectedAccountLaunch(acct, input.campaigns, input.world).allowed) continue;

        // A held plan is in no slot, so the override that replaces it takes one.
        const alreadySelected = (nextAccountPlans[acct.name]?.steps.length ?? 0) > 0 && !(acct.name in nextHeld);
        if (!alreadySelected && usedSlots >= plan.maxBots) continue;

        // The operator named this account's work. When that work cannot run now, the account waits idle: it does not
        // fall back to the scheduler's plan. Pocketpython, overridden to logistics:bank-all for the Varrock West
        // muster, went fishing once a cooldown blocked the override.
        const holdIdle = (why: string) => {
            if ((nextAccountPlans[acct.name]?.steps.length ?? 0) === 0) return;
            nextAccountPlans[acct.name] = { account: acct.name, steps: [], scorePerHour: 0, idleReason: `override ${ov.activityId} blocked: ${why}` };
            removeAccountFromSpots(acct.name);
            overriddenRecipients.add(acct.name.toLowerCase());
            changed = true;
        };
        const act = input.catalog.get(ov.activityId);
        if (!act) { holdIdle('unknown activity'); continue; }
        if ((acct.protectedClock || isProtectedAccountName(acct.name)) && act.protectedAllowed !== true) continue;
        if (quarantinedFor(act.id, acct.name)) { holdIdle('quarantined defect'); continue; }
        if (!spotHasCapacity(act, acct.name)) { holdIdle('spot full'); continue; }

        const planned = planAccount(acct, {
            world: input.world,
            activities: [act],
            demands: input.demands,
            campaigns: input.campaigns,
            defects: input.defects,
            rateStore: input.rateStore,
            marketQuotes: input.marketQuotes,
            excludedAcquireSources: new Set(['hub_banker']),
            minTrust: 'experimental',
            allowExperimentalFallback: true,
        });
        if (planned.steps.length > 0) {
            nextAccountPlans[acct.name] = planned;
            delete nextHeld[acct.name];
            overriddenRecipients.add(acct.name.toLowerCase());
            const plannedSpot = spotForPlan(planned);
            if (plannedSpot) recordAccountSpot(input.catalog.get(planned.steps.find((s) => s.stepKind === 'work')!.activityId) ?? act, acct.name);
            else removeAccountFromSpots(acct.name);
            if (!alreadySelected) usedSlots += 1;
            changed = true;
            continue;
        }
        if (planned.idleReason && BLOCKED_OVERRIDE_REASON_RE.test(planned.idleReason)) {
            holdIdle(planned.idleReason);
            continue;
        }
        const pre = activityPreflightFromConfig(acct, act, input.world, 1);
        const stoppers = pre.blockers.filter((b) =>
            b.kind === 'protected_clock'
            || b.kind === 'max_level_cap'
            || b.kind === 'cooldown_active'
            || b.kind === 'capacity_full'
            || b.kind === 'invalid_config',
        );
        if (stoppers.length) {
            holdIdle(stoppers.map((b) => b.kind).join(','));
            continue;
        }
        const syntheticScore = Math.max(1, nextAccountPlans[acct.name]?.scorePerHour ?? 100);
        const synthetic: AccountPlan = {
            account: acct.name,
            demandId: input.demands[0]?.id ?? 'override:operator',
            steps: [
                {
                    stepKind: 'work',
                    activityId: act.id,
                    demandId: input.demands[0]?.id ?? 'override:operator',
                    workerId: act.workerId,
                    batchUnits: 1,
                    estimatedTicks: Math.max(1, act.baselineRate.setupTicks),
                    expectedValuePerHour: syntheticScore,
                    config: act.config,
                },
            ],
            scorePerHour: syntheticScore,
            retentionMarginApplied: true,
        };
        nextAccountPlans[acct.name] = synthetic;
        delete nextHeld[acct.name];
        overriddenRecipients.add(acct.name.toLowerCase());
        recordAccountSpot(act, acct.name);
        if (!alreadySelected) usedSlots += 1;
        changed = true;
    }

    if (!changed) return plan;
    const nextTransferOrders = plan.transferOrders.filter((ord) => !overriddenRecipients.has(ord.to.toLowerCase()));
    const nextReservedCount = reservedInTradeCount + collectAssignedIdleDonors(nextTransferOrders).size;
    const { heldAccounts: _held, ...rest } = plan;
    return {
        ...rest,
        accountPlans: nextAccountPlans,
        spotAllocations: nextSpotAllocations,
        transferOrders: nextTransferOrders,
        selectedSlots: Math.min(plan.maxBots, nextReservedCount + plansInSlots()),
        ...(Object.keys(nextHeld).length > 0 ? { heldAccounts: nextHeld } : {}),
    };
}

// The worker entry files that a work step of this activity starts (the job builder: dispatchPlannedStep, then
// swarm.ts workerEntries). A hold saved without entry files takes them for its release check; undefined when the
// catalog has no such activity or the route does not resolve. A quest gets none: every quest runs on one sweep
// worker, so any quest fix changes that release, and a lift from it would probe each held quest at once.
export function activityWorkerEntries(catalog: ActivityCatalog, root: string): (activityId: string) => string[] | undefined {
    const memo = new Map<string, string[] | undefined>();
    return (activityId) => {
        if (memo.has(activityId)) return memo.get(activityId);
        let entries: string[] | undefined;
        const act = catalog.get(activityId);
        if (act) {
            try {
                const inv = dispatchPlannedStep('release-probe', {
                    stepKind: 'work',
                    activityId,
                    demandId: 'release-probe',
                    workerId: act.workerId,
                    batchUnits: Math.max(1, act.baselineRate.minBatchUnits),
                    estimatedTicks: 1,
                    expectedValuePerHour: 0,
                    config: act.config ?? {},
                }, { catalog });
                entries = workerEntries(inv.step.script, inv.step.args, root);
            } catch {
                entries = undefined;
            }
        }
        const found = entries?.length ? entries : undefined;
        memo.set(activityId, found);
        return found;
    };
}

/**
 * Runs WorkerModule.preflight via dispatchAccountPlan before buildFleetState so any preflight-blocked
 * plan is evicted from activeChains/spotAllocations and recorded in idleReasons + heldAccounts instead of silently dropping at spawn.
 * Operator activity overrides preserve missing_supply tolerances matching applyActivityOverridesToPlan.
 */
export function applyDispatchedPreflightBlocks(
    fleetPlan: FleetPlan,
    catalog: ActivityCatalog,
    world: WorldSnapshot,
    overrides: Readonly<Record<string, AccountOverrideRecord>> = {},
): { fleetPlan: FleetPlan; dispatchedPlans: Record<string, DispatchedAccountPlan> } {
    const dispatchedPlans: Record<string, DispatchedAccountPlan> = {};
    let blockedCount = 0;
    let nextAccountPlans: Record<string, AccountPlan> | undefined;
    let nextHeldAccounts: Record<string, string> | undefined;
    let nextSpotAllocations: Record<string, readonly string[]> | undefined;

    for (const [acctName, plan] of Object.entries(fleetPlan.accountPlans)) {
        if (plan.steps.length === 0) continue;
        const acct = world.accounts[acctName] ?? world.accounts[acctName.toLowerCase()];
        const dispatched = dispatchAccountPlan(plan, { catalog, account: acct, world });
        if (dispatched.preflight && !dispatched.preflight.ok) {
            const hasActivityOverride = Boolean(overrides[acctName.toLowerCase()]?.activityId);
            const softSupplyOnly = hasActivityOverride
                && dispatched.preflight.blockers.length > 0
                && dispatched.preflight.blockers.every(b => b.kind === 'missing_supply');
            if (softSupplyOnly) {
                dispatchedPlans[acctName] = {
                    ...dispatched,
                    warnings: [
                        ...dispatched.warnings,
                        ...dispatched.preflight.blockers.map(b => b.message ?? b.kind),
                    ],
                    preflight: {
                        ok: true,
                        blockers: [],
                    },
                };
                continue;
            }
            dispatchedPlans[acctName] = dispatched;
            blockedCount++;
            nextAccountPlans ??= { ...fleetPlan.accountPlans };
            nextHeldAccounts ??= { ...(fleetPlan.heldAccounts ?? {}) };
            nextSpotAllocations ??= { ...fleetPlan.spotAllocations };
            const detail = dispatched.preflight.blockers.map(b => b.message ?? b.kind).filter(Boolean).join('; ') || 'preflight failed';
            const reason = `worker preflight blocked: ${detail}`;
            nextAccountPlans[acctName] = { ...plan, steps: [], idleReason: reason };
            nextHeldAccounts[acctName] = reason;
            const lowerAcct = acctName.toLowerCase();
            for (const [spot, holders] of Object.entries(nextSpotAllocations)) {
                const filtered = holders.filter(h => h.toLowerCase() !== lowerAcct);
                if (filtered.length !== holders.length) {
                    if (filtered.length === 0) delete nextSpotAllocations[spot];
                    else nextSpotAllocations[spot] = filtered;
                }
            }
        } else {
            dispatchedPlans[acctName] = dispatched;
        }
    }

    if (blockedCount === 0) {
        return { fleetPlan, dispatchedPlans };
    }
    return {
        fleetPlan: {
            ...fleetPlan,
            accountPlans: nextAccountPlans!,
            heldAccounts: nextHeldAccounts,
            spotAllocations: nextSpotAllocations!,
            selectedSlots: Math.max(0, fleetPlan.selectedSlots - blockedCount),
        },
        dispatchedPlans,
    };
}

// Adds the wall time since the last mark to into[name]. With no record, a mark does nothing.
export function phaseTimer(into?: Record<string, number>): (name: string) => void {
    if (!into) return () => {};
    let at = performance.now();
    return (name) => { const t = performance.now(); into[name] = (into[name] ?? 0) + t - at; at = t; };
}

export function runBrainCycle(opts: BrainCycleOptions = {}): BrainCycleResult {
    const phase = phaseTimer(opts.phaseMs);
    const root = resolve(opts.root ?? repoRoot);
    const now = opts.now ?? Date.now();
    const side = opts.side ?? mySide();
    const server = (opts.server ?? DEFAULT_LIVE_SERVER).toLowerCase();
    const persist = opts.persist !== false;
    const consumeCommands = opts.consumeCommands ?? persist;

    const knowledgeRoot = existsSync(join(root, 'knowledge', 'items.json')) ? root : repoRoot;
    const catalog = opts.catalog ?? defaultActivityCatalog(knowledgeRoot);
    const activitySpotById = spotMapForCatalog(catalog);
    const rateStore = opts.rateStore ?? createRateStore({ catalog, root, persist });
    const classifier = opts.classifier ?? new OutcomeClassifier({ rateStore, root, persist });
    const infraBreaker =
        opts.infraBreaker ??
        new InfraCircuitBreaker({ stateFile: join(liveRoot(root), 'infra-circuit-breaker.json'), now: () => now });

    const campaigns = loadCampaignManifests({ root, now });
    const missions = loadMissionManifests({ root, now });
    const demandEngine = createDemandEngine({ catalog, rateStore, campaigns, missions, root });
    phase('manifests');

    const appliedCommands = consumeCommands
        ? drainOperatorCommands({ root, now, side, classifier, demandEngine, clearDeath: opts.clearDeath })
        : [];
    phase('commands');

    const diagnostics = inspectWorldSnapshot({
        root,
        now,
        side,
        server,
        activitySpotById,
        ...(opts.fleetDir !== undefined ? { fleetDir: opts.fleetDir } : {}),
        ...(opts.activeAccounts !== undefined ? { activeAccounts: opts.activeAccounts } : {}),
        ...(opts.activeTransfers !== undefined ? { activeTransfers: opts.activeTransfers } : {}),
        marketCooldowns: classifier.activeMarketCooldowns(now),
    });
    phase('world');

    const overrides = readAccountOverrides(root, now);
    const worldWithOutcomes = classifier.applyToSnapshot(diagnostics.snapshot, now);
    const world = applyAccountOverridesToWorld(worldWithOutcomes, overrides);
    phase('outcomes');

    classifier.liftChangedReleaseHolds(opts.releaseOf ?? ((entries) => cachedReleaseFor(entries, root)), now, activityWorkerEntries(catalog, root));
    const defects = classifier.quarantinedDefects(now);
    const infraState = combineInfraState(classifier, infraBreaker, now);
    const marketQuotes = opts.marketQuotes ?? loadMarketQuotesFromRoot(root, now);
    phase('holds');
    const demands = demandEngine.activeDemands(world, { marketQuotes });
    phase('demands');
    const logoutProofs = loadConfirmedLogoutProofs(diagnostics);
    const maxBots = resolveSwarmMaxBots(root, opts.maxBots);
    const minTrust: TrustTier = opts.minTrust ?? 'practice_passed';
    const allowExperimentalFallback = opts.allowExperimentalFallback ?? false;

    const runningTradeAccounts = new Set<string>();
    for (const acct of Object.values(world.accounts)) {
        if (acct.side !== side || acct.lifecycle !== 'in_trade') continue;
        const lower = acct.name.toLowerCase();
        if (diagnostics.accounts[lower]?.running === true) {
            runningTradeAccounts.add(lower);
        }
    }
    const exhaustedRecoveryAccounts = opts.recoveryBudgetExhaustedAccounts ?? recoveryBudgetExhaustedAccounts(root, { now });
    phase('inputs');

    const scheduledPlan = scheduleFleet({
        world,
        activities: catalog.list(),
        demands,
        campaigns: demandEngine.campaigns(),
        missions: demandEngine.missions(),
        defects,
        maxBots,
        ignoreSideStop: opts.ignoreSideStop,
        retentionMarginRatio: DEFAULT_RETENTION_MARGIN_RATIO,
        rateStore,
        infraCircuitBreaker: infraState,
        marketQuotes,
        requireMarketQuote: true,
        logoutProofs,
        recentTransfers: opts.recentTransfers,
        stationedHubBankers: opts.stationedHubBankers,
        minTrust,
        allowExperimentalFallback,
        heldPlan: opts.heldPlan,
        transferPartyHold: opts.transferPartyHold,
        runningTradeAccounts,
        recoveryBudgetExhaustedAccounts: exhaustedRecoveryAccounts,
    });
    phase('schedule');

    const overriddenPlan = applyActivityOverridesToPlan(scheduledPlan, {
        world,
        overrides,
        catalog,
        demands,
        campaigns: demandEngine.campaigns(),
        defects,
        rateStore,
        marketQuotes,
        minTrust,
        allowExperimentalFallback,
        ignoreSideStop: opts.ignoreSideStop,
        infraCircuitBreaker: infraState,
        runningTradeAccounts,
    });

    const { fleetPlan, dispatchedPlans } = applyDispatchedPreflightBlocks(overriddenPlan, catalog, world, overrides);
    phase('overrides');

    const fleetState = buildFleetState(fleetPlan, {
        world,
        goals: demands,
        campaigns: demandEngine.campaigns(),
        missions: demandEngine.missions(),
        defects,
        infraCircuitBreaker: infraState,
        rateStats: rateStore.summary(),
    });

    const stateErrors = validateFleetState(fleetState);
    if (stateErrors.length > 0) {
        throw new Error(`Brain cycle produced invalid FleetState: ${stateErrors.join('; ')}`);
    }
    phase('state');

    if (persist) {
        if (fleetPlan.transferOrders.length > 0) {
            materializeBrainTransferOrders(fleetPlan.transferOrders, {
                fleetDir: diagnostics.readRoots.fleetDir,
                side,
                world,
                now,
            });
        }
        atomicJson(fleetStateFile(root), fleetState);
    }

    if (opts.persist !== false) {
        Bun.gc(false);
    }
    phase('persist');
    return {
        fleetState,
        fleetPlan,
        world,
        diagnostics,
        appliedCommands,
        dispatchedPlans,
        overrides,
    };
}

export function materializeBrainTransferOrders(
    orders: readonly TransferOrder[],
    opts: {
        readonly fleetDir: string;
        readonly side: string;
        readonly world: WorldSnapshot;
        readonly now: number;
    },
): { written: string[]; skipped: string[] } {
    const written: string[] = [];
    const skipped: string[] = [];
    if (orders.length === 0) return { written, skipped };

    const nowWall = Date.now();
    const ordersDir = join(opts.fleetDir, 'orders');
    const receiptsDir = join(opts.fleetDir, 'receipts');
    const activePairItemKeys = new Set<string>();
    const existingOrderFiles = new Set<string>();
    const activeOrders: Order[] = [];
    const seenOrderPaths = new Set<string>();
    if (existsSync(ordersDir)) {
        try {
            for (const f of readdirSync(ordersDir)) {
                if (!f.endsWith('.json')) continue;
                existingOrderFiles.add(f);
                const full = join(ordersDir, f);
                seenOrderPaths.add(full);
                let st;
                try { st = statSync(full); } catch { continue; }
                const expired = expiredOrderStampCache.get(f);
                if (expired !== undefined) {
                    const p0 = expired.indexOf('\t');
                    const p1 = expired.indexOf('\t', p0 + 1);
                    if (
                        Number(expired.slice(0, p0)) === st.mtimeMs
                        && Number(expired.slice(p0 + 1, p1)) === st.size
                        && opts.now >= Number(expired.slice(p1 + 1))
                    ) {
                        continue;
                    }
                }
                const ord = readCachedActiveJson(activeOrderJsonCache, full, nowWall) as Order | undefined;
                if (!validOrder(ord) || opts.now >= ord.end) {
                    const end = validOrder(ord) ? ord.end : 0;
                    expiredOrderStampCache.set(f, `${st.mtimeMs}\t${st.size}\t${end}`);
                    activeOrderJsonCache.delete(full);
                    continue;
                }
                expiredOrderStampCache.delete(f);
                activeOrders.push(ord);
            }
        } catch { /* unreadable orders */ }
    }
    for (const key of expiredOrderStampCache.keys()) if (!existingOrderFiles.has(key)) expiredOrderStampCache.delete(key);
    for (const key of activeOrderJsonCache.keys()) if (!seenOrderPaths.has(key)) activeOrderJsonCache.delete(key);

    const activeOrderIds = new Set(activeOrders.map((ord) => ord.id));
    const receiptsByOrderId = new Map<string, Receipt[]>();
    const seenReceiptPaths = new Set<string>();
    if (activeOrderIds.size > 0 && existsSync(receiptsDir)) {
        try {
            for (const f of readdirSync(receiptsDir)) {
                if (!f.endsWith('.json')) continue;
                const dot = f.lastIndexOf('.', f.length - 6);
                if (dot <= 0 || !activeOrderIds.has(f.slice(0, dot))) continue;
                const full = join(receiptsDir, f);
                seenReceiptPaths.add(full);
                const rec = readCachedActiveJson(activeReceiptJsonCache, full, nowWall) as Receipt | undefined;
                if (!rec || typeof rec.id !== 'string') continue;
                const list = receiptsByOrderId.get(rec.id) ?? [];
                list.push(rec);
                receiptsByOrderId.set(rec.id, list);
            }
        } catch { /* unreadable receipts */ }
    }
    for (const key of activeReceiptJsonCache.keys()) if (!seenReceiptPaths.has(key)) activeReceiptJsonCache.delete(key);

    for (const ord of activeOrders) {
        const orderReceipts = receiptsByOrderId.get(ord.id) ?? [];
        const settlement = tradeSettlement(ord, orderReceipts, opts.now);
        if (settlement.state === 'pending' || (settlement.state === 'legacy' && orderReceipts.length === 0)) {
            const itemKey = ord.itemId !== undefined ? String(ord.itemId) : ord.item.toLowerCase();
            activePairItemKeys.add(`${ord.from.toLowerCase()}|${ord.to.toLowerCase()}|${itemKey}`);
            for (const line of ord.extra ?? []) {
                const extraKey = line.itemId !== undefined ? String(line.itemId) : line.item.toLowerCase();
                activePairItemKeys.add(`${ord.from.toLowerCase()}|${ord.to.toLowerCase()}|${extraKey}`);
            }
        }
    }

    let itemsMap: ReturnType<typeof loadItemsMap> | null = null;
    const getItemsMap = () => (itemsMap ??= loadItemsMap());
    let sideByLower: Map<string, string> | null = null;
    const lookupSide = (name: string): string => {
        const direct = opts.world.accounts[name] ?? opts.world.accounts[name.toLowerCase()];
        if (direct) return direct.side;
        if (!sideByLower) {
            sideByLower = new Map<string, string>();
            for (const a of Object.values(opts.world.accounts)) {
                sideByLower.set(a.name.toLowerCase(), a.side);
            }
        }
        return sideByLower.get(name.toLowerCase()) ?? opts.side;
    };

    // Consolidate distinct item lines sharing the same (from, to, hub) before emitting order files, while
    // skipping any order already covered by an active or previously staged pair+item key.
    const consolidated: TransferOrder[] = [];
    const byPairHub = new Map<string, TransferOrder>();
    for (const order of orders) {
        if (order.items.length === 0 || opts.now >= order.expiresAt) {
            skipped.push(order.id);
            continue;
        }
        const first = order.items[0]!;
        const dedupKey = `${order.from.toLowerCase()}|${order.to.toLowerCase()}|${first.itemId}`;
        const orderFileName = `${order.id}.json`;
        if (activePairItemKeys.has(dedupKey) || existingOrderFiles.has(orderFileName) || existsSync(join(ordersDir, orderFileName))) {
            skipped.push(order.id);
            continue;
        }
        const pairHubKey = `${order.from.toLowerCase()}|${order.to.toLowerCase()}|${order.hub}`;
        const prev = byPairHub.get(pairHubKey);
        if (prev && prev.items.length < MAX_ORDER_LINES) {
            const prevIds = new Set(prev.items.map((l) => l.itemId));
            const newLines = order.items.filter((l) => !prevIds.has(l.itemId) && !activePairItemKeys.has(`${order.from.toLowerCase()}|${order.to.toLowerCase()}|${l.itemId}`));
            const room = MAX_ORDER_LINES - prev.items.length;
            if (newLines.length > 0 && room > 0) {
                const take = newLines.slice(0, room);
                const updated: TransferOrder = {
                    ...prev,
                    items: [...prev.items, ...take],
                    expiresAt: Math.max(prev.expiresAt, order.expiresAt),
                    reason: `${prev.reason}; ${order.reason}`,
                };
                const idx = consolidated.indexOf(prev);
                if (idx >= 0) consolidated[idx] = updated;
                byPairHub.set(pairHubKey, updated);
                for (const l of take) activePairItemKeys.add(`${order.from.toLowerCase()}|${order.to.toLowerCase()}|${l.itemId}`);
                skipped.push(order.id);
                continue;
            }
        }
        consolidated.push(order);
        byPairHub.set(pairHubKey, order);
        for (const l of order.items) activePairItemKeys.add(`${order.from.toLowerCase()}|${order.to.toLowerCase()}|${l.itemId}`);
    }

    for (const order of consolidated) {
        const first = order.items[0]!;
        const orderFileName = `${order.id}.json`;
        const orderFile = join(ordersDir, orderFileName);
        if (existingOrderFiles.has(orderFileName) || existsSync(orderFile)) {
            skipped.push(order.id);
            continue;
        }

        const resolvedItems = getItemsMap();
        const firstItemName = first.itemName ?? resolvedItems.get(first.itemId)?.name ?? `item:${first.itemId}`;
        const hubSpec = HUB_BANKER_LOCATIONS[order.hub];
        if (!hubSpec) {
            skipped.push(order.id);
            continue;
        }
        const [meetFrom, meetTo] = hubSpec.meetTiles;
        const fromSide = lookupSide(order.from);
        const toSide = lookupSide(order.to);
        const bothLocal = fromSide === opts.side && toSide === opts.side;
        const extra = order.items.slice(1).map((line) => ({
            item: line.itemName ?? resolvedItems.get(line.itemId)?.name ?? `item:${line.itemId}`,
            count: line.count,
            itemId: line.itemId,
        }));

        const built: Order = {
            id: order.id,
            server: order.server,
            from: order.from,
            to: order.to,
            item: firstItemName,
            count: first.count,
            itemId: first.itemId,
            ...(extra.length > 0 ? { extra } : {}),
            start: opts.now,
            end: order.expiresAt,
            meet: [
                { x: meetFrom.x, z: meetFrom.z, level: meetFrom.level },
                { x: meetTo.x, z: meetTo.z, level: meetTo.level },
            ],
            ...(bothLocal ? { takerWaits: true } : {}),
        };
        if (!validOrder(built)) {
            skipped.push(order.id);
            continue;
        }
        mkdirSync(ordersDir, { recursive: true });
        atomicJson(orderFile, built);
        written.push(order.id);
    }

    return { written, skipped };
}

export function recordWorkerOutcome(opts: {
    readonly root?: string;
    readonly classifier?: OutcomeClassifier;
    readonly rateStore?: RateStore;
    readonly catalog?: ActivityCatalog;
    readonly raw: RawWorkerExitInput;
    readonly now?: number;
    readonly domain?: 'practice' | 'live';
    readonly workerRelease?: string;
    readonly workerEntries?: readonly string[];
    readonly persist?: boolean;
}): OutcomeClassificationResult {
    const root = resolve(opts.root ?? repoRoot);
    const persist = opts.persist !== false;
    const knowledgeRoot = existsSync(join(root, 'knowledge', 'items.json')) ? root : repoRoot;
    const catalog = opts.catalog ?? defaultActivityCatalog(knowledgeRoot);
    const rateStore = opts.rateStore ?? createRateStore({ catalog, root, persist });
    const classifier = opts.classifier ?? new OutcomeClassifier({ rateStore, root, persist });
    return classifier.classifyAndApplyRaw(opts.raw, {
        now: opts.now ?? Date.now(),
        domain: opts.domain ?? 'live',
        ...(opts.workerRelease ? { workerRelease: opts.workerRelease } : {}),
        ...(opts.workerEntries?.length ? { workerEntries: opts.workerEntries } : {}),
    });
}

export interface DeathTriageEntry {
    readonly account: string;
    readonly protectedAccount: boolean;
    readonly sources: readonly ('outcome_overlay' | 'swarm_deaths' | 'pvp_deaths')[];
    readonly at?: number;
    readonly reason?: string;
    readonly script?: string;
}

export function listDeadAccounts(opts: { readonly root?: string; readonly now?: number } = {}): DeathTriageEntry[] {
    const root = resolve(opts.root ?? repoRoot);
    const now = opts.now ?? Date.now();
    const byLower = new Map<string, {
        account: string;
        sources: Set<'outcome_overlay' | 'swarm_deaths' | 'pvp_deaths'>;
        at?: number;
        reason?: string;
        script?: string;
    }>();

    const merge = (
        account: string,
        source: 'outcome_overlay' | 'swarm_deaths' | 'pvp_deaths',
        meta?: { at?: number; reason?: string; script?: string },
    ) => {
        const lower = account.toLowerCase();
        const prev = byLower.get(lower);
        if (!prev) {
            byLower.set(lower, {
                account,
                sources: new Set([source]),
                ...(meta?.at !== undefined ? { at: meta.at } : {}),
                ...(meta?.reason !== undefined ? { reason: meta.reason } : {}),
                ...(meta?.script !== undefined ? { script: meta.script } : {}),
            });
            return;
        }
        prev.sources.add(source);
        if (meta?.at !== undefined && (prev.at === undefined || meta.at > prev.at)) {
            prev.at = meta.at;
            if (meta.reason) prev.reason = meta.reason;
            if (meta.script) prev.script = meta.script;
        } else {
            if (!prev.reason && meta?.reason) prev.reason = meta.reason;
            if (!prev.script && meta?.script) prev.script = meta.script;
        }
    };

    try {
        const classifier = new OutcomeClassifier({ root, persist: false });
        const snap = classifier.snapshotState(now);
        for (const [acctLower, overlay] of Object.entries(snap.accountOverlays)) {
            if (overlay.lifecycleOverride === 'dead') {
                const deadHold = overlay.holds[0];
                merge(acctLower, 'outcome_overlay', {
                    ...(deadHold ? { at: deadHold.createdAt, reason: deadHold.reason } : { reason: 'dead lifecycle override' }),
                });
            }
        }
    } catch { /* unreadable outcome-state */ }

    for (const file of [join(liveRoot(root), 'swarm-deaths.json'), join(practiceRoot(root), 'swarm-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!isPlainRecord(parsed)) continue;
        for (const [name, entry] of Object.entries(parsed)) {
            if (isPlainRecord(entry) && typeof entry.reason === 'string' && /^died\b/i.test(entry.reason.trim())) {
                merge(name, 'swarm_deaths', {
                    ...(typeof entry.at === 'number' && Number.isFinite(entry.at) ? { at: entry.at } : {}),
                    reason: entry.reason,
                });
            }
        }
    }

    for (const file of [join(liveRoot(root), 'pvp-deaths.json'), join(practiceRoot(root), 'pvp-deaths.json')]) {
        const parsed = readJsonSafe(file);
        if (!Array.isArray(parsed)) continue;
        for (const entry of parsed) {
            if (isPlainRecord(entry) && entry.schema === PVP_DEATH_SCHEMA && typeof entry.account === 'string') {
                merge(entry.account, 'pvp_deaths', {
                    ...(typeof entry.at === 'number' && Number.isFinite(entry.at) ? { at: entry.at } : {}),
                    ...(typeof entry.script === 'string' ? { script: entry.script } : {}),
                    reason: typeof entry.script === 'string' ? `pvp death (${entry.script})` : 'pvp death',
                });
            }
        }
    }

    return [...byLower.values()]
        .map((row) => ({
            account: row.account,
            protectedAccount: isProtectedAccountName(row.account),
            sources: [...row.sources].sort(),
            ...(row.at !== undefined ? { at: row.at } : {}),
            ...(row.reason !== undefined ? { reason: row.reason } : {}),
            ...(row.script !== undefined ? { script: row.script } : {}),
        }))
        .sort((a, b) => a.account.localeCompare(b.account));
}

export function queueBatchClearDead(opts: {
    readonly root?: string;
    readonly accounts?: readonly string[];
    readonly helpersOnly?: boolean;
    readonly now?: number;
    readonly issuedBy?: string;
    readonly reason?: string;
} = {}): { queued: string[]; skippedProtected: string[]; files: string[] } {
    const root = resolve(opts.root ?? repoRoot);
    const now = opts.now ?? Date.now();
    const helpersOnly = opts.helpersOnly !== false;
    const issuedBy = opts.issuedBy ?? 'death_triage_cli';
    const candidates = opts.accounts && opts.accounts.length > 0
        ? [...new Set(opts.accounts.map((a) => a.trim()).filter(Boolean))]
        : listDeadAccounts({ root, now }).map((d) => d.account);

    const queued: string[] = [];
    const skippedProtected: string[] = [];
    const files: string[] = [];
    const cmdDir = operatorCommandsDir(root);

    for (const account of candidates) {
        if (helpersOnly && isProtectedAccountName(account)) {
            skippedProtected.push(account);
            continue;
        }
        mkdirSync(cmdDir, { recursive: true });
        const safeAccount = account.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
        const id = `clear-dead-${safeAccount}-${now}-${queued.length}`;
        const cmd: OperatorCommand = {
            schemaVersion: 1,
            id,
            kind: 'resume_account',
            account,
            clearDead: true,
            issuedAt: now,
            issuedBy,
            reason: opts.reason ?? 'batch clearDead helper rehabilitation',
        };
        const file = join(cmdDir, `${now}-${queued.length}-clear-dead-${safeAccount}.json`);
        atomicJson(file, cmd);
        queued.push(account);
        files.push(file);
    }

    return { queued, skippedProtected, files };
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const rootArg = args.find((a) => a.startsWith('--root='))?.slice('--root='.length);
    const resolvedRoot = rootArg ? resolve(rootArg) : repoRoot;
    if (args.includes('--clear-dead-helpers')) {
        const acctsArg = args.find((a) => a.startsWith('--accounts='))?.slice('--accounts='.length);
        const accounts = acctsArg ? acctsArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
        const res = queueBatchClearDead({ root: resolvedRoot, accounts, helpersOnly: true });
        console.log(`CLEAR_DEAD_HELPERS queued=${res.queued.join(',') || 'none'} skippedProtected=${res.skippedProtected.join(',') || 'none'} count=${res.queued.length}`);
    } else {
        const entries = listDeadAccounts({ root: resolvedRoot });
        if (args.includes('--json')) {
            console.log(JSON.stringify(entries, null, 2));
        } else {
            console.log(`DEATH_TRIAGE total=${entries.length} helpers=${entries.filter((e) => !e.protectedAccount).length} protected=${entries.filter((e) => e.protectedAccount).length}`);
            for (const entry of entries) {
                console.log(`  ${entry.account} (${entry.protectedAccount ? 'PROTECTED' : 'helper'}) sources=${entry.sources.join(',')} reason=${entry.reason ?? '-'}`);
            }
        }
    }
}

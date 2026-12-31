// Pure WorldSnapshot loader: reads .practice/live/ (and legacy .practice/ fallback paths via practice-paths.ts),
// computes deterministic AccountLifecycle & AccountState per owned account, and enforces offline bank trust + TTL holds.
import { LIVE_SERVER } from '../../core/src/websocket-proxy';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { admittedByLevels, handNamed, specialistHelpers } from '../../core/src/army-roster';
import { readLease } from '../../core/src/controllers';
import { ironmanPartners } from '../../core/src/ironman-accounts';
import { loadOwners, mySide, SIDE_NAME, type Owner } from '../../core/src/fleet';
import { publishedSideHold } from '../../core/src/fleet-side-card';
import { canonicalRows, ownerOfIn, readSnapshotFiles } from '../../core/src/fleet-snapshots';
import { orderLines, tradeSettlement, validOrder, type Order, type Receipt } from '../../core/src/fleet-trade-settlement';
import { isLocalServer } from '../../core/src/localserver';
import { NAMES } from '../../core/src/names';
import {
    lifecycleReadRoots,
    liveFleetDataDir,
    liveRoot,
    practiceRoot,
    repoRoot,
    resolveFleetDataDir,
    simLifecycleRoot,
    simStatusDir,
    statusReadDirs,
} from '../../core/src/practice-paths';
import { PVP_DEATH_SCHEMA, type PvpDeath } from '../../core/src/pvp-deaths';
import { readShopShelves } from '../../core/src/shop-shelf';
import { accountDir, domainOf, readLatestAttemptReceipt, readLogoutProof, type AttemptReceipt, type LogoutProof } from '../../core/src/session-lifecycle';
import { RECOVERY_SCRIPT } from '../../core/src/session-recovery-permit';
import { readJsonStatCached } from './json-cache';
import { RESERVED_ACCOUNTS } from '../../core/src/specialist-boards';
import { isAutoStopText } from '../../core/src/stop-text';
import type { World } from '../../core/src/world';
import { isWorkerQuestState, isWorkerTile, type WorkerQuestState, type WorkerTile } from '../../workers/src/contracts';
import {
    HUB_BANKER_LOCATIONS,
    isProtectedAccountName,
    isTransferOrder,
    standsAtHubBank,
    pruneExpiredCooldowns,
    pruneExpiredHolds,
    reconcileOfflineBankTrust,
    validateAccountState,
    validateWorldSnapshot,
    type AccountActiveJob,
    type AccountBankState,
    type AccountLifecycle,
    type AccountRole,
    type AccountState,
    type FleetSideStatus,
    type SystemHold,
    type TransferOrder,
    type WorldSnapshot,
} from './contracts';
import {
    TRANSFER_FAILURE_LOOKBACK_MS,
    inferHubFromOrder,
    transferEvent,
    transferMemory,
    type TransferEvent,
} from './transfer-memory';

export { LIVE_SERVER as DEFAULT_LIVE_SERVER };
export const LIVE_STATUS_ACTIVE_MS = 30_000;
export const BOOTSTRAP_STATUS_OFFLINE_MS = 15 * 60_000;

export interface SafeHubRegion {
    readonly id: string;
    readonly name: string;
    readonly xMin: number;
    readonly xMax: number;
    readonly zMin: number;
    readonly zMax: number;
    readonly level: number;
}

// Mainland hubs/cities and elevated safe bank enclosures on rev-289.
// Accounts offline outside these regions (Wilderness, dungeons, islands, non-bank upper floors) trigger location recovery.
export const SAFE_HUB_REGIONS: readonly SafeHubRegion[] = [
    { id: 'misthalin-asgarnia-mainland', name: 'Lumbridge / Draynor / Al Kharid / Varrock / Falador / Edgeville', xMin: 2925, xMax: 3340, zMin: 3145, zMax: 3519, level: 0 },
    { id: 'kandarin-mainland', name: 'Catherby / Seers / Ardougne / Yanille / Gnome Stronghold', xMin: 2425, xMax: 2875, zMin: 3065, zMax: 3525, level: 0 },
    { id: 'lumbridge-bank-top', name: 'Lumbridge Castle Bank (top floor)', xMin: 3205, xMax: 3212, zMin: 3214, zMax: 3224, level: 2 },
    { id: 'gnome-bank-upper', name: 'Gnome Stronghold Tree Bank', xMin: 2442, xMax: 2452, zMin: 3478, zMax: 3488, level: 1 },
];

export interface WalledRegion extends SafeHubRegion {
    // The quest whose completion opens the walk out (a quest-journal name, case and "quest_" prefix ignored).
    readonly openedByQuest: string;
}

// Walled places inside a safe hub box. An account there has no walk out until its quest opens the way: the West
// Ardougne city doors stay shut until Biohazard is complete (scripts/generated/quest-biohazard.ts outByKilron), and
// an account left in the Mourner HQ at 2546,3325 got only jobs elsewhere, each with no route. The box is the one of
// packages/workers/src/quest/sweep-plan.ts inWestArdougne: the wall is at x 2558, and the Underground Pass entrance
// west of the city (x 2431-2454) is outside it.
export const WALLED_REGIONS: readonly WalledRegion[] = [
    { id: 'west-ardougne', name: 'West Ardougne (walled city)', xMin: 2496, xMax: 2557, zMin: 3264, zMax: 3335, level: 0, openedByQuest: 'biohazard' },
];

function questComplete(quests: Readonly<Record<string, WorkerQuestState>> | undefined, quest: string): boolean {
    if (!quests) return false;
    const want = quest.toLowerCase();
    return Object.entries(quests).some(([k, v]) => v === 'complete' && k.trim().toLowerCase().replace(/^quest_/, '') === want);
}

export function walledInAt(pos: WorkerTile | null, quests: Readonly<Record<string, WorkerQuestState>> | undefined): WalledRegion | undefined {
    if (!pos) return undefined;
    return WALLED_REGIONS.find((r) => pos.level === r.level && pos.x >= r.xMin && pos.x <= r.xMax && pos.z >= r.zMin && pos.z <= r.zMax
        && !questComplete(quests, r.openedByQuest));
}

// Fenced places inside a safe hub box that no walk leaves, but whose exit the location recovery knows. The
// lumber-yard box is the one of packages/workers/src/logistics/location.ts inLumberYard; recoverSessionToHub climbs
// its fence (FLUFFS_FENCE) before the hub walk.
export const FENCED_REGIONS: readonly SafeHubRegion[] = [
    { id: 'lumber-yard', name: 'Lumber Yard (fenced)', xMin: 3293, xMax: 3313, zMin: 3493, zMax: 3517, level: 0 },
];

export function fencedInAt(pos: WorkerTile | null): SafeHubRegion | undefined {
    if (!pos) return undefined;
    return FENCED_REGIONS.find((r) => pos.level === r.level && pos.x >= r.xMin && pos.x <= r.xMax && pos.z >= r.zMin && pos.z <= r.zMax);
}

const ACCOUNT_NAME_RE = /^[A-Za-z0-9_ -]{1,12}$/;
const SKILL_PLACEHOLDER_RE = /^Stat\d+$/i;

export interface LoadWorldSnapshotOptions {
    readonly root?: string;
    readonly now?: number;
    readonly server?: string;
    readonly side?: string;
    readonly fleetDir?: string;
    readonly activeAccounts?: ReadonlySet<string> | ReadonlyMap<string, AccountActiveJob>;
    readonly holdsByAccount?: ReadonlyMap<string, readonly SystemHold[]>;
    readonly cooldownsByAccount?: ReadonlyMap<string, Readonly<Record<string, number>>>;
    readonly marketCooldowns?: Readonly<Record<string, number>>;
    readonly reserves?: Readonly<Record<string, Readonly<Record<number, number>>>>;
    readonly globalReserves?: Readonly<Record<number, number>>;
    readonly spotOccupancy?: Readonly<Record<string, number>>;
    readonly activitySpotById?: ReadonlyMap<string, string>;
    readonly geEscrowCoins?: Readonly<Record<string, number>>;
    readonly activeTransfers?: readonly TransferOrder[];
    readonly world?: World;
    readonly maxStatusAgeMs?: number;
}

export interface SnapshotAccountDiagnostic {
    readonly account: string;
    readonly lifecycle: AccountLifecycle;
    readonly reason: string;
    readonly logoutState: LogoutProof['state'] | 'not_applicable';
    readonly bankTrusted: boolean;
    readonly running?: boolean;
    readonly ownerStopPath?: string;
}

export interface WorldSnapshotDiagnostics {
    readonly snapshot: WorldSnapshot;
    readonly accounts: Readonly<Record<string, SnapshotAccountDiagnostic>>;
    readonly readRoots: {
        readonly statusDirs: readonly string[];
        readonly lifecycleRoots: readonly string[];
        readonly fleetDir: string;
    };
}

export interface AccountLifecycleInput {
    readonly name: string;
    readonly protectedClock: boolean;
    readonly ownerPaused?: boolean;
    readonly dead?: boolean;
    readonly running?: boolean;
    readonly inTrade?: boolean;
    readonly logoutProofState?: LogoutProof['state'];
    readonly statusSettledOffline?: boolean;
    readonly pos?: WorkerTile | null;
    readonly strandedHold?: boolean;
    readonly activeLaunchAuthorized?: boolean;
    // The account's quests: a walled place (WALLED_REGIONS) strands an account whose quest has not opened it.
    readonly quests?: Readonly<Record<string, WorkerQuestState>>;
}

function safeReadJson<T = unknown>(file: string): T | null {
    try {
        return JSON.parse(readFileSync(file, 'utf8')) as T;
    } catch {
        return null;
    }
}

interface StopDirEntry {
    readonly dir: string;
    readonly exact: ReadonlySet<string>;
    readonly byLower: ReadonlyMap<string, string>;
}

interface StopFileIndex {
    find(flag: string): string | null;
    read(flag: string): { path: string; text: string } | null;
}

function buildStopFileIndex(root: string): StopFileIndex {
    const dirs: StopDirEntry[] = [];
    for (const dir of [liveRoot(root), practiceRoot(root)]) {
        try {
            const entries = readdirSync(dir);
            const exact = new Set<string>();
            const byLower = new Map<string, string>();
            for (const name of entries) {
                const lower = name.toLowerCase();
                if (!lower.startsWith('stop-')) continue;
                exact.add(name);
                if (!byLower.has(lower)) byLower.set(lower, name);
            }
            if (exact.size > 0) dirs.push({ dir, exact, byLower });
        } catch { /* absent or unreadable dir */ }
    }
    const isWin = process.platform === 'win32';
    const find = (flag: string): string | null => {
        if (dirs.length === 0) return null;
        const lowerFlag = flag.toLowerCase();
        const lowerName = `stop-${lowerFlag}`;
        if (isWin) {
            for (const d of dirs) {
                const hit = d.byLower.get(lowerName);
                if (hit) return join(d.dir, hit);
            }
            return null;
        }
        const exactName = `stop-${flag}`;
        for (const d of dirs) {
            if (d.exact.has(exactName)) return join(d.dir, exactName);
            if (lowerName !== exactName && d.exact.has(lowerName)) return join(d.dir, lowerName);
        }
        for (const d of dirs) {
            const hit = d.byLower.get(lowerName);
            if (hit) return join(d.dir, hit);
        }
        return null;
    };
    return {
        find,
        read(flag: string) {
            const file = find(flag);
            if (!file) return null;
            try {
                return { path: file, text: readFileSync(file, 'utf8') };
            } catch {
                return { path: file, text: '' };
            }
        },
    };
}

interface LifecycleRootIndex {
    readonly lcRoot: string;
    readonly accountKeys: ReadonlySet<string>;
}

function buildLifecycleRootIndexes(lcRoots: readonly string[], server: string): LifecycleRootIndex[] {
    const domain = domainOf(server);
    const serverKey = server.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '_');
    const out: LifecycleRootIndex[] = [];
    for (const lcRoot of lcRoots) {
        const serverDir = join(lcRoot, domain, serverKey);
        try {
            const entries = readdirSync(serverDir);
            if (entries.length === 0) continue;
            const accountKeys = new Set<string>();
            for (const e of entries) accountKeys.add(e.toLowerCase());
            out.push({ lcRoot, accountKeys });
        } catch { /* absent or unreadable lifecycle server dir */ }
    }
    return out;
}

function resolveFleetDir(root: string, explicit?: string): string {
    if (explicit) return resolve(explicit);
    const liveData = liveFleetDataDir(root);
    if (existsSync(join(liveData, 'fleet', 'owners.json'))) return join(liveData, 'fleet');
    const resolvedWorktree = resolveFleetDataDir(root);
    if (existsSync(join(resolvedWorktree, 'fleet', 'owners.json'))) return join(resolvedWorktree, 'fleet');
    if (existsSync(join(resolvedWorktree, 'owners.json'))) return resolvedWorktree;
    return join(root, 'fleet');
}

function resolveStatusDirs(root: string, server: string): string[] {
    return isLocalServer(server) ? [simStatusDir(root)] : statusReadDirs(root);
}

function resolveLifecycleRoots(root: string, server: string): string[] {
    return isLocalServer(server) ? [simLifecycleRoot(root)] : lifecycleReadRoots(root);
}

function isInsideSafeHub(pos: WorkerTile): boolean {
    for (const r of SAFE_HUB_REGIONS) {
        if (pos.level === r.level && pos.x >= r.xMin && pos.x <= r.xMax && pos.z >= r.zMin && pos.z <= r.zMax) {
            return true;
        }
    }
    return false;
}

function nearestHubDistance(pos: WorkerTile): number {
    let best = Number.POSITIVE_INFINITY;
    for (const hub of Object.values(HUB_BANKER_LOCATIONS)) {
        const d = Math.max(Math.abs(pos.x - hub.bankTile.x), Math.abs(pos.z - hub.bankTile.z));
        if (d < best) best = d;
    }
    return best;
}

export function isStrandedPosition(
    pos: WorkerTile | null,
    opts: { readonly maxHubRadius?: number } = {},
): boolean {
    if (!pos) return false;
    if (pos.z >= 6400) return true; // dungeons / underground / instances
    if (pos.x >= 2944 && pos.x <= 3391 && pos.z >= 3520 && pos.z <= 3967) return true; // Wilderness
    if (isInsideSafeHub(pos)) return false;
    if (pos.level !== 0) return true; // non-ground plane outside known elevated banks
    if (opts.maxHubRadius !== undefined && Number.isFinite(opts.maxHubRadius)) {
        return nearestHubDistance(pos) > opts.maxHubRadius;
    }
    return true; // outside safe mainland regions (islands, tutorial island, remote traps)
}

export function classifyAccountLifecycle(input: AccountLifecycleInput): AccountLifecycle {
    if (input.ownerPaused) return 'paused_owner';
    if (input.dead) return 'dead';
    if (input.protectedClock && !input.activeLaunchAuthorized) return 'reserved';
    if (input.inTrade) return 'in_trade';
    if (input.running) return 'running';
    if (
        input.logoutProofState === 'held'
        || input.logoutProofState === 'invalid'
        || input.statusSettledOffline === false
    ) {
        return 'needs_logout_recovery';
    }
    // A stranded hold sends the account to a hub bank. At a hub bank that walk ends where it starts.
    if ((input.strandedHold && !standsAtHubBank(input.pos)) || isStrandedPosition(input.pos ?? null) || walledInAt(input.pos ?? null, input.quests)
        || fencedInAt(input.pos ?? null)) {
        return 'needs_location_recovery';
    }
    return 'idle';
}

function isRecoveryStatusRow(status: any): boolean {
    if (!status || typeof status !== 'object') return false;
    if (typeof status.role === 'string' && status.role.trim().toLowerCase() === 'recovery') return true;
    if (typeof status.goal === 'string' && status.goal.trim().replace(/\\/g, '/') === RECOVERY_SCRIPT) return true;
    return false;
}

function loadStatusMap(dirs: readonly string[], server: string, now: number): Map<string, any> {
    const out = new Map<string, any>();
    for (const dir of dirs) {
        if (!existsSync(dir)) continue;
        let files: string[] = [];
        try { files = readdirSync(dir); } catch { continue; }
        for (const f of files) {
            if (!f.endsWith('.json')) continue;
            const raw = readJsonStatCached<any>(join(dir, f));
            if (!raw || typeof raw !== 'object' || raw.practice === true) continue;
            if (typeof raw.name !== 'string' || !ACCOUNT_NAME_RE.test(raw.name)) continue;
            if (typeof raw.server !== 'string' || raw.server.toLowerCase() !== server) continue;
            if (raw.at !== undefined && (!Number.isFinite(raw.at) || raw.at < 0 || raw.at > now + 60_000)) continue;
            const key = raw.name.toLowerCase();
            const prev = out.get(key);
            const at = typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0;
            const prevAt = typeof prev?.at === 'number' && Number.isFinite(prev.at) ? prev.at : -1;
            if (!prev || at > prevAt) out.set(key, raw);
        }
    }
    return out;
}

function loadOwnedAccountSet(root: string, server: string): Set<string> {
    const out = new Set<string>();
    for (const file of [join(liveRoot(root), 'owned-accounts.json'), join(practiceRoot(root), 'owned-accounts.json')]) {
        const parsed = safeReadJson<Record<string, { server?: string }>>(file);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        for (const [name, entry] of Object.entries(parsed)) {
            if (!ACCOUNT_NAME_RE.test(name)) continue;
            if (typeof entry?.server === 'string' && entry.server.toLowerCase() === server) {
                out.add(name.toLowerCase());
            }
        }
    }
    return out;
}

function loadDeathSet(root: string, server: string): Set<string> {
    const dead = new Set<string>();
    for (const file of [join(liveRoot(root), 'swarm-deaths.json'), join(practiceRoot(root), 'swarm-deaths.json')]) {
        const parsed = safeReadJson<Record<string, { reason?: unknown }>>(file);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        for (const [name, entry] of Object.entries(parsed)) {
            if (typeof entry?.reason === 'string' && /^died\b/i.test(entry.reason.trim())) {
                dead.add(name.toLowerCase());
            }
        }
    }
    for (const file of [join(liveRoot(root), 'pvp-deaths.json'), join(practiceRoot(root), 'pvp-deaths.json')]) {
        const parsed = safeReadJson<PvpDeath[]>(file);
        if (!Array.isArray(parsed)) continue;
        for (const entry of parsed) {
            if (entry?.schema === PVP_DEATH_SCHEMA && typeof entry.account === 'string'
                && typeof entry.server === 'string' && entry.server.toLowerCase() === server) {
                dead.add(entry.account.toLowerCase());
            }
        }
    }
    return dead;
}

function isStatusDeathResult(result: unknown): boolean {
    if (typeof result !== 'string') return false;
    const trimmed = result.trim();
    return /^(?:RESULT\s+)?fail\s+died(?:\b|$)/i.test(trimmed) || /\bdied=true\b/i.test(trimmed);
}

function loadPersistedOutcomeOverlay(root: string, now: number): {
    marketCooldowns: Record<string, number>;
    accountCooldowns: Record<string, Record<string, number>>;
    accountHolds: Record<string, SystemHold[]>;
    lifecycleOverrides: Record<string, AccountLifecycle>;
} {
    const empty = {
        marketCooldowns: {},
        accountCooldowns: {},
        accountHolds: {},
        lifecycleOverrides: {},
    };
    const raw = safeReadJson<any>(join(liveRoot(root), 'outcome-state.json'));
    if (!raw || typeof raw !== 'object') return empty;
    const marketCooldowns: Record<string, number> =
        raw.marketCooldowns && typeof raw.marketCooldowns === 'object' ? { ...raw.marketCooldowns } : {};
    const accountCooldowns: Record<string, Record<string, number>> = {};
    const accountHolds: Record<string, SystemHold[]> = {};
    const lifecycleOverrides: Record<string, AccountLifecycle> = {};

    if (raw.accountCooldowns && typeof raw.accountCooldowns === 'object') {
        for (const [acct, cd] of Object.entries(raw.accountCooldowns)) {
            if (cd && typeof cd === 'object') accountCooldowns[acct.toLowerCase()] = { ...(cd as Record<string, number>) };
        }
    }
    if (raw.accountHolds && typeof raw.accountHolds === 'object') {
        for (const [acct, holds] of Object.entries(raw.accountHolds)) {
            if (Array.isArray(holds)) accountHolds[acct.toLowerCase()] = [...(holds as SystemHold[])];
        }
    }
    if (raw.accountLifecycleOverrides && typeof raw.accountLifecycleOverrides === 'object') {
        for (const [acct, lc] of Object.entries(raw.accountLifecycleOverrides)) {
            if (typeof lc === 'string') lifecycleOverrides[acct.toLowerCase()] = lc as AccountLifecycle;
        }
    }
    if (raw.accountOverlays && typeof raw.accountOverlays === 'object') {
        for (const [acct, entry] of Object.entries(raw.accountOverlays as Record<string, any>)) {
            if (!entry || typeof entry !== 'object') continue;
            const lower = acct.toLowerCase();
            if (entry.cooldowns && typeof entry.cooldowns === 'object') {
                accountCooldowns[lower] = { ...(accountCooldowns[lower] ?? {}), ...entry.cooldowns };
            }
            if (Array.isArray(entry.holds)) {
                accountHolds[lower] = [...(accountHolds[lower] ?? []), ...(entry.holds as SystemHold[])];
            }
            if (typeof entry.lifecycleOverride === 'string') {
                const lc = entry.lifecycleOverride as AccountLifecycle;
                const exp = typeof entry.lifecycleExpiresAt === 'number' ? entry.lifecycleExpiresAt : undefined;
                if (lc === 'dead' || lc === 'paused_owner' || exp === undefined || now < exp) {
                    lifecycleOverrides[lower] = lc;
                }
            }
        }
    }
    return {
        marketCooldowns,
        accountCooldowns,
        accountHolds,
        lifecycleOverrides,
    };
}

function readRemoteSpotOccupancy(
    fleetDir: string,
    localSide: string,
    now: number,
): { occupancy: Record<string, number>; coveredSides: Set<string> } {
    const occupancy: Record<string, number> = {};
    const coveredSides = new Set<string>();
    const claimsDir = join(fleetDir, 'claims');
    if (!existsSync(claimsDir)) return { occupancy, coveredSides };
    let files: string[] = [];
    try { files = readdirSync(claimsDir); } catch { return { occupancy, coveredSides }; }
    for (const f of files) {
        if (!f.endsWith('.json')) continue;
        const claim = safeReadJson<{ side?: unknown; at?: unknown; resources?: unknown }>(join(claimsDir, f));
        if (!claim || typeof claim.side !== 'string' || !SIDE_NAME.test(claim.side) || claim.side === localSide) continue;
        if (typeof claim.at !== 'number' || !Number.isFinite(claim.at) || now - claim.at >= 2 * 3_600_000 || claim.at - now > 60_000) {
            continue;
        }
        coveredSides.add(claim.side);
        if (!Array.isArray(claim.resources)) continue;
        for (const res of claim.resources) {
            if (typeof res === 'string' && res.trim().length > 0) {
                const key = res.trim();
                occupancy[key] = (occupancy[key] ?? 0) + 1;
            }
        }
    }
    return { occupancy, coveredSides };
}

function readSideCards(fleetDir: string): Map<string, any> {
    const out = new Map<string, any>();
    const dir = join(fleetDir, 'sides');
    if (!existsSync(dir)) return out;
    let files: string[] = [];
    try { files = readdirSync(dir); } catch { return out; }
    for (const f of files) {
        if (!f.endsWith('.json')) continue;
        const card = safeReadJson<any>(join(dir, f));
        if (card && typeof card.side === 'string' && SIDE_NAME.test(card.side)) {
            out.set(card.side, card);
        }
    }
    return out;
}

interface OrdersReceiptsCacheEntry {
    readonly ordersCount: number;
    readonly ordersDirMtime: number;
    readonly receiptsCount: number;
    readonly receiptsDirMtime: number;
    // The first time an order not yet ended changes state with no file change: a future order starts (and is
    // pending), or an open order ends (it lapses, or an unsettled one fails).
    readonly nextOrderChangeAt: number;
    readonly activeOrders: readonly TransferOrder[];
    readonly inTradeAccounts: readonly string[];
    readonly activeFileStamps: readonly { readonly path: string; readonly mtimeMs: number; readonly size: number }[];
    readonly settledTransferByAccount: ReadonlyMap<string, number>;
    readonly transferEvents: readonly TransferEvent[];
}

const ordersReceiptsCache = new Map<string, OrdersReceiptsCacheEntry>();

// Compact per-directory stat caches keyed by filename with packed flat strings so thousands of historical trade files
// retain minimal JS objects in RAM.
interface DirOrderCache {
    // packed: "<mtimeMs>\t<size>\t<end>\t<server>"
    readonly expired: Map<string, string>;
    readonly recent: Map<string, { mtimeMs: number; size: number; value: Order }>;
    // packed: "<mtimeMs>\t<size>\t<0|1>\t<at>\t<account>\t<server>\t<orderId|\x00>"
    readonly receiptSummary: Map<string, string>;
    readonly recentReceipt: Map<string, { mtimeMs: number; size: number; value: Receipt }>;
    ordersDirMtime: number;
    ordersCount: number;
    receiptsDirMtime: number;
    receiptsCount: number;
}

const packExpiredOrder = (mtimeMs: number, size: number, end: number, server: string | null): string =>
    `${mtimeMs}\t${size}\t${end}\t${server ?? ''}`;

const packReceiptSummary = (
    mtimeMs: number,
    size: number,
    isSettled: boolean,
    at: number,
    account: string | null,
    server: string | null,
    orderId: string | undefined,
): string => `${mtimeMs}\t${size}\t${isSettled ? 1 : 0}\t${at}\t${account ?? ''}\t${server ?? ''}\t${orderId === undefined ? '\x00' : orderId}`;

const dirOrderCaches = new Map<string, DirOrderCache>();
function getDirOrderCache(dirKey: string): DirOrderCache {
    let entry = dirOrderCaches.get(dirKey);
    if (!entry) {
        if (dirOrderCaches.size >= 8) dirOrderCaches.clear();
        entry = {
            expired: new Map(),
            recent: new Map(),
            receiptSummary: new Map(),
            recentReceipt: new Map(),
            ordersDirMtime: -1,
            ordersCount: -1,
            receiptsDirMtime: -1,
            receiptsCount: -1,
        };
        dirOrderCaches.set(dirKey, entry);
    }
    return entry;
}

function readOrderStatCached(cache: DirOrderCache, fileName: string, full: string, st: { mtimeMs: number; size: number }, nowWall: number): Order | null {
    const hit = cache.recent.get(fileName);
    if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        return hit.value;
    }
    const parsed = safeReadJson<Order>(full);
    if (!parsed) {
        cache.recent.delete(fileName);
        return null;
    }
    cache.recent.set(fileName, { mtimeMs: st.mtimeMs, size: st.size, value: parsed });
    return parsed;
}

function readReceiptStatCached(cache: DirOrderCache, fileName: string, full: string, st: { mtimeMs: number; size: number }, nowWall: number): Receipt | null {
    const hit = cache.recentReceipt.get(fileName);
    if (hit && nowWall - st.mtimeMs > 1000 && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        return hit.value;
    }
    const parsed = safeReadJson<Receipt>(full);
    if (!parsed) {
        cache.recentReceipt.delete(fileName);
        return null;
    }
    cache.recentReceipt.set(fileName, { mtimeMs: st.mtimeMs, size: st.size, value: parsed });
    return parsed;
}

// The later expiry wins for a key that both maps hold.
function mergeLatestCooldowns(
    base: Readonly<Record<string, number>>,
    extra: Readonly<Record<string, number>> | undefined,
): Record<string, number> {
    const out: Record<string, number> = { ...base };
    if (!extra) return out;
    for (const [key, until] of Object.entries(extra)) {
        out[key] = Math.max(out[key] ?? 0, until);
    }
    return out;
}

function dirStatSignature(dir: string): { count: number; mtimeMs: number; files: string[] } {
    if (!existsSync(dir)) return { count: 0, mtimeMs: 0, files: [] };
    try {
        const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
        const mtimeMs = statSync(dir).mtimeMs;
        return { count: files.length, mtimeMs, files };
    } catch {
        return { count: 0, mtimeMs: 0, files: [] };
    }
}

function readOrdersAndReceipts(
    fleetDir: string,
    server: string,
    now: number,
): {
    activeOrders: TransferOrder[];
    inTradeAccounts: Set<string>;
    settledTransferByAccount: Map<string, number>;
    transferEvents: readonly TransferEvent[];
} {
    const ordersDir = join(fleetDir, 'orders');
    const receiptsDir = join(fleetDir, 'receipts');
    const ordSig = dirStatSignature(ordersDir);
    const recSig = dirStatSignature(receiptsDir);
    const cacheKey = `${resolve(fleetDir)}|${server}`;
    const totalFiles = ordSig.count + recSig.count;

    const nowWall = Date.now();
    if (totalFiles > 100) {
        const cached = ordersReceiptsCache.get(cacheKey);
        if (
            cached
            && cached.ordersCount === ordSig.count
            && cached.ordersDirMtime === ordSig.mtimeMs
            && cached.receiptsCount === recSig.count
            && cached.receiptsDirMtime === recSig.mtimeMs
            && (cached.nextOrderChangeAt === Number.POSITIVE_INFINITY || now < cached.nextOrderChangeAt)
            && (
                cached.activeOrders.length === 0
                || (
                    nowWall - ordSig.mtimeMs > 1000
                    && nowWall - recSig.mtimeMs > 1000
                    && cached.activeFileStamps.every((s) => {
                        try {
                            const st = statSync(s.path);
                            return nowWall - st.mtimeMs > 1000 && st.mtimeMs === s.mtimeMs && st.size === s.size;
                        } catch {
                            return false;
                        }
                    })
                )
            )
        ) {
            return {
                activeOrders: [...cached.activeOrders],
                inTradeAccounts: new Set<string>(cached.inTradeAccounts),
                settledTransferByAccount: new Map(cached.settledTransferByAccount),
                transferEvents: cached.transferEvents,
            };
        }
    }

    const dirCache = getDirOrderCache(resolve(fleetDir));
    const ordersDirUnchanged = ordSig.mtimeMs > 0 && ordSig.count === dirCache.ordersCount && ordSig.mtimeMs === dirCache.ordersDirMtime && nowWall - ordSig.mtimeMs > 1000;
    const receiptsDirUnchanged = recSig.mtimeMs > 0 && recSig.count === dirCache.receiptsCount && recSig.mtimeMs === dirCache.receiptsDirMtime && nowWall - recSig.mtimeMs > 1000;
    const relevantOrders: Order[] = [];
    const relevantOrderIds = new Set<string>();
    const seenOrderFiles = new Set<string>();
    const activeOrderFiles = new Set<string>();

    for (const f of ordSig.files) {
        seenOrderFiles.add(f);
        const full = join(ordersDir, f);
        const rawStamp = dirCache.expired.get(f);
        if (rawStamp !== undefined) {
            const p0 = rawStamp.indexOf('\t');
            const p1 = rawStamp.indexOf('\t', p0 + 1);
            const p2 = rawStamp.indexOf('\t', p1 + 1);
            const stampMtime = Number(rawStamp.slice(0, p0));
            const end = Number(rawStamp.slice(p1 + 1, p2));
            const stampServer = rawStamp.slice(p2 + 1) || null;
            const stampExpired = end === -1 || (stampServer !== null && stampServer !== server) || (now >= end && now - end >= TRANSFER_FAILURE_LOOKBACK_MS);
            if (stampExpired && (ordersDirUnchanged || nowWall - stampMtime > 60_000)) {
                continue;
            }
        }
        let st: { mtimeMs: number; size: number };
        try { st = statSync(full); } catch { continue; }
        if (rawStamp !== undefined && nowWall - st.mtimeMs > 1000) {
            const p0 = rawStamp.indexOf('\t');
            const p1 = rawStamp.indexOf('\t', p0 + 1);
            if (Number(rawStamp.slice(0, p0)) === st.mtimeMs && Number(rawStamp.slice(p0 + 1, p1)) === st.size) {
                const p2 = rawStamp.indexOf('\t', p1 + 1);
                const end = Number(rawStamp.slice(p1 + 1, p2));
                const stampServer = rawStamp.slice(p2 + 1) || null;
                if (end === -1 || (stampServer !== null && stampServer !== server)) continue;
                if (now >= end && now - end >= TRANSFER_FAILURE_LOOKBACK_MS) continue;
            }
        }
        const order = readOrderStatCached(dirCache, f, full, st, nowWall);
        if (!validOrder(order)) {
            dirCache.expired.set(f, packExpiredOrder(st.mtimeMs, st.size, -1, null));
            dirCache.recent.delete(f);
            continue;
        }
        const orderServer = order.server.toLowerCase();
        if (orderServer !== server) {
            dirCache.expired.set(f, packExpiredOrder(st.mtimeMs, st.size, order.end, orderServer));
            dirCache.recent.delete(f);
            continue;
        }
        if (now >= order.end && now - order.end >= TRANSFER_FAILURE_LOOKBACK_MS) {
            dirCache.expired.set(f, packExpiredOrder(st.mtimeMs, st.size, order.end, orderServer));
            dirCache.recent.delete(f);
            continue;
        }
        dirCache.expired.delete(f);
        activeOrderFiles.add(f);
        relevantOrders.push(order);
        relevantOrderIds.add(order.id);
    }
    for (const key of dirCache.expired.keys()) if (!seenOrderFiles.has(key)) dirCache.expired.delete(key);
    for (const key of dirCache.recent.keys()) if (!activeOrderFiles.has(key)) dirCache.recent.delete(key);

    const receiptsByOrderId = new Map<string, Receipt[]>();
    const settledTransferByAccount = new Map<string, number>();
    const seenReceiptFiles = new Set<string>();
    const activeReceiptFiles = new Set<string>();

    for (const f of recSig.files) {
        seenReceiptFiles.add(f);
        const full = join(receiptsDir, f);
        const dot = f.lastIndexOf('.', f.length - 6);
        const prefixOrderId = dot > 0 ? f.slice(0, dot) : null;
        const packed = dirCache.receiptSummary.get(f);
        let parsed: Receipt | null = null;
        let rIsSettled = false;
        let rAt = 0;
        let rAccount: string | null = null;
        let rServer: string | null = null;
        let rOrderId: string | undefined;
        let cacheHit = false;
        let st: { mtimeMs: number; size: number } | undefined;
        if (packed !== undefined) {
            const p0 = packed.indexOf('\t');
            const p1 = packed.indexOf('\t', p0 + 1);
            const p2 = packed.indexOf('\t', p1 + 1);
            const p3 = packed.indexOf('\t', p2 + 1);
            const p4 = packed.indexOf('\t', p3 + 1);
            const p5 = packed.indexOf('\t', p4 + 1);
            const packedMtime = Number(packed.slice(0, p0));
            const packedSize = Number(packed.slice(p0 + 1, p1));
            const ordPart = packed.slice(p5 + 1);
            const packedOrderId = ordPart === '\x00' ? undefined : ordPart;
            const effectivePackedOrderId = packedOrderId !== undefined ? packedOrderId : prefixOrderId;
            const isRelevant = Boolean(effectivePackedOrderId && relevantOrderIds.has(effectivePackedOrderId));
            if (!isRelevant && (receiptsDirUnchanged || nowWall - packedMtime > 60_000)) {
                rIsSettled = packed.charCodeAt(p1 + 1) === 49;
                rAt = Number(packed.slice(p2 + 1, p3));
                rAccount = packed.slice(p3 + 1, p4) || null;
                rServer = packed.slice(p4 + 1, p5) || null;
                rOrderId = packedOrderId;
                cacheHit = true;
            } else {
                try { st = statSync(full); } catch { continue; }
                if (nowWall - st.mtimeMs > 1000 && packedMtime === st.mtimeMs && packedSize === st.size) {
                    rIsSettled = packed.charCodeAt(p1 + 1) === 49;
                    rAt = Number(packed.slice(p2 + 1, p3));
                    rAccount = packed.slice(p3 + 1, p4) || null;
                    rServer = packed.slice(p4 + 1, p5) || null;
                    rOrderId = packedOrderId;
                    cacheHit = true;
                }
            }
        } else {
            try { st = statSync(full); } catch { continue; }
        }
        if (!cacheHit) {
            if (!st) {
                try { st = statSync(full); } catch { continue; }
            }
            parsed = safeReadJson<Receipt>(full);
            if (!parsed || typeof parsed.id !== 'string') {
                dirCache.receiptSummary.set(f, packReceiptSummary(st.mtimeMs, st.size, false, 0, null, null, ''));
                dirCache.recentReceipt.delete(f);
                continue;
            }
            rIsSettled = ('version' in parsed && parsed.version === 2) ? parsed.state === 'settled' : parsed.ok === true;
            rServer = 'server' in parsed && typeof parsed.server === 'string' ? parsed.server.toLowerCase() : null;
            rAccount = typeof parsed.account === 'string' ? parsed.account.toLowerCase() : null;
            rAt = Number.isFinite(parsed.at) ? parsed.at : 0;
            rOrderId = parsed.id !== prefixOrderId ? parsed.id : undefined;
            dirCache.receiptSummary.set(f, packReceiptSummary(st.mtimeMs, st.size, rIsSettled, rAt, rAccount, rServer, rOrderId));
            if (relevantOrderIds.has(parsed.id)) {
                dirCache.recentReceipt.set(f, { mtimeMs: st.mtimeMs, size: st.size, value: parsed });
            } else {
                dirCache.recentReceipt.delete(f);
            }
        }
        if (rIsSettled && rAccount !== null && rAt > 0 && (rServer === null || rServer === server)) {
            const prev = settledTransferByAccount.get(rAccount) ?? 0;
            if (rAt > prev) settledTransferByAccount.set(rAccount, rAt);
        }
        const effectiveOrderId = parsed ? parsed.id : (rOrderId !== undefined ? rOrderId : prefixOrderId);
        if (effectiveOrderId && relevantOrderIds.has(effectiveOrderId)) {
            if (!st) {
                try { st = statSync(full); } catch { continue; }
            }
            const r = parsed ?? readReceiptStatCached(dirCache, f, full, st, nowWall);
            if (r && relevantOrderIds.has(r.id)) {
                activeReceiptFiles.add(f);
                const list = receiptsByOrderId.get(r.id);
                if (list) list.push(r);
                else receiptsByOrderId.set(r.id, [r]);
            }
        }
    }
    for (const key of dirCache.receiptSummary.keys()) if (!seenReceiptFiles.has(key)) dirCache.receiptSummary.delete(key);
    for (const key of dirCache.recentReceipt.keys()) if (!activeReceiptFiles.has(key)) dirCache.recentReceipt.delete(key);
    dirCache.ordersDirMtime = ordSig.mtimeMs;
    dirCache.ordersCount = ordSig.count;
    dirCache.receiptsDirMtime = recSig.mtimeMs;
    dirCache.receiptsCount = recSig.count;

    const activeOrders: TransferOrder[] = [];
    const inTradeAccounts = new Set<string>();
    const transferEvents: TransferEvent[] = [];
    let nextOrderChangeAt = Number.POSITIVE_INFINITY;

    for (const order of relevantOrders) {
        const orderReceipts = receiptsByOrderId.get(order.id) ?? [];
        if (now - order.end < TRANSFER_FAILURE_LOOKBACK_MS) {
            const event = transferEvent(order, orderReceipts, now);
            if (event) transferEvents.push(event);
        }
        if (now >= order.end) continue;
        const changeAt = now < order.start ? order.start : order.end;
        if (changeAt < nextOrderChangeAt) nextOrderChangeAt = changeAt;
        const settlement = tradeSettlement(order, orderReceipts, now);
        // An open order that no party has claimed yet has no receipt. It is pending all the same: without this, the
        // next cycle plans its parties again, and a recipient gets a second order from another donor.
        const unclaimed = settlement.state === 'legacy' && orderReceipts.length === 0 && now >= order.start;
        if (settlement.state === 'pending' || unclaimed) {
            inTradeAccounts.add(order.from.toLowerCase());
            inTradeAccounts.add(order.to.toLowerCase());
            const hub = inferHubFromOrder(order);
            const lines = orderLines(order)
                .filter((l) => typeof l.itemId === 'number' && Number.isSafeInteger(l.itemId) && l.itemId >= 0)
                .map((l) => ({ itemId: l.itemId!, itemName: l.item, count: l.count }));
            if (lines.length > 0) {
                const transfer: TransferOrder = {
                    id: order.id,
                    server: order.server,
                    from: order.from,
                    to: order.to,
                    hub,
                    items: lines,
                    demandId: `fleet-order:${order.id}`,
                    reason: `fleet order ${order.item}`,
                    createdAt: order.start,
                    expiresAt: order.end,
                    state: 'in_progress',
                    bothIdleVerified: true,
                    donorLogoutConfirmedAt: order.start,
                    recipientLogoutConfirmedAt: order.start,
                    antiPingPong: { donorHoldsDemandForItems: false, cooldownWindowMs: 600_000 },
                };
                if (isTransferOrder(transfer)) activeOrders.push(transfer);
            }
        }
    }

    if (totalFiles > 100) {
        const activeFileStamps: { path: string; mtimeMs: number; size: number }[] = [];
        for (const f of activeOrderFiles) {
            const p = join(ordersDir, f);
            try { const st = statSync(p); activeFileStamps.push({ path: p, mtimeMs: st.mtimeMs, size: st.size }); } catch { /* ignore */ }
        }
        for (const f of activeReceiptFiles) {
            const p = join(receiptsDir, f);
            try { const st = statSync(p); activeFileStamps.push({ path: p, mtimeMs: st.mtimeMs, size: st.size }); } catch { /* ignore */ }
        }
        ordersReceiptsCache.set(cacheKey, {
            ordersCount: ordSig.count,
            ordersDirMtime: ordSig.mtimeMs,
            receiptsCount: recSig.count,
            receiptsDirMtime: recSig.mtimeMs,
            nextOrderChangeAt,
            activeOrders,
            inTradeAccounts: [...inTradeAccounts],
            activeFileStamps,
            settledTransferByAccount,
            transferEvents,
        });
    }

    return { activeOrders, inTradeAccounts, settledTransferByAccount, transferEvents };
}

function normalizeSkills(raw: unknown): Record<string, { level: number; xp: number }> {
    const out: Record<string, { level: number; xp: number }> = {};
    if (!Array.isArray(raw)) return out;
    for (const k of raw) {
        if (!k || typeof k.name !== 'string' || !k.name.trim() || SKILL_PLACEHOLDER_RE.test(k.name)) continue;
        const level = Number.isSafeInteger(k.level) && k.level >= 1 && k.level <= 99 ? k.level : null;
        const xp = typeof k.xp === 'number' && Number.isFinite(k.xp) && k.xp >= 0 ? k.xp : 0;
        if (level !== null) out[k.name] = { level, xp };
    }
    return out;
}

function normalizeQuests(rawRow: any): Record<string, WorkerQuestState> {
    const out: Record<string, WorkerQuestState> = {};
    const list = Array.isArray(rawRow?.questJournal)
        ? rawRow.questJournal
        : Array.isArray(rawRow?.quests)
            ? rawRow.quests
            : [];
    for (const q of list) {
        if (typeof q === 'string') {
            if (q.trim()) out[q.trim()] = 'complete';
            continue;
        }
        if (!q || typeof q.name !== 'string' || !q.name.trim()) continue;
        const stateRaw = q.state === 'not started' ? 'not_started' : q.state;
        if (isWorkerQuestState(stateRaw)) out[q.name.trim()] = stateRaw;
    }
    return out;
}

function normalizeItemContainer(raw: unknown): Record<number, number> {
    const out: Record<number, number> = {};
    if (!Array.isArray(raw)) return out;
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const id = Number(item.id);
        const count = Number(item.count);
        if (!Number.isSafeInteger(id) || id < 0 || !Number.isSafeInteger(count) || count <= 0) continue;
        out[id] = (out[id] ?? 0) + count;
    }
    return out;
}

// The pack slots per base item id: each status inventory row is one slot, and a noted row names its base id.
function normalizePackSlots(raw: unknown): Record<number, number> | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out: Record<number, number> = {};
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const id = Number(item.baseId ?? item.id);
        if (!Number.isSafeInteger(id) || id < 0 || !(Number(item.count) > 0)) continue;
        out[id] = (out[id] ?? 0) + 1;
    }
    return out;
}

function normalizeTile(raw: unknown): WorkerTile | null {
    if (!isWorkerTile(raw)) return null;
    return { x: raw.x, z: raw.z, level: raw.level };
}

const STATIC_NAMES_BY_LOWER = new Map<string, string>();
for (const [category, list] of Object.entries(NAMES)) {
    for (const n of list as readonly string[]) {
        const lower = n.toLowerCase();
        if (!STATIC_NAMES_BY_LOWER.has(lower)) STATIC_NAMES_BY_LOWER.set(lower, category);
    }
}

interface SwarmRoleIndex {
    readonly armySet: ReadonlySet<string>;
    readonly jobRoleByAccount: ReadonlyMap<string, string>;
}

function buildSwarmRoleIndex(swarmPlan: any): SwarmRoleIndex {
    const armySet = new Set<string>();
    const armyList = Array.isArray(swarmPlan?.army) ? swarmPlan.army : [];
    for (const e of armyList) {
        const n = typeof e === 'string' ? e : e?.account;
        if (typeof n === 'string') armySet.add(n.toLowerCase());
    }
    const jobRoleByAccount = new Map<string, string>();
    const jobs = Array.isArray(swarmPlan?.jobs) ? swarmPlan.jobs : [];
    for (const j of jobs) {
        const role = typeof j?.role === 'string' ? j.role.toLowerCase() : '';
        if (!role) continue;
        if (typeof j?.account === 'string') {
            const k = j.account.toLowerCase();
            if (!jobRoleByAccount.has(k)) jobRoleByAccount.set(k, role);
        }
        if (Array.isArray(j?.accounts)) {
            for (const a of j.accounts) {
                if (typeof a === 'string') {
                    const k = a.toLowerCase();
                    if (!jobRoleByAccount.has(k)) jobRoleByAccount.set(k, role);
                }
            }
        }
    }
    return { armySet, jobRoleByAccount };
}

function resolveAccountRole(
    name: string,
    skills: Readonly<Record<string, { level: number; xp: number }>>,
    swarmIndex: SwarmRoleIndex,
): AccountRole {
    const lower = name.toLowerCase();
    if (lower === 'haggis') return 'main';
    if (isProtectedAccountName(name)) return 'specialist';

    const skillLevels: Record<string, number> = {};
    for (const [k, v] of Object.entries(skills)) skillLevels[k] = v.level;
    if (swarmIndex.armySet.has(lower) || admittedByLevels(name, skillLevels)) return 'army';

    const jobRole = swarmIndex.jobRoleByAccount.get(lower) ?? '';
    if (['pvp', 'pk', 'army', 'pk-trainee'].includes(jobRole)) return 'army';
    if (['supply', 'supplier', 'helper', 'bank', 'banker'].includes(jobRole)) return 'helper';

    const nameCat = STATIC_NAMES_BY_LOWER.get(lower);
    if (nameCat === 'bank' || nameCat === 'helper') return 'helper';
    if (nameCat === 'combat' && (skills.Attack?.level ?? 1) >= 60) return 'army';
    return 'auto';
}

function readGeEscrowByAccount(root: string, server: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const dir of [join(liveRoot(root), 'ge-orders'), join(practiceRoot(root), 'ge-orders')]) {
        if (!existsSync(dir)) continue;
        let files: string[] = [];
        try { files = readdirSync(dir); } catch { continue; }
        for (const f of files) {
            if (!f.endsWith('.json')) continue;
            const order = safeReadJson<any>(join(dir, f));
            if (!order || typeof order.actor !== 'string' || !ACCOUNT_NAME_RE.test(order.actor)) continue;
            if (typeof order.server === 'string' && order.server.toLowerCase() !== server) continue;
            if (order.settled === true || order.cancelled === true) continue;
            const escrow = Number(order.escrow);
            if (Number.isSafeInteger(escrow) && escrow > 0) {
                const key = order.actor.toLowerCase();
                out[key] = (out[key] ?? 0) + escrow;
            }
        }
    }
    return out;
}

type LifecycleRead = { proof: LogoutProof; latestAttempt?: AttemptReceipt };
// The logout proof and the latest attempt of an account depend only on the files of its lifecycle folder: the
// latest pointer, the names in attempts/ and the attempt that the pointer names. A Brain cycle reads them for each
// account, so each result is kept with a stamp of those files (size and modification time; an added, removed or
// replaced attempt changes the folder time too). The stamp is always taken before the read, so a write during the read
// gives a stamp older than the value, and the next cycle reads again: a kept value is never older than its files.
const lifecycleReads = new Map<string, { attemptId?: string; stamp?: string; value: LifecycleRead | null }>();
function statPart(path: string): string {
    try { const s = statSync(path); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; }
}
function lifecycleStamp(dir: string, attemptId: string | undefined): string {
    return [statPart(join(dir, 'latest.json')), statPart(join(dir, 'attempts')), attemptId ? statPart(join(dir, 'attempts', `${attemptId}.json`)) : ''].join('|');
}
function readLifecycleAt(name: string, server: string, lcRoot: string): LifecycleRead | null {
    let dir: string;
    try { dir = accountDir(name, server, lcRoot); } catch { dir = ''; }
    const key = dir ? `${lcRoot}\0${name.toLowerCase()}\0${server}` : '';
    const hit = key ? lifecycleReads.get(key) : undefined;
    const stamp = key ? lifecycleStamp(dir, hit?.attemptId) : '';
    if (hit && hit.stamp === stamp) return hit.value;
    const proof = readLogoutProof(name, server, { root: lcRoot });
    let value: LifecycleRead | null = null;
    if (proof.state !== 'none') {
        const latest = readLatestAttemptReceipt(name, server, { root: lcRoot });
        value = { proof, latestAttempt: latest?.receipt };
    }
    if (key) {
        const attemptId = 'attemptId' in proof ? proof.attemptId : undefined;
        // The stamp covers the attempt that the last result named. When the pointer moved to another attempt, the
        // next cycle stamps the new attempt before it reads, and keeps that result.
        lifecycleReads.set(key, { attemptId, stamp: attemptId === hit?.attemptId || !attemptId ? stamp : undefined, value });
    }
    return value;
}

function inferLogoutProofAndLatestAttempt(
    name: string,
    server: string,
    lcIndexes: readonly LifecycleRootIndex[],
): LifecycleRead {
    const acctKey = name.toLowerCase().replace(/ /g, '_');
    for (const { lcRoot, accountKeys } of lcIndexes) {
        if (!accountKeys.has(acctKey)) continue;
        const read = readLifecycleAt(name, server, lcRoot);
        if (read) return read;
    }
    return { proof: { state: 'none', account: name, server, domain: isLocalServer(server) ? 'practice' : 'live' } };
}

function latestReceiptMatchesSession(attempt: AttemptReceipt | undefined, status: any): boolean {
    if (!attempt || !status) return false;
    return status.sessionAttemptId === attempt.attemptId;
}

export function inspectWorldSnapshot(opts: LoadWorldSnapshotOptions = {}): WorldSnapshotDiagnostics {
    const root = resolve(opts.root ?? repoRoot);
    const now = opts.now ?? Date.now();
    const server = (opts.server ?? LIVE_SERVER).toLowerCase();
    const side = opts.side ?? mySide();
    const maxStatusAgeMs = opts.maxStatusAgeMs ?? LIVE_STATUS_ACTIVE_MS;
    const fleetDir = resolveFleetDir(root, opts.fleetDir);
    const statusDirs = resolveStatusDirs(root, server);
    const lcRoots = resolveLifecycleRoots(root, server);

    let owners = new Map<string, Owner>();
    try { owners = loadOwners(join(fleetDir, 'owners.json')); } catch { /* absent or empty */ }

    const statusMap = loadStatusMap(statusDirs, server, now);
    const ownedLocal = loadOwnedAccountSet(root, server);
    const deathSet = loadDeathSet(root, server);
    const overlay = loadPersistedOutcomeOverlay(root, now);
    const sideCards = readSideCards(fleetDir);
    const snapshotFiles = readSnapshotFiles(join(fleetDir, 'snapshots'));
    const ownerOf = ownerOfIn(fleetDir);
    const canonicalRemote = canonicalRows(
        snapshotFiles.map((sf) => ({
            ...sf,
            accounts: (sf.accounts ?? []).filter((a) => !a?.practice && String(a?.server ?? '').toLowerCase() === server),
        })),
        ownerOf,
    );
    const { activeOrders, inTradeAccounts, settledTransferByAccount, transferEvents } = readOrdersAndReceipts(fleetDir, server, now);
    const tradeMemory = transferMemory(transferEvents, now);

    const swarmPlan = readJsonStatCached<any>(join(root, 'swarm.json')) ?? {};
    const swarmRoleIndex = buildSwarmRoleIndex(swarmPlan);
    // The partners of the Iron Man runs (ironman-accounts.ts ironmanPartners): Fleet Brain plans no job on them.
    const ironPartners = ironmanPartners(swarmPlan);
    const swarmState = safeReadJson<any>(join(liveRoot(root), 'swarm-state.json'))
        ?? safeReadJson<any>(join(practiceRoot(root), 'swarm-state.json'));
    const swarmRunByAccount = new Map<string, any>();
    if (swarmState && Array.isArray(swarmState.runs)) {
        for (const r of swarmState.runs) {
            if (!Array.isArray(r?.accounts)) continue;
            for (const a of r.accounts) {
                if (typeof a === 'string') {
                    const k = a.toLowerCase();
                    if (!swarmRunByAccount.has(k)) swarmRunByAccount.set(k, r);
                }
            }
        }
    }
    const heldByHandJob = handNamed(Array.isArray(swarmPlan?.jobs) ? swarmPlan.jobs : []);
    const heldBySwarmPlan = new Set<string>(heldByHandJob);
    if (Array.isArray(swarmPlan?.jobs)) {
        for (const j of swarmPlan.jobs) {
            if (!j) continue;
            if (j.enabled === false || !j.script) {
                for (const raw of [j.account, ...(Array.isArray(j.accounts) ? j.accounts : [])]) {
                    if (typeof raw === 'string' && raw.length > 0) heldBySwarmPlan.add(raw.toLowerCase());
                }
            }
        }
    }
    // The helpers of a specialist in play get no job and no recovery walk, also while they are offline between two parts of its run.
    const activeNow = new Set([...swarmRunByAccount.keys(), ...(opts.activeAccounts?.keys() ?? [])].map(a => a.toLowerCase()));
    const specialistHeld = specialistHelpers(Array.isArray(swarmPlan?.jobs) ? swarmPlan.jobs : [], a => activeNow.has(a));
    for (const a of specialistHeld) heldBySwarmPlan.add(a);
    const stopIndex = buildStopFileIndex(root);
    const lcIndexes = buildLifecycleRootIndexes(lcRoots, server);

    // Gather canonical display names across all owned sources.
    const displayNames = new Map<string, string>();
    const registerName = (n: unknown) => {
        if (typeof n !== 'string' || !ACCOUNT_NAME_RE.test(n)) return;
        const lower = n.toLowerCase();
        if (!displayNames.has(lower)) displayNames.set(lower, n);
    };

    const ownersPath = join(fleetDir, 'owners.json');
    const rawOwners = readJsonStatCached<{ accounts?: Record<string, Owner> }>(ownersPath);
    if (rawOwners?.accounts) {
        for (const [name, o] of Object.entries(rawOwners.accounts)) {
            if (o?.server?.toLowerCase() === server) registerName(name);
        }
    }
    for (const lower of ownedLocal) registerName(lower);
    for (const [, st] of statusMap) registerName(st.name);
    for (const [, row] of canonicalRemote) registerName(row.name);
    if (!isLocalServer(server)) {
        for (const reserved of RESERVED_ACCOUNTS) registerName(reserved);
    }

    const activeTransfers: TransferOrder[] = [...activeOrders];
    if (opts.activeTransfers) {
        for (const t of opts.activeTransfers) {
            if (t.state === 'in_progress' && now < t.expiresAt) {
                inTradeAccounts.add(t.from.toLowerCase());
                inTradeAccounts.add(t.to.toLowerCase());
            }
            activeTransfers.push(t);
        }
    }

    const accounts: Record<string, AccountState> = {};
    const diagnostics: Record<string, SnapshotAccountDiagnostic> = {};
    const remoteClaims = readRemoteSpotOccupancy(fleetDir, side, now);
    const spotOccupancy: Record<string, number> = {
        ...remoteClaims.occupancy,
        ...(opts.spotOccupancy ?? {}),
    };

    for (const lower of [...displayNames.keys()].sort()) {
        const rawName = displayNames.get(lower)!;
        const ownerRow = owners.get(lower);
        const acctSide = ownerRow?.side ?? canonicalRemote.get(lower)?.side ?? side;
        const isLocalSide = acctSide === side;
        const localStatus = statusMap.get(lower);
        const remoteRow = canonicalRemote.get(lower);
        const status = isLocalSide
            ? (localStatus ?? remoteRow)
            : (remoteRow && (!localStatus || (remoteRow.at ?? 0) >= (localStatus.at ?? 0)) ? remoteRow : localStatus);
        const name = typeof status?.name === 'string' && ACCOUNT_NAME_RE.test(status.name) ? status.name : rawName;

        const protectedClock = isProtectedAccountName(name) || ironPartners.has(lower);
        const skills = normalizeSkills(status?.skills);
        const role = resolveAccountRole(name, skills, swarmRoleIndex);
        const quests = normalizeQuests(status);
        const pos = normalizeTile(status?.pos);
        const inventory = normalizeItemContainer(status?.inventory);
        const packSlots = normalizePackSlots(status?.inventory);
        const equipment = normalizeItemContainer(status?.equipment);

        // Stop file / swarm.json / side card owner pause check (ignore controller auto-stops).
        let ownerPaused = false;
        let ownerHoldBySwarmPlan = false;
        let ownerStopPath: string | undefined;
        if (isLocalSide) {
            const stopHit = stopIndex.read(name);
            if (stopHit) {
                if (!isAutoStopText(stopHit.text)) {
                    ownerPaused = true;
                    ownerStopPath = stopHit.path;
                }
            }
            if (!ownerPaused && !protectedClock && heldBySwarmPlan.has(lower)) {
                ownerPaused = true;
                ownerHoldBySwarmPlan = true;
            }
        } else {
            const card = sideCards.get(acctSide);
            if (publishedSideHold(card, acctSide, name) === 'owner pause') {
                ownerPaused = true;
            }
        }
        if (overlay.lifecycleOverrides[lower] === 'paused_owner') ownerPaused = true;

        // Death check.
        const sideCardDead = !isLocalSide && publishedSideHold(sideCards.get(acctSide), acctSide, name) === 'death hold';
        const dead = deathSet.has(lower)
            || sideCardDead
            || isStatusDeathResult(status?.result)
            || overlay.lifecycleOverrides[lower] === 'dead';

        // Running session detection.
        let activeJob: AccountActiveJob | undefined;
        let isRunning = false;
        if (opts.activeAccounts instanceof Map && opts.activeAccounts.has(lower)) {
            isRunning = true;
            activeJob = opts.activeAccounts.get(lower);
        } else if (opts.activeAccounts instanceof Set && opts.activeAccounts.has(lower)) {
            isRunning = true;
        } else if (
            status
            && !status.result
            && !isRecoveryStatusRow(status)
            && Number.isFinite(status.at)
            && now - status.at >= 0
            && now - status.at < maxStatusAgeMs
        ) {
            isRunning = true;
        }
        if (!isRunning && swarmRunByAccount.size > 0) {
            const runningEntry = swarmRunByAccount.get(lower);
            if (runningEntry) {
                isRunning = true;
                activeJob = {
                    activityId: typeof runningEntry.script === 'string' && runningEntry.script ? runningEntry.script : 'legacy:swarm',
                    demandId: typeof runningEntry.goal === 'string' && runningEntry.goal ? runningEntry.goal : 'legacy:active',
                    startedAt: Number.isFinite(runningEntry.started) && runningEntry.started > 0 ? runningEntry.started : now,
                };
            }
        }
        if (isRunning && !activeJob) {
            activeJob = {
                activityId: typeof status?.workEntry === 'string' && status.workEntry.trim()
                    ? status.workEntry.trim()
                    : 'legacy:session',
                demandId: typeof status?.goal === 'string' && status.goal.trim()
                    ? status.goal.trim()
                    : 'legacy:active',
                startedAt: Number.isFinite(status?.started) && status.started > 0
                    ? status.started
                    : (Number.isFinite(status?.at) && status.at > 0 ? status.at : now),
            };
        }

        // Session logout proof & attempt timestamps.
        const { proof, latestAttempt } = isLocalSide
            ? inferLogoutProofAndLatestAttempt(name, server, lcIndexes)
            : { proof: { state: 'none' as const, account: name, server, domain: 'live' as const }, latestAttempt: undefined };
        const lastLoginAttemptAt = latestAttempt?.createdAt
            ?? (Number.isFinite(status?.started) && status.started > 0 ? Number(status.started) : undefined);

        // Determine if an unsettled session without a producer proof exists.
        let statusSettledOffline: boolean | undefined;
        if (isLocalSide && !isRunning) {
            if (proof.state === 'confirmed') {
                const statusAfterLogout = Number.isFinite(status?.started) && status.started > proof.loggedOutAt;
                const mismatchedAttempt = typeof status?.sessionAttemptId === 'string'
                    && status.sessionAttemptId !== proof.attemptId
                    && (!Number.isFinite(status.started) || status.started >= (latestAttempt?.createdAt ?? 0));
                statusSettledOffline = !(statusAfterLogout || mismatchedAttempt);
            } else if (proof.state === 'none' && status && status.server?.toLowerCase() === server) {
                const statusAt = Number.isFinite(status.at) ? Number(status.at) : 0;
                const oldEnough = statusAt > 0 && now - statusAt >= BOOTSTRAP_STATUS_OFFLINE_MS;
                statusSettledOffline = Boolean(status.result) && oldEnough;
            }
        }

        const inTrade = inTradeAccounts.has(lower);
        const confirmedOffline = !isRunning
            && !inTrade
            && (isLocalSide
                ? proof.state === 'confirmed' && statusSettledOffline !== false
                : Boolean(status?.bankAt) && Number.isFinite(status?.at) && now - status.at >= BOOTSTRAP_STATUS_OFFLINE_MS);

        // Offline bank trust reconciliation.
        const rawBankItems = normalizeItemContainer(status?.bank);
        const rawBankAt = Number.isFinite(status?.bankAt) && status.bankAt > 0 && status.bankAt <= now
            ? Number(status.bankAt)
            : 0;
        const settledAtRaw = settledTransferByAccount.get(lower);
        // If bank was observed during the same confirmed attempt as the settled transfer, keep trust if observedAt >= attemptStart.
        const lastSettledTransferAt = settledAtRaw !== undefined
            && !(latestReceiptMatchesSession(latestAttempt, status) && rawBankAt >= (latestAttempt?.createdAt ?? Infinity))
            ? settledAtRaw
            : undefined;
        // Preserve offline bank.trusted across clean non-banking sessions when bank observation wasn't invalidated by
        // death, unsettled session, or a settled transfer.
        const cleanNonBankingSession = confirmedOffline
            && !dead
            && statusSettledOffline !== false
            && rawBankAt > 0
            && lastSettledTransferAt === undefined
            && (!latestAttempt || latestReceiptMatchesSession(latestAttempt, status))
            && typeof status?.result === 'string'
            && status.result.trim().length > 0;
        const trustLoginAttemptAt = cleanNonBankingSession ? undefined : lastLoginAttemptAt;
        // If the latest confirmed attempt never opened the bank and did not cleanly settle a matching session,
        // trustLoginAttemptAt > rawBankAt causes reconcileOfflineBankTrust to mark bank trusted=false automatically.
        const bank: AccountBankState = reconcileOfflineBankTrust(
            { items: rawBankItems, observedAt: rawBankAt, trusted: rawBankAt > 0 },
            {
                confirmedOffline,
                ...(trustLoginAttemptAt !== undefined ? { lastLoginAttemptAt: trustLoginAttemptAt } : {}),
                ...(lastSettledTransferAt !== undefined ? { lastSettledTransferAt } : {}),
            },
        );

        // Merge & prune expiring holds + cooldowns (never auto-expiring paused_owner or dead).
        const mergedHolds = [
            ...(overlay.accountHolds[lower] ?? []),
            ...(opts.holdsByAccount?.get(lower) ?? []),
        ];
        const atResolvedHubBank = standsAtHubBank(pos) && !walledInAt(pos ?? null, quests) && !fencedInAt(pos ?? null);
        const activeHolds = pruneExpiredHolds(mergedHolds, now).filter(
            (h) => !(atResolvedHubBank && h.kind === 'maintenance' && h.key === 'location_stranded'),
        );
        const strandedHold = (!atResolvedHubBank && activeHolds.some((h) => h.kind === 'maintenance' && h.key === 'location_stranded'))
            || overlay.lifecycleOverrides[lower] === 'needs_location_recovery';
        const logoutHoldOverride = overlay.lifecycleOverrides[lower] === 'needs_logout_recovery';

        const mergedCooldowns = pruneExpiredCooldowns(
            mergeLatestCooldowns(
                {
                    ...(overlay.accountCooldowns[lower] ?? {}),
                    ...(opts.cooldownsByAccount?.get(lower) ?? {}),
                },
                tradeMemory.accountCooldowns[lower],
            ),
            now,
        );

        const activeLaunchAuthorized = protectedClock && isRunning;

        const lifecycle = classifyAccountLifecycle({
            name,
            protectedClock,
            ownerPaused,
            dead,
            running: isRunning,
            inTrade,
            logoutProofState: logoutHoldOverride ? 'held' : proof.state,
            statusSettledOffline,
            pos,
            strandedHold,
            activeLaunchAuthorized,
            quests,
        });

        const accountReserves = opts.reserves?.[lower] ?? opts.reserves?.[name];

        const state: AccountState = {
            name,
            side: acctSide,
            role,
            protectedClock,
            lifecycle,
            skills,
            quests,
            pos,
            inventory,
            ...(packSlots ? { packSlots } : {}),
            equipment,
            bank,
            ...(accountReserves ? { reserves: accountReserves } : {}),
            ...(Object.keys(mergedCooldowns).length > 0 ? { cooldowns: mergedCooldowns } : {}),
            ...(activeHolds.length > 0 ? { systemHolds: activeHolds } : {}),
            ...(trustLoginAttemptAt !== undefined ? { lastLoginAttemptAt: trustLoginAttemptAt } : {}),
            ...(lastSettledTransferAt !== undefined ? { lastSettledTransferAt } : {}),
            ...(lifecycle === 'running' && activeJob ? { activeJob } : {}),
        };

        const errs = validateAccountState(state);
        if (errs.length > 0) {
            throw new Error(`Invalid AccountState built for "${name}": ${errs.join('; ')}`);
        }

        accounts[lower] = state;
        // Local running accounts are accounted for in FleetScheduler.spotAllocations; only record
        // un-claimed remote-side running accounts mapped to canonical spotIds to prevent double-counting.
        if (!isLocalSide && !remoteClaims.coveredSides.has(acctSide) && lifecycle === 'running' && activeJob) {
            const spotKey = opts.activitySpotById?.get(activeJob.activityId);
            if (spotKey) {
                spotOccupancy[spotKey] = (spotOccupancy[spotKey] ?? 0) + 1;
            }
        }
        diagnostics[lower] = {
            account: name,
            lifecycle,
            reason: ownerPaused
                ? (ownerHoldBySwarmPlan && !ownerStopPath ? (specialistHeld.has(lower) ? 'helper of a running specialist' : 'swarm.json owner hold') : 'explicit owner stop')
                : dead
                    ? 'live death record'
                    : lifecycle === 'reserved'
                        ? 'protected clock reserved'
                        : lifecycle === 'needs_logout_recovery'
                            ? `logout proof ${proof.state}`
                            : lifecycle === 'needs_location_recovery'
                                ? 'stranded position or location hold'
                                : lifecycle,
            logoutState: isLocalSide ? proof.state : 'not_applicable',
            bankTrusted: bank.trusted,
            ...(isRunning ? { running: true } : {}),
            ...(ownerStopPath ? { ownerStopPath } : {}),
        };
    }

    // Build fleetSides summary.
    const fleetSides: Record<string, FleetSideStatus> = {};
    let localStopped = false;
    for (const scope of ['swarm', 'all'] as const) {
        const stopHit = stopIndex.read(scope);
        if (!stopHit) continue;
        if (!isAutoStopText(stopHit.text)) {
            localStopped = true;
            break;
        }
    }
    const maxBots = Number.isSafeInteger(swarmPlan?.maxBots) && swarmPlan.maxBots >= 0 ? swarmPlan.maxBots : 25;
    const localLease = readLease(join(practiceRoot(root), 'fleet-agent.lock'))
        ?? readLease(join(liveRoot(root), 'fleet-agent.lock'));
    fleetSides[side] = {
        side,
        seenAt: localLease?.at && Number.isFinite(localLease.at) && localLease.at > 0 ? localLease.at : now,
        capacity: maxBots,
        stopped: localStopped,
    };
    for (const [sName, card] of sideCards) {
        if (sName === side) continue;
        const leaseFile = join(fleetDir, 'leases', `${sName}.json`);
        const leaseData = safeReadJson<{ at?: number }>(leaseFile);
        const seenAt = typeof leaseData?.at === 'number' && Number.isFinite(leaseData.at) && leaseData.at > 0
            ? leaseData.at
            : null;
        fleetSides[sName] = {
            side: sName,
            seenAt,
            capacity: Number.isSafeInteger(card.capacity) && card.capacity >= 0 ? card.capacity : 0,
            stopped: Boolean(card.stopped),
        };
    }

    const marketCooldowns = pruneExpiredCooldowns(
        mergeLatestCooldowns(
            { ...overlay.marketCooldowns, ...(opts.marketCooldowns ?? {}) },
            tradeMemory.marketCooldowns,
        ),
        now,
    );
    const recentTransfers = tradeMemory.recentTransfers.filter((t) => isTransferOrder(t));
    const geEscrowCoins = { ...readGeEscrowByAccount(root, server), ...(opts.geEscrowCoins ?? {}) };
    const shopShelves = readShopShelves(server, now, root);

    const snapshot: WorldSnapshot = {
        schemaVersion: 1,
        at: now > 0 ? now : 1,
        side,
        server,
        accounts,
        fleetSides,
        ...(opts.reserves ? { reserves: opts.reserves } : {}),
        ...(opts.globalReserves ? { globalReserves: opts.globalReserves } : {}),
        ...(Object.keys(marketCooldowns).length > 0 ? { marketCooldowns } : {}),
        ...(Object.keys(shopShelves).length > 0 ? { shopShelves } : {}),
        ...(Object.keys(spotOccupancy).length > 0 ? { spotOccupancy } : {}),
        ...(Object.keys(geEscrowCoins).length > 0 ? { geEscrowCoins } : {}),
        ...(activeTransfers.length > 0 ? { activeTransfers } : {}),
        ...(recentTransfers.length > 0 ? { recentTransfers } : {}),
        ...(opts.world ? { world: opts.world } : {}),
    };

    const snapErrs = validateWorldSnapshot(snapshot);
    if (snapErrs.length > 0) {
        throw new Error(`Invalid WorldSnapshot: ${snapErrs.join('; ')}`);
    }

    return {
        snapshot,
        accounts: diagnostics,
        readRoots: { statusDirs, lifecycleRoots: lcRoots, fleetDir },
    };
}

export function loadWorldSnapshot(opts: LoadWorldSnapshotOptions = {}): WorldSnapshot {
    return inspectWorldSnapshot(opts).snapshot;
}

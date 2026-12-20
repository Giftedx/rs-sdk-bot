// Fleet data sync: pulls other sides' orders, receipts, and snapshots; writes this side's
// snapshot, resource claim, active plan view (swarm.json + Brain FleetState), controller lease heartbeat,
// side card, and runs optional cross-side adoption cleanly via git fleet-data worktree.
// Usage: bun packages/fleet/src/fleet-sync.ts [--no-push] [--adopt-dry [--capacity N]]
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defaultActivityCatalog, isFleetState, type FleetState } from '../../brain/src/index';
import { handNamed, ruleRoster } from '../../core/src/army-roster';
import { FLEET_WORKTREE, loadOwners, mySide, nextLease, readLease, leaseHeldElsewhere, thisHost, type Lease } from '../../core/src/fleet';
import { describeMoves, exempt, planTransfers, STRANDED_MS, type ClaimRow, type OwnerRow, type SideView } from '../../core/src/fleet-assign';
import { allLeaseLastSeen, fleetGitWindow } from '../../core/src/fleet-lease';
import { transferFleetOwnersLocked, withFleetDataWrite } from '../../core/src/fleet-owner-claim';
import { canonicalRows, readSnapshotFiles, type SnapshotFile } from '../../core/src/fleet-snapshots';
import { readAllFleetAccountClaims, readHeldFleetTradeClaims, releaseFleetTradeClaim, releaseFleetTradeClaims, type FleetTradeClaim } from '../../core/src/fleet-trade-claim';
import { terminalTradeReceipt, validOrder, type TradeReceipt } from '../../core/src/fleet-trade-settlement';
import { hasCredential } from '../../core/src/fleet-vault';
import { fleetStateFile, lifecycleReadRoots, lifecycleRootForRead, liveRoot, practiceRoot, readStopFile, repoRoot, statusReadDirs, stopFilePaths } from '../../core/src/practice-paths';
import { listAttempts, localSwarmObservation, readLogoutProof } from '../../core/src/session-lifecycle';
import { isLiveWorld } from '../../core/src/websocket-proxy';
import { savedProcessAlive } from '../../core/src/session-takeover';
import { FETCH_FLEET_DATA, FLEET_DATA_BRANCH, gitDirOf, STRAY_COMMITS, worktreeProblem } from './fleet-worktree';
import { selectBrainDispatchStep } from './swarm';
import { loadEnded, swarmWroteStop } from './swarm-stop';
import { brainBusyAccounts, CLAIM_MAX_AGE_MS, claimFor, jobAccounts } from './trade-plan';
import { dispatchAccountPlan } from './worker-dispatch';

export { brainBusyAccounts, FETCH_FLEET_DATA, STRAY_COMMITS, worktreeProblem };

const root = repoRoot;
const BRANCH = FLEET_DATA_BRANCH, HEARTBEAT_MAX_AGE_MS = 60_000;
const nonnegativeInteger = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const observationAt = (value: unknown, at: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0
    && typeof at === 'number' && Number.isFinite(at) && value <= at ? value : null;

const rows = (raw: unknown, kind: 'bank' | 'equipment' | 'inventory' = 'bank') => !Array.isArray(raw) || !raw.every(i => i && nonnegativeInteger(i.baseId ?? i.id)
    && (kind !== 'inventory' || nonnegativeInteger(i.id)) && Number.isSafeInteger(i.count) && i.count > 0) ? null : raw.map(i => ({
        id: kind === 'inventory' ? i.id : i.baseId ?? i.id,
        ...(kind === 'inventory' ? { baseId: i.baseId ?? i.id } : {}),
        ...(typeof i.name === 'string' ? { name: i.name } : {}), count: i.count,
        ...(nonnegativeInteger(i.slot) && (kind === 'equipment' || kind === 'inventory' && i.slot < 28) ? { slot: i.slot } : {}),
    }));

const journalRows = (raw: unknown) => Array.isArray(raw) && raw.length > 0
    && raw.every(q => q && nonnegativeInteger(q.id) && typeof q.name === 'string' && q.name.trim()
        && ['not started', 'started', 'complete', 'unknown'].includes(q.state))
    && new Set(raw.map(q => q.id)).size === raw.length && raw.some(q => q.state !== 'unknown')
    ? raw.map(q => ({ id: q.id, name: q.name, state: q.state })) : null;

const legacyJournalNames = (raw: unknown): string[] | undefined => Array.isArray(raw) && raw.length > 0
    && raw.every(q => q && typeof q === 'object' && !Array.isArray(q) && !('id' in q)
        && typeof q.name === 'string' && q.name.trim() && ['not started', 'started', 'complete', 'unknown'].includes(q.state))
    && new Set(raw.map(q => q.name.trim().toLowerCase())).size === raw.length && raw.some(q => q.state !== 'unknown')
    ? raw.filter(q => q.state === 'complete').map(q => q.name) : undefined;

function durableGuildFacts(raw: any) {
    const qp = raw?.varps?.qp;
    const questStages = Object.fromEntries(Object.entries({ heroquest: 15, legendsquest: 75, mcannon: 11 }).flatMap(([key, final]) => {
        const value = raw?.questStages?.[key];
        return nonnegativeInteger(value) && value > 0 && value <= final ? [[key, value]] : [];
    }));
    const unlocks = Array.isArray(raw?.unlocks) ? [...new Set(raw.unlocks.filter((key: unknown) =>
        typeof key === 'string' && ['prayer-guild', 'dwarf-tower', 'grandtree-glider'].includes(key)))] : [];
    return nonnegativeInteger(qp) || Object.keys(questStages).length || unlocks.length ? {
        ...(nonnegativeInteger(qp) ? { varps: { qp } } : {}),
        ...(Object.keys(questStages).length ? { questStages } : {}),
        ...(unlocks.length ? { unlocks } : {}),
    } : undefined;
}

export function snapshot(statuses: readonly any[], side = mySide(), owners = loadOwners(), now = Date.now(), prior: readonly any[] = [],
    local?: { base: string; host: string; claims: () => ReturnType<typeof readAllFleetAccountClaims> }) {
    const isMine = (s: any, lower: string): boolean => {
        const own = owners.get(lower);
        return !!own && own.side === side && own.server === String(s.server).toLowerCase();
    };
    const by = new Map<string, any>();
    for (let i = 0; i < prior.length; i++) {
        const r = prior[i];
        if (typeof r?.name !== 'string') continue;
        const lower = r.name.toLowerCase();
        if (isMine(r, lower)) by.set(lower, r);
    }
    for (let i = 0; i < statuses.length; i++) {
        const s = statuses[i];
        if (typeof s?.name !== 'string') continue;
        const lower = s.name.toLowerCase();
        if (!isMine(s, lower) && !(side === 'local' && !owners.has(lower) && local && isLiveWorld(s.server)
            && s.sessionAttemptId && localSwarmObservation(local.base, s, local.claims().get(lower), local.host))) continue;
        const kept = by.get(lower);
        if (kept && Number.isFinite(kept.at) && !(Number(s.at) >= kept.at)) continue;
        const incomingBank = rows(s.bank), bank = incomingBank ?? rows(kept?.bank), equipment = rows(s.equipment, 'equipment'), inventory = rows(s.inventory, 'inventory'), p = s.pos;
        const incomingJournal = journalRows(s.quests), journal = incomingJournal ?? journalRows(kept?.questJournal);
        const incomingLegacyQuests = kept?.questJournal == null ? legacyJournalNames(s.quests) : undefined;
        const legacyQuests = incomingLegacyQuests ?? (kept?.questJournal == null && Array.isArray(kept?.quests)
            && kept.quests.every((q: unknown) => typeof q === 'string' && q.trim()) ? [...new Set(kept.quests)] : undefined);
        let completed: unknown[] | undefined;
        if (journal) {
            completed = [];
            for (let ji = 0; ji < journal.length; ji++) {
                const q = journal[ji]!;
                if (q.state === 'complete') completed.push(q.name);
            }
        } else {
            completed = legacyQuests;
        }
        const guildFacts = durableGuildFacts(s.guildFacts);
        const skills: Record<string, unknown>[] = [];
        if (Array.isArray(s.skills)) {
            for (let ki = 0; ki < s.skills.length; ki++) {
                const k = s.skills[ki];
                if (!k || typeof k.name !== 'string' || !Number.isSafeInteger(k.level) || k.level <= 0) continue;
                const entry: Record<string, unknown> = { name: k.name, level: k.level };
                if (nonnegativeInteger(k.currentLevel)) entry.currentLevel = k.currentLevel;
                if (typeof k.xp === 'number' && Number.isFinite(k.xp) && k.xp >= 0) entry.xp = k.xp;
                skills.push(entry);
            }
        }
        by.set(lower, {
            name: s.name, server: s.server, at: s.at, bank, inventory, ...(inventory !== null ? { inventoryIds: 'raw' as const } : {}), equipment,
            bankAt: bank ? incomingBank !== null ? observationAt(s.bankAt, s.at) : observationAt(kept?.bankAt, kept?.at) : null,
            ...(typeof s.equipmentObserved === 'boolean' ? { equipmentObserved: equipment !== null && s.equipmentObserved } : {}),
            skills,
            ...(Number.isSafeInteger(s.combat) && s.combat > 0 ? { combat: s.combat } : {}),
            ...(p && nonnegativeInteger(p.x) && nonnegativeInteger(p.z) && nonnegativeInteger(p.level) && p.level <= 3
                ? { pos: { x: p.x, z: p.z, level: p.level } } : {}),
            ...(guildFacts ? { guildFacts } : {}),
            questJournal: journal,
            questsAt: incomingJournal || incomingLegacyQuests !== undefined ? observationAt(s.questsAt, s.at)
                : journal || completed ? observationAt(kept?.questsAt, kept?.at) : null,
            ...(completed ? { quests: completed } : {}),
        });
    }
    return { side, at: now, accounts: [...by.values()] };
}

export function carriedPrior(prior: readonly any[], files: readonly SnapshotFile[], side: string, owners: ReturnType<typeof loadOwners>): any[] {
    const have = new Set(prior.filter(r => typeof r?.name === 'string').map(r => r.name.toLowerCase()));
    const rows = canonicalRows(files.filter(f => f.side !== side), n => owners.get(n.toLowerCase())?.side);
    const carried = [...rows.values()].filter(r => owners.get(r.name.toLowerCase())?.side === side && !have.has(r.name.toLowerCase()))
        .map(({ side: _from, ...r }) => r);
    return [...prior, ...carried];
}

export function keepPublished(jobs: readonly any[], claim: { at?: number; resources?: unknown[] } | null | undefined, now = Date.now(), plan?: { at?: number; jobs?: unknown[] } | null): boolean {
    const fresh = (p: { at?: number } | null | undefined, held: unknown) => !!p && Number.isFinite(p.at) && now - p.at! < CLAIM_MAX_AGE_MS && Array.isArray(held) && held.length > 0;
    return jobs.length === 0 && (fresh(claim, claim?.resources) || fresh(plan, plan?.jobs));
}

export function activeAccounts(rows: readonly any[], now = Date.now()): (account: string) => boolean {
    const seen = new Map(rows.filter(r => typeof r?.name === 'string' && Number.isFinite(r.at)).map(r => [r.name.toLowerCase(), r.at as number]));
    return a => now - (seen.get(a.toLowerCase()) ?? -Infinity) < CLAIM_MAX_AGE_MS;
}

const PLAN_FIELDS = ['account', 'accounts', 'script', 'args', 'env', 'enabled', 'standing', 'repeat', 'goal', 'role', 'template', 'autopilot', 'resources'] as const;

export function planView(jobs: readonly any[], side = mySide(), owners = loadOwners(), now = Date.now(), goals?: { army?: unknown; builds?: unknown; observed?: readonly unknown[] }) {
    const names = (j: any) => [j?.account, ...(j?.accounts ?? [])].filter((n: unknown): n is string => typeof n === 'string');
    const own = jobs.filter(j => j?.role !== 'main' && names(j).length > 0 && names(j).every(n => owners.get(n.toLowerCase())?.side === side));
    const listed = Array.isArray(goals?.army) ? goals.army.filter(entry => {
        const account = typeof entry === 'string' ? entry : entry?.account;
        return typeof account === 'string' && account.toLowerCase() !== 'haggis' && owners.get(account.toLowerCase())?.side === side;
    }) : undefined;
    const have = new Set((listed ?? []).map(entry => String(typeof entry === 'string' ? entry : entry.account).toLowerCase()));
    const byRule = ruleRoster(goals?.observed ?? [], n => owners.get(n.toLowerCase())?.side === side, handNamed(jobs, side)).filter(n => !have.has(n));
    const army = listed || byRule.length ? [...(listed ?? []), ...byRule] : undefined;
    const roster = new Set((army ?? []).map(entry => String(typeof entry === 'string' ? entry : entry.account).toLowerCase()));
    const builds = goals?.builds && typeof goals.builds === 'object' && !Array.isArray(goals.builds)
        ? Object.fromEntries(Object.entries(goals.builds).filter(([account, build]) => roster.has(account.toLowerCase()) && typeof build === 'string')) : undefined;
    const outJobs: Record<string, unknown>[] = new Array(own.length);
    for (let i = 0; i < own.length; i++) {
        const j = own[i]!;
        const copy: Record<string, unknown> = {};
        for (const k of PLAN_FIELDS) {
            if (j[k] !== undefined) copy[k] = j[k];
        }
        outJobs[i] = copy;
    }
    return { side, at: now, jobs: outJobs, ...(army ? { army } : {}), ...(builds ? { builds } : {}) };
}

export function brainPlannedJobs(base: string, existingJobs: readonly any[], now = Date.now()): any[] {
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(fleetStateFile(base), 'utf8')); } catch { return []; }
    if (!isFleetState(raw) || now - (raw as FleetState).emittedAt >= CLAIM_MAX_AGE_MS) return [];
    const state = raw as FleetState;
    const existing = new Set(existingJobs.flatMap(jobAccounts).map(n => n.toLowerCase()));
    const eligible: [string, FleetState['activeChains'][string], FleetState['accounts'][string] | undefined][] = [];
    for (const [acctName, plan] of Object.entries(state.activeChains)) {
        if (existing.has(acctName.toLowerCase()) || !plan.steps.length) continue;
        const acctState = state.accounts[acctName.toLowerCase()] ?? state.accounts[acctName];
        if (
            acctState
            && (acctState.protectedClock
                || acctState.lifecycle === 'paused_owner'
                || acctState.lifecycle === 'reserved'
                || acctState.lifecycle === 'dead')
        ) continue;
        eligible.push([acctName, plan, acctState]);
    }
    if (eligible.length === 0) return [];
    const knowledgeRoot = existsSync(join(base, 'knowledge', 'items.json')) ? base : root;
    const catalog = defaultActivityCatalog(knowledgeRoot);
    const out: any[] = [];
    for (const [acctName, plan, acctState] of eligible) {
        const dispatched = dispatchAccountPlan(plan, { catalog });
        const selected = selectBrainDispatchStep(dispatched, plan.steps);
        if (selected.mode !== 'worker') continue;
        const step = selected.step;
        const workStep = plan.steps.find(s => s.stepKind === 'work');
        const claimsWorkSpot = workStep?.stepKind === 'work'
            && !selected.isMultiStepChain
            && selected.attributedActivityId === workStep.activityId;
        const spotId = claimsWorkSpot ? catalog.get(workStep.activityId)?.spotId : undefined;
        const goalId = workStep?.stepKind === 'work' ? workStep.demandId : undefined;
        out.push({
            account: acctName,
            script: step.script,
            args: [...step.args],
            env: { ...step.env },
            enabled: true,
            repeat: false,
            ...(acctState?.role ? { role: acctState.role } : {}),
            ...(goalId ? { goal: goalId } : {}),
            ...(spotId ? { resources: [spotId] } : {}),
        });
    }
    return out;
}

const git = (cwd: string, ...args: string[]) => {
    const p = Bun.spawnSync(['git', ...args], {
        cwd, stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 15_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: p.exitCode === 0, out: `${p.stdout.toString()}${p.stderr.toString()}`.trim() };
};

export function ensureWorktree(dir = FLEET_WORKTREE, base = root): string {
    if (process.platform === 'win32') {
        const config = git(base, 'config', '--local', 'core.longpaths', 'true');
        if (!config.ok) throw Error(`fleet worktree: cannot enable core.longpaths for Windows: ${config.out}`);
    }
    if (existsSync(join(dir, '.git'))) return dir;
    git(base, ...FETCH_FLEET_DATA);
    const remote = git(base, 'rev-parse', '--verify', `origin/${BRANCH}`).ok;
    if (!remote && git(base, 'ls-remote', '--exit-code', '--heads', 'origin', BRANCH).ok) throw Error(`fleet worktree: origin has ${BRANCH} but it could not be fetched`);
    const local = git(base, 'rev-parse', '--verify', BRANCH).ok;
    const add = local ? git(base, 'worktree', 'add', dir, BRANCH) : remote ? git(base, 'worktree', 'add', '-b', BRANCH, dir, `origin/${BRANCH}`) : git(base, 'worktree', 'add', '-b', BRANCH, dir, 'HEAD');
    if (!add.ok) throw Error(`fleet worktree: ${add.out}`);
    git(dir, 'branch', '--set-upstream-to', `origin/${BRANCH}`);
    return dir;
}

export function reattach(dir: string, branch = BRANCH): boolean {
    if (git(dir, 'symbolic-ref', '-q', 'HEAD').ok) return false;
    const gitDir = gitDirOf(dir);
    if (gitDir && (existsSync(join(gitDir, 'rebase-merge')) || existsSync(join(gitDir, 'rebase-apply')))) return false;
    if (git(dir, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`).ok && !git(dir, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, 'HEAD').ok) {
        throw Error(`reattach: HEAD is detached and ${branch} holds commits that HEAD lacks`);
    }
    const moved = git(dir, 'checkout', '-B', branch);
    if (!moved.ok) throw Error(`reattach: ${moved.out}`);
    return true;
}

export function readSyncStatuses(base: string): any[] {
    const out: any[] = [];
    for (const dir of statusReadDirs(base)) {
        if (!existsSync(dir)) continue;
        let files: string[] = [];
        try { files = readdirSync(dir); } catch { continue; }
        for (const file of files) {
            if (!file.endsWith('.json')) continue;
            try {
                const row = JSON.parse(readFileSync(join(dir, file), 'utf8'));
                if (row && row.practice !== true) out.push(row);
            } catch { /* incomplete record */ }
        }
    }
    return out;
}

export function readSyncStopText(base: string, name: string): string | undefined {
    let fallback: string | undefined;
    for (const candidate of stopFilePaths(name, base)) {
        if (!existsSync(candidate)) continue;
        try {
            const text = readFileSync(candidate, 'utf8');
            if (!swarmWroteStop(text)) return text;
            if (fallback === undefined) fallback = text;
        } catch { /* unreadable stop file */ }
    }
    return fallback ?? readStopFile(name, base);
}

function readAllSyncStopTexts(base: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const dir of [liveRoot(base), practiceRoot(base)]) {
        if (!existsSync(dir)) continue;
        let files: string[];
        try { files = readdirSync(dir); } catch { continue; }
        for (const file of files) {
            if (!file.startsWith('stop-') && !file.toLowerCase().startsWith('stop-')) continue;
            const flagLower = file.slice(5).toLowerCase();
            if (!flagLower) continue;
            const existing = out.get(flagLower);
            if (existing !== undefined && !swarmWroteStop(existing)) continue;
            try {
                const text = readFileSync(join(dir, file), 'utf8');
                if (existing === undefined || !swarmWroteStop(text)) out.set(flagLower, text);
            } catch { /* unreadable stop file */ }
        }
    }
    return out;
}

export function confirmedTradeLogout(
    base: string,
    claim: FleetTradeClaim,
    receipt: TradeReceipt,
    alive: (pid: number, at: number) => boolean = savedProcessAlive,
): boolean {
    try {
        const pid = claim.pid;
        if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || !receipt.logout) return false;
        let resolvedRoot = lifecycleRootForRead(claim.server, base);
        for (const candidate of lifecycleReadRoots(base)) {
            if (readLogoutProof(claim.account, claim.server, { root: candidate }).state !== 'none') {
                resolvedRoot = candidate;
                break;
            }
        }
        const options = { root: resolvedRoot }, proof = readLogoutProof(claim.account, claim.server, options);
        if (
            proof.state !== 'confirmed' || proof.attemptId !== receipt.logout.attemptId || proof.loggedOutAt !== receipt.logout.at
            || proof.receiptSha256 !== receipt.logout.sha256 || proof.loggedOutAt < claim.at
        ) return false;
        const attempt = listAttempts(claim.account, claim.server, options).find(row => row.attemptId === proof.attemptId);
        if (!attempt?.receipt || attempt.sha256 !== proof.receiptSha256) return false;
        return attempt.receipt.owner.pid === pid && attempt.receipt.owner.sharedClaimNonce === claim.nonce
            && (attempt.receipt.owner.script === 'scripts/fleet-trade.ts' || attempt.receipt.owner.script === 'scripts/aio-logistics.ts') && !alive(pid, claim.at);
    } catch { return false; }
}

function pairedZeroTransferClaims(
    claims: readonly FleetTradeClaim[],
    side: string,
    read: (path: string) => any,
    confirmed: (claim: FleetTradeClaim, receipt: TradeReceipt) => boolean,
    now: number,
): FleetTradeClaim[][] {
    const byOrder = new Map<string, FleetTradeClaim[]>();
    const candidateOrderIds = new Set<string>();
    for (let i = 0; i < claims.length; i++) {
        const claim = claims[i]!;
        let list = byOrder.get(claim.orderId);
        if (!list) {
            list = [];
            byOrder.set(claim.orderId, list);
        }
        list.push(claim);
        if (claim.phase === 'held' && claim.side === side) {
            candidateOrderIds.add(claim.orderId);
        }
    }
    const pairs: FleetTradeClaim[][] = [];
    for (const orderId of candidateOrderIds) {
        const order = read(`orders/${orderId}.json`);
        if (!validOrder(order) || order.id !== orderId) continue;
        const pair = byOrder.get(orderId)!;
        if (pair.length !== 2 || pair[0]!.phase !== 'held' || pair[0]!.side !== side || pair[1]!.phase !== 'held' || pair[1]!.side !== side) continue;
        const from = pair[0]!.role === 'from' ? pair[0]! : pair[1]!.role === 'from' ? pair[1]! : null;
        const to = pair[0]!.role === 'to' ? pair[0]! : pair[1]!.role === 'to' ? pair[1]! : null;
        if (!from || !to || from.nonce === to.nonce) continue;
        let matched = true;
        for (const claim of pair) {
            const receipt = read(`receipts/${orderId}.${claim.role}.json`);
            if (
                !receipt || receipt.state !== 'reconcile' || receipt.ok !== false || receipt.screen !== true
                || receipt.count !== 0
                || (Array.isArray(receipt.lines) && receipt.lines.some((line: { count?: number }) => line.count !== 0))
                || claim.account.toLowerCase() !== order[claim.role].toLowerCase() || claim.server.toLowerCase() !== order.server.toLowerCase()
                || receipt.claim !== claim.nonce || receipt.side !== claim.side || receipt.logout?.at < claim.at
                || !terminalTradeReceipt(order, claim.role, { ...receipt, state: 'failed' }, now)
                || ![receipt, ...(receipt.lines ?? [])].every((line: { inventory?: unknown }) => !!line.inventory)
            ) { matched = false; break; }
            try { if (!confirmed(claim, receipt)) { matched = false; break; } }
            catch { matched = false; break; }
        }
        if (matched) pairs.push(pair);
    }
    return pairs;
}

export function releasePublishedTradeClaims(
    claims: readonly FleetTradeClaim[],
    side: string,
    read: (path: string) => any,
    release: (claim: FleetTradeClaim) => void,
    now = Date.now(),
    confirmed: (claim: FleetTradeClaim, receipt: TradeReceipt) => boolean = () => false,
    releasePair?: (claims: readonly FleetTradeClaim[]) => void,
): number {
    let released = 0;
    const paired = new Set<FleetTradeClaim>();
    if (releasePair) {
        for (const pair of pairedZeroTransferClaims(claims, side, read, confirmed, now)) {
            releasePair(pair); released += pair.length; pair.forEach(claim => paired.add(claim));
        }
    }
    for (const claim of claims) {
        if (claim.phase !== 'held' || claim.side !== side || paired.has(claim)) continue;
        const order = read(`orders/${claim.orderId}.json`), receipt = read(`receipts/${claim.orderId}.${claim.role}.json`);
        if (
            !validOrder(order) || order.id !== claim.orderId || !receipt || !terminalTradeReceipt(order, claim.role, receipt, now)
            || receipt.claim !== claim.nonce || receipt.side !== claim.side || receipt.account.toLowerCase() !== claim.account.toLowerCase()
            || receipt.server.toLowerCase() !== claim.server.toLowerCase() || (receipt.logout?.at ?? -Infinity) < claim.at
        ) continue;
        release(claim);
        released++;
    }
    return released;
}

export const DROPPED_CLAIM_MS = 60 * 60_000, UNANSWERED_GRACE_MS = 2 * 60_000;

export function droppedTradeClaims(claims: readonly FleetTradeClaim[], side: string, read: (path: string) => any, now = Date.now()): FleetTradeClaim[] {
    const publishedAtCache = new Map<string, number>();
    const publishedAt = (s: string) => {
        const hit = publishedAtCache.get(s);
        if (hit !== undefined) return hit;
        const val = Math.max(...['claims', 'leases', 'snapshots'].map(d => {
            const at = read(`${d}/${s}.json`)?.at;
            return Number.isSafeInteger(at) ? at as number : 0;
        }));
        publishedAtCache.set(s, val);
        return val;
    };
    let ownersByLower: Map<string, string> | null = null;
    const sideOf = (account: string): string => {
        if (!ownersByLower) {
            ownersByLower = new Map<string, string>();
            const owners: Record<string, { side?: unknown }> = read('owners.json')?.accounts ?? {};
            for (const [n, entry] of Object.entries(owners)) {
                if (typeof entry?.side === 'string') ownersByLower.set(n.toLowerCase(), entry.side);
            }
        }
        return ownersByLower.get(account.toLowerCase()) ?? 'local';
    };
    return claims.filter(claim => {
        if (claim.phase !== 'held' || claim.side !== side) return false;
        const order = read(`orders/${claim.orderId}.json`), other = claim.role === 'from' ? 'to' : 'from';
        if (!validOrder(order) || order.id !== claim.orderId) return false;
        const own = read(`receipts/${claim.orderId}.${claim.role}.json`), partner = read(`receipts/${claim.orderId}.${other}.json`);
        const ownIdle = !!own && own.version === 2 && (own.state === 'prepared' || own.state === 'reconcile') && own.claim === claim.nonce && own.side === claim.side
            && typeof own.account === 'string' && own.account.toLowerCase() === claim.account.toLowerCase() && own.count === 0
            && (!own.inventory || own.inventory.before === own.inventory.after);
        if (!ownIdle) return false;
        if (own.state === 'reconcile' && own.screen === false && now >= order.end) return true;
        // The account's own worker is gone: it wrote `reconcile`, or it died while `prepared` (a PC restart) and the
        // claim and the window both ended an hour ago.
        const ownGone = own.state === 'reconcile' || now - claim.at >= DROPPED_CLAIM_MS && now - order.end >= DROPPED_CLAIM_MS;
        if (!partner) {
            const partnerSide = sideOf(order[other]);
            return now >= order.end && ownGone && (partnerSide === side ? now : publishedAt(partnerSide)) >= order.end + UNANSWERED_GRACE_MS;
        }
        return ownGone && terminalTradeReceipt(order, other, partner, now) && partner.state === 'failed';
    });
}

// The two held claims of one order whose workers on this host both died while `prepared` (a PC restart). A worker
// writes its `prepared` receipt one time, when it takes its claim and before it logs in, and replaces it only when its
// session ends (scripts/fleet-trade.ts). So neither receipt tells what moved, and no worker is left to write another
// one: droppedTradeClaims never frees such a pair, and session recovery refuses an account with a held trade claim.
// The pair is freed together when, for both claims, the receipt is the exact `prepared` record of that claim, the
// claim's owner process on this host is gone (the saved start time rules out a reused pid), and the claim and the
// order's window both ended DROPPED_CLAIM_MS ago. No worker takes an order after its window (pickOrder,
// assertTradeAdmission), so the order cannot move items a second time. The release does not prove that nothing moved:
// the planner reads each account's items from its next session, not from this order.
export function strandedTradePairs(
    claims: readonly FleetTradeClaim[],
    side: string,
    read: (path: string) => any,
    now = Date.now(),
    host = thisHost(),
    alive: (pid: number, savedAt: number) => boolean = savedProcessAlive,
): [FleetTradeClaim, FleetTradeClaim][] {
    const same = (a: unknown, b: unknown) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
    const byOrder = new Map<string, FleetTradeClaim[]>();
    for (const claim of claims) {
        if (claim.phase !== 'held' || claim.side !== side) continue;
        const key = claim.orderId.toLowerCase();
        byOrder.set(key, [...(byOrder.get(key) ?? []), claim]);
    }
    const pairs: [FleetTradeClaim, FleetTradeClaim][] = [];
    for (const group of byOrder.values()) {
        const from = group.find(c => c.role === 'from'), to = group.find(c => c.role === 'to');
        if (group.length !== 2 || !from || !to) continue;
        const order = read(`orders/${from.orderId}.json`);
        if (!validOrder(order) || order.id !== from.orderId || order.id !== to.orderId || now - order.end < DROPPED_CLAIM_MS) continue;
        const stranded = (claim: FleetTradeClaim) => {
            const own = read(`receipts/${order.id}.${claim.role}.json`);
            return !!own && own.version === 2 && own.state === 'prepared' && own.id === order.id && own.role === claim.role
                && own.claim === claim.nonce && own.side === claim.side && same(own.account, claim.account) && same(claim.account, order[claim.role])
                && same(own.server, order.server) && same(claim.server, order.server) && own.count === 0 && own.ok === false
                && !own.inventory && !own.bank && !own.logout && (own.lines ?? []).every((l: { count?: unknown; inventory?: unknown; bank?: unknown }) =>l.count === 0 && !l.inventory && !l.bank)
                && now - claim.at >= DROPPED_CLAIM_MS && claim.host === host && Number.isSafeInteger(claim.pid) && !alive(claim.pid!, claim.at);
        };
        if (stranded(from) && stranded(to)) pairs.push([from, to]);
    }
    return pairs;
}

const ORDER_FILE = /^fleet\/orders\/([A-Za-z0-9_-]{1,64})\.json$/;

// The staged order deletions to undo: each one that a held trade claim names. A held claim can be released only
// against its order (releasePublishedTradeClaims, droppedTradeClaims). With no claim list (null: the claim refs
// could not be read), every deletion is undone, and a later sync decides again.
export function claimedOrderDeletions(deleted: readonly string[], held: readonly FleetTradeClaim[] | null): string[] {
    const orders = deleted.filter(path => ORDER_FILE.test(path));
    if (held === null) return orders;
    const named = new Set(held.filter(claim => claim.phase === 'held').map(claim => claim.orderId.toLowerCase()));
    return orders.filter(path => named.has(ORDER_FILE.exec(path)![1]!.toLowerCase()));
}

// Run after `git add -- fleet`. An order file that is gone from the worktree is a staged deletion, and the commit
// would publish it. The deletion of a withdrawn order stays. The deletion of an order that a held claim names is
// put back from HEAD, in the index and in the worktree. While the held claims are unreadable, no order deletion goes
// into the commit, and the worktree keeps each deletion, so the next sync that reads the claims decides it.
export function keepClaimedOrders(dir: string, readHeld: () => FleetTradeClaim[]): string[] {
    const listed = git(dir, 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=D', '--', 'fleet/orders');
    if (!listed.ok) throw Error(`staged order deletions: ${listed.out}`);
    const deleted = listed.out.split(/\r?\n/).map(line => line.trim()).filter(path => ORDER_FILE.test(path));
    if (!deleted.length) return [];
    let held: FleetTradeClaim[] | null;
    try { held = readHeld(); } catch { held = null; }
    const keep = claimedOrderDeletions(deleted, held);
    if (keep.length) {
        const restored = held === null ? git(dir, 'restore', '--staged', '--', ...keep) : git(dir, 'checkout', 'HEAD', '--', ...keep);
        if (!restored.ok) throw Error(`keep claimed orders: ${restored.out}`);
    }
    return keep;
}

// Reads a committed fleet-data file (path below fleet/) at HEAD. An order is published one time and is never
// changed, so an order file that a commit deleted is read from the parent of that commit.
export function fleetDataReader(dir: string): (path: string) => any {
    const cache = new Map<string, any>();
    const parse = (shown: { ok: boolean; out: string }) => { try { return shown.ok ? JSON.parse(shown.out) : null; } catch { return null; } };
    return (path: string) => {
        if (cache.has(path)) return cache.get(path);
        let parsed = parse(git(dir, 'show', 'HEAD:fleet/' + path));
        if (parsed === null && ORDER_FILE.test('fleet/' + path)) {
            const gone = git(dir, 'log', '-1', '--format=%H', '--no-renames', '--diff-filter=D', 'HEAD', '--', 'fleet/' + path);
            if (gone.ok && /^[0-9a-f]{40}$/.test(gone.out)) parsed = parse(git(dir, 'show', `${gone.out}^:fleet/${path}`));
        }
        cache.set(path, parsed);
        return parsed;
    };
}

export const ORDER_RETENTION_MS = 24 * 60 * 60_000;

export function pruneExpiredOrdersAndReceipts(
    dir: string,
    held: readonly FleetTradeClaim[] | null,
    opts?: { now?: number; retentionMs?: number },
): { orders: number; receipts: number } {
    if (held === null) return { orders: 0, receipts: 0 };
    const now = opts?.now ?? Date.now();
    const cutoff = now - (opts?.retentionMs ?? ORDER_RETENTION_MS);
    const heldOrderIds = new Set(held.filter(c => c.phase === 'held').map(c => c.orderId.toLowerCase()));
    const ordersDir = join(dir, 'fleet', 'orders');
    const receiptsDir = join(dir, 'fleet', 'receipts');
    const retainedOrderIds = new Set<string>();
    let prunedOrders = 0;
    let prunedReceipts = 0;

    if (existsSync(ordersDir)) {
        for (const f of readdirSync(ordersDir)) {
            if (!f.endsWith('.json')) continue;
            const orderId = f.slice(0, -5);
            if (heldOrderIds.has(orderId.toLowerCase())) {
                retainedOrderIds.add(orderId.toLowerCase());
                continue;
            }
            const full = join(ordersDir, f);
            try {
                const order = JSON.parse(readFileSync(full, 'utf8'));
                const id = typeof order?.id === 'string' ? order.id : orderId;
                if (heldOrderIds.has(id.toLowerCase())) {
                    retainedOrderIds.add(id.toLowerCase());
                    continue;
                }
                const end = typeof order?.end === 'number' && Number.isFinite(order.end) ? order.end : null;
                if (end !== null && end < cutoff) {
                    unlinkSync(full);
                    prunedOrders++;
                } else {
                    retainedOrderIds.add(id.toLowerCase());
                }
            } catch {
                retainedOrderIds.add(orderId.toLowerCase());
            }
        }
    }

    if (existsSync(receiptsDir)) {
        for (const f of readdirSync(receiptsDir)) {
            if (!f.endsWith('.json')) continue;
            const dot = f.lastIndexOf('.', f.length - 6);
            const prefixId = dot > 0 ? f.slice(0, dot) : f.slice(0, -5);
            if (heldOrderIds.has(prefixId.toLowerCase()) || retainedOrderIds.has(prefixId.toLowerCase())) continue;
            const full = join(receiptsDir, f);
            try {
                const raw = JSON.parse(readFileSync(full, 'utf8'));
                const id = typeof raw?.id === 'string' ? raw.id : prefixId;
                if (heldOrderIds.has(id.toLowerCase()) || retainedOrderIds.has(id.toLowerCase())) continue;
                const at = typeof raw?.at === 'number' && Number.isFinite(raw.at) ? raw.at : statSync(full).mtimeMs;
                const terminalOrStale = raw?.state === 'settled' || raw?.state === 'failed' || raw?.ok === true || at < cutoff;
                if (at < cutoff && terminalOrStale) {
                    unlinkSync(full);
                    prunedReceipts++;
                }
            } catch { /* skip unreadable receipt */ }
        }
    }

    return { orders: prunedOrders, receipts: prunedReceipts };
}

export function releaseSyncedTrades(dir: string, side: string, base = root) {
    const receiptDir = join(dir, 'fleet', 'receipts');
    if (!existsSync(receiptDir)) return;
    const held = readHeldFleetTradeClaims(base).filter(claim => claim.phase === 'held' && claim.side === side);
    if (!held.length) return;
    const relevant = held.filter(claim => existsSync(join(receiptDir, `${claim.orderId}.${claim.role}.json`)));
    if (!relevant.length) return;
    const read = fleetDataReader(dir);
    releasePublishedTradeClaims(relevant, side, read, claim => releaseFleetTradeClaim(base, claim), Date.now(),
        (claim, receipt) => confirmedTradeLogout(base, claim, receipt), pair => { releaseFleetTradeClaims(base, pair); });
    for (const claim of droppedTradeClaims(relevant, side, read)) {
        releaseFleetTradeClaim(base, claim);
        console.log(`FLEET_SYNC released the dropped trade claim of ${claim.account} for order ${claim.orderId}: the partner moved nothing (a failed receipt, or no claim by the end of the window)`);
    }
    for (const pair of strandedTradePairs(relevant, side, read)) {
        releaseFleetTradeClaims(base, pair);
        console.log(`FLEET_SYNC released the stranded trade claims of ${pair[0].account} and ${pair[1].account} for order ${pair[0].orderId}: both workers died while prepared and the window ended an hour ago; what moved is not known`);
    }
}

const rebaseStopped = (dir: string) => {
    const gitDir = gitDirOf(dir);
    return !gitDir || ['rebase-merge', 'rebase-apply'].some(m => existsSync(join(gitDir, m)));
};

// A rebase that fails, or whose autostash does not apply cleanly, keeps the local changes in a stash entry named
// "autostash" and leaves those paths at HEAD or in conflict. The local changes are this side's receipts, and a settled
// receipt kept there holds its trade claim for good: releasePublishedTradeClaims reads the committed receipt. Each
// autostash entry made on this branch puts back each of its fleet/ paths that HEAD still holds as the entry's base had
// it. The newest entry goes first, so of two entries that change one receipt the newer content wins. A path with a
// newer commit since the base, or a newer local write (a newer entry put back first included), keeps the newer
// content. A path in conflict goes back to HEAD first. An entry is dropped only when each of its paths was put back or
// has newer content; an entry with a path that could not be put back stays for a later sync. Returns the paths put back.
export function restoreAutostashes(dir: string): string[] {
    const stashList = () => {
        const list = git(dir, 'stash', 'list', '--format=%gd%x00%H%x00%P%x00%gs');
        return list.ok && list.out ? list.out.split(/\r?\n/).map(line => line.split('\0')) : [];
    };
    // `git stash list` gives the newest entry first (stash@{0}).
    const entries = stashList().filter(([ref, hash, parents, subject]) =>
        /^stash@\{\d+\}$/.test(ref ?? '') && /^[0-9a-f]{40}$/.test(hash ?? '') && !!parents && subject === 'autostash');
    if (!entries.length) return [];
    const unmerged = new Set(git(dir, 'diff', '--name-only', '--diff-filter=U').out.split(/\r?\n/).map(l => l.trim()).filter(Boolean));
    const restored: string[] = [];
    for (const [, hash, parents] of entries) {
        const base = parents!.split(' ')[0]!;
        if (!git(dir, 'merge-base', '--is-ancestor', base, 'HEAD').ok) continue;
        const diff = git(dir, 'diff', '--name-status', '--no-renames', '-z', base, hash!);
        if (!diff.ok) continue;
        const fields = diff.out.split('\0').filter(Boolean), changes: [string, string][] = [];
        for (let i = 0; i + 1 < fields.length; i += 2) changes.push([fields[i]!, fields[i + 1]!]);
        if (!changes.length || !changes.every(([, path]) => path.startsWith('fleet/'))) continue;
        const paths = changes.map(([, path]) => path);
        const unmergedPaths = paths.filter(path => unmerged.has(path));
        if (unmergedPaths.length) {
            if (git(dir, 'checkout', 'HEAD', '--', ...unmergedPaths).ok) {
                for (const path of unmergedPaths) unmerged.delete(path);
            } else {
                for (const path of unmergedPaths) if (git(dir, 'checkout', 'HEAD', '--', path).ok) unmerged.delete(path);
            }
        }
        const committedDiff = git(dir, 'diff', '--name-only', '-z', base, 'HEAD', '--', ...paths);
        const worktreeDiff = git(dir, 'diff', '--name-only', '-z', 'HEAD', '--', ...paths);
        const committedChanged = committedDiff.ok ? new Set(committedDiff.out.split('\0').filter(Boolean)) : null;
        const worktreeChanged = worktreeDiff.ok ? new Set(worktreeDiff.out.split('\0').filter(Boolean)) : null;
        let kept = false;
        const eligible: [string, string][] = [];
        const toCheckout: string[] = [];
        for (const [status, path] of changes) {
            if (unmerged.has(path)) { kept = true; continue; }
            const hasCommittedDiff = committedChanged ? committedChanged.has(path) : !git(dir, 'diff', '--quiet', base, 'HEAD', '--', path).ok;
            if (hasCommittedDiff) continue;
            const hasWorktreeDiff = worktreeChanged ? worktreeChanged.has(path) : !git(dir, 'diff', '--quiet', 'HEAD', '--', path).ok;
            if (hasWorktreeDiff || (status === 'A' && existsSync(join(dir, path)))) continue;
            eligible.push([status, path]);
            if (status !== 'D') toCheckout.push(path);
        }
        const failedCheckout = new Set<string>();
        if (toCheckout.length && !git(dir, 'checkout', hash!, '--', ...toCheckout).ok) {
            for (const path of toCheckout) {
                if (!git(dir, 'checkout', hash!, '--', path).ok) { failedCheckout.add(path); kept = true; }
            }
        }
        for (const [status, path] of eligible) {
            if (failedCheckout.has(path)) continue;
            if (status === 'D') rmSync(join(dir, path), { force: true });
            restored.push(path);
        }
        if (kept) continue;
        // The stash list is shared with the code checkout, and each drop renumbers the entries after it: drop the entry
        // by the ref that names this commit now.
        const ref = stashList().find(([, h]) => h === hash)?.[0];
        if (ref && /^stash@\{\d+\}$/.test(ref)) git(dir, 'stash', 'drop', '-q', ref);
    }
    return restored;
}

// The fetch fills FETCH_HEAD alone (an empty --refmap): refs/remotes/origin/fleet-data is shared with the code checkout,
// and runSync updates it with FETCH_FLEET_DATA. Returns the paths put back from autostash entries.
export function pullFleetData(dir: string): string[] {
    const fetched = git(dir, 'fetch', '--quiet', '--no-tags', '--refmap=', 'origin', BRANCH);
    if (!fetched.ok) throw Error(`pull: fetch: ${fetched.out}`);
    const rebase = git(dir, 'rebase', '--autostash', 'FETCH_HEAD');
    // A rebase that stops (a conflict, or git killed mid-rebase) is aborted: HEAD goes back to the local commits and
    // the autostash back to the worktree, or to a stash entry that restoreAutostashes reads. A stopped rebase left in
    // place would make runSync refuse every later sync.
    const aborted = !rebase.ok && rebaseStopped(dir) ? git(dir, 'rebase', '--abort') : null;
    const restored = rebaseStopped(dir) ? [] : restoreAutostashes(dir);
    if (!rebase.ok) throw Error(`pull: ${rebase.out}${aborted && !aborted.ok ? `; rebase --abort: ${aborted.out}` : ''}`);
    const unmerged = git(dir, 'diff', '--name-only', '--diff-filter=U');
    if (!unmerged.ok || unmerged.out) throw Error(`pull: local changes conflict with the fetched fleet data in ${unmerged.out || 'an unknown path'}; git keeps them in the stash`);
    return restored;
}

export function runSync(push = true, base = root): string {
    const dir = ensureWorktree(FLEET_WORKTREE, base);
    git(base, ...FETCH_FLEET_DATA);
    const problem = worktreeProblem(dir);
    if (problem) throw Error(`fleet worktree ${dir}: ${problem}; scripts/cloud-side.ts replaces it, or remove it with git worktree remove --force`);
    reattach(dir);
    const hasRemote = git(dir, 'ls-remote', '--exit-code', '--heads', 'origin', BRANCH).ok;
    const restored = hasRemote ? pullFleetData(dir) : restoreAutostashes(dir);
    const statuses = readSyncStatuses(base);
    const owners = loadOwners(join(dir, 'fleet', 'owners.json'));
    mkdirSync(join(dir, 'fleet', 'snapshots'), { recursive: true });
    const file = join(dir, 'fleet', 'snapshots', `${mySide()}.json`);
    const prior: any[] = (() => { try { const a = JSON.parse(readFileSync(file, 'utf8')).accounts; return Array.isArray(a) ? a : []; } catch { return []; } })();
    // Read the authoritative claims once, and only if a local status lacks a listed owner.
    let claims: ReturnType<typeof readAllFleetAccountClaims> | undefined;
    const snap = snapshot(statuses, mySide(), owners, Date.now(), carriedPrior(prior, readSnapshotFiles(join(dir, 'fleet', 'snapshots')), mySide(), owners),
        { base, host: thisHost(), claims: () => claims ??= readAllFleetAccountClaims(fleetGitWindow(base)) });
    if (JSON.stringify(prior) !== JSON.stringify(snap.accounts)) writeFileSync(file, JSON.stringify(snap) + '\n');

    const planFile = resolve(process.env.SWARM_PLAN ?? join(base, 'swarm.json'));
    const sourcePlan = (() => { try { return JSON.parse(readFileSync(planFile, 'utf8')); } catch { return null; } })();
    const jobs: any[] | null = Array.isArray(sourcePlan?.jobs) ? sourcePlan.jobs : null;
    let claim: ReturnType<typeof claimFor> | null = null;
    const claimFile = join(dir, 'fleet', 'claims', `${snap.side}.json`), out = join(dir, 'fleet', 'plans', `${snap.side}.json`);
    const published = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
    const brainJobs = jobs ? brainPlannedJobs(base, jobs) : [];
    const combinedJobs = jobs ? [...jobs, ...brainJobs] : null;
    const priorView = published(out);
    if (combinedJobs && !keepPublished(combinedJobs, published(claimFile), Date.now(), priorView)) {
        claim = claimFor(combinedJobs, snap.side, a => owners.get(a.toLowerCase())?.side ?? 'local', Date.now(), activeAccounts(snap.accounts));
        mkdirSync(join(dir, 'fleet', 'claims'), { recursive: true }); writeFileSync(claimFile, JSON.stringify(claim) + '\n');
        const view = planView(combinedJobs, snap.side, owners, Date.now(), { ...sourcePlan, observed: snap.accounts });
        mkdirSync(join(dir, 'fleet', 'plans'), { recursive: true });
        const was = JSON.stringify([priorView?.jobs, priorView?.army, priorView?.builds]);
        if (was !== JSON.stringify([view.jobs, view.army, view.builds])) writeFileSync(out, JSON.stringify(view, null, 1) + '\n');
    }

    const state = published(join(base, '.practice', 'swarm-state.json'));
    const mine: Lease | null = state && Number.isFinite(state.at) && Date.now() - state.at < HEARTBEAT_MAX_AGE_MS && Number.isSafeInteger(state.controllerPid)
        ? { side: snap.side, host: thisHost(), pid: state.controllerPid, at: state.at } : null;
    const current = readLease(snap.side, join(dir, 'fleet')), lease = nextLease(current, mine);
    if (lease) { mkdirSync(join(dir, 'fleet', 'leases'), { recursive: true }); writeFileSync(join(dir, 'fleet', 'leases', `${snap.side}.json`), JSON.stringify(lease) + '\n'); }
    const leaseNote = lease ? 'ours' : leaseHeldElsewhere(current, thisHost()) ? `held by ${current!.host}` : 'none';

    const capacity = sideCapacity(sourcePlan);
    if (mine && capacity !== null) {
        const owned = [...owners].filter(([, o]) => o.side === snap.side).map(([n]) => n);
        const died = (() => { try { return [...loadEnded(join(base, '.practice', 'swarm-deaths.json'))].filter(([, e]) => /^died\b/.test(e.reason)).map(([n]) => n); } catch { return []; } })();
        const stopTexts = readAllSyncStopTexts(base);
        const card = sideCard(snap.side, capacity, owned, (n: string) => stopTexts.get(n.toLowerCase()), died);
        const cardFile = join(dir, 'fleet', 'sides', `${snap.side}.json`);
        if (JSON.stringify(published(cardFile)) !== JSON.stringify(card)) { mkdirSync(join(dir, 'fleet', 'sides'), { recursive: true }); writeFileSync(cardFile, JSON.stringify(card) + '\n'); }
    }

    if (push) {
        let heldForPrune: FleetTradeClaim[] | null = null;
        try { heldForPrune = readHeldFleetTradeClaims(base); } catch { heldForPrune = null; }
        pruneExpiredOrdersAndReceipts(dir, heldForPrune);
    }
    git(dir, 'add', '--', 'fleet');
    if (existsSync(join(dir, 'fleet', 'vault'))) git(dir, 'add', '-f', '--', 'fleet/vault');
    const keptOrders = keepClaimedOrders(dir, () => readHeldFleetTradeClaims(base));
    const staged = !git(dir, 'diff', '--cached', '--quiet').ok;
    if (staged) { const c = git(dir, 'commit', '-m', `fleet: ${snap.side} sync (${snap.accounts.length} accounts)`); if (!c.ok) throw Error(`commit: ${c.out}`); }
    const ahead = !hasRemote || git(dir, 'rev-list', '--count', `origin/${BRANCH}..HEAD`).out !== '0';
    if (push && ahead) { const p = git(dir, 'push', '-u', 'origin', BRANCH); if (!p.ok) throw Error(`push: ${p.out}`); }
    if (push) releaseSyncedTrades(dir, snap.side, base);
    let adopted = '';
    if (push && mine && capacity !== null && process.env.FLEET_ADOPT !== '0') {
        try { adopted = ` adoption=${adoptionPass(dir, snap.side, capacity, base) || 'none'}`; }
        catch (e) { adopted = ` adoption=failed: ${String(e).replace(/\s+/g, ' ').slice(0, 160)}`; }
    }
    return `side=${snap.side} accounts=${snap.accounts.length} claims=${claim ? claim.resources.length : jobs ? 'kept: published by the session running this side' : 'unreadable plan'} lease=${leaseNote} committed=${staged} pushed=${push && ahead}${keptOrders.length ? ` kept-claimed-orders=${keptOrders.length}` : ''}${restored.length ? ` restored-autostash=${restored.length}` : ''}${adopted}`;
}

export function sideCapacity(plan: any): number | null {
    const n = plan?.fleetCapacity ?? plan?.maxBots;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function sideCard(side: string, capacity: number, owned: readonly string[], stopText: (name: string) => string | undefined, died: readonly string[] = []) {
    const ownerStop = (n: string) => [n, n.toLowerCase()].some(s => { const t = stopText(s); return t !== undefined && !swarmWroteStop(t); });
    const paused = [...new Set(owned.filter(ownerStop).map(n => n.toLowerCase()))].sort();
    const mine = new Set(owned.map(n => n.toLowerCase()));
    const dead = [...new Set(died.map(n => n.toLowerCase()).filter(n => mine.has(n)))].sort();
    const swarm = stopText('swarm');
    return { side, capacity, paused, died: dead, stopped: swarm !== undefined && !swarmWroteStop(swarm) };
}

function adoptionPass(dir: string, side: string, capacity: number, base = root): string {
    const moves = planAdoption(dir, side, capacity, base);
    if (!moves.length) return '';
    const landed = transferFleetOwnersLocked(base, moves, dir);
    return landed.length ? describeMoves(landed) : 'lost to another side';
}

export const DEAD_SIDE_SALVAGE_MS = 48 * 60 * 60_000;

export function planAdoptionFromState(v: {
    side: string;
    capacity: number;
    owners: Record<string, OwnerRow>;
    sides: Record<string, SideView>;
    claims: ReadonlyMap<string, ClaimRow | undefined>;
    canLogin: (name: string) => boolean;
    now?: number;
    salvageMs?: number;
}) {
    const now = v.now ?? Date.now();
    const salvageMs = v.salvageMs ?? DEAD_SIDE_SALVAGE_MS;
    const isDeadSide = (s: string | undefined): boolean => {
        if (!s || s === v.side) return false;
        const seen = v.sides[s]?.seen;
        return seen != null && now - seen >= salvageMs;
    };
    const salvagedClaims = new Map<string, ClaimRow | undefined>(v.claims);
    for (const [acctKey, owner] of Object.entries(v.owners)) {
        const lower = acctKey.toLowerCase();
        const claim = salvagedClaims.get(lower);
        const ownerDead = isDeadSide(owner.side);
        if (claim === null) {
            if (ownerDead) salvagedClaims.delete(lower);
            continue;
        }
        if (claim?.phase === 'held' && claim.side !== v.side) {
            const claimSideDead = isDeadSide(claim.side);
            const claimSideMissingButStale = v.sides[claim.side]?.seen == null && now - claim.at >= salvageMs;
            const ownerSideStranded = ownerDead || v.sides[owner.side]?.seen == null || now - (v.sides[owner.side]?.seen ?? 0) >= STRANDED_MS;
            if ((claimSideDead || claimSideMissingButStale) && ownerSideStranded && now - claim.at >= salvageMs) {
                salvagedClaims.set(lower, { ...claim, phase: 'released' });
            }
        }
    }
    const moves = planTransfers({ ...v, claims: salvagedClaims, now });
    // Handback moves accounts away from v.side; keep handback isolated from adoption.
    if (moves.some(m => m.from === v.side)) return moves;
    // Salvage accounts stranded >= DEAD_SIDE_SALVAGE_MS on dead sides even when owned >= capacity.
    const planned = new Set(moves.map(m => m.account));
    const pausedOnSide = (n: string, s: string) =>
        !!v.sides[s]?.stopped
        || [...(v.sides[s]?.paused ?? []), ...(v.sides[s]?.died ?? [])].some(p => p.toLowerCase() === n.toLowerCase());
    // A provisioning reservation stays on an owner row after the account's first login. A released claim shows that a
    // session logged in and out after provisioning, so the reservation no longer guards a lost push; the move names it
    // and applyMoves lands the move only while the row still holds it.
    const extraSalvage = Object.keys(v.owners)
        .filter(n => {
            if (planned.has(n)) return false;
            const o = v.owners[n]!;
            if (o.side === v.side || exempt(n) || pausedOnSide(n, o.side) || !isDeadSide(o.side)) return false;
            const c = salvagedClaims.get(n.toLowerCase());
            if (c === null || c?.phase === 'held') return false;
            if (o.reservation && c?.phase !== 'released') return false;
            return v.canLogin(n);
        })
        .sort((a, b) => Number(v.owners[b]!.home === v.side) - Number(v.owners[a]!.home === v.side) || a.localeCompare(b))
        .map(n => {
            const o = v.owners[n]!, home = o.home ?? o.side;
            return { account: n, from: o.side, to: v.side, home: home === v.side ? null : home, ...(o.reservation ? { reservation: o.reservation } : {}) };
        });
    return [...moves, ...extraSalvage];
}

export function planAdoption(dir: string, side: string, capacity: number, base = root) {
    const gitWindow = fleetGitWindow(base, 'fleet adoption', 60_000);
    const seen = allLeaseLastSeen(gitWindow, join(dir, 'fleet', 'leases'));
    const raw = JSON.parse(readFileSync(join(dir, 'fleet', 'owners.json'), 'utf8')).accounts as Record<string, OwnerRow>;
    const names = new Set([...Object.values(raw).map(o => o.side), ...seen.keys()]);
    const sides: Record<string, SideView> = {};
    for (const s of names) {
        let card: any = null;
        try { card = JSON.parse(readFileSync(join(dir, 'fleet', 'sides', `${s}.json`), 'utf8')); } catch { /* no card */ }
        sides[s] = {
            seen: seen.get(s) ?? null,
            capacity: Number.isSafeInteger(card?.capacity) ? card.capacity : undefined,
            paused: Array.isArray(card?.paused) ? card.paused : undefined,
            died: Array.isArray(card?.died) ? card.died : undefined,
            stopped: card?.stopped === true,
        };
    }
    return planAdoptionFromState({ side, capacity, owners: raw, sides, claims: readAllFleetAccountClaims(gitWindow), canLogin: n => hasCredential(n), now: Date.now() });
}

export async function runFleetSyncCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
    if (argv.includes('--adopt-dry')) {
        const at = argv.indexOf('--capacity'), plan = (() => { try { return JSON.parse(readFileSync(resolve(process.env.SWARM_PLAN ?? join(root, 'swarm.json')), 'utf8')); } catch { return null; } })();
        const capacity = at >= 0 ? Number(argv[at + 1]) : sideCapacity(plan) ?? 0;
        const moves = planAdoption(ensureWorktree(), mySide(), capacity);
        console.log(`ADOPT-DRY side=${mySide()} capacity=${capacity} moves=${moves.length}${moves.length ? ' ' + describeMoves(moves) : ''}`);
    } else {
        try { console.log(`RESULT ok fleet-sync ${await withFleetDataWrite(root, () => runSync(!argv.includes('--no-push')))}`); }
        // One line: the fleet agent logs the RESULT line alone, and git puts its error after its progress lines.
        catch (e) { console.log(`RESULT fail fleet-sync ${String(e).replace(/\s+/g, ' ').slice(0, 600)}`); process.exit(1); }
    }
}

if (import.meta.main) {
    await runFleetSyncCli(process.argv.slice(2));
}

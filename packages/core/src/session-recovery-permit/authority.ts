// Recovery authority validation, immutable permit issuance, child PID binding, and consistency checks.
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ownerPlanPath } from '../plan-lock';
import { fleetStateFile, liveRoot, statusReadDirs } from '../practice-paths';
import { processMatchesRecent } from '../proc';
import { listAttempts, readLogoutProof } from '../session-lifecycle';
import { missionSignature, RECOVERABLE_END, recoveryEndOf, successfulEnd } from '../session-mission';
import { ironmanPartners } from '../ironman-accounts';
import { savedProcessAlive } from '../session-takeover';
import { cachedLaunchRevision, cachedReleaseFor } from '../worker-release';
import { assertFleetResolved, evidenceResolved, verifyNativeRecoveryProof } from './qualification';
import {
    FLEET_HEARTBEAT_MAX_MS, RECOVERY_SCRIPT, assertNativeFixtureRoot, assertNoRecoveryLease, assertRecoveryNotStopped, json,
    recoveryLifecycleRoot, recoveryPermitPaths, same, sha, validateRecoveryRequest,
    type ControlledRecoveryRequest, type Permit, type ProducerRef, type RecoveryPermitChecks,
} from './request';

function findAccountStatus(base: string, account: string): any {
    const fileName = `${account}.json`;
    for (const dir of statusReadDirs(base)) {
        const candidate = join(dir, fileName);
        if (existsSync(candidate)) return json(candidate);
    }
    return null;
}

function readFleetState(base: string): any | null {
    const file = fleetStateFile(base);
    if (!existsSync(file)) return null;
    try {
        const parsed = json(file);
        return parsed?.schemaVersion === 1 && parsed.accounts && typeof parsed.accounts === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function findAccountChain(state: any, account: string): any | undefined {
    const chains = state?.activeChains;
    if (!chains || typeof chains !== 'object') return undefined;
    for (const [k, plan] of Object.entries(chains as Record<string, any>)) {
        if (same(k, account) || same(plan?.account, account)) return plan;
    }
    return undefined;
}

function isRecoveryActiveJob(activeJob: any): boolean {
    if (!activeJob || typeof activeJob !== 'object') return false;
    return typeof activeJob.demandId === 'string' && activeJob.demandId.trim().replace(/\\/g, '/') === RECOVERY_SCRIPT;
}

function scriptFromRecoverySpec(spec: any): string | undefined {
    return typeof spec?.script === 'string' && /^scripts\/[A-Za-z0-9_/-]+\.ts$/.test(spec.script) ? spec.script : undefined;
}

// Only an idle, explicitly named partner may use a blank quest reservation for logout cleanup.
// Recheck the runner stop files and controller heartbeat at dispatch, issue, bind and connection time.
export function checkRecoveryAssignments(base: string, account: string, plan: any, runners: readonly string[],
    now: () => number, controllerPid?: number, reads?: RecoveryPermitChecks['fleetReads']): any[] {
    const assignments = (plan.jobs ?? []).filter((j: any) => (j.accounts ?? [j.account]).some((a: any) => same(a, account)));
    const reserved = assignments.some((j: any) => j.enabled || !j.script || /fresh.clock|24 boards|main simultaneous/i.test(j.goal ?? ''));
    if (reserved) {
        const j = assignments[0];
        if (!runners.length || assignments.length !== 1 || !same(j.account, account) || j.accounts || j.host || j.orchestrate
            || j.enabled !== false || j.script !== '' || j.role !== 'quest' || /fresh.clock|24 boards|main simultaneous/i.test(j.goal ?? ''))
            throw Error('recovery assignment is active or reserved');
    }
    for (const runner of runners) {
        assertRecoveryNotStopped(runner, base);
        const state = join(base, '.practice/swarm-state.json');
        const pid = controllerPid ?? json(join(liveRoot(base), 'swarm-owner.json')).pid;
        if (!Number.isSafeInteger(pid) || pid < 1) throw Error('recovery controller owner changed');
        assertFleetResolved(state, runner, pid, now, reads, true);
    }
    return assignments;
}

function authority(r: ControlledRecoveryRequest, base: string, options: RecoveryPermitChecks, issuing = false, ownedChild = false) {
    validateRecoveryRequest(r); if (r.kind !== 'session-recovery') throw Error('not a controlled recovery request');
    if (options.nativeFixture) assertNativeFixtureRoot(base, r.server);
    // Observation of the owners, not kill authorization: the cached lookup is allowed here (see proc.ts).
    const now = (options.now ?? Date.now)(), matches = options.matches ?? processMatchesRecent;
    const liveDir = liveRoot(base);
    const owner = json(join(liveDir, 'swarm-owner.json'));
    if (!Number.isSafeInteger(owner.pid) || owner.pid < 1 || typeof owner.nonce !== 'string' || !owner.nonce
        || owner.source !== r.source || !matches(owner.pid, owner.nonce) || (issuing && owner.pid !== process.pid)) throw Error('recovery controller owner changed');
    if ((options.source ?? (() => cachedLaunchRevision(base)))() !== r.source) throw Error('recovery source changed');
    assertRecoveryNotStopped(r.account, base);
    const runDir = join(liveDir, 'fleet-runs', r.runId);
    const record = json(join(runDir, 'recovery.json'));
    const spec = record?.spec ?? record, authorization = spec?.sessionRecovery;
    if (record?.status !== 'running' || record?.runId !== r.runId
        || spec?.kind !== 'run' || !same(spec.account, r.account) || !same(authorization?.account, r.account) || authorization?.endedAt !== r.endedAt
        || !spec.repairs?.some((p: any) => same(p.account, r.account) && p.endedAt === r.endedAt)) throw Error('recovery task authorization missing');
    const taskOwner = json(join(runDir, 'owner.json'));
    if (taskOwner.runId !== r.runId || taskOwner.pid !== record.pid || !matches(taskOwner.pid, r.runId)) throw Error('recovery task owner changed');
    const slotLeasePath = join(base, '.practice', 'swarm-repair-slots', `${r.account.toLowerCase()}.json.lease`);
    const requestLease = json(existsSync(slotLeasePath) ? slotLeasePath : join(base, '.practice/swarm-repair.json.lease'));
    if (requestLease.pid !== taskOwner.pid || requestLease.runId !== r.runId || requestLease.nonce !== r.nonce) throw Error('recovery request lease changed');
    const plan = json(ownerPlanPath(base)), partners = ironmanPartners(plan), runners = partners.get(r.account.toLowerCase()) ?? [];
    const ends = new Map(Object.entries(json(join(base, '.practice/swarm-deaths.json')) as Record<string, any>).map(([a, end]) => [a.toLowerCase(), end]));
    const end = recoveryEndOf(r.account, ends, partners);
    const completed = successfulEnd(end?.reason ?? '');
    if (end?.at !== r.endedAt || !completed && !/^died\b/.test(end.reason ?? '') && !RECOVERABLE_END.test(end.reason ?? '')) throw Error('recovery exact failure changed');
    const assignments = checkRecoveryAssignments(base, r.account, plan, runners, options.now ?? Date.now, owner.pid, options.fleetReads);
    if (runners.length && (completed || !RECOVERABLE_END.test(end.reason))) throw Error('recovery exact failure changed');
    const brainState = readFleetState(base);
    if (brainState) {
        for (const [k, row] of Object.entries(brainState.accounts as Record<string, any>)) {
            if (!same(k, r.account) && !same(row?.account, r.account)) continue;
            if (row?.role === 'main' || row?.role === 'specialist' || (row?.activeJob != null && !isRecoveryActiveJob(row.activeJob))) throw Error('recovery assignment is active or reserved');
        }
    }
    let missionRevision: string | undefined;
    if (completed) {
        // Only an ordinary retired assignment may bootstrap a new mission. Cleanup never clears its successful end.
        const retiredInPlan = assignments.length === 1 && assignments[0].enabled === false && !assignments[0].host && !assignments[0].orchestrate && !assignments[0].accounts;
        const retiredInBrain = assignments.length === 0 && !!brainState && Object.entries(brainState.accounts as Record<string, any>).some(([k, row]) => (same(k, r.account) || same(row?.account, r.account)) && row?.role !== 'main' && row?.role !== 'specialist' && row?.activeJob == null);
        if ((!retiredInPlan && !retiredInBrain) || spec.participants?.length || spec.launch) throw Error('recovery completed assignment is not ordinary retired work');
        const holdsPath = join(base, '.practice/swarm-script-holds.json'), holds = existsSync(holdsPath) ? json(holdsPath) : [];
        if (!Array.isArray(holds) || holds.some((h: any) => !h || typeof h.account !== 'string' || same(h.account, r.account))) throw Error('recovery completed account has an open hold');
        const entry = scriptFromRecoverySpec(spec);
        if (!entry) throw Error('recovery completed mission unavailable');
        const baseEnv = { ...spec.env, CAP: spec.env?.CAP ?? '1600' };
        missionRevision = missionSignature({ account: r.account, script: entry, args: spec.args ?? [], env: { ...baseEnv, FLEET_RUN_ID: r.runId } });
        const legacyRevision = missionSignature({ account: r.account, script: entry, args: spec.args ?? [], env: { ...baseEnv, COORDINATOR_RUN_ID: r.runId } });
        if (typeof end.revision !== 'string' || !end.revision || end.revision === missionRevision || end.revision === legacyRevision) throw Error('recovery completed work needs a different mission');
    }
    const swarmStatePath = join(base, '.practice/swarm-state.json');
    const brainStatePath = fleetStateFile(base);
    const clock = options.now ?? Date.now;
    if (existsSync(swarmStatePath)) {
        assertFleetResolved(swarmStatePath, r.account, owner.pid, clock, options.fleetReads);
        if (existsSync(brainStatePath)) {
            // Cross-check active account status in fleet-state.json only when fresh; a stale Brain cycle
            // snapshot does not invalidate a fresh 2 s swarm-state.json controller heartbeat.
            try {
                const brainDoc = json(brainStatePath);
                const observedAt = clock();
                if (
                    brainDoc?.schemaVersion === 1
                    && Number.isFinite(brainDoc.emittedAt)
                    && observedAt - brainDoc.emittedAt >= 0
                    && observedAt - brainDoc.emittedAt <= FLEET_HEARTBEAT_MAX_MS
                ) {
                    assertFleetResolved(brainStatePath, r.account, owner.pid, () => observedAt);
                    for (const runner of runners) assertFleetResolved(brainStatePath, runner, owner.pid, () => observedAt);
                }
            } catch (error) {
                if (error instanceof Error && error.message.startsWith('recovery fleet ownership unresolved:')) throw error;
            }
        }
    } else {
        assertFleetResolved(brainStatePath, r.account, owner.pid, clock, options.fleetReads);
    }
    const status = findAccountStatus(base, r.account);
    const lifecycleRoot = recoveryLifecycleRoot(r.server, base, r.account), latest = readLogoutProof(r.account, r.server, { root: lifecycleRoot });
    let ownAttempt = false;
    if (ownedChild && latest.state === 'held') {
        const attempt = listAttempts(r.account, r.server, { root: lifecycleRoot }).find(a => a.attemptId === latest.attemptId)?.receipt;
        ownAttempt = !!attempt
            && Number.isSafeInteger(attempt.owner.pid) && attempt.owner.pid >= 1
            && attempt.owner.pid === process.pid
            && attempt.owner.coordinatorRunId === r.runId
            && attempt.owner.workerRelease === r.source
            && attempt.owner.script === RECOVERY_SCRIPT;
    }
    const ownStatus = ownAttempt
        && !!status
        && same(status.name, r.account)
        && status.server === r.server
        && status.role === 'recovery'
        && status.goal === RECOVERY_SCRIPT
        && status.coordinatorRunId === r.runId
        && status.workRevision === r.source
        && typeof status.sessionAttemptId === 'string'
        && status.sessionAttemptId === (latest.state === 'held' ? latest.attemptId : '');
    if (status && !ownStatus && status.server === r.server && !status.result && (!Number.isFinite(status.at) || now - status.at < 30000)) throw Error('recovery account has an active external observation');
    if (latest.state === 'invalid') throw Error('recovery lifecycle ownership malformed');
    if (runners.length && !ownedChild && latest.state !== 'held') throw Error('recovery orphan owner unknown');
    if (latest.state === 'none' && status?.server === r.server && !status.result) throw Error('recovery orphan owner unknown');
    if (latest.state === 'held') {
        const attempt = listAttempts(r.account, r.server, { root: lifecycleRoot }).find(a => a.attemptId === latest.attemptId)?.receipt;
        if (!Number.isSafeInteger(attempt?.owner.pid) || attempt!.owner.pid < 1) throw Error('recovery orphan owner unknown');
        // A live id proves an owner only when its process started before the attempt (savedProcessAlive): the system
        // gives the id of an ended worker to a later process, and that process is not the owner.
        if (!ownAttempt && savedProcessAlive(attempt!.owner.pid, attempt!.createdAt, options.processStarts, options.pidAlive)) throw Error('recovery previous session owner still alive');
    }
    const runnerSha256 = sha(readFileSync(join(base, RECOVERY_SCRIPT)));
    if (!options.nativeFixture) {
        const deliveryRef = evidenceResolved(r.qualification?.delivery, base);
        const proofRef = evidenceResolved(r.qualification?.proof, base, deliveryRef.allowed);
        const delivery = deliveryRef.data, proof = proofRef.data;
        const gate = delivery.checks?.find((c: any) => c.id === 'native-session-recovery' && c.phase === 'practice');
        const entry = scriptFromRecoverySpec(spec);
        const recoveryEntries = entry === 'scripts/session-check.ts' ? ['scripts/session-check.ts', RECOVERY_SCRIPT] : entry ? [entry] : undefined;
        const expectedCapabilityRevision = (options.capability ?? (() => recoveryEntries ? cachedReleaseFor(recoveryEntries, base) : undefined))(spec.capability);
        if (delivery.ok !== true || delivery.stage !== 'delivered' || delivery.id !== spec.capability || typeof delivery.runtimeRevision !== 'string' || delivery.runtimeRevision !== expectedCapabilityRevision
            || !Number.isFinite(delivery.at) || delivery.at <= r.endedAt || delivery.at > now
            || !gate || delivery.checks.some((c: any) => c.exitCode !== 0 || c.timedOut)
            || proof.ok !== true) throw Error('recovery lacks current controller-native qualification');
        // Native recovery proof binds to the recovery closure (session-check + session-recovery), not unrelated worker changes;
        // synthetic unit fixtures that stub options.capability keep matching r.source, while runtime callers passing only options.source verify against the recovery closure.
        const expectedProofRevision = options.proofRevision?.()
            ?? (options.capability ? r.source : cachedReleaseFor(['scripts/session-check.ts', RECOVERY_SCRIPT], base));
        verifyNativeRecoveryProof(proof, dirname(proofRef.path), { runtimeRevision: expectedProofRevision, runnerSha256 });
        const logPath = realpathSync(JSON.parse(gate.detail).stdout), deliveryDir = dirname(deliveryRef.path) + sep;
        if (!logPath.startsWith(deliveryDir)) throw Error('recovery native output outside delivery');
        const markers = readFileSync(logPath, 'utf8').split(/\r?\n/).filter(l => l.startsWith('RECOVERY_NATIVE_PROOF '));
        if (markers.length !== 1) throw Error('recovery native proof is not linked to its gate');
        const emitted = JSON.parse(markers[0]!.slice('RECOVERY_NATIVE_PROOF '.length));
        if (emitted.sha256 !== r.qualification.proof.sha256 || realpathSync(resolve(base, emitted.path)) !== proofRef.path) throw Error('recovery native proof gate binding changed');
    }
    return { owner: { pid: owner.pid, nonce: owner.nonce, source: owner.source }, now, runnerSha256, completedEnd: completed ? end : undefined, missionRevision, latest };
}

// The controller publishes a complete immutable permit, then atomically claims the account.
// A crash, malformed marker or failed child leaves its lease held. This module never clears an end or retries.
export function issueRecoveryPermit(r: ControlledRecoveryRequest, base: string, options: RecoveryPermitChecks = {}): Permit {
    const checked = authority(r, base, options, true), paths = recoveryPermitPaths(r, base);
    let producerHistory: ProducerRef[] | undefined;
    if (checked.completedEnd) {
        const attempts = listAttempts(r.account, r.server, { root: recoveryLifecycleRoot(r.server, base, r.account) }), last = attempts.at(-1), a = last?.receipt;
        // A retired producer that reached START but disconnected needs cleanup, not a new owner for its history.
        // authority already checks that its owner is gone. Partial intents and confirmed histories stay refused.
        const held = checked.latest.state === 'held' && checked.latest.attemptId === last?.attemptId && a
            && attempts.every(t => t.receipt && same(t.receipt.account, r.account) && t.receipt.server === r.server && t.receipt.attemptId === t.attemptId)
            && a.createdAt <= a.updatedAt && a.updatedAt <= r.endedAt
            && a.events.some(e => e.kind === 'ready') && a.events.find(e => e.kind === 'ended')?.detail === 'disconnected'
            && a.events.filter(e => e.kind === 'logout').at(-1)?.detail === 'disconnected';
        if (!(checked.latest.state === 'none' && attempts.length === 0) && !held) throw Error('recovery completed account already has producer history');
        producerHistory = attempts.map(({ attemptId, sha256 }) => ({ attemptId, sha256 }));
    }
    assertNoRecoveryLease(r.account, base);
    const permit: Permit = {
        schema: 'session-recovery-permit/1',
        request: r,
        controller: checked.owner,
        issuedAt: checked.now,
        expiresAt: checked.now + 150000,
        runnerSha256: checked.runnerSha256,
        nativeFixture: !!options.nativeFixture,
        ...(checked.completedEnd ? { completedEnd: checked.completedEnd, missionRevision: checked.missionRevision, producerHistory } : {}),
    };
    mkdirSync(dirname(paths.permit), { recursive: true });
    writeFileSync(paths.permit, JSON.stringify(permit), { flag: 'wx' });
    linkSync(paths.permit, paths.lease);
    return permit;
}

export function current(r: ControlledRecoveryRequest, base: string, options: RecoveryPermitChecks, controller = false, ownedChild = false): Permit {
    const checked = authority(r, base, options, controller, ownedChild), paths = recoveryPermitPaths(r, base), p = json(paths.permit);
    if (!isDeepStrictEqual(p.completedEnd, checked.completedEnd) || p.missionRevision !== checked.missionRevision) throw Error('recovery completed end or mission changed');
    if (p.completedEnd) {
        const attempts = listAttempts(r.account, r.server, { root: recoveryLifecycleRoot(r.server, base, r.account) });
        const history: ProducerRef[] = p.producerHistory ?? [], retained = attempts.slice(0, history.length).map(({ attemptId, sha256 }) => ({ attemptId, sha256 }));
        if (!isDeepStrictEqual(history, retained)) throw Error('recovery completed producer ownership changed');
        const fresh = attempts.slice(history.length);
        if (fresh.length) {
            const child = existsSync(paths.child) ? json(paths.child) : null, used = existsSync(paths.used) ? json(paths.used) : null, a = fresh[0]?.receipt;
            if (fresh.length !== 1 || !a || child?.pid !== used?.pid || used?.nonce !== r.nonce || a.createdAt < p.issuedAt
                || !('attemptId' in checked.latest) || checked.latest.attemptId !== fresh[0]?.attemptId
                || a.owner.pid !== child.pid || a.owner.coordinatorRunId !== r.runId || a.owner.workerRelease !== r.source || a.owner.script !== RECOVERY_SCRIPT)
                throw Error('recovery completed producer ownership changed');
        } else if (history.length ? checked.latest.state !== 'held' || checked.latest.attemptId !== history.at(-1)?.attemptId : checked.latest.state !== 'none') throw Error('recovery completed producer ownership changed');
    }
    if (p.schema !== 'session-recovery-permit/1' || p.nativeFixture !== !!options.nativeFixture || !isDeepStrictEqual(p.request, r) || !isDeepStrictEqual(p.controller, checked.owner)
        || p.runnerSha256 !== checked.runnerSha256 || !Number.isFinite(p.issuedAt) || p.issuedAt > checked.now || p.expiresAt !== p.issuedAt + 150000 || checked.now >= p.expiresAt
        || sha(readFileSync(paths.lease)) !== sha(readFileSync(paths.permit))) throw Error('recovery permit expired or changed');
    return p;
}

export function bindRecoveryChild(r: ControlledRecoveryRequest, pid: number, base: string, options: RecoveryPermitChecks = {}) {
    current(r, base, options, true); if (!Number.isSafeInteger(pid) || pid < 1) throw Error('invalid recovery child');
    writeFileSync(recoveryPermitPaths(r, base).child, JSON.stringify({ pid, nonce: r.nonce, runId: r.runId }), { flag: 'wx' });
}

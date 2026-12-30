import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import type { BotSDK } from '../../../../vendor/rs-sdk/sdk/index';
import type { acquireFleetSwarmClaimAsync, acquireFleetTradeClaimAsync } from '../fleet-trade-claim';
import { shareLocIndex } from '../loc-index-share';
import { ironmanLoginRefusal, processEntry } from '../ironman-accounts';
import { installIronmanGroundGate, isProtectedIronmanAccount, PROTECTED_IRONMAN_ACCOUNTS } from '../ironman-ground-gate';
import { ironmanGroundRules } from '../ironman-ground';
import { hasIronmanLossGate, installIronmanLossGate } from '../ironman-loss-gate';
import { takeLiveAccountPlace } from '../live-account-cap';
import { isLocalServer } from '../localserver';
import { loadPathfinding, pathfindingSnapshotUsable } from '../pathcache';
import { hasStopFile, lifecycleRootForServer } from '../practice-paths';
import { beginSessionAttempt, lifecycleOwner, type SessionAttempt } from '../session-lifecycle';
import type { RecoveryConnectionAdmission } from '../session-recovery-permit';
import { installShopBuyBatch, installShopBuyRecord, installShopTradeResend } from '../shop-open';
import { isActiveSpecialist } from '../specialist-boards';
import { loginWaitOf } from '../relog-chain';
import { endLoginHold, holdForLogin } from '../login-hold';
import { recordOwnedAccount, tradePartners, tradeRefusal } from '../tradeguard';
import { tickIdleFor } from '../tick-stream';
import { assertVendorRewritesApplied } from '../vendor-rewrite';
import { gameDialAddress, installGameWebSocketProxy } from '../websocket-proxy';
import { installHeadlessClientSlim, releaseSessionClient, trimHeadlessClientCaches } from './headless-slim';
import { installTickActionWaits } from './lockstep';
import { createShim } from './shim';
import { practicePacketCounts } from './packet-counts';
import { connectFailedDetail, inProcessSdkConfig, loginJitterFor, observeFetch, repoRoot, vendor } from './transport';
import type { ClientLike, Session, Shim, StartSession, TradeAdmission } from './types';

let pathfindingReady = false;

// Bots of this process that log in or are logged in. A host job (packages/core/src/host.ts) and a squad job hold
// several; multi-bot processes keep the short claim window while solo processes use the patient retry budget.
let botsInProcess = 0;
export const botsInThisProcess = () => botsInProcess;

// The swarm declares how many bots the job of a process holds (SWARM_BOTS, scripts/swarm.ts). The count above sees a
// bot only when it logs in: the first bot of a host logs in before its second bot starts. So only a process that is
// declared to hold one bot may wait. A process with no declaration (a manual run, a fleet trade) does not wait.
// A caller that needs this bot may ask for the wait (patientClaim): the startup of a squad opens its members one at a
// time before any fight (packages/workers/src/pvp/squad.ts openSquad), and a live Iron Man stage opens its partner while
// the main bot plays (scripts/ironman-live-run/run-module.ts). The claim runs Git off the event loop.
export const soloProcess = (env: Record<string, string | undefined> = process.env) => env.SWARM_BOTS === '1';

const isReservedAccount = (name: string) => name.toLowerCase() === 'haggis' || isActiveSpecialist(name);

export async function connectInProcess(opts: {
    name: string;
    password: string;
    server?: string;
    members?: boolean;
    lifecycleRoot?: string;
    beforeConnect?: () => void | Promise<void>;
    lockPlan?: boolean;
    recoverSwarm?: RecoveryConnectionAdmission;
    trade?: TradeAdmission;
    allowTradePartners?: readonly string[];
    patientClaim?: boolean;
}): Promise<Session> {
    if (opts.lifecycleRoot && !isLocalServer(opts.server ?? 'localhost:8888')) throw Error('lifecycle root override is local-only');
    const server = opts.server ?? 'localhost:8888';
    const live = !isLocalServer(server);
    // Every live login of every tool passes here. A protected Iron Man account logs in only from its live-runner: a
    // Fleet Brain job, a fleet order, a recovery or a pool host is refused before any connection.
    const ironmanRefusal = live ? ironmanLoginRefusal(opts.name, { entry: processEntry(), env: process.env }) : null;
    if (ironmanRefusal) throw Error(`IRONMAN_LOGIN_GATE: ${ironmanRefusal}`);
    if (live && process.env.SIM_LOCKSTEP === '1') throw Error('lockstep requires a local practice server');
    if (!live && opts.trade) throw Error('fleet trade claim requires a live server');
    const swarm = live && !!process.env.SWARM_LEASE_HOLDER;
    const checkGate = live || isReservedAccount(opts.name) || !!process.env.PRACTICE_GATE_ROOT;
    const gateMod = checkGate ? await import('../haggisgate') : null;
    const ticket = gateMod ? gateMod.assertLoginAllowed(opts.name, Date.now(), process.env, server) : undefined;
    installGameWebSocketProxy();
    installHeadlessClientSlim();
    // dom-shim must load before any webclient `#/` module (session.ts:15 does the same).
    await import(vendor('server/webclient/src/lite/dom-shim.ts'));
    const [{ startSession }, { BotSDK }, { BotActions }, { serviceWanted }] = await Promise.all([
        import(vendor('server/webclient/src/lite/session.ts')),
        import(vendor('sdk/index.ts')),
        import(vendor('sdk/actions.ts')),
        import('../route-plan'),
        shareLocIndex(),
    ]);
    const useService = serviceWanted();
    if (!pathfindingReady) {
        // With a saved snapshot of the current source key (a stale one does not count) or an active route service,
        // the local route finder loads on its first use (pathcache.ts restorePathfindingOnFirstUse, or
        // loadPathfinding() from a route call), so a bot that delegates to route-service or stands at one bank never
        // holds the grid. Without either, this login builds and saves the snapshot once for the machine.
        // ROUTE_FINDER=eager always loads it here.
        if (process.env.ROUTE_FINDER === 'eager' || (!useService && !pathfindingSnapshotUsable())) await loadPathfinding();
        pathfindingReady = true;
    }
    const cacheDir = join(repoRoot, '.practice', 'cache');
    mkdirSync(cacheDir, { recursive: true });
    const lifecycle: NonNullable<Parameters<typeof beginSessionAttempt>[1]> = { root: opts.lifecycleRoot ?? lifecycleRootForServer(server, repoRoot) };
    const beforeConnect = async () => {
        assertVendorRewritesApplied(live);
        const currentTicket = gateMod ? gateMod.assertLoginAllowed(opts.name, Date.now(), process.env, server) : undefined;
        if (currentTicket !== ticket) throw Error('specialist authorization changed before login');
        if (live) {
            const { fleetLeaseAllowsWorker } = await import('../fleet-lease');
            if (!fleetLeaseAllowsWorker(repoRoot)) throw Error('fleet controller lease unavailable');
        }
        if (live && (hasStopFile(opts.name, repoRoot) || (swarm && hasStopFile('swarm', repoRoot)))) {
            throw Error('live admission paused by stop file');
        }
        const recovery = live ? opts.recoverSwarm : undefined;
        if (recovery) {
            const { assertSpentRecoveryConnection, waitOutStaleHeartbeat } = await import('../session-recovery-permit');
            await waitOutStaleHeartbeat(async () => { assertSpentRecoveryConnection(recovery, opts.name, server, repoRoot); await opts.beforeConnect?.(); });
        } else await opts.beforeConnect?.();
        if (currentTicket) {
            if (live) {
                const { assertWorkerReleaseAsync } = await import('../worker-release');
                await assertWorkerReleaseAsync();
            }
            const { MAX_SPECIALIST_RETURNS, specialistReturnOf } = await import('../specialist-launch');
            const back = specialistReturnOf(opts.name, server, currentTicket, { root: lifecycle.root! });
            const known = lifecycle.owner?.specialistAuthorization?.return?.after;
            lifecycle.owner = { ...lifecycleOwner(), specialistAuthorization: { ticket: currentTicket, mission: process.env.SWARM_MISSION_HASH!, ...(back ? { return: back } : {}) } };
            // Each return is on record: this line, and the number and the lost attempt in the receipt of the new one.
            if (back && known !== back.after) console.log(`SPECIALIST_RETURN n=${back.n}/${MAX_SPECIALIST_RETURNS} after=${back.after} bot=${opts.name}`);
        }
        opts.trade?.check(server);
    };
    const sdk = new BotSDK(inProcessSdkConfig(opts));
    if (useService) {
        const pathMod = await import('../world') as { installRemoteSendFindPath?: (sdk: BotSDK) => void };
        pathMod.installRemoteSendFindPath?.(sdk);
    }
    const planLock = (opts.lockPlan || ticket || opts.trade) ? (await import('../plan-lock')).planLockDir : undefined;
    const side = live ? (await import('../fleet')).mySide() : undefined;
    const settlePlace = live ? await takeLiveAccountPlace(opts.name) : undefined;
    const session = startInProcessSession(opts, {
        startSession,
        sdk,
        Actions: BotActions,
        cacheDir,
        beforeConnect,
        planLock,
        lifecycle,
        sharedAccount: live ? { root: repoRoot, side: side!, recover: !!opts.recoverSwarm, admission: opts.recoverSwarm, trade: opts.trade } : undefined,
        ...(opts.patientClaim ? { patientClaim: true } : {}),
    });
    void session.then(s => settlePlace?.(s), () => settlePlace?.());
    return session;
}

type SwarmClaimHandle = {
    nonce: string;
    armNetwork: () => void;
    abortBeforeNetwork: () => void | Promise<void>;
    releaseAfterLogout: (attemptId: string) => void | Promise<void>;
};
type SwarmClaimFn = (
    root: string,
    input: { account: string; server: string; side: string },
    options?: Parameters<typeof acquireFleetSwarmClaimAsync>[2],
) => SwarmClaimHandle | Promise<SwarmClaimHandle>;

// The error of a failed connect. The lite client rejects with the WebSocket itself when its game socket fails to open
// (live IronKilt: `ERROR script threw: WebSocket {}`, `RESULT fail script threw: [object WebSocket]`), and the stage
// verdict could not read that as a network failure. An Error passes through unchanged.
function connectFailure(error: unknown): Error {
    if (error instanceof Error) return error;
    const text = String(error);
    return new Error(text === '[object WebSocket]'
        ? `login: the game socket failed before the session opened (${text})`
        : `login: connect failed with a non-Error value (${text.slice(0, 200)})`, { cause: error });
}

// The network part of connectInProcess. The lifecycle intent is written first; if it cannot be written, no
// connection starts. Every later event comes from this session's own callbacks. Tests pass a fake startSession.
export async function startInProcessSession(
    opts: { name: string; password: string; server?: string; members?: boolean; allowTradePartners?: readonly string[] },
    deps: {
        startSession: StartSession;
        sdk: BotSDK;
        Actions: new (sdk: BotSDK) => BotActions;
        cacheDir: string;
        lifecycle?: Parameters<typeof beginSessionAttempt>[1];
        recordOwned?: typeof recordOwnedAccount;
        beforeConnect?: () => void | Promise<void>;
        planLock?: string;
        sharedAccount?: { root: string; side: string; recover?: boolean; admission?: RecoveryConnectionAdmission; trade?: TradeAdmission };
        claimSwarm?: SwarmClaimFn;
        soloProcess?: boolean;
        countBots?: () => number;
        patientClaim?: boolean;
    },
): Promise<Session> {
    const { startSession, sdk, Actions, cacheDir } = deps;
    const ironmanByName = PROTECTED_IRONMAN_ACCOUNTS.has(opts.name.trim().toLowerCase());
    let endResolve!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { endResolve = r; });
    // This bot counts from here until its login fails or its session ends.
    botsInProcess++;
    let counted = true;
    const leave = () => { if (counted) { counted = false; botsInProcess--; } };
    void ended.then(leave);
    let shim: Shim | null = null;
    const host = opts.server ?? 'localhost:8888'; // host:port, same as SERVER in bot.env
    let sharedClaim: SwarmClaimHandle | undefined;
    let tradeClaim: Awaited<ReturnType<typeof acquireFleetTradeClaimAsync>> | undefined;
    const admit = async () => {
        // Async imports/pathfinding can outlive an owner stop. Recheck before any intent or network work.
        await deps.beforeConnect?.();
        if (deps.sharedAccount) {
            const { root, side, recover, admission, trade } = deps.sharedAccount;
            const target = { account: opts.name, server: host, side };
            if (trade) {
                const { acquireFleetTradeClaimAsync: acquireTrade } = await import('../fleet-trade-claim');
                tradeClaim = await acquireTrade(root, { ...target, orderId: trade.orderId, role: trade.role });
            } else {
                const claimFn = deps.claimSwarm ?? (await import('../fleet-trade-claim')).acquireFleetSwarmClaimAsync;
                // The one bot of a process, outside the plan lock, waits for a slow Git authority (about 130 s at most), and
                // so does a login that asked for it (patientClaim). A bot of a process with several bots and a login under the
                // lock keep the short window so logins fail fast instead of holding the queue or plan lock.
                sharedClaim = await claimFn(root, target, {
                    recover,
                    admission,
                    patient: !deps.planLock && (deps.patientClaim === true || ((deps.soloProcess ?? soloProcess()) && (deps.countBots ?? botsInThisProcess)() === 1)),
                });
            }
            await loginWaitOf(opts.name)?.();
            await deps.beforeConnect?.(); // A stop or expired permit can land during the Git call or the wait.
            if (trade && tradeClaim) trade.prepare(tradeClaim);
        } else {
            const wait = loginWaitOf(opts.name);
            // The wait counts game ticks, so the world runs in it.
            if (wait) { endLoginHold(opts.name); await wait(); holdForLogin(opts.name); }
        }
        const claim = sharedClaim ?? tradeClaim;
        const lifecycle = claim ? {
            ...deps.lifecycle,
            owner: { ...(deps.lifecycle?.owner ?? lifecycleOwner()), sharedClaimNonce: claim.nonce },
        } : deps.lifecycle;
        const attempt = beginSessionAttempt({ account: opts.name, server: host, members: opts.members, secret: opts.password }, lifecycle);
        claim?.armNetwork();
        return attempt;
    };
    // Plan-locked callers publish intent before another plan writer may proceed.
    let attempt: SessionAttempt;
    try {
        attempt = deps.planLock ? await (await import('../plan-lock')).withPlanWrite(admit, deps.planLock) : await admit();
    } catch (error) {
        // No call to startSession has run. A failed release leaves the shared hold in place.
        leave();
        endLoginHold(opts.name);
        try {
            await tradeClaim?.release();
            await sharedClaim?.abortBeforeNetwork();
        } catch { console.error('fleet account claim retained after admission refusal'); }
        throw error;
    }
    let session: Awaited<ReturnType<StartSession>>;
    let confirmedLogout = false;
    const http = observeFetch();
    const releaseConfirmed = async () => {
        if (!sharedClaim || !confirmedLogout) return;
        try { await sharedClaim.releaseAfterLogout(attempt.attemptId); }
        catch { console.error('fleet swarm claim retained after logout'); }
    };
    try {
        session = await startSession({
            host: gameDialAddress(host),
            username: opts.name,
            password: opts.password,
            cacheDir,
            quiet: true,
            onClient: (client: ClientLike) => {
                // Before the first packet: no ground packet of a protected Iron Man account leaves without the loot
                // guard's approval, and no trade, duel, Grand Exchange, PvP or shop packet that ends Iron Man status
                // leaves at all, whichever tool opened the session (ironman-ground-gate.ts, ironman-loss-gate.ts).
                if (isProtectedIronmanAccount(opts.name)) installIronmanGroundGate(client as unknown as Record<string, unknown>, { account: opts.name });
                // Practice uses generated account names. A live partner shares IRONMAN_LIVE_STAGE with the runner.
                if (ironmanByName || process.env.IRONMAN_ELIGIBLE === '1') {
                    installIronmanLossGate(client as unknown as Record<string, unknown>, { account: opts.name });
                    if (!hasIronmanLossGate(client)) throw Error('IRONMAN_NO_LOSS_GATE: packet writer unavailable');
                }
                const extraTradePartners = (opts.allowTradePartners ?? []).map(n => n.trim().toLowerCase()).filter(Boolean);
                const created = createShim(client, sdk, action => {
                    const a = action as any;
                    const trading = a.type === 'interactPlayer' && a.optionIndex === 4 || ['clickComponent', 'clickComponentWithOption'].includes(a.type) && [3420, 3546].includes(a.componentId);
                    if (!trading) return null;
                    const allowed = extraTradePartners.length ? new Set([...tradePartners(host), ...extraTradePartners]) : tradePartners(host);
                    return tradeRefusal(a, sdk.getState(), allowed, ironmanGroundRules() || ironmanByName);
                }, practicePacketCounts(client, host, opts.name));
                shim = created;
                created.start();
            },
            ...(loginJitterFor(host) !== undefined ? { loginJitterMs: loginJitterFor(host) } : {}),
            ...(opts.members !== undefined ? { members: opts.members } : {}),
            onEnd: (end: { reason: string }) => {
                // The server end reason of this exact attempt; 'logged-out' is the only logout confirmation.
                if (attempt.record('ended', end.reason) && end.reason === 'logged-out') confirmedLogout = true;
                // Publish the lifecycle event before rejected queued actions can
                // be mistaken by their callers for a task prerequisite failure.
                endResolve({ reason: end.reason });
                (shim as Shim | null)?.stop(end.reason);
            },
        });
    } catch (e) {
        (shim as Shim | null)?.stop('connect-failed');
        // The receipt keeps the raw text (session-admission.ts NO_GAME_SOCKET reads `[object WebSocket]`).
        attempt.record('connect-failed', connectFailedDetail(e, http.rows));
        await releaseConfirmed();
        leave();
        endLoginHold(opts.name);
        throw connectFailure(e);
    } finally { http.restore(); }
    // The bootstrap callback runs before startSession returns.
    const sh = shim as Shim | null;
    if (!sh) {
        attempt.record('connect-failed', 'no packet observer');
        await releaseConfirmed();
        leave();
        throw new Error('Session did not install its packet observer');
    }
    attempt.record('connected');
    (deps.recordOwned ?? recordOwnedAccount)(opts.name, host);
    try { tradePartners(host); } catch { /* test doubles may omit filesystem bots dir */ }
    const bot: BotActions = new Actions(sdk);
    installTickActionWaits(bot, () => sh.tick());
    const result: Session = {
        name: opts.name,
        sdk,
        bot,
        tick: () => sh.tick(),
        onTick: cb => sh.onTick(cb),
        ...(tickIdleFor(host) !== undefined ? { tickIdleMs: tickIdleFor(host) } : {}),
        bankObservation: () => sh.bankObservation(),
        direct: a => sh.direct(a),
        onCommand: cb => sh.onCommand(cb),
        record: r => sh.record(r),
        ended,
        client: session.client,
        lifecycle: attempt,
        async close() {
            sh.stop('stopped');
            session.stop();
            await session.stopped;
            releaseSessionClient(session.client);
            attempt.record('closed');
            await releaseConfirmed();
        },
    };
    installShopTradeResend(result);
    installShopBuyBatch(result);
    installShopBuyRecord(result);
    // Every session gets the HP floor (hp-floor.ts) here, before any script or guard holds it: a script that starts
    // no guard of its own still cannot fight on to a death. Only a local practice server can turn it off (hpFloorOff).
    const floorMod = await import('../hp-floor');
    if (!floorMod.hpFloorOff(process.env, isLocalServer(host), process.argv[1] ?? '')) floorMod.installHpFloor(result);
    // A protected Iron Man account keeps auto-retaliate off in the Wilderness in every session: hitting back at a player
    // is the one way to PvP combat XP and PvP loot that the loss gate cannot refuse as a packet (ironman-pvp.ts).
    if (ironmanByName) (await import('../ironman-pvp')).attachIronmanRetaliateGuard(result);
    await trimHeadlessClientCaches();
    return result;
}

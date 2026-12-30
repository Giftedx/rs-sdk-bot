// Session settlement, logout reporting, monitor teardown, and process exit handling.
import type { Session } from '../inprocess';
import { hpFloorOf } from '../hp-floor';
import {
    closeWithin,
    deathRecoveries,
    eatGuards,
    finishHooks,
    ledgers,
    logoutSession,
    prayerGuards,
    randomEvents,
    records,
    sessionLogs,
    settlements,
    settling,
    stallWatches,
    statuses,
} from './monitors';
import type { FinishDetail, SettlementOptions } from './rules';
import { currentHostedScope } from './host-scope';
import { borrowedFrom, latestSession, settleTargets } from './relog';
import { stopStays } from '../stop-hold';

// A record whose file is not complete in this time is left as it is; the exit does not wait longer.
const RECORD_FLUSH_MS = 3000;
// Exceeds one SWARM_CLAIM_PUSH_MS (20 s) release push. A session that did not log out keeps scoring, so it ends soon.
const CLOSE_TIMEOUT_MS = 25_000;
// After a confirmed logout the close only releases the account claim, and no tick counts. The release tries 3 pushes of
// SWARM_CLAIM_PUSH_MS (fleet-trade-claim.ts). A slow GitHub answer must not fail a finished stage.
const LOGGED_OUT_CLOSE_TIMEOUT_MS = 75_000;
export const closeTimeoutMs = (logouts: readonly string[]): number =>
    logouts.length > 0 && logouts.every(o => o === 'logged-out') ? LOGGED_OUT_CLOSE_TIMEOUT_MS : CLOSE_TIMEOUT_MS;
/** The process exit when a settle hangs: the longest close and the 5 s that the logout and the record take. */
const FINISH_BACKSTOP_MS = LOGGED_OUT_CLOSE_TIMEOUT_MS + 5_000;

type FinishHook = NonNullable<ReturnType<typeof finishHooks.get>>;
const hookOf = (s: Session | undefined): FinishHook | undefined => finishHooks.get(String((s as { name?: string } | undefined)?.name ?? '').toLowerCase());
/** The finish hook of each session when its settle started. */
const hookAtSettle = new WeakMap<Session, FinishHook | undefined>();

/**
 * Whether the session, or the session that lent it, was settled for an earlier runner. A script can go on for a moment
 * after its connection drops. The account's hook then belongs to the next run of the stage, and a late finish must not
 * end that run.
 */
function settledForEarlierRunner(session: Session | undefined): boolean {
    for (let s = session && latestSession(session); s; s = borrowedFrom(s)) {
        if (hookAtSettle.has(s)) return hookAtSettle.get(s) !== hookOf(s);
    }
    return false;
}

export async function finish(sessions: Session[], ok: boolean, detail: FinishDetail, opts: Pick<SettlementOptions, 'logout'> = {}): Promise<never> {
    if (settledForEarlierRunner(sessions[0])) return new Promise<never>(() => {});
    const hosted = currentHostedScope();
    const hook = hookOf(sessions[0]);
    if (hook) {
        const log = sessions.map(s => sessionLogs.get(s)).find(Boolean) ?? (hosted ? (l: string) => hosted.log(l) : undefined);
        const final = await settle(sessions, ok, detail, log ? { ...opts, log } : opts);
        hook(final, detail);
        return new Promise<never>(() => {});
    }
    // A helper module's finish() inside a bot host ends the hosted bot that runs it (host-scope.ts).
    if (hosted) return hosted.finish(sessions, ok, detail);
    // Inside a bot host other bots share this process: log this one out and stop here, never exit the host.
    if ((globalThis as { __rsBotHost?: unknown }).__rsBotHost) { await settle(sessions, ok, detail, opts); console.log('WARN finish inside a bot host without a runner hook; this bot stops, the host keeps running'); return new Promise<never>(() => {}); }
    const final = await settle(sessions, ok, detail, {
        ...opts,
        // Backstop: two proving runs printed RESULT ok and then sat until the 300 s kill (cause not found).
        // Logout runs first, so the account leaves the world either way; this only bounds the process.
        onReported: okNow => { setTimeout(() => { console.log('WARN finish backstop exit'); process.exit(okNow() ? 0 : 1); }, FINISH_BACKSTOP_MS).unref?.(); },
    });
    process.exit(final ? 0 : 1);
}

// Combat logout lock is 16 ticks after the last hit (logout.rs2:27). Keep guards alive while actively fighting.
function isSessionInCombat(s: Session): boolean {
    const st = (s as { sdk?: { getState?: () => any } }).sdk?.getState?.();
    const p = st?.player;
    if (!p) return false;
    if (p.combat?.inCombat === true) return true;
    const tick = typeof st?.tick === 'number' ? st.tick : (typeof s.tick === 'function' ? s.tick() : 0);
    const lastHit = p.combat?.lastDamageTick;
    if (typeof lastHit === 'number' && lastHit >= 0 && Number.isFinite(tick) && tick - lastHit <= 16) return true;
    const clientSlot = (s as { client?: { selfSlot?: unknown } }).client?.selfSlot;
    const selfSlot = typeof clientSlot === 'number' && clientSlot >= 0
        ? clientSlot
        : (typeof p.index === 'number' && p.index >= 0 ? p.index : null);
    const others = Array.isArray(st?.nearbyPlayers) ? st.nearbyPlayers : [];
    for (const n of Array.isArray(st?.nearbyNpcs) ? st.nearbyNpcs : []) {
        if (!n || n.hp === 0 || typeof n.targetIndex !== 'number' || n.targetIndex < 32768) continue;
        const slot = n.targetIndex - 32768;
        if (selfSlot !== null ? slot === selfSlot : !others.some((q: any) => q?.index === slot)) return true;
    }
    return false;
}

const loggedOut = new WeakSet<Session>();
/** Whether a settle logged the session out and closed it, with any result of its script. */
export const loggedOutBySettle = (s: Session): boolean => loggedOut.has(s);

async function isSessionEnded(s: Session): Promise<boolean> {
    if (!s.ended || typeof (s.ended as Promise<unknown>).then !== 'function') return false;
    return Promise.race([
        (s.ended as Promise<unknown>).then(() => true, () => true),
        Promise.resolve(false),
    ]);
}

// finish() without the exit: prints RESULT, the ledgers and events, logs every account out, closes every session,
// and returns the final ok. The bot host (host.ts) calls it once per hosted script.
export function settle(sessions: Session[], ok: boolean, detail: FinishDetail, opts: SettlementOptions = {}): Promise<boolean> {
    // A session a relog replaced settles its latest session (relog.ts).
    const unique = settleTargets(sessions);
    const existing = [...new Set(unique.map(s => settlements.get(s)).filter((p): p is Promise<boolean> => !!p))];
    const fresh = unique.filter(s => !settlements.has(s));
    if (!fresh.length && existing.length === 1) return existing[0]!;
    if (!fresh.length && existing.length > 1) return Promise.all(existing).then(results => results.every(Boolean));
    const prior = Promise.all(existing).then(results => results.every(Boolean));
    const result = settleOnce(fresh, ok, detail, opts, prior);
    for (const s of fresh) { settlements.set(s, result); hookAtSettle.set(s, hookOf(s)); }
    return result;
}

async function settleOnce(sessions: Session[], ok: boolean, detail: FinishDetail, opts: SettlementOptions, prior: Promise<boolean>): Promise<boolean> {
    const [{ formatLedger }, { runShutdownTasks }, { tickWaits }] = await Promise.all([
        import('../ledger'),
        import('../shutdown'),
        import('../tick-stream'),
    ]);
    // A script that ends during a death recovery does not log the account out under it.
    await Promise.all(sessions.map(s => deathRecoveries.get(s)));
    for (const s of sessions) settling.add(s);
    // The tasks of shutdown.ts (an open kill-feed check and its socket) finish before the logout and the exit.
    await runShutdownTasks();
    // A settling script waits for nothing more, and logout needs ticks: count as waiting so a lockstep tick is not held.
    tickWaits.active++;
    try {
        const hostedScope = currentHostedScope();
        const log = opts.log ?? sessions.map(s => sessionLogs.get(s)).find(Boolean) ?? (hostedScope ? (l: string) => hostedScope.log(l) : (l: string) => console.log(l));
        for (const s of sessions) {
            // The ledger keeps counting through the combat leave and the logout (its `post` segment); the LEDGER
            // line follows the LOGOUT line, so every logged-in tick of the session is in it.
            ledgers.get(s)?.logout();
            // Out of combat, release prayer/eat guards before logout so prayers do not drain; while still in combat,
            // keep both guards running through logout and release them in finally.
            if (!isSessionInCombat(s)) {
                void prayerGuards.get(s)?.release(); prayerGuards.delete(s);
                eatGuards.get(s)?.stop(); eatGuards.delete(s);
                if (!borrowedFrom(s)) hpFloorOf(s)?.stop();
            }
            const e = randomEvents.get(s); if (e) { e.stop(); log(`EVENTS ${JSON.stringify(e.counts())} bot=${s.name}`); }
        }
        const leaveCombatIfNeeded = async (s: Session, phase: 'initial' | 'retry'): Promise<void> => {
            if (opts.logout || borrowedFrom(s) || !isSessionInCombat(s)) return;
            // The script gave way to the stop at a safe place (stop-hold.ts): only the logout window is left to wait.
            if (phase === 'initial' && stopStays(s.sdk)) return;
            if (await isSessionEnded(s)) return;
            if (typeof s.onTick !== 'function' || typeof s.direct !== 'function') return;
            try {
                const { leaveCombat } = await import('../combat-leave');
                const end = await leaveCombat(s, { walkTicks: 60, quietTicks: 25, moves: 2, log });
                log(`SETTLE_LEAVE phase=${phase} bot=${s.name} underAttack=${end.underAttack} left=${end.left} quiet=${end.quiet} ticks=${end.ticks} tiles=${end.tiles} eats=${end.eats}`);
            } catch (error) {
                log(`WARN settle leaveCombat (${phase}) failed bot=${s.name}: ${String(error)}`);
            }
        };
        if (!opts.logout) {
            await Promise.all(sessions.map(s => leaveCombatIfNeeded(s, 'initial')));
        }
        opts.onReported?.(() => ok);
        for (const s of sessions) statuses.get(s)?.observe();
        const outs = await Promise.all(sessions.map(async s => {
            if (opts.logout) return opts.logout(s);
            const pg = prayerGuards.get(s);
            pg?.pauseFlicks?.(true);
            let out = await logoutSession(s);
            if (out === 'timeout' && isSessionInCombat(s)) {
                pg?.pauseFlicks?.(false);
                await leaveCombatIfNeeded(s, 'retry');
                pg?.pauseFlicks?.(true);
                out = await logoutSession(s);
            }
            return out;
        }));
        const realOuts = outs.filter((_, i) => !borrowedFrom(sessions[i]!));
        if (realOuts.length) log(`LOGOUT ${realOuts.join(' ')}`);
        if (realOuts.length !== outs.length) log(`SESSION_HANDOFF deferred=${outs.length - realOuts.length}`);
        for (const s of sessions) { const l = ledgers.get(s); if (l) log(`${formatLedger(l.stop())} at=${Date.now()} bot=${s.name}`); }
        // A session the server did not end keeps adding scored playtime until its 500-tick timeout, so it fails the run.
        if (outs.some(o => o !== 'logged-out')) { log(`WARN logout did not complete: ${outs.join(' ')}`); ok = false; }
        const c = await closeWithin(sessions, closeTimeoutMs(outs));
        if (c.timedOut > 0) log(`WARN ${c.timedOut} session close(s) timed out`);
        if (c.timedOut > 0) ok = false;
        else sessions.forEach((s, i) => { if (outs[i] === 'logged-out') loggedOut.add(s); });
        // The session end normally ends its record; a close that timed out may not have. Then wait for the file.
        await Promise.all(sessions.map(s => {
            const r = records.get(s); if (!r) return;
            records.delete(s);
            r.end(typeof s.tick === 'function' ? s.tick() : 0, 'settled');
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeout = new Promise<void>(resolve => {
                timer = setTimeout(resolve, RECORD_FLUSH_MS);
                timer.unref?.();
            });
            return Promise.race([r.flushed, timeout]).finally(() => {
                if (timer !== undefined) clearTimeout(timer);
            });
        }));
        if (!await prior) ok = false;
        let finalDetail: string;
        try { finalDetail = typeof detail === 'function' ? detail(ok) : detail; }
        catch (error) { ok = false; finalDetail = `final accounting: ${String(error)}`; }
        log(`RESULT ${ok ? 'ok' : 'fail'} ${finalDetail}`);
        return ok;
    } finally {
        for (const s of sessions) {
            ledgers.get(s)?.stop();
            ledgers.delete(s);
            const pg = prayerGuards.get(s);
            if (pg) { prayerGuards.delete(s); void pg.release().catch(() => {}); }
            eatGuards.get(s)?.stop();
            eatGuards.delete(s);
            if (!borrowedFrom(s)) hpFloorOf(s)?.stop();
            statuses.get(s)?.stop();
            statuses.delete(s);
            (s.client as { interfaces?: { release?: () => void } } | undefined)?.interfaces?.release?.();
            stallWatches.get(s)?.stop();
            stallWatches.delete(s);
            randomEvents.get(s)?.stop();
            randomEvents.delete(s);
            const rec = records.get(s);
            if (rec) { records.delete(s); rec.end(typeof s.tick === 'function' ? s.tick() : 0, 'settled'); }
        }
        tickWaits.active = Math.max(0, tickWaits.active - 1);
    }
}

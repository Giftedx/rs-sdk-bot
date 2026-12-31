// Plays several worker scripts in a row on one login. Each script opens "its" account as usual and gets a loan of the session
// that is online already, so a run of many legs has one login, one logout and one RESULT line. The loan and the step host are
// those of the plan rows (ironman-live-run/plan-row-live.ts).
import { resolve } from 'node:path';
import { logoutSession, openBot, openHooks, settle, type OpenBotOptions } from '../packages/core/src/bot';
import type { Step } from '../packages/core/src/chain-step';
import { hasStopFile } from '../packages/core/src/practice-paths';
import { holdSessionPrayer } from '../packages/core/src/prayer-guard';
import { holdSessionEater } from '../packages/core/src/sustain';
import type { Session } from '../packages/core/src/inprocess';
import { holdPartResults } from '../packages/core/src/status';
import { indentWriter } from '../packages/core/src/run-child';
import { executionContext } from '../vendor/rs-sdk/sdk/execution-context';
import { awaitServerAnswer, CUT_RETURNS, readServerHost } from './combat-quest-specialists';
import { adoptStopRoute, borrowSession, closeLentDialog, lendRelog, openRoutedSession, runStepInProcess, type BorrowedSessionHandle } from './ironman-live-run/plan-row-live';

export interface HeldAccount {
    /** Plays one script on the held login and returns its RESULT line. */
    run(step: Step): Promise<string>;
    /** The tick of the held login, 0 before the first login. */
    tick(): number;
    /** Logs the account out, prints the only RESULT line of the run and ends the process. */
    end(ok: boolean, detail: string): Promise<never>;
}

// openBot reads these switches at the login, and the legs share one login. So the login takes the switches of the whole run,
// and a leg that turns a guard off holds that guard while it plays.
const GUARD_KEYS = ['PRAYER_GUARD', 'EAT_GUARD', 'RANDOM_EVENTS'] as const;

/** The time that a leg has after a lost connection to log in again by itself or to fail. */
const CUT_GRACE_MS = 45_000;

/** The time offline after a flight, and the most flights of one leg. The board clock does not run offline. */
const FLIGHT_MS = 90_000, FLIGHTS = 40;

/**
 * `danger` gives the reason to leave the world now, or null. Then the account logs out, waits and plays the same leg again.
 * The server refuses a logout in combat, so the watch asks again on each tick. `clear` waits offline until the danger is gone.
 */
export function holdAccount(account: string, o: { danger?: (s: Session) => string | null; clear?: () => Promise<void> } = {}): HeldAccount {
    const key = account.toLowerCase(), parts = holdPartResults(account);
    const write = indentWriter(text => process.stdout.write(text));
    // The START, LOGOUT and RESULT lines of the run and its tick record are those of the script that holds the login.
    const record = { script: process.argv[1]!, argv: process.argv.slice(2), env: { ...process.env } };
    const log = (line: string) => { process.stdout.write(line + '\n'); };
    let live: Session | null = null, ended = false, cut = false, legCancel: AbortController | null = null, fled = '', past = 0, lastTick: number | null = null;
    const watch = (real: Session): void => {
        let leaving = false;
        const off = real.onTick(() => {
            if (live !== real || ended) { off(); return; }
            const reason = leaving ? null : o.danger!(real);
            if (!reason) return;
            leaving = true;
            void logoutSession(real).then(out => { if (out === 'logged-out') fled = reason; else leaving = false; }, () => { leaving = false; });
        });
    };
    const runSwitches = GUARD_KEYS.map(k => [k, process.env[k]] as const);
    const login = async (name: string, routed: OpenBotOptions): Promise<Session> => {
        const ofLeg = GUARD_KEYS.map(k => [k, process.env[k]] as const);
        const put = (switches: readonly (readonly [string, string | undefined])[]) => {
            for (const [k, v] of switches) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        };
        // A relog of a leg comes here past the hook of that leg. With the hook in place the login would be lent twice, and the
        // next logout would end only the outer loan, with the account still online.
        const hook = openHooks.get(key);
        openHooks.delete(key);
        put(runSwitches);
        try { return await executionContext.exit(() => openBot(name, { ...routed, record, log, stopLimit: true })); } finally {
            put(ofLeg);
            if (hook && !openHooks.has(key)) openHooks.set(key, hook);
        }
    };
    const play = async (step: Step): Promise<string> => {
        let loan: BorrowedSessionHandle | null = null;
        const cancel = legCancel = new AbortController();
        let release = () => {}, releaseHolds = () => {};
        const open: typeof openBot = async (name, options) => {
            if (name.toLowerCase() !== key) throw Error(`a leg of ${account} opened ${name}`);
            // The session outlives the step that opens it, so it stays outside the abort scope of that step.
            const real = live && !ended ? live : await openRoutedSession(
                routed => login(name, routed), options as OpenBotOptions);
            if (live !== real) {
                past += lastTick ?? live?.tick() ?? 0;
                lastTick = null;
                live = real;
                ended = cut = false;
                fled = '';
                if (o.danger) watch(real);
                void real.ended?.then(e => {
                    if (live !== real) return;
                    ended = true;
                    cut = e?.reason === 'disconnected';
                    // A leg can wait for a tick that never comes. One that logs in again by itself has a new session by then.
                    if (cut) setTimeout(() => { if (live === real) legCancel?.abort('session ended: disconnected'); }, CUT_GRACE_MS).unref?.();
                }, () => { if (live === real) ended = true; });
            }
            release();
            release = adoptStopRoute(real, options);
            const handle = loan = borrowSession(real, { restoreEater: true });
            releaseHolds();
            const holds = [process.env.PRAYER_GUARD === '0' ? holdSessionPrayer(real.sdk) : null, process.env.EAT_GUARD === '0' ? holdSessionEater(real.sdk) : null];
            releaseHolds = () => { for (const h of holds.splice(0)) h?.release(); };
            lendRelog(handle, real, { // A lost connection ends the session before the leg asks for its new login.
                isActive: () => live === real, release, onLoggedOut: () => { ended = true; lastTick = real.tick(); }, log: line => write(line + '\n') });
            await closeLentDialog(real);
            return handle.session;
        };
        try {
            const res = await runStepInProcess({ account, step, open, cancel: cancel.signal, online: name => name.toLowerCase() === key && live !== null && !ended, out: line => write(line + '\n') });
            if ((loan as BorrowedSessionHandle | null)?.realEnded()) ended = true;
            return res.result || 'RESULT fail no result';
        } finally {
            releaseHolds();
            release();
            (loan as BorrowedSessionHandle | null)?.cleanup();
        }
    };
    // A lost connection is no end of the run: the leg starts again in a new login. The specialist gate counts the same returns.
    const run = async (step: Step): Promise<string> => {
        const server = readServerHost(resolve(import.meta.dir, '..'), account);
        for (let returns = 0, flights = 0; ; returns++) {
            const result = await play(step);
            if (/^RESULT ok\b/.test(result)) return result;
            await Promise.race([live?.ended ?? Promise.resolve(), Bun.sleep(1_000)]);
            if (fled && flights < FLIGHTS && !hasStopFile(account)) {
                console.log(`HELD_FLIGHT n=${++flights} ${fled}`);
                await (o.clear?.() ?? Bun.sleep(FLIGHT_MS));
                returns--;
                continue;
            }
            if (!cut || returns >= CUT_RETURNS || hasStopFile(account)) return result;
            console.log(`HELD_RETURN n=${returns + 1} after=${result.slice(0, 160)}`);
            try { await awaitServerAnswer(server, { stopped: () => hasStopFile(account) }); } catch (e) { return `RESULT fail ${String(e)}`; }
        }
    };
    const end = async (ok: boolean, detail: string): Promise<never> => {
        // finish() would leave the process running, because the steps made it a bot host.
        // settle() prints the RESULT line and ends the session, so what is online must be read before it.
        const online = live && !ended ? live : null;
        parts.end();
        const final = online ? await settle([online], ok, detail) : ok;
        if (!online) console.log(`RESULT ${ok ? 'ok' : 'fail'} ${detail}`);
        process.exit(final ? 0 : 1);
    };
    return { run, end, tick: () => past + (live?.tick() ?? 0) };
}

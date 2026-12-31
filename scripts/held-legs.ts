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
import { leaveCombat } from '../packages/core/src/combat-leave';
import { rsPathLength } from '../packages/core/src/world';
import { tickWaits } from '../packages/core/src/tick-stream';
import { waitTicks } from '../packages/core/src/ticks';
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

/** The tiles past a line from which the account still runs back over it. From further north the way south leads to the hunter. */
const BACK_TILES = 24;

/** A reason to leave the world now. `line` is the first z on which the player can attack, and `name` is his name. */
export interface Danger { text: string; name: string; line: number }

/**
 * `danger` gives the reason to leave the world now, or null. Then the leg stops at once, the account goes south of the line if
 * it is a little past it, logs out, waits offline (`clear`, else a fixed time) and plays the same leg again.
 * The server refuses a logout in combat, so the watch tries until the account is out.
 */
export function holdAccount(account: string, o: { danger?: (s: Session) => Danger | null; clear?: () => Promise<unknown> } = {}): HeldAccount {
    const key = account.toLowerCase(), parts = holdPartResults(account);
    const write = indentWriter(text => process.stdout.write(text));
    // The START, LOGOUT and RESULT lines of the run and its tick record are those of the script that holds the login.
    const record = { script: process.argv[1]!, argv: process.argv.slice(2), env: { ...process.env } };
    const log = (line: string) => { process.stdout.write(line + '\n'); };
    let live: Session | null = null, ended = false, cut = false, legCancel: AbortController | null = null, fled: Danger | null = null, flight: Promise<void> | null = null, past = 0, lastTick: number | null = null;
    const watch = (real: Session): void => {
        let reason: Danger | null = null;
        const here = () => live === real && !ended;
        /** A death is no flight: the run then ends with its DEATH line, and nobody walks back in by himself. */
        const life = () => (real.sdk.getState()?.player as { respawnCount?: number; hp: number } | undefined);
        const back = (why: Danger) => (real.sdk.getState()?.player?.worldZ ?? Infinity) <= why.line + BACK_TILES;
        const leave = async (why: Danger) => {
            const lives = life()?.respawnCount ?? 0, alive = () => (life()?.respawnCount ?? 0) === lives && (life()?.hp ?? 1) > 0;
            // The leg gave up its tick waits, and a lockstep engine holds the tick of an account with no waiter.
            tickWaits.active++;
            try {
                while (here()) {
                    if (await logoutSession(real).catch(() => null) === 'logged-out') { if (alive()) fled = why; return; }
                    if (!here()) break;
                    // A monster that hits the account holds the logout. A safe tile past the line is no way out.
                    const length = await rsPathLength();
                    const south = (a: Parameters<typeof length>[0], b: Parameters<typeof length>[1]) => back(why) && b.z > why.line - 6 ? null : length(a, b, [], 1);
                    const quiet = await executionContext.exit(() => leaveCombat(real, { walkTicks: 40, quietTicks: 25, pathLength: south })).catch(() => null);
                    console.log(`HELD_QUIET ${JSON.stringify(quiet)} hp=${life()?.hp}`);
                    if (here()) await Promise.race([waitTicks(real, 1), real.ended]);
                }
            } finally { tickWaits.active--; }
            if ((await real.ended)?.reason === 'logged-out' && alive()) fled = why;
        };
        const off = real.onTick(() => {
            if (!here()) { off(); return; }
            if (!reason) {
                if (!(reason = o.danger!(real))) return;
                console.log(`HELD_LEAVE ${reason.text} line=${reason.line} hp=${real.sdk.getState()?.player?.hp}`);
                // The walk of the leg stops first: its next click would bring the account over the line.
                legCancel?.abort(`hunter: ${reason.text}`);
                flight = leave(reason);
            }
            const at = real.sdk.getState()?.player;
            if (at && at.worldZ >= reason.line - 2 && back(reason) && real.tick() % 2 === 0) {
                void real.direct({ type: 'walkTo', x: at.worldX, z: Math.max(at.worldZ - 14, reason.line - 4), running: true, reason: 'SDK' }).catch(() => undefined);
            }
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
                fled = null;
                flight = null;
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
            await flight;
            await Promise.race([live?.ended ?? Promise.resolve(), Bun.sleep(1_000)]);
            const from = fled as Danger | null;
            if (from && flights < FLIGHTS && !hasStopFile(account)) {
                console.log(`HELD_FLIGHT n=${++flights} ${from.text}`);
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

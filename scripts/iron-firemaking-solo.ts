// A new Iron Man account from level 1 to Firemaking 99, played alone on the logs that lie on the top floor of Lumbridge castle
// (packages/workers/src/gather/castle-fire.ts). Between two rounds the account waits logged out for the fires to end.
// Usage: bun scripts/iron-firemaking-solo.ts <account> [CAP=ticks] [ROUNDS=n] [WAIT=ticks] [TRACE=rounds]
// Bench: extra:castle-fire-short plays twelve rounds from Firemaking 50, extra:iron-firemaking-solo plays the whole run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { finish, openBot, relogSession } from '../packages/core/src/bot';
import { gateSoloWorker } from '../packages/core/src/ironman-ground';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { offlineClock } from '../packages/core/src/wait-offline';
import { waitUntil } from '../packages/core/src/ticks';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { CASTLE_LEVEL, CASTLE_ROUND, CASTLE_WAIT_TICKS, roundOrder, runCastleRound, type Tile } from '../packages/workers/src/gather/castle-fire';
import { skipTutorialFast } from './gathering-specialist-lib';

const TINDERBOX = 590, RELOG_TICKS = 6, GOAL = 99;
/** The north staircase of Lumbridge castle (stairs.loc): spiralstairs on the ground floor, spiralstairsmiddle above it, each with its Climb-up option. */
const STAIRS = { x: 3204, z: 3229 };
/** The two doors on the way from the Lumbridge spawn to that staircase, in order. */
const DOORS = [{ x: 3217, z: 3219 }, { x: 3215, z: 3225 }] as const;
const CLIMB_UP = [{ locId: 1738, optionIndex: 1 }, { locId: 1739, optionIndex: 2 }] as const;
/** A round with no fire means that somebody else burns these logs. After this many in a row the run stops. */
const EMPTY_LIMIT = 40;

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-firemaking-solo.ts <account>');
gateSoloWorker();
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
/** The scored ticks of all logins of the account together, at which the run stops. Rank 1 of the board is 6,205.
 * The script's count lacks the logout tick of each login, so the board of a run is about 250 higher than its count. */
const CAP = Number(args.CAP ?? 6200), WAIT = Number(args.WAIT ?? CASTLE_WAIT_TICKS), TRACE = Number(args.TRACE ?? 3);
const ROUNDS = Number(args.ROUNDS ?? Infinity);
const spots = CASTLE_ROUND;

const practice = process.env.SIM_LOCKSTEP === '1';
let stopFlag = false, relogging = false, past = 0, relogs = 0, lowest = 99;
let s!: Session, sessStart = 0;
const attach = (next: Session) => { s = next; attachOwnKillLootGuard(s, { log: l => console.log(l) }); sessStart = s.tick(); };
const elapsed = () => past + Math.max(0, s.tick() - sessStart);
const scored = () => elapsed() + RELOG_TICKS * relogs;
/** A second start after a lost login reads the ticks and relogs of the starts before it from here. */
const clockFile = `.practice/iron-firemaking-${account.toLowerCase()}.json`;
const keepClock = () => { mkdirSync('.practice', { recursive: true }); writeFileSync(clockFile, JSON.stringify({ ticks: elapsed(), relogs })); };
const stop = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || scored() >= CAP;
const level = () => s.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
const xp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
const at = (): Tile => { const p = s.sdk.getState()?.player; lowest = Math.min(lowest, p?.hp ?? 99); return [p?.worldX ?? 0, p?.worldZ ?? 0]; };

/** Opens each door from where the player stands, so the click walks to it. A door that stands open has no Open option. */
async function openDoors(): Promise<void> {
    for (const door of DOORS) {
        const closed = () => (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.x === door.x && l.z === door.z && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)));
        const loc = closed(), op = loc?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (!loc || op === undefined || stop()) continue;
        await s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: op, reason: 'SDK' });
        await waitUntil(s, () => !closed(), { timeoutTicks: 20 });
        console.log(`MARK door=${door.x},${door.z} open=${!closed()} t=${elapsed()} at=${at().join(',')}`);
    }
}

/**
 * Climbs both flights of the castle with one click on each staircase: the click walks there, so the way is one run with no stop.
 * A start on the top floor, as after a lost login, does nothing.
 */
async function climbToTop(): Promise<void> {
    const floor = () => s.sdk.getState()?.player?.level ?? 0;
    if (floor() === 0) await openDoors();
    for (let i = 0; i < 6 && floor() < CASTLE_LEVEL && !stop(); i++) {
        const from = floor(), stairs = CLIMB_UP[from]!;
        await s.direct({ type: 'interactLoc', x: STAIRS.x, z: STAIRS.z, ...stairs, reason: 'SDK' });
        await waitUntil(s, () => floor() > from, { timeoutTicks: 30 });
        // A click from too far away for the client: walk up to the stairs, then click again.
        if (floor() === from) await s.bot.walkTo(STAIRS.x + 2, STAIRS.z - 1, 1);
        console.log(`MARK floor=${floor()} t=${elapsed()} at=${at().join(',')}`);
    }
    if (floor() !== CASTLE_LEVEL) throw Error(`no way to the top floor of the castle: at ${at().join(',')} level ${floor()}`);
}

let ok = false, detail = '', rounds = 0, fires = 0, empty = 0;
const skips: Record<string, number> = {};
try {
    attach(await openBot(account, {
        onStop: async () => { stopFlag = true; },
        onSessionEnd: async (_s, why) => { if (!relogging) { stopFlag = true; console.log(`WARN firemaking session ended: ${why}`); } },
    }));
    const offline = practice ? offlineClock({ live: false, tick: () => s.tick() }) : null;
    if (practice && !offline) throw Error('this practice world has no save port, so nothing runs it while the player is offline');
    await skipTutorialFast(s, stop);
    console.log(`MARK tutorial t=${elapsed()} at=${at().join(',')}`);
    // A new account has no XP, also when a file of an older account with this name is there.
    if (xp() > 0) try { const k = JSON.parse(readFileSync(clockFile, 'utf8')) as { ticks: number; relogs: number }; past += k.ticks; relogs += k.relogs + 1; } catch { /* the first start has no file */ }
    if (!s.sdk.getInventory().some(i => i.id === TINDERBOX)) throw Error('no tinderbox in the pack');
    await climbToTop();
    console.log(`MARK castle t=${elapsed()} at=${at().join(',')} level=${level()} xp=${xp()}`);
    while (level() < GOAL && rounds < ROUNDS && !stop()) {
        const t0 = elapsed(), x0 = xp(), trace = rounds < TRACE;
        const res = await runCastleRound(s, roundOrder(spots, at()), { stop, done: () => level() >= GOAL, log: trace ? l => console.log(l) : undefined });
        rounds++;
        fires += res.fires;
        for (const k of res.skipped) skips[k] = (skips[k] ?? 0) + 1;
        empty = res.fires ? 0 : empty + 1;
        keepClock();
        // One line a round: the supervisor of a live run ends a worker that stays quiet.
        console.log(`ROUND ${rounds} t=${elapsed()} took=${elapsed() - t0} fires=${res.fires} xp=+${xp() - x0} level=${level()} at=${at().join(',')} skipped=${res.skipped.join('|') || '-'}`);
        if (empty >= EMPTY_LIMIT) throw Error(`no fire in ${EMPTY_LIMIT} rounds in a row`);
        if (level() >= GOAL || rounds >= ROUNDS || stop()) break;
        // Logged out from here. Practice runs its world through the save port, the live server runs by itself.
        // A live tick can run late, and a fire burns for ticks, so the live wait has 5% on top. Time logged out costs nothing.
        const until = Date.now() + WAIT * LIVE_TICK_MS * 1.05;
        let waited = false;
        const old = s;
        // One step back onto the log that was lit last, where the next round starts: its first light then needs no step. The step
        // is not awaited, so it goes out with the logout and the server takes both in one tick.
        const back = roundOrder(spots, at())[0]!;
        void old.direct({ type: 'walkTo', x: back[0], z: back[1], running: true, reason: 'SDK' }).catch(() => undefined);
        relogging = true;
        try {
            const next = await relogSession(old, {
                beforeLogin: async () => {
                    if (!offline) await Bun.sleep(Math.max(0, until - Date.now()));
                    else if (!waited) await offline.wait(WAIT);
                    waited = true;
                },
            });
            past += Math.max(1, old.tick() - sessStart);
            relogs++;
            attach(next);
        } finally { relogging = false; }
    }
    ok = Number.isFinite(ROUNDS) ? fires > 0 && (rounds >= ROUNDS || level() >= GOAL) : level() >= GOAL;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)} `;
}
const total = s ? elapsed() : 0;
detail += `level=${s ? level() : 0} xp=${s ? xp() : 0} totalTicks=${total} relogs=${relogs} scored=${total + RELOG_TICKS * relogs} rounds=${rounds} fires=${fires} ticksPerFire=${((total + RELOG_TICKS * relogs) / Math.max(1, fires)).toFixed(2)} lowestHp=${lowest} skips=${JSON.stringify(skips)}`;
// No session exists after a refused login: the end must still print why.
await finish(s ? [s] : [], ok, detail);

// A new Iron Man account from level 1 to Firemaking 99, played alone on the logs that lie in the lumber yard north-east of
// Varrock (packages/workers/src/gather/yard-fire.ts). Between two rounds the account waits logged out for the fires to end.
// Usage: bun scripts/iron-firemaking-solo.ts <account> [CAP=ticks] [LOGS=6|7|8] [ROUNDS=n] [WAIT=ticks] [TRACE=rounds]
// Bench: extra:yard-fire-short plays five rounds from Firemaking 50, extra:iron-firemaking-solo plays the whole run.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { finish, openBot } from '../packages/core/src/bot';
import { relogSession } from '../packages/core/src/bot';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { offlineClock } from '../packages/core/src/wait-offline';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { CASTLE_ROUND, roundOrder, runYardRound, YARD_ROUNDS, YARD_WAIT_TICKS, type Tile } from '../packages/workers/src/gather/yard-fire';
import { skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';

const TINDERBOX = 590, RELOG_TICKS = 6, GOAL = 99;
/** From Lumbridge over the river and north on the east side of Varrock: the dark wizards stand south of the city. */
const TO_YARD: readonly [number, number, number][] = [[3235, 3225, 3], [3259, 3228, 3], [3262, 3300, 4], [3285, 3345, 4], [3295, 3400, 4], [3292, 3460, 4]];
/** A round with no fire means that somebody else burns the yard. After this many in a row the run stops. */
const EMPTY_LIMIT = 40;

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-firemaking-solo.ts <account>');
process.env.IRONMAN_ELIGIBLE ??= '1';
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
/** The scored ticks of all logins of the account together, at which the run stops. Rank 1 of the board is 6,205. */
const CAP = Number(args.CAP ?? 6200), WAIT = Number(args.WAIT ?? YARD_WAIT_TICKS), TRACE = Number(args.TRACE ?? 3);
const ROUNDS = Number(args.ROUNDS ?? Infinity);
const spots = args.LOGS === '4' ? CASTLE_ROUND : YARD_ROUNDS[Number(args.LOGS ?? 7) as 6 | 7 | 8];
if (!spots) throw Error('LOGS must be 4 (the castle), 6, 7 or 8');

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
    // A new account has no XP, also when a file of an older account with this name is there.
    if (xp() > 0) try { const k = JSON.parse(readFileSync(clockFile, 'utf8')) as { ticks: number; relogs: number }; past += k.ticks; relogs += k.relogs + 1; } catch { /* the first start has no file */ }
    if (!s.sdk.getInventory().some(i => i.id === TINDERBOX)) throw Error('no tinderbox in the pack');
    const mid = spots[0]!;
    if (Math.max(Math.abs(at()[0] - mid[0]), Math.abs(at()[1] - mid[1])) > 20) await walkWaypointsSafe(s, TO_YARD, stop);
    console.log(`MARK yard t=${elapsed()} at=${at().join(',')} level=${level()} xp=${xp()}`);
    while (level() < GOAL && rounds < ROUNDS && !stop()) {
        const t0 = elapsed(), x0 = xp(), trace = rounds < TRACE;
        const res = await runYardRound(s, roundOrder(spots, at()), { stop, done: () => level() >= GOAL, log: trace ? l => console.log(l) : undefined });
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
        const until = Date.now() + WAIT * LIVE_TICK_MS;
        let waited = false;
        const old = s;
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
await finish([s], ok, detail);

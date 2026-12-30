// The owner's cap on the accounts that this fleet holds online at once, on every side and from every tool. The game
// server limits the accounts of one owner. `maxBots` of swarm.json limits only the swarm: a script that a person or an
// agent starts by hand never reads it. Every live login passes connectInProcess, so the cap stands there.
//
// The world feed gives the accounts that are online. A login that is still on its way is not in the feed yet, so each
// login leaves a slot file first and counts the others after it. Two logins at the same moment can then both be
// refused, but never both pass the last place.
//
// The slot stays while the session lives, and after a lost connection. The other logins count it, so the account still has
// its place and logs in again without the wait for the feed: its character stands alone in the game until then.
//
// The slot files are local to one machine. Two machines that log in within the same few seconds do not see each other's
// slots, so give a second side with accounts of its own a fixed share of the cap before it runs.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { playerNameForms } from '../../../vendor/rs-sdk/sdk/action-quantity';
import { PROTECTED_IRONMAN_ACCOUNTS } from './ironman-accounts';
import { liveRoot } from './practice-paths';
import { readWorldRoster } from './roster-feed';
import { tradePartners } from './tradeguard';
import { gameDialAddress, LIVE_SERVER } from './websocket-proxy';

/** Never raise this without the owner: the rest of the server's limit belongs to other uses. */
export const LIVE_ACCOUNT_CAP = 11;
// A login waits at most about 130 s for a slow Git claim (inprocess/connect.ts) before the feed shows its player.
const SLOT_MS = 210_000;
// The place of a lost account ends for the account itself before it ends for the others. With one limit for both, the account
// and another login could take the last place in the same moment.
const HELD_MS = 180_000;
const RENEW_MS = 30_000;
const FEED_MS = 6_000;

/** `pending`: a login that was not counted or did not connect yet. `online`: a session that connected, last seen at `seen`. `by` is the login that wrote it. */
interface Slot { state: 'pending' | 'online'; by: string; seen: number }
let logins = 0;

function readSlot(file: string): Slot | null {
    try {
        const slot = JSON.parse(readFileSync(file, 'utf8')) as Partial<Slot> | null;
        return typeof slot?.by === 'string' && typeof slot.seen === 'number' ? slot as Slot : null;
    } catch { return null; }
}

/** The other logins count the slot from `at`. */
function writeSlot(file: string, slot: Slot, at: number): void {
    writeFileSync(file, JSON.stringify(slot));
    utimesSync(file, at / 1000, at / 1000);
}

const key = (name: string) => name.trim().toLowerCase().replace(/[\s_\u00a0]+/g, '_');

/** The accounts of this fleet. The live world has two host names, and each account is on record under only one of them. */
export function fleetAccounts(partners: (server: string) => Iterable<string> = tradePartners): Set<string> {
    return new Set([...partners(LIVE_SERVER), ...partners(gameDialAddress(LIVE_SERVER)), ...PROTECTED_IRONMAN_ACCOUNTS]);
}

/** Why `name` may not log in now, or null. An account that is online already takes no new place. */
export function liveAccountCapRefusal(name: string, online: Iterable<string>, pending: Iterable<string>, owned: ReadonlySet<string>, cap = LIVE_ACCOUNT_CAP): string | null {
    const others = new Set([...pending].map(key));
    for (const player of online) if (playerNameForms(player.toLowerCase()).some(form => owned.has(form))) others.add(key(player));
    const already = [...online].some(player => key(player) === key(name));
    others.delete(key(name));
    return already || others.size < cap ? null
        : `${others.size} fleet accounts are online or on their way in, and the cap is ${cap}. Log one out before ${name} logs in`;
}

function pendingLogins(dir: string, now: number): string[] {
    return readdirSync(dir).filter(file => {
        const age = now - (statSync(join(dir, file), { throwIfNoEntry: false })?.mtimeMs ?? 0);
        if (age < SLOT_MS) return true;
        rmSync(join(dir, file), { force: true });
        return false;
    });
}

/**
 * Takes a place for a login of `name`, or throws when it would put the fleet over the cap. Call the result with the session,
 * or with null when the login failed. An account that was online here less than HELD_MS ago has its place already: its login
 * goes on at once and the count is only a log line. A feed that does not answer lets the login go on, with a log line: a bot
 * that lost its connection in a fight must get back in, and `maxBots` still holds the swarm.
 */
export async function takeLiveAccountPlace(name: string, deps: {
    owned?: ReadonlySet<string>; dir?: string; cap?: number; now?: () => number; renewMs?: number; online?: () => Promise<string[]>; log?: (line: string) => void;
} = {}): Promise<(session: { ended: Promise<{ reason: string }> } | null) => void> {
    const dir = deps.dir ?? join(liveRoot(), 'login-slots'), file = join(dir, key(name)), log = deps.log ?? console.log, now = deps.now ?? Date.now;
    mkdirSync(dir, { recursive: true });
    const by = `${process.pid}-${++logins}`, last = readSlot(file);
    const held = last?.state === 'online' && now() - last.seen < HELD_MS ? last.seen : null;
    writeSlot(file, { state: held === null ? 'pending' : 'online', by, seen: held ?? 0 }, now());
    // A takeover writes a slot of its own, which the older session must not touch. A disk fault must not end a bot in the game.
    const change = (to: () => void) => { try { if (readSlot(file)?.by === by) to(); } catch (error) { log(`LIVE_ACCOUNT_CAP slot of ${name}: ${error}`); } };
    const free = () => change(() => rmSync(file, { force: true }));
    const online = (at: number) => change(() => writeSlot(file, { state: 'online', by, seen: at }, at)), seen = () => online(now());
    const settle = (session: { ended: Promise<{ reason: string }> } | null) => {
        if (!session) {
            // A failed login does not make the place of a lost account last longer.
            if (held === null) free(); else online(held);
            return;
        }
        seen();
        const timer = setInterval(seen, deps.renewMs ?? RENEW_MS);
        timer.unref();
        // Only a confirmed logout takes the character out of the game.
        void session.ended.then(({ reason }) => { clearInterval(timer); if (reason === 'logged-out') free(); else seen(); });
    };
    const refused = async () => {
        let players: string[];
        try { players = await (deps.online ?? (async () => (await readWorldRoster(FEED_MS)).map(row => row[1])))(); }
        catch (error) { log(`LIVE_ACCOUNT_CAP no count for ${name}: ${error instanceof Error ? error.message : error}`); return null; }
        return liveAccountCapRefusal(name, players, pendingLogins(dir, now()), deps.owned ?? fleetAccounts(), deps.cap);
    };
    if (held !== null) {
        void refused().then(why => log(`LIVE_ACCOUNT_CAP ${name} was online ${Math.round((now() - held) / 1000)} s ago and keeps its place${why ? `: ${why}` : ''}`), error => log(`LIVE_ACCOUNT_CAP no count for ${name}: ${error}`));
        return settle;
    }
    const refusal = await refused();
    if (!refusal) return settle;
    free();
    throw Error(`LIVE_ACCOUNT_CAP: ${refusal}`);
}

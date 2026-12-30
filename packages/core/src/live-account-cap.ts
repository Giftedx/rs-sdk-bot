// The owner's cap on the accounts that this fleet holds online at once, on every side and from every tool. The game
// server limits the accounts of one owner. `maxBots` of swarm.json limits only the swarm: a script that a person or an
// agent starts by hand never reads it. Every live login passes connectInProcess, so the cap stands there.
//
// The world feed gives the accounts that are online. A login that is still on its way is not in the feed yet, so each
// login leaves a slot file first and counts the others after it. Two logins at the same moment can then both be
// refused, but never both pass the last place.
//
// A session renews its slot file while it lives, and a lost connection leaves the file. The place then stays with the
// account for SLOT_MS, every other login counts it, and the account logs in again without a wait for the feed: its
// character stands alone in the game and is hit. A confirmed logout gives the place back at once.
//
// The text of a slot names the login that wrote it. When a second login takes an account over, the first session can
// neither renew nor free the slot of the second one.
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
const SLOT_MS = 180_000;
const FEED_MS = 6_000;
const RENEW_MS = 30_000;
// A reconnect trusts its slot for a little less than another login keeps it, so no prune can cross the renewal.
const KEPT_MS = SLOT_MS - 10_000;
const ONLINE = 'online';
/** The start of the text while a reconnect that kept its place is on its way. */
const RETURNING = `${ONLINE} again`;
let logins = 0;

const key = (name: string) => name.trim().toLowerCase().replace(/[\s_\u00a0]+/g, '_');

/** The accounts of this fleet. The live world has two host names, and each account is on record under only one of them. */
export function fleetAccounts(partners: (server: string) => Iterable<string> = tradePartners): Set<string> {
    return new Set([...partners(LIVE_SERVER), ...partners(gameDialAddress(LIVE_SERVER)), ...PROTECTED_IRONMAN_ACCOUNTS]);
}

/** The accounts of the fleet that are online or hold a slot, without `name`. */
function otherAccounts(name: string, online: Iterable<string>, pending: Iterable<string>, owned: ReadonlySet<string>): Set<string> {
    const others = new Set([...pending].map(key));
    for (const player of online) if (playerNameForms(player.toLowerCase()).some(form => owned.has(form))) others.add(key(player));
    others.delete(key(name));
    return others;
}

/** Why `name` may not log in now, or null. An account that is online already takes no new place. */
export function liveAccountCapRefusal(name: string, online: Iterable<string>, pending: Iterable<string>, owned: ReadonlySet<string>, cap = LIVE_ACCOUNT_CAP): string | null {
    const others = otherAccounts(name, online, pending, owned);
    const already = [...online].some(player => key(player) === key(name));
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

/** The slot of a session of this account that was online less than KEPT_MS ago, or null. */
function keptSlot(slot: string, now: number): { text: string; at: Date } | null {
    try {
        const at = statSync(slot).mtime, text = readFileSync(slot, 'utf8');
        return now - at.getTime() < KEPT_MS && text.startsWith(ONLINE) ? { text, at } : null;
    } catch { return null; }
}

/** The text of a slot file, or null when there is none. */
function slotText(slot: string): string | null {
    try { return readFileSync(slot, 'utf8'); } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

/** What the login of a taken place became: its session, or nothing when it failed. */
export type SettlePlace = (session?: { ended: Promise<{ reason: string }> }) => void;

/**
 * Takes a place for a login of `name`, or throws when it would put the fleet over the cap. Call the result with the
 * session, or with nothing when the login failed. An account that lost its connection keeps its place: its login goes
 * on at once, and the count beside it is only a log line. When that login fails, the slot gets its former age back, so
 * failed logins do not make the place last longer. A feed that does not answer lets the login go on, with a log line:
 * `maxBots` still holds the swarm.
 */
export async function takeLiveAccountPlace(name: string, deps: {
    owned?: ReadonlySet<string>; dir?: string; cap?: number; now?: () => number; online?: () => Promise<string[]>; log?: (line: string) => void; renewMs?: number;
} = {}): Promise<SettlePlace> {
    const dir = deps.dir ?? join(liveRoot(), 'login-slots'), slot = join(dir, key(name)), log = deps.log ?? console.log;
    const now = deps.now ?? Date.now, cap = deps.cap ?? LIVE_ACCOUNT_CAP;
    const readOnline = deps.online ?? (async () => (await readWorldRoster(FEED_MS)).map(row => row[1]));
    const noCount = (error: unknown) => log(`LIVE_ACCOUNT_CAP no count for ${name}: ${error instanceof Error ? error.message : error}`);
    const id = `${process.pid}-${++logins}`, entering = `login ${id}`, playing = `${ONLINE} ${id}`, returning = `${RETURNING} ${id}`;
    const mine = (text: string | null) => text === entering || text === playing || text === returning;
    const free = () => { if (mine(slotText(slot))) rmSync(slot, { force: true }); };
    // A slot file that Windows locks for a moment must not end a live session or stop a reconnect.
    const quiet = (work: () => void) => { try { work(); } catch (error) { log(`LIVE_ACCOUNT_CAP slot of ${name}: ${error instanceof Error ? error.message : error}`); } };
    // A slot that went away is written again, but not after another session held it: that session gave the place back. A
    // login that is still on its way is no takeover, because it can fail.
    let taken = false;
    const renew = () => quiet(() => {
        const text = slotText(slot);
        if (mine(text) || (text === null && !taken)) writeFileSync(slot, playing);
        else if (text?.startsWith(ONLINE) && !text.startsWith(RETURNING)) taken = true;
    });
    const kept = keptSlot(slot, now());
    const giveBack = () => {
        if (!kept) return free();
        if (!mine(slotText(slot))) return;
        writeFileSync(slot, kept.text);
        utimesSync(slot, kept.at, kept.at);
    };
    const settle: SettlePlace = session => {
        if (!session) { quiet(giveBack); return; }
        renew();
        const timer = setInterval(renew, deps.renewMs ?? RENEW_MS);
        timer.unref();
        void session.ended.then(({ reason }) => { clearInterval(timer); if (reason === 'logged-out') quiet(free); else renew(); });
    };
    if (kept) {
        quiet(() => writeFileSync(slot, returning));
        void (async () => {
            const others = otherAccounts(name, await readOnline(), pendingLogins(dir, now()), deps.owned ?? fleetAccounts());
            log(`LIVE_ACCOUNT_CAP ${name} keeps its place: ${others.size + 1} fleet accounts of ${cap}`);
        })().catch(noCount);
        return settle;
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(slot, entering);
    let online: string[];
    try { online = await readOnline(); } catch (error) { noCount(error); return settle; }
    const refusal = liveAccountCapRefusal(name, online, pendingLogins(dir, now()), deps.owned ?? fleetAccounts(), cap);
    if (!refusal) return settle;
    free();
    throw Error(`LIVE_ACCOUNT_CAP: ${refusal}`);
}

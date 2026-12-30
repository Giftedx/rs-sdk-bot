// The owner's cap on the accounts that this fleet holds online at once, on every side and from every tool. The game
// server limits the accounts of one owner. `maxBots` of swarm.json limits only the swarm: a script that a person or an
// agent starts by hand never reads it. Every live login passes connectInProcess, so the cap stands there.
//
// The world feed gives the accounts that are online. A login that is still on its way is not in the feed yet, so each
// login leaves a slot file first and counts the others after it. Two logins at the same moment can then both be
// refused, but never both pass the last place.
//
// The slot files are local to one machine. Two machines that log in within the same few seconds do not see each other's
// slots, so give a second side with accounts of its own a fixed share of the cap before it runs.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
// The feed shows a new player within a few seconds of the login.
const SEEN_MS = 15_000;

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
 * Takes a place for a login of `name`, or throws when it would put the fleet over the cap. Call the result with the
 * outcome of the login: a failed one gives its place back at once, a good one when the feed shows the player. A feed that does not answer lets the login go on, with a
 * log line: a bot that lost its connection in a fight must get back in, and `maxBots` still holds the swarm.
 */
export async function takeLiveAccountPlace(name: string, deps: {
    owned?: ReadonlySet<string>; dir?: string; cap?: number; now?: () => number; online?: () => Promise<string[]>; log?: (line: string) => void;
} = {}): Promise<(connected: boolean) => void> {
    const dir = deps.dir ?? join(liveRoot(), 'login-slots'), slot = join(dir, key(name)), log = deps.log ?? console.log;
    mkdirSync(dir, { recursive: true });
    writeFileSync(slot, String(process.pid));
    const free = () => rmSync(slot, { force: true });
    const settle = (connected: boolean) => { if (connected) setTimeout(free, SEEN_MS).unref(); else free(); };
    let online: string[];
    try { online = await (deps.online ?? (async () => (await readWorldRoster(FEED_MS)).map(row => row[1])))(); }
    catch (error) { log(`LIVE_ACCOUNT_CAP no count for ${name}: ${error instanceof Error ? error.message : error}`); return settle; }
    const refusal = liveAccountCapRefusal(name, online, pendingLogins(dir, (deps.now ?? Date.now)()), deps.owned ?? fleetAccounts(), deps.cap);
    if (!refusal) return settle;
    free();
    throw Error(`LIVE_ACCOUNT_CAP: ${refusal}`);
}

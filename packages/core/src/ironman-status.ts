// The account's Iron Man status as the server reports it (rs-sdk web `/api/ironman`). While the player is online the
// server answers from its live state; offline, from the copy it saves at login, autosave and logout.
import { existsSync, readFileSync } from 'node:fs';
import { serverFromEnv } from './bot';
import { isLocalServer } from './localserver';
import { resolveBotEnvPath } from './practice-paths';
import { gameDialAddress } from './websocket-proxy';

export interface IronmanStatus {
    username: string;
    ironman: boolean;
    reason: string;
    pvpXp: number;
    shopAdvantageGp: number;
    source?: string;
}

export function ironmanStatusUrl(server: string, account: string): string {
    const host = server.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
    const base = isLocalServer(host) ? `http://${host}` : gameDialAddress(`https://${host}`);
    return `${base}/api/ironman?player=${encodeURIComponent(account.toLowerCase())}`;
}

export function accountServer(account: string): string | null {
    const path = resolveBotEnvPath(account);
    return existsSync(path) ? serverFromEnv(readFileSync(path, 'utf8')) : null;
}

export async function fetchIronmanStatus(url: string, request: typeof fetch = fetch): Promise<IronmanStatus | null> {
    try {
        const res = await request(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store', redirect: 'error' });
        if (!res.ok) return null;
        const body = await res.json() as Partial<IronmanStatus>;
        if (typeof body.ironman !== 'boolean') return null;
        return {
            username: String(body.username ?? ''),
            ironman: body.ironman,
            reason: String(body.reason ?? ''),
            pvpXp: Number(body.pvpXp ?? 0),
            shopAdvantageGp: Number(body.shopAdvantageGp ?? 0),
            source: body.source,
        };
    } catch {
        return null;
    }
}

/**
 * Sets IRONMAN_LEGACY=1 when the server reports the account as legacy, and returns the status at the start of the run.
 * The Iron Man guards stay on either way (ironmanGroundRules). Call it before the login: it waits for the server.
 */
export async function markLegacyIronman(
    account: string,
    env: Record<string, string | undefined> = process.env,
    read: (url: string) => Promise<IronmanStatus | null> = fetchIronmanStatus,
    server: string | null = accountServer(account),
): Promise<IronmanStatus | null> {
    if (!server || env.IRONMAN_ELIGIBLE === '1') return null;
    const status = await read(ironmanStatusUrl(server, account));
    if (status && !status.ironman && status.reason === 'legacy') env.IRONMAN_LEGACY = '1';
    return status;
}

/**
 * lost: the account was an Iron Man at the start of the run and is not now, or a new account is not one for a reason
 * other than legacy. legacy: it never was (an account made before the rules). unofficial: it was already not an Iron Man
 * at the start of the run for another reason, so the run has no status to lose. unknown: the server did not answer.
 * A new account has no status at the start of its first run (the server does not know it yet), so a loss is read from
 * the reason.
 */
export function ironmanVerdict(atStart: IronmanStatus | null | undefined, now: IronmanStatus | null): 'kept' | 'lost' | 'legacy' | 'unofficial' | 'unknown' {
    if (!now) return 'unknown';
    if (now.ironman) return 'kept';
    if (atStart && !atStart.ironman) return atStart.reason === 'legacy' ? 'legacy' : 'unofficial';
    return atStart?.ironman || now.reason !== 'legacy' ? 'lost' : 'legacy';
}

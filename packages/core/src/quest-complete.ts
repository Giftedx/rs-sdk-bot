import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serverFromEnv } from './bot/rules';
import { resolveBotEnvPath, statusDirForServer } from './practice-paths';
import { questFlags, type QuestFlag } from './quest-status';
import { waitUntil, type TickSource } from './ticks';

export interface CompleteQuests {
    /** Lower-cased names of the complete quests. */
    names: Set<string>;
    /** `live`: the journal of this session; `status`: the last journal the status row observed. */
    source: 'live' | 'status';
}

type FlagLike = { name?: unknown; state?: unknown };

const loaded = (flags: readonly FlagLike[] | null | undefined): flags is readonly FlagLike[] =>
    Array.isArray(flags) && flags.some(q => q?.state === 'complete' || q?.state === 'started' || q?.state === 'not started');

const completeNames = (flags: readonly FlagLike[]): Set<string> =>
    new Set(flags.flatMap(q => (q?.state === 'complete' && typeof q.name === 'string' ? [q.name.toLowerCase()] : [])));

/**
 * The complete quests from the live journal once it has loaded, else from the status row's last observed journal.
 * The status row counts only when it is the account's row on `server`: a practice session never reads the live journal
 * of the same name. Null when neither is known. A journal of only `unknown` entries has not loaded: it is never an
 * account with no complete quests, so a prep that plans from this set does not rebuild the kit of finished quests.
 */
export function completeQuestsFrom(live: readonly QuestFlag[] | null, statusRow: unknown, account?: string, server?: string): CompleteQuests | null {
    if (loaded(live)) return { names: completeNames(live), source: 'live' };
    const row = statusRow as { name?: unknown; server?: unknown; quests?: unknown } | null | undefined;
    if (!row || account === undefined || server === undefined) return null;
    if (typeof row.name !== 'string' || row.name.toLowerCase() !== account.toLowerCase() || row.server !== server) return null;
    if (Array.isArray(row.quests) && loaded(row.quests)) return { names: completeNames(row.quests), source: 'status' };
    return null;
}

/** The server of the account's bot.env, as openBot reads it; undefined when there is no bot.env. */
export function accountServer(account: string): string | undefined {
    try { return serverFromEnv(readFileSync(resolveBotEnvPath(account), 'utf8')); } catch { return undefined; }
}

/** Waits up to `timeoutTicks` for the live journal, then reads completeQuestsFrom with the account's status row. */
export async function waitForCompleteQuests(s: TickSource & { client?: unknown }, account: string, timeoutTicks = 50): Promise<CompleteQuests | null> {
    await waitUntil(s, () => loaded(questFlags(s.client)), { timeoutTicks });
    const live = questFlags(s.client);
    if (loaded(live)) return completeQuestsFrom(live, undefined);
    const server = accountServer(account);
    if (server === undefined) return null;
    let row: unknown;
    try { row = JSON.parse(readFileSync(join(statusDirForServer(server), `${account}.json`), 'utf8')); } catch { return null; }
    return completeQuestsFrom(live, row, account, server);
}

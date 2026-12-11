import { readStatusRow } from './practice-paths';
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
 * Null when neither is known. A journal of only `unknown` entries has not loaded: it is never an account with no
 * complete quests, so a prep that plans from this set does not rebuild the kit of finished quests.
 */
export function completeQuestsFrom(live: readonly QuestFlag[] | null, statusRow: unknown): CompleteQuests | null {
    if (loaded(live)) return { names: completeNames(live), source: 'live' };
    const prior = (statusRow as { quests?: unknown } | null | undefined)?.quests;
    if (Array.isArray(prior) && loaded(prior)) return { names: completeNames(prior), source: 'status' };
    return null;
}

/** Waits up to `timeoutTicks` for the live journal, then reads completeQuestsFrom with the account's status row. */
export async function waitForCompleteQuests(s: TickSource & { client?: unknown }, account: string, timeoutTicks = 50): Promise<CompleteQuests | null> {
    await waitUntil(s, () => loaded(questFlags(s.client)), { timeoutTicks });
    return completeQuestsFrom(questFlags(s.client), readStatusRow(account));
}

import { isPlayerChat } from '../../../vendor/rs-sdk/sdk/types';

/** The fields of a vendor `GameMessage` that message trackers read. */
export interface MessageLike {
    type?: number;
    text?: string;
    tick?: number;
    observationId?: number;
}

/**
 * True for a message from the game (system text), false for player chat (public or private).
 * Decisions use only game text: any nearby player can type "You have been poisoned" or "cured".
 * Bots still receive player chat in their state for handoffs between bots.
 */
export function isGameText(m: MessageLike | null | undefined): boolean {
    return !!m && !isPlayerChat(m.type ?? 0);
}

/** The game-text messages of `msgs`, in the same order. */
export function gameText<T extends MessageLike>(msgs: readonly T[] | null | undefined): T[] {
    if (!msgs?.length) return [];
    const out: T[] = [];
    for (let i = 0; i < msgs.length; i++) if (isGameText(msgs[i])) out.push(msgs[i]!);
    return out;
}

const groupOf = (m: MessageLike): string => typeof m.observationId === 'number' ? `o${m.observationId}` : `t${m.tick ?? ''}`;

/**
 * Reads the messages that are new since the last read. The vendor list keeps only the newest 50 messages, so its
 * length stops growing and a tracker cannot use list positions. Messages group by observationId (one publication
 * can hold several), else by tick; the k-th message of a group is new when that group never held k messages before,
 * so a message appended later with the same tick stays visible. Only the oldest group can lose messages, and that
 * lowers its count, never raises it (the rule of message-tally.ts). Read at least once per tick so that no message
 * passes through the window between two reads.
 */
export function messageCursor(initial?: readonly MessageLike[] | null) {
    let perGroup = new Map<string, number>();
    const next = <T extends MessageLike>(msgs: readonly T[] | null | undefined): T[] => {
        // An empty list (no state yet) keeps the marks, so the same messages are not new when they come back.
        if (!msgs?.length) return [];
        const nth = new Map<string, number>();
        const fresh: T[] = [];
        for (let i = 0; i < msgs.length; i++) {
            const m = msgs[i]!, g = groupOf(m), k = (nth.get(g) ?? 0) + 1;
            nth.set(g, k);
            if (k > (perGroup.get(g) ?? 0)) fresh.push(m);
        }
        // A group that left the window never comes back: keep only the groups in the window.
        for (const [g, k] of nth) nth.set(g, Math.max(k, perGroup.get(g) ?? 0));
        perGroup = nth;
        return fresh;
    };
    if (initial) next(initial);
    return { next };
}

/**
 * A predicate that turns true when a new game-text message matching `re` appears after this call, and then stays
 * true. Call it at least once per tick while waiting.
 */
export function gameTextWatch(read: () => readonly MessageLike[] | null | undefined, re: RegExp): () => boolean {
    const cursor = messageCursor(read());
    let hit = false;
    return () => {
        if (!hit) for (const m of gameText(cursor.next(read()))) if (re.test(m.text ?? '')) { hit = true; break; }
        return hit;
    };
}

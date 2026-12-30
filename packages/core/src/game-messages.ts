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
 * Decisions use only game text: any player can type "You have been poisoned" or "cured".
 * The state of a session holds no player chat (inprocess/shim.ts deliverState); `sdk.getChat()` gives it.
 * A tick record keeps it in the list.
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

/** The server's answer to each teleport of an account under Tele Block: spells, jewellery and levers (tele_block.rs2). */
export const TELEPORT_REFUSED = /magical force has stopped you from teleporting/i;

/**
 * Whether the server refused a teleport at or after tick `since`. The victim of a Tele Block gets no message at the cast
 * and its state shows none, so the first refusal is the only sign. The block ends when the account leaves the
 * Wilderness: pass the start of the escape, not of the session.
 */
export function teleportRefused(messages: readonly MessageLike[] | null | undefined, since: number): boolean {
    return !!messages?.some(m => (m.tick ?? -1) >= since && isGameText(m) && TELEPORT_REFUSED.test(m.text ?? ''));
}

export type PickLockOutcome = 'failed' | 'blocked' | null;

/** The answer to a Pick Lock in its new messages (locked_door.rs2 pick_locked_door): 'blocked' when no try can work. */
export function pickLockAnswer(messages: readonly MessageLike[]): PickLockOutcome {
    let out: PickLockOutcome = null;
    for (const { text = '' } of messages) {
        if (/you need level \d+ thieving to pick|you need a .* for this lock/i.test(text)) return 'blocked';
        if (/you fail to pick the lock|activated a trap on the lock/i.test(text)) out = 'failed';
    }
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

import { isPlayerChat } from '../../../vendor/rs-sdk/sdk/types';

/** The fields of a vendor `GameMessage` that message trackers read. */
export interface MessageLike {
    type?: number;
    text?: string;
    tick?: number;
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

/** The newest message tick in `msgs`, or -1 for an empty list. */
export function newestMessageTick(msgs: readonly MessageLike[] | null | undefined): number {
    let max = -1;
    if (!msgs) return max;
    for (let i = 0; i < msgs.length; i++) {
        const t = msgs[i]?.tick ?? -1;
        if (t > max) max = t;
    }
    return max;
}

/**
 * The messages of `msgs` that came after `seenTick` (the newest tick of an earlier read).
 * The vendor list keeps only the newest 50 messages, so its length stops growing: a tracker must compare ticks,
 * not list positions. The newest message stays in the list until a newer one arrives, so a newest tick below
 * `seenTick` means the message clock restarted (a relog): then every message is new.
 */
export function messagesAfter<T extends MessageLike>(msgs: readonly T[] | null | undefined, seenTick: number): T[] {
    if (!msgs?.length) return [];
    const reset = newestMessageTick(msgs) < seenTick;
    const out: T[] = [];
    for (let i = 0; i < msgs.length; i++) {
        if (reset || (msgs[i]?.tick ?? -1) > seenTick) out.push(msgs[i]!);
    }
    return out;
}

/** The mark to keep after a read of `msgs`: `seenTick` stays for an empty list. */
export function nextSeenTick(msgs: readonly MessageLike[] | null | undefined, seenTick: number): number {
    return msgs?.length ? newestMessageTick(msgs) : seenTick;
}

/** True if a game-text message after `seenTick` matches `re`. */
export function sawGameText(msgs: readonly MessageLike[] | null | undefined, seenTick: number, re: RegExp): boolean {
    for (const m of messagesAfter(msgs, seenTick)) if (isGameText(m) && re.test(m.text ?? '')) return true;
    return false;
}

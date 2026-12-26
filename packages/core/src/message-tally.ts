// A count of game messages that does not stop at the client's window. The client publishes only the last 50 game
// messages (vendor/rs-sdk/server/webclient/src/bot/StateCollector.ts MAX_GAME_MESSAGES), so a count of matches inside
// that window stops rising once an old match drops out as a new one comes in. The tally keeps every message it reads.
// Read it each tick (`pull` in an onTick hook) so that no message passes through the window between two reads.
//
// Messages group by observationId (one publication can hold several), else by tick. The k-th message of a group is new
// when the group never held k messages before. Only the oldest group in the window can lose messages, and that lowers
// its count, never raises it.
export type TallyMessage = { type: number; text: string; tick: number; observationId?: number };

export function messageTally(read: () => readonly TallyMessage[] | undefined, type = 0) {
    const seen: string[] = [];
    const perGroup = new Map<string, number>();
    const pull = (): void => {
        const nth = new Map<string, number>();
        for (const m of read() ?? []) {
            if (m.type !== type) continue;
            const g = typeof m.observationId === 'number' ? `o${m.observationId}` : `t${m.tick}`;
            const k = (nth.get(g) ?? 0) + 1;
            nth.set(g, k);
            if (k > (perGroup.get(g) ?? 0)) { perGroup.set(g, k); seen.push(m.text); }
        }
    };
    const count = (re: RegExp): number => { pull(); return seen.filter(t => re.test(t)).length; };
    return { pull, count };
}

/** The ticks with no window open that the server gets to run the queued end of a quest after the journal shows it. */
export const QUEST_END_GRACE_TICKS = 3;
const QUEST_END_MESSAGE = 'Quest complete!';
/**
 * The end of a quest as the journal shows it, for a server that ends the quest with no message. The journal turns
 * complete with the last talk, and the reward, the scroll and the message come from a queued script. That script can
 * stay out: live WeeHaggis got no scroll, no message and no coins from Sir Amik, who then only said "Hello, friend!".
 * The server counts the quest points again at the next login (quests.rs2 update_questlist).
 *
 * `pull` once a tick. `count(re, seen)` is the count of the messages, and at least 1 for a pattern of the end message
 * once a quest turned complete and QUEST_END_GRACE_TICKS ticks passed with no window open.
 */
export function questEndTally(flags: () => readonly { name: string; state: string }[] | null | undefined, windowOpen: () => boolean) {
    const before = new Set<string>();
    let ended: string | undefined, closed = 0;
    const missed = (): boolean => closed >= QUEST_END_GRACE_TICKS;
    const pull = (): void => {
        if (missed()) return;
        if (ended === undefined) {
            for (const f of flags() ?? []) {
                if (f.state === 'started' || f.state === 'not started') before.add(f.name);
                else if (f.state === 'complete' && before.has(f.name)) { ended = f.name; break; }
            }
        }
        if (ended !== undefined && !windowOpen()) closed++;
    };
    const count = (re: RegExp, seen: number): number => seen > 0 || !missed() || !re.test(QUEST_END_MESSAGE) ? seen : 1;
    return { pull, count, quest: (): string | undefined => (missed() ? ended : undefined) };
}

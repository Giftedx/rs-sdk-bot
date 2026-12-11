import { expect, test } from 'bun:test';
import { gameText, isGameText, messagesAfter, nextSeenTick, sawGameText } from '../src/game-messages';
import { startQuestSustain } from '../src/sustain';

type Msg = { type: number; text: string; sender: string; tick: number };
const game = (tick: number, text: string): Msg => ({ type: 0, text, sender: '', tick });
const chat = (tick: number, text: string): Msg => ({ type: 2, text, sender: 'Someone', tick });

// A full vendor list: the newest 50 messages, oldest first.
const fullList = (newestTick: number, extra: Msg[] = []): Msg[] => {
    const filler = Array.from({ length: 50 - extra.length }, (_, i) => game(newestTick - 60 + i, 'You get some logs.'));
    return [...filler, ...extra];
};

function sustainHarness(initialMsgs: Msg[]) {
    let tick = 100;
    let msgs = initialMsgs;
    const listeners = new Set<() => void>();
    const sent: any[] = [];
    const state = () => ({
        player: { worldX: 3200, worldZ: 3200, level: 0, isDead: false, combat: { inCombat: true } },
        skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }],
        inventory: [{ id: 2446, slot: 4, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] }],
        gameMessages: msgs,
    });
    const s: any = {
        tick: () => tick,
        sdk: { getState: state },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (action: any) => { sent.push(action); return { success: true }; },
    };
    const eater = startQuestSustain(s, { food: [385], eatAt: 10 });
    return {
        sent,
        eater,
        step(next: Msg[]) { msgs = next; tick++; for (const cb of [...listeners]) cb(); },
        get tick() { return tick; },
    };
}

test('quest sustain sees a poison message rotated into a full 50-entry list', () => {
    const h = sustainHarness(fullList(100));
    expect(h.sent).toEqual([]);
    // The list stays at 50 entries: the oldest falls off as the poison message arrives.
    h.step(fullList(101, [game(101, 'You have been poisoned!')]));
    expect(h.sent.map(a => a.slot)).toEqual([4]);
    h.eater.stop();
});

test('quest sustain ignores player public chat that says "cured"', () => {
    const h = sustainHarness([]);
    h.step([game(101, 'You have been poisoned!'), chat(101, 'lol cured')]);
    expect(h.sent.map(a => a.slot)).toEqual([4]);
    h.eater.stop();
});

test('quest sustain does not drink for a player who types the poison message', () => {
    const h = sustainHarness([]);
    h.step([chat(101, 'You have been poisoned!')]);
    expect(h.sent).toEqual([]);
    h.eater.stop();
});

test('messagesAfter reads by tick, keeps the mark on an empty list and restarts after a relog', () => {
    const list = fullList(200, [game(200, 'new')]);
    expect(messagesAfter(list, 199).map(m => m.text)).toEqual(['new']);
    expect(messagesAfter(list, 200)).toEqual([]);
    expect(nextSeenTick(list, 5)).toBe(200);
    expect(nextSeenTick([], 200)).toBe(200);
    // A relog restarts the message clock: every message of the new list is new.
    expect(messagesAfter([game(3, 'Welcome')], 200).map(m => m.text)).toEqual(['Welcome']);
});

test('gameText drops public and private player chat and keeps game text', () => {
    const msgs = [game(1, 'a'), chat(1, 'b'), { type: 1, text: 'c', sender: 'Mod', tick: 1 }, { type: 3, text: 'd', sender: 'X', tick: 1 }, { type: 6, text: 'e', sender: 'X', tick: 1 }, { type: 7, text: 'f', sender: 'X', tick: 1 }];
    expect(gameText(msgs).map(m => m.text)).toEqual(['a']);
    expect(isGameText({ text: 'no type' })).toBe(true);
    expect(sawGameText(msgs, 0, /b|c|d|e|f/)).toBe(false);
    expect(sawGameText(msgs, 0, /a/)).toBe(true);
});

import { expect, test } from 'bun:test';
import { gameText, gameTextWatch, isGameText, messageCursor, teleportRefused } from '../src/game-messages';
import { startQuestSustain } from '../src/sustain';

type Msg = { type: number; text: string; sender: string; tick: number };
const game = (tick: number, text: string): Msg => ({ type: 0, text, sender: '', tick });
const chat = (tick: number, text: string): Msg => ({ type: 2, text, sender: 'Someone', tick });

// A full vendor list: the newest 50 messages, oldest first.
const fullList = (newestTick: number, extra: Msg[] = []): Msg[] => {
    const filler = Array.from({ length: 50 - extra.length }, (_, i) => game(newestTick - 60 + i, 'You get some logs.'));
    return [...filler, ...extra];
};

const potion = (id: number) => ({ id, slot: 4, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] });

function sustainHarness(initialMsgs: Msg[], reply = { success: true }) {
    let tick = 100;
    let msgs = initialMsgs;
    const listeners = new Set<() => void>();
    const sent: any[] = [];
    const h = { inventory: [potion(2446)] };
    const state = () => ({
        player: { worldX: 3200, worldZ: 3200, level: 0, isDead: false, combat: { inCombat: true } },
        skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }],
        inventory: h.inventory,
        gameMessages: msgs,
    });
    const s: any = {
        tick: () => tick,
        sdk: { getState: state },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (action: any) => { sent.push(action); return reply; },
    };
    const eater = startQuestSustain(s, { food: [385], eatAt: 10 });
    return Object.assign(h, {
        sent,
        eater,
        step(next: Msg[]) { msgs = next; tick++; for (const cb of [...listeners]) cb(); },
        get tick() { return tick; },
    });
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

test('quest sustain drinks again each 10 ticks until a dose debit or a cure message shows the cure', () => {
    const poisoned = [game(101, 'You have been poisoned!')];
    // A refused drink: no dose debit, no message.
    const refused = sustainHarness([], { success: false });
    for (let k = 0; k < 25; k++) refused.step(poisoned);
    expect(refused.sent.map(a => a.slot)).toEqual([4, 4, 4]);
    refused.eater.stop();
    // An accepted drink that the game dropped, then one that took effect: Antipoison(4) becomes Antipoison(3).
    const debit = sustainHarness([]);
    for (let k = 0; k < 11; k++) debit.step(poisoned);
    expect(debit.sent).toHaveLength(2);
    debit.inventory = [potion(175)];
    for (let k = 0; k < 25; k++) debit.step(poisoned);
    expect(debit.sent).toHaveLength(2);
    debit.eater.stop();
    const message = sustainHarness([]);
    message.step(poisoned);
    message.step([...poisoned, game(102, 'You drink some of your antipoison potion.')]);
    for (let k = 0; k < 25; k++) message.step([...poisoned, game(102, 'You drink some of your antipoison potion.')]);
    expect(message.sent).toHaveLength(1);
    message.eater.stop();
});

test('quest sustain does not drink for a player who types the poison message', () => {
    const h = sustainHarness([]);
    h.step([chat(101, 'You have been poisoned!')]);
    expect(h.sent).toEqual([]);
    h.eater.stop();
});

test('messageCursor reads new messages in a full list by identity, not by position', () => {
    const c = messageCursor(fullList(200));
    expect(c.next(fullList(200))).toEqual([]);
    expect(c.next(fullList(201, [game(201, 'new')])).map(m => m.text)).toEqual(['new']);
    expect(c.next(fullList(201, [game(201, 'new')]))).toEqual([]);
});

test('messageCursor sees a message appended later with the same tick', () => {
    const rows: Msg[] = [game(7, 'first')];
    const c = messageCursor(rows);
    rows.push(game(7, 'second'));
    expect(c.next(rows).map(m => m.text)).toEqual(['second']);
    // Two equal messages in one publication (one observationId) are two messages.
    const pub = [{ ...game(8, 'a'), observationId: 3 }];
    const d = messageCursor(pub);
    pub.push({ ...game(8, 'a'), observationId: 3 });
    expect(d.next(pub).map(m => m.text)).toEqual(['a']);
});

test('messageCursor keeps its marks over an empty list and ignores the oldest group shrinking', () => {
    const c = messageCursor([game(1, 'a'), game(1, 'b'), game(2, 'c')]);
    expect(c.next([])).toEqual([]);
    expect(c.next([game(1, 'b'), game(2, 'c')])).toEqual([]);
    expect(c.next([game(1, 'b'), game(2, 'c'), game(3, 'd')]).map(m => m.text)).toEqual(['d']);
});

test('gameTextWatch turns true on a new matching game message and stays true', () => {
    let rows: Msg[] = fullList(50, [game(50, 'The lever is now up.')]);
    const up = gameTextWatch(() => rows, /now up/);
    expect(up()).toBe(false);
    rows = fullList(51, [chat(51, 'The lever is now up.')]);
    expect(up()).toBe(false);
    rows = fullList(52, [game(52, 'The lever is now up.')]);
    expect(up()).toBe(true);
    rows = fullList(60);
    expect(up()).toBe(true);
});

test('gameText drops public and private player chat and keeps game text', () => {
    const msgs = [game(1, 'a'), chat(1, 'b'), { type: 1, text: 'c', sender: 'Mod', tick: 1 }, { type: 3, text: 'd', sender: 'X', tick: 1 }, { type: 6, text: 'e', sender: 'X', tick: 1 }, { type: 7, text: 'f', sender: 'X', tick: 1 }];
    expect(gameText(msgs).map(m => m.text)).toEqual(['a']);
    expect(isGameText({ text: 'no type' })).toBe(true);
});

test('a refused teleport counts only from the start of the escape and only as game text', () => {
    const line = 'A magical force has stopped you from teleporting.';
    expect(teleportRefused([game(100, line)], 90)).toBe(true);
    expect(teleportRefused([game(80, line)], 90)).toBe(false);
    expect(teleportRefused([chat(100, line)], 90)).toBe(false);
    expect(teleportRefused([game(100, 'A magical force stops you from moving.')], 90)).toBe(false);
});

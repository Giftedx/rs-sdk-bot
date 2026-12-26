import { describe, expect, test } from 'bun:test';
import { messageTally, QUEST_END_GRACE_TICKS, questEndTally, type TallyMessage } from './message-tally';

const WINDOW = 50;
// A client window: the last 50 of all messages sent so far.
function client() {
    const all: TallyMessage[] = [];
    let id = 0;
    return {
        send: (text: string, tick: number, shared = false) => all.push({ type: 0, text, tick, observationId: shared ? id : ++id }),
        window: () => all.slice(-WINDOW),
    };
}

describe('messageTally', () => {
    test('a count keeps rising after the window is full', () => {
        const c = client(), t = messageTally(c.window);
        for (let i = 0; i < WINDOW; i++) c.send(i % 10 === 0 ? 'After some tinkering you manage to fix it.' : `filler ${i}`, i);
        t.pull();
        const before = t.count(/manage to fix it/);
        // The oldest message (a fix line) drops out as the new fix line comes in: the window count stays at 5.
        c.send('After some tinkering you manage to fix it.', WINDOW);
        expect(c.window().filter(m => /manage to fix it/.test(m.text)).length).toBe(before);
        expect(t.count(/manage to fix it/)).toBe(before + 1);
    });

    test('a message read twice counts once', () => {
        const c = client(), t = messageTally(c.window);
        c.send('You inspect the multi cannon.', 1);
        expect(t.count(/inspect/)).toBe(1);
        expect(t.count(/inspect/)).toBe(1);
    });

    test('two equal messages in one publication count twice', () => {
        const c = client(), t = messageTally(c.window);
        c.send('Maybe you should try again.', 1);
        c.send('Maybe you should try again.', 1, true);
        expect(t.count(/try again/)).toBe(2);
    });

    test('without observationId, equal messages of one tick count by place', () => {
        const rows: TallyMessage[] = [{ type: 0, text: 'a', tick: 3 }];
        const t = messageTally(() => rows);
        expect(t.count(/^a$/)).toBe(1);
        rows.push({ type: 0, text: 'a', tick: 3 });
        expect(t.count(/^a$/)).toBe(2);
    });

    test('other message types are not counted', () => {
        const t = messageTally(() => [{ type: 2, text: 'fix it', tick: 1, observationId: 1 }]);
        expect(t.count(/fix it/)).toBe(0);
    });
});

describe('questEndTally', () => {
    const NAME = "Black Knight's Fortress";
    const quest = (state = 'started') => {
        const w = { state, open: false }, t = questEndTally(() => [{ name: NAME, state: w.state }], () => w.open);
        t.pull();
        return { w, t, ticks: (n: number) => { for (let i = 0; i < n; i++) t.pull(); } };
    };

    test('a quest that turns complete with no message ends after the grace ticks', () => {
        const { w, t, ticks } = quest();
        w.state = 'complete';
        ticks(QUEST_END_GRACE_TICKS - 1);
        expect(t.count(/quest complete/i, 0)).toBe(0);
        ticks(1);
        expect(t.count(/quest complete/i, 0)).toBe(1);
        expect(t.quest()).toBe(NAME);
    });

    test('ticks with a window open do not count, because a queued script waits for them', () => {
        const { w, t, ticks } = quest();
        w.state = 'complete';
        w.open = true;
        ticks(20);
        expect(t.count(/quest complete/i, 0)).toBe(0);
        w.open = false;
        ticks(QUEST_END_GRACE_TICKS);
        expect(t.count(/quest complete/i, 0)).toBe(1);
    });

    test('the ticks of live WeeHaggis at Sir Amik end the quest before the second new talk', () => {
        const { w, t } = quest();
        w.state = 'complete';
        // Ticks 10228 to 10232: shut, two pages of "Hello, friend!", shut, shut.
        const counts = [false, true, true, false, false].map(open => { w.open = open; t.pull(); return t.count(/quest complete/i, 0); });
        expect(counts).toEqual([0, 0, 0, 0, 1]);
    });

    test('a quest that was complete or unread at the start does not end', () => {
        for (const start of ['complete', 'unknown']) {
            const { w, t, ticks } = quest(start);
            w.state = 'complete';
            ticks(20);
            expect(t.count(/quest complete/i, 0)).toBe(0);
            expect(t.quest()).toBeUndefined();
        }
    });

    test('a message that came is counted once, and other patterns keep their count', () => {
        const { w, t, ticks } = quest();
        w.state = 'complete';
        ticks(20);
        expect(t.count(/quest complete/i, 1)).toBe(1);
        expect(t.count(/can't reach that/i, 0)).toBe(0);
        expect(t.count(/can't reach that/i, 4)).toBe(4);
    });
});

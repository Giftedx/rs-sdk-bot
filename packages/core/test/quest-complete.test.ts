import { expect, test } from 'bun:test';
import { completeQuestsFrom } from '../src/quest-complete';
import type { QuestFlag } from '../src/quest-status';

const flag = (name: string, state: QuestFlag['state']): QuestFlag => ({ id: 0, name, state });
const SERVER = 'localhost:8888';
const row = (quests: QuestFlag[], over: Record<string, unknown> = {}) => ({ name: 'Bot', server: SERVER, quests, ...over });

test('a loaded live journal gives its complete quests', () => {
    const live = [flag('Nature Spirit', 'complete'), flag('Haunted Mine', 'not started'), flag('Shades of Mortton', 'unknown')];
    expect(completeQuestsFrom(live, row([flag('Haunted Mine', 'complete')]), 'Bot', SERVER)).toEqual({ names: new Set(['nature spirit']), source: 'live' });
});

test('a journal of only unknown entries falls back to the status row, never to an empty set', () => {
    const unloaded = [flag('Nature Spirit', 'unknown'), flag('In Search of the Myreque', 'unknown')];
    const r = row([flag('Nature Spirit', 'complete'), flag('Shades of Mortton', 'complete'), flag('In Search of the Myreque', 'complete'), flag('Haunted Mine', 'started')]);
    expect(completeQuestsFrom(unloaded, r, 'bot', SERVER)).toEqual({ names: new Set(['nature spirit', 'shades of mortton', 'in search of the myreque']), source: 'status' });
    expect(completeQuestsFrom(null, r, 'Bot', SERVER)?.source).toBe('status');
});

test("the fallback reads only the account's row on the session's server", () => {
    const r = row([flag('Nature Spirit', 'complete')]);
    expect(completeQuestsFrom(null, r, 'Bot', 'live.example:43594')).toBeNull();
    expect(completeQuestsFrom(null, r, 'Other', SERVER)).toBeNull();
    expect(completeQuestsFrom(null, r)).toBeNull();
});

test('no loaded journal and no status journal is unknown', () => {
    expect(completeQuestsFrom(null, undefined, 'Bot', SERVER)).toBeNull();
    expect(completeQuestsFrom([flag('Nature Spirit', 'unknown')], row([flag('Nature Spirit', 'unknown')]), 'Bot', SERVER)).toBeNull();
    expect(completeQuestsFrom([], row([], { quests: 'bad' }), 'Bot', SERVER)).toBeNull();
});

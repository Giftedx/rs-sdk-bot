import { expect, test } from 'bun:test';
import { completeQuestsFrom } from '../src/quest-complete';
import type { QuestFlag } from '../src/quest-status';

const flag = (name: string, state: QuestFlag['state']): QuestFlag => ({ id: 0, name, state });

test('a loaded live journal gives its complete quests', () => {
    const live = [flag('Nature Spirit', 'complete'), flag('Haunted Mine', 'not started'), flag('Shades of Mortton', 'unknown')];
    expect(completeQuestsFrom(live, { quests: [flag('Haunted Mine', 'complete')] })).toEqual({ names: new Set(['nature spirit']), source: 'live' });
});

test('a journal of only unknown entries falls back to the status row, never to an empty set', () => {
    const unloaded = [flag('Nature Spirit', 'unknown'), flag('In Search of the Myreque', 'unknown')];
    const row = { quests: [flag('Nature Spirit', 'complete'), flag('Shades of Mortton', 'complete'), flag('In Search of the Myreque', 'complete'), flag('Haunted Mine', 'started')] };
    expect(completeQuestsFrom(unloaded, row)).toEqual({ names: new Set(['nature spirit', 'shades of mortton', 'in search of the myreque']), source: 'status' });
    expect(completeQuestsFrom(null, row)?.source).toBe('status');
});

test('no loaded journal and no status journal is unknown', () => {
    expect(completeQuestsFrom(null, undefined)).toBeNull();
    expect(completeQuestsFrom([flag('Nature Spirit', 'unknown')], { quests: [flag('Nature Spirit', 'unknown')] })).toBeNull();
    expect(completeQuestsFrom([], { quests: 'bad' })).toBeNull();
});

import { expect, test } from 'bun:test';
import { QUEST_RESUME } from '../packages/workers/src/quest/resume';
import { entriesOf, gapsOf, readerStages, refusalOf, routeQuests } from './restart-check';

const log = [
    'QUEST_SWEEP_ENTRY {"quest":"tree","journal":"started","questPoints":6,"entry":"resume"}',
    'QUEST_SWEEP_RESUME {"quest":"tree","stage":1,"spent":[],"from":1,"held":[],"extra":[]}',
    'LOGOUT logged-out',
    'QUEST_SWEEP_ENTRY {"quest":"dig","journal":"started","questPoints":"unknown","entry":"resume"}',
    'QUEST_SWEEP_RESUME {"quest":"dig","stage":7,"kind":"refuse","reason":"refused"}\r',
    'QUEST_SWEEP_ENTRY {"quest":"legends","journal":"not started","questPoints":90,"entry":"run"}',
].join('\n');

test('each entry of a log keeps the journal stage that the sweep read after it', () => {
    expect(entriesOf(log, 'a.log')).toEqual([
        { quest: 'tree', journal: 'started', questPoints: 6, stage: 1, log: 'a.log' },
        { quest: 'dig', journal: 'started', stage: 7, log: 'a.log' },
        { quest: 'legends', journal: 'not started', questPoints: 90, log: 'a.log' },
    ]);
});

test('an entry with no way on is named, and one that went on in place is not', () => {
    expect(entriesOf(log, 'a.log').map(refusalOf)).toEqual([null, 'refused: dig journal stage 7 has no resume from the start tile', 'refused: legends needs 107 quest points, the account has 90']);
    expect(refusalOf({ quest: 'dig', journal: 'started', stage: 7, inPlace: true, log: '' })).toBeNull();
    expect(refusalOf({ quest: 'dig', journal: 'complete', log: '' })).toBe('refused: dig is complete');
});

test('the stages of a reader are the numbers that it returns', () => {
    expect(readerStages({ stage: b => { if (/a1/.test(b)) return 9; return /b/.test(b) ? 3 : undefined; } })).toEqual([3, 9]);
});

test('the sweeps of a row name their quests, without the settings', () => {
    const rows = { a: { steps: [{ text: 'scripts/aio-quester.ts sweep tree QUEST_SWEEP_KILLS=1' }, { text: 'scripts/route/x.ts' }] }, b: { steps: [{ text: 'scripts/aio-quester.ts sweep tree doric' }] }, c: { stage: 'x' } };
    expect([...routeQuests(rows)]).toEqual([['tree', ['a', 'b']], ['doric', ['b']]]);
});

// A stop at one of these stages ends the row. A repair takes its stage off this list; a new one must not come in unseen.
// Journal stages 20 to 90 of Throne of Miscellania always come with her agreement, so only its stage 10 can occur.
test('no other journal stage of the route is without a way on', () => {
    const gaps = Object.fromEntries([...routeQuests().keys()].flatMap(q => { const g = QUEST_RESUME[q] ? gapsOf(QUEST_RESUME[q]!) : []; return g.length ? [[q, g]] : []; }));
    expect(gaps).toEqual({ waterfall: [4, 6, 8], dig: [6, 7, 8], misc: [10, 20, 30, 40, 50, 60, 70, 80, 90], upass: [2], eadgar: [15], fishingcompo: [2, 3] });
});

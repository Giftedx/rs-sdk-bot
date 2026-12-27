import { expect, test } from 'bun:test';
import { liveStagesOf } from '../scripts/measure/live-goods';
import { stageStarts } from './live-stages';

const xp = (n: number) => Array.from({ length: 21 }, () => ({ baseLevel: 10, experience: n }));
const coins = (count: number) => [{ slot: 0, id: 995, name: 'Coins', count }];
const state = (d: object) => JSON.stringify({ k: 's', t: 1, d });

test('a stage starts with the last items, bank and XP that the records show before it, and only its first try counts', () => {
    const starts = stageStarts([
        ['{"k":"meta","v":1,"row":"first"}', state({ skills: xp(5), inventory: coins(3), equipment: [] }), state({ bank: { items: coins(70) } }), state({ inventory: coins(9) })],
        ['{"k":"meta","v":1,"row":"plan-02-second"}', state({ tick: 1 }), state({ skills: xp(8), inventory: coins(1) })],
        ['{"k":"m","row":"first"}', state({ inventory: coins(2) })],
    ]);
    expect([...starts.keys()]).toEqual(['second']);
    expect(starts.get('second')).toMatchObject({ pack: [[0, 995, 9]], bank: [[0, 995, 70]], worn: [] });
    expect(starts.get('second')!.skills[0]).toEqual([10, 5]);
});

test('the file holds the stages of a live run', () => {
    expect(Object.keys(liveStagesOf('WeeHaggis')).length).toBeGreaterThan(60);
    expect(() => liveStagesOf('Nobody')).toThrow('no recorded stages');
});

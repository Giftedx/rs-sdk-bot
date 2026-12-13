import { describe, expect, test } from 'bun:test';
import { shiloResultLine, shiloTickSplit } from '../src/gather/fishing';

describe('Shilo fishing RESULT', () => {
    test('the tick split counts walks, bank work and fishing; a nested timed call counts once, for the outer part', async () => {
        let now = 0;
        const split = shiloTickSplit(() => now);
        await split.time('walk', async () => { now += 40; });
        await split.time('bank', async () => {
            now += 3;
            await split.time('walk', async () => { now += 5; });
        });
        await split.time('fish', async () => { now += 100; });
        await expect(split.time('bank', async () => { now += 2; throw Error('bank refused'); })).rejects.toThrow('bank refused');
        expect(split.ticks).toEqual({ walk: 40, bank: 10, fish: 100 });
    });

    test('the line names the walk, bank, fish and other ticks of the run', () => {
        const line = shiloResultLine({
            method: 'fly', ok: true, level: 99, banked: 560, bankedByProduct: { 335: 300, 331: 260 }, target: 'L99', trips: 21, ticks: 2821,
            split: { walk: 400, bank: 300, fish: 2000 },
        });
        expect(line).toBe('shilo_fly ok=true level=99 banked=560 trout=300 salmon=260 target=L99 trips=21 ticks=2821 walkTicks=400 bankTicks=300 fishTicks=2000 otherTicks=121');
    });

    test('a failed run keeps its failure after the tick parts', () => {
        const line = shiloResultLine({
            method: 'riverBait', ok: false, level: 40, banked: 0, bankedByProduct: {}, target: 24, trips: 0, ticks: 10,
            split: { walk: 6, bank: 0, fish: 0 }, failure: 'shilo riverBait: feathers exhausted at Fishing 40',
        });
        expect(line).toEndWith('walkTicks=6 bankTicks=0 fishTicks=0 otherTicks=4 failure=shilo riverBait: feathers exhausted at Fishing 40');
    });
});

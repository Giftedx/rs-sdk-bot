import { expect, test } from 'bun:test';
import { trollLocationStep } from '../src/quest/troll-rocks';

async function crossing(id: number, arrival: number, sends = [10], option = 1) {
    const waits: number[] = [];
    let tick = 0;
    const op = trollLocationStep({
        T: () => tick,
        step: async (_label, send) => {
            for (tick of sends) await send();
            tick = arrival;
        },
        opLoc: () => {},
        waitTicks: async n => { waits.push(n); },
    }, l => l, async () => {});
    await op('cross', { id, x: 2856, z: 3612 }, () => true, 15, 5, option);
    return waits;
}

test('rock landing leaves only the remaining locked ticks before the next input', async () => {
    for (const id of [3748, 3790, 3722]) {
        expect(await crossing(id, 12)).toEqual([3]);
        expect(await crossing(id, 14)).toEqual([1]);
        expect(await crossing(id, 15)).toEqual([]);
        expect(await crossing(id, 17)).toEqual([]);
    }
    expect(await crossing(3791, 14)).toEqual([1]);
});

test('use the latest actual send and never wait on resume, another option or an unrelated door', async () => {
    expect(await crossing(3748, 22, [10, 20])).toEqual([3]);
    expect(await crossing(3748, 12, [])).toEqual([]);
    expect(await crossing(3748, 12, [10], 2)).toEqual([]);
    expect(await crossing(3723, 12)).toEqual([]);
    expect(await crossing(3789, 12)).toEqual([]);
});

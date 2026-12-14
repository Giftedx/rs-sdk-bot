import { expect, test } from 'bun:test';
import { trollAttackDelay } from '../src/quest/helpers';
import { trollLocationStep } from '../src/quest/troll-rocks';

test('attack on the first free tick after Dad throws the player without doubling a guard attack', () => {
    const combat = { inCombat: true, targetType: 'npc', targetIndex: 12 };
    expect(trollAttackDelay(true, { animId: 1157 }, 12, false)).toBe(2);
    expect(trollAttackDelay(true, { animId: -1 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { animId: 1157 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { combat }, 12, false)).toBe(1);
    expect(trollAttackDelay(true, { combat }, 13, false)).toBe(0);
    expect(trollAttackDelay(true, {}, 12, true)).toBe(1);
});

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

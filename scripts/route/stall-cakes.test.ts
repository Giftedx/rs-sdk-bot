import { expect, test } from 'bun:test';
import { CAKE, cakeOrder, cakeSource, hurtCakes, stallCakes } from './stall-cakes';

test('quest restocks retain full cakes and funds across logins and exclude slices', () => {
    expect(cakeOrder([{id:1893,count:1}],9)).toEqual({count:9,withdraw:900});
    expect(cakeOrder([{id:CAKE,count:3},{id:995,count:710}],9)).toEqual({count:6,withdraw:0});
    expect(cakeOrder([{id:CAKE,count:9}],9)).toEqual({count:0,withdraw:0});
});

test('an account with the stall level steals its cakes; one below it buys', () => {
    // HaggisIron: Thieving 99. The shop held 0 of Dragon Slayer's 15.
    expect(cakeSource(99)).toBe('steal');
    expect(cakeSource(5)).toBe('steal');
    expect(cakeSource(4)).toBe('buy');
});

test('only an account that is hurt or poisoned with no dose takes cakes before a fight', () => {
    const at = (over: Partial<Parameters<typeof hurtCakes>[0]> = {}) => hurtCakes({ hp: 69, maxHp: 99, poisoned: true, rows: [], ...over });
    // Hosted run 52670623080 seed 14: 69 of 99, poisoned, no dose and no meal. It met the Dagannoth Mother at 46 and died.
    expect(at()).toBe(5);
    expect(at({ rows: [{ id: 179, count: 1 }] })).toBe(0);
    expect(at({ poisoned: false })).toBe(0);
    expect(at({ poisoned: false, hp: 40 })).toBe(3);
    expect(at({ rows: [{ id: 379, count: 3 }] })).toBe(0);
    expect(at({ rows: [{ id: 2327, count: 1 }] })).toBe(4);
});

test('a guard who catches the thief costs a walk, not the row', async () => {
    let held = 0, tick = 100;
    const s = { name: 'thief', tick: () => tick, sdk: { getInventory: () => (held ? [{ id: CAKE, count: held }] : []), getSkill: () => ({ baseLevel: 99, level: 99 }) } } as never;
    const visits: number[] = [], left: number[] = [];
    // Eleven cakes, then a guard. After the walk the thief takes the last four.
    const steal = async (_: never, o: { deadline: number }) => {
        visits.push(o.deadline); tick += 200; held = visits.length === 1 ? 11 : 15;
        return { stolen: visits.length === 1 ? 16 : 5, refused: 6, guardTicks: 0, ticks: 200, why: visits.length === 1 ? 'combat' : 'done' };
    };
    const leave = async () => { left.push(tick); tick += 25; return {}; };
    expect(await stallCakes(s, 15, 1200, { steal, leave } as never)).toEqual({ cakes: 15, stolen: 21, refused: 12, ticks: 425, fights: 1 });
    expect(visits).toEqual([1300, 1300]);
    expect(left).toEqual([300]);
    // With no time left, or with Hitpoints too low, the step still says what is missing.
    held = 0; tick = 100; visits.length = 0;
    await expect(stallCakes(s, 15, 200, { steal, leave } as never)).rejects.toThrow('11 cakes of 15 (stolen 16, refused 6, combat)');
    held = 0;
    const stop = async () => ({ stolen: 0, refused: 0, guardTicks: 0, ticks: 1, why: 'stop' });
    await expect(stallCakes(s, 15, 1200, { steal: stop, leave } as never)).rejects.toThrow('0 cakes of 15 (stolen 0, refused 0, stop)');
});

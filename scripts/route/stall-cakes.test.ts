import { expect, test } from 'bun:test';
import { bankForCakes, CAKE, cakeOrder, cakesBeside, cakeSource, hurtCakes, stallCakes } from './stall-cakes';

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
    // With no time left the step ends with what it has and names the rest. Hitpoints too low for a guard still fail.
    held = 0; tick = 100; visits.length = 0;
    expect(await stallCakes(s, 15, 200, { steal, leave } as never)).toEqual({ cakes: 11, stolen: 16, refused: 6, ticks: 200, short: 4 });
    held = 0;
    const stop = async () => ({ stolen: 0, refused: 0, guardTicks: 0, ticks: 1, why: 'stop' });
    await expect(stallCakes(s, 15, 1200, { steal: stop, leave } as never)).rejects.toThrow('0 cakes of 15 (stolen 0, refused 0, stop)');
});

test('a thief at half his Hitpoints steals first and eats a cake then', async () => {
    let held = 0, hp = 50;
    const s = { name: 'thief', tick: () => 100, sdk: { getInventory: () => (held ? [{ id: CAKE, count: held }] : []), getSkill: () => ({ baseLevel: 99, level: hp }) } } as never;
    const seen: boolean[] = [];
    const eat = async (_: never, line: number) => { expect(line).toBe(50); held--; hp = 62; return true; };
    const steal = async (_: never, o: { hpLow(): boolean; eat(): Promise<boolean> }) => {
        seen.push(o.hpLow());
        held = 1;
        seen.push(o.hpLow());
        expect(await o.eat()).toBe(true);
        seen.push(o.hpLow());
        hp = 25;
        seen.push(o.hpLow());
        held = 15;
        return { stolen: 16, refused: 0, guardTicks: 0, ticks: 1, why: 'done' };
    };
    await stallCakes(s, 15, 1200, { steal, leave: async () => ({}), eat } as never);
    expect(seen).toEqual([false, true, false, true]);
});

test('a thief whose only cake leaves him under half steals the next one', async () => {
    let held = 1, hp = 28;
    const s = { name: 'thief', tick: () => 100, sdk: { getInventory: () => (held ? [{ id: CAKE, count: held }] : []), getSkill: () => ({ baseLevel: 99, level: hp }) } } as never;
    const went: boolean[] = [];
    const steal = async (_: never, o: { eat(): Promise<boolean> }) => {
        went.push(await o.eat());
        // A cake that he holds and cannot eat ends the visit.
        held = 1; hp = 42; stuck = true;
        went.push(await o.eat());
        held = 10;
        return { stolen: 11, refused: 0, guardTicks: 0, ticks: 1, why: 'done' };
    };
    let stuck = false;
    const eat = async () => { if (!stuck) { held = 0; hp = 40; } return false; };
    await stallCakes(s, 10, 1200, { steal, leave: async () => ({}), eat } as never);
    expect(went).toEqual([true, false]);
});

test('a thief who is too hurt to steal buys the cakes that lift him over the line first', async () => {
    let held = 0, hp = 16;
    const s = { name: 'thief', tick: () => 100, sdk: { getInventory: () => (held ? [{ id: CAKE, count: held }] : []), getSkill: () => ({ baseLevel: 99, level: hp }) } } as never;
    const steps: string[] = [];
    const buy = async (_: never, n: number) => { steps.push(`buy ${n}`); held = n; return { cakes: n, bought: n, ticks: 9 }; };
    const eat = async () => { steps.push('eat'); hp += 12 * held; held = 0; return true; };
    const steal = async (_: never, o: { hpLow(): boolean }) => {
        steps.push(`steal low=${o.hpLow()}`);
        held = 10;
        return { stolen: 11, refused: 0, guardTicks: 0, ticks: 1, why: 'done' };
    };
    await stallCakes(s, 10, 1200, { steal, leave: async () => ({}), eat, buy } as never);
    expect(steps).toEqual(['buy 1', 'eat', 'steal low=false']);
    // With no coins the step fails before a guard can hit him.
    held = 0; hp = 16; steps.length = 0;
    const poor = async () => { throw Error('cake funds unobserved'); };
    await expect(stallCakes(s, 10, 1200, { steal, leave: async () => ({}), eat, buy: poor } as never)).rejects.toThrow('cake funds unobserved');
    expect(steps).toEqual([]);
});

test('a pack with a slot for each cake makes no bank trip', async () => {
    const pack = (used: number) => ({ sdk: { getInventory: () => Array.from({ length: used }, () => ({ id: 946, count: 1 })) } }) as never;
    expect(await bankForCakes(pack(9), 19)).toBe(false);
    await expect(bankForCakes(pack(10), 19)).rejects.toThrow();
});

test('a guard at the stall costs a relog, and the ticks of both sessions count', async () => {
    let held = 0;
    const session = (tick: number) => ({ name: 'thief', now: tick, tick() { return this.now; }, sdk: { getInventory: () => (held ? [{ id: CAKE, count: held }] : []), getSkill: () => ({ baseLevel: 99, level: 99 }) } });
    const a = session(100), b = session(3), seen: unknown[] = [];
    const steal = async (s: typeof a, o: { deadline: number; maxWatched?: number }) => {
        seen.push([s === a ? 'a' : 'b', o.deadline, o.maxWatched]);
        s.now += 50; held += 5;
        return { stolen: 5, refused: 0, guardTicks: 10, ticks: 50, why: held < 10 ? 'guard' : 'done' };
    };
    expect(await stallCakes(a as never, 10, 1200, { steal, relog: async () => { a.now += 4; return b; } } as never)).toEqual({ cakes: 10, stolen: 10, refused: 0, ticks: 113, relogs: 1 });
    // 50 ticks, 4 of the logout and the penalty of 6 are spent before the second login, and its 3 login ticks count: 1,137 stay.
    expect(seen).toEqual([['a', 1300, 30], ['b', 1140, 30]]);
    // A server that refuses the logout: he waits for the guard in game.
    held = 0; seen.length = 0; a.now = 100;
    await stallCakes(a as never, 10, 1200, { steal, relog: async (s: unknown) => s } as never);
    expect(seen).toEqual([['a', 1300, 30], ['a', 1300, undefined]]);
});

test('meals that the account owns take the place of cakes', () => {
    expect(cakesBeside(19, [{ id: 995, count: 9000 }, { id: CAKE, count: 3 }])).toBe(19);
    // Two salmon and three trout heal 39.
    expect(cakesBeside(19, [{ id: 329, count: 2 }, { id: 333, count: 3 }])).toBe(16);
    expect(cakesBeside(19, [{ id: 385, count: 20 }])).toBe(0);
});

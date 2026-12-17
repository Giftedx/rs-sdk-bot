import { expect, test } from 'bun:test';
import { CAKE, cakeOrder, cakeSource } from './stall-cakes';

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

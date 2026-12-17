import { expect, test } from 'bun:test';
import { BAKER_EAST_STALL, BAKER_TUCK_TILE, guardSeesTuck, stealOption, tuckAction, tuckStall, tuckTick } from '../src/gather/baker-tuck';

const stall = (x: number, z: number, name = "Baker's stall", steal = true) => ({
    id: steal ? 2561 : 634,
    name,
    x,
    z,
    level: 0,
    optionsWithIndex: steal ? [{ text: 'Steal-from', opIndex: 2 }] : [],
});

test('the tucked tile is east of the east stall, between the boxes and the barrel', () => {
    // m41_51.jm2: stall 2561 at local 43,46 (2x2), boxes3 at 45,47, barrel at 45,45.
    expect(BAKER_EAST_STALL).toEqual({ x: 2667, z: 3310, level: 0 });
    expect({ ...BAKER_TUCK_TILE }).toEqual({ x: 2669, z: 3310, level: 0 });
    expect(BAKER_TUCK_TILE.x - BAKER_EAST_STALL.x).toBe(2);
});

test('the thief takes only the east stall while it shows its Steal option', () => {
    const west = stall(2655, 3311);
    const east = stall(2667, 3310);
    expect(tuckStall([west, east])).toBe(east);
    expect(tuckStall([west])).toBeUndefined();
    // After a steal the stall is a bare market stall for 8 ticks.
    expect(tuckStall([west, stall(2667, 3310, 'Market stall', false)])).toBeUndefined();
    expect(stealOption(east)).toBe(2);
});

test('a guard in sight holds the steal; the Baker does not', () => {
    const sees = () => true;
    const guard = { id: 32, name: 'Guard', x: 2672, z: 3310, inCombat: false };
    const baker = { id: 571, name: 'Baker', x: 2669, z: 3310, inCombat: false };
    expect(guardSeesTuck([guard], sees)).toBe(true);
    expect(guardSeesTuck([{ ...guard, inCombat: true }], sees)).toBe(false);
    expect(guardSeesTuck([guard], () => false)).toBe(false);
    expect(guardSeesTuck([baker], sees)).toBe(false);
    // Seven tiles off: one step leaves it six off, past the 5-tile sight.
    expect(guardSeesTuck([{ ...guard, x: 2676 }], sees)).toBe(false);
});

test('the stall loop walks to the tucked tile, makes room, eats, and steals', () => {
    const v = { done: false, atTuck: true, hpLow: false, canEat: false, free: 5, canDrop: false };
    expect(tuckAction(v)).toBe('steal');
    expect(tuckAction({ ...v, done: true })).toBe('done');
    expect(tuckAction({ ...v, atTuck: false })).toBe('walk');
    expect(tuckAction({ ...v, free: 0 })).toBe('full');
    expect(tuckAction({ ...v, free: 0, canDrop: true })).toBe('drop');
    expect(tuckAction({ ...v, hpLow: true })).toBe('stop');
    expect(tuckAction({ ...v, hpLow: true, canEat: true })).toBe('eat');
});

test('a refused click is seen two ticks on and the next click leaves in that tick', () => {
    // Practice seeds 7-9 (hosted run 49984061466): 18-58 refusals for 21-25 steals; each cost a 3-tick loot wait.
    const up = { stallUp: true, guard: false };
    const sent = tuckTick({ pending: null, tick: 100, loot: 4, ...up });
    expect(sent).toEqual({ pending: { tick: 100, loot: 4 }, click: true, result: undefined });
    // T+1: the click is in flight. No second click.
    expect(tuckTick({ pending: sent.pending, tick: 101, loot: 4, ...up })).toEqual({ pending: sent.pending, click: false });
    // T+2: the stall still shows and no loot came: refused, click again now.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 4, ...up })).toEqual({ pending: { tick: 102, loot: 4 }, click: true, result: 'refused' });
    // T+2: loot came and the stall is bare: stolen, no click.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 5, stallUp: false, guard: false })).toEqual({ pending: null, click: false, result: 'stolen' });
    // A rival took the stall: the click clears after 3 ticks.
    expect(tuckTick({ pending: sent.pending, tick: 102, loot: 4, stallUp: false, guard: false }).click).toBe(false);
    expect(tuckTick({ pending: sent.pending, tick: 103, loot: 4, stallUp: false, guard: false })).toEqual({ pending: null, click: false, result: 'lost' });
    // A guard in sight holds the click.
    expect(tuckTick({ pending: null, tick: 100, loot: 4, stallUp: true, guard: true }).click).toBe(false);
});

import { expect, test } from 'bun:test';
import { combatEventCursor, isOwnDamage } from '../src/combat-event-cursor';

const hit = (tick: number, observationId: number | undefined, damage: number) => ({ type: 'damage_taken', tick, observationId, damage });

test('two hits of one publication are both new; the same publication again gives nothing', () => {
    const cursor = combatEventCursor();
    const pub = [hit(4, 1, 2), hit(5, 2, 3), hit(5, 2, 0)];
    expect(cursor.next(pub).map(e => e.damage)).toEqual([2, 3, 0]);
    expect(cursor.next(pub)).toEqual([]);
    expect(cursor.next([...pub])).toEqual([]);
});

test('a later publication gives only its own events, also a third hit added to no group', () => {
    const cursor = combatEventCursor();
    cursor.next([hit(5, 2, 3), hit(5, 2, 0)]);
    expect(cursor.next([hit(5, 2, 3), hit(5, 2, 0), hit(6, 3, 1), hit(6, 3, 1)]).map(e => e.observationId)).toEqual([3, 3]);
});

test('the oldest group losing events at the front never makes an old event new', () => {
    const cursor = combatEventCursor();
    cursor.next([hit(1, 1, 4), hit(1, 1, 5), hit(2, 2, 6)]);
    expect(cursor.next([hit(1, 1, 5), hit(2, 2, 6)])).toEqual([]);
    expect(cursor.next([hit(2, 2, 6), hit(3, 3, 7)]).map(e => e.damage)).toEqual([7]);
    // Every event expired: the marks stay, so the same events coming back are not new.
    expect(cursor.next([])).toEqual([]);
    expect(cursor.next([hit(3, 3, 7)])).toEqual([]);
});

test('with no observationId the events group by tick', () => {
    const cursor = combatEventCursor();
    expect(cursor.next([hit(7, undefined, 1), hit(7, undefined, 1)]).length).toBe(2);
    expect(cursor.next([hit(7, undefined, 1), hit(7, undefined, 1), hit(7, undefined, 2)]).map(e => e.damage)).toEqual([2]);
});

test('only a hit with the player as its target is own damage', () => {
    expect(isOwnDamage({ type: 'damage_taken', targetType: 'player' })).toBe(true);
    expect(isOwnDamage({ type: 'damage_taken' })).toBe(true);
    expect(isOwnDamage({ type: 'damage_taken', targetType: 'npc' })).toBe(false);
    expect(isOwnDamage({ type: 'damage_dealt', targetType: 'npc' })).toBe(false);
});

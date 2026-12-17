import { expect, test } from 'bun:test';
import { envReserveCounts, withoutReserveCounts } from '../src/walk-leg';
import { withoutSpells } from '../src/walk/goto';
import type { Account } from '../src/world-types';

test('WALK_RESERVE_COUNTS keeps a later row\'s laws out of every walk', () => {
    expect(envReserveCounts({})).toBeUndefined();
    expect(envReserveCounts({ WALK_RESERVE_COUNTS: 'lawrune:102,airrune:102' })).toEqual({ lawrune: 102, airrune: 102 });
    // The walk's own reserve adds to it.
    expect(envReserveCounts({ WALK_RESERVE_COUNTS: 'lawrune:102' }, { lawrune: 2, coins: 30 })).toEqual({ lawrune: 104, coins: 30 });
    expect(envReserveCounts({}, { coins: 30 })).toEqual({ coins: 30 });
    expect(() => envReserveCounts({ WALK_RESERVE_COUNTS: 'lawrune:x' })).toThrow('WALK_RESERVE_COUNTS');

    // 126 banked laws with 102 reserved leave the 24 teleport laws; 102 laws leave no teleport spell.
    const acct = { items: ['lawrune', 'airrune'], counts: { lawrune: 126, airrune: 209 } } as unknown as Account;
    const reserve = envReserveCounts({ WALK_RESERVE_COUNTS: 'lawrune:102,airrune:102' })!;
    expect(withoutReserveCounts(acct, reserve).counts).toMatchObject({ lawrune: 24, airrune: 107 });
    const only = { items: ['lawrune'], counts: { lawrune: 102 } } as unknown as Account;
    const masked = withoutReserveCounts(only, reserve);
    expect(masked.items).not.toContain('lawrune');
    expect(masked.counts?.lawrune ?? 0).toBe(withoutSpells(only).counts?.lawrune ?? 0);
});

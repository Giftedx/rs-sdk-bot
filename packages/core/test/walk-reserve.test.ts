import { expect, test } from 'bun:test';
import { envReserveCounts, withoutReserveCounts, walkReserves } from '../src/walk-leg';
import { castAccount, withoutSpells } from '../src/walk';
import type { Account } from '../src/world-types';

test('Shilo departure holds banked glass runes once and leaves the staged Camelot cast in the pack', () => {
    const env = { WALK_RESERVE_COUNTS: 'lawrune:102,airrune:102' };
    const pack: Account = { skills: { magic: 45 }, varps: {}, items: ['lawrune', 'airrune'], counts: { lawrune: 1, airrune: 5 } };
    const held = walkReserves({ bankedAfterStaging: { lawrune: 120, airrune: 187 } }, env);
    expect(withoutReserveCounts(pack, held.pack).counts).toEqual(pack.counts!);
    expect(held.bank).toEqual({ lawrune: 102, airrune: 102 });
    const short = walkReserves({ bankedAfterStaging: { lawrune: 101, airrune: 102 }, reserveCounts: { airrune: 2 } }, env);
    expect(short.bank).toEqual({ lawrune: 101, airrune: 102 });
    expect(withoutReserveCounts(pack, short.pack).counts).toEqual({ airrune: 3 });
    expect(walkReserves({}, env).pack).toEqual({ lawrune: 102, airrune: 102 });
});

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

test('a cast spends the staged pack runes while a later row holds bank runes', () => {
    // The sweep staged one Camelot Teleport (5 airs, 1 law) with WALK_RESERVE_COUNTS=lawrune:102,airrune:102 set.
    const prev = process.env.WALK_RESERVE_COUNTS;
    process.env.WALK_RESERVE_COUNTS = 'lawrune:102,airrune:102';
    try {
        const pack = { items: ['lawrune', 'airrune'], counts: { lawrune: 1, airrune: 5 } } as unknown as Account;
        expect(castAccount(pack, {}).counts).toMatchObject({ lawrune: 1, airrune: 5 });
        // The caller's own reserve still applies to the pack.
        expect(castAccount(pack, { reserveCounts: { airrune: 5 } }).items).not.toContain('airrune');
    } finally {
        if (prev === undefined) delete process.env.WALK_RESERVE_COUNTS; else process.env.WALK_RESERVE_COUNTS = prev;
    }
});

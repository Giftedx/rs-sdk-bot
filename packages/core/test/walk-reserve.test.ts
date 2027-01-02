import { expect, test } from 'bun:test';
import { bankBeyondHold, envReserveCounts, heldReserve, withoutReserveCounts, walkReserves, withWalkHold } from '../src/walk-leg';
import { applyWalkStockMask, castAccount, withoutJewelry, withoutSpells } from '../src/walk';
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

test('a trip leaves the runes that a later step of its worker needs in the bank', async () => {
    // Seven walks past a bank took the earth runes of the Legends' Quest rune wall for teleports.
    const env: Record<string, string | undefined> = { WALK_RESERVE_COUNTS: 'lawrune:1' }, bank = { earthrune: 1, lawrune: 4 };
    expect(bankBeyondHold(bank, {}, {}, {})).toEqual(bank);
    await expect(withWalkHold({ earthrune: 1, lawrune: 2 }, async () => {
        expect(bankBeyondHold(bank, {}, {}, env)).toEqual({ lawrune: 1 });
        throw Error('stopped');
    }, env)).rejects.toThrow('stopped');
    expect(env).toEqual({ WALK_RESERVE_COUNTS: 'lawrune:1' });
    const none: Record<string, string | undefined> = {};
    await withWalkHold({ earthrune: 1 }, async () => expect(none.WALK_RESERVE_COUNTS).toBe('earthrune:1'), none);
    expect('WALK_RESERVE_COUNTS' in none).toBe(false);
});

test('a bank stop of a walk leaves the runes that a later row holds', () => {
    // The willow row took one of the two laws of the Superheat row out of the Falador bank for a Lumbridge Teleport.
    const env = { WALK_RESERVE_COUNTS: 'lawrune:2' }, bank = { lawrune: 2, airrune: 9, earthrune: 1 };
    expect(bankBeyondHold(bank, {}, {}, env)).toEqual({ airrune: 9, earthrune: 1 });
    expect(bankBeyondHold({ ...bank, lawrune: 5 }, {}, {}, env)).toEqual({ ...bank, lawrune: 3 });
    // A pack that covers the hold frees the bank, but not with the runes that the walk itself keeps.
    expect(bankBeyondHold(bank, { lawrune: 2 }, {}, env)).toEqual(bank);
    expect(bankBeyondHold(bank, { lawrune: 2 }, { lawrune: 1 }, env)).toEqual({ ...bank, lawrune: 1 });
    expect(bankBeyondHold(bank, {}, {}, {})).toEqual(bank);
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

test('a walk casts with the rune that it took for the cast, also when its reserve names more of them', () => {
    // The kit of Dragon Slayer names two water runes that a full pack left in the bank. The walk took one for Falador.
    const reserve = { lawrune: 4, airrune: 12, waterrune: 2 }, start = { lawrune: 4, airrune: 12 };
    const after = { items: ['lawrune', 'airrune', 'waterrune'], counts: { lawrune: 5, airrune: 15, waterrune: 1 } } as unknown as Account;
    expect(castAccount(after, { reserveCounts: reserve }).items).not.toContain('waterrune');
    const held = heldReserve(reserve, start);
    expect(held).toEqual({ lawrune: 4, airrune: 12 });
    expect(castAccount(after, { reserveCounts: held }).counts).toEqual({ lawrune: 1, airrune: 3, waterrune: 1 });
    expect(heldReserve(reserve, { lawrune: 9 })).toEqual({ lawrune: 4 });
});

test('noJewelry excludes every charge of the Games necklace in both the pack and the bank', () => {
    for (let charge = 1; charge <= 8; charge++) {
        const key = `necklace_of_minigames_${charge}`;
        const counts = { [key]: 1, lawrune: 1 };
        const pack = withoutJewelry({ skills: {}, varps: {}, items: Object.keys(counts), counts });
        expect(pack.items).toEqual(['lawrune']);
        expect(pack.counts?.[key]).toBe(0);
        expect(applyWalkStockMask({ coins: 0, items: counts }, { noJewelry: true })?.items).toEqual({ lawrune: 1 });
        expect(counts[key]).toBe(1);
    }
});

test('applyWalkStockMask strips bank lawrune under noSpells and teleport jewelry under noJewelry', () => {
    const rawStock = {
        coins: 5000,
        items: { lawrune: 80, airrune: 200, firerune: 50, amulet_of_glory_4: 1, ring_of_dueling_8: 1 },
    };
    const noSpells = applyWalkStockMask(rawStock, { noSpells: true });
    expect(noSpells?.coins).toBe(5000);
    expect(noSpells?.items).toEqual({ airrune: 200, firerune: 50, amulet_of_glory_4: 1, ring_of_dueling_8: 1 });

    const noJewelry = applyWalkStockMask(rawStock, { noJewelry: true });
    expect(noJewelry?.items).toEqual({ lawrune: 80, airrune: 200, firerune: 50 });

    const both = applyWalkStockMask(rawStock, { noSpells: true, noJewelry: true });
    expect(both?.items).toEqual({ airrune: 200, firerune: 50 });

    expect(applyWalkStockMask(rawStock, {})).toBe(rawStock);
    expect(applyWalkStockMask(undefined, { noSpells: true })).toBeUndefined();
});

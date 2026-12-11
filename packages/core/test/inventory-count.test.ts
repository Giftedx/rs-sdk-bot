import { expect, test } from 'bun:test';
import { countById, countWhere, slotsWhere, sumCounts } from '../src/inventory-count';
import { baseId, certId } from '../src/obj-pack';

const LOBSTER = 379, COINS = 995, LAW = 563;
const NOTED_LOBSTER = certId(LOBSTER);

type Row = { id: number; name: string; count: number };
const row = (id: number, count: number, name = `item ${id}`): Row => ({ id, name, count });

// Seeded rows: unstackable items as many rows of count 1, stacks as one row.
function rows(seed: number): Row[] {
    let x = seed;
    const next = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    const out: Row[] = [];
    const n = Math.floor(next() * 28);
    for (let i = 0; i < n; i++) {
        const pick = next();
        out.push(pick < 0.4 ? row(LOBSTER, 1, 'Lobster') : pick < 0.6 ? row(COINS, 1 + Math.floor(next() * 5000), 'Coins')
            : pick < 0.8 ? row(LAW, 1 + Math.floor(next() * 40), 'Law rune') : row(NOTED_LOBSTER, 1 + Math.floor(next() * 300), 'Lobster'));
    }
    return out;
}

test('the old inline sums and the helpers give the same count on inventory rows', () => {
    for (let seed = 1; seed <= 200; seed++) {
        const inv = rows(seed);
        for (const id of [LOBSTER, COINS, LAW, NOTED_LOBSTER, 1]) {
            // rows.filter(i => i.id === id).reduce((n, i) => n + i.count, 0)
            expect(countById(inv, id)).toBe(inv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0));
            // rows.reduce((n, i) => (i.id === id ? n + i.count : n), 0)
            expect(countWhere(inv, i => i.id === id)).toBe(inv.reduce((n, i) => (i.id === id ? n + i.count : n), 0));
        }
        // rows.filter(i => /lobster/i.test(i.name)).reduce(...): a name match takes the noted stack too.
        expect(countWhere(inv, i => /lobster/i.test(i.name))).toBe(inv.filter(i => /lobster/i.test(i.name)).reduce((n, i) => n + i.count, 0));
        expect(sumCounts(inv)).toBe(inv.reduce((n, i) => n + i.count, 0));
        expect(slotsWhere(inv, i => i.id === LOBSTER)).toBe(inv.filter(i => i.id === LOBSTER).length);
    }
});

test('a row with no count counts 1 by default, or 0 when the caller asks, as (count ?? 1) and (count ?? 0) did', () => {
    const kit: { id: number; count?: number }[] = [{ id: LAW, count: 30 }, { id: LOBSTER }, { id: LOBSTER }, { id: LOBSTER, count: 0 }];
    expect(countById(kit, LOBSTER)).toBe(kit.filter(i => i.id === LOBSTER).reduce((n, i) => n + (i.count ?? 1), 0));
    expect(countById(kit, LOBSTER)).toBe(2);
    expect(countById(kit, LOBSTER, { missing: 0 })).toBe(kit.filter(i => i.id === LOBSTER).reduce((n, i) => n + (i.count ?? 0), 0));
    expect(countById(kit, LOBSTER, { missing: 0 })).toBe(0);
    // A count of 0 stays 0: only a missing count takes the default.
    expect(sumCounts([{ count: 0 }])).toBe(0);
    expect(sumCounts(kit)).toBe(32);
    expect(sumCounts(kit, { missing: 0 })).toBe(30);
});

test('an id matches only its own form unless noted folding is asked for', () => {
    expect(NOTED_LOBSTER).not.toBe(LOBSTER);
    const inv = [row(LOBSTER, 1), row(LOBSTER, 1), row(NOTED_LOBSTER, 50), row(LAW, 9)];
    expect(countById(inv, LOBSTER)).toBe(2);
    expect(countById(inv, NOTED_LOBSTER)).toBe(50);
    expect(countById(inv, LOBSTER, { noted: true })).toBe(52);
    expect(countById(inv, NOTED_LOBSTER, { noted: true })).toBe(52);
    expect(countById(inv, [LOBSTER, LAW])).toBe(11);
    expect(countById(inv, [LOBSTER, LAW], { noted: true })).toBe(61);
    // A row's own baseId field wins over the pack table.
    expect(countById([{ id: 1, baseId: LOBSTER, count: 4 }], LOBSTER, { noted: true })).toBe(4);
});

test('noted folding with missing 0 matches the former specialist-supply countById', () => {
    const former = (items: readonly { id: number; baseId?: number; count?: number }[], id: number) => {
        const want = baseId(id);
        let total = 0;
        for (const item of items) if ((item.baseId ?? baseId(item.id)) === want) total += item.count ?? 0;
        return total;
    };
    const kit: { id: number; baseId?: number; count?: number }[] = [
        { id: LOBSTER, count: 3 }, { id: NOTED_LOBSTER, count: 40 }, { id: LOBSTER }, { id: 7, baseId: LOBSTER, count: 2 }, { id: LAW, count: 12 },
    ];
    for (const items of [kit, ...Array.from({ length: 50 }, (_, i) => rows(i + 1))]) {
        for (const id of [LOBSTER, NOTED_LOBSTER, LAW, COINS]) expect(countById(items, id, { noted: true, missing: 0 })).toBe(former(items, id));
    }
});

test('rows that are null, undefined or have no id count 0 for an id', () => {
    expect(countById(undefined, LOBSTER)).toBe(0);
    expect(countWhere(null, () => true)).toBe(0);
    expect(sumCounts(undefined)).toBe(0);
    const payout: { id?: number; name: string; count: number }[] = [{ name: 'Coins', count: 10 }, { id: COINS, name: 'Coins', count: 5 }];
    expect(countById(payout, COINS)).toBe(5);
    expect(countById(payout, [COINS, LAW])).toBe(5);
    expect(countById(payout, COINS, { noted: true })).toBe(5);
    expect(countWhere(payout, p => p.name === 'Coins')).toBe(15);
});

test('absent is the result when there are no rows at all, as the former `rows?.filter(..).reduce(..) ?? NaN` gave', () => {
    // An unobserved bank must not read as an observed count of 0.
    expect(countById(undefined, COINS, { absent: NaN })).toBeNaN();
    expect(countById(null, COINS, { absent: -1, noted: true })).toBe(-1);
    expect(countWhere(undefined, () => true, { absent: NaN })).toBeNaN();
    expect(sumCounts(null, { absent: NaN })).toBeNaN();
    // Observed rows with no match still count 0.
    expect(countById([], COINS, { absent: NaN })).toBe(0);
    expect(countById([{ id: LAW, count: 3 }], COINS, { absent: NaN })).toBe(0);
    expect(sumCounts([], { absent: NaN })).toBe(0);
});

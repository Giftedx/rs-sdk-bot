import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readHoldings, totalItems } from './fleet-stock';

test('fleet-stock sums bank, pack and worn by base item and counts holders', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stock-'));
    try {
        writeFileSync(join(dir, 'ann.json'), JSON.stringify({ name: 'Ann', at: 2, bankAt: 1, bank: [{ id: 995, count: 100 }, { id: 379, count: 10 }], inventory: [{ id: 380, baseId: 379, count: 5 }], equipment: [{ id: 1163, count: 1 }] }));
        writeFileSync(join(dir, 'bob.json'), JSON.stringify({ name: 'Bob', at: 3, bank: [{ id: 379, count: 1 }] }));
        writeFileSync(join(dir, 'bad.json'), '{');
        const holdings = readHoldings([dir]);
        expect(holdings.map(h => h.account)).toEqual(['Ann', 'Bob']);
        expect(holdings[1]!.bankAt).toBeNull();
        const items = totalItems(holdings, { 379: { name: 'Lobster', price: 150 }, 1163: { name: 'Rune full helm', bid: 20000 } });
        expect(items.find(i => i.id === 379)).toMatchObject({ bank: 11, pack: 5, worn: 0, holders: 2, value: 2400 });
        expect(items.find(i => i.id === 1163)).toMatchObject({ worn: 1, value: 20000 });
        expect(items.find(i => i.id === 995)).toMatchObject({ bank: 100, price: 1, value: 100 });
        expect(items[0]!.id).toBe(1163);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fleet-stock keeps the newest row when two status folders name one account', () => {
    const a = mkdtempSync(join(tmpdir(), 'stock-a-')), b = mkdtempSync(join(tmpdir(), 'stock-b-'));
    try {
        writeFileSync(join(a, 'ann.json'), JSON.stringify({ name: 'Ann', at: 5, bank: [{ id: 1, count: 1 }] }));
        writeFileSync(join(b, 'ann.json'), JSON.stringify({ name: 'ann', at: 9, bank: [{ id: 1, count: 7 }] }));
        expect(readHoldings([a, b])[0]!.bank).toEqual([{ id: 1, count: 7 }]);
    } finally { rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }); }
});

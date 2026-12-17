import { expect, test } from 'bun:test';
import { bankSeenRow } from './bench-exec';

test('a bank-seen status row holds the preset bank with names, on the bench server, seen at its write time', () => {
    const row = bankSeenRow('aiobx1', '127.0.0.1:8890', [{ id: 995, count: 200 }, { id: 1351, count: 1 }, { id: 2357, count: 0 }], 1_000);
    // status.ts loads a prior bank only for the same name and server, with bankAt > 0, at >= bankAt and named rows of count > 0.
    expect(row).toEqual({
        name: 'aiobx1', server: '127.0.0.1:8890', at: 1_000, bankAt: 1_000,
        bank: [{ id: 995, name: 'item 995', count: 200 }, { id: 1351, name: 'item 1351', count: 1 }],
    });
});

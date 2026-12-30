import { expect, test } from 'bun:test';
import { freemem } from 'node:os';
import { commitFreeOf, freeCommitGB } from '../src/memory';

test('the free commit is the page file field of the status, not the physical one', () => {
    const view = new DataView(new ArrayBuffer(64));
    view.setBigUint64(16, BigInt(5 * 2 ** 30), true);   // ullAvailPhys
    view.setBigUint64(32, BigInt(17.5 * 2 ** 30), true); // ullAvailPageFile
    expect(commitFreeOf(view)).toBe(17.5);
});

test('this PC gives a plausible value on Windows and null elsewhere', () => {
    const free = freeCommitGB();
    if (process.platform !== 'win32') expect(free).toBeNull();
    else { expect(free!).toBeGreaterThan(0); expect(free!).toBeLessThan(4_096); expect(freemem()).toBeGreaterThan(0); }
});

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    clearShopItemDrained,
    advancePracticeShopWait,
    advancePracticeShops,
    practiceShopSnapshot,
    restorePracticeShops,
    shelfClock,
    shopItemDrainedRemainingMs,
    startPracticeShops,
    writePracticeShops,
    configureShopMemoryFile,
    isShopItemDrained,
    markShopItemDrained,
    resetDrainedShopsForTest,
} from '../src/shop-memory';

const tempDirs: string[] = [];

test('rehearsal shelf handoff is tied to one save and ages on online ticks and confirmed restocks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shop-replay-'));
    tempDirs.push(dir);
    const save = join(dir, 'stage.sav');
    const old = process.env.SIM_LOCKSTEP;
    try {
        delete process.env.SIM_LOCKSTEP;
        expect(() => startPracticeShops({ remaining: {} })).toThrow('lockstep');
        process.env.SIM_LOCKSTEP = '1';
        writeFileSync(save, '');
        restorePracticeShops(save, false);
        markShopItemDrained(587, 229);
        advancePracticeShops(400);
        writeFileSync(save, 'seed 7');
        expect(() => restorePracticeShops(save, false)).toThrow();
        writePracticeShops(save, practiceShopSnapshot());
        startPracticeShops({ remaining: {} });
        expect(isShopItemDrained(587, 229)).toBe(false);
        restorePracticeShops(save, false);
        expect(shopItemDrainedRemainingMs(587, 229)).toBe(599600);
        advancePracticeShopWait(599200);
        expect(isShopItemDrained(587, 229)).toBe(true);
        advancePracticeShops(400);
        expect(isShopItemDrained(587, 229)).toBe(false);
        writeFileSync(save, 'seed 8');
        expect(() => restorePracticeShops(save, true)).toThrow('Invalid practice shop checkpoint');
    } finally {
        if (old === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = old;
    }
});

test('the practice clock of the shelves goes on from save to save by the ticks of the chain, and live it is the wall clock', () => {
    const dir = mkdtempSync(join(tmpdir(), 'shelf-clock-')), save = join(dir, 'row.sav'), old = process.env.SIM_LOCKSTEP;
    tempDirs.push(dir);
    writeFileSync(save, 'row 1');
    const wall = Date.now();
    expect(shelfClock()).toBeGreaterThanOrEqual(wall);
    expect(shelfClock()).toBeLessThan(wall + 60_000);
    try {
        process.env.SIM_LOCKSTEP = '1';
        // The first row starts at the wall clock, so its looks stand after those of an earlier chain on this host.
        startPracticeShops({ remaining: {} });
        const start = shelfClock();
        expect(start).toBeGreaterThanOrEqual(wall);
        for (let tick = 0; tick < 1_000; tick++) advancePracticeShops(400);
        advancePracticeShopWait(200 * 400);
        expect(shelfClock()).toBe(start + 1_200 * 400);
        markShopItemDrained(587, 229);
        writePracticeShops(save, practiceShopSnapshot());
        // The next login is a new process.
        resetDrainedShopsForTest();
        restorePracticeShops(save, false);
        expect(shelfClock()).toBe(start + 1_200 * 400);
        expect(isShopItemDrained(587, 229)).toBe(true);
        // A caller that hands the clock on reads the drained marks on the same clock.
        expect(isShopItemDrained(587, 229, shelfClock() + 599_600)).toBe(true);
        expect(isShopItemDrained(587, 229, shelfClock() + 600_000)).toBe(false);
        expect(() => startPracticeShops({ remaining: {}, clock: -1 })).toThrow('clock');
    } finally {
        if (old === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = old;
    }
});

test('offline lockstep ticks age shop cooldowns only in practice', () => {
    const prior = process.env.SIM_LOCKSTEP;
    try {
        delete process.env.SIM_LOCKSTEP;
        markShopItemDrained(557,1951,1000);
        advancePracticeShopWait(600000,1000);
        expect(isShopItemDrained(557,1951,1000)).toBe(true);
        process.env.SIM_LOCKSTEP = '1';
        advancePracticeShopWait(600000,1000);
        expect(isShopItemDrained(557,1951,1000)).toBe(false);
    } finally {
        if (prior === undefined) delete process.env.SIM_LOCKSTEP; else process.env.SIM_LOCKSTEP = prior;
    }
});

afterEach(() => {
    configureShopMemoryFile(null);
    resetDrainedShopsForTest();
    while (tempDirs.length) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('shop-memory', () => {
    test('tracks drained items with cooldown expiration in memory', () => {
        markShopItemDrained(/magic store owner/i, 566, 1000);
        expect(isShopItemDrained(/magic store owner/i, 566, 1500, 1000)).toBe(true);
        expect(isShopItemDrained(/magic store owner/i, 566, 2000, 1000)).toBe(false);
        markShopItemDrained(/aemad/i, 227, 3000);
        clearShopItemDrained(/aemad/i, 227);
        expect(isShopItemDrained(/aemad/i, 227, 3001)).toBe(false);
    });

    test('persists drained shop state across resets when SHOP_MEMORY_FILE is configured', () => {
        const dir = mkdtempSync(join(tmpdir(), 'shop-memory-test-'));
        tempDirs.push(dir);
        const file = join(dir, 'shop-drained.json');
        configureShopMemoryFile(file);

        const now = Date.now();
        markShopItemDrained(/magic store owner/i, 566, now);
        markShopItemDrained(/^jatix$/i, 221, now);
        clearShopItemDrained(/^jatix$/i, 221);

        resetDrainedShopsForTest();
        expect(isShopItemDrained(/magic store owner/i, 566, now + 1000)).toBe(true);
        expect(isShopItemDrained(/^jatix$/i, 221, now + 1000)).toBe(false);
    });
});

test('a short drained mark ends after its own time and keeps the stored format', () => {
    configureShopMemoryFile(null);
    clearShopItemDrained(557, 1951);
    markShopItemDrained(557, 1951, 10_000, 44_000);
    expect(isShopItemDrained(557, 1951, 10_000 + 43_999)).toBe(true);
    expect(shopItemDrainedRemainingMs(557, 1951, 10_000 + 40_000)).toBe(4_000);
    expect(isShopItemDrained(557, 1951, 10_000 + 44_000)).toBe(false);
    markShopItemDrained(557, 1951, 10_000, 10_000_000);
    expect(shopItemDrainedRemainingMs(557, 1951, 10_000)).toBe(600_000);
});

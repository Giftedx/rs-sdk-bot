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
        expect(() => startPracticeShops({})).toThrow('lockstep');
        process.env.SIM_LOCKSTEP = '1';
        writeFileSync(save, '');
        restorePracticeShops(save, false);
        markShopItemDrained(587, 229);
        advancePracticeShops(400);
        writeFileSync(save, 'seed 7');
        expect(() => restorePracticeShops(save, false)).toThrow();
        writePracticeShops(save, practiceShopSnapshot());
        startPracticeShops({});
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

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    clearShopItemDrained,
    configureShopMemoryFile,
    isShopItemDrained,
    markShopItemDrained,
    resetDrainedShopsForTest,
} from '../src/shop-memory';

const tempDirs: string[] = [];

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

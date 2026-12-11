// Shared drained-shop shelf cooldown memory across live quest and prep workers so depleted shops are not retried in tight loops.
export const DEFAULT_SHOP_DRAINED_COOLDOWN_MS = 600_000;

const drainedShopItems = new Map<string, number>();

function normalizeShopKey(shop: string | number | RegExp): string {
    if (typeof shop === 'number') return String(shop);
    const raw = typeof shop === 'string' ? shop : shop.source;
    return raw
        .replace(/^\^|\$$/g, '')
        .replace(/\\s\*/g, ' ')
        .replace(/[^a-z0-9]+/gi, '_')
        .replace(/^_+|_+$/g, '')
        .toLowerCase();
}

function drainedShopEntryKey(shop: string | number | RegExp, itemId: number): string {
    return `${normalizeShopKey(shop)}:${itemId}`;
}

export function markShopItemDrained(shop: string | number | RegExp, itemId: number, nowMs = Date.now()): void {
    drainedShopItems.set(drainedShopEntryKey(shop, itemId), nowMs);
}

export function clearShopItemDrained(shop: string | number | RegExp, itemId: number): void {
    drainedShopItems.delete(drainedShopEntryKey(shop, itemId));
}

export function isShopItemDrained(
    shop: string | number | RegExp,
    itemId: number,
    nowMs = Date.now(),
    cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
): boolean {
    const key = drainedShopEntryKey(shop, itemId);
    const markedAt = drainedShopItems.get(key);
    if (markedAt === undefined) return false;
    if (nowMs - markedAt >= cooldownMs) {
        drainedShopItems.delete(key);
        return false;
    }
    return true;
}

export function resetDrainedShopsForTest(): void {
    drainedShopItems.clear();
}

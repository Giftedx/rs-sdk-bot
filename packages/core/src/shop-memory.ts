import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Shared drained-shop shelf cooldown memory across live quest and prep workers so depleted shops are not retried in tight loops.
// Persists across process restarts when SHOP_MEMORY_FILE or configureShopMemoryFile is set.
export const DEFAULT_SHOP_DRAINED_COOLDOWN_MS = 600_000;

const drainedShopItems = new Map<string, number>();
let configuredMemoryFile: string | null | undefined;
let loadedFilePath: string | null = null;

function activeMemoryFile(): string | null {
    const raw = configuredMemoryFile !== undefined ? configuredMemoryFile : (process.env.SHOP_MEMORY_FILE ?? null);
    return raw && raw.length > 0 ? raw : null;
}

function loadFromDisk(nowMs: number, cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS): void {
    const file = activeMemoryFile();
    if (!file || loadedFilePath === file) return;
    loadedFilePath = file;
    if (!existsSync(file)) return;
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') return;
        for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'number' && Number.isFinite(v) && nowMs - v < cooldownMs) {
                drainedShopItems.set(k, v);
            }
        }
    } catch { /* ignore unreadable/corrupt cache files */ }
}

function saveToDisk(nowMs: number): void {
    const file = activeMemoryFile();
    if (!file) return;
    try {
        mkdirSync(dirname(file), { recursive: true });
        const out: Record<string, number> = {};
        for (const [k, v] of drainedShopItems) {
            if (nowMs - v < DEFAULT_SHOP_DRAINED_COOLDOWN_MS) out[k] = v;
        }
        const tmp = `${file}.tmp.${process.pid}`;
        writeFileSync(tmp, JSON.stringify(out));
        renameSync(tmp, file);
    } catch { /* disk persistence is advisory */ }
}

export function configureShopMemoryFile(path: string | null | undefined): void {
    configuredMemoryFile = path ?? null;
    loadedFilePath = null;
}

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
    loadFromDisk(nowMs);
    drainedShopItems.set(drainedShopEntryKey(shop, itemId), nowMs);
    saveToDisk(nowMs);
}

export function clearShopItemDrained(shop: string | number | RegExp, itemId: number): void {
    const nowMs = Date.now();
    loadFromDisk(nowMs);
    drainedShopItems.delete(drainedShopEntryKey(shop, itemId));
    saveToDisk(nowMs);
}

export function isShopItemDrained(
    shop: string | number | RegExp,
    itemId: number,
    nowMs = Date.now(),
    cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
): boolean {
    loadFromDisk(nowMs, cooldownMs);
    const key = drainedShopEntryKey(shop, itemId);
    const markedAt = drainedShopItems.get(key);
    if (markedAt === undefined) return false;
    if (nowMs - markedAt >= cooldownMs) {
        drainedShopItems.delete(key);
        saveToDisk(nowMs);
        return false;
    }
    return true;
}

/** The time left on a drained mark, in ms; 0 when the shelf is not marked drained or the mark has expired. */
export function shopItemDrainedRemainingMs(
    shop: string | number | RegExp,
    itemId: number,
    nowMs = Date.now(),
    cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
): number {
    if (!isShopItemDrained(shop, itemId, nowMs, cooldownMs)) return 0;
    return Math.max(0, cooldownMs - (nowMs - drainedShopItems.get(drainedShopEntryKey(shop, itemId))!));
}

// Only the parked practice world skips wall time. Advance the shelf marks by its confirmed offline interval.
export function advancePracticeShopWait(elapsedMs: number, now = Date.now()): void {
    if (process.env.SIM_LOCKSTEP !== '1' || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return;
    loadFromDisk(now);
    for (const [key, marked] of drainedShopItems) drainedShopItems.set(key, marked - elapsedMs);
    saveToDisk(now);
}

export function resetDrainedShopsForTest(): void {
    drainedShopItems.clear();
    loadedFilePath = null;
}

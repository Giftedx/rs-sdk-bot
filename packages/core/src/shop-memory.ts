import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';

// Shared drained-shop shelf cooldown memory across live quest and prep workers so depleted shops are not retried in tight loops.
// Persists across process restarts when SHOP_MEMORY_FILE or configureShopMemoryFile is set.
export const DEFAULT_SHOP_DRAINED_COOLDOWN_MS = 600_000;

const drainedShopItems = new Map<string, number>();
let configuredMemoryFile: string | null | undefined;
let loadedFilePath: string | null = null;
let practiceMs: number | undefined;
const shopNow = () => practiceMs ?? Date.now();

/** A lockstep replay inherits only the remaining cooldowns in its own save. */
export function startPracticeShops(remaining: Record<string, number>): void {
    if (process.env.SIM_LOCKSTEP !== '1') throw Error('Shop replay requires lockstep');
    configureShopMemoryFile(null);
    drainedShopItems.clear();
    practiceMs = 0;
    for (const [key, ms] of Object.entries(remaining)) {
        if (!Number.isSafeInteger(ms) || ms <= 0 || ms > DEFAULT_SHOP_DRAINED_COOLDOWN_MS) throw Error('Invalid shop cooldown');
        drainedShopItems.set(key, ms - DEFAULT_SHOP_DRAINED_COOLDOWN_MS);
    }
}

export function advancePracticeShops(elapsedMs: number): void {
    if (practiceMs !== undefined && Number.isSafeInteger(elapsedMs) && elapsedMs > 0) practiceMs += elapsedMs;
}

export function practiceShopSnapshot(): Record<string, number> {
    if (practiceMs === undefined) throw Error('Shop replay has not started');
    const remaining: Record<string, number> = {};
    for (const [key, marked] of drainedShopItems) {
        const ms = DEFAULT_SHOP_DRAINED_COOLDOWN_MS - (practiceMs - marked);
        if (ms > 0) remaining[key] = ms;
    }
    return remaining;
}

/** Store durations beside the exact save. Never use host wall time to age a paused world. */
export function writePracticeShops(save: string, remaining: Record<string, number>): void {
    const sha256 = createHash('sha256').update(readFileSync(save)).digest('hex');
    writeFileSync(save + '.shops.json', JSON.stringify({ sha256, remaining }));
}

export function restorePracticeShops(save: string, allowLegacyProbe: boolean): void {
    const bytes = readFileSync(save);
    if (!bytes.length) return startPracticeShops({});
    const file = save + '.shops.json';
    if (!existsSync(file) && allowLegacyProbe) {
        console.log('IRONMAN_SHOPS_LEGACY isolated probe has no shop checkpoint');
        return startPracticeShops({});
    }
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data?.sha256 !== createHash('sha256').update(bytes).digest('hex') ||
        !data.remaining || typeof data.remaining !== 'object' || Array.isArray(data.remaining)) {
        throw Error('Invalid practice shop checkpoint');
    }
    startPracticeShops(data.remaining);
}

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

/**
 * Marks a shelf drained for `forMs` (at most the default cooldown). A shorter mark is stored as an older mark time, so
 * the store, its file and practice checkpoints keep one format.
 */
export function markShopItemDrained(shop: string | number | RegExp, itemId: number, nowMs = shopNow(), forMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS): void {
    loadFromDisk(nowMs);
    const ms = Math.min(DEFAULT_SHOP_DRAINED_COOLDOWN_MS, Math.max(1, Math.round(forMs)));
    drainedShopItems.set(drainedShopEntryKey(shop, itemId), nowMs - (DEFAULT_SHOP_DRAINED_COOLDOWN_MS - ms));
    saveToDisk(nowMs);
}

export function clearShopItemDrained(shop: string | number | RegExp, itemId: number): void {
    const nowMs = shopNow();
    loadFromDisk(nowMs);
    drainedShopItems.delete(drainedShopEntryKey(shop, itemId));
    saveToDisk(nowMs);
}

export function isShopItemDrained(
    shop: string | number | RegExp,
    itemId: number,
    nowMs = shopNow(),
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
    nowMs = shopNow(),
    cooldownMs = DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
): number {
    if (!isShopItemDrained(shop, itemId, nowMs, cooldownMs)) return 0;
    return Math.max(0, cooldownMs - (nowMs - drainedShopItems.get(drainedShopEntryKey(shop, itemId))!));
}

// Only the parked practice world skips wall time. Advance the shelf marks by its confirmed offline interval.
export function advancePracticeShopWait(elapsedMs: number, now = Date.now()): void {
    if (process.env.SIM_LOCKSTEP !== '1' || !Number.isFinite(elapsedMs) || elapsedMs <= 0) return;
    if (practiceMs !== undefined) return advancePracticeShops(elapsedMs);
    loadFromDisk(now);
    for (const [key, marked] of drainedShopItems) drainedShopItems.set(key, marked - elapsedMs);
    saveToDisk(now);
}

export function resetDrainedShopsForTest(): void {
    practiceMs = undefined;
    drainedShopItems.clear();
    loadedFilePath = null;
}

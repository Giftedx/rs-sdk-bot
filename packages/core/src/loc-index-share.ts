import { closeSync, existsSync, fstatSync, openSync, readSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');

const MAGIC = 0x4c4f4331; // 'LOC1'
const INDEX_FORMAT_VERSION = 2;
const LAYER_COUNT = 4;
const SECTION_COUNT = LAYER_COUNT + 1;
const FLAGS_SECTION = LAYER_COUNT;
const PAGE_ENTRIES = 1024;
const CHUNK_PAGES = 16;
const MAX_CACHED_PAGES = 512;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

interface PagedSection {
    count: number;
    keysOffset: number;
    valuesOffset: number;
    firstKeys: Int32Array;
}

interface PageData {
    keys: Int32Array;
    values: Int32Array;
}

export interface LocIndexLike {
    readonly size: number;
    lookup(layer: number, level: number, worldX: number, worldZ: number): number;
    mapFlags(level: number, worldX: number, worldZ: number): number;
}

function packKey(level: number, x: number, z: number): number {
    return ((level & 0x3) << 28) | ((x & 0x3fff) << 14) | (z & 0x3fff);
}

function readExact(fd: number, dst: Uint8Array, length: number, position: number): boolean {
    let done = 0;
    while (done < length) {
        const n = readSync(fd, dst, done, length - done, position + done);
        if (n <= 0) return false;
        done += n;
    }
    return true;
}

function readPageFromFd(fd: number, sec: PagedSection, pageIdx: number): PageData {
    const startEntry = pageIdx * PAGE_ENTRIES;
    const entryCount = Math.min(PAGE_ENTRIES, sec.count - startEntry);
    const byteLen = entryCount * 4;
    const ab = new ArrayBuffer(byteLen * 2);
    const keysBytes = new Uint8Array(ab, 0, byteLen);
    const valuesBytes = new Uint8Array(ab, byteLen, byteLen);
    if (!readExact(fd, keysBytes, byteLen, sec.keysOffset + startEntry * 4)
        || !readExact(fd, valuesBytes, byteLen, sec.valuesOffset + startEntry * 4)) {
        throw new Error(`locindex short read at page ${pageIdx}`);
    }
    if (IS_LITTLE_ENDIAN) {
        return {
            keys: new Int32Array(ab, 0, entryCount),
            values: new Int32Array(ab, byteLen, entryCount),
        };
    }
    const view = new DataView(ab);
    const keys = new Int32Array(entryCount);
    const values = new Int32Array(entryCount);
    for (let i = 0; i < entryCount; i++) {
        keys[i] = view.getInt32(i * 4, true);
        values[i] = view.getInt32(byteLen + i * 4, true);
    }
    return { keys, values };
}

function readPage(path: string, sec: PagedSection, pageIdx: number): PageData {
    const fd = openSync(path, 'r');
    try {
        return readPageFromFd(fd, sec, pageIdx);
    } finally {
        closeSync(fd);
    }
}

/**
 * Opens an existing `locindex-<crc>.bin` cache file as a paged on-disk LocIndex.
 * Keeps only a ~7 KB first-key page directory plus a bounded LRU of 64 pages (<= 512 KiB)
 * instead of reading and copying the full 14 MB world index into JS heap.
 */
export function openPagedLocIndex(path: string, proto?: object, maxPages = MAX_CACHED_PAGES): LocIndexLike | null {
    if (!existsSync(path)) return null;
    let fd: number;
    try { fd = openSync(path, 'r'); } catch { return null; }
    try {
        const fileSize = fstatSync(fd).size;
        if (fileSize < 8 + SECTION_COUNT * 4) return null;
        const header = new Uint8Array(8);
        if (!readExact(fd, header, 8, 0)) return null;
        const hView = new DataView(header.buffer);
        if (hView.getUint32(0, true) !== MAGIC || hView.getUint32(4, true) !== INDEX_FORMAT_VERSION) return null;

        const countBuf = new Uint8Array(4);
        const countView = new DataView(countBuf.buffer);
        const chunkBuf = new Uint8Array(CHUNK_PAGES * PAGE_ENTRIES * 4);
        const chunkView = new DataView(chunkBuf.buffer);
        const sections: PagedSection[] = [];
        let totalSize = 0;
        let offset = 8;

        for (let s = 0; s < SECTION_COUNT; s++) {
            if (offset + 4 > fileSize || !readExact(fd, countBuf, 4, offset)) return null;
            const count = countView.getUint32(0, true);
            offset += 4;
            const keysOffset = offset;
            const valuesOffset = keysOffset + count * 4;
            const endOffset = valuesOffset + count * 4;
            if (endOffset > fileSize) return null;

            const pageCount = Math.ceil(count / PAGE_ENTRIES);
            const firstKeys = new Int32Array(pageCount);
            for (let p = 0; p < pageCount; p += CHUNK_PAGES) {
                const pagesHere = Math.min(CHUNK_PAGES, pageCount - p);
                const entriesHere = Math.min(pagesHere * PAGE_ENTRIES, count - p * PAGE_ENTRIES);
                if (!readExact(fd, chunkBuf, entriesHere * 4, keysOffset + p * PAGE_ENTRIES * 4)) return null;
                for (let j = 0; j < pagesHere; j++) {
                    firstKeys[p + j] = chunkView.getInt32(j * PAGE_ENTRIES * 4, true);
                }
            }
            sections.push({ count, keysOffset, valuesOffset, firstKeys });
            totalSize += count;
            offset = endOffset;
        }
        if (offset !== fileSize) return null;

        const pageCap = Math.max(1, maxPages);
        const slotKeys = new Int32Array(pageCap);
        slotKeys.fill(-1);
        const slotPages: (PageData | undefined)[] = new Array(pageCap);
        const slotRef = new Uint8Array(pageCap);
        const keyToSlot = new Map<number, number>();
        let slotCount = 0;
        let clockHand = 0;

        const secCount = Math.max(SECTION_COUNT, sections.length);
        const hotPageIdx = new Int32Array(secCount);
        hotPageIdx.fill(-1);
        const hotPage: (PageData | undefined)[] = new Array(secCount);
        const hotSlot = new Int32Array(secCount);
        hotSlot.fill(-1);
        const hotLastIdx = new Int32Array(secCount);
        hotLastIdx.fill(-1);

        const getSlot = (section: number, sec: PagedSection, pageIdx: number, openBatchFd?: () => number): number => {
            const cacheKey = (section << 20) | pageIdx;
            const existing = keyToSlot.get(cacheKey);
            if (existing !== undefined) {
                slotRef[existing] = 1;
                return existing;
            }
            const loaded = openBatchFd ? readPageFromFd(openBatchFd(), sec, pageIdx) : readPage(path, sec, pageIdx);
            if (slotCount < pageCap) {
                const slot = slotCount++;
                slotKeys[slot] = cacheKey;
                slotPages[slot] = loaded;
                slotRef[slot] = 1;
                keyToSlot.set(cacheKey, slot);
                return slot;
            }
            while (slotRef[clockHand] !== 0) {
                slotRef[clockHand] = 0;
                clockHand++;
                if (clockHand >= pageCap) clockHand = 0;
            }
            const evictSlot = clockHand;
            clockHand++;
            if (clockHand >= pageCap) clockHand = 0;
            const evictedKey = slotKeys[evictSlot]!;
            if (evictedKey >= 0) {
                keyToSlot.delete(evictedKey);
                const evictedSec = evictedKey >>> 20;
                if (evictedSec < secCount && hotSlot[evictedSec] === evictSlot) {
                    hotPageIdx[evictedSec] = -1;
                    hotPage[evictedSec] = undefined;
                    hotSlot[evictedSec] = -1;
                    hotLastIdx[evictedSec] = -1;
                }
            }
            slotKeys[evictSlot] = cacheKey;
            slotPages[evictSlot] = loaded;
            slotRef[evictSlot] = 1;
            keyToSlot.set(cacheKey, evictSlot);
            return evictSlot;
        };

        const lookupSection = (section: number, level: number, worldX: number, worldZ: number): number => {
            const sec = sections[section];
            if (!sec || sec.count === 0) return 0;
            const key = packKey(level, worldX, worldZ);
            const firstKeys = sec.firstKeys;
            const pageCount = firstKeys.length;
            if (key < firstKeys[0]!) return 0;

            let pageIdx = hotPageIdx[section]!;
            let page: PageData;
            if (
                pageIdx >= 0 &&
                pageIdx < pageCount &&
                firstKeys[pageIdx]! <= key &&
                (pageIdx + 1 >= pageCount || key < firstKeys[pageIdx + 1]!)
            ) {
                slotRef[hotSlot[section]!] = 1;
                page = hotPage[section]!;
            } else {
                let lo = 0;
                let hi = pageCount - 1;
                while (lo < hi) {
                    const mid = (lo + hi + 1) >>> 1;
                    if (firstKeys[mid]! <= key) lo = mid;
                    else hi = mid - 1;
                }
                pageIdx = lo;
                const slot = getSlot(section, sec, pageIdx);
                page = slotPages[slot]!;
                hotPageIdx[section] = pageIdx;
                hotPage[section] = page;
                hotSlot[section] = slot;
                hotLastIdx[section] = -1;
            }

            const pageKeys = page.keys;
            const pageValues = page.values;
            const n = pageKeys.length;
            let pLo = 0;
            let pHi = n - 1;
            const lastIdx = hotLastIdx[section]!;
            if (lastIdx >= 0 && lastIdx < n) {
                const k0 = pageKeys[lastIdx]!;
                if (k0 === key) return pageValues[lastIdx]!;
                if (key > k0) {
                    const nextIdx = lastIdx + 1;
                    if (nextIdx >= n) return 0;
                    const k1 = pageKeys[nextIdx]!;
                    if (k1 === key) {
                        hotLastIdx[section] = nextIdx;
                        return pageValues[nextIdx]!;
                    }
                    if (key < k1) return 0;
                    pLo = lastIdx + 2;
                } else {
                    if (lastIdx === 0) return 0;
                    const prevIdx = lastIdx - 1;
                    const km1 = pageKeys[prevIdx]!;
                    if (km1 === key) {
                        hotLastIdx[section] = prevIdx;
                        return pageValues[prevIdx]!;
                    }
                    if (key > km1) return 0;
                    pHi = lastIdx - 2;
                }
            }

            while (pLo <= pHi) {
                const mid = (pLo + pHi) >>> 1;
                const probe = pageKeys[mid]!;
                if (probe === key) {
                    hotLastIdx[section] = mid;
                    return pageValues[mid]!;
                }
                if (probe < key) pLo = mid + 1;
                else pHi = mid - 1;
            }
            hotLastIdx[section] = pHi >= 0 ? pHi : 0;
            return 0;
        };

        const CHUNK_CACHE_MAX = 256;
        const chunkCache = new Map<number, Int32Array | null>();
        const getChunk = (layer: number, level: number, cx: number, cz: number): Int32Array | null => {
            const sec = sections[layer];
            if (!sec || sec.count === 0) return null;
            const l = level & 0x3;
            const cxi = cx & 0xff;
            const czi = cz & 0xff;
            const ck = (layer << 18) | (l << 16) | (cxi << 8) | czi;
            const cached = chunkCache.get(ck);
            if (cached !== undefined) {
                chunkCache.delete(ck);
                chunkCache.set(ck, cached);
                return cached;
            }

            const firstKeys = sec.firstKeys;
            const pageCount = firstKeys.length;
            const xBase = cxi << 6;
            const zStart = czi << 6;
            const levelBits = l << 28;
            const chunkMin = levelBits | (xBase << 14) | zStart;
            const chunkMax = levelBits | ((xBase | 63) << 14) | (zStart + 63);
            let grid: Int32Array | null = null;
            let batchFd: number | null = null;
            const ensureBatchFd = () => {
                if (batchFd === null) batchFd = openSync(path, 'r');
                return batchFd;
            };

            try {
                if (chunkMax >= firstKeys[0]!) {
                    let pageIdx = 0;
                    if (chunkMin >= firstKeys[0]!) {
                        let lo = 0;
                        let hi = pageCount - 1;
                        while (lo < hi) {
                            const mid = (lo + hi + 1) >>> 1;
                            if (firstKeys[mid]! <= chunkMin) lo = mid;
                            else hi = mid - 1;
                        }
                        pageIdx = lo;
                    }
                    let page = slotPages[getSlot(layer, sec, pageIdx, ensureBatchFd)]!;
                    let idx = 0;
                    for (let lx = 0; lx < 64 && pageIdx < pageCount; lx++) {
                        const xShift = levelBits | ((xBase | lx) << 14);
                        const kMin = xShift | zStart;
                        const kMax = xShift | (zStart + 63);
                        if (kMax < firstKeys[pageIdx]!) continue;
                        if (pageIdx + 1 < pageCount && firstKeys[pageIdx + 1]! <= kMin) {
                            let lo = pageIdx + 1;
                            let hi = pageCount - 1;
                            while (lo < hi) {
                                const mid = (lo + hi + 1) >>> 1;
                                if (firstKeys[mid]! <= kMin) lo = mid;
                                else hi = mid - 1;
                            }
                            pageIdx = lo;
                            page = slotPages[getSlot(layer, sec, pageIdx, ensureBatchFd)]!;
                            idx = 0;
                        }
                        let keys = page.keys;
                        let vals = page.values;
                        let n = keys.length;
                        if (idx < n && keys[idx]! < kMin) {
                            let a = idx;
                            let b = n - 1;
                            while (a <= b) {
                                const m = (a + b) >>> 1;
                                if (keys[m]! < kMin) a = m + 1;
                                else b = m - 1;
                            }
                            idx = a;
                        }
                        while (pageIdx < pageCount) {
                            if (idx >= n) {
                                if (pageIdx + 1 >= pageCount || firstKeys[pageIdx + 1]! > kMax) break;
                                pageIdx++;
                                page = slotPages[getSlot(layer, sec, pageIdx, ensureBatchFd)]!;
                                keys = page.keys;
                                vals = page.values;
                                n = keys.length;
                                idx = 0;
                                continue;
                            }
                            const k = keys[idx]!;
                            if (k > kMax) break;
                            if (k >= kMin) {
                                grid ??= new Int32Array(4096);
                                grid[(lx << 6) | (k & 63)] = vals[idx]!;
                            }
                            idx++;
                        }
                    }
                }
            } finally {
                if (batchFd !== null) closeSync(batchFd);
            }

            if (chunkCache.size >= CHUNK_CACHE_MAX) {
                const oldest = chunkCache.keys().next().value;
                if (oldest !== undefined) chunkCache.delete(oldest);
            }
            chunkCache.set(ck, grid);
            return grid;
        };

        const instance = (proto ? Object.create(proto) : {}) as Record<string, unknown>;
        Object.defineProperty(instance, 'size', { get: () => totalSize, enumerable: true, configurable: true });
        instance.lookup = (layer: number, level: number, worldX: number, worldZ: number) => lookupSection(layer, level, worldX, worldZ);
        instance.mapFlags = (level: number, worldX: number, worldZ: number) => lookupSection(FLAGS_SECTION, level, worldX, worldZ);
        instance._hasChunks = true;
        instance.getChunk = getChunk;
        return instance as unknown as LocIndexLike;
    } catch {
        return null;
    } finally {
        closeSync(fd);
    }
}

/**
 * Runs the SDK build (LocIndex.load) with a private cache folder, then renames its file to `cachePath`. The SDK writes
 * its cache in place (LocIndex.writeCache: Bun.write truncates, then writes). A paged index reopens the file by path for
 * each page, so an in-place write by another process that builds the same index truncates the file under it and its
 * next page read fails with `locindex short read`. A rename swaps the whole file at once, and the old and new files hold
 * the same bytes for the same versionlist CRC.
 */
export async function buildLocIndexAtomically(
    build: (opts: { cacheDir: string; versionlistCrc: number }) => unknown,
    opts: { cacheDir: string; versionlistCrc: number },
    cachePath: string,
): Promise<unknown> {
    const tmpDir = join(opts.cacheDir, `.locindex-build-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    try {
        const built = await build({ ...opts, cacheDir: tmpDir });
        const tmpFile = join(tmpDir, `locindex-${opts.versionlistCrc >>> 0}.bin`);
        if (existsSync(tmpFile)) {
            // A failed rename (a Windows reader holds the old file) leaves the old file, which has the same bytes.
            try { renameSync(tmpFile, cachePath); } catch { /* the caller falls back to the built index */ }
        }
        return built;
    } finally {
        rmSync(tmpDir, { recursive: true, force: true });
    }
}

// The web client builds a world loc index (14 to 31 MB, read only; LocIndex.ts says it is meant to be shared) for
// each session start and each reconnect (lite/session.ts calls LocIndex.load at both). This keeps one paged index
// per cache path and versionlist CRC in the process: sessions share it, a reconnect does not build a second copy,
// and reading on-demand pages avoids retaining the full 14 MB world array in RAM. Only the newest key stays, so a
// game update does not keep the old index. The SDK file is unchanged; this wraps its static `load` once per process.
export async function shareLocIndex(): Promise<void> {
    const mod: any = await import(join(repoRoot, 'vendor', 'rs-sdk', 'server', 'webclient', 'src', 'lite', 'world', 'LocIndex.ts'));
    const L = mod.LocIndex;
    if (L.__hostShared) return;
    const orig = L.load.bind(L);
    const memo = new Map<string, Promise<unknown>>();
    L.load = (opts: { cacheDir: string; versionlistCrc: number }) => {
        const crc = opts.versionlistCrc >>> 0;
        const k = `${opts.cacheDir}|${crc}`;
        const hit = memo.get(k);
        if (hit) return hit;
        const cachePath = `${opts.cacheDir}/locindex-${crc}.bin`;
        const paged = openPagedLocIndex(cachePath, L.prototype);
        const p: Promise<unknown> = paged
            ? Promise.resolve(paged)
            : buildLocIndexAtomically(orig, opts, cachePath).then((built: unknown) => openPagedLocIndex(cachePath, L.prototype) ?? built);
        for (const other of [...memo.keys()]) memo.delete(other);
        memo.set(k, p);
        p.catch(() => { if (memo.get(k) === p) memo.delete(k); });
        return p;
    };
    L.__hostShared = true;
}

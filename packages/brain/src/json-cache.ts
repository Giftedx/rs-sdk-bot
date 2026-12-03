// Stat-validated in-memory JSON cache for large static/generated knowledge tables.
// Every lookup checks size + mtimeMs via statSync so on-disk updates invalidate immediately.
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

interface CachedJsonEntry {
    readonly stamp: string;
    readonly value: unknown;
}

// A Brain cycle reads each account status file (183 in two status folders on the local side) besides the tables.
// A limit below the files of one cycle evicts each entry before its next read, so no read hits.
export const MAX_CACHE_ENTRIES = 1024;
const jsonCache = new Map<string, CachedJsonEntry>();

export function fileStatStamp(filePath: string): string {
    try {
        const st = statSync(filePath);
        return `${st.size}:${st.mtimeMs}`;
    } catch {
        return 'missing';
    }
}

export function readJsonStatCached<T>(filePath: string): T | null {
    const resolved = resolve(filePath);
    const stamp = fileStatStamp(resolved);
    if (stamp === 'missing') {
        jsonCache.delete(resolved);
        return null;
    }
    const hit = jsonCache.get(resolved);
    if (hit && hit.stamp === stamp) {
        // The most recently read entry goes last, so the limit evicts the least recently read one.
        jsonCache.delete(resolved);
        jsonCache.set(resolved, hit);
        return hit.value as T;
    }
    try {
        const value = JSON.parse(readFileSync(resolved, 'utf8')) as T;
        jsonCache.delete(resolved);
        if (jsonCache.size >= MAX_CACHE_ENTRIES) {
            const oldestKey = jsonCache.keys().next().value;
            if (oldestKey !== undefined) jsonCache.delete(oldestKey);
        }
        jsonCache.set(resolved, { stamp, value });
        return value;
    } catch {
        jsonCache.delete(resolved);
        return null;
    }
}

export function readJsonOnce<T>(filePath: string): T | null {
    try {
        return JSON.parse(readFileSync(resolve(filePath), 'utf8')) as T;
    } catch {
        return null;
    }
}

export function clearBrainJsonCache(): void {
    jsonCache.clear();
}

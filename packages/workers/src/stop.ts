// Shared worker stop-file and session-disconnect checks across WorkerModule families.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRelogPending, latestSession } from '../../core/src/bot/relog-chain';
import type { SessionCore } from './contracts';

export const STOP_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const DIR_CACHE_TTL_MS = 350;
const STABLE_MTIME_AGE_MS = 100;
const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';
type DirCacheEntry = { checkedAt: number; mtimeMs: number; ctimeMs: number; files: ReadonlySet<string>; lowerFiles: ReadonlySet<string> };
const dirCache = new Map<string, DirCacheEntry>();

export function clearStopFileCache(): void {
    dirCache.clear();
}

function cachedExistsSync(target: string): boolean {
    const dir = resolve(dirname(target));
    const file = basename(target);
    const now = Date.now();
    const cached = dirCache.get(dir);
    try {
        const st = statSync(dir);
        if (now - st.mtimeMs < STABLE_MTIME_AGE_MS) {
            dirCache.delete(dir);
            return existsSync(target);
        }
        if (cached && cached.mtimeMs === st.mtimeMs && cached.ctimeMs === st.ctimeMs && now - cached.checkedAt < DIR_CACHE_TTL_MS) {
            return CASE_INSENSITIVE_FS ? cached.lowerFiles.has(file.toLowerCase()) : cached.files.has(file);
        }
        const entries = readdirSync(dir);
        const files = new Set(entries);
        const lowerFiles = CASE_INSENSITIVE_FS ? new Set(entries.map(e => e.toLowerCase())) : files;
        dirCache.set(dir, { checkedAt: now, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, files, lowerFiles });
        return CASE_INSENSITIVE_FS ? lowerFiles.has(file.toLowerCase()) : files.has(file);
    } catch {
        dirCache.delete(dir);
        return false;
    }
}

function checkCandidate(
    rel: string,
    exists: (path: string) => boolean,
    checkRepoRoot: boolean,
): boolean {
    const check = exists === existsSync ? cachedExistsSync : exists;
    if (check(rel)) return true;
    if (checkRepoRoot && !rel.startsWith('/') && !(rel.length >= 3 && rel.charCodeAt(1) === 58 && (rel.charCodeAt(2) === 92 || rel.charCodeAt(2) === 47))) {
        if (check(join(STOP_REPO_ROOT, rel))) return true;
    }
    return false;
}

/**
 * Checks whether any stop marker exists for the given account, relative to cwd or repo root.
 * Preserves custom `exists` stubs for unit tests while avoiding cwd misses across worktrees.
 */
export function isStopFilePresent(
    account: string | undefined,
    extraFiles: readonly string[] = [],
    exists: (path: string) => boolean = existsSync,
    role: string | undefined = process.env.STOP_FILE,
): boolean {
    const checkRepoRoot = exists === existsSync && resolve('.') !== STOP_REPO_ROOT;
    if (checkCandidate('.practice/stop-all', exists, checkRepoRoot)) return true;
    const trimmed = account?.trim();
    if (trimmed) {
        if (checkCandidate(`.practice/stop-${trimmed}`, exists, checkRepoRoot)) return true;
        const lower = trimmed.toLowerCase();
        if (lower !== trimmed && checkCandidate(`.practice/stop-${lower}`, exists, checkRepoRoot)) return true;
    }
    for (let i = 0; i < extraFiles.length; i++) {
        const extra = extraFiles[i];
        if (extra && checkCandidate(extra, exists, checkRepoRoot)) return true;
    }
    if (role && checkCandidate(role, exists, checkRepoRoot)) return true;
    return false;
}

export interface WorkerStopWatch {
    readonly isStopped: () => boolean;
    readonly hasEnded: () => boolean;
}

/**
 * Combines `session.ended`, caller-supplied `cfgStop()`, and `.practice/stop-*` files into one sticky check.
 * A relog (core bot/relog.ts) ends a session on purpose: the watch then follows the new session, and only the end
 * of the latest session outside a relog stops the worker.
 */
export function watchWorkerStop(
    session: Pick<SessionCore, 'name' | 'ended'> | null | undefined,
    cfgStop?: () => boolean,
    extraFiles: readonly string[] = [],
): WorkerStopWatch {
    let ended = false;
    const endedSessions = new WeakSet<object>();
    const watch = (s: Pick<SessionCore, 'ended'>) => {
        void s.ended?.then(() => {
            endedSessions.add(s);
        });
    };
    let watched = session ?? undefined;
    if (watched) watch(watched);
    const hasEnded = (): boolean => {
        if (ended || !session) return ended;
        const cur = latestSession(session as SessionCore);
        if (cur !== watched) {
            watched = cur;
            watch(cur);
        }
        if (endedSessions.has(cur) && !isRelogPending(cur)) ended = true;
        return ended;
    };
    const isStopped = (): boolean => hasEnded() || Boolean(cfgStop?.()) || isStopFilePresent(session?.name, extraFiles);
    return {
        isStopped,
        hasEnded,
    };
}

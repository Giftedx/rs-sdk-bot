// Release digest hashing, stamp-checked memory/disk caches, and entry revision computation.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { writeAtomicFile } from '../atomic-file';
import { RELEASE_DIGEST_VERSION, releaseFileDigest } from '../release-digest';
import { releaseFiles } from './closure';
import { codeFile, kind, launchEntries, posix, root, ts, tsVersion, workerLaunchers, type ReleaseMemo } from './paths';

// The digest of each file is the digest of its program, not of its bytes (release-digest.ts): a comment, layout or
// line-ending edit keeps a release, and a Windows and a Linux checkout of one commit give one release.
// The digests are kept on disk under the hash of the file's bytes, so only a changed file is parsed again.
const digestStore = (base: string) => join(base, '.practice', 'cache', 'release', 'digests.json');
const digestStoreVersion = () => RELEASE_DIGEST_VERSION + ':typescript-' + tsVersion();
// Process-wide content-addressed digest cache keyed strictly by (digestStoreVersion, sha256(bytes) + extname(p)).
// Pure function of file bytes + extension + TS version, so verifying two checkouts (e.g. source vs scratch copy)
// never parses the same 438 TypeScript files twice when digests.json is absent. Cleared by forgetReleaseMemory().
const memoryDigests = new Map<string, string>();
let memoryDigestsVersion = '';
function revisionOf(base: string, files: readonly string[], memo: ReleaseMemo): string {
    const hash = createHash('sha256');
    const ver = digestStoreVersion();
    if (memoryDigestsVersion !== ver) {
        memoryDigests.clear();
        memoryDigestsVersion = ver;
    }
    let kept = memo.get('digests') as Record<string, string> | undefined, added = false;
    if (!kept) {
        kept = {};
        try { const disk = JSON.parse(readFileSync(digestStore(base), 'utf8')); if (disk?.version === ver && disk.digests && typeof disk.digests === 'object') kept = disk.digests as Record<string, string>; } catch { /* no store yet */ }
        memo.set('digests', kept);
    }
    for (const p of files) {
        const key = 'd:' + p; let digest = memo.get(key) as string | undefined;
        if (!digest) {
            let raw = memo.get('raw:' + p) as string | undefined;
            let bytes: Buffer | undefined;
            if (!raw) {
                bytes = readFileSync(join(base, p));
                raw = createHash('sha256').update(bytes).digest('hex') + extname(p);
            }
            digest = kept[raw] ?? memoryDigests.get(raw);
            if (!digest) {
                bytes ??= readFileSync(join(base, p));
                digest = releaseFileDigest(p, bytes, ts);
                added = true;
            } else if (kept[raw] === undefined) {
                added = true;
            }
            kept[raw] = digest;
            memoryDigests.set(raw, digest);
            memo.set(key, digest);
        }
        hash.update(p + '\0' + digest + '\0');
    }
    if (added) try { writeAtomicFile(digestStore(base), JSON.stringify({ version: ver, digests: kept }), { ensureDir: true }); } catch { /* the store is optional */ }
    return hash.digest('hex');
}
export function releaseRevision(entries: readonly string[], base = root, memo: ReleaseMemo = new Map()): string {
    return revisionOf(base, releaseFiles(entries, base, memo), memo);
}
// The job script and every job argument that names a repository code file (a chain job's step scripts).
export function workerEntries(script: string, args: readonly unknown[] = [], base = root): string[] {
    const named = args.flatMap(a => String(a).split(/\s+/)).filter(t => codeFile.test(t) && !t.includes(',') && kind(base, posix(t)) === 'file');
    return [...new Set([script, ...named].map(posix))];
}
export function capabilityRevision(entries: readonly string[], base = root, memo: ReleaseMemo = new Map()): string {
    if (!entries.length) throw Error('no worker progress: capability release needs an entry');
    return releaseRevision([...entries, ...workerLaunchers], base, memo);
}
export function launchRevision(base = root, memo: ReleaseMemo = new Map()): string { return releaseRevision(launchEntries, base, memo); }
// WORKER_ENTRY holds a worker's entries, comma-separated; none means the launch release.
export function releaseEntries(value: unknown): string[] { return typeof value === 'string' ? value.split(',').filter(Boolean) : []; }

// Each release file's size and modification time and each of their folders' modification time (an added file
// changes it), with no file read: a controller loop checks this and hashes the files only when it changes.
function releaseStamp(base: string, files: readonly string[]): string {
    const hash = createHash('sha256');
    for (const p of [...new Set([...files, ...files.map(f => dirname(f))])]) { const s = statSync(join(base, p)); hash.update(p + '\0' + s.size + '\0' + s.mtimeMs + '\0' + s.ctimeMs + '\0'); }
    return hash.digest('hex');
}

const ASYNC_STAT_BATCH = 32;
async function releaseStampAsync(base: string, files: readonly string[]): Promise<string> {
    const hash = createHash('sha256');
    const unique = [...new Set([...files, ...files.map(f => dirname(f))])];
    for (let i = 0; i < unique.length; i += ASYNC_STAT_BATCH) {
        const batch = unique.slice(i, i + ASYNC_STAT_BATCH);
        const stats = await Promise.all(batch.map(p => stat(join(base, p))));
        for (let j = 0; j < batch.length; j++) {
            const p = batch[j]!, s = stats[j]!;
            hash.update(p + '\0' + s.size + '\0' + s.mtimeMs + '\0' + s.ctimeMs + '\0');
        }
    }
    return hash.digest('hex');
}

export interface ReleaseCacheRecord {
    files: string[];
    stamp: string;
    value: string;
}

const releaseByEntries = new Map<string, ReleaseCacheRecord & { verifiedAt: number }>();
const inFlightAsync = new Map<string, Promise<string>>();
const forgetHooks: Array<() => void> = [];
export const onForgetReleaseMemory = (hook: () => void) => { forgetHooks.push(hook); };
// Group login must keep reading packets while it checks each actor. Reuse parsed release closures only while
// their files and folders retain their stamps; every network admission still checks the current stamps and peers.
// The same record is kept on disk (.practice/cache/release/), so a new process answers from the stamps alone, with no
// parse, while no release file or folder changed. The stamp check is the in-memory one.
export const forgetReleaseMemory = () => {
    releaseByEntries.clear();
    inFlightAsync.clear();
    memoryDigests.clear();
    for (const hook of forgetHooks) hook();
};
const releaseCacheFile = (base: string, key: string) => join(base, '.practice', 'cache', 'release', createHash('sha256').update(key).digest('hex').slice(0, 32) + '.json');
const releaseKey = (entries: readonly string[], base: string) => {
    const fullEntries = entries.length ? [...entries, ...workerLaunchers] : launchEntries;
    return { fullEntries, key: JSON.stringify([resolve(base), fullEntries, RELEASE_DIGEST_VERSION]) };
};

export function computeReleaseRecord(entries: readonly string[], base = root): ReleaseCacheRecord {
    const { fullEntries, key } = releaseKey(entries, base);
    return computeRecord(fullEntries, key, base, new Set());
}
function computeRecord(fullEntries: readonly string[], key: string, base: string, stops: ReadonlySet<string>): ReleaseCacheRecord {
    const memo: ReleaseMemo = new Map();
    const sourceFiles = releaseFiles(fullEntries, base, memo, stops);
    const files = [...new Set([...sourceFiles, ...[...memo].filter(([k]) => k.startsWith('dirs:')).flatMap(([, v]) => v as string[])])];
    const stamp = releaseStamp(base, files);
    const value = revisionOf(base, sourceFiles, memo);
    const file = releaseCacheFile(base, key);
    try { writeAtomicFile(file, JSON.stringify({ key, files, stamp, value }), { ensureDir: true }); } catch { /* the cache is optional */ }
    return { files, stamp, value };
}

const RELEASE_WORKER_TIMEOUT_MS = 60_000;
const COMPUTE_WORKER_HREF = new URL('./compute-worker.ts', import.meta.url).href;

function computeReleaseOffThread(entries: readonly string[], base: string): Promise<ReleaseCacheRecord> {
    let worker: Worker;
    try {
        worker = new Worker(COMPUTE_WORKER_HREF);
    } catch {
        return Promise.resolve(computeReleaseRecord(entries, base));
    }
    return new Promise<ReleaseCacheRecord>((resolvePromise, rejectPromise) => {
        let settled = false;
        const finish = (fn: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            void worker.terminate();
            fn();
        };
        const timer = setTimeout(() => {
            finish(() => rejectPromise(Error('no worker progress: release worker compute timed out')));
        }, RELEASE_WORKER_TIMEOUT_MS);
        (timer as { unref?(): void }).unref?.();
        worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; record?: ReleaseCacheRecord; error?: string }>) => {
            const data = e.data;
            if (data?.ok && data.record) finish(() => resolvePromise(data.record!));
            else finish(() => rejectPromise(Error(data?.error || 'no worker progress: release worker failed')));
        };
        worker.onerror = (e: ErrorEvent) => {
            finish(() => rejectPromise(Error(e.message || 'no worker progress: release worker error')));
        };
        worker.onmessageerror = () => {
            finish(() => rejectPromise(Error('no worker progress: release worker message unreadable')));
        };
        try {
            worker.postMessage({ id: 1, entries: [...entries], base });
        } catch (error) {
            finish(() => rejectPromise(error));
        }
    });
}

// The files and folders of a worker's release, from the same record as cachedReleaseFor: no parse while they keep
// their stamps.
export function cachedReleaseFiles(entries: readonly string[], base = root): readonly string[] {
    cachedReleaseFor(entries, base);
    return releaseByEntries.get(releaseKey(entries, base).key)?.files ?? [];
}
export function cachedReleaseFor(entries: readonly string[], base = root, opts: { ttlMs?: number; now?: number } = {}): string {
    const { fullEntries, key } = releaseKey(entries, base);
    return cachedRecordValue(fullEntries, key, base, new Set(), opts);
}

// The revision of only `entries` and the files they name, with no worker launchers, where a file in `stops` is hashed
// but the files that it names are not (closure.ts releaseFiles). Kept on the same stamp-checked caches as
// cachedReleaseFor.
export function cachedClosureRevision(entries: readonly string[], stops: readonly string[], base = root): string {
    const key = JSON.stringify([resolve(base), 'closure', entries, [...stops].sort(), RELEASE_DIGEST_VERSION]);
    return cachedRecordValue(entries, key, base, new Set(stops), {});
}

function cachedRecordValue(fullEntries: readonly string[], key: string, base: string, stops: ReadonlySet<string>,
    opts: { ttlMs?: number; now?: number }): string {
    const now = opts.now ?? Date.now();
    const ttlMs = opts.ttlMs ?? 0;
    const hit = releaseByEntries.get(key);
    if (hit) {
        if (ttlMs > 0 && now - hit.verifiedAt < ttlMs) return hit.value;
        try {
            if (releaseStamp(base, hit.files) === hit.stamp) {
                hit.verifiedAt = now;
                return hit.value;
            }
        } catch { /* a missing file recomputes */ }
    }
    const file = releaseCacheFile(base, key);
    try {
        const disk = JSON.parse(readFileSync(file, 'utf8'));
        if (disk?.key === key && Array.isArray(disk.files) && typeof disk.stamp === 'string' && typeof disk.value === 'string' && releaseStamp(base, disk.files) === disk.stamp) {
            releaseByEntries.set(key, { files: disk.files, stamp: disk.stamp, value: disk.value, verifiedAt: now }); return disk.value;
        }
    } catch { /* no record, or a changed or missing file: recompute */ }
    const record = computeRecord(fullEntries, key, base, stops);
    releaseByEntries.set(key, { ...record, verifiedAt: now });
    return record.value;
}

// Non-blocking sibling of cachedReleaseFor for shared host pools: verifies memory/disk stamps via async fs.stat
// batches and offloads cold closure/AST computation to an ephemeral Worker thread so the pool event loop never stalls
// and never retains the TypeScript compiler in main-thread RAM.
export function cachedReleaseForAsync(
    entries: readonly string[],
    base = root,
    opts: {
        ttlMs?: number;
        now?: number;
        computeOffThread?: (entries: readonly string[], base: string) => Promise<ReleaseCacheRecord>;
    } = {},
): Promise<string> {
    const { key } = releaseKey(entries, base);
    const now = opts.now ?? Date.now();
    const ttlMs = opts.ttlMs ?? 0;
    const hit = releaseByEntries.get(key);
    if (hit && ttlMs > 0 && now - hit.verifiedAt < ttlMs) return Promise.resolve(hit.value);
    const pending = inFlightAsync.get(key);
    if (pending) return pending;
    const task = (async (): Promise<string> => {
        if (hit) {
            try {
                if (await releaseStampAsync(base, hit.files) === hit.stamp) {
                    hit.verifiedAt = now;
                    return hit.value;
                }
            } catch { /* a missing file recomputes */ }
        }
        const file = releaseCacheFile(base, key);
        try {
            const disk = JSON.parse(await readFile(file, 'utf8'));
            if (
                disk?.key === key
                && Array.isArray(disk.files)
                && typeof disk.stamp === 'string'
                && typeof disk.value === 'string'
                && await releaseStampAsync(base, disk.files) === disk.stamp
            ) {
                releaseByEntries.set(key, { files: disk.files, stamp: disk.stamp, value: disk.value, verifiedAt: now });
                return disk.value;
            }
        } catch { /* no record, or a changed or missing file: recompute */ }
        const record = await (opts.computeOffThread ?? computeReleaseOffThread)(entries, base);
        releaseByEntries.set(key, { ...record, verifiedAt: now });
        return record.value;
    })();
    inFlightAsync.set(key, task);
    const clear = () => { if (inFlightAsync.get(key) === task) inFlightAsync.delete(key); };
    task.then(clear, clear);
    return task;
}
export function cachedLaunchRevision(base = root): string { return cachedReleaseFor([], base); }

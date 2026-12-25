import { randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, rename as renameAsync, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRY_PAUSE = new Int32Array(new SharedArrayBuffer(4));

/** Synchronous pause backed by Atomics.wait so callers do not allocate per-retry buffers. */
export function sleepSync(ms: number): void {
    const duration = Math.round(ms);
    if (Number.isFinite(duration) && duration > 0) Atomics.wait(RETRY_PAUSE, 0, 0, duration);
}

/** Retries file rename across transient Windows antivirus/indexer locks (EPERM/EBUSY/EACCES). */
export function renameRetry(
    from: string,
    to: string,
    rename: (a: string, b: string) => void = renameSync,
    maxRetries = 20,
): void {
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 100) {
        throw Error('rename retry limit must be an integer from 0 to 100');
    }
    for (let attempt = 0; ; attempt++) {
        try {
            rename(from, to);
            return;
        } catch (e) {
            if (attempt >= maxRetries || !RENAME_RETRY_CODES.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
            sleepSync(50);
        }
    }
}

/** Non-blocking async retry of file rename across transient Windows EPERM/EBUSY/EACCES locks. */
export async function renameRetryAsync(
    from: string,
    to: string,
    rename: (a: string, b: string) => Promise<void> = renameAsync,
    maxRetries = 20,
    baseDelayMs = 25,
): Promise<void> {
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 100) {
        throw Error('rename retry limit must be an integer from 0 to 100');
    }
    for (let attempt = 0; ; attempt++) {
        try {
            await rename(from, to);
            return;
        } catch (e) {
            if (attempt >= maxRetries || !RENAME_RETRY_CODES.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
            await new Promise<void>(r => setTimeout(r, Math.min(baseDelayMs * (attempt + 1), 100)));
        }
    }
}

type Content = string | Uint8Array;
type WriteSettings = { mode?: number; flag?: string };

export interface AtomicWriteOptions {
    mode?: number;
    ensureDir?: boolean;
    write?: (file: string, content: Content, settings: WriteSettings) => void;
    rename?: (a: string, b: string) => void;
    maxRetries?: number;
}

export interface AsyncAtomicWriteOptions {
    mode?: number;
    ensureDir?: boolean;
    write?: (file: string, content: Content, settings: WriteSettings) => Promise<void>;
    rename?: (a: string, b: string) => Promise<void>;
    maxRetries?: number;
    /** Checked right before renaming tmp -> target; returning false aborts cleanly and unlinks tmp. */
    shouldCommit?: () => boolean;
}

const settingsOf = (mode: number | undefined): WriteSettings => mode !== undefined ? { mode } : {};

/**
 * Writes `content` to a unique temporary file, atomically replaces `file` via `renameRetry`, and unlinks temp files on
 * error. The write is inside the try, as in the two functions below: a full disk leaves an empty temporary file.
 */
export function writeAtomicFile(file: string, content: Content, opts: AtomicWriteOptions = {}): void {
    if (opts.ensureDir) mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
        (opts.write ?? writeFileSync)(tmp, content, settingsOf(opts.mode));
        renameRetry(tmp, file, opts.rename, opts.maxRetries);
    } catch (error) {
        try { unlinkSync(tmp); } catch { /* retain original error */ }
        throw error;
    }
}

/** Non-blocking atomic file write using `fs/promises` and async rename retries without `Atomics.wait`. */
export async function writeAtomicFileAsync(file: string, content: Content, opts: AsyncAtomicWriteOptions = {}): Promise<void> {
    if (opts.shouldCommit && !opts.shouldCommit()) return;
    if (opts.ensureDir) await mkdir(dirname(file), { recursive: true });
    if (opts.shouldCommit && !opts.shouldCommit()) return;
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    const baseRename = opts.rename ?? renameAsync;
    const rename = opts.shouldCommit
        ? async (a: string, b: string) => {
            if (!opts.shouldCommit!()) throw Object.assign(Error('atomic write aborted before commit'), { code: 'EABORTED' });
            return baseRename(a, b);
        }
        : opts.rename;
    try {
        await (opts.write ?? writeFile)(tmp, content, settingsOf(opts.mode));
        await renameRetryAsync(tmp, file, rename, opts.maxRetries);
    } catch (error) {
        try { await unlink(tmp); } catch { /* retain original error */ }
        if ((error as NodeJS.ErrnoException)?.code === 'EABORTED') return;
        throw error;
    }
}

export interface CoalescedAtomicWriter {
    /** Schedules an async atomic write; supersedes any queued payload not yet started. */
    schedule(content: string | Uint8Array): void;
    /** Drops any queued payload and writes synchronously for crash-safe shutdown. */
    flushSync(content?: string | Uint8Array, maxRetries?: number): void;
    /** Resolves when the currently running async write (and any queued successor) completes. */
    drain(): Promise<void>;
}

/** Coalesces rapid periodic atomic writes to one file without blocking the event loop. */
export function createCoalescedAtomicWriter(
    file: string,
    opts: Omit<AsyncAtomicWriteOptions, 'shouldCommit'> & { onError?: (error: unknown) => void } = {},
): CoalescedAtomicWriter {
    let inFlight: Promise<void> | null = null;
    let queued: string | Uint8Array | null = null;
    let closed = false;
    let dirReady = !opts.ensureDir;

    const kick = () => {
        if (inFlight || queued === null || closed) return;
        const payload = queued;
        queued = null;
        inFlight = writeAtomicFileAsync(file, payload, { ...opts, ensureDir: !dirReady, shouldCommit: () => !closed })
            .then(() => { if (!closed) dirReady = true; })
            .catch(error => { if (!closed) opts.onError?.(error); })
            .finally(() => {
                inFlight = null;
                if (queued !== null && !closed) kick();
            });
    };

    return {
        schedule(content) {
            if (closed) return;
            queued = content;
            kick();
        },
        flushSync(content, maxRetries = 4) {
            closed = true;
            const payload = content ?? queued;
            queued = null;
            if (payload === null) return;
            writeAtomicFile(file, payload, { mode: opts.mode, ensureDir: !dirReady, maxRetries });
            dirReady = true;
        },
        async drain() {
            while (inFlight) await inFlight;
        },
    };
}

/** Publishes `content` only when `file` does not exist, linking from a complete temporary file so readers never see partial bytes. */
export function createExclusiveAtomic(
    file: string,
    content: Content,
    opts: Pick<AtomicWriteOptions, 'mode' | 'ensureDir' | 'write'> = {},
): boolean {
    if (opts.ensureDir) mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
        (opts.write ?? writeFileSync)(tmp, content, { flag: 'wx', ...settingsOf(opts.mode) });
        linkSync(tmp, file);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw error;
    } finally {
        try { unlinkSync(tmp); } catch { /* temporary already removed */ }
    }
}

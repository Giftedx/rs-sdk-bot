// Ephemeral Worker entrypoint for off-thread release closure and digest computation so host pools stay non-blocking
// and avoid loading the TypeScript compiler on the main event loop.
import { computeReleaseRecord } from './revision';

export const COMPUTE_WORKER_URL = import.meta.url;

type ComputeRequest = {
    id: number;
    entries: string[];
    base: string;
};

if (!Bun.isMainThread && typeof self !== 'undefined' && typeof (self as { postMessage?: unknown }).postMessage === 'function') {
    const workerSelf = self as unknown as {
        onmessage: ((e: MessageEvent<ComputeRequest>) => void) | null;
        postMessage(msg: unknown): void;
    };
    workerSelf.onmessage = (e: MessageEvent<ComputeRequest>) => {
        const { id, entries, base } = e.data;
        try {
            const record = computeReleaseRecord(entries, base);
            workerSelf.postMessage({ id, ok: true, record });
        } catch (error) {
            workerSelf.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
        }
    };
}

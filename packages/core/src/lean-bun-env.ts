// Engine options that cut the committed memory of every bun process of the fleet. On Windows each JSC helper thread
// and libuv async IO thread commits its stack (8 MiB per libuv thread by default), and a 16-core PC gets 15 wasm
// compiler threads, 7 FTL compiler threads, 3 baseline/worklist threads, 2 DFG compiler threads, and 8 parallel GC
// markers; DFG/FTL JIT caches, non-mini VM heap growth, concurrent GC headroom, and retained Eden pages add further
// committed pages. Baseline JIT and Wasm BBQ/OMG remain enabled so `bun:ffi` and pathfinder WASM work at full speed
// (route-service overrides `BUN_JSC_useDFGJIT=1` for A*). A value the environment sets already is kept.
export const LEAN_BUN_ENV: Readonly<Record<string, string>> = {
    UV_THREADPOOL_SIZE: '1',
    MIMALLOC_PURGE_DELAY: '0',
    BUN_JSC_numberOfWasmCompilerThreads: '1',
    BUN_JSC_numberOfGCMarkers: '1',
    BUN_JSC_numberOfBaselineCompilerThreads: '1',
    BUN_JSC_numberOfDFGCompilerThreads: '1',
    BUN_JSC_numberOfFTLCompilerThreads: '1',
    BUN_JSC_minNumberOfWorklistThreads: '1',
    BUN_JSC_maxNumberOfWorklistThreads: '1',
    BUN_JSC_useDFGJIT: '0',
    BUN_JSC_useFTLJIT: '0',
    BUN_JSC_forceMiniVMMode: '1',
    BUN_JSC_useConcurrentGC: '0',
    BUN_JSC_jitMemoryReservationSize: '2097152',
    BUN_JSC_maxPerThreadStackUsage: '524288',
    BUN_JSC_forceRAMSize: '268435456',
};

export function leanBunEnv<T extends Record<string, string | undefined>>(env: T): T & Record<string, string | undefined> {
    const out: Record<string, string | undefined> = { ...env };
    for (const [k, v] of Object.entries(LEAN_BUN_ENV)) if (out[k] === undefined || out[k] === '') out[k] = v;
    return out as T & Record<string, string | undefined>;
}

// Multi-bot host pools run up to 16 concurrent sessions in one process: concurrent GC with 2 marker threads, DFG JIT,
// a 16 MiB JIT reservation, and 4 libuv async IO threads prevent stop-the-world GC/JIT/IO starvation across shared bots.
export const HOST_POOL_BUN_ENV: Readonly<Record<string, string>> = {
    ...LEAN_BUN_ENV,
    UV_THREADPOOL_SIZE: '4',
    BUN_JSC_numberOfGCMarkers: '2',
    BUN_JSC_useDFGJIT: '1',
    BUN_JSC_forceMiniVMMode: '0',
    BUN_JSC_useConcurrentGC: '1',
    BUN_JSC_jitMemoryReservationSize: '16777216',
};

export const DEFAULT_HOST_POOL_MAX_BOTS = 4;
export const MAX_HOST_POOL_BOTS = 8;

const POOL_MIN_RAM_MB = 512;
const POOL_BASE_RAM_MB = 256;
const POOL_PER_BOT_RAM_MB = 128;
const POOL_MAX_RAM_MB = 2048;
const POOL_SOFT_RSS_RATIO = 0.75;

/** Resolves the bounded per-host-pool bot count cap from env (default 4, capped at 8). */
export function defaultHostPoolMaxBots(env: Record<string, string | undefined> = process.env): number {
    const raw = Number(env.SWARM_HOST_MAX_BOTS ?? env.HOST_POOL_MAX_BOTS ?? DEFAULT_HOST_POOL_MAX_BOTS);
    if (!Number.isFinite(raw) || raw < 1) return DEFAULT_HOST_POOL_MAX_BOTS;
    return Math.min(MAX_HOST_POOL_BOTS, Math.floor(raw));
}

/** Target soft RSS watermark (bytes) where a host pool issues a non-blocking Bun.gc(false) hint while bots are active. */
export function poolSoftRssBytes(maxBots: number): number {
    const bots = Number.isFinite(maxBots) && maxBots >= 1 ? Math.ceil(maxBots) : 1;
    const ramMb = Math.max(POOL_MIN_RAM_MB, Math.min(POOL_MAX_RAM_MB, POOL_BASE_RAM_MB + bots * POOL_PER_BOT_RAM_MB));
    return Math.round(ramMb * POOL_SOFT_RSS_RATIO) * 1024 * 1024;
}

export const HOST_POOL_OVERRIDE_KEYS = [
    'BUN_JSC_numberOfGCMarkers',
    'BUN_JSC_useConcurrentGC',
    'BUN_JSC_useDFGJIT',
    'BUN_JSC_forceMiniVMMode',
    'BUN_JSC_jitMemoryReservationSize',
    'BUN_JSC_forceRAMSize',
    'UV_THREADPOOL_SIZE',
] as const;

export function stripHostPoolOverrides<T extends Record<string, string | undefined>>(env: T): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = { ...env };
    for (const k of HOST_POOL_OVERRIDE_KEYS) delete out[k];
    return out;
}

export function hostPoolBunEnv<T extends Record<string, string | undefined>>(
    env: T,
    maxBots?: number,
): T & Record<string, string | undefined> {
    const out: Record<string, string | undefined> = { ...env };
    for (const [k, v] of Object.entries(HOST_POOL_BUN_ENV)) {
        if (k === 'BUN_JSC_forceRAMSize') continue;
        if (out[k] === undefined || out[k] === '') out[k] = v;
    }
    if (out.BUN_JSC_forceRAMSize === undefined || out.BUN_JSC_forceRAMSize === '') {
        if (maxBots !== undefined && Number.isFinite(maxBots) && maxBots >= 1) {
            const mb = Math.max(POOL_MIN_RAM_MB, Math.min(POOL_MAX_RAM_MB, POOL_BASE_RAM_MB + Math.ceil(maxBots) * POOL_PER_BOT_RAM_MB));
            out.BUN_JSC_forceRAMSize = String(mb * 1024 * 1024);
        } else {
            delete out.BUN_JSC_forceRAMSize;
        }
    }
    return out as T & Record<string, string | undefined>;
}

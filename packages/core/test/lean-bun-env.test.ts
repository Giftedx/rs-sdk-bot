import { expect, test } from 'bun:test';
import { HOST_POOL_BUN_ENV, HOST_POOL_OVERRIDE_KEYS, LEAN_BUN_ENV, hostPoolBunEnv, leanBunEnv, poolSoftRssBytes, stripHostPoolOverrides } from '../src/lean-bun-env';

test('adds the lean engine options and keeps every other variable', () => {
    const env = leanBunEnv({ PATH: 'p', DEMO_OK: '1' });
    expect(env).toEqual({ PATH: 'p', DEMO_OK: '1', ...LEAN_BUN_ENV });
});

test('a value the environment sets is kept', () => {
    const env = leanBunEnv({ BUN_JSC_numberOfGCMarkers: '4', BUN_JSC_numberOfWasmCompilerThreads: '' });
    expect(env.BUN_JSC_numberOfGCMarkers).toBe('4');
    expect(env.BUN_JSC_numberOfWasmCompilerThreads).toBe('1');
});

test('bun accepts the options without a warning and keeps bun:ffi usable', () => {
    const code = 'import { ptr } from "bun:ffi"; console.log(typeof ptr === "function" ? "ok" : "bad")';
    const r = Bun.spawnSync([process.execPath, '-e', code], { env: leanBunEnv({ ...process.env }), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString().trim()).toBe('ok');
    expect(r.stderr.toString()).toBe('');
    expect(LEAN_BUN_ENV.BUN_JSC_useJIT).toBeUndefined();
    expect(LEAN_BUN_ENV.BUN_JSC_useOMGJIT).toBeUndefined();
    expect(LEAN_BUN_ENV.BUN_JSC_useBBQJIT).toBeUndefined();
});

test('hostPoolBunEnv enables concurrent GC, DFG JIT, 16 MiB JIT cache, 4 libuv threads, and scales RAM cap', () => {
    const unbounded = hostPoolBunEnv({ PATH: 'p' });
    expect(unbounded.BUN_JSC_useConcurrentGC).toBe('1');
    expect(unbounded.BUN_JSC_numberOfGCMarkers).toBe('2');
    expect(unbounded.BUN_JSC_useDFGJIT).toBe('1');
    expect(unbounded.BUN_JSC_jitMemoryReservationSize).toBe('16777216');
    expect(unbounded.UV_THREADPOOL_SIZE).toBe('4');
    expect(unbounded.BUN_JSC_forceMiniVMMode).toBe('0');
    expect(unbounded.BUN_JSC_forceRAMSize).toBeUndefined();
    expect(HOST_POOL_BUN_ENV.BUN_JSC_useConcurrentGC).toBe('1');
    expect(HOST_POOL_BUN_ENV.BUN_JSC_numberOfGCMarkers).toBe('2');

    expect(poolSoftRssBytes(4)).toBe(576 * 1024 * 1024);
    expect(poolSoftRssBytes(6)).toBe(768 * 1024 * 1024);
    expect(poolSoftRssBytes(8)).toBe(960 * 1024 * 1024);
    expect(poolSoftRssBytes(16)).toBe(1536 * 1024 * 1024);

    const pool4 = hostPoolBunEnv({}, 4);
    expect(pool4.BUN_JSC_forceRAMSize).toBe(String(768 * 1024 * 1024));
    const pool8 = hostPoolBunEnv({}, 8);
    expect(pool8.BUN_JSC_forceRAMSize).toBe(String(1280 * 1024 * 1024));
    const pool16 = hostPoolBunEnv({}, 16);
    expect(pool16.BUN_JSC_forceRAMSize).toBe(String(2048 * 1024 * 1024));

    const override = hostPoolBunEnv({ BUN_JSC_forceRAMSize: '999', UV_THREADPOOL_SIZE: '8' }, 16);
    expect(override.BUN_JSC_forceRAMSize).toBe('999');
    expect(override.UV_THREADPOOL_SIZE).toBe('8');

    const r = Bun.spawnSync([process.execPath, '-e', 'console.log("pool-ok")'], {
        env: hostPoolBunEnv({ ...process.env }, 16),
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString().trim()).toBe('pool-ok');
    expect(r.stderr.toString()).toBe('');

    const stripped = stripHostPoolOverrides({
        BUN_JSC_forceRAMSize: '268435456',
        BUN_JSC_useConcurrentGC: '0',
        BUN_JSC_forceMiniVMMode: '1',
        UV_THREADPOOL_SIZE: '1',
        KEEP_ME: 'yes',
    });
    for (const k of HOST_POOL_OVERRIDE_KEYS) expect(stripped[k]).toBeUndefined();
    expect(stripped.KEEP_ME).toBe('yes');
});

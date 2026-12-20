import { test, expect } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { practiceDir } from '../src/paths';
import { ISOLATED_ENGINE_ENV } from '../src/rehearse';
import { engineCommand, MARKERS, pidsFile, spawnLogged, startStack, stopStack, waitHttpReady, waitReady } from '../src/stack';

test('quest proof carries private endpoints through stack, fresh account and real CLI without changing the parent', async () => {
    const { selectQuestSweepProofEndpoints, questSweepProofAccountEnv, startQuestSweepProofStack, questSweepChildConfiguration } = await import('../src/quest-sweep-proof');
    const checked: number[] = [], samples = [0, 0.01];
    const endpoints = selectQuestSweepProofEndpoints(port => { checked.push(port); return port !== 20003; }, () => samples.shift()!);
    expect(checked).toEqual([20000, 20001, 20002, 20003, 20200, 20201, 20202, 20203]);
    expect(endpoints.ports).toEqual({ engine: 20200, gateway: 20201, management: 20202, tcp: 20203 });
    expect(endpoints.instance).toMatch(/^quest-sweep-[a-z0-9]{20}$/);
    const original = 'SERVER=localhost:8888\r\nGATEWAY_URL=ws://localhost:7780\r\nTELEMETRY=false\r\n';
    expect(questSweepProofAccountEnv(original, endpoints)).toBe(`SERVER=${endpoints.server}\r\nGATEWAY_URL=${endpoints.gateway}\r\nTELEMETRY=false\r\n`);
    expect(() => questSweepProofAccountEnv(original.replace('localhost:8888', 'rs-sdk-demo.fly.dev'), endpoints)).toThrow('new practice account required');
    const previous = Object.fromEntries(Object.keys(endpoints.env).map(k => [k, process.env[k]]));
    let stops = 0;
    const owned = { logs: { engine: '', gateway: '' }, stop: async () => { stops++; } };
    const stack = await startQuestSweepProofStack(endpoints, async opts => {
        expect(opts).toMatchObject({
            ports: { engine: endpoints.ports.engine, gateway: endpoints.ports.gateway },
            instance: endpoints.instance,
            tickMs: 150,
            readyTimeoutMs: 60000,
            gateway: false,
            engineEnv: {
                WEB_MANAGEMENT_PORT: endpoints.env.WEB_MANAGEMENT_PORT,
                NODE_PORT: endpoints.env.NODE_PORT,
                GE_DATABASE: endpoints.env.GE_DATABASE,
                BUILD_LIVE_RELOAD: 'false',
                BUILD_STARTUP: 'false',
            },
        });
        expect(Object.fromEntries(Object.keys(endpoints.env).map(k => [k, process.env[k]]))).toEqual(previous);
        return owned;
    });
    expect(stack.logs).toEqual(owned.logs);
    expect(Object.fromEntries(Object.keys(endpoints.env).map(k => [k, process.env[k]]))).toEqual(previous);
    await stack.stop();
    expect(stops).toBe(1);
    await expect(startQuestSweepProofStack(endpoints, async () => { throw Error('startup refused'); })).rejects.toThrow('startup refused');
    expect(Object.fromEntries(Object.keys(endpoints.env).map(k => [k, process.env[k]]))).toEqual(previous);
    const child = questSweepChildConfiguration('qswfixture', 'sheep', endpoints, { GATEWAY_URL: 'ws://localhost:7780', WEB_MANAGEMENT_PORT: '8898', NODE_PORT: '43594' });
    expect(child.cmd).toEqual(['bun', 'scripts/aio-quester.ts', 'qswfixture', 'sweep', 'sheep']);
    expect(child.env).toMatchObject({ ...endpoints.env, GATEWAY_URL: endpoints.gateway, QUEST_SWEEP_OBSERVE_BANK: '', RANDOM_EVENTS: '0' });
    expect(child.env.GE_DATABASE!.replace(/\\/g, '/')).toEndWith(`/.practice/sim/market/market-${endpoints.instance}.sqlite`);
    expect(child.windowsHide).toBe(true);
    let attempts = 0;
    expect(() => selectQuestSweepProofEndpoints(() => { attempts++; return false; }, () => 0)).toThrow('owned practice ports unavailable');
    expect(attempts).toBe(100);
}, 10000);

test('practice pins engine random events off independently of the worker watcher', () => {
    const inherited = { NODE_RANDOM_EVENTS: 'true', RANDOM_EVENTS: '1' };
    for (const opts of [{}, { lockstep: { seed: 7 } }]) {
        const { env } = engineCommand(opts, 8888, 'linux', undefined, false);
        expect({ ...inherited, ...env }).toMatchObject({ NODE_RANDOM_EVENTS: 'false', RANDOM_EVENTS: '1' });
    }
    const env = { NODE_RANDOM_EVENTS: 'true' };
    expect(() => engineCommand({ engineEnv: env }, 8888)).toThrow('engineEnv cannot replace NODE_RANDOM_EVENTS');
    expect(() => engineCommand({ enginePreload: { module: import.meta.path, env } }, 8888)).toThrow('engine preload cannot replace NODE_RANDOM_EVENTS');
    const alias = { node_random_events: 'true' };
    expect(() => engineCommand({ engineEnv: alias }, 8888, 'win32')).toThrow('engineEnv cannot replace node_random_events');
    expect(() => engineCommand({ enginePreload: { module: import.meta.path, env: alias } }, 8888, 'win32')).toThrow('engine preload cannot replace node_random_events');
});

test('default engine launch disables live reload/startup build, gates ACTION_TRACE_FILE, and allows engineEnv override', () => {
    expect(engineCommand({}, 8888, 'linux', undefined, false)).toEqual({
        cmd: ['bun', MARKERS.engine],
        env: { NODE_TICKRATE: '150', NODE_XPRATE: '25', NODE_RANDOM_EVENTS: 'false', WEB_PORT: '8888', BUILD_LIVE_RELOAD: 'false', BUILD_STARTUP: 'false' },
    });
    expect(engineCommand({}, 8888, 'linux', undefined, true).env.ACTION_TRACE_FILE).toBe(join(practiceDir(), 'action-trace.log'));
    expect(engineCommand({ engineEnv: { BUILD_LIVE_RELOAD: 'true', BUILD_STARTUP: 'true' } }, 8888, 'linux', undefined, false).env).toMatchObject({
        BUILD_LIVE_RELOAD: 'true',
        BUILD_STARTUP: 'true',
    });
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'linux', undefined, false).env.WEB_TRANSPORT_WORKER).toBe('false');
    expect(engineCommand({ lockstep: { seed: 7 }, engineEnv: { WEB_TRANSPORT_WORKER: 'true' } }, 8888, 'linux', undefined, false).env.WEB_TRANSPORT_WORKER).toBe('true');
    const module = join(import.meta.dir, '../src/shark-fishing-diagnostic.ts');
    const r = engineCommand({ tickMs: 150, xpRate: 25, enginePreload: { module, env: { SHARK_FISHING_DIAGNOSTIC_OUT: 'x' } } }, 8888, 'linux', undefined, false);
    expect(r.cmd).toEqual(['bun', '--preload', module, MARKERS.engine]);
    expect(r.env.SHARK_FISHING_DIAGNOSTIC_OUT).toBe('x');
    expect(() => engineCommand({ enginePreload: { module: 'relative.ts', env: {} } }, 8888)).toThrow(/not found/);
    expect(() => engineCommand({ enginePreload: { module, env: { NODE_TICKRATE: '1' } } }, 8888)).toThrow(/cannot replace/);
});

test('startStack fails fast naming the busy port', async () => {
    const holder = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const t0 = Date.now();
    await expect(startStack({ ports: { engine: holder.port, gateway: 1 } })).rejects.toThrow(`port ${holder.port} in use`);
    expect(Date.now() - t0).toBeLessThan(2000);
    holder.stop(true);
});

test('waitReady reports a child that exits before its ready line, with log tail', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-'));
    const log = join(dir, 'engine.log');
    writeFileSync(log, '');
    const proc = Bun.spawn(['bun', '-e', 'console.log("boot failed: no data/pack"); process.exit(3)'], {
        stdout: Bun.file(log),
        stderr: Bun.file(log),
    });
    await expect(waitReady(proc, 'engine', log, 10_000)).rejects.toThrow(/engine exited with code 3[\s\S]*boot failed/);
});

test('a lockstep engine on Windows preloads fine timers by default unless SIM_FINE_TIMERS=0; other engines and platforms do not', () => {
    const timers = join(import.meta.dir, '../../core/src/timer-resolution.ts');
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'win32', undefined).cmd).toEqual(['bun', '--preload', timers, MARKERS.engine]);
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'win32', '1').cmd).toEqual(['bun', '--preload', timers, MARKERS.engine]);
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'win32', '0').cmd).toEqual(['bun', MARKERS.engine]);
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'linux', undefined).cmd).toEqual(['bun', MARKERS.engine]);
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'linux', '1').cmd).toEqual(['bun', MARKERS.engine]);
    expect(engineCommand({}, 8888, 'win32', undefined).cmd).toEqual(['bun', MARKERS.engine]);
    expect(engineCommand({}, 8888, 'win32', '1').cmd).toEqual(['bun', MARKERS.engine]);
    const module = join(import.meta.dir, '../src/shark-fishing-diagnostic.ts');
    expect(engineCommand({ lockstep: {}, enginePreload: { module, env: {} } }, 8888, 'win32', undefined).cmd).toEqual(['bun', '--preload', timers, '--preload', module, MARKERS.engine]);
});

test('waitHttpReady retries ConnectionRefused until delayed HTTP server serves 200', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-http-'));
    const log = join(dir, 'engine.log');
    writeFileSync(log, 'World ready\n');
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = probe.port;
    probe.stop(true);
    const proc = Bun.spawn(['bun', '-e', 'setTimeout(() => {}, 10000)'], { stdout: Bun.file(log), stderr: Bun.file(log) });
    let server: ReturnType<typeof Bun.serve> | undefined;
    const starter = setTimeout(() => {
        server = Bun.serve({
            hostname: '127.0.0.1',
            port,
            fetch(req) {
                return new URL(req.url).pathname === '/crc' ? new Response('/crc') : new Response('not found', { status: 404 });
            },
        });
    }, 200);
    try {
        await expect(waitHttpReady(proc, `http://127.0.0.1:${port}/crc`, log, 5000)).resolves.toBeUndefined();
    } finally {
        clearTimeout(starter);
        server?.stop(true);
        proc.kill();
        await proc.exited;
    }
});

test('waitHttpReady fails fast with exit code and log tail if process exits early', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-http-fail-'));
    const log = join(dir, 'engine.log');
    writeFileSync(log, '');
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = probe.port;
    probe.stop(true);
    const proc = Bun.spawn(['bun', '-e', 'console.log("web transport aborted"); process.exit(4)'], { stdout: Bun.file(log), stderr: Bun.file(log) });
    await expect(waitHttpReady(proc, `http://127.0.0.1:${port}/crc`, log, 5000)).rejects.toThrow(/engine exited with code 4[\s\S]*web transport aborted/);
});

test('ISOLATED_ENGINE_ENV disables live reload and startup builds so practice trades are never interrupted', () => {
    expect(ISOLATED_ENGINE_ENV.BUILD_LIVE_RELOAD).toBe('false');
    expect(ISOLATED_ENGINE_ENV.BUILD_STARTUP).toBe('false');
});

test('startStack removes its pids file when the engine exits before becoming ready', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-fail-'));
    const preload = join(dir, 'abort.ts');
    writeFileSync(preload, 'console.log("aborted boot"); process.exit(2);\n');
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = probe.port;
    probe.stop(true);
    const instance = `test-fail-${process.pid}`;
    try {
        await expect(startStack({
            ports: { engine: port, gateway: port + 1 },
            gateway: false,
            instance,
            enginePreload: { module: preload, env: {} },
            readyTimeoutMs: 5000,
        })).rejects.toThrow(/exited with code 2/);
        expect(existsSync(pidsFile(instance))).toBe(false);
    } finally {
        rmSync(pidsFile(instance), { force: true });
        rmSync(join(practiceDir(), 'logs', `engine-${instance}.log`), { force: true });
        rmSync(dir, { recursive: true, force: true });
    }
});

test('spawnLogged keeps stdout and stderr in one log so waitReady sees the ready line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-both-'));
    const log = join(dir, 'engine.log');
    try {
        const proc = spawnLogged(dir, ['bun', '-e', "console.log('A');console.error('B'.repeat(400));console.log('World ready');setTimeout(() => {}, 10000)"], {}, log);
        try {
            await expect(waitReady(proc, 'engine', log, 10_000)).resolves.toBeUndefined();
            const text = readFileSync(log, 'utf8');
            expect(text).toContain('A\n');
            expect(text).toContain('B'.repeat(400));
            expect(text).toContain('World ready');
        } finally {
            proc.kill();
            await proc.exited;
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('spawnLogged keeps a crash cause written after many stdout lines in the waitReady rejection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-crash-'));
    const log = join(dir, 'engine.log');
    try {
        const proc = spawnLogged(dir, ['bun', '-e', "for (let i = 0; i < 40; i++) console.log('INFO line ' + i); throw new Error('pack missing xyz')"], {}, log);
        await expect(waitReady(proc, 'engine', log, 10_000)).rejects.toThrow(/engine exited with code 1[\s\S]*pack missing xyz/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('waitReady detects a ready line written incrementally across chunks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-inc-'));
    const log = join(dir, 'engine.log');
    writeFileSync(log, 'booting\n');
    const proc = Bun.spawn(['bun', '-e', 'setTimeout(() => {}, 10000)'], { stdout: 'ignore', stderr: 'ignore', windowsHide: true });
    const t1 = setTimeout(() => writeFileSync(log, 'booting\nloading world\nWorld '), 60);
    const t2 = setTimeout(() => writeFileSync(log, 'booting\nloading world\nWorld ready\n'), 130);
    try {
        await expect(waitReady(proc, 'engine', log, 5000)).resolves.toBeUndefined();
    } finally {
        clearTimeout(t1);
        clearTimeout(t2);
        proc.kill();
        await proc.exited;
        rmSync(dir, { recursive: true, force: true });
    }
});

test('stopStack removes isolated GE_DATABASE sqlite, -wal, and -shm sidecar files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-db-clean-'));
    const instance = `test-db-${process.pid}`;
    const db = join(dir, `market-${instance}.sqlite`);
    const sidecar = join(practiceDir(), `db-${instance}.txt`);
    const pidFile = pidsFile(instance);
    mkdirSync(practiceDir(), { recursive: true });
    writeFileSync(pidFile, JSON.stringify({}));
    writeFileSync(sidecar, db);
    for (const ext of ['', '-wal', '-shm']) writeFileSync(`${db}${ext}`, 'x');
    try {
        await stopStack(instance);
        for (const ext of ['', '-wal', '-shm']) expect(existsSync(`${db}${ext}`)).toBe(false);
        expect(existsSync(sidecar)).toBe(false);
        expect(existsSync(pidFile)).toBe(false);
    } finally {
        rmSync(sidecar, { force: true });
        rmSync(pidFile, { force: true });
        rmSync(dir, { recursive: true, force: true });
    }
});

test('createIsolatedProofStack passes engineEnv without process.env mutation, defaults gateway=false, and cleans up SQLite/saves on stop', async () => {
    const { createIsolatedProofStack, proofEndpointsFor } = await import('../src/order-proof-shared');
    const { simBotsDir } = await import('../../core/src/practice-paths');
    const { playerSavePath } = await import('../src/save-library');
    const p = proofEndpointsFor('iso', { engine: 23000, gateway: 23001, management: 23002, tcp: 23003 }, 'iso-unit-test');
    const seenOpts: unknown[] = [];
    let stops = 0;
    const prevDb = process.env.GE_DATABASE;
    const stack = await createIsolatedProofStack('iso', {
        endpoints: p,
        start: async opts => {
            seenOpts.push(opts);
            expect(process.env.GE_DATABASE).toBe(prevDb);
            return { logs: { engine: '', gateway: '' }, stop: async () => { stops++; } };
        },
    });
    expect(seenOpts).toEqual([{
        ports: { engine: 23000, gateway: 23001 },
        instance: 'iso-unit-test',
        tickMs: 150,
        readyTimeoutMs: 60_000,
        gateway: false,
        engineEnv: {
            WEB_MANAGEMENT_PORT: '23002',
            NODE_PORT: '23003',
            GE_DATABASE: p.env.GE_DATABASE,
            BUILD_LIVE_RELOAD: 'false',
            BUILD_STARTUP: 'false',
        },
    }]);
    expect(p.env.GE_DATABASE!.replace(/\\/g, '/')).toContain('/.practice/sim/market/market-iso-unit-test.sqlite');
    const botName = `isot${process.pid.toString(36).slice(-5)}`;
    const botDir = join(simBotsDir(join(import.meta.dir, '../../..')), botName);
    const savFile = playerSavePath(botName);
    mkdirSync(join(p.env.GE_DATABASE!, '..'), { recursive: true });
    for (const ext of ['', '-wal', '-shm']) writeFileSync(`${p.env.GE_DATABASE}${ext}`, 'db');
    mkdirSync(botDir, { recursive: true });
    writeFileSync(join(botDir, 'bot.env'), 'SERVER=127.0.0.1:23000\n');
    mkdirSync(join(savFile, '..'), { recursive: true });
    writeFileSync(savFile, 'sav');
    stack.trackAccount(botName);
    await stack.stop();
    expect(stops).toBe(1);
    for (const ext of ['', '-wal', '-shm']) expect(existsSync(`${p.env.GE_DATABASE}${ext}`)).toBe(false);
    expect(existsSync(botDir)).toBe(false);
    expect(existsSync(savFile)).toBe(false);
});

test('stopStack cleans up multiple isolated sqlite DBs (GE + DB_SQLITE_PATH) recorded in db sidecar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stack-multi-db-clean-'));
    const instance = `test-multidb-${process.pid}`;
    const geDb = join(dir, `market-${instance}.sqlite`);
    const appDb = join(dir, `db-${instance}.sqlite`);
    const sidecar = join(practiceDir(), `db-${instance}.txt`);
    const pidFile = pidsFile(instance);
    mkdirSync(practiceDir(), { recursive: true });
    writeFileSync(pidFile, JSON.stringify({}));
    writeFileSync(sidecar, `${geDb}\n${appDb}`);
    for (const base of [geDb, appDb]) {
        for (const ext of ['', '-wal', '-shm']) writeFileSync(`${base}${ext}`, 'x');
    }
    try {
        await stopStack(instance);
        for (const base of [geDb, appDb]) {
            for (const ext of ['', '-wal', '-shm']) expect(existsSync(`${base}${ext}`)).toBe(false);
        }
        expect(existsSync(sidecar)).toBe(false);
        expect(existsSync(pidFile)).toBe(false);
    } finally {
        rmSync(sidecar, { force: true });
        rmSync(pidFile, { force: true });
        rmSync(dir, { recursive: true, force: true });
    }
});

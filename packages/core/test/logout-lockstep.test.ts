import { expect, test } from 'bun:test';
import { logout } from '../src/logout';
import { logoutAdapter } from '../src/bot';

function makeTickSession(unlockOnClick: number, tickMs: number) {
    const listeners = new Set<() => void>();
    let resolveEnd!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    let clicks = 0;
    let ticks = 0;
    let stopped = false;

    const timer = setInterval(() => {
        if (stopped) return;
        ticks++;
        for (const cb of [...listeners]) cb();
    }, tickMs);

    const stop = () => {
        stopped = true;
        clearInterval(timer);
    };

    return {
        session: {
            sdk: {
                sendClickComponent: async () => {
                    clicks++;
                    if (clicks >= unlockOnClick) {
                        stop();
                        resolveEnd({ reason: 'logged-out' });
                    }
                    return { success: true };
                },
            },
            ended,
            onTick: (cb: () => void) => {
                listeners.add(cb);
                return () => { listeners.delete(cb); };
            },
        },
        clicks: () => clicks,
        ticks: () => ticks,
        listenerCount: () => listeners.size,
        stop,
    };
}

test('adversarial: lockstep logout sends identical clicks across fast (1ms) and slow (15ms) tick speeds', async () => {
    const fast = makeTickSession(17, 1);
    const slow = makeTickSession(17, 15);
    const t0 = performance.now();
    try {
        const resFast = await logout(fast.session, 15_000, { retryMs: 300, lockstep: true });
        const fastMs = performance.now() - t0;
        const resSlow = await logout(slow.session, 15_000, { retryMs: 300, lockstep: true });
        expect(resFast).toBe('logged-out');
        expect(resSlow).toBe('logged-out');
        expect(fast.clicks()).toBe(17);
        expect(slow.clicks()).toBe(17);
        // Fast mode finishes 17 ticks without 300 ms wall-clock sleeps per click.
        expect(fastMs).toBeLessThan(250);
        expect(fast.listenerCount()).toBe(0);
        expect(slow.listenerCount()).toBe(0);
    } finally {
        fast.stop();
        slow.stop();
    }
});

test('lockstep logout enforces maxTicks cap and cleans up listeners on timeout', async () => {
    const sim = makeTickSession(999, 1);
    try {
        const out = await logout(sim.session, 1500, { retryMs: 300, lockstep: true });
        expect(out).toBe('timeout');
        expect(sim.clicks()).toBe(5);
        expect(sim.listenerCount()).toBe(0);
    } finally {
        sim.stop();
    }
});

test('wall-clock fallback waits retryMs when lockstep is disabled or onTick is omitted', async () => {
    const sim = makeTickSession(2, 1);
    const t0 = performance.now();
    try {
        const out = await logout(sim.session, 2000, { retryMs: 80, lockstep: false });
        const elapsed = performance.now() - t0;
        expect(out).toBe('logged-out');
        expect(sim.clicks()).toBe(2);
        expect(elapsed).toBeGreaterThanOrEqual(60);
    } finally {
        sim.stop();
    }
});

test('logoutAdapter forwards onTick, getState, sendCloseModal, and direct cleanly', () => {
    const dummyEnd = Promise.resolve({ reason: 'logged-out' });
    const state = { inGame: true, modalOpen: true, bank: { isOpen: true } };
    const withAll = logoutAdapter({
        direct: async () => ({}),
        ended: dummyEnd,
        onTick: () => () => {},
        sdk: { getState: () => state as any },
    });
    const withoutOptional = logoutAdapter({
        direct: async () => ({}),
        ended: dummyEnd,
    });
    expect(typeof withAll.onTick).toBe('function');
    expect(typeof withAll.sdk.getState).toBe('function');
    expect(withAll.sdk.getState?.()).toBe(state as any);
    expect(typeof withAll.sdk.sendCloseModal).toBe('function');
    expect(typeof withAll.direct).toBe('function');
    expect(withoutOptional.onTick).toBeUndefined();
    expect(withoutOptional.sdk.getState).toBeUndefined();
    expect(typeof withoutOptional.sdk.sendCloseModal).toBe('function');
});

test('logoutSession via logoutAdapter closes an open bank (modal=5) on tick 1 without refused IfButton and logs out on tick 2', async () => {
    const listeners = new Set<() => void>();
    let bankOpen = true;
    let resolveEnd!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const sent: Array<{ tick: number; type: string; blocked?: boolean }> = [];
    let tick = 100;

    const adapter = logoutAdapter({
        sdk: {
            getState: () => ({ inGame: true, modalOpen: bankOpen, bank: { isOpen: bankOpen } }) as any,
        },
        direct: async (action: any) => {
            if (action.type === 'closeModal') {
                sent.push({ tick, type: 'closeModal' });
                // Mirror Rev 289 CloseModalHandler: deferred to end-of-tick processQueues(), NOT closed mid-tick!
                return { success: true };
            }
            if (action.type === 'clickComponent') {
                const blocked = bankOpen;
                sent.push({ tick, type: `click:${action.componentId}`, blocked });
                if (!blocked) resolveEnd({ reason: 'logged-out' });
                return { success: true };
            }
            return { success: true };
        },
        ended,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => { listeners.delete(cb); };
        },
    });

    const p = logout(adapter, 5000, { retryMs: 300, lockstep: true });
    await Promise.resolve();
    await Promise.resolve();
    // Tick 100: CloseModal sent alone (0 refused same-tick clickComponent while modal=5 is still open!).
    expect(sent).toEqual([{ tick: 100, type: 'closeModal' }]);
    // End of tick 100: processQueues() closes modal; tick 101 arrives.
    bankOpen = false;
    tick = 101;
    for (const cb of [...listeners]) cb();
    expect(await p).toBe('logged-out');
    expect(sent).toEqual([
        { tick: 100, type: 'closeModal' },
        { tick: 101, type: 'click:2458', blocked: false },
    ]);
    expect(listeners.size).toBe(0);
});

test('wall-clock logout clears its retry timer when ended settles before retryMs', async () => {
    const { join } = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const logoutUrl = pathToFileURL(join(import.meta.dir, '../src/logout.ts')).href;
    const code = [
        `const { logout } = await import(${JSON.stringify(logoutUrl)});`,
        `let end;`,
        `const ended = new Promise(r => { end = r; });`,
        `const out = await logout({ sdk: { sendClickComponent: async () => { queueMicrotask(() => end({ reason: 'logged-out' })); } }, ended }, 20_000, { retryMs: 15_000, lockstep: false });`,
        `console.log(out);`,
    ].join('\n');
    const started = performance.now();
    const proc = Bun.spawn(['bun', '-e', code], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const [out, err, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    expect(exitCode, err).toBe(0);
    expect(out.trim()).toBe('logged-out');
    expect(performance.now() - started).toBeLessThan(5000);
});

test('lockstep logout skips duplicate IfButton(2458) when tick-0 click is still unflushed in conn.out', async () => {
    const listeners = new Set<() => void>();
    let resolveEnd!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const outBuf = { pos: 1 }; // pre-buffered post-drain CloseModal (1 byte), mirroring Qual 50751416696 00-start main/3
    let clicks = 0;

    const adapter = logoutAdapter({
        sdk: { getState: () => ({ inGame: true }) as any },
        client: { conn: { out: outBuf } },
        direct: async (action: any) => {
            if (action.type === 'clickComponent') {
                clicks++;
                outBuf.pos += 3; // IfButton(86) encoded into conn.out (not flushed yet)
            }
            return { success: true };
        },
        ended,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => { listeners.delete(cb); };
        },
    });

    const p = logout(adapter, 5000, { retryMs: 300, lockstep: true });
    await Promise.resolve();
    await Promise.resolve();
    // Tick 0 encoded into unflushed conn.out (pos: 1 -> 4).
    expect(clicks).toBe(1);
    expect(outBuf.pos).toBe(4);

    // Tick 1 arrives BEFORE conn.flush() runs: must NOT stack a 2nd IfButton(2458) into the same TCP write!
    for (const cb of [...listeners]) cb();
    await Promise.resolve();
    await Promise.resolve();
    expect(clicks).toBe(1);

    // Tick 1 flushes (outBuf.pos -> 0), then tick 2 arrives (still in combat): retry sends cleanly.
    outBuf.pos = 0;
    for (const cb of [...listeners]) cb();
    await Promise.resolve();
    await Promise.resolve();
    expect(clicks).toBe(2);

    resolveEnd({ reason: 'logged-out' });
    expect(await p).toBe('logged-out');
    expect(listeners.size).toBe(0);
});

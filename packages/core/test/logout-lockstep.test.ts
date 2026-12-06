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

test('logoutAdapter forwards onTick only when present on session', () => {
    const dummyEnd = Promise.resolve({ reason: 'logged-out' });
    const withTick = logoutAdapter({
        direct: async () => ({}),
        ended: dummyEnd,
        onTick: () => () => {},
    });
    const withoutTick = logoutAdapter({
        direct: async () => ({}),
        ended: dummyEnd,
    });
    expect(typeof withTick.onTick).toBe('function');
    expect(withoutTick.onTick).toBeUndefined();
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

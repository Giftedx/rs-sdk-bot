import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import { holdSessionStop } from '../../packages/core/src/stop-hold';
import { safeSettleSessions } from './session-safety';

test('a write that a full disk refuses outside every catch does not end the run; any other stray error still does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'process-hooks-')), child = join(dir, 'child.ts');
    writeFileSync(child, `
        import { installSafeProcessHooks } from ${JSON.stringify(resolve(import.meta.dir, 'session-safety.ts'))};
        installSafeProcessHooks(() => []);
        const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', path: 'status.json' });
        void Promise.reject(full());
        setTimeout(() => { throw full(); }, 10);
        setTimeout(() => { console.log('ALIVE'); throw new TypeError('script fault'); }, 100);
        setTimeout(() => console.log('NEVER'), 10_000);
    `);
    try {
        const p = Bun.spawn(['bun', child], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
        expect(out.trim()).toBe('ALIVE');
        expect(err.match(/^LOG_LOST .*$/gm)).toEqual(['LOG_LOST status.json: ENOSPC; the program goes on']);
        expect(err).toContain('[session-safety] uncaughtException: ');
        expect(err).toContain('script fault');
        expect(code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);

describe('a stop and a script that holds it', () => {
    const fake = () => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const s = {
            name: 'holder', tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            sdk: { getState: () => ({ tick, player: { worldX: 2595, worldZ: 3160, level: 0 } }) },
            ended: new Promise<{ reason: string }>(() => {}),
        } as unknown as Session;
        const run = async (n: number) => {
            for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); await new Promise(r => setTimeout(r, 0)); }
        };
        return { s, run };
    };
    const settle = (s: Session, events: string[], holdTicks?: number) => safeSettleSessions([s], false, 'stop', {
        holdTicks,
        escape: async () => { events.push('escape'); },
        settleFn: async () => { events.push('logout'); return true; },
    });

    test('the settle waits for the fight, and no escape follows where the script gives way at a safe place', async () => {
        const { s, run } = fake(), events: string[] = [];
        const hold = holdSessionStop(s.sdk);
        const done = settle(s, events);
        await run(30);
        expect(events).toEqual([]);
        hold.release({ stay: true });
        await run(1);
        expect(await done).toBe(true);
        expect(events).toEqual(['logout']);
    });

    test('a hold that ends elsewhere, or that passes the limit of a shutdown, gets the escape', async () => {
        const released = fake(), a: string[] = [];
        const hold = holdSessionStop(released.s.sdk);
        const first = settle(released.s, a);
        await released.run(2);
        hold.release();
        await released.run(1);
        await first;
        expect(a).toEqual(['escape', 'logout']);

        const late = fake(), b: string[] = [];
        holdSessionStop(late.s.sdk);
        const second = settle(late.s, b, 60);
        await late.run(59);
        expect(b).toEqual([]);
        await late.run(1);
        await second;
        expect(b).toEqual(['escape', 'logout']);
    });
});

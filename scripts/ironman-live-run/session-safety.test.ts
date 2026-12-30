import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installHpFloor } from '../../packages/core/src/hp-floor';
import type { Session } from '../../packages/core/src/inprocess';
import { holdSessionStop } from '../../packages/core/src/stop-hold';
import { forceOut } from '../../packages/core/src/bot';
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
        const listeners = new Set<() => void>(), events: string[] = [];
        const s = {
            name: 'holder', tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            sdk: { getState: () => ({
                tick, player: { worldX: 2595, worldZ: 3160, level: 0, hp: 20, maxHp: 20 }, skills: [{ name: 'Hitpoints', level: 20, baseLevel: 20 }],
                inventory: [{ slot: 0, id: 2309, count: 1, name: 'Bread', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
            }) },
            direct: async () => ({ success: true }),
            ended: new Promise<{ reason: string }>(() => {}),
        } as unknown as Session;
        installHpFloor(s);
        const run = async (n: number) => {
            for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); await new Promise(r => setTimeout(r, 0)); }
        };
        const settle = (reason: string, ok = false) => safeSettleSessions([s], ok, reason, {
            escape: async () => { events.push(`escape ${tick}`); },
            settleFn: async () => { events.push(`logout ${tick}`); return true; },
        });
        return { s, run, settle, events };
    };

    test('the settle waits for the fight, and no escape follows where the script gives way at a safe place', async () => {
        const f = fake(), hold = holdSessionStop(f.s.sdk), done = f.settle('stop file');
        await f.run(30);
        expect(f.events).toEqual([]);
        hold.release({ stay: true });
        expect(await done).toBe(true);
        expect(f.events).toEqual(['logout 30']);
        // openBot's stop check waited for the same script, and its settle comes after it.
        const late = fake();
        holdSessionStop(late.s.sdk).release({ stay: true });
        await late.settle('stop file');
        expect(late.events).toEqual(['logout 0']);
    });

    test('a hold that ends elsewhere gets the escape', async () => {
        const f = fake(), hold = holdSessionStop(f.s.sdk), done = f.settle('fleet controller lease unavailable');
        await f.run(2);
        hold.release();
        await done;
        expect(f.events).toEqual(['escape 2', 'logout 2']);
    });

    test.each([
        'process shutdown: SIGINT', 'process shutdown: uncaughtException', 'script threw: Error', 'LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] HP_EMERGENCY(hp=4/20)',
    ])('a stop that is not planned escapes at once: %s', async reason => {
        const f = fake();
        holdSessionStop(f.s.sdk);
        await f.settle(reason);
        expect(f.events).toEqual(['escape 0', 'logout 0']);
    });

    test('a planned logout between two steps does not wait', async () => {
        const f = fake();
        holdSessionStop(f.s.sdk);
        await f.settle('session boundary before plan-07-tree-gnome-village', true);
        expect(f.events).toEqual(['escape 0', 'logout 0']);
    });

    test('an escape that never ends does not hold the settle after a forced logout', async () => {
        const f = fake();
        let settled = 0;
        const done = safeSettleSessions([f.s], false, 'stop file', { escape: () => new Promise(() => {}), settleFn: async () => { settled++; return true; } });
        await f.run(3);
        await forceOut(f.s, 'stop file', () => {}, 5);
        expect(await done).toBe(false);
        expect(settled).toBe(0);
    });

    test('a second stop for a danger ends the wait of the first one', async () => {
        const f = fake();
        holdSessionStop(f.s.sdk);
        const first = f.settle('stop file');
        await f.run(4);
        const second = f.settle('stop=hp-floor hp=4/20');
        expect(await first).toBe(true);
        expect(await second).toBe(true);
        expect(f.events).toEqual(['escape 4', 'logout 4']);
    });
});

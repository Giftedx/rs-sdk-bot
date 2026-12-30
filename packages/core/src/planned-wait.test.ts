import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activePlannedWait, PLANNED_WAIT_MAX_TICKS } from './planned-wait';
import { declaredWait, declarePlannedWait, startStatus } from './status';

test('activePlannedWait: only a valid wait, inside its own bound', () => {
    const w = { reason: 'regicide-messenger', from: 100, until: 1400 };
    expect(activePlannedWait(w, 99)).toBeNull();
    expect(activePlannedWait(w, 100)).toEqual(w);
    expect(activePlannedWait(w, 1400)).toEqual(w);
    expect(activePlannedWait(w, 1401)).toBeNull();
    expect(activePlannedWait({ ...w, until: 100 + PLANNED_WAIT_MAX_TICKS + 1 }, 200)).toBeNull();
    expect(activePlannedWait({ ...w, reason: ' ' }, 200)).toBeNull();
    expect(activePlannedWait({ ...w, from: 1.5 }, 200)).toBeNull();
    expect(activePlannedWait(null, 200)).toBeNull();
});

test('declarePlannedWait puts the wait on the status row in status ticks, logs it, and the end clears it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'planned-wait-'));
    const name = `PlannedWait${process.pid}`;
    let t = 40;
    const listeners = new Set<() => void>();
    const session: any = {
        name, tick: () => t,
        sdk: { getState: () => ({ inventory: [], skills: [] }), send: () => {} },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
    };
    const status = startStatus(session, 'localhost:8888', undefined, undefined, { dir });
    const read = () => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'));
    const lines: string[] = [];
    try {
        // A borrowed handle can count its own ticks: the row uses the status session's tick.
        const end = declarePlannedWait({ name, tick: () => 7 }, 'regicide-messenger', 1300, l => lines.push(l));
        expect(lines[0]).toBe(`PLANNED_WAIT {"reason":"regicide-messenger","maxTicks":1300,"from":40,"until":1340,"status":true}`);
        for (let i = 0; i < 5; i++) { t++; for (const l of [...listeners]) l(); }
        expect(read().plannedWait).toEqual({ reason: 'regicide-messenger', from: 40, until: 1340 });
        // The stall check of the session (bot/open.ts) reads the same wait by the account name.
        expect(declaredWait(name.toUpperCase(), 7)?.reason).toBe('regicide-messenger');
        t = 300;
        end('received');
        expect(declaredWait(name, 7)).toBeNull();
        end('again');
        expect(lines.slice(1)).toEqual(['PLANNED_WAIT_END {"reason":"regicide-messenger","outcome":"received","ticks":260}']);
        for (let i = 0; i < 5; i++) { t++; for (const l of [...listeners]) l(); }
        expect(read().plannedWait).toBeNull();
        // A bound above the cap is cut to the cap.
        declarePlannedWait(session, 'x', 99_999, l => lines.push(l))('done');
        expect(lines[2]).toContain(`"maxTicks":${PLANNED_WAIT_MAX_TICKS}`);
    } finally {
        status.stop();
        rmSync(dir, { recursive: true, force: true });
    }
});

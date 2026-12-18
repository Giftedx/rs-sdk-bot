import { describe, expect, test } from 'bun:test';
import { startIronmanSentinel } from '../src/ironman-sentinel';
import type { IronmanStatus } from '../src/ironman-status';

const iron = (ironman: boolean, reason = ironman ? 'none' : 'ground_pickup'): IronmanStatus =>
    ({ username: 'haggisiron', ironman, reason, pvpXp: 0, shopAdvantageGp: 0 });

function clock() {
    let t = 0;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let next = 1;
    return {
        now: () => t,
        setTimer: (fn: () => void, ms: number) => { const id = next++; timers.push({ at: t + ms, fn, id }); return id; },
        clearTimer: (id: unknown) => { const i = timers.findIndex(x => x.id === id); if (i >= 0) timers.splice(i, 1); },
        async advance(ms: number) {
            t += ms;
            for (;;) {
                const due = timers.filter(x => x.at <= t).sort((a, b) => a.at - b.at)[0];
                if (!due) break;
                timers.splice(timers.indexOf(due), 1);
                due.fn();
                await Promise.resolve();
                await Promise.resolve();
            }
            await new Promise(r => setTimeout(r, 0));
        },
        pending: () => timers.length,
    };
}

describe('Iron Man sentinel', () => {
    test('a loss read after a ground action reports that action and calls onLost once', async () => {
        const c = clock();
        let status = iron(true);
        let reads = 0;
        const lost: { reason: string; ops: number[] }[] = [];
        const s = startIronmanSentinel({
            account: 'HaggisIron', atStart: iron(true),
            read: async () => { reads++; return status; },
            onLost: (st, ops) => lost.push({ reason: st.reason, ops: ops.map(o => o.id) }),
            log: () => {}, afterOpMs: 3000, periodMs: 60_000, ...c,
        });
        s.noteGroundOp({ x: 2936, z: 9846, id: 563, kind: 'pickup', basis: 'SDK' });
        status = iron(false);
        await c.advance(3000);
        expect(reads).toBe(1);
        expect(lost).toEqual([{ reason: 'ground_pickup', ops: [563] }]);
        await c.advance(60_000);
        expect(lost.length).toBe(1);
        s.stop();
        expect(c.pending()).toBe(0);
    });

    test('ground actions in one window cost one read', async () => {
        const c = clock();
        let reads = 0;
        const s = startIronmanSentinel({
            account: 'HaggisIron', atStart: iron(true), read: async () => { reads++; return iron(true); },
            onLost: () => { throw Error('not lost'); }, log: () => {}, ...c,
        });
        for (let i = 0; i < 5; i++) s.noteGroundOp({ x: 1, z: 2, id: 3, kind: 'pickup', basis: 'SDK' });
        await c.advance(3000);
        expect(reads).toBe(1);
        s.stop();
    });

    test('the period read finds a loss with no ground action; no answer is not a loss', async () => {
        const c = clock();
        let status: IronmanStatus | null = null;
        const lost: string[] = [];
        const s = startIronmanSentinel({
            account: 'HaggisIron', atStart: iron(true), read: async () => status,
            onLost: st => lost.push(st.reason), log: () => {}, periodMs: 60_000, ...c,
        });
        await c.advance(60_000);
        expect(lost).toEqual([]);
        status = iron(false, 'shop_unstocked');
        await c.advance(60_000);
        expect(lost).toEqual(['shop_unstocked']);
        s.stop();
    });

    test('an account that starts the run without the status never stops it', async () => {
        const c = clock();
        const lost: string[] = [];
        const s = startIronmanSentinel({
            account: 'HaggisIron', atStart: iron(false), read: async () => iron(false),
            onLost: st => lost.push(st.reason), log: () => {}, periodMs: 60_000, ...c,
        });
        s.noteGroundOp({ op: 'take', x: 1, z: 2, id: 3, tick: 4 } as never);
        await c.advance(180_000);
        expect(lost).toEqual([]);
        s.stop();
    });
});

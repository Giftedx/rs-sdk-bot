import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import { BORROWED_FROM, forceOut, isStopOverdue, settle, STOP_LIMIT_TICKS, stopGuard, withinStopLimit } from '../src/bot';
import { deathRecoveries, settling } from '../src/bot/monitors';
import { openingsEnd } from '../src/host';
import type { Session } from '../src/inprocess';
import { waitTicks } from '../src/ticks';

/** A session in the game that the server logs out at its first logout click. */
function online(name = 'stuck') {
    let tick = 0, end!: (e: { reason: string }) => void;
    const listeners = new Set<() => void>(), seen: string[] = [], lines: string[] = [];
    const s = {
        name, tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        sdk: { getState: () => ({ tick, inGame: true, player: { index: 1, worldX: 3213, worldZ: 3422, level: 0, combat: { inCombat: false, lastDamageTick: -1 } }, nearbyNpcs: [], nearbyPlayers: [] }) },
        direct: async (a: { type: string }) => { seen.push(a.type); if (a.type === 'clickComponent') end({ reason: 'logged-out' }); return { success: true }; },
        ended: new Promise<{ reason: string }>(resolve => { end = resolve; }),
        close: async () => { seen.push('close'); },
    } as unknown as Session;
    const run = async (n: number) => { for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); } await Bun.sleep(0); };
    return { s, run, seen, lines, log: (l: string) => { lines.push(l); } };
}
/** A wait that starts in a stopped scope: it never ends. */
const parked = (s: Session): Promise<void> => {
    const stopped = new AbortController();
    stopped.abort(new Error('worker finished'));
    return executionContext.run({ signal: stopped.signal }, () => waitTicks(s, 1));
};
let lockstep: string | undefined;
beforeEach(() => { lockstep = process.env.SIM_LOCKSTEP; delete process.env.SIM_LOCKSTEP; });
afterEach(() => { if (lockstep !== undefined) process.env.SIM_LOCKSTEP = lockstep; });

test('a wait that never ends inside a stop: the limit logs the account out and the settle ends', async () => {
    const b = online(), ends: string[] = [];
    deathRecoveries.set(b.s, parked(b.s) as unknown as Promise<string>);
    const settled = settle([b.s], false, 'died', { log: b.log });
    b.s.onTick(stopGuard(b.s, { stopping: () => true, why: () => 'died', ended: d => { ends.push(d); }, log: b.log }));
    await b.run(STOP_LIMIT_TICKS - 1);
    expect(b.seen).toEqual([]);
    await b.run(1);
    expect(await settled).toBe(false);
    expect(b.seen).toEqual(['clickComponent', 'close']);
    expect(ends).toEqual([`stop overdue: ${STOP_LIMIT_TICKS} ticks, forced logout=logged-out`]);
    const result = b.lines.filter(l => l.startsWith('RESULT'));
    expect(result).toEqual(['RESULT fail stop overdue: forced logout=logged-out']);
    // The word would start the step again as after a death.
    expect(result[0]).not.toContain('died');
    expect(isStopOverdue(result[0]!)).toBe(true);
    expect(b.lines.some(l => /^STOP_OVERDUE logout=logged-out ticks=\d+ bot=stuck stop=died$/.test(l))).toBe(true);
    await b.run(STOP_LIMIT_TICKS);
    expect(ends).toHaveLength(1);
});

test('a stop that ends in time keeps its result, and a stop that was taken back starts a new count', async () => {
    const b = online(), ends: string[] = [];
    let stopping = true;
    b.s.onTick(stopGuard(b.s, { stopping: () => stopping, why: () => 'stop file', ended: d => { ends.push(d); }, log: b.log, ticks: 10 }));
    await b.run(9);
    stopping = false;
    await b.run(1);
    stopping = true;
    await b.run(9);
    expect([b.seen, ends]).toEqual([[], []]);
    expect(await settle([b.s], true, 'done', { log: b.log, logout: async () => 'logged-out' })).toBe(true);
    expect(b.lines.filter(l => l.startsWith('RESULT'))).toEqual(['RESULT ok done']);
    expect(settling.has(b.s)).toBe(true);
});

test('a script that settles with ok during the forced logout does not change its end', async () => {
    const b = online();
    const closing: (() => void)[] = [];
    b.s.close = () => new Promise<void>(resolve => { closing.push(resolve); });
    const forced = forceOut(b.s, 'died', b.log);
    await b.s.ended;
    const settled = settle([b.s], true, 'done', { log: b.log });
    const release = setInterval(() => { for (const close of closing) close(); }, 1);
    try {
        expect(await settled).toBe(false);
        expect(await forced).toBe('logged-out');
    } finally { clearInterval(release); }
    expect(b.lines.filter(l => l.startsWith('RESULT'))).toEqual(['RESULT fail stop overdue: forced logout=logged-out']);
});

test('a stop with no ticks ends on the clock, and a login lent to a step is the one that logs out', async () => {
    const b = online('lender'), lent = { name: 'lender', [BORROWED_FROM]: b.s } as unknown as Session;
    expect(await withinStopLimit([lent], 'graceful abort', new Promise<string>(() => {}), late => late, { ms: 5, log: b.log })).toBe('stop overdue: forced logout=logged-out');
    expect(b.seen).toEqual(['clickComponent', 'close']);
    // A second limit on the same login presses nothing more.
    expect(await forceOut(b.s, 'again', b.log)).toBe('logged-out');
    expect(b.seen).toEqual(['clickComponent', 'close']);
});

test('a login that never opens does not hold the end of its worker', async () => {
    expect(await openingsEnd([new Promise(() => {})], 5)).toBeUndefined();
    const timers = spyOn(globalThis, 'setTimeout');
    try { await openingsEnd([]); expect(timers).not.toHaveBeenCalled(); } finally { timers.mockRestore(); }
});

test('each scope with an own stop ends with that stop, and not with its work', () => {
    const root = join(import.meta.dir, '..', '..', '..'), missing: string[] = [];
    let scopes = 0;
    for (const dir of ['packages/core/src', 'packages/workers/src', 'scripts']) for (const file of new Bun.Glob('**/*.ts').scanSync(join(root, dir))) {
        if (file.endsWith('.test.ts')) continue;
        const text = readFileSync(join(root, dir, file), 'utf8');
        for (const m of text.matchAll(/executionContext\.run\(\{ ?\.\.\.parent/g)) {
            scopes++;
            // walk-leg.ts races its leg against the abort, and turns the rejection of a wrapped input into an answer.
            if (!file.endsWith('walk-leg.ts') && !/abortable\(/.test(text.slice(m.index, m.index + 160))) missing.push(`${dir}/${file}`);
        }
    }
    expect(missing).toEqual([]);
    expect(scopes).toBeGreaterThan(5);
});

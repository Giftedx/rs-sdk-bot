import { describe, expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { PLAN_ROWS } from '../../../scripts/ironman-live-run/plan-stages';
import { chooseWaitFillers, fillerBank, fillPlannedWait, WAIT_FILLER_TASKS, type FillerRunner } from '../src/wait-filler';

const DRAGON = 536, BIG = 532, BONES = 526;
const ARDY_SOUTH = { x: 2655, z: 3283 };

function fakeSession(o: { prayer: number; bank: Record<number, number>; at?: { x: number; z: number } }) {
    let tick = 0, xp = 500_000;
    const at = o.at ?? ARDY_SOUTH;
    const s = {
        name: 'Filler',
        tick: () => tick,
        sdk: {
            getSkill: (n: string) => (n === 'Prayer' ? { baseLevel: o.prayer } : { baseLevel: 99 }),
            getSkillXp: (n: string) => (n === 'Prayer' ? xp : 1_000_000),
            getInventory: () => [],
            getState: () => ({ player: { worldX: at.x, worldZ: at.z, level: 0 }, bank: { isOpen: false } }),
        },
        bot: { closeBank: async () => ({ success: true }) },
        bankObservation: () => ({ items: Object.entries(o.bank).map(([id, count]) => ({ id: Number(id), count })) }),
    };
    return { s: s as unknown as Session, step: () => { tick++; }, gain: (n: number) => { xp += n; } };
}

const view = (prayer: number, owned: Record<number, number>, reserve?: Record<number, number>) => ({
    level: (skill: string) => (skill === 'Prayer' ? prayer : 99), owned: (id: number) => owned[id] ?? 0, ...(reserve ? { reserve } : {}),
});

describe('chooseWaitFillers', () => {
    test('a closed board (99) or an unknown level gives no task', () => {
        expect(chooseWaitFillers(view(99, { [DRAGON]: 10, [BIG]: 10 }))).toEqual([]);
        expect(chooseWaitFillers(view(0, { [DRAGON]: 10, [BIG]: 10 }))).toEqual([]);
    });
    test('an open board spends its row items less the row reserve, dragon bones first', () => {
        expect(chooseWaitFillers(view(80, { [DRAGON]: 5, [BIG]: 20, [BONES]: 50 }))).toEqual([
            { task: 'prayer-bury', skill: 'Prayer', id: DRAGON, count: 4, keep: 1 },
            { task: 'prayer-bury', skill: 'Prayer', id: BIG, count: 20, keep: 0 },
        ]);
    });
    test('an item that a later step reserves is not spent', () => {
        expect(chooseWaitFillers(view(80, { [DRAGON]: 5, [BIG]: 20 }, { [BIG]: 20, [DRAGON]: 3 }))).toEqual([
            { task: 'prayer-bury', skill: 'Prayer', id: DRAGON, count: 2, keep: 3 },
        ]);
        expect(chooseWaitFillers(view(80, { [DRAGON]: 1 }))).toEqual([]);
    });
    test('the task table holds the pray-finish bury steps: bone ids in step order and BONE_RESERVE', () => {
        const row = PLAN_ROWS['pray-finish']!;
        if (!('steps' in row)) throw Error('pray-finish has no steps');
        const steps = row.steps.map(st => st.text).filter(t => / prayer bury /.test(t));
        const rowBones = [...new Set(steps.map(t => Number(/BONE_ID=(\d+)/.exec(t)![1])))].map((id): { id: number; keep: number } => ({
            id, keep: Number(/BONE_RESERVE=(\d+)/.exec(steps.find(t => t.includes(`BONE_ID=${id} `))!)?.[1] ?? 0),
        }));
        const task = WAIT_FILLER_TASKS.find(t => t.task === 'prayer-bury')!;
        expect(task.row).toBe('pray-finish');
        expect(task.inputs).toEqual(rowBones);
    });
});

describe('fillerBank', () => {
    test('a bank within the radius on the ground floor, else none', () => {
        expect(fillerBank({ worldX: 2653, worldZ: 3288, level: 0 })).toEqual(ARDY_SOUTH);
        expect(fillerBank({ worldX: 2653, worldZ: 3288, level: 1 })).toBeNull();
        expect(fillerBank({ worldX: 2640, worldZ: 3300, level: 0 })).toBeNull();
    });
});

describe('fillPlannedWait', () => {
    // A runner that buries one bone every 2 ticks while its stop is false, as runPrayer reads its stop before each bone.
    const burying = (f: ReturnType<typeof fakeSession>, calls: number[]): FillerRunner => async (_s, c, ctl) => {
        calls.push(c.id);
        let n = 0;
        while (!ctl.stop() && n < c.count) { f.step(); f.step(); f.gain(1800); n++; }
        return { ok: !ctl.stop(), detail: `buried=${n}` };
    };

    test('stops at the condition tick (within 2 ticks) and reports more', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 100 } });
        const calls: number[] = [], lines: string[] = [];
        const r = await fillPlannedWait(f.s, {
            reason: 'test', until: () => f.s.tick() >= 11, maxTicks: 1000, log: l => lines.push(l),
            runners: { 'prayer-bury': burying(f, calls) }, step: async () => true,
        });
        expect(calls).toEqual([DRAGON]);
        expect(f.s.tick()).toBeGreaterThanOrEqual(11);
        expect(f.s.tick()).toBeLessThanOrEqual(12);
        expect(r.more).toBe(true);
        const line = JSON.parse(lines.find(l => l.startsWith('FILLER '))!.slice(7));
        expect(line).toMatchObject({ reason: 'test', task: 'prayer-bury', item: DRAGON, outcome: 'stopped', xp: 6 * 1800, ticks: 12 });
    });

    test('a condition that fires and clears mid-task (a level-up dialog) still ends the call as stopped, with more', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 100 } });
        const calls: number[] = [], lines: string[] = [];
        // As runPrayer: the bank deposit after the stop takes a tick, and the task dismisses the dialog.
        const run: FillerRunner = async (s, c, ctl) => { const r = await burying(f, calls)(s, c, ctl); f.step(); return { ...r, ok: false }; };
        const r = await fillPlannedWait(f.s, {
            reason: 'test', until: () => f.s.tick() === 6, maxTicks: 1000, log: l => lines.push(l),
            runners: { 'prayer-bury': run }, step: async () => true,
        });
        expect(calls).toEqual([DRAGON]);
        expect(f.s.tick()).toBe(7);
        expect(r.more).toBe(true);
        expect(JSON.parse(lines[0]!.slice(7))).toMatchObject({ outcome: 'stopped', ticks: 7 });
    });

    test('a condition that has fired starts no task', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 100 } });
        const calls: number[] = [];
        const r = await fillPlannedWait(f.s, { reason: 'test', until: () => true, maxTicks: 1000, log: () => {}, runners: { 'prayer-bury': burying(f, calls) } });
        expect(calls).toEqual([]);
        expect(r).toEqual({ ran: 0, more: true, ticks: 0, xp: 0 });
    });

    test('the wait bound stops the filler', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 100 } });
        const calls: number[] = [];
        await fillPlannedWait(f.s, { reason: 'test', until: () => false, maxTicks: 20, log: () => {}, runners: { 'prayer-bury': burying(f, calls) }, step: async () => true });
        expect(f.s.tick()).toBe(20);
    });

    test('a 99 skill runs no filler and the wait goes on as before', async () => {
        const f = fakeSession({ prayer: 99, bank: { [DRAGON]: 100, [BIG]: 100 } });
        const calls: number[] = [], lines: string[] = [];
        const r = await fillPlannedWait(f.s, { reason: 'test', until: () => false, maxTicks: 1000, log: l => lines.push(l), runners: { 'prayer-bury': burying(f, calls) }, step: async () => true });
        expect(calls).toEqual([]);
        expect(r).toEqual({ ran: 0, more: false, ticks: 0, xp: 0 });
        expect(lines).toEqual(['FILLER {"reason":"test","task":"none","why":"no-task"}']);
    });

    test('a plan-needed item is not used', async () => {
        const f = fakeSession({ prayer: 80, bank: { [BIG]: 30, [BONES]: 30 } });
        const calls: number[] = [];
        const r = await fillPlannedWait(f.s, { reason: 'test', until: () => false, maxTicks: 1000, log: () => {}, reserve: { [BIG]: 30 }, runners: { 'prayer-bury': burying(f, calls) }, step: async () => true });
        expect(calls).toEqual([]);
        expect(r.ran).toBe(0);
    });

    test('runs each fitting task to its end, then reports no more', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 3, [BIG]: 2 } });
        const calls: number[] = [], lines: string[] = [];
        const bank: Record<number, number> = { [DRAGON]: 3, [BIG]: 2 };
        (f.s as any).bankObservation = () => ({ items: Object.entries(bank).map(([id, count]) => ({ id: Number(id), count })) });
        const run: FillerRunner = async (s, c, ctl) => { const r = await burying(f, calls)(s, c, ctl); bank[c.id] = c.keep; return r; };
        const r = await fillPlannedWait(f.s, { reason: 'test', until: () => false, maxTicks: 1000, log: l => lines.push(l), runners: { 'prayer-bury': run }, step: async () => true });
        expect(calls).toEqual([DRAGON, BIG]);
        expect(r).toMatchObject({ ran: 2, more: false, xp: 4 * 1800 });
        expect(lines.map(l => JSON.parse(l.slice(7)).outcome)).toEqual(['done', 'done']);
    });

    test('no bank within the radius runs no filler', async () => {
        const f = fakeSession({ prayer: 80, bank: { [DRAGON]: 100 }, at: { x: 2640, z: 3300 } });
        const calls: number[] = [], lines: string[] = [];
        const r = await fillPlannedWait(f.s, { reason: 'test', until: () => false, maxTicks: 1000, log: l => lines.push(l), runners: { 'prayer-bury': burying(f, calls) }, step: async () => true });
        expect(calls).toEqual([]);
        expect(r.more).toBe(false);
        expect(lines[0]).toContain('"why":"no-bank"');
    });
});

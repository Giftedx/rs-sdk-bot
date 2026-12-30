import { expect, test } from 'bun:test';
import { analyzeLiveStatus, hpEmergencyLine, stageStatusRole, watchText } from './live-watch';
import { defaultEatAt } from '../../packages/core/src/sustain';
import { MM_EAT_AT } from '../generated/quest-mm';

function baseStatus(overrides: Record<string, unknown> = {}) {
    return {
        tick: 100,
        pos: { x: 2599, z: 3608, level: 0 },
        hp: { now: 27, max: 99 },
        inventory: [{ id: 329, count: 1 }],
        skills: [{ name: 'Hitpoints', xp: 1491487 }],
        quests: [{ id: 10135, name: 'Horror from the Deep', state: 'started' }],
        timeline: 'i'.repeat(60),
        inputs: { strip: '0'.repeat(60), combos: [{ k: 'none', n: 60 }] },
        ...overrides,
    };
}

test('the command line names the account and the age of its state, and an old state is not healthy', () => {
    const now = 1_798_000_000_000, health = '[LIVE_HEALTH] tick=100 pos=2599,3608,0 hp=27/99';
    const at = (age: number) => watchText('HaggisNew', baseStatus({ at: now - age }), now);
    expect(at(4_000)).toMatchObject({ ok: true, text: expect.stringMatching(/^HaggisNew, the state of 4 s ago: \[LIVE_HEALTH\] tick=100 /) });
    expect(at(90_000)).toMatchObject({ ok: false, text: expect.stringMatching(/^HaggisNew, the state of 90 s ago \(no worker writes it now\): /) });
    expect(at(8_700_000).text).toStartWith(`HaggisNew, the state of 145 min ago (no worker writes it now): ${health}`);
    expect(watchText('HaggisNew', baseStatus(), now)).toMatchObject({ ok: false, text: expect.stringMatching(/^HaggisNew, a state with no time \(no worker writes it now\): /) });
    // An emergency in a fresh state is not healthy either.
    const fight = baseStatus({ at: now, hp: { now: 3, max: 99 }, player: { combat: { inCombat: true } } });
    expect(watchText('HaggisNew', fight, now)).toMatchObject({ ok: false, text: expect.stringContaining('HP_EMERGENCY') });
});

test('passive +1 HP regeneration does not reset progressTick or mask STALL_HIGH_IDLE', () => {
    const r0 = analyzeLiveStatus(baseStatus({ tick: 100, hp: { now: 27, max: 99 } }), null);
    expect(r0.snapshot.progressTick).toBe(100);

    const r1 = analyzeLiveStatus(baseStatus({ tick: 200, hp: { now: 28, max: 99 } }), r0.snapshot);
    expect(r1.snapshot.progressTick).toBe(100);

    const r2 = analyzeLiveStatus(baseStatus({ tick: 290, hp: { now: 29, max: 99 } }), r1.snapshot);
    expect(r2.snapshot.progressTick).toBe(100);
    expect(r2.ok).toBe(false);
    expect(r2.anomalies.some((a) => a.code === 'STALL_HIGH_IDLE')).toBe(true);
});

// Live Haggisnt, plan-73-qp-fenkenstrain: 595 ticks behind its own unanswered page in the boss room of Haunted Mine.
test('a dialogue that stands the same for 180 ticks counts as idle, and one that moves on does not', () => {
    const codes = (over: Record<string, unknown>, ticks: number[]) => {
        let prev = analyzeLiveStatus(baseStatus({ tick: 100, timeline: 'd'.repeat(60), ...over }), null).snapshot;
        return ticks.map(tick => {
            const r = analyzeLiveStatus(baseStatus({ tick, timeline: 'd'.repeat(60), ...over, tickStats: { currentSameDialogTicks: typeof over.same === 'function' ? over.same(tick) : undefined } }), prev);
            prev = r.snapshot;
            return r.anomalies.map(a => a.code);
        });
    };
    expect(codes({ same: (t: number) => t - 100 }, [148, 196, 244, 279, 280, 328])).toEqual([[], [], [], [], ['STALL_HIGH_IDLE'], ['STALL_HIGH_IDLE']]);
    // New words, a new choice or an answer inside the 180 ticks: progress. A row of an older worker has no count.
    expect(codes({ same: (t: number) => t - 110 }, [148, 196, 244, 280])).toEqual([[], [], [], []]);
    expect(codes({ same: () => 12 }, [148, 196, 244, 292, 340])).toEqual([[], [], [], [], []]);
    expect(codes({}, [148, 196, 244, 292, 340])).toEqual([[], [], [], [], []]);
    // A declared wait holds here too.
    expect(codes({ same: (t: number) => t - 100, plannedWait: { reason: 'page', from: 100, until: 600 } }, [148, 280, 328])).toEqual([[], [], []]);
});

test('eating food or healing >=2 HP resets progressTick', () => {
    const r0 = analyzeLiveStatus(baseStatus({ tick: 100, hp: { now: 27, max: 99 }, inventory: [{ id: 329, count: 2 }] }), null);
    const rAte = analyzeLiveStatus(baseStatus({ tick: 120, hp: { now: 28, max: 99 }, inventory: [{ id: 329, count: 1 }] }), r0.snapshot);
    expect(rAte.snapshot.progressTick).toBe(120);

    const rBigHeal = analyzeLiveStatus(baseStatus({ tick: 150, hp: { now: 36, max: 99 }, inventory: [{ id: 329, count: 1 }] }), rAte.snapshot);
    expect(rBigHeal.snapshot.progressTick).toBe(150);
});

test('a status from before the stage is stale; a shared session is a baseline; a new session is judged', () => {
    const stageStart = 1_796_996_772_117;
    expect(stageStatusRole({ at: stageStart - 1_000, started: stageStart - 60_000 }, stageStart)).toBe('stale');
    expect(stageStatusRole({ started: stageStart + 5_000 }, stageStart)).toBe('stale');
    expect(stageStatusRole({ at: stageStart + 2_000, started: stageStart - 60_000 }, stageStart)).toBe('carried');
    expect(stageStatusRole({ at: stageStart + 9_000, started: stageStart + 5_000 }, stageStart)).toBe('fresh');
});

test('a 99-HP account hit from 32 to 24 with sharks in the pack is no HP emergency: its quest eater acts first', () => {
    const r0 = analyzeLiveStatus(baseStatus({ tick: 100, hp: { now: 32, max: 99 }, inventory: [{ id: 385, count: 12 }] }), null);
    const r1 = analyzeLiveStatus(baseStatus({ tick: 101, hp: { now: 24, max: 99 }, inventory: [{ id: 385, count: 12 }] }), r0.snapshot);
    expect(r1.anomalies.some((a) => a.code === 'HP_EMERGENCY')).toBe(false);
    const r2 = analyzeLiveStatus(baseStatus({ tick: 102, hp: { now: 12, max: 99 }, inventory: [{ id: 385, count: 12 }] }), r1.snapshot);
    expect(r2.anomalies.some((a) => a.code === 'HP_EMERGENCY')).toBe(true);
});

test('every quest eat line stays above the HP_EMERGENCY line at every max HP', () => {
    for (let max = 10; max <= 99; max++) {
        expect(hpEmergencyLine(max)).toBeLessThan(defaultEatAt(max));
        expect(hpEmergencyLine(max)).toBeLessThan(Math.min(MM_EAT_AT, max));
    }
});

// Live IronKilt plan-59: regicide-prep stood at the Ardougne bank for the King's messenger, whose login timer fires
// 400-1200 ticks after the login, and STALL_HIGH_IDLE aborted it at tick 265 (.practice/swarm-logs/IronKilt.log).
test('a declared planned wait holds the stall guard inside its bound only; undeclared idle still aborts', () => {
    const at = { pos: { x: 2653, z: 3288, level: 0 }, hp: { now: 99, max: 99 } };
    const wait = { reason: 'regicide-messenger', from: 23, until: 1323 };
    const run = (extra: Record<string, unknown>, ticks: number[]) => {
        let prev = analyzeLiveStatus(baseStatus({ tick: 23, ...at, ...extra }), null);
        const out = [prev];
        for (const tick of ticks) out.push(prev = analyzeLiveStatus(baseStatus({ tick, ...at, ...extra }), prev.snapshot));
        return out;
    };
    const stall = (r: { anomalies: { code: string }[] }) => r.anomalies.some(a => a.code === 'STALL_HIGH_IDLE' || a.code === 'ZERO_PROGRESS_LOOP');
    // No declaration: the abort of the live run.
    expect(run({}, [121, 217, 265]).slice(1).some(stall)).toBe(true);
    // Declared: no stall through the bound, and the health line names the wait.
    const held = run({ plannedWait: wait }, [121, 217, 265, 600, 1000, 1323]);
    expect(held.some(stall)).toBe(false);
    expect(held.at(-1)!.summaryLine).toContain('wait=regicide-messenger<=1323');
    // Past its own bound the guard is strict again.
    expect(stall(analyzeLiveStatus(baseStatus({ tick: 1400, ...at, plannedWait: wait }), held.at(-1)!.snapshot))).toBe(true);
    // A wait over PLANNED_WAIT_MAX_TICKS, or a malformed one, is no wait.
    expect(run({ plannedWait: { ...wait, until: 23 + 3001 } }, [121, 217, 265]).slice(1).some(stall)).toBe(true);
    expect(run({ plannedWait: { reason: '', from: 23, until: 500 } }, [121, 217, 265]).slice(1).some(stall)).toBe(true);
    // HP emergencies are not held.
    const hurt = run({ plannedWait: wait, hp: { now: 30, max: 99 } }, [121]);
    const hit = analyzeLiveStatus(baseStatus({ tick: 122, ...at, plannedWait: wait, hp: { now: 9, max: 99 } }), hurt.at(-1)!.snapshot);
    expect(hit.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(true);
});

// A drop camp: 20 polls 33 ticks apart (the live runner polls each 20 s) in a 2-tile box, 10 attacks a poll, the
// inventory unchanged. `hitsDealDamage` raises Hitpoints XP each poll (a kill), else the attacks are refused.
function dropCamp(hitsDealDamage: boolean) {
    let prev = null as ReturnType<typeof analyzeLiveStatus>['snapshot'] | null;
    const codes: string[][] = [];
    for (let i = 0; i <= 20; i++) {
        const status = baseStatus({
            tick: 1000 + 33 * i,
            pos: { x: 2613 + (i % 2), z: 9485, level: 0 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Hitpoints', xp: 1_000_000 + (hitsDealDamage ? 133 * i : 0) }, { name: 'Attack', xp: 2_000_000 + (hitsDealDamage ? 400 * i : 0) }],
            inventory: [{ id: 385, count: 3 }],
            timeline: 'a'.repeat(60),
            inputs: { strip: '1'.repeat(60), combos: [{ k: 'interactNpc', n: 10 * i }] },
        });
        const r = analyzeLiveStatus(status, prev);
        prev = r.snapshot;
        codes.push(r.anomalies.map((a) => a.code));
    }
    return { codes, last: prev! };
}

test('kills that deal damage are COMBAT_STAGNATION goal progress in a drop camp with no drop for 660 ticks', () => {
    const farm = dropCamp(true);
    expect(farm.codes.flat()).not.toContain('COMBAT_STAGNATION');
    expect(farm.last.goalProgressTick).toBe(farm.last.tick);
});

test('attacks with no damage, drop or quest change for 600 ticks are still COMBAT_STAGNATION', () => {
    const refused = dropCamp(false);
    expect(refused.codes.at(-1)).toContain('COMBAT_STAGNATION');
});

test('the health line tells the ticks in which nothing ran from the idle ticks of a fight', () => {
    const line = (tickStats?: object) => analyzeLiveStatus(baseStatus({ ledger: { ticks: 1000, idle: 402 }, ...(tickStats ? { tickStats } : {}) }), null).summaryLine;
    expect(line({ standStill: 18 })).toContain(' idle=40.2% still=1.8% combos=');
    expect(line()).toContain(' idle=40.2% combos=');
});

import { expect, test } from 'bun:test';
import { analyzeLiveStatus, hpEmergencyLine, stageStatusRole } from './live-watch';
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

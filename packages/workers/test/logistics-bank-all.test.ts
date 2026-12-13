import { expect, test } from 'bun:test';
import { BANK_ALL_DEFAULT, nearTile, parseBankAllTarget, totals } from '../src/logistics/bank-all';
import { findLogisticsRole, resolveLogisticsStep } from '../src/logistics/types';

test('bank-all defaults to Varrock West and takes a tile from args or env', () => {
    expect(parseBankAllTarget([])).toEqual(BANK_ALL_DEFAULT);
    expect(BANK_ALL_DEFAULT).toEqual({ x: 3185, z: 3436, level: 0 });
    expect(parseBankAllTarget(['3092', '3243'])).toEqual({ x: 3092, z: 3243, level: 0 });
    expect(parseBankAllTarget([], { BANK_X: '3253', BANK_Z: '3420' })).toEqual({ x: 3253, z: 3420, level: 0 });
    expect(() => parseBankAllTarget(['x', '1'])).toThrow('invalid bank tile');
});

test('bank-all treats the walk as done within reach on the same floor only', () => {
    expect(nearTile({ worldX: 3185, worldZ: 3436, level: 0 }, BANK_ALL_DEFAULT)).toBe(true);
    expect(nearTile({ worldX: 3180, worldZ: 3441, level: 0 }, BANK_ALL_DEFAULT)).toBe(true);
    expect(nearTile({ worldX: 3178, worldZ: 3436, level: 0 }, BANK_ALL_DEFAULT)).toBe(false);
    expect(nearTile({ worldX: 3185, worldZ: 3436, level: 1 }, BANK_ALL_DEFAULT)).toBe(false);
    expect(nearTile(undefined, BANK_ALL_DEFAULT)).toBe(false);
});

test('totals sums stacks of one id across pack and worn rows', () => {
    expect([...totals([{ id: 995, count: 10 }, { id: 1, count: 1 }, { id: 995, count: 5 }])]).toEqual([[995, 15], [1, 1]]);
});

test('bank-all preserves the Ikov boots through the worn-to-pack conversion and detects a missing pair', () => {
    const worn = { id: 89, count: 1 }, carried = { id: 88, count: 1 };
    expect(totals([worn])).toEqual(totals([carried]));
    expect(totals([worn, carried]).get(88)).toBe(2);
    expect(totals([worn, carried])).not.toEqual(totals([carried]));
    expect(totals([worn])).not.toEqual(totals([{ id: 90, count: 1 }]));
});

test('bank-all is a walk role of aio-logistics and resolves to a step', () => {
    expect(findLogisticsRole('bank-all')?.operation).toBe('walk');
    const step = resolveLogisticsStep('bank-all', []);
    expect(step.args[0]).toBe('bank-all');
});

test('bank-all treats only search timeouts as a reason to walk a hub leg', async () => {
    const { searchTimedOut } = await import('../src/logistics/bank-all');
    expect(searchTimedOut({ ok: false, reason: 'precondition', detail: 'no route (search over 15000 ms) to 3185,3436,0' })).toBe(true);
    expect(searchTimedOut({ ok: false, reason: 'timeout', detail: 'route-service timeout (25063 ms)' })).toBe(true);
    expect(searchTimedOut({ ok: false, reason: 'precondition', detail: 'no route to 3185,3436,0' })).toBe(false);
    expect(searchTimedOut({ ok: true })).toBe(false);
});

test('bank-all picks the nearest hub that cuts the walk to Varrock West', async () => {
    const { nextHub, BANK_ALL_DEFAULT } = await import('../src/logistics/bank-all');
    // From Ardougne market the nearest cutting hub outside Kandarin is Falador West, then Falador East.
    expect(nextHub({ x: 2665, z: 3292, level: 0 }, BANK_ALL_DEFAULT)).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(nextHub({ x: 2809, z: 3441, level: 0 }, BANK_ALL_DEFAULT)).toEqual({ x: 2946, z: 3368, level: 0 });
    expect(nextHub({ x: 2946, z: 3368, level: 0 }, BANK_ALL_DEFAULT)).toEqual({ x: 3013, z: 3355, level: 0 });
    // Next to the target, or on another floor, no hub cuts the walk.
    expect(nextHub({ x: 3180, z: 3430, level: 0 }, BANK_ALL_DEFAULT)).toBeNull();
    expect(nextHub({ x: 2665, z: 3292, level: 1 }, BANK_ALL_DEFAULT)).toBeNull();
});

test('bank-all never picks a Kandarin hub for an eastern target (the ferry rule walks it back to Ardougne North)', async () => {
    const { nextHub, BANK_ALL_DEFAULT } = await import('../src/logistics/bank-all');
    // RearEntry looped Ardougne North <-> Seers: from Ardougne North, Seers and Catherby are no longer legs.
    const fromArdougne = nextHub({ x: 2619, z: 3332, level: 0 }, BANK_ALL_DEFAULT);
    expect(fromArdougne).not.toEqual({ x: 2727, z: 3492, level: 0 });
    expect(fromArdougne).not.toEqual({ x: 2809, z: 3441, level: 0 });
    expect(fromArdougne === null || fromArdougne.x >= 2870).toBe(true);
    // A western target may still use a Kandarin hub.
    expect(nextHub({ x: 3185, z: 3436, level: 0 }, { x: 2619, z: 3332, level: 0 })).not.toBeNull();
});

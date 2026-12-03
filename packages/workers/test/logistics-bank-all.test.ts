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

test('bank-all is a walk role of aio-logistics and resolves to a step', () => {
    expect(findLogisticsRole('bank-all')?.operation).toBe('walk');
    const step = resolveLogisticsStep('bank-all', []);
    expect(step.args[0]).toBe('bank-all');
});

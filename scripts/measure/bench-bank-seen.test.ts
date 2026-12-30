import { expect, test } from 'bun:test';
import { parseStatusView } from '../ironman-live-run/plan-row-live';
import { accountSeenRow, bankSeenRow, passedOffline, startPreset } from './bench-exec';

test('a bank-seen status row holds the preset bank with names, on the bench server, seen at its write time', () => {
    const row = bankSeenRow('aiobx1', '127.0.0.1:8890', [{ id: 995, count: 200 }, { id: 1351, count: 1 }, { id: 2357, count: 0 }], 1_000);
    // status.ts loads a prior bank only for the same name and server, with bankAt > 0, at >= bankAt and named rows of count > 0.
    expect(row).toEqual({
        name: 'aiobx1', server: '127.0.0.1:8890', at: 1_000, bankAt: 1_000,
        bank: [{ id: 995, name: 'item 995', count: 200 }, { id: 1351, name: 'item 1351', count: 1 }],
    });
});

test('the row of a run that starts again reads back as its skills, its goods and a seen bank', () => {
    const row = accountSeenRow('aiobx1', '127.0.0.1:8890', { skills: { Thieving: 99 }, inventory: [{ id: 563, count: 40 }], equipment: [{ id: 1231, count: 1, slot: 3 }], bank: [{ id: 563, count: 2 }] }, 1_000);
    const view = parseStatusView(row, 'aiobx1')!;
    expect([view.bankObserved, view.skills.Thieving, view.ownedCounts!.get(563), view.ownedCounts!.get(1231)]).toEqual([true, 998_458, 42, 1]);
});

test('a save from before the new map has no fixed start tile, and a later save must start on its own', () => {
    const position = { x: 3245, z: 3245, level: 0 };
    expect(startPreset({ position, vars: {} })).toEqual({});
    expect(startPreset({ position, vars: { 1004: 1 } })).toEqual({ position });
    expect(startPreset()).toEqual({});
});

test('a row passes without a login only when it skipped every step and its receipt passed', () => {
    const row = 'PLAN_ROW_OFFLINE {"stage":"plan-31-wc-36-unlock","skipped":1}\n', done = 'RESULT ok live scripts/ironman-live-run/plan-row-live.ts complete offline\n';
    expect(passedOffline(row + done)).toBe(true);
    expect(passedOffline(row + 'RESULT fail Error: outputs not met: qp 0 < 147\n')).toBe(false);
    expect(passedOffline('START 3245 3245 0\n' + row + done)).toBe(false);
    expect(passedOffline(done)).toBe(false);
});

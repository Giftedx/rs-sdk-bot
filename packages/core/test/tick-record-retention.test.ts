// The tick records of the Iron Man run accounts stay past the age and count limits until MoreHaggis passes their rows
// (tick-record.ts ironmanRecordHeld), within their own byte cap.
import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanHeldIn, ironmanReceiptsFile, ironmanRecordHeld, pruneRecords, pruneRecordTree, stageRowId } from '../src/tick-record';

const T0 = Date.parse('2026-12-17T12:00:00Z');
const receipt = (stage: string, account: string, from: number, to: number, pass: boolean) =>
    JSON.stringify({ stage, account, startedAt: new Date(from).toISOString(), finishedAt: new Date(to).toISOString(), pass });
const name = (account: string, start: number) => `${account}-${start}.ticks.ndjson.gz`;

test('stageRowId takes the plan prefix off a stage id', () => {
    expect(stageRowId('plan-32-qp-free-early')).toBe('qp-free-early');
    expect(stageRowId('manual-04b-waterfall')).toBe('waterfall');
});

test('a record of an Iron Man run account stays until MoreHaggis passes each row that it holds', () => {
    const lines = [
        receipt('plan-32-qp-free-early', 'HaggisIron', T0, T0 + 600_000, true),
        receipt('plan-33-qp-early-xp', 'HaggisIron', T0 + 600_000, T0 + 1_200_000, true),
    ];
    const before = ironmanRecordHeld(lines.join('\n'));
    const inFirst = name('haggisiron', T0 + 1_000);
    const carried = name('haggisiron', T0 + 2_000);
    expect(before(inFirst, T0 + 500_000)).toBe(true);
    expect(before(carried, T0 + 1_100_000)).toBe(true);
    // Another account's record, and a bench account, never stay.
    expect(before(name('aiobf_rs4h1', T0 + 1_000), T0 + 500_000)).toBe(false);

    const after = ironmanRecordHeld([...lines, receipt('plan-01-qp-free-early', 'MoreHaggis', T0 + 9e6, T0 + 9.5e6, true)].join('\n'));
    expect(after(inFirst, T0 + 500_000)).toBe(false);
    // A carried session also holds qp-early-xp, which MoreHaggis has not passed.
    expect(after(carried, T0 + 1_100_000)).toBe(true);

    const failed = ironmanRecordHeld([...lines, receipt('plan-01-qp-free-early', 'MoreHaggis', T0 + 9e6, T0 + 9.5e6, false)].join('\n'));
    expect(failed(inFirst, T0 + 500_000)).toBe(true);
});

test('a record with no receipt, or one that runs past its last receipt, stays', () => {
    const held = ironmanRecordHeld([
        receipt('plan-32-qp-free-early', 'IronKilt', T0, T0 + 600_000, true),
        receipt('plan-32-qp-free-early', 'MoreHaggis', T0 + 9e6, T0 + 9.5e6, true),
        'not json',
    ].join('\n'));
    expect(held(name('ironkilt', T0 - 5e6), T0 - 4e6)).toBe(true);
    expect(held(name('ironkilt', T0 + 1_000), T0 + 2_000_000)).toBe(true);
    expect(held(name('ironkilt', T0 + 1_000), T0 + 600_000 + 30_000)).toBe(false);
});

test('pruning keeps held records past the age and count limits, within their own byte cap', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tick-retention-'));
    try {
        const dir = join(root, '.practice', 'ticks', 'aio-skiller');
        mkdirSync(dir, { recursive: true });
        const now = T0 + 10 * 86_400_000;
        const old = (n: number) => (T0 - n * 60_000) / 1000;
        const files = ['ironkilt-1.ticks.ndjson.gz', 'ironkilt-2.ticks.ndjson.gz', 'ironkilt-3.ticks.ndjson.gz', 'bench-1.ticks.ndjson.gz'];
        files.forEach((f, i) => {
            writeFileSync(join(dir, f), Buffer.alloc(100));
            utimesSync(join(dir, f), old(10 - i), old(10 - i));
        });
        mkdirSync(join(root, '.practice', 'ironman-live-run', 'receipts'), { recursive: true });
        writeFileSync(ironmanReceiptsFile(root), '');
        const held = await ironmanHeldIn(root);

        await pruneRecords(dir, 0, undefined, held);
        expect(files.map(f => existsSync(join(dir, f)))).toEqual([true, true, true, false]);

        writeFileSync(join(dir, 'bench-2.ticks.ndjson.gz'), Buffer.alloc(100));
        utimesSync(join(dir, 'bench-2.ticks.ndjson.gz'), old(1), old(1));
        const removed = await pruneRecordTree(join(root, '.practice', 'ticks'), { now, held, heldMaxBytes: 200 });
        // bench-2 is past the 3-day age; ironkilt-1, the oldest held record, goes to bring the held bytes to the cap.
        expect(removed).toBe(2);
        expect(['ironkilt-1', 'ironkilt-2', 'ironkilt-3', 'bench-2'].map(f => existsSync(join(dir, `${f}.ticks.ndjson.gz`)))).toEqual([false, true, true, false]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('with no receipts file every record of an Iron Man run account stays', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tick-retention-'));
    try {
        const held = await ironmanHeldIn(root);
        expect(held(name('morehaggis', T0), T0)).toBe(true);
        expect(held(name('weequickie', T0), T0)).toBe(false);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

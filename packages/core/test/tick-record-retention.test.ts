// The tick records of the Iron Man run accounts stay past the age and count limits (tick-record.ts ironmanRecordHeld),
// within their own byte cap.
import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanRecordHeld, pruneRecords, pruneRecordTree, stageRowId } from '../src/tick-record';

const T0 = Date.parse('2026-12-17T12:00:00Z');
const name = (account: string, start: number) => `${account}-${start}.ticks.ndjson.gz`;

test('stageRowId takes the plan prefix off a stage id', () => {
    expect(stageRowId('plan-32-qp-free-early')).toBe('qp-free-early');
    expect(stageRowId('manual-04b-waterfall')).toBe('waterfall');
});

test('each record of an Iron Man run account stays, whatever another run has passed', () => {
    for (const account of ['haggisnew', 'haggisiron', 'morehaggis']) expect(ironmanRecordHeld(name(account, T0))).toBe(true);
    expect(ironmanRecordHeld(join('ticks', 'aio-quester', name('haggisnew', T0)))).toBe(true);
    // Another account's record, a bench account's record and a file that is no record never stay.
    for (const file of [name('weequickie', T0), name('aiobf_rs4h1', T0), 'haggisnew.log']) expect(ironmanRecordHeld(file)).toBe(false);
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

        await pruneRecords(dir, 0, undefined, ironmanRecordHeld);
        expect(files.map(f => existsSync(join(dir, f)))).toEqual([true, true, true, false]);

        writeFileSync(join(dir, 'bench-2.ticks.ndjson.gz'), Buffer.alloc(100));
        utimesSync(join(dir, 'bench-2.ticks.ndjson.gz'), old(1), old(1));
        const removed = await pruneRecordTree(join(root, '.practice', 'ticks'), { now, held: ironmanRecordHeld, heldMaxBytes: 200 });
        // bench-2 is past the 3-day age; ironkilt-1, the oldest held record, goes to bring the held bytes to the cap.
        expect(removed).toBe(2);
        expect(['ironkilt-1', 'ironkilt-2', 'ironkilt-3', 'bench-2'].map(f => existsSync(join(dir, `${f}.ticks.ndjson.gz`)))).toEqual([false, true, true, false]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

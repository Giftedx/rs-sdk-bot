// The tick record lines that the row measure reads (tools/ironman-stage-review.ts --measure): the client opcodes of
// each tick (`n`), the plan row marks (`m`, meta.row), and the trace folder of a traced route-chain stage. The shim
// side of the `n` lines is in packages/core/src/inprocess/opcode-tap.test.ts.
import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { createTickRecorder, markRecords, readRecord, tickRecorder } from '../src/tick-record';

const meta = { account: 'Marker', server: 'localhost:8888', script: 'scripts/fixture.ts', argv: [], startedAt: 1 };

test('traced practice retains compressed history and flushes late actions, ordinary records keep the raw bound', async () => {
    const root = mkdtempSync(join(tmpdir(), 'trace-budget-'));
    try {
        for (const trace of [true, false]) {
            const rec = createTickRecorder(meta, {
                root, maxBytes: 256 * 1024,
                env: { TICK_RECORD_DIR: join(root, String(trace)), ...(trace ? { BENCH_TRACE: root } : {}) },
            })!;
            for (let t = 1; t <= 12; t++) {
                rec.publish(t, { tick: t, text: String(t).repeat(65_536) }, 's');
                await new Promise<void>(resolve => setTimeout(resolve, 5));
            }
            rec.mark('slayer-99');
            rec.action(12, 1, { type: 'walkTo' }, false);
            rec.packets(12, [1, 2]);
            rec.result(12, 1, { success: true });
            rec.end(12, 'logged-out');
            await rec.flushed;
            const lines = readRecord(rec.file);
            expect(rec.stats().cut).toBe(!trace);
            expect(lines.at(-1)).toMatchObject({ k: 'end', ticks: 12 });
            if (trace) {
                expect(lines.filter(l => l.k === 's').map(l => l.t)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
                expect(lines.slice(-5).map(l => l.k)).toEqual(['m', 'a', 'n', 'r', 'end']);
            } else expect(lines.at(-2).k).toBe('cut');
        }
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a record writes the opcodes of a tick and a row mark at the last published tick', () => {
    const lines: any[] = [];
    const r = tickRecorder(meta, { write: l => lines.push(JSON.parse(l)), close() {} });
    r.publish(4, { tick: 4 }, 's');
    r.packets(4, []);
    r.packets(4, [ClientProt.MOVE_GAMECLICK, ClientProt.OPLOC1]);
    r.mark('waterfall');
    r.mark('waterfall', 'scripts/route/stall-cakes.ts 15');
    r.end(5, 'logged-out');
    expect(lines.map(l => l.k)).toEqual(['meta', 's', 'n', 'm', 'm', 'end']);
    expect(lines[2]).toEqual({ k: 'n', t: 4, ops: [ClientProt.MOVE_GAMECLICK, ClientProt.OPLOC1] });
    expect(lines[3]).toEqual({ k: 'm', t: 4, row: 'waterfall' });
    expect(lines[4]).toEqual({ k: 'm', t: 4, row: 'waterfall', step: 'scripts/route/stall-cakes.ts 15' });
});

test('markRecords marks each open record, names the row in a later record, and skips an ended one', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tick-rows-'));
    try {
        const a: any[] = [], b: any[] = [];
        const open = tickRecorder(meta, { write: l => a.push(JSON.parse(l)), close() {} });
        const ended = tickRecorder(meta, { write: l => b.push(JSON.parse(l)), close() {} });
        ended.end(0, 'logged-out');
        open.publish(9, { tick: 9 }, 's');
        markRecords('fight-arena');
        expect(a.at(-1)).toEqual({ k: 'm', t: 9, row: 'fight-arena' });
        expect(b.map(l => l.k)).toEqual(['meta', 'end']);
        open.end(10, 'logged-out');
        const dir = join(root, 'trace-ticks');
        const rec = createTickRecorder({ ...meta, startedAt: 2 }, { root, env: { TICK_RECORD_DIR: dir } })!;
        rec.end(0, 'logged-out');
        await rec.flushed;
        expect(existsSync(join(root, '.practice'))).toBe(false);
        const [sub] = readdirSync(dir);
        const [file] = readdirSync(join(dir, sub!));
        expect(readRecord(join(dir, sub!, file!))[0]).toMatchObject({ k: 'meta', row: 'fight-arena' });
    } finally { rmSync(root, { recursive: true, force: true }); }
});

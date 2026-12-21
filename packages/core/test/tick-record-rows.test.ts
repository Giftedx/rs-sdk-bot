// The tick record lines that the row measure reads (tools/ironman-stage-review.ts --measure): the client opcodes of
// each tick (`n`), the plan row marks (`m`, meta.row), and the trace folder of a traced route-chain stage. The shim
// side of the `n` lines is in packages/core/src/inprocess/opcode-tap.test.ts.
import { expect, test } from 'bun:test';
import { createReadStream, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { constants as zlibConstants, createGunzip } from 'node:zlib';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { createTickRecorder, FAST_STATE_RECORD_KEY, markRecords, readRecord, stateDelta, tagStateCache, tagStateFastJson, tickRecorder, type FastStateRecord } from '../src/tick-record';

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

test('tickRecorder cache-token and primitive fast paths match stateDelta across removals, NaN/Infinity/-0, non-JSON toJSON, and re-added tokens', () => {
    let stringifyCalls = 0;
    const makeTracked = (value: number, tok: number) =>
        tagStateCache({ toJSON() { stringifyCalls++; return { value }; } }, tok);

    const states: Record<string, unknown>[] = [
        { tick: 1, n: NaN, z: 0, inf: Infinity, arr: tagStateCache([1, 2], 101), tracked: makeTracked(10, 201), drop: tagStateCache({ toJSON: () => undefined }, 301) },
        // Same cache tokens & primitives (-0 === 0, Infinity === Infinity, NaN falls through to "null").
        { tick: 2, n: NaN, z: -0, inf: Infinity, arr: tagStateCache([1, 2], 101), tracked: makeTracked(10, 201), drop: tagStateCache({ toJSON: () => undefined }, 301) },
        // NaN -> null ("null" === "null", no diff), arr removed -> x:["arr"], tracked same token.
        { tick: 3, n: null, z: 0, inf: Infinity, tracked: makeTracked(10, 201) },
        // Re-add arr with the SAME token 101 after removal; swap tracked from object to primitive.
        { tick: 4, n: null, z: 0, inf: Infinity, arr: tagStateCache([1, 2], 101), tracked: 42 },
        // Swap tracked back from primitive to object with SAME old token 201; new token 102 for arr.
        { tick: 5, n: 0, z: 1, inf: 1, arr: tagStateCache([1, 2, 3], 102), tracked: makeTracked(10, 201) },
    ];

    const recorded: string[] = [];
    const rec = tickRecorder(meta, { write: l => recorded.push(l), close() {} });
    const refPrev = new Map<string, string>();
    const expected: string[] = [];

    for (let i = 0; i < states.length; i++) {
        const t = i + 1;
        const st = states[i]!;
        rec.publish(t, st, 's');
        const beforeRef = stringifyCalls;
        const delta = stateDelta(refPrev, st);
        expected.push(JSON.stringify({ k: 's', t, d: delta.d, ...(delta.x ? { x: delta.x } : {}) }) + '\n');
        stringifyCalls = beforeRef; // ignore reference calls when counting recorder calls
    }
    rec.end(states.length, 'done');

    const actual = recorded.filter(l => l.startsWith('{"k":"s"'));
    expect(actual).toEqual(expected);
    // tracked (tok 201) was stringified on tick 1 and tick 5 (after primitive swap), skipped on ticks 2 and 3.
    expect(stringifyCalls).toBe(2);
});

test('tickRecorder tagStateFastJson and batched createTickRecorder flush match stateDelta byte-for-byte', async () => {
    let fastCalls = 0;
    const makeFast = (items: { id: number; name: string; reachable?: boolean }[], tok?: number) => {
        const arr = items.map(x => ({ ...x }));
        if (tok !== undefined) tagStateCache(arr, tok);
        return tagStateFastJson(arr, () => {
            fastCalls++;
            return '[' + arr.map(x =>
                `{"id":${x.id},"name":${JSON.stringify(x.name)}${x.reachable === undefined ? '' : `,"reachable":${x.reachable}`}}`,
            ).join(',') + ']';
        });
    };

    const states = [
        { tick: 1, locs: makeFast([{ id: 1, name: 'Tree "Oak" \\ 1', reachable: true }, { id: 2, name: 'Door' }], 10) },
        { tick: 2, locs: makeFast([{ id: 1, name: 'Tree "Oak" \\ 1', reachable: true }, { id: 2, name: 'Door' }], 10) },
        { tick: 3, locs: makeFast([{ id: 1, name: 'Tree "Oak" \\ 1', reachable: false }], 11) },
        { tick: 4 },
        { tick: 5, locs: makeFast([{ id: 1, name: 'Tree "Oak" \\ 1', reachable: false }], 11) },
    ];
    const recorded: string[] = [];
    const expected: string[] = [];
    const refPrev = new Map<string, string>();
    const rec = tickRecorder(meta, { write: l => recorded.push(l), close() {} });
    for (let i = 0; i < states.length; i++) {
        const t = i + 1;
        const st = states[i]!;
        rec.publish(t, st, 's');
        const delta = stateDelta(refPrev, st);
        expected.push(JSON.stringify({ k: 's', t, d: delta.d, ...(delta.x ? { x: delta.x } : {}) }) + '\n');
    }
    rec.end(states.length, 'done');
    expect(recorded.filter(l => l.startsWith('{"k":"s"'))).toEqual(expected);
    // Called on ticks 1, 3, and 5 (after removal); skipped on tick 2 via token 10.
    expect(fastCalls).toBe(3);

    // Verify batched gzip flushing for both plain (trace=false) and multi-chunk (>64 KiB) records.
    const root = mkdtempSync(join(tmpdir(), 'tick-batch-'));
    try {
        const plainRec = createTickRecorder(meta, { root, env: { TICK_RECORD: '1' } })!;
        const pad = 'x'.repeat(2048);
        for (let t = 1; t <= 45; t++) {
            plainRec.publish(t, { tick: t, payload: `${pad}-${t}` }, 's');
        }
        plainRec.end(45, 'done');
        await plainRec.flushed;
        const rows = readRecord(plainRec.file);
        const sRows = rows.filter(r => r.k === 's');
        expect(sRows).toHaveLength(45);
        expect(sRows[0].d.payload).toBe(`${pad}-1`);
        expect(sRows[44].d.payload).toBe(`${pad}-45`);
        expect(rows[rows.length - 1]).toMatchObject({ k: 'end', t: 45, ticks: 45 });

        // Verify multi-member async gzip (>600 KiB across multiple 256 KiB members) decodes identically
        // under both gunzipSync (readRecord) and streaming createGunzip({ finishFlush: Z_SYNC_FLUSH }),
        // and enforces exact UTF-8 byte budgets for multi-byte chars near maxBytes.
        const bigRec = createTickRecorder({ ...meta, startedAt: 99 }, { root, env: { TICK_RECORD: '1' } })!;
        const bigPad = 'y'.repeat(16_000);
        for (let t = 1; t <= 42; t++) {
            bigRec.publish(t, { tick: t, payload: `${bigPad}-${t}` }, 's');
        }
        bigRec.end(42, 'done');
        await bigRec.flushed;
        const bigRows = readRecord(bigRec.file);
        const bigSRows = bigRows.filter(r => r.k === 's');
        expect(bigSRows).toHaveLength(42);
        expect(bigSRows.map(r => r.t)).toEqual(Array.from({ length: 42 }, (_, i) => i + 1));
        let streamed = '';
        for await (const chunk of createReadStream(bigRec.file).pipe(createGunzip({ finishFlush: zlibConstants.Z_SYNC_FLUSH }))) {
            streamed += chunk.toString('utf8');
        }
        expect(streamed.split('\n').filter(Boolean).map(l => JSON.parse(l))).toEqual(bigRows);

        // Multi-byte UTF-8 ('€' = 3 bytes/char) near maxBytes must still enforce exact Buffer.byteLength cap.
        const utfRec = createTickRecorder({ ...meta, startedAt: 100 }, {
            root,
            maxBytes: 1024,
            env: { TICK_RECORD_DIR: join(root, 'utf'), BENCH_TRACE: root },
        })!;
        utfRec.publish(1, { tick: 1, text: '€'.repeat(350) }, 's');
        utfRec.end(1, 'done');
        await utfRec.flushed;
        expect(utfRec.stats().cut).toBe(true);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('tickRecorder FAST_STATE_RECORD_KEY skips unchanged lazy getters, handles removals, and falls back when isCurrent is false', () => {
    const keys = ['tick', 'lazy', 'opt'] as const;
    let lazyReads = 0;
    let currentObj: object | null = null;
    const tokens = new Int32Array(keys.length);
    const fastRecord: FastStateRecord = {
        keys,
        tokens,
        isCurrent: st => st === currentObj,
    };
    const makeState = (tick: number, lazyVal: unknown, lazyTok: number, opt?: string) => {
        const st: Record<string, unknown> = { tick, lazy: null, opt };
        Object.defineProperty(st, 'lazy', {
            enumerable: true,
            configurable: true,
            get() {
                lazyReads++;
                Object.defineProperty(this, 'lazy', { value: lazyVal, enumerable: true, writable: true, configurable: true });
                return lazyVal;
            },
        });
        tokens[0] = 0;
        tokens[1] = lazyTok;
        tokens[2] = 0;
        (st as Record<symbol, unknown>)[FAST_STATE_RECORD_KEY] = fastRecord;
        return st;
    };

    const recorded: string[] = [];
    const rec = tickRecorder(meta, { write: l => recorded.push(l), close() {} });
    const refPrev = new Map<string, string>();
    const expected: string[] = [];

    // Tick 1: first publish materializes lazy once (slot has no prior text).
    const s1 = makeState(1, [1, 2], 501, 'a');
    currentObj = s1;
    rec.publish(1, s1, 's');
    currentObj = null;
    expect(lazyReads).toBe(1);
    let delta = stateDelta(refPrev, { tick: 1, lazy: [1, 2], opt: 'a' });
    expected.push(JSON.stringify({ k: 's', t: 1, d: delta.d }) + '\n');

    // Tick 2: same token 501 skips lazy getter completely while removing `opt`.
    const s2 = makeState(2, [1, 2], 501, undefined);
    currentObj = s2;
    rec.publish(2, s2, 's');
    currentObj = null;
    expect(lazyReads).toBe(1);
    expect(typeof Object.getOwnPropertyDescriptor(s2, 'lazy')?.get).toBe('function');
    delta = stateDelta(refPrev, { tick: 2, lazy: [1, 2], opt: undefined });
    expected.push(JSON.stringify({ k: 's', t: 2, d: delta.d, ...(delta.x ? { x: delta.x } : {}) }) + '\n');

    // Tick 3: bumped token 502 materializes lazy once and emits new value.
    const s3 = makeState(3, [1, 2, 3], 502, 'b');
    currentObj = s3;
    rec.publish(3, s3, 's');
    currentObj = null;
    expect(lazyReads).toBe(2);
    delta = stateDelta(refPrev, { tick: 3, lazy: [1, 2, 3], opt: 'b' });
    expected.push(JSON.stringify({ k: 's', t: 3, d: delta.d }) + '\n');

    // Tick 4: stale state (isCurrent=false) mutated with extra key falls back to full Object.keys path.
    const s4 = makeState(4, [9], 502, 'b');
    s4.extra = 77;
    currentObj = null;
    rec.publish(4, s4, 's');
    expect(lazyReads).toBe(3);
    delta = stateDelta(refPrev, { tick: 4, lazy: [9], opt: 'b', extra: 77 });
    expected.push(JSON.stringify({ k: 's', t: 4, d: delta.d }) + '\n');

    rec.end(4, 'done');
    expect(recorded.filter(l => l.startsWith('{"k":"s"'))).toEqual(expected);
});

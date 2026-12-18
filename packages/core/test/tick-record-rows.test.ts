// The tick record lines that the row measure reads (tools/ironman-stage-review.ts --measure): the client opcodes of
// each tick (`n`), the plan row marks (`m`, meta.row), and the trace folder of a traced route-chain stage.
import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { opcodeTap } from '../src/inprocess/packet-counts';
import { createShim } from '../src/inprocess/shim';
import { vendor } from '../src/inprocess/transport';
import { createTickRecorder, markRecords, readRecord, tickRecorder } from '../src/tick-record';

const meta = { account: 'Marker', server: 'localhost:8888', script: 'scripts/fixture.ts', argv: [], startedAt: 1 };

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

test('the shim records the opcodes each tick encoded before the next tick, and restores the encoder at stop', async () => {
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as
        new (data: Uint8Array) => { p1Enc(opcode: number): void };
    const out = new Packet(new Uint8Array(256));
    const encode = out.p1Enc;
    let onTick: (() => void) | null = null;
    const client = {
        conn: { out, stream: { socket: { readyState: 1, send() {} } } },
        setOnGameTickCallback(cb: (() => void) | null) { onTick = cb; },
        executeBotAction() { return { success: true }; },
        collectBotState(tick: number) { return { tick, inGame: true, skills: [], inventory: [] }; },
    };
    const sdk = new BotSDK({ botUsername: 'Marker', password: 'x', autoLaunchBrowser: false, autoReconnect: false } as any);
    const shim = createShim(client as any, sdk);
    const lines: any[] = [];
    shim.start();
    shim.record(tickRecorder(meta, { write: l => lines.push(JSON.parse(l)), close() {} }));
    onTick!();
    out.p1Enc(ClientProt.MOVE_GAMECLICK);
    out.p1Enc(ClientProt.OPLOC1);
    onTick!();
    onTick!();
    out.p1Enc(ClientProt.NO_TIMEOUT);
    shim.stop('logged-out');
    expect(out.p1Enc).toBe(encode);
    const kinds = lines.map(l => `${l.k}${l.t ?? ''}`);
    expect(kinds).toEqual(['meta', 'p0', 's1', 'n1', 's2', 's3', 'n3', 'end3']);
    expect(lines.find(l => l.k === 'n' && l.t === 1).ops).toEqual([ClientProt.MOVE_GAMECLICK, ClientProt.OPLOC1]);
    expect(lines.find(l => l.k === 'n' && l.t === 3).ops).toEqual([ClientProt.NO_TIMEOUT]);
});

test('the tap is absent with no encoder and counts nothing after restore', async () => {
    expect(opcodeTap({} as any)).toBeUndefined();
    const out = { p1Enc(_opcode: number) {} };
    const tap = opcodeTap({ conn: { out } } as any)!;
    out.p1Enc(1);
    expect(tap.take()).toEqual([1]);
    expect(tap.take()).toEqual([]);
    tap.restore();
    out.p1Enc(2);
    expect(tap.take()).toEqual([]);
});

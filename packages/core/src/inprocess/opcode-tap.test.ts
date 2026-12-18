// The client opcodes of each tick in a tick record (`n` lines, packages/core/src/tick-record.ts): the shim writes them
// from the packet-counts tap before the next tick, and puts the encoder back when it stops.
import { expect, test } from 'bun:test';
import { BotSDK } from '../../../../vendor/rs-sdk/sdk/index';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { tickRecorder } from '../tick-record';
import { opcodeTap } from './packet-counts';
import { createShim } from './shim';
import { vendor } from './transport';

const meta = { account: 'Marker', server: 'localhost:8888', script: 'scripts/fixture.ts', argv: [], startedAt: 1 };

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

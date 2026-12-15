import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotSDK } from '../../../../vendor/rs-sdk/sdk/index';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { practicePacketCounts } from './packet-counts';
import { createShim } from './shim';
import { vendor } from './transport';

async function fixture() {
    const Packet = (await import(vendor('server/webclient/src/io/Packet.ts'))).default as
        new (data: Uint8Array) => { p1Enc(opcode: number): void };
    const dir = mkdtempSync(join(tmpdir(), 'lockstep-counts-'));
    const name = 'main-fixture';
    const env = { SIM_LOCKSTEP: '1', BENCH_PACKET_COUNTS: '1', SIM_ACK_FILE: join(dir, 'case.ack'), SIM_PACKET_MAIN: name };
    const out = new Packet(new Uint8Array(2048));
    const socket = { readyState: 1, protocol: 'private-marker', send(_data: string) {
        if (this.readyState !== 1) throw Error('private-marker');
    } };
    let onTick: (() => void) | null = null;
    const client = {
        conn: { out, stream: { socket } }, packetsReceived: 0,
        setOnGameTickCallback(cb: (() => void) | null) { onTick = cb; },
        executeBotAction() {}, collectBotState(tick: number) { return { tick, inGame: true, skills: [], inventory: [] }; },
        async pumpPackets() { this.packetsReceived++; onTick?.(); this.packetsReceived += 2; },
    };
    function rows() {
        const files = readdirSync(dir);
        expect(files).toHaveLength(1);
        const raw = readFileSync(join(dir, files[0]!), 'utf8');
        expect(raw).not.toContain(name);
        expect(raw).not.toContain('private-marker');
        return raw.trim().split('\n').map(line => JSON.parse(line));
    }
    return { client, out, socket, dir, name, env, rows, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('packet counts require a local, profiled, opted-in lockstep main session', async () => {
    const { client, dir, name, env, cleanup } = await fixture();
    try {
        for (const key of Object.keys(env)) {
            expect(practicePacketCounts(client, 'localhost', name, { ...env, [key]: '' })).toBeUndefined();
        }
        expect(practicePacketCounts(client, 'localhost.example.org', name, env)).toBeUndefined();
        expect(practicePacketCounts(client, 'localhost', name + '-helper', env)).toBeUndefined();
        expect(readdirSync(dir)).toEqual([]);
    } finally { cleanup(); }
});

test('a declared partner has a separate frame stream without account or packet payloads', async () => {
    const { client, out, socket, name, dir, env, rows, cleanup } = await fixture();
    const config = { ...env, SIM_PACKET_PARTNERS: name + 'p' };
    try {
        expect(practicePacketCounts(client, 'localhost', name + 'q', config)).toBeUndefined();
        expect(practicePacketCounts(client, 'localhost', name + 'p', { ...config, SIM_PACKET_MAIN: '' })).toBeUndefined();
        const capture = practicePacketCounts(client, 'localhost', name + 'p', config)!;
        out.p1Enc(ClientProt.MOVE_GAMECLICK);
        socket.send('private-marker');
        capture.drain(0, 1);
        out.p1Enc(ClientProt.NO_TIMEOUT);
        capture.stop(1);
        expect(readdirSync(dir)[0]).toStartWith('partner-1-packets-');
        const records = rows();
        expect(records[0]).toMatchObject({ actor: 'partner-1' });
        expect(records[1]).toMatchObject({ first: 1, opcodes: [ClientProt.MOVE_GAMECLICK], writes: [[1, true]] });
        expect(records[2]).toMatchObject({ first: 2, opcodes: [ClientProt.NO_TIMEOUT], socketReturns: 0 });
    } finally { cleanup(); }
});

test('drained packets precede publication and batched movement plus keepalive leave one socket write', async () => {
    const { client, out, socket, name, env, rows, cleanup } = await fixture();
    const send = socket.send, encode = out.p1Enc;
    const sdk = new BotSDK({ botUsername: name, password: 'private-marker', autoLaunchBrowser: false, autoReconnect: false });
    const shim = createShim(client, sdk, undefined, practicePacketCounts(client, '127.0.0.1:8888', name, env));
    try {
        shim.start();
        await client.pumpPackets();
        out.p1Enc(ClientProt.MOVE_GAMECLICK);
        out.p1Enc(ClientProt.NO_TIMEOUT);
        socket.send('private-marker');
        await client.pumpPackets();
        shim.stop('private-marker');
        expect(socket.send).toBe(send);
        expect(out.p1Enc).toBe(encode);
        const records = rows();
        expect(records.map(r => r.kind)).toEqual(['start', 'drain', 'drain', 'end']);
        expect(records[0].actor).toBe('main');
        expect(records[2]).toMatchObject({ first: 1, opcodes: [ClientProt.MOVE_GAMECLICK, ClientProt.NO_TIMEOUT], writes: [[2, true]] });
        expect(records[1]).toMatchObject({ outputTick: 0, inputTick: 1, received: 3, encoded: 0 });
        expect(records[2]).toMatchObject({ outputTick: 1, inputTick: 2, received: 3, encoded: 2, keepalives: 1, socketReturns: 1, ambiguous: false });
        expect(records[3]).toMatchObject({ outputTick: 2, encoded: 0, received: 0 });
    } finally { shim.stop('stopped'); cleanup(); }
});

test('split and coalesced batches stay ambiguous, failed sends and partial tails survive the normal trace limit', async () => {
    const { client, out, socket, name, env, rows, cleanup } = await fixture();
    const capture = practicePacketCounts(client, 'localhost', name, env)!;
    try {
        for (let i = 0; i < 520; i++) {
            out.p1Enc(ClientProt.NO_TIMEOUT);
            socket.send('private-marker');
            client.packetsReceived++;
            capture.drain(i, 1);
        }
        client.packetsReceived++;
        capture.drain(520, 0);
        client.packetsReceived++;
        capture.drain(520, 1);
        client.packetsReceived += 5;
        capture.drain(521, 2);
        socket.readyState = 3;
        expect(() => socket.send('private-marker')).toThrow('private-marker');
        out.p1Enc(ClientProt.MOVE_OPCLICK);
        capture.stop(523);
        capture.stop(523);
        const records = rows();
        expect(records).toHaveLength(525);
        expect(records[520]).toMatchObject({ socketReturns: 1, keepalives: 1, inputTick: 520 });
        for (const row of records.slice(521)) expect(row).toMatchObject({ ambiguous: true, inputTick: null });
        expect(records[523]).toMatchObject({ received: 5, published: 2 });
        expect(records[524]).toMatchObject({ kind: 'end', encoded: 1, socketErrors: 1, first: 521, writes: [[520, false]] });
    } finally { capture.stop(523); cleanup(); }
});

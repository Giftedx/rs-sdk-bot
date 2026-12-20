import { randomUUID } from 'node:crypto';
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { isLocalServer } from '../localserver';
import { observeClientWrites, transportParts } from './transport';
import type { ClientLike } from './types';

export interface PacketCounts {
    drain(tick: number, published: number, interrupted?: boolean): void;
    stop(tick: number): void;
}

/** The opcodes the client encodes, for the tick record (tick-record.ts `n` lines). */
export interface OpcodeTap {
    /** The opcodes encoded since the last call, in send order. */
    take(): number[];
    restore(): void;
}

// A count of the client's own packet framing on any server, live included: one number per encoded packet, read once a
// tick, about 60 bytes a tick at most in the record. It sends nothing and changes no packet. Movement writes directly
// to the outbound packet, bypassing LiteClient.writeOpcode, so the tap wraps p1Enc as practicePacketCounts does.
export function opcodeTap(client: ClientLike): OpcodeTap | undefined {
    const out = transportParts(client).conn?.out as { p1Enc?: (opcode: number) => void } | undefined;
    const encode = out?.p1Enc;
    if (!out || typeof encode !== 'function') return;
    const own = Object.hasOwn(out, 'p1Enc');
    let ops: number[] = [];
    const wrapped = function (this: unknown, opcode: number) {
        ops.push(opcode);
        return encode.call(this, opcode);
    };
    out.p1Enc = wrapped;
    return {
        take() { const taken = ops; ops = []; return taken; },
        restore() {
            if (out.p1Enc !== wrapped) return;
            if (own) out.p1Enc = encode;
            else delete out.p1Enc;
        },
    };
}

// BENCH_PACKET_COUNTS=1 with lockstep profiling. A fresh file per actor session beside its .ack.
// A drain closes the preceding tick's output interval and measures the incoming batch before publication.
// Counts describe client framing and socket calls only. Missing end, split or merged ticks need review.
export function practicePacketCounts(client: ClientLike, host: string, name: string,
    env: Readonly<Record<string, string | undefined>> = process.env): PacketCounts | undefined {
    if (env.BENCH_PACKET_COUNTS !== '1' || env.SIM_LOCKSTEP !== '1' || !env.SIM_ACK_FILE ||
        !name || !env.SIM_PACKET_MAIN || !isLocalServer(host)) return;
    const partner = (env.SIM_PACKET_PARTNERS ?? '').split(',').indexOf(name);
    if (name !== env.SIM_PACKET_MAIN && partner === -1) return;
    const actor = name === env.SIM_PACKET_MAIN ? 'main' : `partner-${partner + 1}`;
    const { conn, socket } = transportParts(client);
    const out = conn?.out as { p1Enc?: (opcode: number) => void } | undefined;
    const encode = out?.p1Enc;
    if (!out || !encode || !socket?.send || !client.pumpPackets || client.packetsReceived == null) return;

    let fd: number;
    try {
        const prefix = actor === 'main' ? '' : actor + '-';
        fd = openSync(join(dirname(env.SIM_ACK_FILE), `${prefix}packets-${randomUUID()}.jsonl`), 'wx', 0o600);
    } catch { return; }
    let failed = false, stopped = false, lines = '';
    const appendLine = (line: string, final = false) => {
        if (failed) return;
        try {
            lines += line;
            if (final || lines.length >= 262144) {
                writeFileSync(fd, lines);
                lines = '';
            }
        } catch { failed = true; }
    };
    let encoded = 0, keepalives = 0, socketReturns = 0, socketErrors = 0;
    // Local sequence only. Writes record the last encoded ordinal and socket
    // outcome. They cannot prove which messages reached an engine handler.
    let ordinal = 0;
    const opcodes: number[] = [];
    const writeOrdinals: number[] = [];
    const writeOk: boolean[] = [];
    const own = Object.hasOwn(out, 'p1Enc');
    // Movement writes directly to the outbound packet, bypassing LiteClient.writeOpcode.
    const wrapped = function (this: unknown, opcode: number) {
        const result = encode.call(this, opcode);
        encoded++;
        ordinal++;
        opcodes.push(opcode);
        if (opcode === ClientProt.NO_TIMEOUT) keepalives++;
        return result;
    };
    let observer: ReturnType<typeof observeClientWrites>;
    const restore = () => {
        if (out.p1Enc !== wrapped) return;
        if (own) out.p1Enc = encode;
        else delete out.p1Enc;
    };
    try {
        out.p1Enc = wrapped;
        observer = observeClientWrites(client, (returned, readyState) => {
            const ok = returned && readyState === 1;
            writeOrdinals.push(ordinal);
            writeOk.push(ok);
            if (ok) socketReturns++;
            else socketErrors++;
        });
    } catch {
        restore();
        closeSync(fd);
        return;
    }

    let previous = client.packetsReceived, split = false;
    appendLine(JSON.stringify({ kind: 'start', version: 1, actor, at: Date.now(), priorReceived: previous }) + '\n');
    function record(tick: number, published: number, interrupted: boolean, end: boolean) {
        const current = client.packetsReceived;
        const received = current == null || current < previous ? null : current - previous;
        if (!end && !published && received === 0 && !interrupted) return;
        const ambiguous = interrupted || split || received == null || received < published || socketErrors > 0 ||
            (encoded > 0 && !socketReturns) || (end ? received !== 0 : published !== 1);
        const wLen = writeOrdinals.length;
        let line: string;
        if (!end && encoded === 1 && wLen === 1 && published === 1 && !ambiguous && received !== null && Number.isFinite(received)) {
            line = `{"kind":"drain","outputTick":${tick},"encoded":1,"keepalives":${keepalives},"socketReturns":${socketReturns},"socketErrors":0,"first":${ordinal},"opcodes":[${opcodes[0]}],"writes":[[${writeOrdinals[0]},${writeOk[0]}]],"published":1,"inputTick":${tick + 1},"received":${received},"ambiguous":false}\n`;
        } else {
            line = `{"kind":"${end ? 'end' : 'drain'}","outputTick":${tick},"encoded":${encoded},"keepalives":${keepalives},"socketReturns":${socketReturns},"socketErrors":${socketErrors}`;
            if (encoded) {
                line += `,"first":${ordinal - encoded + 1},"opcodes":[${opcodes.length === 1 ? opcodes[0] : opcodes.join(',')}]`;
            }
            if (wLen) {
                if (wLen === 1) {
                    line += `,"writes":[[${writeOrdinals[0]},${writeOk[0]}]]`;
                } else {
                    line += ',"writes":[';
                    for (let i = 0; i < wLen; i++) {
                        if (i > 0) line += ',';
                        line += `[${writeOrdinals[i]},${writeOk[i]}]`;
                    }
                    line += ']';
                }
            }
            const inputTick = published === 1 && !ambiguous ? tick + 1 : null;
            const recvJson = received == null || !Number.isFinite(received) ? 'null' : received;
            line += `,"published":${published},"inputTick":${inputTick},"received":${recvJson},"ambiguous":${ambiguous}}\n`;
        }
        appendLine(line, end);
        split = !published || interrupted;
        previous = current ?? previous;
        encoded = keepalives = socketReturns = socketErrors = 0;
        opcodes.length = writeOrdinals.length = writeOk.length = 0;
    }
    return {
        drain(tick, published, interrupted = false) {
            if (!stopped) record(tick, published, interrupted, false);
        },
        stop(tick) {
            if (stopped) return;
            stopped = true;
            record(tick, 0, false, true);
            restore();
            observer.restore();
            try { closeSync(fd); } catch { /* A failed sink cannot interrupt logout. */ }
        },
    };
}

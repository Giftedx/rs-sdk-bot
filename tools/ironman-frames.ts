// Offline companion to ironman-receipts.ts. Pass a seed-N directory from a fresh traced chain.
// A matched ordinal proves observed framing only. Handler success does not establish game progress.
import { ok, strictEqual as eq } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type Incoming = { tick: number; opcode: number; kind: string; accepted: boolean; delayed: boolean };
type Stream = { actor: string; at: number; frames: { tick: number; opcode: number }[]; errors: number; writes: number };

export function clientStream(text: string): Stream {
    const input = text.trim();
    let end = input.indexOf('\n');
    ok(end >= 0, 'missing frame tail');
    const head = JSON.parse(input.slice(0, end));
    ok(head.kind === 'start' && head.version === 1 && Number.isSafeInteger(head.at), 'invalid frame header');
    const stream: Stream = { actor: head.actor, at: head.at, frames: [], errors: 0, writes: 0 };
    let previous = 0;
    while (end >= 0) {
        const start = end + 1;
        end = input.indexOf('\n', start);
        const row = JSON.parse(input.slice(start, end < 0 ? input.length : end));
        eq(row.kind, end < 0 ? 'end' : 'drain');
        ok(Number.isSafeInteger(row.outputTick) && row.outputTick >= previous);
        previous = row.outputTick;
        const codes = row.opcodes ?? [], writes = row.writes ?? [];
        ok(Array.isArray(codes) && Array.isArray(writes));
        eq(codes.length, row.encoded, 'missing encoded frames');
        if (codes.length) eq(row.first, stream.frames.length + 1, 'client sequence gap');
        for (const opcode of codes) {
            ok(Number.isInteger(opcode) && opcode >= 0 && opcode < 256);
            stream.frames.push({ tick: previous, opcode });
        }
        let failures = 0;
        for (const [last, sent] of writes) {
            ok(Number.isSafeInteger(last) && last >= 0 && last <= stream.frames.length && typeof sent === 'boolean');
            if (!sent) failures++;
        }
        eq(failures, row.socketErrors);
        eq(writes.length - failures, row.socketReturns);
        stream.errors += failures;
        stream.writes += writes.length;
    }
    return stream;
}

export function compareFrames(actions: string, accounts: string[], streams: Stream[]) {
    const actors = accounts.map((_, i) => i ? 'partner-' + i : 'main');
    ok(accounts.length && new Set(accounts).size === accounts.length);
    ok(streams.every(s => actors.includes(s.actor)), 'unexpected client actor');
    const sessions = new Map<string, {
        stream: Stream; session: number; matched: number; observed: number; keepalives: number;
        delayed: number; rejected: Record<string, number>; mismatch?: Incoming;
    }>();
    for (const actor of actors) {
        const ordered = streams.filter(s => s.actor === actor).sort((a, b) => a.at - b.at);
        ok(ordered.length && new Set(ordered.map(s => s.at)).size === ordered.length, actor + ' missing or ambiguous');
        for (const [index, stream] of ordered.entries()) {
            sessions.set(actor + '/' + (index + 1), {
                stream, session: index + 1, matched: 0, observed: 0, keepalives: 0, delayed: 0, rejected: {},
            });
        }
    }
    // Only materialize frame lines and the first mismatch. Keep checking
    // ordinals past a mismatch, but never resynchronize or credit the tail.
    for (let start = 0; ; ) {
        const marker = actions.indexOf(' frame ', start);
        if (marker < 0) break;
        const end = actions.indexOf('\n', marker);
        const line = actions.slice(actions.lastIndexOf('\n', marker) + 1, end < 0 ? actions.length :
            actions[end - 1] === '\r' ? end - 1 : end);
        start = end < 0 ? actions.length : end + 1;
        const m = /^t=(\d+) (\S+) frame session=(\d+) ordinal=(\d+) opcode=(\d+) kind=(\w+) ok=(true|false) delayed=(true|false)$/.exec(line);
        ok(m, 'malformed engine frame');
        const actor = actors[accounts.indexOf(m[2]!.toLowerCase())];
        ok(actor, 'unexpected engine actor');
        const key = actor + '/' + Number(m[3]);
        const row = sessions.get(key);
        ok(row, 'engine sessions without clients');
        row.observed++;
        if (Number(m[4]) !== row.observed) throw Error('engine sequence gap at ' + key);
        if (row.mismatch) continue;
        const opcode = Number(m[5]), kind = m[6]!, accepted = m[7] === 'true', delayed = m[8] === 'true';
        if (row.stream.frames[row.matched]?.opcode !== opcode) {
            row.mismatch = { tick: Number(m[1]), opcode, kind, accepted, delayed };
            continue;
        }
        row.matched++;
        if (kind === 'NoTimeout') { row.keepalives++; continue; }
        if (delayed) row.delayed++;
        if (!accepted) row.rejected[kind] = (row.rejected[kind] ?? 0) + 1;
    }
    return Array.from(sessions.values(), ({ stream, session, matched, observed, keepalives, delayed, rejected, mismatch }) => {
        const complete = matched === stream.frames.length && matched === observed && stream.errors === 0 && matched > 0;
        return { actor: stream.actor, session, complete, encoded: stream.frames.length, observed,
            matched, keepalives, delayed, rejected, writes: stream.writes, socketErrors: stream.errors,
            ...(!complete ? { firstUnmatched: matched + 1, client: stream.frames[matched], engine: mismatch } : {}) };
    });
}

export function auditFrames(root: string) {
    const { planRouteSegments } = require('../scripts/measure/ironman-plan-route') as typeof import('../scripts/measure/ironman-plan-route');
    return planRouteSegments({ staged: true }).map((segment, i) => {
        const group = String(i).padStart(2, '0') + '-' + segment.id;
        const dir = join(root, 'trace', group);
        const files = readdirSync(dir);
        const actions = files.filter(f => f.endsWith('.actions'));
        eq(actions.length, 1, group + ' engine trace');
        const log = readFileSync(join(root, group + '.log'), 'utf8');
        const name = JSON.parse(log.match(/^STAGE_STATE (.+)$/m)![1]!).account.toLowerCase();
        const accounts = [name, ...(segment.companions ?? []).map(c => name + c.suffix.toLowerCase())];
        const streams = files.filter(f => /^(partner-\d+-)?packets-.*\.jsonl$/.test(f))
            .map(f => clientStream(readFileSync(join(dir, f), 'utf8')));
        const sessions = compareFrames(readFileSync(join(dir, actions[0]!), 'utf8'), accounts, streams);
        for (const [i, account] of accounts.entries()) {
            const ticks = files.filter(f => f.toLowerCase().startsWith(account + '-') && f.endsWith('.ticks'));
            eq(sessions.filter(s => s.actor === (i ? 'partner-' + i : 'main')).length, ticks.length, group + ' login count');
        }
        return { group, sessions };
    });
}

if (import.meta.main) {
    const groups = auditFrames(process.argv[2]!);
    const complete = groups.every(g => g.sessions.every(s => s.complete));
    console.log(JSON.stringify({ complete, groups }));
    if (!complete) process.exitCode = 1;
}

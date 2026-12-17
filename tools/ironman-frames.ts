// Offline companion to ironman-receipts.ts. Pass a seed-N directory from a fresh traced chain.
// A matched ordinal proves observed framing only. Handler success does not establish game progress.
import { ok, strictEqual as eq } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planRouteSegments } from '../scripts/measure/ironman-plan-route';

type Incoming = { tick: number; opcode: number; kind: string; accepted: boolean; delayed: boolean };
type Stream = { actor: string; at: number; frames: { tick: number; opcode: number }[]; errors: number; writes: number };

export function clientStream(text: string): Stream {
    const [head, ...rows] = text.trim().split(/\r?\n/).map(line => JSON.parse(line));
    ok(head.kind === 'start' && head.version === 1 && Number.isSafeInteger(head.at), 'invalid frame header');
    ok(rows.length > 0, 'missing frame tail');
    const stream: Stream = { actor: head.actor, at: head.at, frames: [], errors: 0, writes: 0 };
    let previous = 0;
    for (const [i, row] of rows.entries()) {
        eq(row.kind, i === rows.length - 1 ? 'end' : 'drain');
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
    const sessions = new Map<string, Incoming[]>();
    const actors = accounts.map((_, i) => i ? 'partner-' + i : 'main');
    ok(accounts.length && new Set(accounts).size === accounts.length);
    ok(streams.every(s => actors.includes(s.actor)), 'unexpected client actor');
    for (const line of actions.split(/\r?\n/)) {
        if (!line.includes(' frame ')) continue;
        const m = /^t=(\d+) (\S+) frame session=(\d+) ordinal=(\d+) opcode=(\d+) kind=(\w+) ok=(true|false) delayed=(true|false)$/.exec(line);
        ok(m, 'malformed engine frame');
        const actor = actors[accounts.indexOf(m[2]!.toLowerCase())];
        ok(actor, 'unexpected engine actor');
        const key = actor + '/' + Number(m[3]);
        const rows = sessions.get(key) ?? [];
        eq(Number(m[4]), rows.length + 1, 'engine sequence gap at ' + key);
        rows.push({ tick: Number(m[1]), opcode: Number(m[5]), kind: m[6]!, accepted: m[7] === 'true', delayed: m[8] === 'true' });
        sessions.set(key, rows);
    }
    const results = [];
    for (const actor of actors) {
        const ordered = streams.filter(s => s.actor === actor).sort((a, b) => a.at - b.at);
        ok(ordered.length && new Set(ordered.map(s => s.at)).size === ordered.length, actor + ' missing or ambiguous');
        for (const [index, stream] of ordered.entries()) {
            const key = actor + '/' + (index + 1);
            const server = sessions.get(key) ?? [];
            sessions.delete(key);
            const mismatch = stream.frames.findIndex((r, i) => server[i]?.opcode !== r.opcode);
            const matched = mismatch < 0 ? stream.frames.length : mismatch;
            // Never realign at a later identical opcode. A missing frame breaks attribution for the tail.
            const rejected: Record<string, number> = {};
            let delayed = 0, keepalives = 0;
            for (const frame of server.slice(0, matched)) {
                if (frame.kind === 'NoTimeout') { keepalives++; continue; }
                if (frame.delayed) delayed++;
                if (!frame.accepted) rejected[frame.kind] = (rejected[frame.kind] ?? 0) + 1;
            }
            const complete = matched === stream.frames.length && matched === server.length && stream.errors === 0 && matched > 0;
            results.push({ actor, session: index + 1, complete, encoded: stream.frames.length, observed: server.length,
                matched, keepalives, delayed, rejected, writes: stream.writes, socketErrors: stream.errors,
                ...(!complete ? { firstUnmatched: matched + 1, client: stream.frames[matched], engine: server[matched] } : {}) });
        }
    }
    eq(sessions.size, 0, 'engine sessions without clients');
    return results;
}

export function auditFrames(root: string) {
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

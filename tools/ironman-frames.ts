// Offline companion to ironman-receipts.ts. Pass a seed-N directory from a fresh traced chain.
// A matched ordinal proves observed framing only. Handler success does not establish game progress.
import { deepStrictEqual, ok, strictEqual as eq } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TickKind } from '../packages/core/src/ledger';
import { PLAN_ACCOUNT_ENV, usePlanAccount } from '../scripts/ironman-live-run/plan-stages';
import { planRouteSegments } from '../scripts/measure/ironman-plan-route';

type Incoming = { tick: number; opcode: number; kind: string; accepted: boolean; delayed: boolean };
export type ClientFrameStream = {
    actor: string;
    at: number;
    outputTick: number;
    frames: { tick: number; opcode: number }[];
    errors: number;
    writes: number;
    lastWritten: number;
};

export function clientStream(text: string): ClientFrameStream {
    const input = text.trim();
    let end = input.indexOf('\n');
    ok(end >= 0, 'missing frame tail');
    const head = JSON.parse(input.slice(0, end));
    ok(
        head.kind === 'start' && head.version === 1 && typeof head.actor === 'string' && head.actor.length > 0 && Number.isSafeInteger(head.at),
        'invalid frame header',
    );
    const stream: ClientFrameStream = { actor: head.actor, at: head.at, outputTick: 0, frames: [], errors: 0, writes: 0, lastWritten: 0 };
    let lastWriteOrdinal = 0;
    while (end >= 0) {
        const start = end + 1;
        end = input.indexOf('\n', start);
        const row = JSON.parse(input.slice(start, end < 0 ? input.length : end));
        eq(row.kind, end < 0 ? 'end' : 'drain');
        ok(Number.isSafeInteger(row.outputTick) && row.outputTick >= stream.outputTick, 'unordered output tick');
        stream.outputTick = row.outputTick;
        const codes = row.opcodes ?? [], writes = row.writes ?? [];
        ok(Array.isArray(codes) && Array.isArray(writes), 'invalid frame arrays');
        ok(Number.isSafeInteger(row.encoded) && row.encoded >= 0, 'invalid encoded count');
        eq(codes.length, row.encoded, 'missing encoded frames');
        if (codes.length) eq(row.first, stream.frames.length + 1, 'client sequence gap');
        for (const opcode of codes) {
            ok(Number.isInteger(opcode) && opcode >= 0 && opcode < 256, 'invalid client opcode');
            stream.frames.push({ tick: stream.outputTick, opcode });
        }
        let failures = 0;
        for (const entry of writes) {
            ok(Array.isArray(entry) && entry.length === 2, 'invalid socket write record');
            const [last, sent] = entry;
            ok(
                Number.isSafeInteger(last) && last >= lastWriteOrdinal && last <= stream.frames.length && typeof sent === 'boolean',
                'invalid socket write ordinal',
            );
            lastWriteOrdinal = last;
            if (sent) stream.lastWritten = Math.max(stream.lastWritten, last);
            else failures++;
        }
        eq(failures, row.socketErrors, 'socket error count mismatch');
        eq(writes.length - failures, row.socketReturns, 'socket return count mismatch');
        stream.errors += failures;
        stream.writes += writes.length;
    }
    return stream;
}

export function compareFrames(actions: string, accounts: string[], streams: ClientFrameStream[]) {
    const normalized = accounts.map(a => a.toLowerCase());
    ok(normalized.length > 0 && normalized.every(a => a.length > 0) && new Set(normalized).size === normalized.length, 'invalid accounts');
    const actors = normalized.map((_, i) => i ? 'partner-' + i : 'main');
    ok(streams.every(s => actors.includes(s.actor)), 'unexpected client actor');
    const sessions = new Map<string, {
        stream: ClientFrameStream; session: number; matched: number; observed: number; lastTick: number; keepalives: number;
        delayed: number; rejected: Record<string, number>; mismatch?: Incoming;
    }>();
    for (const actor of actors) {
        const ordered = streams.filter(s => s.actor === actor).sort((a, b) => a.at - b.at);
        ok(ordered.length > 0 && new Set(ordered.map(s => s.at)).size === ordered.length, actor + ' missing or ambiguous');
        for (const [index, stream] of ordered.entries()) {
            sessions.set(actor + '/' + (index + 1), {
                stream, session: index + 1, matched: 0, observed: 0, lastTick: 0, keepalives: 0, delayed: 0, rejected: {},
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
        const tick = Number(m[1]), opcode = Number(m[5]);
        ok(Number.isSafeInteger(tick) && tick >= 0 && Number.isInteger(opcode) && opcode >= 0 && opcode < 256, 'invalid engine frame values');
        const actor = actors[normalized.indexOf(m[2]!.toLowerCase())];
        ok(actor, 'unexpected engine actor');
        const key = actor + '/' + Number(m[3]);
        const row = sessions.get(key);
        ok(row, 'engine sessions without clients');
        ok(tick >= row.lastTick, 'unordered engine tick at ' + key);
        row.lastTick = tick;
        row.observed++;
        if (Number(m[4]) !== row.observed) throw Error('engine sequence gap at ' + key);
        if (row.mismatch) continue;
        const kind = m[6]!, accepted = m[7] === 'true', delayed = m[8] === 'true';
        if (row.stream.frames[row.matched]?.opcode !== opcode) {
            row.mismatch = { tick, opcode, kind, accepted, delayed };
            continue;
        }
        row.matched++;
        if (kind === 'NoTimeout') { row.keepalives++; continue; }
        if (delayed) row.delayed++;
        if (!accepted) row.rejected[kind] = (row.rejected[kind] ?? 0) + 1;
    }
    return Array.from(sessions.values(), ({ stream, session, matched, observed, keepalives, delayed, rejected, mismatch }) => {
        const complete = matched === stream.frames.length && matched === observed && stream.errors === 0 && matched > 0 && stream.lastWritten >= stream.frames.length;
        return { actor: stream.actor, session, outputTick: stream.outputTick, complete, encoded: stream.frames.length, observed,
            matched, keepalives, delayed, rejected, writes: stream.writes, socketErrors: stream.errors,
            ...(!complete ? { firstUnmatched: matched + 1, client: stream.frames[matched], engine: mismatch } : {}) };
    });
}

const kinds = new Set(Object.keys({
    xp: true, inventory: true, move: true, anim: true, dialog: true, stun: true, idle: true,
} satisfies Record<TickKind, boolean>));

export function traceLength(text: string): number {
    let count = 0;
    for (let start = 0; start < text.length;) {
        const end = text.indexOf('\n', start);
        ok(end > start, 'missing or truncated tick');
        const row = JSON.parse(text.slice(start, end));
        ok(Array.isArray(row) && row.length === 7 && kinds.has(row[1]) &&
            typeof row[2] === 'string' && typeof row[4] === 'boolean', 'invalid tick record');
        eq(row[0], ++count, 'missing, duplicate or unordered tick');
        start = end + 1;
    }
    ok(count > 0, 'empty login');
    return count;
}

export function auditSegmentFrames(
    dir: string,
    log: string,
    segment: { id: string; rows?: readonly string[]; companions?: readonly { suffix: string }[] },
    group: string,
) {
    const files = readdirSync(dir);
    const actions = files.filter(f => f.endsWith('.actions'));
    eq(actions.length, 1, group + ' engine trace');
    const states = Array.from(log.matchAll(/^STAGE_STATE (.+)$/gm), m => JSON.parse(m[1]!));
    const expectedRows = segment.rows?.length ?? 1;
    eq(states.length, expectedRows, group + ' STAGE_STATE count');
    const name = typeof states[0]?.account === 'string' ? states[0].account.toLowerCase() : '';
    ok(name.length > 0, group + ' missing account in STAGE_STATE');
    for (const st of states) {
        eq(typeof st?.account === 'string' ? st.account.toLowerCase() : '', name, group + ' inconsistent account in STAGE_STATE');
    }
    const accounts = [name, ...(segment.companions ?? []).map(c => name + c.suffix.toLowerCase())];
    const tickFiles = files.filter(f => f.endsWith('.ticks'));
    const tickActors = new Set(tickFiles.map(f => f.split('-')[0]!.toLowerCase()));
    deepStrictEqual(tickActors, new Set(accounts), group + ' trace actor mismatch');
    const jsonlFiles = files.filter(f => f.endsWith('.jsonl'));
    const streams = jsonlFiles.map(f => {
        const pm = /^(?:(partner-\d+)-)?packets-.+\.jsonl$/.exec(f);
        ok(pm, group + ' unexpected jsonl file ' + f);
        const expectedActor = pm[1] ?? 'main';
        const stream = clientStream(readFileSync(join(dir, f), 'utf8'));
        eq(stream.actor, expectedActor, group + ' packet file actor mismatch for ' + f);
        return stream;
    });
    const sessions = compareFrames(readFileSync(join(dir, actions[0]!), 'utf8'), accounts, streams);
    let mainTicks = 0;
    for (const [idx, account] of accounts.entries()) {
        const actor = idx ? 'partner-' + idx : 'main';
        // The packet observer starts before the ledger. Pair by login order, not equal timestamps or packet UUIDs.
        const ticks = tickFiles.filter(f => f.toLowerCase().startsWith(account + '-')).map(file => {
            const m = /^(\d+)-\d+\.ticks$/.exec(file.slice(account.length + 1));
            ok(m && Number.isSafeInteger(Number(m[1])), group + ' invalid tick filename ' + file);
            return { file, at: Number(m[1]) };
        }).sort((a, b) => a.at - b.at);
        ok(ticks.length > 0, group + ' missing ticks for ' + actor);
        eq(new Set(ticks.map(t => t.at)).size, ticks.length, group + ' ambiguous tick order for ' + actor);
        const logins = sessions.filter(s => s.actor === actor);
        eq(logins.length, ticks.length, group + ' login count for ' + actor);
        for (const [i, tick] of ticks.entries()) {
            const length = traceLength(readFileSync(join(dir, tick.file), 'utf8'));
            eq(logins[i]!.outputTick, length, `${group} ${actor}/${i + 1} outputTick mismatch in ${tick.file}`);
            if (idx === 0) mainTicks += length;
        }
    }
    return { group, accounts, mainTicks, sessions, complete: sessions.every(s => s.complete) };
}

export function auditFrames(root: string, opts: { strict?: boolean } = {}) {
    const segments = planRouteSegments({ staged: true });
    const expectedGroups = segments.map((segment, i) => String(i).padStart(2, '0') + '-' + segment.id);
    const traceDirs = readdirSync(join(root, 'trace')).sort();
    deepStrictEqual(traceDirs, [...expectedGroups].sort(), 'trace directory segments mismatch');
    const audited = segments.map((segment, i) => {
        const group = expectedGroups[i]!;
        const dir = join(root, 'trace', group);
        const log = readFileSync(join(root, group + '.log'), 'utf8');
        return auditSegmentFrames(dir, log, segment, group);
    });
    if (opts.strict) {
        for (const item of audited) {
            const bad = item.sessions.find(s => !s.complete);
            if (bad) {
                throw Error(
                    `${item.group} incomplete packet evidence for ${bad.actor}/${bad.session}: ` +
                    `matched=${bad.matched} encoded=${bad.encoded} observed=${bad.observed} socketErrors=${bad.socketErrors}`,
                );
            }
        }
    }
    return audited.map(({ group, sessions }) => ({ group, sessions }));
}

export function takeAccountArg(argv: string[]): string | undefined {
    const i = argv.indexOf('--account');
    if (i < 0) return undefined;
    const name = argv[i + 1];
    ok(name && name.trim() && !name.startsWith('--') && /^[A-Za-z0-9_ -]{1,12}$/.test(name), 'expected an account name after --account');
    argv.splice(i, 2);
    return name;
}

if (import.meta.main) {
    const argv = process.argv.slice(2);
    const account = takeAccountArg(argv);
    if (account) usePlanAccount(account);
    ok(argv.length === 1 && argv[0], 'expected a single seed directory path');
    const groups = auditFrames(argv[0]!);
    const complete = groups.every(g => g.sessions.every(s => s.complete));
    console.log(JSON.stringify({ complete, account: process.env[PLAN_ACCOUNT_ENV] || null, groups }));
    if (!complete) process.exitCode = 1;
}

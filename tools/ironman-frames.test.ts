import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planRouteSegments } from '../scripts/measure/ironman-plan-route';
import { auditFrames, auditSegmentFrames, clientStream, compareFrames, takeAccountArg } from './ironman-frames';

const first = { kind: 'start', version: 1, actor: 'main', at: 11 };
const last = { kind: 'end', encoded: 2, first: 1, opcodes: [3, 181], outputTick: 1, socketErrors: 0, socketReturns: 1, writes: [[2, true]] };
const record = (changes = {}) => clientStream([first, { ...last, ...changes }].map(row => JSON.stringify(row)).join('\n'));
const actions = [
    't=2 a frame session=1 ordinal=1 opcode=3 kind=IfButton ok=false delayed=true',
    't=3 a frame session=1 ordinal=2 opcode=181 kind=NoTimeout ok=false delayed=false',
].join('\n');

test('main and partner frames match by session and ordinal, even across handler ticks', () => {
    const partner = { ...record(), actor: 'partner-1' };
    const log = [actions, actions.replaceAll(' a ', ' ap '), actions.replaceAll('session=1', 'session=2')].join('\n');
    const rows = compareFrames(log, ['a', 'ap'], [partner, { ...record(), at: 13 }, record()]);
    expect(rows.map(r => [r.actor, r.session])).toEqual([['main', 1], ['main', 2], ['partner-1', 1]]);
    for (const row of rows) expect(row).toMatchObject({ complete: true, matched: 2, delayed: 1, rejected: { IfButton: 1 }, keepalives: 1 });
});

test('missing, mismatched, empty, unflushed and failed sends stay unresolved', () => {
    for (const opcodes of [[1, 181], [3, 1]]) {
        expect(compareFrames(actions, ['a'], [record({ opcodes })])[0]!.complete).toBe(false);
    }
    expect(compareFrames(actions.replace('opcode=3', 'opcode=4'), ['a'], [record()])[0]!.matched).toBe(0);
    expect(compareFrames('', ['a'], [record()])[0]!.complete).toBe(false);
    expect(compareFrames('', ['a'], [record({ encoded: 0, opcodes: [], first: undefined, writes: [], socketReturns: 0 })])[0]!.complete).toBe(false);
    expect(compareFrames(actions, ['a'], [record({ writes: [], socketReturns: 0, socketErrors: 0 })])[0]!.complete).toBe(false);
    expect(compareFrames(actions, ['a'], [record({ socketErrors: 1, socketReturns: 0, writes: [[2, false]] })])[0]!.complete).toBe(false);
    expect(() => record({ first: 2 })).toThrow('client sequence gap');
    expect(() => compareFrames(actions.replace('ordinal=2', 'ordinal=3'), ['a'], [record()])).toThrow('engine sequence gap');
    expect(() => compareFrames(actions, ['a', 'ap'], [record()])).toThrow('partner-1 missing');
    expect(() => compareFrames(actions, ['a'], [record(), record()])).toThrow('missing or ambiguous');
    expect(() => compareFrames(actions, ['a'], [record(), { ...record(), actor: 'partner-1' }])).toThrow('unexpected client actor');
});

test('a mismatch freezes attribution but later engine lines still require valid ordinals and sessions', () => {
    const log = 'unrelated\r\n' + actions.replace('opcode=3', 'opcode=4').replace('\n', '\r\n');
    expect(compareFrames(log, ['a'], [record()])[0]).toMatchObject({
        matched: 0, observed: 2, firstUnmatched: 1, rejected: {}, keepalives: 0, delayed: 0,
        engine: { tick: 2, opcode: 4, kind: 'IfButton', accepted: false, delayed: true },
    });
    expect(() => compareFrames(log.replace('ordinal=2', 'ordinal=3'), ['a'], [record()])).toThrow('sequence gap');
    expect(() => compareFrames(log + '\nmalformed frame tail', ['a'], [record()])).toThrow('malformed');
    expect(() => compareFrames(log.replaceAll('session=1', 'session=2'), ['a'], [record()])).toThrow('without clients');
});

test('frame comparison preserves extra and missing tails, including an unterminated final line', () => {
    const [a, b] = actions.split('\n');
    expect(compareFrames(a!, ['a'], [record()])[0]).toMatchObject({ matched: 1, observed: 1, firstUnmatched: 2, client: { opcode: 181 } });
    expect(compareFrames(actions + '\n' + b!.replace('ordinal=2', 'ordinal=3'), ['a'], [record()])[0])
        .toMatchObject({ matched: 2, observed: 3, firstUnmatched: 3, engine: { opcode: 181 } });
    const head = JSON.stringify(first), tail = JSON.stringify(last);
    expect(clientStream(head + '\r\n' + tail + '\r\n')).toEqual(record());
    expect(() => clientStream(head)).toThrow('missing frame tail');
    expect(() => clientStream(head + '\n' + JSON.stringify({ ...last, kind: 'drain' }))).toThrow();
    expect(() => clientStream(head + '\n\n' + tail)).toThrow();
    expect(() => clientStream(head + '\n' + tail + '\n' + tail)).toThrow();
});
test('packet end ticks match each actor login, including helpers and reconnects', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ironman-frame-clock-'));
    try {
        const file = (name: string, data: string) => writeFileSync(join(dir, name), data);
        const one = '[1,"idle","3222,3222","login",false,null,null]\n';
        const two = one + '[2,"move","3223,3222",null,false,null,"walkTo"]\n';
        const packet = (actor: string, at: number, outputTick: number) =>
            [JSON.stringify({ ...first, actor, at }), JSON.stringify({ ...last, outputTick })].join('\n') + '\n';
        file('a-9-1.ticks', one);
        file('a-11-2.ticks', two);
        file('ap-11-3.ticks', two);
        file('packets-z.jsonl', packet('main', 8, 1));
        file('packets-a.jsonl', packet('main', 10, 2));
        file('partner-1-packets-b.jsonl', packet('partner-1', 10, 2));
        file('seg.actions', [actions, actions.replaceAll(' a ', ' ap '), actions.replaceAll('session=1', 'session=2')].join('\n'));
        const audit = () => auditSegmentFrames(dir, 'STAGE_STATE {"account":"a","stage":"row"}',
            { id: 'row', companions: [{ suffix: 'p' }] }, 'seg');
        expect(audit().complete).toBe(true);
        file('ap-11-3.ticks', one);
        expect(audit).toThrow('partner-1/1 outputTick mismatch');
        file('ap-11-3.ticks', two);
        file('packets-a.jsonl', packet('main', 10, 1));
        expect(audit).toThrow('main/2 outputTick mismatch');
        file('packets-z.jsonl', packet('main', 8, 2));
        expect(audit).toThrow('main/1 outputTick mismatch');
        file('packets-z.jsonl', packet('main', 8, 1));
        file('packets-a.jsonl', packet('main', 10, 2));
        expect(audit()).toMatchObject({ complete: true, mainTicks: 3 });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});


function buildFramesFixture(opts: { publicPlan?: string } = {}) {
    const prevPublic = process.env.IRONMAN_PUBLIC_PLAN;
    const prevAccount = process.env.IRONMAN_PLAN_ACCOUNT;
    if (opts.publicPlan === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
    else process.env.IRONMAN_PUBLIC_PLAN = opts.publicPlan;
    delete process.env.IRONMAN_PLAN_ACCOUNT;
    const root = mkdtempSync(join(tmpdir(), 'ironman-frames-fixture-'));
    const segments = planRouteSegments({ staged: true });
    const account = 'aiobf';
    for (const [i, seg] of segments.entries()) {
        const group = String(i).padStart(2, '0') + '-' + seg.id;
        const dir = join(root, 'trace', group);
        mkdirSync(dir, { recursive: true });
        const rows = seg.rows ?? [seg.id];
        const states = rows.map(r => `STAGE_STATE ${JSON.stringify({ stage: r, account })}`);
        writeFileSync(join(root, group + '.log'), states.join('\n') + '\n');
        const actors = [
            { name: account, actor: 'main', prefix: '' },
            ...(seg.companions ?? []).map((c, idx) => ({
                name: account + c.suffix.toLowerCase(),
                actor: `partner-${idx + 1}`,
                prefix: `partner-${idx + 1}-`,
            })),
        ];
        const actionLines: string[] = [];
        for (const [aIdx, a] of actors.entries()) {
            writeFileSync(join(dir, `${a.name}-1000-1.ticks`), '[1,"idle","3222,3222","login",false,null,null]\n');
            const streamText = [
                JSON.stringify({ kind: 'start', version: 1, actor: a.actor, at: 100 + aIdx }),
                JSON.stringify({ kind: 'end', encoded: 2, first: 1, opcodes: [3, 181], outputTick: 1, socketErrors: 0, socketReturns: 1, writes: [[2, true]] }),
            ].join('\n') + '\n';
            writeFileSync(join(dir, `${a.prefix}packets-s1.jsonl`), streamText);
            actionLines.push(
                `t=1 ${a.name} frame session=1 ordinal=1 opcode=3 kind=IfButton ok=true delayed=false`,
                `t=2 ${a.name} frame session=1 ordinal=2 opcode=181 kind=NoTimeout ok=true delayed=false`,
            );
        }
        writeFileSync(join(dir, 'seg.actions'), actionLines.join('\n') + '\n');
    }
    return {
        root,
        segments,
        cleanup() {
            rmSync(root, { recursive: true, force: true });
            if (prevPublic === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
            else process.env.IRONMAN_PUBLIC_PLAN = prevPublic;
            if (prevAccount === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT;
            else process.env.IRONMAN_PLAN_ACCOUNT = prevAccount;
        },
    };
}

test('auditFrames passes a known-good traced fixture and rejects each single-property mutation', () => {
    const fx = buildFramesFixture({ publicPlan: 'trial' });
    try {
        const baseline = auditFrames(fx.root, { strict: true });
        expect(baseline).toHaveLength(fx.segments.length);
        expect(baseline.every(g => g.sessions.every(s => s.complete))).toBe(true);

        const partnerSegIdx = fx.segments.findIndex(s => (s.companions?.length ?? 0) > 0);
        expect(partnerSegIdx).toBeGreaterThanOrEqual(0);
        const partnerGroup = String(partnerSegIdx).padStart(2, '0') + '-' + fx.segments[partnerSegIdx]!.id;
        const partnerDir = join(fx.root, 'trace', partnerGroup);
        const startGroup = '00-' + fx.segments[0]!.id;
        const startDir = join(fx.root, 'trace', startGroup);

        // Mutation 1: missing actor stream (partner-1)
        const partnerPacket = join(partnerDir, 'partner-1-packets-s1.jsonl');
        const origPartnerPacket = Bun.file(partnerPacket);
        const savedPartnerText = [
            JSON.stringify({ kind: 'start', version: 1, actor: 'partner-1', at: 101 }),
            JSON.stringify({ kind: 'end', encoded: 2, first: 1, opcodes: [3, 181], outputTick: 1, socketErrors: 0, socketReturns: 1, writes: [[2, true]] }),
        ].join('\n') + '\n';
        expect(origPartnerPacket.size).toBeGreaterThan(0);
        unlinkSync(partnerPacket);
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('partner-1 missing');
        writeFileSync(partnerPacket, savedPartnerText);

        // Mutation 2: filename prefix disagrees with stream header actor
        writeFileSync(partnerPacket, savedPartnerText.replace('"partner-1"', '"main"'));
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('packet file actor mismatch');
        writeFileSync(partnerPacket, savedPartnerText);

        // Mutation 3: empty engine actions evidence
        const startActions = join(startDir, 'seg.actions');
        const origActions = [
            't=1 aiobf frame session=1 ordinal=1 opcode=3 kind=IfButton ok=true delayed=false',
            't=2 aiobf frame session=1 ordinal=2 opcode=181 kind=NoTimeout ok=true delayed=false',
        ].join('\n') + '\n';
        writeFileSync(startActions, '');
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('incomplete packet evidence');
        writeFileSync(startActions, origActions);

        // Mutation 4: truncated client stream (drain without end)
        const startPackets = join(startDir, 'packets-s1.jsonl');
        const origPackets = [
            JSON.stringify({ kind: 'start', version: 1, actor: 'main', at: 100 }),
            JSON.stringify({ kind: 'end', encoded: 2, first: 1, opcodes: [3, 181], outputTick: 1, socketErrors: 0, socketReturns: 1, writes: [[2, true]] }),
        ].join('\n') + '\n';
        writeFileSync(startPackets, origPackets.replace('"kind":"end"', '"kind":"drain"'));
        expect(() => auditFrames(fx.root, { strict: true })).toThrow();
        writeFileSync(startPackets, origPackets);

        // Mutation 5: socket error in client stream
        writeFileSync(startPackets, origPackets.replace('"socketErrors":0,"socketReturns":1,"writes":[[2,true]]', '"socketErrors":1,"socketReturns":0,"writes":[[2,false]]'));
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('incomplete packet evidence');
        writeFileSync(startPackets, origPackets);

        // Mutation 6: engine ordinal gap
        writeFileSync(startActions, origActions.replace('ordinal=2', 'ordinal=3'));
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('engine sequence gap');
        writeFileSync(startActions, origActions);

        // Mutation 7: opcode mismatch
        writeFileSync(startActions, origActions.replace('opcode=181', 'opcode=99'));
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('incomplete packet evidence');
        writeFileSync(startActions, origActions);

        // Mutation 8: extra unexpected trace segment directory
        const extraDir = join(fx.root, 'trace', '99-rogue');
        mkdirSync(extraDir, { recursive: true });
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('trace directory segments mismatch');
        rmSync(extraDir, { recursive: true, force: true });

        // Mutation 9: extra unexpected .jsonl file in trace directory
        const strayJsonl = join(startDir, 'rogue.jsonl');
        writeFileSync(strayJsonl, '{}\n');
        expect(() => auditFrames(fx.root, { strict: true })).toThrow('unexpected jsonl file');
        unlinkSync(strayJsonl);

        // Mutation 10: inconsistent account across STAGE_STATE lines
        const startLogPath = join(fx.root, startGroup + '.log');
        const origLog = fx.segments[0]!.rows!.map(r => `STAGE_STATE ${JSON.stringify({ stage: r, account: 'aiobf' })}`).join('\n') + '\n';
        writeFileSync(startLogPath, origLog.replace('"aiobf"', '"other"'));
        expect(() => auditSegmentFrames(startDir, origLog.replace('"aiobf"', '"other"'), fx.segments[0]!, startGroup)).toThrow('inconsistent account');
        writeFileSync(startLogPath, origLog);

        // Positive control still passes after restoring every mutation
        expect(auditFrames(fx.root, { strict: true }).every(g => g.sessions.every(s => s.complete))).toBe(true);
    } finally {
        fx.cleanup();
    }
});

test('ironman-frames --account parses valid account names and rejects missing or malformed values', () => {
    const argv = ['seed-7', '--account', 'HaggisIron'];
    expect(takeAccountArg(argv)).toBe('HaggisIron');
    expect(argv).toEqual(['seed-7']);
    expect(takeAccountArg(['seed-7'])).toBeUndefined();
    expect(() => takeAccountArg(['--account'])).toThrow(/account name/);
    expect(() => takeAccountArg(['--account', '--strict'])).toThrow(/account name/);
    expect(() => takeAccountArg(['--account', '   '])).toThrow(/account name/);
    expect(() => takeAccountArg(['--account', '../bad'])).toThrow(/account name/);
});

import { expect, test } from 'bun:test';
import { clientStream, compareFrames } from './ironman-frames';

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
test('missing, mismatched and failed sends stay unresolved', () => {
    for (const opcodes of [[1, 181], [3, 1]]) {
        expect(compareFrames(actions, ['a'], [record({ opcodes })])[0]!.complete).toBe(false);
    }
    expect(compareFrames(actions.replace('opcode=3', 'opcode=4'), ['a'], [record()])[0]!.matched).toBe(0);
    expect(compareFrames('', ['a'], [record()])[0]!.complete).toBe(false);
    expect(compareFrames(actions, ['a'], [record({ socketErrors: 1, socketReturns: 0, writes: [[2, false]] })])[0]!.complete).toBe(false);
    expect(() => record({ first: 2 })).toThrow();
    expect(() => compareFrames(actions.replace('ordinal=2', 'ordinal=3'), ['a'], [record()])).toThrow();
    expect(() => compareFrames(actions, ['a', 'ap'], [record()])).toThrow();
    expect(() => compareFrames(actions, ['a'], [record(), record()])).toThrow();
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
    expect(() => clientStream(head + '\n\n' + tail)).toThrow();
    expect(() => clientStream(head + '\n' + tail + '\n' + tail)).toThrow();
});

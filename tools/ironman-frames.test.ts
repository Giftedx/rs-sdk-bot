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

import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropEvery, dropRule, dropWriter, type DropPlayer } from '../src/drop-actions';
import { engineCommand } from '../src/stack';

const rig = (every: number, seed: number) => {
    let now = 0;
    const lines: Record<string, unknown>[] = [], pushed: number[] = [];
    const rule = dropRule(every, seed, () => now, line => lines.push(JSON.parse(line)));
    const ask = (tick: number, script: string, username = 'aiob1') => {
        now = tick;
        const activePlayer: DropPlayer = { username, x: 3209, z: 3213, level: 1 };
        rule({ activePlayer, script: { name: script }, pushInt: value => pushed.push(value) });
        return pushed.at(-1);
    };
    return { ask, lines };
};

test('the first skill action of each window is dropped, and the next one of the same script tells the lost time', () => {
    const { ask, lines } = rig(100, 0);
    expect([ask(5, '[label,spin]'), ask(9, '[label,spin]'), ask(60, '[label,spin]'), ask(99, '[label,cook]')]).toEqual([1, 0, 0, 0]);
    expect([ask(130, '[label,cook]'), ask(131, '[label,spin]'), ask(142, '[label,cook]')]).toEqual([1, 0, 0]);
    expect(lines).toEqual([
        { t: 5, player: 'aiob1', drop: '[label,spin]', at: [3209, 3213, 1] },
        { t: 9, player: 'aiob1', again: '[label,spin]', after: 4 },
        { t: 130, player: 'aiob1', drop: '[label,cook]', at: [3209, 3213, 1] },
        { t: 142, player: 'aiob1', again: '[label,cook]', after: 12 },
    ]);
});

test('each account has its own windows, and the seed moves them', () => {
    const { ask } = rig(100, 1);
    expect([ask(10, 'a'), ask(10, 'a', 'aiob2'), ask(62, 'a'), ask(63, 'a'), ask(64, 'a')]).toEqual([1, 1, 0, 1, 0]);
});

test('the lockstep engine alone gets the drops, and only with a tick count', () => {
    const cmd = (drop: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, drop).cmd.join(' ');
    expect(cmd('60')).toMatch(/--preload \S*drop-actions\.ts/);
    expect(cmd(undefined)).not.toContain('drop-actions');
    expect(cmd('60', false)).not.toContain('drop-actions');
    expect(dropEvery(undefined)).toBe(0);
    expect(dropEvery('60')).toBe(60);
    for (const bad of ['5', 'x', '1.5', '100001']) expect(() => dropEvery(bad)).toThrow('SIM_DROP_EVERY');
});

test('the drops stand beside the tick record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drops-'));
    try {
        dropWriter({ SIM_TRACE_FILE: join(dir, 'case.trace') })('{"t":1}');
        expect(readFileSync(join(dir, 'drops.ndjson'), 'utf8')).toBe('{"t":1}\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

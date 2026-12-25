import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { dropEvery, dropFiles, dropRule, dropTable, dropWriter, type DropPlayer } from '../src/drop-actions';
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

test('after a drop no action is dropped for the set time, and the next one of the same script tells the lost time', () => {
    const { ask, lines } = rig(100, 0);
    expect([ask(5, '[label,spin]'), ask(9, '[label,spin]'), ask(60, '[label,spin]'), ask(104, '[label,cook]')]).toEqual([1, 0, 0, 0]);
    expect([ask(130, '[label,cook]'), ask(131, '[label,spin]'), ask(142, '[label,cook]')]).toEqual([1, 0, 0]);
    expect(lines).toEqual([
        { t: 5, player: 'aiob1', drop: '[label,spin]', at: [3209, 3213, 1] },
        { t: 9, player: 'aiob1', again: '[label,spin]', after: 4 },
        { t: 130, player: 'aiob1', drop: '[label,cook]', at: [3209, 3213, 1] },
        { t: 142, player: 'aiob1', again: '[label,cook]', after: 12 },
    ]);
});

test('each account has its own drops, and the seed moves the first one', () => {
    const { ask } = rig(100, 1);
    expect([ask(36, 'a'), ask(90, 'a'), ask(90, 'a', 'aiob2'), ask(131, 'a'), ask(190, 'a'), ask(191, 'a')]).toEqual([0, 1, 1, 0, 1, 0]);
});

test('the lockstep engine alone gets the drops, and only with a tick count', () => {
    const cmd = (drop: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, drop).cmd.join(' ');
    expect(cmd('60')).toMatch(/--preload \S*drop-actions\.ts/);
    expect(cmd(undefined)).not.toContain('drop-actions');
    expect(cmd('60', false)).not.toContain('drop-actions');
    expect(engineCommand({ lockstep: { seed: 7 } }, 8888, 'linux', undefined, false, '60').env).toMatchObject({ SIM_ENGINE_DROP_EVERY: '60' });
    expect(() => cmd('5')).toThrow('SIM_DROP_EVERY');
    expect(dropEvery(undefined)).toBe(0);
    expect(dropEvery('60')).toBe(60);
    for (const bad of ['5', 'x', '1.5', '100001']) expect(() => dropEvery(bad)).toThrow('SIM_DROP_EVERY');
});

test('a worker process with the setting imports the module and starts nothing', () => {
    const run = Bun.spawnSync(['bun', '-e', `await import(${JSON.stringify(resolve(import.meta.dir, '../src/drop-actions.ts'))}); console.log('imported')`],
        { env: { ...process.env, SIM_DROP_EVERY: '60', SIM_LOCKSTEP: '1' }, windowsHide: true });
    expect(run.stdout.toString().trim()).toBe('imported');
});

test('the drops stand beside the tick record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drops-'));
    try {
        dropWriter({ SIM_TRACE_FILE: join(dir, 'case.trace') })('{"t":1}');
        expect(readFileSync(join(dir, 'drops.ndjson'), 'utf8')).toBe('{"t":1}\n');
        expect(dropFiles(dir)).toEqual([join(dir, 'drops.ndjson')]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the table gives the lost ticks of each script, then the long waits', () => {
    const { ask, lines } = rig(100, 0);
    for (const [tick, script] of [[5, 'spin'], [10, 'spin'], [105, 'cast'], [130, 'cast'], [205, 'spin'], [212, 'spin'], [305, 'cook']] as const) ask(tick, script);
    expect(dropTable([{ name: 'a', text: lines.map(l => JSON.stringify(l)).join('\n') + '\n' }]).split('\n')).toEqual([
        'spin: 2 drops, 7 ticks lost in the middle, 7 at most, 0 with no next action',
        'cast: 1 drops, 25 ticks lost in the middle, 25 at most, 0 with no next action',
        'cook: 1 drops, - ticks lost in the middle, - at most, 1 with no next action',
        '25 ticks after cast at tick 105 on 3209,3213,1 in a',
    ]);
});

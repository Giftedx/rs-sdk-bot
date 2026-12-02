import { expect, mock, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import * as stop from '../packages/workers/src/stop';
import { chainStopped, parseStep, runChain } from './chain';
import { lastResult } from '../packages/core/src/run-child';

test('a chain step splits into script, arguments and its own environment', () => {
    expect(parseStep('scripts/cook-food.ts 2000 lobster CAP=2000')).toEqual({ script: 'scripts/cook-food.ts', args: ['2000', 'lobster'], env: { CAP: '2000' } });
    expect(() => parseStep('rm -rf /')).toThrow();
});

test.each(['RESULT fail died', 'RESULT fail Courier prerequisite: combat29 required', 'RESULT fail session ended: disconnected', 'RESULT fail no result'])('failed prerequisite ends the chain and preserves %s', async failure => {
    const calls: string[] = [];
    const result = await runChain([parseStep('scripts/aio-logistics.ts food-courier'), parseStep('scripts/aio-market.ts shop-buy ardy')], 2, {
        stopped: () => false, log: () => {}, run: async step => { calls.push(step.script); return failure; },
    });
    expect(calls).toEqual(['scripts/aio-logistics.ts']);
    expect(result).toBe(`${failure} chain rounds=1 ok=0 failed=1`);
});

test('a prior successful step never masks a later death or starts another round', async () => {
    let calls = 0;
    const result = await runChain([parseStep('scripts/aio-logistics.ts walk-to'), parseStep('scripts/aio-logistics.ts food-courier'), parseStep('scripts/aio-market.ts')], 0, {
        stopped: () => false, log: () => {}, run: async () => ++calls === 1 ? 'RESULT ok staged' : 'RESULT fail died',
    });
    expect(calls).toBe(2);
    expect(result).toBe('RESULT fail died chain rounds=1 ok=1 failed=1');
});

test('an owner stop after a successful step prevents the next step', async () => {
    let stopped = false, calls = 0;
    const result = await runChain([parseStep('scripts/aio-logistics.ts walk-to'), parseStep('scripts/aio-logistics.ts food-courier')], 1, {
        stopped: () => stopped, log: () => {}, run: async () => { calls++; stopped = true; return 'RESULT ok staged'; },
    });
    expect(calls).toBe(1);
    expect(result).toBe('RESULT fail stop file chain rounds=1 ok=1 failed=0');
});

test('successful finite rounds keep their ordering and totals', async () => {
    const calls: string[] = [];
    const result = await runChain([parseStep('scripts/aio-logistics.ts walk-to'), parseStep('scripts/aio-market.ts')], 2, {
        stopped: () => false, log: () => {}, run: async step => { calls.push(step.script); return 'RESULT ok product'; },
    });
    expect(calls).toEqual(['scripts/aio-logistics.ts', 'scripts/aio-market.ts', 'scripts/aio-logistics.ts', 'scripts/aio-market.ts']);
    expect(result).toBe('RESULT ok chain rounds=2 ok=4 failed=0');
});

test.each([-1, NaN, Infinity, 1.5])('invalid round limit %s is a per-chain refusal before dispatch', async rounds => {
    let calls = 0;
    const result = await runChain([parseStep('scripts/aio-logistics.ts walk-to')], rounds, {
        stopped: () => false, log: () => {}, run: async () => { calls++; return 'RESULT ok'; },
    });
    expect(calls).toBe(0);
    expect(result).toBe('RESULT fail chain needs steps and nonnegative integer ROUNDS');
});

test('the last RESULT line wins; none is a failure', () => {
    expect(lastResult('RESULT fail a\nlog\nRESULT ok b\n')).toBe('RESULT ok b');
    expect(lastResult('no result here')).toBe('RESULT fail no result');
});

test('a waiting live update that drains the chain ends it before the next step with a release hold', async () => {
    const { isWorkerReleaseHold } = await import('../packages/core/src/worker-release');
    const { supervise } = await import('../packages/practice/src/supervise');
    const steps = [parseStep('scripts/gather-fish.ts cage'), parseStep('scripts/cook-food.ts 2000 lobster')];
    const calls: string[] = [];
    let drain: string[] = [];
    const deps = { stopped: () => false, log: () => {}, drained: () => drain,
        run: async (st: { script: string }) => { calls.push(st.script); drain = ['packages/practice/src/supervise.ts', 'a.ts', 'b.ts']; return 'RESULT ok'; } };
    const result = await runChain(steps, 1, deps);
    // The first step ran before the drain began; the second would start a new process on the old files.
    expect(calls).toEqual(['scripts/gather-fish.ts']);
    expect(result).toBe('RESULT fail no worker progress: release update pending: packages/practice/src/supervise.ts, a.ts and 1 more chain rounds=1 ok=1 failed=0');
    expect(isWorkerReleaseHold(result)).toBe(true);
    // The supervisor ends such a chain as release-paused, with no restart.
    const r = await supervise({ run: async () => ({ stdout: result, exitCode: 1 }), stopped: () => false, pause: async () => { throw Error('must not retry'); }, maxRestarts: 20 });
    expect(r).toEqual({ reason: 'release-paused', runs: 1 });
    // The chain's first step is the swarm's own start, which the swarm already checks: it runs even under a drain.
    calls.length = 0; drain = ['x.ts'];
    expect(await runChain([steps[0]!], 1, deps)).toBe('RESULT ok chain rounds=1 ok=1 failed=0');
    expect(calls).toEqual(['scripts/gather-fish.ts']);
    // With nothing to drain, every step runs.
    calls.length = 0;
    expect(await runChain(steps, 1, { ...deps, drained: () => [] })).toBe('RESULT ok chain rounds=1 ok=2 failed=0');
    expect(calls).toEqual(['scripts/gather-fish.ts', 'scripts/cook-food.ts']);
});

// The worker check (isStopFilePresent) also reads the checkout's own .practice, the cwd and STOP_FILE. While `hermetic`
// names a root, it runs the real check against that root alone, with an empty role (an explicit `undefined` would take
// the STOP_FILE default), so an owner stop-all in this checkout or a STOP_FILE in the environment cannot decide the
// result. Outside that window it is the real check unchanged.
const realStop = { ...stop }, realIsStopFilePresent = stop.isStopFilePresent;
let hermetic: string | null = null;
mock.module('../packages/workers/src/stop', () => ({ ...realStop,
    isStopFilePresent: (account: string | undefined, extra: readonly string[] = [], ...rest: [((path: string) => boolean)?, string?]) => hermetic === null
        ? realIsStopFilePresent(account, extra, ...rest)
        : realIsStopFilePresent(account, extra, path => existsSync(isAbsolute(path) ? path : join(hermetic!, path)), ''),
}));

test('a chain stops on a stop file in any case, in the practice or the live root', () => {
    const root = mkdtempSync(join(tmpdir(), 'chain-stop-'));
    hermetic = root;
    try {
        mkdirSync(join(root, '.practice', 'live'), { recursive: true });
        expect(chainStopped('Chainstoptest', root)).toBe(false);
        writeFileSync(join(root, '.practice', 'stop-chainstoptest'), 'owner pause\n');
        expect(chainStopped('Chainstoptest', root)).toBe(true);
        rmSync(join(root, '.practice', 'stop-chainstoptest'));
        writeFileSync(join(root, '.practice', 'live', 'stop-Chainstoptest'), 'owner pause\n');
        expect(chainStopped('Chainstoptest', root)).toBe(true);
        rmSync(join(root, '.practice', 'live', 'stop-Chainstoptest'));
        expect(chainStopped('Chainstoptest', root)).toBe(false);
        writeFileSync(join(root, '.practice', 'stop-all'), 'owner pause\n');
        expect(chainStopped('Chainstoptest', root)).toBe(true);
    } finally { hermetic = null; rmSync(root, { recursive: true, force: true }); }
});

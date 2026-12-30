import { test, expect } from 'bun:test';
import { prove, runBotName, wcPass, type ProveDeps } from '../src/prove';

function fakeDeps(over: Partial<ProveDeps> = {}): ProveDeps & { names: string[] } {
    const names: string[] = [];
    let n = 0;
    return {
        names,
        prepare: async (bot) => { names.push(bot); },
        checkStart: async () => ({ ok: true, detail: 'POS 3224 3245 0' }),
        run: async () => {
            n++;
            return { stdout: n % 2 === 1 ? 'RESULT ok' : 'RESULT bad', exitCode: 0 };
        },
        cleanup: async () => {},
        ...over,
    };
}

test('prove counts passing runs', async () => {
    const r = await prove({ bot: 'b', script: 's.ts', runs: 5, pass: s => s.includes('RESULT ok') }, fakeDeps());
    expect(r.runs).toBe(5);
    expect(r.passes).toBe(3);
    expect(r.results.map(x => x.ok)).toEqual([true, false, true, false, true]);
});

test('each run uses a fresh account so no old session can take over', async () => {
    const deps = fakeDeps();
    await prove({ bot: 'practice', script: 's.ts', runs: 3, preset: 'wc_lumbridge', pass: () => true }, deps);
    expect(deps.names.map(n => n.slice(-1))).toEqual(['1', '2', '3']);
    expect(deps.names.every(n => /^[a-zA-Z0-9]{1,12}$/.test(n))).toBe(true);
    expect(new Set(deps.names).size).toBe(3);
});

test('a run whose start does not match the preset fails even if the script passes', async () => {
    const deps = fakeDeps({ checkStart: async () => ({ ok: false, detail: 'POS 3222 3218 0, preset 3224 3245 0' }) });
    const r = await prove({ bot: 'b', script: 's.ts', runs: 1, preset: 'wc_lumbridge', pass: () => true }, deps);
    expect(r.passes).toBe(0);
    expect(r.results[0]!.tail).toContain('preset not loaded');
});

test('runBotName stays within the 12-char alphanumeric limit', () => {
    expect(runBotName('practice1', 10)).toMatch(/^[a-zA-Z0-9]{1,12}$/);
    expect(runBotName('practice1', 10).endsWith('10')).toBe(true);
    expect(runBotName('averylongname', 3)).toMatch(/^[a-z0-9]{1,12}$/);
});

test('a non-zero exit is a failed run even if the pass check matches', async () => {
    const deps = fakeDeps({ run: async () => ({ stdout: 'RESULT ok', exitCode: 1 }) });
    const r = await prove({ bot: 'b', script: 's.ts', runs: 2, pass: s => s.includes('RESULT ok') }, deps);
    expect(r.passes).toBe(0);
});

test('wcPass needs positive Woodcutting XP', () => {
    expect(wcPass('RESULT chops=7 wcXpGained=4375 seconds=63.9')).toBe(true);
    expect(wcPass('RESULT chops=0 wcXpGained=0 seconds=10')).toBe(false);
    expect(wcPass('crashed')).toBe(false);
});

test('in-process mode: passes on START matching the preset and RESULT ok', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    const made: string[] = [];
    const cleaned: string[] = [];
    const deps = {
        prepare: async (bot: string) => { made.push(bot); },
        run: async () => ({ stdout: 'START 3224 3245 0\nRESULT ok chopped 5', exitCode: 0 }),
        cleanup: async (bot: string) => { cleaned.push(bot); },
    };
    const r = await proveInProcess({ bot: 'gath', script: 's.ts', runs: 2, preset: 'wc_lumbridge', companions: [{ suffix: 'b', preset: 'fresh_lumbridge' }], pass: okPass }, deps);
    expect(r.passes).toBe(2);
    expect(made.length).toBe(4);
    expect(made[1]).toBe(made[0] + 'b');
    expect(made[3]).toBe(made[2] + 'b');
    expect(new Set(made).size).toBe(4);
    expect(cleaned).toEqual(made);
});

test('a start save passes when the account stands one tile off its saved tile, and no further', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    const at = (start: string, startSlack?: number) => proveInProcess({ bot: 'save', script: 's.ts', runs: 1, preset: 'wc_lumbridge', pass: okPass, startSlack }, {
        prepare: async () => {}, run: async () => ({ stdout: `START ${start}\nRESULT ok done`, exitCode: 0 }), cleanup: async () => {},
    });
    expect((await at('3223 3244 0')).passes).toBe(0);
    expect((await at('3223 3244 0', 1)).passes).toBe(1);
    expect((await at('3222 3244 0', 1)).passes).toBe(0);
    expect((await at('3223 3244 1', 1)).passes).toBe(0);
});

test('in-process mode keeps MILESTONE and RATE lines in the tail, so step timings reach the report', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    const out = ['START 3222 3218 0', 'noise', 'MILESTONE coins60 210', 'MILESTONE ardougne 540', 'RATE thieving 900 600', 'RESULT ok done'].join('\n');
    const deps = { prepare: async () => {}, run: async () => ({ stdout: out, exitCode: 0 }), cleanup: async () => {} };
    const r = await proveInProcess({ bot: 'mile', script: 's.ts', runs: 1, preset: 'floors_lumbridge', pass: okPass }, deps);
    expect(r.results[0]!.tail).toContain('MILESTONE coins60 210');
    expect(r.results[0]!.tail).toContain('MILESTONE ardougne 540');
    expect(r.results[0]!.tail).toContain('RATE thieving 900 600');
    expect(r.results[0]!.tail).not.toContain('noise');
});

test('in-process mode runs up to `parallel` runs at once and keeps results in run order', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    let live = 0, peak = 0, n = 0;
    const deps = {
        prepare: async () => {},
        run: async () => {
            const me = ++n;
            live++; peak = Math.max(peak, live);
            await Bun.sleep(me === 1 ? 60 : 20); // run 1 ends last, so order must not follow end time
            live--;
            return { stdout: `START 3222 3218 0\nRESULT ok run${me}`, exitCode: 0 };
        },
        cleanup: async () => {},
    };
    const r = await proveInProcess({ bot: 'par', script: 's.ts', runs: 5, preset: 'floors_lumbridge', pass: okPass, parallel: 3 }, deps);
    expect(peak).toBe(3);
    expect(r.passes).toBe(5);
    expect(r.results.map(x => x.tail.match(/run\d/)?.[0])).toEqual(['run1', 'run2', 'run3', 'run4', 'run5']);
});

test('in-process mode records a run whose prepare throws as failed and starts no run after it returns', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    let settled = false, lateStarts = 0, prepared = 0;
    const deps = {
        prepare: async () => {
            const me = ++prepared;
            if (me === 2) throw new Error('createBot collision');
        },
        run: async () => {
            if (settled) lateStarts++;
            await Bun.sleep(40);
            return { stdout: 'START 3222 3218 0\nRESULT ok', exitCode: 0 };
        },
        cleanup: async () => {},
    };
    const r = await proveInProcess({ bot: 'prep', script: 's.ts', runs: 3, preset: 'floors_lumbridge', pass: okPass, parallel: 2 }, deps)
        .finally(() => { settled = true; });
    await Bun.sleep(120);
    expect(r.results.length).toBe(3);
    expect(r.results[1]!.ok).toBe(false);
    expect(r.results[1]!.tail).toContain('createBot collision');
    expect(r.results[0]!.ok).toBe(true);
    expect(r.results[2]!.ok).toBe(true);
    expect(r.passes).toBe(2);
    expect(lateStarts).toBe(0);
});

test('in-process mode: a chain.ts run passes on the START line of its first step', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    const deps = (out: string) => ({ prepare: async () => {}, run: async () => ({ stdout: out, exitCode: 0 }), cleanup: async () => {} });
    const chain = ['  | START 3224 3245 0', 'CHAIN round=1 scripts/aio-skiller.ts ok RESULT ok', '  | START 3269 3166 0', 'RESULT ok chain rounds=1 ok=2 failed=0'].join('\n');
    expect((await proveInProcess({ bot: 'g', script: 'scripts/chain.ts', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps(chain))).passes).toBe(1);
    expect((await proveInProcess({ bot: 'g', script: 'scripts/chain.ts', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps('  | START 1 2 0\nRESULT ok chain rounds=1 ok=1 failed=0'))).passes).toBe(0);
    expect((await proveInProcess({ bot: 'g', script: 'scripts/chain.ts', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps(' | START 3224 3245 0\nRESULT ok'))).passes).toBe(0);
});

test('in-process mode: a missing or wrong START line fails the run', async () => {
    const { proveInProcess, okPass } = await import('../src/prove');
    const deps = (out: string) => ({ prepare: async () => {}, run: async () => ({ stdout: out, exitCode: 0 }), cleanup: async () => {} });
    expect((await proveInProcess({ bot: 'g', script: 's', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps('RESULT ok'))).passes).toBe(0);
    expect((await proveInProcess({ bot: 'g', script: 's', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps('START 1 2 0\nRESULT ok'))).passes).toBe(0);
    expect((await proveInProcess({ bot: 'g', script: 's', runs: 1, preset: 'wc_lumbridge', pass: okPass }, deps('START 3224 3245 0\nRESULT fail no tree'))).passes).toBe(0);
});

test('run bot names are new on every invocation, so no earlier save can win over the preset', async () => {
    const { runBotName } = await import('../src/prove');
    const a = runBotName('flor', 1);
    await Bun.sleep(5);
    const b = runBotName('flor', 1);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-zA-Z0-9]{1,12}$/);
});

test('in-process mode passes extra script arguments after the bot name', async () => {
    const { proveInProcess } = await import('../src/prove');
    let seen: string[] = [];
    const deps = { prepare: async () => {}, run: async (_s: string, _b: string, _t: number, args?: string[]) => { seen = args ?? []; return { stdout: 'START 3224 3245 0\nRESULT ok', exitCode: 0 }; }, cleanup: async () => {} };
    await proveInProcess({ bot: 'm', script: 's', scriptArgs: ['oaks', '600'], runs: 1, preset: 'wc_lumbridge', pass: () => true }, deps);
    expect(seen).toEqual(['oaks', '600']);
});

test('route fixtures keep the separator and leave a place for the co-op suffix', () => {
    const bot = runBotName('aiobf', 1, '_');
    expect(bot).toMatch(/^aiobf_[a-z0-9]{4}1$/);
    expect(bot + 'p').toHaveLength(12);
});

test('runBotName gives a new name on each call, whatever the clock', () => {
    const names = new Set(Array.from({ length: 200 }, () => runBotName('aiobf', 1)));
    expect(names.size).toBeGreaterThan(195);
});

test('runBun kills timed-out subprocesses even when stdout is held open by a grandchild', async () => {
    const { runBun } = await import('../src/prove');
    const start = Date.now();
    const res = await runBun(['-e', 'Bun.spawn([process.execPath, "-e", "await Bun.sleep(30000)"], {stdout: "inherit", stderr: "inherit"}); await Bun.sleep(30000);'], 500, process.cwd());
    expect(res.exitCode).toBe(124);
    expect(res.stdout).toContain('timed out');
    expect(Date.now() - start).toBeLessThan(10_000);
});

test('realInProcessDeps.cleanup removes both ephemeral bot directory and engine .sav file', async () => {
    const { existsSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { realInProcessDeps } = await import('../src/prove');
    const { practiceBotsRoot } = await import('../src/paths');
    const { playerSavePath } = await import('../src/save-library');
    const name = `clnt${process.pid.toString(36).slice(-5)}`;
    const botDir = join(practiceBotsRoot(), name);
    const saveFile = playerSavePath(name);
    mkdirSync(botDir, { recursive: true });
    writeFileSync(join(botDir, 'bot.env'), 'SERVER=localhost:8888\n');
    mkdirSync(join(saveFile, '..'), { recursive: true });
    writeFileSync(saveFile, 'sav');
    await realInProcessDeps.cleanup(name);
    expect(existsSync(botDir)).toBe(false);
    expect(existsSync(saveFile)).toBe(false);
});

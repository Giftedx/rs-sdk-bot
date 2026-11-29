// Runs one floor script N times on the LOCAL practice server, one bot at a time, each on a fresh account with a
// preset. Usage: RANDOM_EVENTS=0 bun tools/measure/floor-run.ts <script> <preset> <runs> [script args...]
// Prints each run's START / BAND / FLOOR / CYCLE / NOTE / WARN / RESULT lines.
// FLOOR_HELPER=<preset> also prepares a helper account <bot>b with that preset (the script logs it in);
// FLOOR_HELPER2=<preset> a second helper <bot>c.
import { resolve } from 'node:path';
import { realInProcessDeps, runBotName } from '../../packages/practice/src/prove';
import { admitStart } from '../../scripts/measure/bench-start-check';

const root = resolve(import.meta.dir, '..', '..');

// Shared admission check (packages/core/src/heavy-admission.ts + scripts/measure/bench-start-check.ts).
async function waitForRoom(): Promise<void> {
    const refusal = await admitStart({ root, ports: [], engines: 1 }, 30 * 60_000, {
        log: l => console.log(`NOTE ${l}`),
    });
    if (refusal) throw new Error(refusal);
}

const [script, preset, runsArg, ...rest] = process.argv.slice(2);
const runs = Number(runsArg ?? 3);
const helper = process.env.FLOOR_HELPER;
const helper2 = process.env.FLOOR_HELPER2;
let passes = 0;
for (let i = 1; i <= runs; i++) {
    await waitForRoom();
    const bot = runBotName('floor', i);
    const t0 = Date.now();
    try {
        await realInProcessDeps.prepare(bot, preset);
        if (helper) await realInProcessDeps.prepare(bot + 'b', helper);
        if (helper2) await realInProcessDeps.prepare(bot + 'c', helper2);
        const { stdout, exitCode } = await realInProcessDeps.run(script!, bot, 900_000, rest);
        for (const l of stdout.split(/\r?\n/)) if (/^(START|BAND|FLOOR|LEVELUP|CYCLE|RESULT|WARN|NOTE|LEDGER)/.test(l) || /error/i.test(l)) console.log(`run${i} ${l}`);
        const ok = exitCode === 0 && /^RESULT ok/m.test(stdout);
        if (ok) passes++;
        console.log(`run${i} ${ok ? 'PASS' : 'FAIL'} exit=${exitCode} ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } finally {
        await realInProcessDeps.cleanup(bot);
        if (helper) await realInProcessDeps.cleanup(bot + 'b');
        if (helper2) await realInProcessDeps.cleanup(bot + 'c');
    }
}
console.log(`passed ${passes}/${runs}`);

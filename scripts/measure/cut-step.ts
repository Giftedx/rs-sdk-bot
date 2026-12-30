// Plays one script step in two entries, as a live stop does: the first entry logs out at logged-in tick n, then the same
// step starts again on the same account in the same world. cut-row.ts does this for a row of the plan. This probe takes
// a step text (packages/core/src/chain-step.ts), so a worker setting that no row uses yet has the same proof.
//
// Usage: bun scripts/measure/cut-step.ts <bench account> <cut tick> "<script> [arg ...] [KEY=value ...]"
//        bun scripts/measure/cut-step.ts <bench account> ground:<item id> "<step>"   the stop comes when that item lies on the ground
//        bun scripts/measure/cut-step.ts <bench account> waits "<step>"   one process: again after each logged-out wait of the step
// It runs in lockstep practice only. The lines of the first entry have the prefix `CUT1| ` (cut-row.ts firstEntryLine).
// The result adds up the logged-in ticks of both entries and the board price of the relog.
import { resolve } from 'node:path';
import { parseStep, type Step } from '../../packages/core/src/chain-step';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { contestedProgress, isContestedWait, parseWaitOffline, practiceOfflineWait, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { firstEntryLine } from './cut-row';

const root = resolve(import.meta.dir, '..', '..');
const FIRST = '--first-entry';

/** `tick` 0 with no `drop`: no cut, but each logged-out wait that the step asks for, as playPastWaits of the live runner plays them. */
export interface StepCut { account: string; tick: number; /** The cut comes at the first tick with this item on the ground. */ drop?: number; text: string; step: Step; first: boolean }

/** Reads the arguments, and refuses every run that is not a lockstep bench of one bench account. */
export function parseStepCut(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): StepCut {
    const [account = '', at, text = '', first] = argv;
    if (env.SIM_LOCKSTEP !== '1' || !/^aiob[a-z0-9_]+$/.test(account)) throw Error('A step cut requires a local lockstep bench account');
    const drop = Number(/^ground:(\d+)$/.exec(at ?? '')?.[1] ?? 0), waits = at === 'waits' || drop > 0, tick = waits ? 0 : Number(at);
    if (!waits && (!Number.isSafeInteger(tick) || tick < 1)) throw Error('A step cut needs the logged-in tick of the stop');
    return { account, tick, ...(drop ? { drop } : {}), text, step: parseStep(text), first: first === FIRST };
}

/** Whether the first entry ended by itself for a logged-out wait, before the cut tick. */
const asksWait = (out: string): boolean => out.split('\n').some(l => l.startsWith('RESULT fail ') && parseWaitOffline(l) !== null);

/** The result of both entries: the first logged out at the cut, and the second one passed. A second entry that finds its
 *  quest complete passes too, as on a live row (plan-row-live.ts stepResultOk). */
export function stepCutResult(cut: number | string, first: { code: number; out: string }, second: { code: number; out: string } | null): string {
    const entries = [first, second].flatMap(e => [...(e?.out ?? '').matchAll(/^LEDGER ticks=(\d+)/gm)].map(m => Number(m[1])));
    const ticks = entries.reduce((n, t) => n + t, 0) + RELOG_PENALTY_TICKS * Math.max(0, entries.length - 1);
    const stopped = (first.code === 0 || asksWait(first.out)) && /^LOGOUT logged-out/m.test(first.out);
    const passed = !!second && ((second.code === 0 && /^RESULT ok\b/m.test(second.out)) || /^RESULT fail .*refused:? .+ is complete\b/m.test(second.out));
    const ok = stopped && passed;
    return `RESULT ${ok ? 'ok' : 'fail'} cut-step ${JSON.stringify({ cut, stopped, entries, ticks })}`;
}

/** The first entry: the step in this process, ended at the cut tick as a stop of the live runner ends it. */
async function firstEntry(cut: StepCut): Promise<number> {
    const { runHostedBot } = await import('../../packages/core/src/host');
    const { openBot } = await import('../../packages/core/src/bot');
    const stop = new AbortController();
    let ticks = 0;
    const open: typeof openBot = async (name, opts) => {
        const s = await openBot(name, opts);
        s.onTick(() => {
            ticks++;
            const due = cut.drop ? s.sdk.getState()?.groundItems.some(g => g.id === cut.drop) : ticks === cut.tick;
            if (due && !stop.signal.aborted) stop.abort(`practice cut at tick ${ticks}`);
        });
        return s;
    };
    const { script, args, env } = cut.step;
    await runHostedBot({ name: cut.account, script, args, env }, { open, cancel: stop.signal, logFile: null, prefix: false });
    return stop.signal.aborted ? 0 : 1;
}

async function run(args: string[], env: Record<string, string>, line: (text: string) => string): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn(['bun', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, ...env } });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    for (const text of (out + err).split(/\r?\n/)) if (text) console.log(line(text));
    return { code: await proc.exited, out };
}

/** The step in this process, and again after each wait. The variables of its modules live on, as in one row process. */
async function pastWaits(cut: StepCut): Promise<number> {
    const { runHostedBot } = await import('../../packages/core/src/host');
    const { script, args, env } = cut.step, port = Number(process.env.BENCH_SNAPSHOT_PORT);
    if (!Number.isInteger(port) || port < 1) throw Error('The waits of a step need the save port of the bench');
    let ticks = 0, entries = 0, reruns = 0, waited = 0;
    const out = (line: string) => {
        ticks += Number(/^LEDGER ticks=(\d+)/.exec(line)?.[1] ?? 0);
        // The host takes console.log for the lines of its bots.
        process.stdout.write(`${line}\n`);
    };
    for (let previous: string | undefined; ;) {
        const end = await runHostedBot({ name: cut.account, script, args, env }, { out, logFile: null, prefix: false });
        if (contestedProgress(end.result, previous)) reruns = waited = 0;
        const wait = end.ok ? null : shouldWaitOffline(end.result, reruns++, previous, waited);
        entries++;
        if (wait === null) {
            console.log(`RESULT ${end.ok ? 'ok' : 'fail'} step-waits ${JSON.stringify({ entries, ticks: ticks + RELOG_PENALTY_TICKS * (entries - 1) })}`);
            return end.ok ? 0 : 1;
        }
        previous = end.result;
        await practiceOfflineWait(port, wait);
        waited = isContestedWait(end.result) ? waited + wait : 0;
    }
}

async function main(): Promise<number> {
    const cut = parseStepCut(process.argv.slice(2));
    if (!cut.tick && !cut.drop) return pastWaits(cut);
    if (cut.first) return firstEntry(cut);
    // Both processes get the settings of the step. A quest module that the sweep imports while it plays (sweep-travel.ts
    // handOver) runs outside the scope of the hosted bot, so it reads the environment of its process.
    const { script, args, env } = cut.step, at = cut.drop ? `ground:${cut.drop}` : cut.tick;
    const first = await run([import.meta.path, cut.account, String(at), cut.text, FIRST], env, firstEntryLine);
    const second = first.code === 0 || asksWait(first.out) ? await run([script, cut.account, ...args], env, text => text) : null;
    const result = stepCutResult(at, first, second);
    console.log(result);
    return result.startsWith('RESULT ok') ? 0 : 1;
}

if (import.meta.main) process.exit(await main());

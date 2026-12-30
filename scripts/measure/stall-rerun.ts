// Practice only: a stage whose step (stall-rerun-step.ts) stands in front of an open page. It runs through
// runInProcessStage of the live runner with the gameplay settings of a solo row, and stallRerunsOf decides on the next
// play, as in the runner. Round 1 stands in the first play only: the second play answers the page and ends the stage.
// Round 2 stands in each play: the stage stops after the second one. It runs only with a limit of its own, because a
// practice stand plays about one tick a second. Bench: extra:stall-rerun (the limit of a row), extra:stall-rerun-twice.
// Usage: bun scripts/measure/stall-rerun.ts <bot> [limit]
import { join, resolve } from 'node:path';
import { runInProcessStage } from '../ironman-live-run/live-runner';
import { runStepInProcess } from '../ironman-live-run/plan-row-live';
import { stageGameplay } from '../ironman-live-run/plan-stages';
import type { RunnerContext } from '../ironman-live-run/session-safety';
import { stallRerunsOf, type StageDef } from '../ironman-live-run/stage-receipt';

let stands = 0;

/** The stage: one step in the step host of the plan rows. It fails as a plan row does (plan-row-live.ts runStep). */
export async function run(ctx: RunnerContext, opts: { onLine?: (line: string) => void } = {}): Promise<void> {
    const mode = stands > 0 ? 'stand' : 'answer';
    stands = Math.max(0, stands - 1);
    const step = { script: 'scripts/measure/stall-rerun-step.ts', args: [mode], env: {}, text: `stall-rerun-step ${mode}` };
    const { result } = await runStepInProcess({ account: ctx.account, step, open: ctx.openBot, out: opts.onLine });
    if (!/^RESULT ok\b/.test(result)) throw Error(`PLAN_ROW_STEP_FAILED stall-rerun: ${step.text}: ${result.slice(0, 200)}`);
}

// Not awaited at the top level: run-module.ts imports this file again as the stage, and that import waits for its end.
if (import.meta.main) void drive();

async function drive(): Promise<void> {
    const [bot, own] = process.argv.slice(2);
    if (!bot) { console.log('RESULT fail usage: bun scripts/measure/stall-rerun.ts <bot> [limit]'); process.exit(2); }
    const stage: StageDef = { id: 'stall-rerun', kind: 'module', script: 'scripts/measure/stall-rerun.ts', outputs: {} };
    const env = { ...process.env, ...stageGameplay(false, own ? { ...process.env, STALL_TICKS: own } : process.env) }, log = join(resolve(import.meta.dir, '..', '..'), '.practice', 'sim', `stall-rerun-${process.pid}.log`);
    const rounds: string[] = [], standTicks: number[] = [];
    for (const [round, count] of own ? [[1, 1], [2, 2]] : [[1, 1]]) {
        stands = count;
        for (let reruns = 0; ; reruns++) {
            const { code, text } = await runInProcessStage(stage, bot, '', env, log, null, false);
            const from = /MILESTONE stand from (\d+)/.exec(text)?.[1], to = /^LEDGER ticks=(\d+)/m.exec(text)?.[1], out = /^LOGOUT logged-out/m.test(text);
            if (from && to) standTicks.push(Number(to) - Number(from));
            rounds.push(`${round}:${code === 0 ? 'ok' : 'stand'}${out ? ':out' : ':online'}`);
            console.log(`MILESTONE round ${round} play ${reruns + 1} code=${code} logout=${out} reruns=${stallRerunsOf(code, text)}`);
            if (code === 0 || reruns >= stallRerunsOf(code, text)) break;
        }
    }
    const limit = Number(env.STALL_TICKS);
    const ok = rounds.join(' ') === `1:stand:out 1:ok:out${own ? ' 2:stand:out 2:stand:out' : ''}` && standTicks.length === (own ? 3 : 1) && standTicks.every(t => t >= limit && t <= limit + 80);
    console.log(`RESULT ${ok ? 'ok' : 'fail'} rounds=${rounds.join(' ')} standTicks=${standTicks}`);
    process.exit(ok ? 0 : 1);
}

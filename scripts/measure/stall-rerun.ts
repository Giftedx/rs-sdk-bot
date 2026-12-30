// Practice only: a stage that stands in front of an open page, as the live stage before the boss of Haunted Mine did. It
// runs through runInProcessStage of the live runner with the gameplay settings of a solo row, and stallRerunsOf decides on
// the next play, as in the runner. Round 1 stands in the first play only: the second play answers the page and ends the
// stage. Round 2 stands in each play: the stage stops after the second one.
// Usage: bun scripts/measure/stall-rerun.ts <bot>
import { join, resolve } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { runInProcessStage } from '../ironman-live-run/live-runner';
import { ROW_STALL_TICKS, stageGameplay } from '../ironman-live-run/plan-stages';
import { stallRerunsOf, type StageDef } from '../ironman-live-run/stage-receipt';

let stands = 0;

/** The stage: it talks to the Cook and, while `stands` is above 0, does not answer his first page. */
export async function run(ctx: { openBot(): Promise<Session>; settle(sessions: Session[], ok: boolean, detail: string): Promise<unknown> }, o: { onLine?: (line: string) => void } = {}): Promise<void> {
    const s = await ctx.openBot();
    const open = () => !!s.sdk.getDialog()?.isOpen;
    const cook = s.sdk.getState()?.nearbyNpcs.find(n => /^cook$/i.test(n.name)), talk = cook?.optionsWithIndex.find(o => /talk/i.test(o.text));
    if (!cook || !talk) throw Error('no Cook in view');
    await s.direct({ type: 'interactNpc', npcIndex: cook.index, optionIndex: talk.opIndex, reason: 'SDK' });
    for (let i = 0; i < 20 && !open(); i++) await waitTicks(s, 1);
    if (!open()) throw Error('the Cook opened no page');
    if (stands > 0) { stands--; o.onLine?.(`MILESTONE stand from ${s.tick()}`); while (true) await waitTicks(s, 1); }
    for (let i = 0; i < 60 && open(); i++) { if (!s.sdk.getDialog()?.isWaiting) void s.sdk.sendClickDialog(0); await waitTicks(s, 1); }
    await ctx.settle([s], !open(), 'the page is answered');
}

if (import.meta.main) {
    const bot = process.argv[2];
    if (!bot) { console.log('RESULT fail usage: bun scripts/measure/stall-rerun.ts <bot>'); process.exit(2); }
    const self = await import('./stall-rerun');
    const stage: StageDef = { id: 'stall-rerun', kind: 'module', script: 'scripts/measure/stall-rerun.ts', outputs: {} };
    const env = { ...process.env, ...stageGameplay(false, process.env) }, log = join(resolve(import.meta.dir, '..', '..'), '.practice', 'sim', `stall-rerun-${process.pid}.log`);
    const rounds: string[] = [], standTicks: number[] = [];
    for (const [round, count] of [[1, 1], [2, 2]] as const) {
        self.setStands(count);
        for (let reruns = 0; ; reruns++) {
            const { code, text } = await runInProcessStage(stage, bot, '', env, log, null, false);
            const from = /MILESTONE stand from (\d+)/.exec(text)?.[1], to = /^LEDGER ticks=(\d+)/m.exec(text)?.[1], out = /^LOGOUT logged-out/m.test(text);
            if (from && to) standTicks.push(Number(to) - Number(from));
            rounds.push(`${round}:${code === 0 ? 'ok' : 'stand'}${out ? ':out' : ':online'}`);
            console.log(`MILESTONE round ${round} play ${reruns + 1} code=${code} logout=${out} reruns=${stallRerunsOf(code, text)}`);
            if (code === 0 || reruns >= stallRerunsOf(code, text)) break;
        }
    }
    const ok = rounds.join(' ') === '1:stand:out 1:ok:out 2:stand:out 2:stand:out' && standTicks.length === 3 && standTicks.every(t => t >= ROW_STALL_TICKS && t <= ROW_STALL_TICKS + 80);
    console.log(`RESULT ${ok ? 'ok' : 'fail'} rounds=${rounds.join(' ')} standTicks=${standTicks}`);
    process.exit(ok ? 0 : 1);
}

export function setStands(n: number): void { stands = n; }

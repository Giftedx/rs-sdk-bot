// Runs the rest of the IrnBru ironman run (live-runner --resume) to the end.
// Owner stop files apply to the chain and the direct runner. Only the owner can lift a hold.
// A stage that failed before play started (live-runner exit EXIT_TRANSIENT: a claim or network error) is retried with
// --resume, at most MAX_TRIES times per stage. Any other failure ends the chain: trace it and prove the repair on
// practice before the next live start.
// The next stage is the first one without a passing receipt for the account (stage-receipt.ts) in the planner's
// stage table (plan-stages.ts: optimized, the default). --account and --alt name the pair (default IrnBru and
// Mightyrod). Other arguments, such as --accept-legacy-state and --plan, go to live-runner.ts.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { appendLog } from '../../packages/core/src/log-rotate';
import { ensureLiveRouteServiceAndPrewarm } from './live-runner';
import { parseStagePlan, stageTable, usePlanAccount } from './plan-stages';
import { EXIT_TRANSIENT, loadKeyedState, resumeIndex } from './stage-receipt';
import { liveHold, livePair } from './owner-hold';

const ROOT = resolve(import.meta.dir, '..', '..');
const DIR = join(ROOT, '.practice', 'ironman-live-run');
const LOG = join(DIR, 'logs', 'chain.log');
const MAX_TRIES = 6;
const log = (m: string) => { const l = `[chain ${new Date().toISOString()}] ${m}`; console.log(l); appendLog(LOG, l + '\n'); };

if (import.meta.main) {
    const args = process.argv.slice(2);
    const { account, alt } = livePair(args);
    const hold = liveHold(account, alt);
    if (hold) throw Error(hold);
    usePlanAccount(account);
    const stages = stageTable(parseStagePlan(args));
    const nextStage = (): string | null => {
        const { state } = loadKeyedState(DIR, account, alt, args.includes('--accept-legacy-state'));
        const idx = resumeIndex(stages, state, account, alt);
        return idx < 0 ? null : stages[idx]!.id;
    };
    const tries = new Map<string, number>();
    mkdirSync(join(DIR, 'logs'), { recursive: true });
    await ensureLiveRouteServiceAndPrewarm({ log });
    for (;;) {
        const stage = nextStage();
        if (!stage) { log('ALL STAGES PASSED'); break; }
        const stop = liveHold(account, alt);
        if (stop) { log(stop); break; }
        const n = (tries.get(stage) ?? 0) + 1;
        if (n > MAX_TRIES) { log(`${stage} failed ${MAX_TRIES} times; ending`); break; }
        tries.set(stage, n);
        log(`start ${stage} try ${n}`);
        const proc = Bun.spawn(['bun', join(import.meta.dir, 'live-runner.ts'), '--resume', ...args], {
            cwd: ROOT, stdout: 'inherit', stderr: 'inherit', windowsHide: true,
            env: { ...process.env, ROUTE_SERVICE: process.env.ROUTE_SERVICE || '1' },
        });
        const code = await proc.exited;
        const next = nextStage();
        log(`runner exit ${code}; next=${next ?? 'none'}`);
        // A clean exit with the same next stage is a stop the runner chose (--ready-only, ready-gate.ts): the next run stops there too.
        if (code === 0 && next === stage) { log(`runner stopped before ${stage} with no failure; ending`); break; }
        if (code === 0) continue;
        if (code !== EXIT_TRANSIENT) { log(`${stage} failed during play (exit ${code}); ending for a practice repair`); break; }
        await Bun.sleep(30_000);
    }
}

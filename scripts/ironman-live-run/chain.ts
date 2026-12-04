// Runs the rest of the IrnBru ironman run (live-runner --resume) to the end.
// The owner hold stop-IrnBru keeps IrnBru out of fleet work. It is lifted only
// while this chain runs and is put back when the chain ends, whatever the result.
// A stage that failed before play started (live-runner exit EXIT_TRANSIENT: a claim or network error) is retried with
// --resume, at most MAX_TRIES times per stage. Any other failure ends the chain: trace it and prove the repair on
// practice before the next live start.
// The next stage is the first one without a passing receipt for the account (stage-receipt.ts). Extra arguments, such
// as --accept-legacy-state, go to live-runner.ts.
import { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EXIT_TRANSIENT, STAGES, loadKeyedState, resumeIndex } from './stage-receipt';

const ROOT = resolve(import.meta.dir, '..', '..');
const DIR = join(ROOT, '.practice', 'ironman-live-run');
const ACCOUNT = 'IrnBru';
const ALT = 'Mightyrod';
const STOP = join(ROOT, '.practice', `stop-${ACCOUNT}`);
const HELD = join(DIR, `stop-${ACCOUNT}.held`);
const LOG = join(DIR, 'logs', 'chain.log');
const MAX_TRIES = 6;
const OTHER_STOPS = ['stop-all', 'stop-swarm', 'stop-ironman-chain'];
const EXTRA_ARGS = process.argv.slice(2);
const ACCEPT_LEGACY = EXTRA_ARGS.includes('--accept-legacy-state');

mkdirSync(join(DIR, 'logs'), { recursive: true });
const log = (m: string) => { const l = `[chain ${new Date().toISOString()}] ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const nextStage = (): string | null => {
    const { state } = loadKeyedState(DIR, ACCOUNT, ALT, ACCEPT_LEGACY);
    const idx = resumeIndex(STAGES, state, ACCOUNT, ALT);
    return idx < 0 ? null : STAGES[idx]!.id;
};

if (existsSync(STOP)) { renameSync(STOP, HELD); log(`lifted ${STOP} -> ${HELD}`); }
const restore = () => {
    if (existsSync(HELD) && !existsSync(STOP)) { renameSync(HELD, STOP); log('restored stop-IrnBru'); }
    else if (!existsSync(STOP)) { writeFileSync(STOP, 'owner hold: IrnBru is an ironman and stands alone at Varrock East bank; keep it out of fleet work (not part of the muster release)'); log('wrote stop-IrnBru'); }
};
process.on('exit', restore);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

const tries = new Map<string, number>();
try {
    for (;;) {
        const stage = nextStage();
        if (!stage) { log('ALL STAGES PASSED'); break; }
        const stop = OTHER_STOPS.find(n => existsSync(join(ROOT, '.practice', n)));
        if (stop) { log(`stop file ${stop} present; ending`); break; }
        const n = (tries.get(stage) ?? 0) + 1;
        if (n > MAX_TRIES) { log(`${stage} failed ${MAX_TRIES} times; ending`); break; }
        tries.set(stage, n);
        log(`start ${stage} try ${n}`);
        const proc = Bun.spawn(['bun', join(import.meta.dir, 'live-runner.ts'), '--resume', '--account', ACCOUNT, '--alt', ALT, ...EXTRA_ARGS], {
            cwd: ROOT, stdout: 'inherit', stderr: 'inherit', windowsHide: true,
        });
        const code = await proc.exited;
        log(`runner exit ${code}; next=${nextStage() ?? 'none'}`);
        if (code === 0) continue;
        if (code !== EXIT_TRANSIENT) { log(`${stage} failed during play (exit ${code}); ending for a practice repair`); break; }
        await Bun.sleep(30_000);
    }
} finally {
    restore();
}

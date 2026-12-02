// Several bot scripts in a row on one account, as one swarm job: fish then cook, gather then fletch. Each step is
// its own child process (packages/core/src/run-child.ts) with its own login and logout, so every step keeps its
// own checks. ROUNDS repeats the list (0: until a stop file or the first failed step).
// Usage: bun scripts/chain.ts <account> "<script> [arg ...] [KEY=value ...]" ["<step>" ...]
//   e.g. bun scripts/chain.ts Masterbaiter "scripts/gather-fish.ts cage 3000" "scripts/cook-food.ts 2000 lobster"
// The account goes in as each script's first argument. KEY=value tokens set that step's environment.
// A host job with this script (packages/core/src/host.ts) runs the same step texts in-process, one bot per account.
import { resolve } from 'node:path';
import { runChild } from '../packages/core/src/run-child';
import { hasStopFile } from '../packages/core/src/practice-paths';
import { isStopFilePresent } from '../packages/workers/src/stop';
import { parseStep, runChainSteps as runChain, type Step } from '../packages/core/src/chain-step';
import { workerDrain } from '../packages/core/src/live-update-pending';

export { parseStep, runChain, type Step };

// The same stop files that end an in-process chain (host.ts, hasStopFile: any case, the practice or the live root) and
// a worker (isStopFilePresent: stop-all and STOP_FILE).
export const chainStopped = (account: string, root: string): boolean => hasStopFile(account, root) || isStopFilePresent(account);

if (import.meta.main) {
    const [account, ...texts] = process.argv.slice(2);
    if (!account || !texts.length) { console.log('RESULT fail usage: chain.ts <account> "<script> [args] [KEY=value]" ...'); process.exit(2); }
    const steps = texts.map(parseStep), rounds = Number(process.env.ROUNDS ?? 1), root = resolve(import.meta.dir, '..');
    const stopped = () => chainStopped(account, root);
    const result = await runChain(steps, rounds, { stopped, log: console.log,
        run: st => runChild([st.script, account, ...st.args], { ...process.env, ...st.env }),
        drained: () => workerDrain(root),
    });
    console.log(result);
    process.exit(/^RESULT ok(?: |$)/.test(result) ? 0 : 1);
}

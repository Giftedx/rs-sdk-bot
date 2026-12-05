// Runs one worker step on an account, and runs it again after a safe stop: the worker's `RESULT fail stopped` line with
// died=false, which the HP floor's escape and stop give (packages/core/src/hp-floor.ts) when food runs out under
// attack. A live controller starts the worker again after such a stop; a route segment does the same here. At most
// ATTEMPTS runs (default 3). Exits 0 only when a run ends `RESULT ok`.
// Usage: bun scripts/route/retry-safe-stop.ts <account> "<script> [arg ...] [KEY=value ...] [-- literal args]"
import { runChild } from '../../packages/core/src/run-child';
import { parseStep } from '../../packages/core/src/chain-step';

export const safeStop = (result: string) => /^RESULT fail stopped .* died=false(?: |$)/.test(result);

if (import.meta.main) {
    const [account, text] = process.argv.slice(2);
    if (!account || !text) {
        console.log('RESULT fail usage: retry-safe-stop.ts <account> "<script> [args] [KEY=value]"');
        process.exit(2);
    }
    const step = parseStep(text), attempts = Math.max(1, Number(process.env.ATTEMPTS ?? 3));
    let result = '';
    for (let i = 1; i <= attempts; i++) {
        result = await runChild([step.script, account, ...step.args], { ...process.env, ...step.env });
        console.log(`RETRY_SAFE_STOP attempt=${i} ${result}`);
        if (!safeStop(result)) break;
    }
    const ok = /^RESULT ok(?: |$)/.test(result);
    console.log(ok ? `RESULT ok retry-safe-stop ${result.slice('RESULT ok'.length).trim()}` : result);
    process.exit(ok ? 0 : 1);
}

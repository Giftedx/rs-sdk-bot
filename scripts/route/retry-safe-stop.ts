// Runs one worker step on an account, and runs it again after a safe stop: the worker's `RESULT fail stopped` line with
// died=false, which the HP floor's escape and stop give (packages/core/src/hp-floor.ts) when food runs out under
// attack. A live controller starts the worker again after such a stop; a route segment does the same here. At most
// ATTEMPTS runs (default 3). Exits 0 only when a run ends `RESULT ok`.
// Usage: bun scripts/route/retry-safe-stop.ts <account> "<script> [arg ...] [KEY=value ...] [-- literal args]"
import { runDirectChild } from '../../packages/core/src/run-child';
import { parseStep, type Step } from '../../packages/core/src/chain-step';

export const safeStop = (result: string) => /^RESULT fail stopped .* died=false(?: |$)/.test(result);

/** Keeps the last death line of a worker's output, which comes in pieces. */
export function deathLines(): { push(text: string): void; last(): string } {
    let rest = '', last = '';
    return {
        push(text) {
            const all = rest + text, end = all.lastIndexOf('\n') + 1;
            for (const m of all.slice(0, end).matchAll(/^DEATH at=.*$/gm)) last = m[0];
            rest = all.slice(end);
        },
        last: () => last,
    };
}

// Worker lines stay at column 0, so the LEDGER readers (route-chain.ts parseLedgers, live-runner.ts
// parseStageTelemetry) count every attempt. The wrapper's own RESULT line still comes last.
export async function runAttempts(account: string, step: Step, attempts: number): Promise<string> {
    let result = '';
    for (let i = 1; i <= attempts; i++) {
        const deaths = deathLines();
        result = await runDirectChild([step.script, account, ...step.args], { ...process.env, ...step.env }, deaths.push);
        // The worker's lines go past the row runner, which reports the death (ironman-live-run/row-death.ts recordOfLine).
        if (deaths.last()) console.log(`RETRY_SAFE_STOP_${deaths.last()}`);
        console.log(`RETRY_SAFE_STOP attempt=${i} ${result}`);
        if (!safeStop(result)) break;
    }
    return result;
}

if (import.meta.main) {
    const [account, text] = process.argv.slice(2);
    if (!account || !text) {
        console.log('RESULT fail usage: retry-safe-stop.ts <account> "<script> [args] [KEY=value]"');
        process.exit(2);
    }
    const result = await runAttempts(account, parseStep(text), Math.max(1, Number(process.env.ATTEMPTS ?? 3)));
    const ok = /^RESULT ok(?: |$)/.test(result);
    console.log(ok ? `RESULT ok retry-safe-stop ${result.slice('RESULT ok'.length).trim()}` : result);
    process.exit(ok ? 0 : 1);
}

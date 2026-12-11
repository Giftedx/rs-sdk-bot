// Runs one worker step on an account, and runs it again after a safe stop: the worker's `RESULT fail stopped` line with
// died=false, which the HP floor's escape and stop give (packages/core/src/hp-floor.ts) when food runs out under
// attack. A live controller starts the worker again after such a stop; a route segment does the same here. At most
// ATTEMPTS runs (default 3). Exits 0 only when a run ends `RESULT ok`.
// Usage: bun scripts/route/retry-safe-stop.ts <account> "<script> [arg ...] [KEY=value ...] [-- literal args]"
import { runDirectChild } from '../../packages/core/src/run-child';
import { parseStep, type Step } from '../../packages/core/src/chain-step';

export const safeStop = (result: string) => /^RESULT fail stopped .* died=false(?: |$)/.test(result);

// Worker lines stay at column 0, so the LEDGER readers (route-chain.ts parseLedgers, live-runner.ts
// parseStageTelemetry) count every attempt. The wrapper's own RESULT line still comes last.
export async function runAttempts(account: string, step: Step, attempts: number): Promise<string> {
    let result = '';
    for (let i = 1; i <= attempts; i++) {
        result = await runDirectChild([step.script, account, ...step.args], { ...process.env, ...step.env });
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
    if (ok && text.includes('TARGET_COINS=35000')) {
        const [{ ensureBankOpen, withdrawBatchFast }, { accountOf, getWorld, openBot, settle }, { depositPack }, { waitUntil }, { goTo }] = await Promise.all([
            import('../../packages/core/src/bank-trip'),
            import('../../packages/core/src/bot'),
            import('../../packages/core/src/deposit'),
            import('../../packages/core/src/ticks'),
            import('../../packages/core/src/walk'),
        ]);
        const s = await openBot(account);
        try {
            const bank = { x: 2655, z: 3283, level: 0 };
            const walked = await goTo(s, await getWorld(), bank, accountOf(s), { legTimeoutTicks: 120 });
            if (!walked.ok) throw Error(`clear-pack walk: ${walked.detail ?? walked.reason}`);
            const opened = await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, requireObservation: true });
            if (!opened.ok) throw Error(`clear-pack bank: ${opened.message ?? 'did not open'}`);
            const KEEP = new Set([995, 563, 556, 555, 554]);
            await depositPack(s, i => KEEP.has(i.id));
            const invCount = (id: number) => (s.sdk.getInventory() ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
            const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            const bankCount = (id: number) => bankItems.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
            const reqs: { id: number; amount: number }[] = [];
            const needCoins = bankCount(995);
            if (needCoins > 0) reqs.push({ id: 995, amount: needCoins });
            const magic = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
            if (magic >= 37 && bankCount(563) + invCount(563) >= 2 && bankCount(556) + invCount(556) >= 6 && bankCount(555) + invCount(555) >= 1 && bankCount(554) + invCount(554) >= 1) {
                if (invCount(563) < 2) reqs.push({ id: 563, amount: 2 - invCount(563) });
                if (invCount(556) < 6) reqs.push({ id: 556, amount: 6 - invCount(556) });
                if (invCount(555) < 1) reqs.push({ id: 555, amount: 1 - invCount(555) });
                if (invCount(554) < 1) reqs.push({ id: 554, amount: 1 - invCount(554) });
            }
            if (reqs.length > 0) {
                await withdrawBatchFast(s as any, reqs, (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }));
            }
            await s.bot.closeBank();
            await settle([s], true, 'clear-pack-after-knights');
        } catch (err) {
            await settle([s], false, String(err));
            console.log(`RESULT fail retry-safe-stop ${String(err)}`);
            process.exit(1);
        }
    }
    console.log(ok ? `RESULT ok retry-safe-stop ${result.slice('RESULT ok'.length).trim()}` : result);
    process.exit(ok ? 0 : 1);
}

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
    if (ok && text.includes('TARGET_COINS=35000')) {
        const [{ ensureBankOpen }, { accountOf, getWorld, openBot, settle }, { depositPack }, { goTo }] = await Promise.all([
            import('../../packages/core/src/bank-trip'),
            import('../../packages/core/src/bot'),
            import('../../packages/core/src/deposit'),
            import('../../packages/core/src/walk'),
        ]);
        const s = await openBot(account);
        try {
            const bank = { x: 2655, z: 3283, level: 0 };
            const walked = await goTo(s, await getWorld(), bank, accountOf(s), { legTimeoutTicks: 120 });
            if (!walked.ok) throw Error(`clear-pack walk: ${walked.detail ?? walked.reason}`);
            const opened = await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4 });
            if (!opened.ok) throw Error(`clear-pack bank: ${opened.message ?? 'did not open'}`);
            await depositPack(s, i => i.id === 995);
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

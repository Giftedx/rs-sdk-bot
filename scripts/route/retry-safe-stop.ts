// Runs one worker step on an account, and runs it again after a safe stop: the worker's `RESULT fail stopped` line with
// died=false, which the HP floor's escape and stop give (packages/core/src/hp-floor.ts) when food runs out under
// attack. A live controller starts the worker again after such a stop; a route segment does the same here. At most
// ATTEMPTS runs (default 3). Exits 0 only when a run ends `RESULT ok`.
// A knight step with HOLD_COINS=<n> farms only the shortfall: the wrapper first reads the coins held in the pack and the
// Ardougne south bank and runs the knight worker with TARGET_COINS=<n - held>, or skips it when the account holds n.
// After the knights it banks the pack there and takes the banked coins (and a teleport's runes) back out.
// Usage: bun scripts/route/retry-safe-stop.ts <account> "<script> [arg ...] [KEY=value ...] [-- literal args]"
import { runDirectChild } from '../../packages/core/src/run-child';
import { parseStep, type Step } from '../../packages/core/src/chain-step';
import { countById } from '../../packages/core/src/inventory-count';

export const safeStop = (result: string) => /^RESULT fail stopped .* died=false(?: |$)/.test(result);

const HOLD_RE = /^HOLD_COINS=(\d+)$/;

/** The coins a step's HOLD_COINS token asks the account to hold, or null when the step has none. */
export function holdCoinsTarget(step: Step): number | null {
    const raw = step.env.HOLD_COINS ?? step.args.map(a => a.match(HOLD_RE)?.[1]).find(v => v !== undefined);
    if (raw === undefined) return null;
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n < 0) throw Error(`HOLD_COINS must be a whole number of coins: ${raw}`);
    return n;
}

/** The knight step for a HOLD_COINS target with `held` coins: TARGET_COINS is the shortfall, or null when none. */
export function holdCoinsStep(step: Step, held: number): { step: Step; short: number } | null {
    const target = holdCoinsTarget(step);
    if (target === null) return { step, short: 0 };
    const short = Math.max(0, target - held);
    if (short === 0) return null;
    const env = { ...step.env };
    delete env.HOLD_COINS;
    delete env.TARGET_COINS;
    const args = step.args.filter(a => !HOLD_RE.test(a) && !/^TARGET_COINS=/.test(a));
    return { step: { ...step, env, args: [...args, `TARGET_COINS=${short}`] }, short };
}

const ARDOUGNE_SOUTH_BANK = { x: 2655, z: 3283, level: 0 };

async function openKnightBank(account: string) {
    const [{ ensureBankOpen }, { accountOf, getWorld, openBot }, { goTo }] = await Promise.all([
        import('../../packages/core/src/bank-trip'),
        import('../../packages/core/src/bot'),
        import('../../packages/core/src/walk'),
    ]);
    const s = await openBot(account);
    const walked = await goTo(s, await getWorld(), ARDOUGNE_SOUTH_BANK, accountOf(s), { legTimeoutTicks: 120 });
    if (!walked.ok) throw Error(`knight bank walk: ${walked.detail ?? walked.reason}`);
    const opened = await ensureBankOpen(s as any, { targetBank: ARDOUGNE_SOUTH_BANK, boundsRadius: 4, requireObservation: true });
    if (!opened.ok) throw Error(`knight bank: ${opened.message ?? 'did not open'}`);
    return s;
}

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
    let step = parseStep(text);
    const hold = holdCoinsTarget(step);
    let result = '';
    // With the coins already held, the bank stays open for the clear-pack below.
    let heldSession: Awaited<ReturnType<typeof openKnightBank>> | undefined;
    if (hold !== null) {
        const { settle } = await import('../../packages/core/src/bot');
        let s: Awaited<ReturnType<typeof openKnightBank>> | undefined;
        try {
            s = await openKnightBank(account);
            const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            const held = countById(s.sdk.getInventory() ?? [], 995) + countById(bankItems, 995);
            const next = holdCoinsStep(step, held);
            console.log(`HOLD_COINS ${JSON.stringify({ target: hold, held, short: next?.short ?? 0 })}`);
            if (next) {
                step = next.step;
                await s.bot.closeBank();
                await settle([s], true, 'hold-coins-read');
            } else {
                result = `RESULT ok held=${held} target=${hold} skipped`;
                heldSession = s;
            }
        } catch (err) {
            if (s) await settle([s], false, String(err));
            console.log(`RESULT fail retry-safe-stop ${String(err)}`);
            process.exit(1);
        }
    }
    if (!result) result = await runAttempts(account, step, Math.max(1, Number(process.env.ATTEMPTS ?? 3)));
    const ok = /^RESULT ok(?: |$)/.test(result);
    if (ok && hold !== null) {
        const [{ withdrawBatchFast }, { settle }, { depositPack }, { waitUntil }] = await Promise.all([
            import('../../packages/core/src/bank-trip'),
            import('../../packages/core/src/bot'),
            import('../../packages/core/src/deposit'),
            import('../../packages/core/src/ticks'),
        ]);
        let open: Awaited<ReturnType<typeof openKnightBank>> | undefined = heldSession;
        try {
            open ??= await openKnightBank(account);
            const s = open;
            const KEEP = new Set([995, 563, 556, 555, 554]);
            await depositPack(s, i => KEEP.has(i.id));
            const invCount = (id: number) => countById((s.sdk.getInventory() ?? []), id);
            const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
            const bankCount = (id: number) => countById(bankItems, id);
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
            if (open) await settle([open], false, String(err));
            console.log(`RESULT fail retry-safe-stop ${String(err)}`);
            process.exit(1);
        }
    }
    console.log(ok ? `RESULT ok retry-safe-stop ${result.slice('RESULT ok'.length).trim()}` : result);
    process.exit(ok ? 0 : 1);
}

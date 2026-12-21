import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fleetGitWindowAsync } from '../src/fleet-lease';
import { acquireFleetSwarmClaimAsync, MAX_CONCURRENT_ROOT_CLAIMS, readFleetAccountClaim } from '../src/fleet-trade-claim';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', timeout: 5000, windowsHide: true });
const server = 'rs-sdk-demo.fly.dev';

// A rejected claim must not start fixture cleanup while its siblings still own Git processes.
async function drain<T>(pending: Promise<T>[]): Promise<T[]> {
    const results = await Promise.allSettled(pending);
    return results.map(result => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
    });
}

async function withRepo(run: (a: string) => Promise<void>) {
    const base = mkdtempSync(join(tmpdir(), 'fleet-claim-async-pool-'));
    try {
        const remote = join(base, 'origin.git');
        const remoteUrl = remote.replaceAll('\\', '/');
        const a = join(base, 'a');
        git(base, 'init', '--template=', '--bare', remote);
        appendFileSync(join(remote, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
        git(base, 'init', '--template=', a);
        git(a, 'remote', 'add', 'origin', remoteUrl);
        appendFileSync(join(a, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
        await run(a);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}

// Measures event-loop maxGapMs < 500 in its own isolated test file so sibling sync readFleetAccountClaim calls never skew it.
test('concurrent acquireFleetSwarmClaimAsync runs distinct accounts in parallel without convoy while serializing same account', async () => {
    await withRepo(async (a) => {
        let ticks = 0;
        let maxGapMs = 0;
        let last = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            maxGapMs = Math.max(maxGapMs, now - last);
            last = now;
            ticks++;
        }, 25);

        let inFlight = 0;
        let maxInFlight = 0;
        const instrumentedWindow: typeof fleetGitWindowAsync = (root, authority, budgetMs) => {
            const run = fleetGitWindowAsync(root, authority, budgetMs);
            return async (args, input) => {
                inFlight++;
                maxInFlight = Math.max(maxInFlight, inFlight);
                try {
                    await Bun.sleep(40);
                    return await run(args, input);
                } finally {
                    inFlight--;
                }
            };
        };

        try {
            const accounts = ['PoolOne', 'PoolTwo', 'PoolThree', 'PoolFour', 'PoolFive'];
            const claims = await drain(accounts.map(account =>
                acquireFleetSwarmClaimAsync(a, { account, server, side: 'local' }, { gitWindow: instrumentedWindow })));
            expect(claims).toHaveLength(5);
            expect(maxInFlight).toBeGreaterThan(1);
            expect(maxInFlight).toBeLessThanOrEqual(MAX_CONCURRENT_ROOT_CLAIMS);

            await drain(claims.map(claim => claim.abortBeforeNetwork()));

            // Same-account concurrent attempts still serialize strictly (only one succeeds, the other sees held).
            const sameAccount = await Promise.allSettled([
                acquireFleetSwarmClaimAsync(a, { account: 'PoolOne', server, side: 'local' }, { gitWindow: instrumentedWindow }),
                acquireFleetSwarmClaimAsync(a, { account: 'PoolOne', server, side: 'local' }, { gitWindow: instrumentedWindow }),
            ]);
            const okClaims = sameAccount.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof acquireFleetSwarmClaimAsync>>> => r.status === 'fulfilled');
            expect(okClaims).toHaveLength(1);
            await okClaims[0]!.value.abortBeforeNetwork();

            clearInterval(timer);
            expect(ticks).toBeGreaterThanOrEqual(4);
            expect(maxGapMs).toBeLessThan(500);

            for (const account of accounts) {
                expect(readFleetAccountClaim(a, { account, server })?.phase).toBe('released');
            }
            git(a, 'fsck', '--strict');
        } finally {
            clearInterval(timer);
        }
    });
}, 30_000);

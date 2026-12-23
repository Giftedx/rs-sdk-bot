import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { settle } from '../src/bot';
import { fleetGitWindow, fleetGitWindowAsync } from '../src/fleet-lease';
import { acquireFleetSwarmClaim, acquireFleetSwarmClaimAsync, readFleetAccountClaim } from '../src/fleet-trade-claim';
import { startInProcessSession } from '../src/inprocess';
import { lifecycleRootForServer } from '../src/practice-paths';
import { beginSessionAttempt, lifecycleOwner } from '../src/session-lifecycle';
import { rejection } from './fixtures/rejection';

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

type RepoTemplate = { dir: string; remoteUrl: string; cfgA: string; cfgB: string };
let repoTemplate: RepoTemplate | undefined;

function createRepoTemplate(): RepoTemplate {
    const dir = mkdtempSync(join(tmpdir(), 'fleet-claim-async-tpl-'));
    const remote = join(dir, 'origin.git');
    const remoteUrl = remote.replaceAll('\\', '/');
    const a = join(dir, 'a');
    const b = join(dir, 'b');
    git(dir, 'init', '--template=', '--bare', remote);
    appendFileSync(join(remote, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
    git(dir, 'init', '--template=', a);
    git(a, 'remote', 'add', 'origin', remoteUrl);
    appendFileSync(join(a, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
    // Copy only the empty, configured repository. Each checkout has independent refs and objects.
    cpSync(a, b, { recursive: true });
    return {
        dir,
        remoteUrl,
        cfgA: readFileSync(join(a, '.git', 'config'), 'utf8'),
        cfgB: readFileSync(join(b, '.git', 'config'), 'utf8'),
    };
}

beforeAll(() => { repoTemplate = createRepoTemplate(); });
afterAll(() => {
    if (repoTemplate && dirname(repoTemplate.dir) === tmpdir()) {
        rmSync(repoTemplate.dir, { recursive: true, force: true, maxRetries: 5 });
    }
});

async function withRepos(run: (a: string, b: string) => Promise<void>) {
    const tpl = (repoTemplate ??= createRepoTemplate());
    const base = mkdtempSync(join(tmpdir(), 'fleet-claim-async-'));
    try {
        cpSync(tpl.dir, base, { recursive: true });
        const remoteUrl = join(base, 'origin.git').replaceAll('\\', '/');
        const a = join(base, 'a');
        const b = join(base, 'b');
        writeFileSync(join(a, '.git', 'config'), tpl.cfgA.replaceAll(tpl.remoteUrl, remoteUrl));
        writeFileSync(join(b, '.git', 'config'), tpl.cfgB.replaceAll(tpl.remoteUrl, remoteUrl));
        await run(a, b);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}

test('failed claims drain outstanding work and surface the original error before repo cleanup', async () => {
    const error = new Error('claim rejected');
    let finished = false;
    const result = drain([Promise.reject(error), Bun.sleep(1).then(() => { finished = true; })]);
    expect(await rejection(result)).toBe(error);
    expect(finished).toBe(true);
});

// The matcher `.rejects` in place of `rejection` here loses the pipe events of sibling children on Linux: their Git
// commands then run to the budget and fail as `spawn git ETIMEDOUT`.
test('a rejection check that follows one Git command keeps the results of the Git commands beside it', async () => {
    const stop = new Error('expected');
    for (let round = 0; round < 8; round++) {
        const outputs = await Promise.all(Array.from({ length: 6 }, async () => {
            const out = await fleetGitWindowAsync(tmpdir(), 'sibling Git', 1500)(['--version']);
            expect(await rejection(Bun.sleep(3).then(() => { throw stop; }))).toBe(stop);
            return out;
        }));
        for (const out of outputs) expect(out).toStartWith('git version ');
    }
});

// Independent async repo fixtures: each runs in its own temp repo with root-scoped claim queues/semaphores.
test.concurrent('overlapping initial claims share only the empty tree write in one checkout and forget failed writes', async () => {
    await withRepos(async (a, b) => {
        const writes: string[] = [];
        const failure = new Error('fixture tree write failed');
        const stop = new Error('verified tree before commit');
        let fail = true;
        const gitWindow: typeof fleetGitWindowAsync = (root, authority, budgetMs) => {
            const run = fleetGitWindowAsync(root, authority, budgetMs);
            return async (args, input) => {
                if (args[0] === 'ls-remote') return ''; // Synchronize first reads on empty refs.
                if (args.includes('commit-tree')) throw stop;
                if (args[0] === 'hash-object') {
                    writes.push(root);
                    if (fail) {
                        await new Promise<void>(resolve => setImmediate(resolve));
                        throw failure;
                    }
                }
                return run(args, input);
            };
        };
        const claim = (root: string, account: string) =>
            acquireFleetSwarmClaimAsync(root, { account, server, side: 'local' }, { gitWindow });
        const results = await Promise.allSettled([claim(a, 'First'), claim(a, 'Second'), claim(b, 'Third')]);
        for (const result of results) expect(result).toEqual({ status: 'rejected', reason: failure });
        expect(writes.sort()).toEqual([a, b]);
        fail = false;
        writes.length = 0;
        expect(await rejection(claim(a, 'First'))).toBe(stop);
        expect(await rejection(claim(a, 'Second'))).toBe(stop);
        expect(writes).toEqual([a, a]); // Neither failed nor successful writes are cached.
    });
}, 10_000);

test.concurrent('acquireFleetSwarmClaimAsync enforces lock exclusivity, ref conflict refusal, credential redaction, abandoned recovery, and post-arm protection', async () => {
    await withRepos(async (a, b) => {
        const target = { account: 'AsyncGuard', server, side: 'local' };

        // 1. Cross-checkout race: only one winner succeeds; the loser gets a ref conflict / held refusal.
        const race = await Promise.allSettled([
            acquireFleetSwarmClaimAsync(a, target),
            acquireFleetSwarmClaimAsync(b, target),
        ]);
        const won = race.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof acquireFleetSwarmClaimAsync>>> => r.status === 'fulfilled');
        const lost = race.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(1);
        const winnerRoot = race[0]?.status === 'fulfilled' ? a : b;
        const loserRoot = winnerRoot === a ? b : a;
        const winner = won[0]!.value;
        expect(readFleetAccountClaim(loserRoot, target)).toMatchObject({ phase: 'held', nonce: winner.nonce });

        // 2. Post-armNetwork protection: abortBeforeNetwork refuses and releaseAfterLogout requires exact confirmed logout proof.
        const attempt = beginSessionAttempt(
            { account: target.account, server, secret: 'fixture-pass' },
            { root: lifecycleRootForServer(server, winnerRoot), owner: { ...lifecycleOwner(), sharedClaimNonce: winner.nonce } },
        );
        winner.armNetwork();
        expect((await rejection(winner.abortBeforeNetwork())).message).toContain('already armed for network');
        expect((await rejection(winner.releaseAfterLogout(attempt.attemptId))).message).toContain('exact logout proof');
        attempt.record('ended', 'logged-out');
        expect((await rejection(winner.releaseAfterLogout('wrong-attempt-id'))).message).toContain('exact logout proof');
        await winner.releaseAfterLogout(attempt.attemptId);
        expect(readFleetAccountClaim(winnerRoot, target)).toMatchObject({ phase: 'released', nonce: winner.nonce });

        // 3. Abandoned pre-network recovery while the same pool PID stays alive: failed push writes abandoned marker,
        // so the same checkout can recover even when the push actually landed on the remote.
        const droppedWindow: typeof fleetGitWindowAsync = (root, authority, budgetMs) => {
            const run = fleetGitWindowAsync(root, authority, budgetMs);
            return async (args, input) => {
                const out = await run(args, input);
                if (args.includes('push')) {
                    throw Error("fleet swarm claim authority unavailable or changed: push reply lost for 'https://bot:secret-token@github.com/x/y.git'");
                }
                return out;
            };
        };
        const failed = await acquireFleetSwarmClaimAsync(a, target, { gitWindow: droppedWindow }).catch(e => e as Error);
        expect(failed).toBeInstanceOf(Error);
        expect(readFleetAccountClaim(b, target)?.phase).toBe('held');

        // Another checkout still cannot steal the held claim, while the owning checkout recovers via the abandoned marker.
        expect((await rejection(acquireFleetSwarmClaimAsync(b, target))).message).toContain('held by swarm');
        const recovered = await acquireFleetSwarmClaimAsync(a, target);
        await recovered.abortBeforeNetwork();
        expect(readFleetAccountClaim(b, target)).toMatchObject({ phase: 'released', nonce: recovered.nonce });

        // 4. Credential redaction and queue resilience: a failing claim with URL credentials redacts them and never wedges later claims.
        const credWindow: typeof fleetGitWindowAsync = (root, authority, budgetMs) =>
            fleetGitWindowAsync(root, authority, budgetMs, async () => {
                throw Object.assign(Error('git failed'), { stderr: "fatal: Authentication failed for 'https://alice:top-secret-pw@github.com/org/repo.git'" });
            });
        const credErr = await acquireFleetSwarmClaimAsync(a, target, { gitWindow: credWindow }).catch((e: unknown) => e);
        expect(credErr).toBeInstanceOf(Error);
        if (!(credErr instanceof Error)) throw Error('expected Error');
        expect(credErr.message).toContain('Authentication failed');
        expect(credErr.message).not.toContain('top-secret-pw');

        const afterError = await acquireFleetSwarmClaimAsync(a, target);
        await afterError.abortBeforeNetwork();
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'released', nonce: afterError.nonce });
    });
}, 30_000);

test.concurrent('startInProcessSession and settle await async swarm claim acquire and release without blocking the event loop', async () => {
    await withRepos(async (a) => {
        class FakeActions { constructor(public sdk: unknown) {} }
        const fakeStart = async (o: any) => {
            let resolveStopped!: (v: unknown) => void;
            let done = false;
            const stopped = new Promise(r => { resolveStopped = r; });
            const end = (reason: string) => {
                if (done) return;
                done = true;
                o.onEnd({ reason });
                resolveStopped({ reason });
            };
            const client: any = {
                collectBotState: () => ({}),
                executeBotAction: () => ({ success: true }),
                setOnGameTickCallback: () => {},
                end,
            };
            o.onClient(client);
            return { client, stop: () => end('stopped'), stopped };
        };

        let ticks = 0;
        const timer = setInterval(() => { ticks++; }, 25);
        try {
            const session = await startInProcessSession(
                { name: 'SettleAsync', password: 'fixture-password', server },
                {
                    startSession: fakeStart,
                    sdk: new BotSDK({ botUsername: 'SettleAsync', password: 'fixture-password', autoLaunchBrowser: false, autoReconnect: false } as any),
                    Actions: FakeActions as any,
                    cacheDir: join(a, 'cache'),
                    lifecycle: { root: lifecycleRootForServer(server, a) },
                    recordOwned: () => {},
                    sharedAccount: { root: a, side: 'local' },
                    soloProcess: false,
                },
            );
            expect(readFleetAccountClaim(a, { account: 'SettleAsync', server })?.phase).toBe('held');

            const ok = await settle([session], true, 'done', {
                log: () => {},
                logout: async s => {
                    (s.client as any).end('logged-out');
                    return 'logged-out';
                },
            });
            expect(ok).toBe(true);
            expect(readFleetAccountClaim(a, { account: 'SettleAsync', server })?.phase).toBe('released');
            expect(ticks).toBeGreaterThanOrEqual(1);
        } finally {
            clearInterval(timer);
        }
    });
}, 30_000);

// Live FastHaggis: the claim push landed, its answer was lost, and the same commit pushed again failed on the ref lock.
// The login then deleted its own marker and refused its own claim for as long as the process lived.
const lockLost = "To origin\n ! [rejected] x -> fleet-trade-claim/lost (cannot lock ref 'refs/heads/fleet-trade-claim/lost': is at a but expected b)";
function landedThenLocked(rereadFails: boolean): { window: typeof fleetGitWindowAsync; pushes: () => number } {
    let pushes = 0;
    return {
        pushes: () => pushes,
        window: (root, authority, budgetMs) => {
            const run = fleetGitWindowAsync(root, authority, budgetMs);
            return async (args, input) => {
                if (rereadFails && pushes > 1) throw Error(authority + ' unavailable or changed: no answer');
                if (!args.includes('push')) return run(args, input);
                if (++pushes > 1) throw Error(authority + ' unavailable or changed: ' + lockLost);
                await run(args, input);
                throw Error(authority + ' timed out');
            };
        },
    };
}

test.concurrent('a patient claim whose push landed without an answer is won when the second push meets the ref lock', async () => {
    await withRepos(async (a, b) => {
        const target = { account: 'Lost', server, side: 'local' }, git1 = landedThenLocked(false);
        const claim = await acquireFleetSwarmClaimAsync(a, target, { patient: true, gitWindow: git1.window, wait: () => {} });
        expect(git1.pushes()).toBe(2);
        expect(readFleetAccountClaim(b, target)).toMatchObject({ phase: 'held', nonce: claim.nonce });
        expect((await rejection(acquireFleetSwarmClaimAsync(b, target))).message).toContain('held by swarm');

        // The claim of the synchronous twin has the same rule.
        const syncTarget = { ...target, account: 'LostSync' };
        let pushes = 0;
        const syncWindow: typeof fleetGitWindow = (root, authority, budgetMs) => {
            const run = fleetGitWindow(root, authority, budgetMs);
            return (args, input) => {
                if (!args.includes('push')) return run(args, input);
                if (++pushes > 1) throw Error(authority + ' unavailable or changed: ' + lockLost);
                run(args, input);
                throw Error(authority + ' timed out');
            };
        };
        const twin = acquireFleetSwarmClaim(a, syncTarget, { patient: true, gitWindow: syncWindow, wait: () => {} });
        expect(readFleetAccountClaim(b, syncTarget)).toMatchObject({ phase: 'held', nonce: twin.nonce });
    });
}, 20_000);

test.concurrent('a patient claim that cannot read back its landed push leaves a marker, so the next login of the same process takes it', async () => {
    await withRepos(async (a, b) => {
        const target = { account: 'Lost', server, side: 'local' }, git1 = landedThenLocked(true);
        expect((await rejection(acquireFleetSwarmClaimAsync(a, target, { patient: true, gitWindow: git1.window, wait: () => {} }))).message).toContain('cannot lock ref');
        const stale = readFleetAccountClaim(b, target)!;
        expect(stale.phase).toBe('held');
        expect((await rejection(acquireFleetSwarmClaimAsync(b, target))).message).toContain('held by swarm');
        const next = await acquireFleetSwarmClaimAsync(a, target);
        expect(next.nonce).not.toBe(stale.nonce);
    });
}, 20_000);

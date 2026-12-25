import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { acquireFleetSwarmClaimAsync, acquireFleetTradeClaimAsync, fleetSwarmClaimRefusalAsync, readFleetAccountClaim } from '../src/fleet-trade-claim';
import { lifecycleRootForServer } from '../src/practice-paths';
import { beginSessionAttempt, lifecycleOwner, ownerMachine } from '../src/session-lifecycle';
import { rejection } from './fixtures/rejection';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', timeout: 5000, windowsHide: true });
const server = 'rs-sdk-demo.fly.dev';

type RepoTemplate = { dir: string; bare: string; repo: string };
let repoTemplate: RepoTemplate | undefined;
function getRepoTemplate(): RepoTemplate {
    if (!repoTemplate) {
        const dir = mkdtempSync(join(tmpdir(), 'fleet-claim-refusal-tpl-'));
        const bare = join(dir, 'origin.git');
        const repo = join(dir, 'repo');
        git(dir, 'init', '--template=', '--bare', bare);
        appendFileSync(join(bare, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
        mkdirSync(repo, { recursive: true });
        git(dir, 'init', '--template=', repo);
        appendFileSync(join(repo, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
        repoTemplate = { dir, bare, repo };
    }
    return repoTemplate;
}

beforeAll(() => {
    getRepoTemplate();
});

afterAll(() => {
    if (repoTemplate && dirname(repoTemplate.dir) === tmpdir()) {
        rmSync(repoTemplate.dir, { recursive: true, force: true, maxRetries: 5 });
    }
    repoTemplate = undefined;
});

// On Linux, concurrent sync execFileSync (readFleetAccountClaim) + async Bun.spawn git children can hit a SIGCHLD wait race,
// and sequential execution already takes ~0.4 s there. On Windows, overlapping the two async suites cuts runtime by ~1.6x.
const runRefusalTest = process.platform === 'win32' ? test.concurrent : test;

async function withRepos(run: (a: string, b: string) => Promise<void>) {
    const tpl = getRepoTemplate();
    const base = mkdtempSync(join(tmpdir(), 'fleet-claim-refusal-'));
    try {
        const remote = join(base, 'origin.git');
        const a = join(base, 'a'), b = join(base, 'b');
        cpSync(tpl.bare, remote, { recursive: true });
        cpSync(tpl.repo, a, { recursive: true });
        appendFileSync(join(a, '.git', 'config'), `\n[remote "origin"]\n\turl = ${remote.replaceAll('\\', '/')}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
        cpSync(a, b, { recursive: true });
        await run(a, b);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}

// The partner of a live run whose session process died in game: its claim stays held, and its logout proof stays held
// ("session active or outcome unknown"). Only an authenticated recovery takes that claim, so the check refuses it
// with the same text as the login, and it passes once the session's logout is confirmed.
runRefusalTest('the partner check refuses a claim exactly when a login with no recovery is refused', async () => {
    await withRepos(async (a, b) => {
        const target = { account: 'Partner', server, side: 'local' };
        const dead = { ownerAlive: async () => false };
        expect(await fleetSwarmClaimRefusalAsync(a, target, dead)).toBeUndefined();

        const claim = await acquireFleetSwarmClaimAsync(a, target);
        const attempt = beginSessionAttempt(
            { account: target.account, server, secret: 'fixture-pass' },
            { root: lifecycleRootForServer(server, a), owner: { ...lifecycleOwner(), sharedClaimNonce: claim.nonce } },
        );
        claim.armNetwork();

        // The owner died in game: no logout, the claim and the proof stay held.
        const refusal = await fleetSwarmClaimRefusalAsync(a, target, dead);
        expect(refusal).toStartWith('fleet account claim held by swarm (partner by pid ');
        expect(refusal).toEndWith('; logout held)');
        expect((await rejection(acquireFleetSwarmClaimAsync(a, target, dead))).message).toContain(refusal!);
        expect(await fleetSwarmClaimRefusalAsync(b, target, dead)).toStartWith('fleet account claim held by swarm (partner ');
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'held', nonce: claim.nonce });

        // The logout is confirmed while the claim is still held (its release push did not land): a login takes it.
        attempt.record('ended', 'logged-out');
        expect(await fleetSwarmClaimRefusalAsync(a, target, dead)).toBeUndefined();
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'held', nonce: claim.nonce });
        const next = await acquireFleetSwarmClaimAsync(a, target, dead);
        await next.abortBeforeNetwork();
        expect(await fleetSwarmClaimRefusalAsync(a, target, dead)).toBeUndefined();
    });
}, 30_000);

// Live HaggisIron lost its session to the server (`[lite] HaggisIron: session ended (disconnected)`). Its claim stayed held
// with the proof `ended disconnected`, and every next login of its own run was refused while the player stood in the
// world. The same checkout and side now take the claim over at once; the claim of a session that is still open, a
// failed connect, another checkout, another side and a trade login stay refused.
runRefusalTest('a dropped session hands its claim to the next login of its own checkout and side only', async () => {
    await withRepos(async (a, b) => {
        const target = { account: 'Mainrun', server, side: 'local' };
        const alive = { ownerAlive: async () => true };
        const open = async () => {
            const claim = await acquireFleetSwarmClaimAsync(a, target, alive);
            const attempt = beginSessionAttempt(
                { account: target.account, server, secret: 'fixture-pass' },
                { root: lifecycleRootForServer(server, a), owner: { ...lifecycleOwner(), sharedClaimNonce: claim.nonce } },
            );
            claim.armNetwork();
            return { claim, attempt };
        };

        const first = await open();
        first.attempt.record('connected');
        first.attempt.record('ready');
        // The session is open: a live owner keeps the account.
        expect(await fleetSwarmClaimRefusalAsync(a, target, alive)).toEndWith('; logout held)');
        expect((await rejection(acquireFleetSwarmClaimAsync(a, target, alive))).message).toContain('fleet account claim held by swarm');

        // The server drops the session: the same checkout and side take the claim, though its owner process is alive.
        first.attempt.record('ended', 'disconnected');
        expect(await fleetSwarmClaimRefusalAsync(a, target, alive)).toBeUndefined();
        expect(await fleetSwarmClaimRefusalAsync(b, target, alive)).toStartWith('fleet account claim held by swarm (mainrun ');
        expect(await fleetSwarmClaimRefusalAsync(a, { ...target, side: 'cloud' }, alive)).toStartWith('fleet account claim held by swarm (mainrun ');
        expect((await rejection(acquireFleetTradeClaimAsync(a, { ...target, orderId: 'order-1', role: 'from' }))).message).toContain('fleet account claim held by swarm');

        // A takeover that stops before the network puts the dropped claim back, so a later login can still take it.
        const aborted = await acquireFleetSwarmClaimAsync(a, target, alive);
        await aborted.abortBeforeNetwork();
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'held', nonce: first.claim.nonce });

        // The takeover login: a new claim and a new session. Its failed connect leaves the account held again.
        const second = await open();
        expect(second.claim.nonce).not.toBe(first.claim.nonce);
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'held', nonce: second.claim.nonce });
        second.attempt.record('connect-failed', '[object WebSocket]');
        expect(await fleetSwarmClaimRefusalAsync(a, target, alive)).toEndWith('; logout held)');
        expect((await rejection(acquireFleetSwarmClaimAsync(a, target, alive))).message).toContain('fleet account claim held by swarm');
    });
}, 30_000);

runRefusalTest('a protected Iron Man account reclaims its own dead post-ready claim: at once on the machine of the session, else past SERVER_SESSION_DROP_MS', async () => {
    await withRepos(async (a, b) => {
        const alive = { ownerAlive: async () => true };
        const dead = { ownerAlive: async () => false };
        const t0 = Date.now() - 250_000;
        const crashed = async (account: string, machine: string) => {
            const target = { account, server, side: 'local' };
            const claim = await acquireFleetSwarmClaimAsync(a, target, { ...alive, now: () => t0 });
            const attempt = beginSessionAttempt(
                { account, server, secret: 'fixture-pass' },
                { root: lifecycleRootForServer(server, a), owner: { ...lifecycleOwner(), machine, sharedClaimNonce: claim.nonce } },
            );
            claim.armNetwork();
            attempt.record('connected');
            attempt.record('ready', '2951 3450 0');
            return target;
        };
        const here = await crashed('DeadHaggis', ownerMachine());
        // Refused while the owner is alive, and from another checkout.
        expect(await fleetSwarmClaimRefusalAsync(a, here, { ...alive, now: () => Date.now() + 250_000 })).toEndWith('; logout held)');
        expect(await fleetSwarmClaimRefusalAsync(b, here, { ...dead, now: () => Date.now() + 250_000 })).toStartWith('fleet account claim held by swarm (deadhaggis ');
        expect(await fleetSwarmClaimRefusalAsync(a, here, dead)).toBeUndefined();

        // The pid of another machine (WSL shares this checkout) proves nothing: both claim and receipt must be past the drop.
        const elsewhere = await crashed('FastHaggis', 'other-pc/linux');
        expect(await fleetSwarmClaimRefusalAsync(a, elsewhere, { ...dead, now: () => Date.now() + 10_000 })).toEndWith('; logout held)');
        expect(await fleetSwarmClaimRefusalAsync(a, elsewhere, { ...dead, now: () => Date.now() + 250_000 })).toBeUndefined();
    });
}, 30_000);

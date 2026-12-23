import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { acquireFleetSwarmClaimAsync, fleetSwarmClaimRefusalAsync, readFleetAccountClaim } from '../src/fleet-trade-claim';
import { lifecycleRootForServer } from '../src/practice-paths';
import { beginSessionAttempt, lifecycleOwner } from '../src/session-lifecycle';
import { rejection } from './fixtures/rejection';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe', timeout: 5000, windowsHide: true });
const server = 'rs-sdk-demo.fly.dev';

async function withRepos(run: (a: string, b: string) => Promise<void>) {
    const base = mkdtempSync(join(tmpdir(), 'fleet-claim-refusal-'));
    try {
        const remote = join(base, 'origin.git');
        const a = join(base, 'a'), b = join(base, 'b');
        git(base, 'init', '--bare', remote);
        appendFileSync(join(remote, 'config'), '\n[receive]\n\tautogc = false\n[gc]\n\tauto = 0\n');
        git(base, 'init', a);
        git(a, 'remote', 'add', 'origin', remote.replaceAll('\\', '/'));
        appendFileSync(join(a, '.git', 'config'), '\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n');
        cpSync(a, b, { recursive: true });
        await run(a, b);
    } finally {
        if (dirname(base) === tmpdir()) rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}

// Live IronKilt: the server dropped its session, and the takeover login failed at the /crc request of the cache load,
// before any game socket. The takeover's claim stayed held with the proof "connect failed without an observed end", so
// every next login was refused. Once that owner is gone and the server's session drop has passed, the next login of the
// same checkout and side takes the claim, as it would have taken the dropped session's claim.
const CRC_FETCH_REFUSED = 'TypeError: ECONNREFUSED: Unable to connect http=[{"url":"rs-sdk.maxbittker.com/crc","error":"TypeError: ECONNREFUSED: Unable to connect","ms":40319}]';
test('a dead pre-connect takeover above a dropped session hands the claim on; a live owner, a young failure and a sent login keep it', async () => {
    await withRepos(async (a, b) => {
        const alive = { ownerAlive: async () => true };
        const open = async (target: { account: string; server: string; side: string }) => {
            const claim = await acquireFleetSwarmClaimAsync(a, target, alive);
            const attempt = beginSessionAttempt(
                { account: target.account, server, secret: 'fixture-pass' },
                { root: lifecycleRootForServer(server, a), owner: { ...lifecycleOwner(), sharedClaimNonce: claim.nonce } },
            );
            claim.armNetwork();
            return { claim, attempt };
        };
        const droppedThenFailed = async (account: string, detail: string) => {
            const target = { account, server, side: 'local' };
            const first = await open(target);
            first.attempt.record('connected'); first.attempt.record('ready'); first.attempt.record('ended', 'disconnected');
            const takeover = await open(target);
            takeover.attempt.record('connect-failed', detail);
            return { target, takeover };
        };
        const aged = () => Date.now() + 201_000;
        const gone = (now: () => number) => ({ ownerAlive: async () => false, now });

        const { target, takeover } = await droppedThenFailed('Kiltrun', CRC_FETCH_REFUSED);
        // A live owner and a failure younger than the server's session drop keep the claim.
        expect(await fleetSwarmClaimRefusalAsync(a, target, { ...alive, now: aged })).toEndWith('; logout held)');
        expect(await fleetSwarmClaimRefusalAsync(a, target, gone(Date.now))).toEndWith('; logout held)');
        // Another checkout and another side stay refused.
        expect(await fleetSwarmClaimRefusalAsync(b, target, gone(aged))).toStartWith('fleet account claim held by swarm (kiltrun ');
        expect(await fleetSwarmClaimRefusalAsync(a, { ...target, side: 'cloud' }, gone(aged))).toStartWith('fleet account claim held by swarm (kiltrun ');
        // The same checkout and side take it; a takeover that stops before the network puts it back.
        expect(await fleetSwarmClaimRefusalAsync(a, target, gone(aged))).toBeUndefined();
        const next = await acquireFleetSwarmClaimAsync(a, target, gone(aged));
        expect(next.nonce).not.toBe(takeover.claim.nonce);
        await next.abortBeforeNetwork();
        expect(readFleetAccountClaim(a, target)).toMatchObject({ phase: 'held', nonce: takeover.claim.nonce });

        // A takeover that sent its login block proves nothing about the session.
        const sent = await droppedThenFailed('Sentrun', 'LoginError: Account already logged in');
        expect(await fleetSwarmClaimRefusalAsync(a, sent.target, gone(aged))).toEndWith('; logout held)');
        expect((await rejection(acquireFleetSwarmClaimAsync(a, sent.target, gone(aged)))).message).toContain('fleet account claim held by swarm');
    });
}, 30_000);

import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { acquireFleetSwarmClaimAsync, fleetSwarmClaimRefusalAsync, readFleetAccountClaim } from '../src/fleet-trade-claim';
import { lifecycleRootForServer } from '../src/practice-paths';
import { beginSessionAttempt, lifecycleOwner } from '../src/session-lifecycle';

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

// The partner of a live run whose session process died in game: its claim stays held, and its logout proof stays held
// ("session active or outcome unknown"). Only an authenticated recovery takes that claim, so the check refuses it
// with the same text as the login, and it passes once the session's logout is confirmed.
test('the partner check refuses a claim exactly when a login with no recovery is refused', async () => {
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
        await expect(acquireFleetSwarmClaimAsync(a, target, dead)).rejects.toThrow(refusal!);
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

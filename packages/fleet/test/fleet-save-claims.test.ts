// The save of a side keeps an account that fleet/owners.json does not name only with its claim. A claims read that failed
// says nothing about the account, so the account keeps its row of the last save.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { fleetGitWindow } from '../../core/src/fleet-lease';
import { liveRoot } from '../../core/src/practice-paths';
import { beginSessionAttempt, lifecycleOwner } from '../../core/src/session-lifecycle';
import { readClaimsForSave, snapshot } from '../src/fleet-sync';

const root = mkdtempSync(join(tmpdir(), 'fleet-save-claims-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const server = 'rs-sdk-demo.fly.dev', host = 'fixture-host', now = Date.now(), SHA = 'a'.repeat(40);
const NONCE = '11111111-2222-4333-8444-555555555555';
const claim = JSON.stringify({ account: 'worker1', host, pid: 888, side: 'local', server, kind: 'swarm', phase: 'held', nonce: NONCE, at: now - 5_000, checkout: NONCE });
const attempt = beginSessionAttempt({ account: 'Worker1', server }, {
    root: join(liveRoot(root), 'session-lifecycle'), now: () => now - 5_000,
    owner: { ...lifecycleOwner(), pid: 888, sharedClaimNonce: NONCE },
});
attempt.record('ready');

const owners = new Map<string, any>([['listed', { side: 'local', server }], ['moved', { side: 'cloud', server }]]);
const statuses = [{ name: 'Listed', server, at: now }, { name: 'Worker1', server, sessionAttemptId: attempt.attemptId, at: now }];
const lastSave = [
    { name: 'Listed', server, at: now - 600_000 },
    { name: 'Worker1', server, at: now - 600_000, bank: [{ id: 995, count: 7 }] },
    { name: 'Moved', server, at: now - 600_000 },
    { name: 'Practice', server: '127.0.0.1', at: now - 600_000 },
];

// A git of the claims authority. A command with no answer here fails like one that ran out of time.
function save(answers: Record<string, string>) {
    const calls: string[] = [];
    const git = ((args: string[]) => {
        calls.push(args[0]!);
        const batch = args[0] === 'show' && args.some(a => a.includes('%H')), answer = answers[batch ? 'show-batch' : args[0]!];
        if (answer === undefined) throw Error('the read of the account claims timed out');
        return answer;
    }) as ReturnType<typeof fleetGitWindow>;
    const saved = snapshot(statuses, 'local', owners, now, lastSave, { base: root, host, claims: () => readClaimsForSave(git) });
    return { saved, calls, at: Object.fromEntries(saved.accounts.map(a => [a.name, a.at])) };
}
const REF = `${SHA}\trefs/heads/fleet-trade-claim/worker1`, HERE = `${SHA} commit`;

test('with its claim, an account that no owner list names is saved with its new row', () => {
    const { saved, at } = save({ 'ls-remote': REF, 'cat-file': HERE, 'show-batch': `${SHA}\0${claim}\0` });
    expect(at).toEqual({ Listed: now, Worker1: now });
    expect(saved.unread).toBeUndefined();
    // One failed batch is no failed read when each record then comes on its own.
    const single = save({ 'ls-remote': REF, 'cat-file': HERE, show: claim });
    expect(single.at).toEqual({ Listed: now, Worker1: now });
    expect(single.saved.unread).toBeUndefined();
});

test('claims that git cannot read in time keep the account at its row of the last save', () => {
    const unread = { kept: 1, why: 'the read of the account claims timed out' };
    for (const answers of [{ 'ls-remote': REF, 'cat-file': HERE }, { 'ls-remote': REF }, {}] as Record<string, string>[]) {
        const { saved, calls, at } = save(answers);
        // Moved belongs to a different side now, and Practice is no live account: neither comes back.
        expect(at).toEqual({ Listed: now, Worker1: now - 600_000 });
        expect(saved.accounts.find(a => a.name === 'Worker1')?.bank).toEqual([{ id: 995, count: 7 }]);
        expect(saved.unread).toEqual(unread);
        expect(calls.filter(c => c === 'ls-remote')).toHaveLength(1);
    }
});

test('an authority that answers with no claim, or with a bad record, still drops the account', () => {
    for (const answers of [{ 'ls-remote': '' }, { 'ls-remote': REF, 'cat-file': HERE, 'show-batch': `${SHA}\0not a claim\0` }] as Record<string, string>[]) {
        const { saved, at } = save(answers);
        expect(at).toEqual({ Listed: now });
        expect(saved.unread).toBeUndefined();
    }
});

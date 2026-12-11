import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createActivityCatalog } from '../../brain/src/catalog';
import { catalogRunIds, detectOverrideMismatch, overrideMismatchesFromRoot, releaseActivity, sameWork } from '../src/override-watch';

test('the run worker comes from the newest RELEASE line', () => {
    expect(releaseActivity(['RELEASE a script=aio-logistics:bank-all', 'x', 'RELEASE b script=aio-skiller:fishing/catherby', 'y'])).toBe('skiller:fishing:catherby');
    expect(releaseActivity(['no release'])).toBeNull();
});

test('a run doing other work than its override is a mismatch; the override work, trades and recovery are not', () => {
    expect(sameWork('logistics:bank-all', 'logistics:bank-all')).toBe(true);
    expect(sameWork('skiller:fishing', 'skiller:fishing:catherby')).toBe(true);
    expect(sameWork('logistics:bank-all', 'logistics:bank-allx')).toBe(false);
    // Pocketpython: overridden to bank-all, running a fishing worker.
    const m = detectOverrideMismatch('logistics:bank-all', ['RELEASE b61c script=aio-skiller:fishing/catherby']);
    expect(m?.running).toBe('skiller:fishing:catherby');
    expect(m?.detail).toBe('override ignored: the override is logistics:bank-all but the run is skiller:fishing:catherby');
    expect(detectOverrideMismatch('logistics:bank-all', ['RELEASE 74cc script=aio-logistics:bank-all'])).toBeNull();
    expect(detectOverrideMismatch('logistics:bank-all', ['RELEASE 74cc script=aio-logistics:fleet-trade'])).toBeNull();
    expect(detectOverrideMismatch(null, ['RELEASE b61c script=aio-skiller:fishing/catherby'])).toBeNull();
});

test('overrideMismatchesFromRoot checks only live runs of accounts with an unexpired override', () => {
    const root = mkdtempSync(join(tmpdir(), 'override-watch-'));
    try {
        mkdirSync(join(root, '.practice', 'swarm-logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'live'), { recursive: true });
        const now = Date.now();
        writeFileSync(join(root, '.practice', 'live', 'account-overrides.json'), JSON.stringify({
            pocketpython: { account: 'Pocketpython', activityId: 'logistics:bank-all', expiresAt: now + 60_000 },
            oldbot: { account: 'OldBot', activityId: 'logistics:bank-all', expiresAt: now - 1 },
        }));
        for (const n of ['Pocketpython', 'OldBot', 'FreeBot']) writeFileSync(join(root, '.practice', 'swarm-logs', `${n}.log`), 'RELEASE b61c script=aio-skiller:fishing/catherby\n');
        const rows = ['Pocketpython', 'OldBot', 'FreeBot'].map(name => ({ name, at: now, started: 1 }));
        const found = overrideMismatchesFromRoot(root, rows, now);
        expect([...found.keys()]).toEqual(['pocketpython']);
        expect(overrideMismatchesFromRoot(root, [{ ...rows[0]!, result: 'ok' }], now).size).toBe(0);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a catalog override matches the worker run that the dispatcher starts for it', () => {
    const runIdFor = catalogRunIds(createActivityCatalog());
    // gather:fishing-raw-shark runs aio-skiller with the args fishing shark.
    expect(runIdFor('gather:fishing-raw-shark')).toBe('skiller:fishing:shark');
    expect(runIdFor('no-such:activity')).toBeNull();
    expect(detectOverrideMismatch('gather:fishing-raw-shark', ['RELEASE 74cc script=aio-skiller:fishing/shark'], runIdFor)).toBeNull();
    expect(detectOverrideMismatch('gather:fishing-raw-shark', ['RELEASE 74cc script=aio-logistics:bank-all'], runIdFor)?.running).toBe('logistics:bank-all');
});

test('overrideMismatchesFromRoot reads a hosted run from its per-account host log', () => {
    const root = mkdtempSync(join(tmpdir(), 'override-watch-host-'));
    try {
        mkdirSync(join(root, '.practice', 'logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'live'), { recursive: true });
        const now = Date.now();
        writeFileSync(join(root, '.practice', 'live', 'account-overrides.json'), JSON.stringify({
            pocketpython: { account: 'Pocketpython', activityId: 'logistics:bank-all', expiresAt: now + 60_000 },
        }));
        writeFileSync(join(root, '.practice', 'logs', 'host-Pocketpython.log'), 'RELEASE b61c script=aio-skiller:fishing/catherby\n');
        const found = overrideMismatchesFromRoot(root, [{ name: 'Pocketpython', at: now, started: 1 }], now, () => null);
        expect([...found.keys()]).toEqual(['pocketpython']);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

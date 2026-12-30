import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fleetAccounts, LIVE_ACCOUNT_CAP, liveAccountCapRefusal, takeLiveAccountPlace } from '../src/live-account-cap';

const dirs: string[] = [];
const slots = () => { const dir = mkdtempSync(join(tmpdir(), 'live-cap-')); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const owned = new Set(['ann', 'bob', 'cat', 'iron_dan']);

test('the last place is free, the next login is refused, and other players do not count', () => {
    expect(liveAccountCapRefusal('Cat', ['Ann', 'Stranger', 'Other'], [], owned, 2)).toBeNull();
    expect(liveAccountCapRefusal('Cat', ['Ann', 'Bob', 'Stranger'], [], owned, 2)).toContain('2 fleet accounts are online');
    expect(liveAccountCapRefusal('Cat', ['Ann', 'Iron Dan'], [], owned, 2)).toContain('the cap is 2');
    expect(LIVE_ACCOUNT_CAP).toBe(11);
});

test('the fleet holds the accounts of both host names of the live world, and the Iron Man runs', () => {
    const byHost: Record<string, string[]> = { 'rs-sdk-demo.fly.dev': ['ann'], 'rs-sdk.maxbittker.com': ['bob'] };
    const fleet = fleetAccounts(server => byHost[server] ?? []);
    expect([...fleet]).toEqual(expect.arrayContaining(['ann', 'bob', 'haggisnt']));
});

test('a login on its way holds a place, and an account counts once', () => {
    expect(liveAccountCapRefusal('Cat', ['Ann'], ['bob'], owned, 2)).not.toBeNull();
    expect(liveAccountCapRefusal('Cat', ['Ann'], ['ann', 'cat'], owned, 2)).toBeNull();
    expect(liveAccountCapRefusal('Bob', ['Iron Dan'], ['iron_dan'], owned, 2)).toBeNull();
});

test('an account that is online already may log in again, also over the cap', () => {
    expect(liveAccountCapRefusal('Ann', ['Ann', 'Bob', 'Cat'], [], owned, 1)).toBeNull();
});

test('two logins at the same moment never both take the last place', async () => {
    const dir = slots(), deps = { owned, dir, cap: 1, online: async () => { await Bun.sleep(5); return []; } };
    const both = await Promise.allSettled([takeLiveAccountPlace('Ann', deps), takeLiveAccountPlace('Bob', deps)]);
    expect(both.filter(r => r.status === 'fulfilled').length).toBeLessThan(2);
    for (const r of both) if (r.status === 'rejected') expect(String(r.reason)).toContain('LIVE_ACCOUNT_CAP: ');
});

test('a failed login gives its place back, and an old place ends', async () => {
    const dir = slots(), deps = { owned, dir, cap: 1, online: async () => [] };
    const settle = await takeLiveAccountPlace('Ann', deps);
    await expect(takeLiveAccountPlace('Bob', deps)).rejects.toThrow('the cap is 1');
    expect(readdirSync(dir)).toEqual(['ann']);
    settle(false);
    expect(readdirSync(dir)).toEqual([]);
    writeFileSync(join(dir, 'cat'), '1');
    utimesSync(join(dir, 'cat'), 1, 1);
    await takeLiveAccountPlace('Bob', deps);
    expect(existsSync(join(dir, 'cat'))).toBe(false);
});

test('a feed that does not answer lets the login go on and says so', async () => {
    const lines: string[] = [];
    await takeLiveAccountPlace('Ann', { owned, dir: slots(), cap: 0, online: async () => { throw Error('no roster'); }, log: l => lines.push(l) });
    expect(lines).toEqual(['LIVE_ACCOUNT_CAP no count for Ann: no roster']);
});

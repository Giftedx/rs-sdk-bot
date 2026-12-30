import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
    settle(null);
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

/** A world with a clock of its own. `feed` is what the public list shows. */
function world(cap = 1) {
    const dir = slots(), at = { now: 1_800_000_000_000 }, feed: string[] = [], lines: string[] = [];
    const deps = { owned, dir, cap, now: () => at.now, renewMs: 5, online: async () => [...feed], log: (l: string) => { lines.push(l); } };
    return { at, dir, feed, lines, deps, wait: (s: number) => { at.now += s * 1000; } };
}
function session() {
    let end!: (reason: string) => void;
    const ended = new Promise<{ reason: string }>(resolve => { end = reason => resolve({ reason }); });
    return { ended, end: async (reason: string) => { end(reason); await Bun.sleep(0); } };
}
const silent = () => new Promise<string[]>(() => {});

test('a new account is refused at 11, and one more place lets it in', async () => {
    const w = world(LIVE_ACCOUNT_CAP), fleet = Array.from({ length: 12 }, (_, i) => `bot${i}`), deps = { ...w.deps, owned: new Set(fleet) };
    w.feed.push(...fleet.slice(0, 11));
    await expect(takeLiveAccountPlace('bot11', deps)).rejects.toThrow('11 fleet accounts are online or on their way in, and the cap is 11');
    w.feed.pop();
    await takeLiveAccountPlace('bot11', deps);
});

test('an account that lost its connection 60 s ago goes on at once, and the others count it all the time', async () => {
    const w = world(), a = session();
    (await takeLiveAccountPlace('Ann', w.deps))(a);
    await a.end('disconnected');
    w.wait(60);
    await expect(takeLiveAccountPlace('Bob', w.deps)).rejects.toThrow('the cap is 1');
    // The feed never answers, and the login does not wait for it.
    const settle = await takeLiveAccountPlace('Ann', { ...w.deps, online: silent });
    w.wait(200);
    await expect(takeLiveAccountPlace('Bob', w.deps)).rejects.toThrow('the cap is 1');
    settle(null);
    // With an answer the count is a log line, also over the cap.
    const b = world(), lost = session();
    (await takeLiveAccountPlace('Ann', b.deps))(lost);
    await lost.end('disconnected');
    b.wait(60); b.feed.push('Bob');
    await takeLiveAccountPlace('Ann', b.deps);
    await Bun.sleep(1);
    expect(b.lines).toEqual(['LIVE_ACCOUNT_CAP Ann was online 60 s ago and keeps its place: 1 fleet accounts are online or on their way in, and the cap is 1. Log one out before Ann logs in']);
});

test('an account that is gone for 10 minutes is counted like a new one', async () => {
    const w = world(), a = session();
    (await takeLiveAccountPlace('Ann', w.deps))(a);
    await a.end('disconnected');
    w.wait(600); w.feed.push('Bob');
    await expect(takeLiveAccountPlace('Ann', w.deps)).rejects.toThrow('the cap is 1');
});

test('a login that never connected gives no right to skip the count', async () => {
    const w = world();
    await takeLiveAccountPlace('Ann', w.deps); // The process dies here and leaves its slot.
    w.wait(20); w.feed.push('Bob');
    await expect(takeLiveAccountPlace('Ann', w.deps)).rejects.toThrow('the cap is 1');
    writeFileSync(join(w.dir, 'ann'), JSON.stringify({ state: 'pending', by: '1-1', seen: w.at.now }));
    await expect(takeLiveAccountPlace('Ann', w.deps)).rejects.toThrow('the cap is 1');
    writeFileSync(join(w.dir, 'ann'), '4711'); // A slot of a release without states.
    await expect(takeLiveAccountPlace('Ann', w.deps)).rejects.toThrow('the cap is 1');
});

test('the place ends for the lost account 30 s before it ends for the others', async () => {
    const lose = async () => { const w = world(), a = session(); (await takeLiveAccountPlace('Ann', w.deps))(a); await a.end('disconnected'); return w; };
    const early = await lose();
    early.wait(170);
    await takeLiveAccountPlace('Ann', { ...early.deps, online: silent }); // Its process dies here, and the place stays.
    early.wait(9);
    await takeLiveAccountPlace('Ann', { ...early.deps, online: silent });
    const late = await lose();
    late.wait(181);
    await expect(takeLiveAccountPlace('Bob', late.deps)).rejects.toThrow('the cap is 1');
    late.wait(28);
    await expect(takeLiveAccountPlace('Bob', late.deps)).rejects.toThrow('the cap is 1');
    const own = await lose();
    own.wait(181); own.feed.push('Bob');
    await expect(takeLiveAccountPlace('Ann', own.deps)).rejects.toThrow('the cap is 1');
    late.wait(2);
    await takeLiveAccountPlace('Bob', late.deps);
});

test('a failed login after a lost connection does not make the place last longer', async () => {
    const w = world(), a = session();
    (await takeLiveAccountPlace('Ann', w.deps))(a);
    await a.end('disconnected');
    w.wait(100);
    (await takeLiveAccountPlace('Ann', w.deps))(null);
    w.wait(70);
    (await takeLiveAccountPlace('Ann', { ...w.deps, online: silent }))(null);
    w.wait(20); // 190 s after the loss.
    await expect(takeLiveAccountPlace('Bob', w.deps)).rejects.toThrow('the cap is 1');
    w.wait(21);
    await takeLiveAccountPlace('Bob', w.deps);
});

test('a session renews its slot, and only a confirmed logout frees it at once', async () => {
    const w = world(), a = session();
    (await takeLiveAccountPlace('Ann', w.deps))(a);
    w.wait(3_600);
    await Bun.sleep(30);
    await expect(takeLiveAccountPlace('Bob', w.deps)).rejects.toThrow('the cap is 1');
    await a.end('logged-out');
    expect(readdirSync(w.dir)).toEqual([]);
    await takeLiveAccountPlace('Bob', w.deps);
    for (const reason of ['disconnected', 'stopped', 'replaced']) {
        const other = world(), s = session();
        (await takeLiveAccountPlace('Ann', other.deps))(s);
        await s.end(reason);
        expect(readdirSync(other.dir)).toEqual(['ann']);
    }
});

test('after a takeover the older session neither renews nor frees the slot', async () => {
    const w = world(), old = session(), next = session(), slot = () => readFileSync(join(w.dir, 'ann'), 'utf8');
    (await takeLiveAccountPlace('Ann', w.deps))(old);
    (await takeLiveAccountPlace('Ann', { ...w.deps, renewMs: 60_000 }))(next);
    const taken = slot();
    w.wait(50);
    await Bun.sleep(30);
    expect(slot()).toBe(taken);
    await old.end('logged-out');
    expect(slot()).toBe(taken);
    await next.end('logged-out');
    expect(readdirSync(w.dir)).toEqual([]);
});

test('a slot that cannot be written does not end the session', async () => {
    const w = world(), a = session();
    (await takeLiveAccountPlace('Ann', w.deps))(a);
    // utimes refuses a time that is not a number, as a disk fault refuses the write.
    w.at.now = NaN;
    await Bun.sleep(20);
    expect(w.lines.some(line => line.startsWith('LIVE_ACCOUNT_CAP slot of Ann: '))).toBe(true);
    await a.end('logged-out');
});

test('only a live login takes a place, so practice never reads the feed', () => {
    const connect = readFileSync(join(import.meta.dir, '../src/inprocess/connect.ts'), 'utf8');
    expect(connect.match(/takeLiveAccountPlace\(/g)).toHaveLength(1);
    expect(connect).toContain('live ? await takeLiveAccountPlace(opts.name) : undefined');
});

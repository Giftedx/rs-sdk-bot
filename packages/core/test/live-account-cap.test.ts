import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fleetAccounts, LIVE_ACCOUNT_CAP, liveAccountCapRefusal, takeLiveAccountPlace } from '../src/live-account-cap';
import { setRelogPending } from '../src/relog-chain';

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
    settle();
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

const ago = (dir: string, name: string, seconds: number) => { const at = Date.now() / 1000 - seconds; utimesSync(join(dir, name), at, at); };
const never = () => new Promise<string[]>(() => {});
async function online(dir: string, name: string) {
    let end!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { end = r; });
    (await takeLiveAccountPlace(name, { owned, dir, online: async () => [] }))({ ended });
    return async (reason: string) => { end({ reason }); await Bun.sleep(0); };
}

test('a reconnect 60 s after a lost connection starts at once, with a feed that never answers and no free place', async () => {
    const dir = slots();
    await (await online(dir, 'Ann'))('connection lost');
    ago(dir, 'ann', 60);
    const settle = await Promise.race([takeLiveAccountPlace('Ann', { owned, dir, cap: 0, online: never }), Bun.sleep(1_000)]);
    expect(settle).toBeFunction();
    // A reconnect that fails keeps the place for the next try.
    (settle as () => void)();
    expect(readdirSync(dir)).toEqual(['ann']);
});

test('the count runs beside a reconnect as a log line, also when the feed fails', async () => {
    const dir = slots(), lines: string[] = [], log = (l: string) => lines.push(l);
    await (await online(dir, 'Ann'))('connection lost');
    await takeLiveAccountPlace('Ann', { owned, dir, log, online: async () => ['Bob', 'Stranger'] });
    await takeLiveAccountPlace('Ann', { owned, dir, log, online: async () => { throw Error('no roster'); } });
    await Bun.sleep(5);
    expect(lines.sort()).toEqual(['LIVE_ACCOUNT_CAP Ann keeps its place: 2 fleet accounts of 11', 'LIVE_ACCOUNT_CAP no count for Ann: no roster']);
});

test('every other login counts the place of a lost connection, so a reconnect never makes one too many', async () => {
    const dir = slots(), deps = { owned, dir, cap: 1, online: async () => [] };
    await (await online(dir, 'Ann'))('connection lost');
    ago(dir, 'ann', 160);
    await expect(takeLiveAccountPlace('Bob', deps)).rejects.toThrow('the cap is 1');
    await takeLiveAccountPlace('Ann', deps);
});

test('an account that is gone for 10 minutes is counted and can be refused', async () => {
    const dir = slots();
    await (await online(dir, 'Ann'))('connection lost');
    ago(dir, 'ann', 600);
    await expect(takeLiveAccountPlace('Ann', { owned, dir, cap: 1, online: async () => ['Bob'] })).rejects.toThrow('the cap is 1');
});

test('a login that never came online keeps no place, and a confirmed logout gives the place back at once', async () => {
    const dir = slots();
    await takeLiveAccountPlace('Ann', { owned, dir, online: async () => [] });
    await expect(takeLiveAccountPlace('Ann', { owned, dir, cap: 1, online: async () => ['Bob'] })).rejects.toThrow('the cap is 1');
    const end = await online(dir, 'Ann');
    expect(readdirSync(dir)).toEqual(['ann']);
    await end('logged-out');
    expect(readdirSync(dir)).toEqual([]);
});

test('a fresh login is refused when 11 others are online, and allowed at 10', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `bot${i}`), deps = { owned: new Set(names), dir: slots() };
    await expect(takeLiveAccountPlace('bot11', { ...deps, online: async () => names.slice(0, 11) })).rejects.toThrow('11 fleet accounts are online');
    await takeLiveAccountPlace('bot11', { ...deps, online: async () => names.slice(0, 10) });
});

test('an Iron Man run waits for a place in place of ending, and the next free place is its own', async () => {
    const dir = slots(), lines: string[] = []; let t = Date.now(), looks = 0; const online = ['ann', 'bob'];
    const settle = await takeLiveAccountPlace('HaggisLuck', { owned: new Set([...owned, 'haggisluck']), dir, cap: 2, now: () => t, log: l => lines.push(l), online: async () => [...online], sleep: async ms => {
        t += ms; looks++;
        // Bob leaves, and Cat wants the place at the same moment: the run that waits counts for her.
        if (looks === 3) { online.pop(); await expect(takeLiveAccountPlace('cat', { owned: new Set([...owned, 'haggisluck']), dir, cap: 2, now: () => t, online: async () => ['ann'] })).rejects.toThrow('2 fleet accounts'); }
    } });
    expect(looks).toBe(3);
    expect(lines.at(-1)).toContain('has a place after 15000 ms');
    expect(readFileSync(join(dir, 'haggisluck'), 'utf8')).toStartWith('login ');
    settle();
    expect(readdirSync(dir)).toEqual([]);
});

test('of two runs that wait for one place, the first one gets it and the second one waits on', async () => {
    const names = new Set([...owned, 'haggisluck', 'haggisironsl']), dir = slots(), online = ['ann', 'bob']; let t = Date.now();
    let release = () => {}; const step = () => new Promise<void>(done => { release = done; });
    let gate = step(); const got: string[] = [];
    const go = (name: string) => takeLiveAccountPlace(name, { owned: names, dir, cap: 2, now: () => t, log: () => {}, online: async () => [...online], sleep: () => gate }).then(() => got.push(name));
    const tick = async () => { t += 5_000; const open = release; gate = step(); open(); await Bun.sleep(5); };
    const first = go('HaggisLuck'); await Bun.sleep(5); t += 1_000; const second = go('HaggisIronSl'); await Bun.sleep(5);
    online.pop(); await tick();
    expect(got).toEqual(['HaggisLuck']);
    await tick();
    expect(got).toEqual(['HaggisLuck']);
    online.splice(0, 1, 'HaggisLuck'); await tick();
    expect(got).toEqual(['HaggisLuck', 'HaggisIronSl']);
    await Promise.all([first, second]);
});

test('a planned relog keeps its place at a full fleet while an Iron Man run waits, and the count stays at the cap', async () => {
    const names = Array.from({ length: 11 }, (_, i) => `bot${i}`), dir = slots(), online = [...names], most: number[] = [];
    const deps = { owned: new Set([...names, 'haggisluck']), dir, log: () => {}, online: async () => [...online] };
    const enter = (name: string) => { online.push(name); most.push(online.length); };
    const live = () => { let end = (_: { reason: string }) => {}; return { ended: new Promise<{ reason: string }>(done => { end = done; }), end: (reason: string) => end({ reason }) }; };
    online.pop();
    const first = live(); (await takeLiveAccountPlace('bot10', deps))(first); enter('bot10');
    let open = () => {}, in_ = false;
    const luck = takeLiveAccountPlace('HaggisLuck', { ...deps, sleep: () => new Promise<void>(done => { open = done; }) }).then(() => { in_ = true; enter('HaggisLuck'); });
    const look = async () => { await Bun.sleep(5); open(); await Bun.sleep(5); };
    await look();
    // The specialist logs out for a planned break. The run counts in that gap and gets nothing.
    const session = { name: 'Bot10' } as never;
    setRelogPending(session, true); online.pop(); first.end('logged-out'); await look();
    expect(in_).toBe(false);
    const second = live(); (await takeLiveAccountPlace('bot10', deps))(second); enter('bot10'); setRelogPending(session, false); await look();
    expect(in_).toBe(false);
    // It logs out for good: now the place is free.
    online.pop(); second.end('logged-out'); await look(); await luck;
    expect(in_).toBe(true);
    expect(Math.max(...most)).toBe(11);
});

test('the wait of an Iron Man run ends after 15 minutes, and an account of the team does not wait', async () => {
    let t = Date.now(), slept = 0; const dir = slots(), deps = { owned: new Set([...owned, 'haggisluck']), dir, cap: 2, now: () => t, log: () => {}, online: async () => ['ann', 'bob'], sleep: async (ms: number) => { t += ms; slept++; } };
    await expect(takeLiveAccountPlace('cat', deps)).rejects.toThrow('2 fleet accounts are online');
    expect(slept).toBe(0);
    await expect(takeLiveAccountPlace('HaggisLuck', deps)).rejects.toThrow('2 fleet accounts are online');
    expect(slept).toBe(180);
    expect(readdirSync(dir)).toEqual([]);
});

test('a live session renews its place, so a crashed process leaves a fresh one', async () => {
    const dir = slots();
    (await takeLiveAccountPlace('Ann', { owned, dir, online: async () => [], renewMs: 10 }))({ ended: new Promise(() => {}) });
    ago(dir, 'ann', 600);
    await Bun.sleep(60);
    expect(Date.now() - statSync(join(dir, 'ann')).mtimeMs).toBeLessThan(5_000);
});

test('after a takeover the first session neither renews nor frees the place of the second one', async () => {
    const dir = slots(), slot = join(dir, 'ann');
    const endFirst = await online(dir, 'Ann'), endSecond = await online(dir, 'Ann');
    const second = readFileSync(slot, 'utf8');
    ago(dir, 'ann', 60);
    await endFirst('connection lost');
    expect(readFileSync(slot, 'utf8')).toBe(second);
    expect(Date.now() - statSync(slot).mtimeMs).toBeGreaterThan(50_000);
    await endSecond('logged-out');
    expect(readdirSync(dir)).toEqual([]);

    const endThird = await online(dir, 'Ann');
    await online(dir, 'Ann');
    await endThird('logged-out');
    expect(readdirSync(dir)).toEqual(['ann']);
});

test('a session that was taken over does not bring the place back after the second one logged out', async () => {
    const dir = slots();
    (await takeLiveAccountPlace('Ann', { owned, dir, online: async () => [], renewMs: 10 }))({ ended: new Promise(() => {}) });
    const endSecond = await online(dir, 'Ann');
    await Bun.sleep(60);
    await endSecond('logged-out');
    await Bun.sleep(60);
    expect(readdirSync(dir)).toEqual([]);
});

test('failed logins do not make the place of a lost connection last longer', async () => {
    const dir = slots(), deps = { owned, dir, cap: 1, online: async () => ['Bob'] };
    await (await online(dir, 'Ann'))('connection lost');
    ago(dir, 'ann', 160);
    for (let i = 0; i < 2; i++) (await takeLiveAccountPlace('Ann', deps))();
    expect(Date.now() - statSync(join(dir, 'ann')).mtimeMs).toBeGreaterThan(155_000);
    ago(dir, 'ann', 175);
    await expect(takeLiveAccountPlace('Ann', deps)).rejects.toThrow('the cap is 1');
});

test('a second login that fails does not take the place of the session that came online beside it', async () => {
    const dir = slots(), deps = { owned, dir, online: async () => [], renewMs: 10 };
    const first = await takeLiveAccountPlace('Ann', deps), second = await takeLiveAccountPlace('Ann', deps);
    first({ ended: new Promise(() => {}) });
    second();
    await Bun.sleep(60);
    expect(readdirSync(dir)).toEqual(['ann']);
});

test('a reconnect that never ends does not take the place of the live session beside it', async () => {
    const dir = slots(), deps = { owned, dir, online: async () => [], renewMs: 10 };
    (await takeLiveAccountPlace('Ann', deps))({ ended: new Promise(() => {}) });
    const second = await takeLiveAccountPlace('Ann', deps);
    await Bun.sleep(60);
    // The process of the second login died, and its slot got too old.
    rmSync(join(dir, 'ann'));
    await Bun.sleep(60);
    expect(readdirSync(dir)).toEqual(['ann']);
    // A login that fails gives the slot back to the live session, which renews it.
    ago(dir, 'ann', 100);
    second();
    await Bun.sleep(60);
    expect(Date.now() - statSync(join(dir, 'ann')).mtimeMs).toBeLessThan(5_000);
});

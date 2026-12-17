import { expect, test } from 'bun:test';
import type { RosterRow } from '../src/roster-feed';
import { gateRerunLogin, gateSiteOf, parseSiteToken, playersIn, RESOURCE_SITES, siteToken, waitSiteClear } from '../src/site-census';
import { LIVE_SERVER } from '../src/websocket-proxy';

const row = (name: string, x: number, z: number, level = 0): RosterRow => [1, name, x, z, level, 126];
const camper = row('Qu3st', 2823, 3000);
const spotter = row('OwnSpotter', 2939, 9884);

test('playersIn counts the players inside the box on its level, without the excluded names', () => {
    const box = RESOURCE_SITES['shilo-gems'];
    expect(playersIn([camper, row('Walker', 2840, 3000), row('Upstairs', 2823, 3000, 1)], box)).toEqual(['Qu3st']);
    // Box edges are inside.
    expect(playersIn([row('A', box.minX, box.minZ), row('B', box.maxX, box.maxZ)], box)).toEqual(['A', 'B']);
    expect(playersIn([row('C', box.minX - 1, box.minZ), row('D', box.maxX, box.maxZ + 1)], box)).toEqual([]);
    expect(playersIn([spotter, row('Rival', 2937, 9883)], RESOURCE_SITES['heroes-runite'], new Set(['ownspotter']))).toEqual(['Rival']);
});

test('a site token names a known site; the gate reads it on the live server only', () => {
    const text = `runite: depleted after 0t wait_offline=2402 contested ${siteToken('heroes-runite')}`;
    expect(parseSiteToken(text)).toBe('heroes-runite');
    expect(parseSiteToken('crest-prep shilo gem rocks contested (site=shilo-gems)')).toBe('shilo-gems');
    expect(parseSiteToken('runite: depleted site=lumbridge-swamp')).toBeNull();
    expect(parseSiteToken('runite: depleted website=heroes-runite')).toBeNull();
    expect(parseSiteToken('runite: depleted contested')).toBeNull();
    expect(gateSiteOf(text, LIVE_SERVER)).toBe('heroes-runite');
    expect(gateSiteOf(text, 'localhost')).toBeNull();
    expect(gateSiteOf(text, undefined)).toBeNull();
});

function clock() {
    let t = 0;
    const slept: number[] = [];
    return { now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; }, slept };
}

test('a clear site ends the gate on the first census with no wait', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => [row('Far', 3222, 3218)], ...c });
    expect(r).toEqual({ end: 'clear', samples: 1, waitedMs: 0, others: [] });
    expect(c.slept).toEqual([]);
});

test('a camped site keeps the account logged out until the camper leaves', async () => {
    const c = clock();
    const frames = [[camper], [camper, row('Second', 2820, 2998)], [row('Gone', 2900, 3000)]];
    let i = 0;
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => frames[i++]!, intervalMs: 30_000, ...c });
    expect(r.end).toBe('clear');
    expect(r.samples).toBe(3);
    expect(r.waitedMs).toBe(60_000);
    expect(c.slept).toEqual([30_000, 30_000]);
});

test('own accounts at the site do not hold the gate', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'heroes-runite', exclude: new Set(['ownspotter']), read: async () => [spotter], ...c });
    expect(r.end).toBe('clear');
});

test('a camper that stays ends the gate at maxMs, so the rerun logs in as before', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => [camper], intervalMs: 30_000, maxMs: 100_000, ...c });
    expect(r).toEqual({ end: 'timeout', samples: 4, waitedMs: 90_000, others: ['Qu3st'] });
});

test('a feed failure ends the gate at once', async () => {
    const c = clock();
    const r = await waitSiteClear({ site: 'shilo-gems', exclude: new Set(), read: async () => { throw Error('world feed: no roster'); }, ...c });
    expect(r.end).toBe('feed-error');
    expect(r.error).toBe('world feed: no roster');
    expect(r.samples).toBe(0);
});

test('a stop (abort or spotter wake) ends the gate before the next census', async () => {
    const c = clock();
    let reads = 0;
    let woke = false;
    const r = await waitSiteClear({
        site: 'heroes-runite', exclude: new Set(),
        read: async () => { reads++; woke = true; return [row('Rival', 2937, 9883)]; },
        stop: () => woke, ...c,
    });
    expect(r.end).toBe('stopped');
    expect(reads).toBe(1);
});

test('the rerun gate skips a result with no site and any server but the live one', async () => {
    const c = clock();
    let reads = 0;
    const read = async () => { reads++; return [camper]; };
    const base = { account: 'IronKilt', owned: () => [], read, ...c };
    expect(await gateRerunLogin({ ...base, result: 'bought 0 of 1 Vial wait_offline=110', server: LIVE_SERVER })).toBeNull();
    expect(await gateRerunLogin({ ...base, result: `contested ${siteToken('shilo-gems')}`, server: 'localhost' })).toBeNull();
    expect(reads).toBe(0);
});

test('the rerun gate leaves out the account itself and the owned accounts in any letter case', async () => {
    const c = clock();
    const read = async () => [row('IronKilt', 2823, 3000), row('ownspotter', 2939, 9884), row('Rival', 2937, 9883)];
    const gate = await gateRerunLogin({
        result: `runite: depleted after 0t wait_offline=2402 contested ${siteToken('heroes-runite')}`, account: 'IronKilt', server: LIVE_SERVER,
        owned: server => (server === LIVE_SERVER ? ['OwnSpotter', 'Rival'] : []), read, ...c,
    });
    expect(gate).toEqual({ site: 'heroes-runite', end: 'clear', samples: 1, waitedMs: 0, others: [] });
    const shilo = await gateRerunLogin({
        result: `crest-prep shilo gem rocks contested ${siteToken('shilo-gems')}`, account: 'ironkilt', server: LIVE_SERVER,
        owned: () => [], read: async () => [row('IronKilt', 2823, 3000)], ...c,
    });
    expect(shilo?.end).toBe('clear');
});


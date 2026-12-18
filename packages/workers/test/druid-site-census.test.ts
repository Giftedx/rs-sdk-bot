import { expect, test } from 'bun:test';
import type { RosterRow } from '../../core/src/roster-feed';
import { CONTEST_SITES, DRUID_SITE_BOUNDS } from '../src/bank-artisan/druid-site-contest';
import { censusDruidSites, CENSUS_SITES, DRUID_CENSUS_SITES, freeSites, liveDruidSiteCensus, orderSitesByCensus, parseCensusSites, type DruidCensus } from '../src/bank-artisan/druid-site-census';
import { LIVE_SERVER } from '../../core/src/websocket-proxy';

const row = (name: string, x: number, z: number, level = 0): RosterRow => [0, name, x, z, level, 100];

test('census counts players at each druid spawn group and skips own accounts and other floors', () => {
    const c = censusDruidSites([
        row('Bennettsw12', 2612, 9485),
        row('Bennettsw34', 2614, 9522),
        row('Hylic Aeon', 2933, 9849),
        row('Steve037', 2561, 3356),
        row('Upstairs', 2561, 3356, 1),
        row('Steve004', 3112, 9933),
        row('IronHaggis', 2612, 9486),
        row('Lumbridge', 3222, 3218),
    ], new Set(['ironhaggis']));
    expect(c).toEqual({
        yanille: ['Bennettsw12'],
        'yanille-north': ['Bennettsw34'],
        taverley: ['Hylic Aeon'],
        ardougne: ['Steve037'],
        edgeville: ['Steve004'],
    });
});

test('each worker site census area matches the worker druid area', () => {
    for (const site of CONTEST_SITES) {
        const { level: _level, druids: _druids, ...bounds } = DRUID_CENSUS_SITES[site];
        expect(bounds).toEqual(DRUID_SITE_BOUNDS[site]);
    }
});

test('a site is free only when every one of the last censuses shows at most maxOthers players', () => {
    const empty = (): DruidCensus => Object.fromEntries(CENSUS_SITES.map(s => [s, [] as string[]])) as DruidCensus;
    const a = { ...empty(), yanille: ['A', 'B'], taverley: ['C'] };
    const b = { ...empty(), yanille: [], taverley: ['C', 'D'] };
    const c = { ...empty(), yanille: [], taverley: [] };
    expect(freeSites([a], ['yanille', 'taverley', 'ardougne'], 1, 2)).toEqual([]);
    expect(freeSites([a, b], ['yanille', 'taverley', 'ardougne'], 1, 2)).toEqual(['ardougne']);
    expect(freeSites([a, b, c], ['yanille', 'taverley'], 1, 2)).toEqual(['yanille']);
    expect(freeSites([a, b, c], ['taverley', 'yanille'], 0, 1)).toEqual(['taverley', 'yanille']);
});

test('site list parsing', () => {
    expect(parseCensusSites(undefined)).toEqual([...CONTEST_SITES]);
    expect(parseCensusSites('all')).toEqual(CENSUS_SITES);
    expect(parseCensusSites('edgeville, yanille,edgeville')).toEqual(['edgeville', 'yanille']);
    expect(() => parseCensusSites('lumbridge')).toThrow('invalid census site lumbridge');
});

const players = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

test('a census orders the sites by expected ticks a herb from the other players a druid spawn', () => {
    const census = { yanille: players(3), 'yanille-north': [], taverley: players(3), ardougne: players(1), edgeville: players(1) } as DruidCensus;
    expect(orderSitesByCensus(['yanille', 'edgeville', 'taverley', 'ardougne'], census)).toEqual(['edgeville', 'yanille', 'ardougne', 'taverley']);
    // An empty census ranks by the empty rates: Yanille 39, Edgeville 45, Taverley 58, Ardougne 70.
    const empty = { yanille: [], 'yanille-north': [], taverley: [], ardougne: [], edgeville: [] } as DruidCensus;
    expect(orderSitesByCensus(['ardougne', 'taverley', 'edgeville', 'yanille'], empty)).toEqual(['yanille', 'edgeville', 'taverley', 'ardougne']);
});

test('live IronKilt census: Edgeville with 5 players at 11 druids ranks above Ardougne with 3 at 4', () => {
    // DRUID_SITE_CENSUS {"order":["ardougne","edgeville","yanille","taverley"],"others":{"yanille":7,"edgeville":5,"taverley":14,"ardougne":3}}
    const census = { yanille: players(7), 'yanille-north': [], taverley: players(14), ardougne: players(3), edgeville: players(5) } as DruidCensus;
    expect(orderSitesByCensus(['yanille', 'edgeville', 'taverley', 'ardougne'], census)).toEqual(['edgeville', 'yanille', 'ardougne', 'taverley']);
});

test('the live site order reads the census before login; practice, one site and a feed failure keep the list', async () => {
    const lines: string[] = [];
    const rows = [row('Steve051', 2612, 9485), row('Bennettsw14', 2613, 9486), row('IronHaggis', 3110, 9930), row('Steve004', 3112, 9933)];
    const read = async () => rows;
    const sites = ['yanille', 'edgeville', 'taverley'] as const;
    // Yanille 2 at 7 druids and Edgeville 1 at 11 beat an empty Taverley: 39 x 1.4, 45 x 1.13 and 58 ticks a herb.
    expect(await liveDruidSiteCensus('IronHaggis', sites, LIVE_SERVER, read, l => lines.push(l))).toEqual({
        order: ['edgeville', 'yanille', 'taverley'],
        others: { yanille: 2, edgeville: 1, taverley: 0 },
    });
    expect(lines[0]).toContain('"others":{"yanille":2,"edgeville":1,"taverley":0}');
    expect(lines[0]).toContain('"expectedTicksPerHerb":{"yanille":54.6,"edgeville":50.7,"taverley":58}');
    // Live HaggisIron's bot.env names the dial host of the same world: plan-69-herb-druids logged no census.
    expect(await liveDruidSiteCensus('IronHaggis', sites, 'rs-sdk.maxbittker.com', read, () => {})).toEqual({
        order: ['edgeville', 'yanille', 'taverley'],
        others: { yanille: 2, edgeville: 1, taverley: 0 },
    });
    let reads = 0;
    const counted = async () => { reads++; return rows; };
    expect(await liveDruidSiteCensus('IronHaggis', sites, 'localhost:43594', counted, () => {})).toEqual({ order: [...sites] });
    expect(await liveDruidSiteCensus('IronHaggis', ['yanille'], LIVE_SERVER, counted, () => {})).toEqual({ order: ['yanille'] });
    expect(reads).toBe(0);
    const failed: string[] = [];
    expect(await liveDruidSiteCensus('IronHaggis', sites, LIVE_SERVER, async () => { throw Error('world feed: no roster'); }, l => failed.push(l))).toEqual({ order: [...sites] });
    expect(failed[0]).toContain('world feed: no roster');
});

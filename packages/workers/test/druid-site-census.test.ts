import { expect, test } from 'bun:test';
import type { RosterRow } from '../../core/src/roster-feed';
import { CONTEST_SITES, DRUID_SITE_BOUNDS } from '../src/bank-artisan/druid-site-contest';
import { censusDruidSites, CENSUS_SITES, DRUID_CENSUS_SITES, freeSites, liveCensusSiteOrder, orderSitesByCensus, parseCensusSites, type DruidCensus } from '../src/bank-artisan/druid-site-census';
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

test('a census orders the sites by fewest other players; equal counts keep the list order', () => {
    const census = { yanille: ['a', 'b', 'c'], 'yanille-north': [], taverley: ['a', 'b', 'c'], ardougne: ['a'], edgeville: ['a'] } as DruidCensus;
    expect(orderSitesByCensus(['yanille', 'edgeville', 'taverley', 'ardougne'], census)).toEqual(['edgeville', 'ardougne', 'yanille', 'taverley']);
});

test('the live site order reads the census before login; practice, one site and a feed failure keep the list', async () => {
    const lines: string[] = [];
    const rows = [row('Steve051', 2612, 9485), row('Bennettsw14', 2613, 9486), row('IronHaggis', 3110, 9930), row('Steve004', 3112, 9933)];
    const read = async () => rows;
    const sites = ['yanille', 'edgeville', 'taverley'] as const;
    expect(await liveCensusSiteOrder('IronHaggis', sites, LIVE_SERVER, read, l => lines.push(l))).toEqual(['taverley', 'edgeville', 'yanille']);
    expect(lines[0]).toContain('"others":{"yanille":2,"edgeville":1,"taverley":0}');
    let reads = 0;
    const counted = async () => { reads++; return rows; };
    expect(await liveCensusSiteOrder('IronHaggis', sites, 'localhost:43594', counted, () => {})).toEqual([...sites]);
    expect(await liveCensusSiteOrder('IronHaggis', ['yanille'], LIVE_SERVER, counted, () => {})).toEqual(['yanille']);
    expect(reads).toBe(0);
    const failed: string[] = [];
    expect(await liveCensusSiteOrder('IronHaggis', sites, LIVE_SERVER, async () => { throw Error('world feed: no roster'); }, l => failed.push(l))).toEqual([...sites]);
    expect(failed[0]).toContain('world feed: no roster');
});

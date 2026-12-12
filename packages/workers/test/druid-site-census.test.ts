import { expect, test } from 'bun:test';
import type { RosterRow } from '../../core/src/roster-feed';
import { CONTEST_SITES, DRUID_SITE_BOUNDS } from '../src/bank-artisan/druid-site-contest';
import { censusDruidSites, CENSUS_SITES, DRUID_CENSUS_SITES, freeSites, parseCensusSites, type DruidCensus } from '../src/bank-artisan/druid-site-census';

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

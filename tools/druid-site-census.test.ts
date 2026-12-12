import { expect, test } from 'bun:test';
import { parseCensusArgs } from './druid-site-census';

test('census arguments: defaults and overrides', () => {
    const d = parseCensusArgs([]);
    expect(d.sites).toEqual(['yanille', 'taverley', 'edgeville', 'ardougne']);
    expect([d.maxOthers, d.consecutive, d.intervalS, d.waitMaxMin, d.out]).toEqual([1, 2, 120, 0, undefined]);
    const o = parseCensusArgs(['--sites=all', '--exclude=IronHaggis, Balls', '--max-others=0', '--wait-max-min=90', '--out=x.ndjson']);
    expect(o.sites).toContain('edgeville');
    expect([...o.exclude]).toEqual(['ironhaggis', 'balls']);
    expect([o.maxOthers, o.waitMaxMin, o.out]).toEqual([0, 90, 'x.ndjson']);
    expect(() => parseCensusArgs(['--interval-s=1'])).toThrow('invalid --interval-s=1');
});

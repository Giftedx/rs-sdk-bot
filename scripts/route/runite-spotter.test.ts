import { expect, test } from 'bun:test';

test('a spotter run refuses the Iron Man runs, the main account and an unknown site', async () => {
    const { spotterArgs } = await import('./runite-spotter');
    expect(spotterArgs(['IrnBru', 'SITE=shilo-gems', 'FOR=IronKilt'])).toEqual({ account: 'IrnBru', site: 'shilo-gems', served: 'IronKilt', hours: 12 });
    expect(spotterArgs(['IronHaggis', 'FOR=HaggisIron', 'HOURS=12'])).toEqual({ account: 'IronHaggis', site: 'heroes-runite', served: 'HaggisIron', hours: 12 });
    expect(spotterArgs(['HaggisIron', 'SITE=shilo-gems'])).toEqual({ error: 'spotter refused: HaggisIron is an Iron Man run' });
    expect(spotterArgs(['Haggis'])).toEqual({ error: 'spotter refused: Haggis is the main account' });
    expect(spotterArgs(['IrnBru', 'SITE=lumbridge'])).toEqual({ error: 'unknown SITE=lumbridge' });
});

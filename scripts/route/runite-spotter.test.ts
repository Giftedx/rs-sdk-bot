import { expect, test } from 'bun:test';

test('a spotter run refuses the Iron Man runs, the main account and an unknown site', async () => {
    const { spotterArgs } = await import('./runite-spotter');
    expect(spotterArgs(['IrnBru', 'SITE=shilo-gems', 'FOR=IronKilt'])).toEqual({ account: 'IrnBru', site: 'shilo-gems', served: 'IronKilt', hours: 12 });
    expect(spotterArgs(['IronHaggis', 'FOR=HaggisIron', 'HOURS=12'])).toEqual({ account: 'IronHaggis', site: 'heroes-runite', served: 'HaggisIron', hours: 12 });
    expect(spotterArgs(['HaggisIron', 'SITE=shilo-gems'])).toEqual({ error: 'spotter refused: HaggisIron is an Iron Man run' });
    expect(spotterArgs(['Haggis'])).toEqual({ error: 'spotter refused: Haggis is the main account' });
    expect(spotterArgs(['IrnBru', 'SITE=lumbridge'])).toEqual({ error: 'unknown SITE=lumbridge' });
});

test('AHEAD needs the served account and takes no SITE', async () => {
    const { spotterArgs } = await import('./runite-spotter');
    expect(spotterArgs(['IrnBru', 'AHEAD=3', 'FOR=HaggisIron'])).toEqual({ account: 'IrnBru', ahead: 3, served: 'HaggisIron', hours: 12 });
    expect(spotterArgs(['IrnBru', 'AHEAD=3'])).toEqual({ error: 'AHEAD needs FOR=<account>: the order is that account\'s' });
    expect(spotterArgs(['IrnBru', 'AHEAD=3', 'FOR=HaggisIron', 'SITE=shilo-gems'])).toEqual({ error: 'give SITE= or AHEAD=, not both' });
    expect(spotterArgs(['IrnBru', 'AHEAD=x', 'FOR=HaggisIron'])).toEqual({ error: 'AHEAD=x is not a row count' });
});

test('every spot site has a row in the planned order that runs its worker', async () => {
    const { planStages, PLAN_ROWS } = await import('../ironman-live-run/plan-stages');
    const { stageRow } = await import('../ironman-live-run/stage-receipt');
    const { siteOfStep, SITE_WATCH } = await import('../../packages/workers/src/gather/runite-spot');
    const stepsOf = (row: string) => { const spec = PLAN_ROWS[row]; return spec && 'steps' in spec ? spec.steps.map(step => step.text) : []; };
    const sites = new Set(planStages().flatMap(st => stepsOf(stageRow(st.id)).map(siteOfStep)).filter(Boolean));
    expect([...sites].map(String).sort()).toEqual(Object.keys(SITE_WATCH).sort());
});

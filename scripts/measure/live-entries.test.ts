import { expect, test } from 'bun:test';
import { liveStops } from './live-entries';

const start = (row: string, stage: string) => `PLAN_ROW_START {"stage":"${stage}","row":"${row}","steps":3}`;
const done = (stage: string) => `PLAN_ROW_DONE {"stage":"${stage}","ran":2}`;
const early = (...lines: string[]) => lines.map(l => `CUT1| ${l}`);

// Lines of hosted route 52741093154, seed 8.
const HERO_FAIL = 'RESULT fail hero-prep finished with equipped gear  xp=magic=1200 at=2965,3378,0 ticks=305 hpMin=84 eats=0';
const heroes = (stop: string[], drop: string) => [
    ...early(start('heroes-quest', 'plan-38-heroes-quest'), ...stop), drop,
    start('heroes-quest', 'plan-38-heroes-quest'), done('plan-38-heroes-quest'),
].join('\n');
const FAILED = 'ROUTE_DROP {"how":"failed","row":"heroes-quest","at":53346,"rowTick":659}';

test('a failed row that practice enters again is a stop of the live run', () => {
    const log = heroes([
        HERO_FAIL,
        `RESULT fail Error: PLAN_ROW_STEP_FAILED plan-38-heroes-quest: scripts/route/hero-prep.ts: ${HERO_FAIL}`,
        '[run-module] Stage failed: 2758 |             // After a flee, the quest guard would retreat again at its first check.',
    ], FAILED);
    expect(liveStops(log)).toEqual([{
        row: 'heroes-quest', entry: 1,
        result: expect.stringContaining('hero-prep finished with equipped gear'),
    }]);
});

test('an entry that a planned drop ended is no failure', () => {
    expect(liveStops(heroes(['MILESTONE 2 120', 'LOGOUT logged-out'], 'ROUTE_DROP {"how":"drop","row":"heroes-quest"}'))).toEqual([]);
});

test('the rows of one clean entry give no stop', () => {
    expect(liveStops([start('a', 'plan-01-a'), done('plan-01-a'), start('b', 'plan-02-b'), done('plan-02-b')].join('\n'))).toEqual([]);
});

const dropped = ['RESULT fail session ended: disconnected', 'RESULT fail Error: PLAN_ROW_STEP_FAILED plan-38-heroes-quest: x: RESULT fail session ended: disconnected'];
test('a dropped session is played again live, but only as often as the live rule allows', () => {
    const again = (n: number) => [
        ...Array.from({ length: n }, () => early(start('heroes-quest', 'plan-38-heroes-quest'), ...dropped)).flat(),
        start('heroes-quest', 'plan-38-heroes-quest'), done('plan-38-heroes-quest'),
    ].join('\n');
    expect(liveStops(again(2))).toEqual([]);
    expect(liveStops(again(3)).map(s => s.entry)).toEqual([3]);
});

test('a lost respawn race defers the row live and is no stop', () => {
    expect(liveStops(heroes(['[run-module] Stage failed: PLAN_ROW_CONTESTED plan-38-heroes-quest site=heroes-runite'], FAILED))).toEqual([]);
});

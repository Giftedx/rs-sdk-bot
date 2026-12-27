import { expect, test } from 'bun:test';
import { addWorld, emptyWorld, gapsOf, logsOfSeeds, stageScores, stepScores, stepTicksOf } from './live-parity';

const line = (t: number, parts: string) => `{"k":"s","t":${t},"d":{"tick":${t},${parts}}}`;
const said = (text: string, tick: number) => `"gameMessages":[{"type":0,"text":"${text}","sender":"","tick":${tick}}]`;
const rock = (id: number) => `"nearbyLocs":[{"id":${id},"name":"Rocks","x":3,"z":4,"level":0,"distance":2}]`;

test('a message, a player and a changed rock count once, for the stages that both worlds played', () => {
    const live = emptyWorld();
    addWorld([
        '{"k":"m","row":"mine"}', line(1, `"nearbyPlayers":[{"kind":"player"},{"kind":"player"}],${rock(1)}`), line(3, said('The pipe is being used', 3)),
        line(4, `${said('The pipe is being used', 3)},${rock(2)}`), '{"k":"m","row":"other"}', line(6, said('Not played', 6)),
    ], live, new Set(['mine']));
    expect(live.ticks).toBe(3);
    expect(Object.fromEntries(live.seen)).toEqual({ 'players in view': 6, 'message: The pipe is being used': 1, 'change of a rock, tree or stall': 1 });
});

test('the first line of a record names the stage until a later line names the next one', () => {
    const live = emptyWorld();
    addWorld(['{"k":"meta","v":1,"row":"legends-quest"}', line(1, rock(1)), line(5, rock(1)), '{"k":"m","row":"plan-53-regicide"}', line(7, rock(1))], live);
    expect(Object.fromEntries(live.stageTicks)).toEqual({ 'legends-quest': 4, regicide: 2 });
});

test('a gap is what one world has 3 times as often', () => {
    const world = (pipe: number, ore: number) => ({ ticks: 100_000, stages: new Set(['a']), stageTicks: new Map(), seen: new Map([['pipe', pipe], ['ore', ore]]) });
    expect(gapsOf(world(120, 50), world(0, 40)).map(g => g.what)).toEqual(['pipe']);
});

test('a stage counts as off only when no live game is in the practice range', () => {
    const game = (mine: number, quest: number) => new Map([['mine', mine], ['quest', quest]]);
    const scores = stageScores([game(300, 100), game(150, 104)], [game(100, 100), game(120, 110)]);
    expect(scores.map(s => [s.stage, s.off])).toEqual([['mine', 18], ['quest', 0]]);
});

test('a step counts when it is whole and both games finished it', () => {
    const start = (n: string) => `[x] PLAN_ROW_START {"stage":"plan-9-${n}"}`;
    const step = (n: string, s: string, result: string) => `PLAN_ROW_STEP ${JSON.stringify({ stage: `plan-9-${n}`, step: `scripts/${s}`, result })}`;
    const live = stepTicksOf([
        start('quest'), step('quest', 'a.ts', 'RESULT ok qp=3 walkTicks=7 ticks=100'), step('quest', 'b.ts', 'RESULT fail ticks=40'),
        start('quest'), step('quest', 'b.ts', 'RESULT ok ticks=60'), step('quest', 'c.ts', 'RESULT ok prep {"ticks":200}'),
    ].join('\n'));
    expect(Object.fromEntries(live)).toEqual({ 'quest: a.ts': 100, 'quest: c.ts': 200 });
    const { steps, median, near } = stepScores(live, new Map([['quest: a.ts', 105], ['quest: c.ts', 300], ['quest: d.ts', 9]]));
    expect(steps.map(s => s.step)).toEqual(['quest: c.ts', 'quest: a.ts']);
    expect([median, near]).toEqual([1.5, 1]);
});

test('a log that a run keeps in two artifacts counts once', () => {
    const files = ['probe-s8/seed-8/02-a.log', 'route-s8/seed-8/02-a.log', 'route-s8/seed-8/02-a.bench.log', 'route-s8/seed-8/output/x.log', 'route-s9\\seed-9\\02-a.log'];
    expect([...logsOfSeeds(files)]).toEqual([['seed-8', [files[0]!]], ['seed-9', [files[4]!]]]);
});

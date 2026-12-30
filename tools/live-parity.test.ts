import { expect, test } from 'bun:test';
import { addWorld, emptyWorld, gapsOf, logsOfSeeds, stageScores, stepScores, stepTicksOf, streaksOf, streakTable } from './live-parity';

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

const REFUSAL = "I'm already under attack!";
const xp = (n: number) => `"skills":[{"name":"Attack","level":1,"experience":${n}}]`;
const pack = (n: number) => `"inventory":[${[333, 440].map((id, slot) => `{"slot":${slot},"id":${id},"name":"x","count":${id === 440 ? n : 1},"optionsWithIndex":[{"text":"Use","opIndex":1}]}`).join(',')}]`;

test('a refused attack costs the ticks to the next XP, also when it came once', () => {
    const lines = ['{"k":"meta","v":1,"row":"plan-3-hunt"}', line(1, xp(10)), line(4, said(REFUSAL, 4)), line(6, said(REFUSAL, 6)), line(7, pack(1)), line(15, xp(14)), line(20, said(REFUSAL, 20)), line(28, xp(18))];
    expect(streaksOf(lines).map(s => [s.stage, s.text, s.count, s.from, s.lost])).toEqual([['hunt', REFUSAL, 2, 4, 11], ['hunt', REFUSAL, 1, 20, 8]]);
    expect(streakTable(streaksOf(lines).map(s => ({ ...s, file: 'a' })), 5)[0]).toContain('19 t      3 messages in    2 streaks');
});

test('another message is a streak from its second time, and a gained item or a silence ends it', () => {
    const wait = "You can't reach that!";
    const lines = [line(1, pack(1)), line(2, said(wait, 2)), line(5, said(wait, 5)), line(9, pack(2)), line(10, said(wait, 10)), line(12, xp(1)), line(13, xp(2)), line(20, said(wait, 20)), line(22, said(wait, 22)), line(60, xp(2))];
    expect(streaksOf(lines).map(s => [s.count, s.from, s.lost, s.open ?? false])).toEqual([[2, 2, 7, false], [2, 20, 2, true]]);
});

test('a refused attack costs nothing more once the account has left the place', () => {
    const stand = (x: number) => `"player":{"worldX":${x},"worldZ":50}`;
    const lines = [line(1, `${xp(1)},${stand(100)}`), line(4, said(REFUSAL, 4)), line(6, stand(108)), line(8, stand(111)), line(300, xp(2))];
    expect(streaksOf(lines).map(s => [s.at, s.lost])).toEqual([['100,50', 4]]);
});

test('a streak names the step of the row that it started in', () => {
    const lines = ['{"k":"m","t":1,"row":"plan-3-hunt","step":"scripts/route/prep.ts"}', line(1, xp(1)), line(4, said(REFUSAL, 4)), line(9, xp(2))];
    expect(streaksOf(lines).map(s => [s.stage, s.step])).toEqual([['hunt', 'scripts/route/prep.ts']]);
});

test('a message that stays in the list counts once', () => {
    expect(streaksOf([line(1, xp(1)), line(4, said(REFUSAL, 4)), line(5, said(REFUSAL, 4)), line(9, xp(2))]).map(s => [s.count, s.lost])).toEqual([[1, 5]]);
});

test('one publication with several messages gives each of them, and the next snapshot gives none again', () => {
    const told = (...texts: string[]) => `"gameMessages":[${texts.map(t => `{"type":0,"text":"${t}","sender":"","tick":4,"observationId":7}`).join(',')}]`;
    const both = told('You swing your sword.', REFUSAL), twice = told(REFUSAL, REFUSAL);
    expect(streaksOf([line(1, xp(1)), line(4, both), line(5, both), line(9, xp(2))]).map(s => [s.text, s.count, s.lost])).toEqual([[REFUSAL, 1, 5]]);
    expect(streaksOf([line(1, xp(1)), line(4, twice), line(5, twice), line(9, xp(2))]).map(s => [s.text, s.count])).toEqual([[REFUSAL, 2]]);
});

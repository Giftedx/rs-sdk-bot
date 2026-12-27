import { expect, test } from 'bun:test';
import { addWorld, emptyWorld, gapsOf, logsOfSeeds, stageScores } from './live-parity';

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

test('a gap is what one world has 3 times as often', () => {
    const world = (pipe: number, ore: number) => ({ ticks: 100_000, stages: new Set(['a']), stageTicks: new Map(), seen: new Map([['pipe', pipe], ['ore', ore]]) });
    expect(gapsOf(world(120, 50), world(0, 40)).map(g => g.what)).toEqual(['pipe']);
});

test('a stage counts as off only when no live game is in the practice range', () => {
    const game = (mine: number, quest: number) => new Map([['mine', mine], ['quest', quest]]);
    const scores = stageScores([game(300, 100), game(150, 104)], [game(100, 100), game(120, 110)]);
    expect(scores.map(s => [s.stage, s.off])).toEqual([['mine', 18], ['quest', 0]]);
});

test('a log that a run keeps in two artifacts counts once', () => {
    const files = ['probe-s8/seed-8/02-a.log', 'route-s8/seed-8/02-a.log', 'route-s8/seed-8/02-a.bench.log', 'route-s8/seed-8/output/x.log', 'route-s9\\seed-9\\02-a.log'];
    expect([...logsOfSeeds(files)]).toEqual([['seed-8', [files[0]!]], ['seed-9', [files[4]!]]]);
});

import { expect, test } from 'bun:test';
import { addWorld, emptyWorld, gapsOf } from './live-parity';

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
    const world = (pipe: number, ore: number) => ({ ticks: 100_000, stages: new Set(['a']), seen: new Map([['pipe', pipe], ['ore', ore]]) });
    expect(gapsOf(world(120, 50), world(0, 40)).map(g => g.what)).toEqual(['pipe']);
});

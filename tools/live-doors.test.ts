import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { addDoors, doorsOf, doorSums, mapDoors } from './live-doors';

const doors = new Map([['100 50 0', { id: 1533, open: 1534 }]]);
const see = (t: number, id: number | null, x = 100) => `{"k":"s","t":${t},"d":{"player":{"worldX":98,"worldZ":50,"level":0},"nearbyLocs":[${id === null ? '' : `{"id":${id},"x":${x},"z":50,"level":0}`}]}}`;
const click = (t: number) => `{"k":"a","t":${t},"i":0,"a":{"type":"interactLoc","x":100,"z":50,"locId":1533,"optionIndex":1}}`;
const fit = (lines: string[]) => { const s = doorSums(); addDoors(lines, doors, s); return s; };

test('a look finds the door shut, or open on the tile beside it', () => {
    expect(fit([see(1, 1533), see(300, 1534, 99)]).places.get('100 50 0')).toEqual({ looks: 2, open: 1 });
});

test('a door that our account opened, and a list without either form, count for nothing', () => {
    expect(fit([click(1), see(300, 1534, 99)]).places.size).toBe(0);
    expect(fit([see(1, null)]).places.size).toBe(0);
});

test('a door that closes in view is one closing, not a new look', () => {
    expect(fit([see(1, 1534, 99), see(41, 1533)])).toEqual({ places: new Map([['100 50 0', { looks: 1, open: 1 }]]), openTicks: 40, shut: 1 });
});

test('a place with few looks takes the share of all such places', () => {
    const s = doorSums();
    s.places.set('1 1 0', { looks: 20, open: 15 }).set('2 2 0', { looks: 4, open: 1 }).set('3 3 0', { looks: 4, open: 1 });
    expect(doorsOf(s)).toEqual({ rest: 0.25, places: { '1 1 0': 0.75 } });
});

test('the pinned maps give the closed doors with the id of their open form', () => {
    const all = mapDoors(join(import.meta.dir, '..', 'vendor', 'rs-sdk', 'server', 'content'));
    expect(all.size).toBeGreaterThan(900);
    expect(all.get('3291 3031 0')).toEqual({ id: 1528, open: 1529 });
    expect([...all.values()].every(d => d.open >= 0)).toBe(true);
});

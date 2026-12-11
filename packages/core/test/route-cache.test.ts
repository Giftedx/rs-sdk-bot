import { expect, test } from 'bun:test';
import type { Travel } from '../src/travel';
import { createWorld, type Account, type PathLength } from '../src/world';
import { createRouteCache } from '../src/world/route-cache';

const boat: Travel = { id: 'b', kind: 'boat', name: 'A to B', from: { x: 0, z: 0, level: 0 }, to: { x: 1000, z: 0, level: 0 }, coins: 30, needs: [], runes: [], run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true }, cost: 40 };
const from = { x: 10, z: 0, level: 0 }, to = { x: 1010, z: 0, level: 0 };
const rich: Account = { skills: {}, varps: {}, items: ['coins'], coins: 100 };
const poor: Account = { skills: {}, varps: {}, items: [], coins: 0 };

const counted = () => {
    let calls = 0;
    const pathLength: PathLength = (a, b, _bl, tol) => { calls++; const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)); return d <= 50 ? Math.max(0, d - tol) : null; };
    return { pathLength, calls: () => calls };
};

test('the same trip for an account with the same route rights is searched once', () => {
    const m = counted();
    const world = createWorld({ transports: [], doors: [], travel: [boat], pathLength: m.pathLength });
    const first = world.route(from, to, rich);
    expect(first.ok).toBe(true);
    const measured = m.calls();
    expect(measured).toBeGreaterThan(0);
    // More coins under the fare sum cap and an item no edge reads: the same rights, so no new measure.
    const second = world.route(from, to, { ...rich, coins: 5000, items: ['coins', 'bones'], counts: { bones: 3 } });
    expect(second).toEqual(first);
    expect(m.calls()).toBe(measured);
    // A caller that edits its legs does not edit the kept route.
    if (second.ok) second.legs.length = 0;
    expect(world.route(from, to, rich)).toEqual(first);
});

test('an account that cannot pay the fare has its own entry', () => {
    const m = counted();
    const world = createWorld({ transports: [], doors: [], travel: [boat], pathLength: m.pathLength });
    expect(world.route(from, to, rich).ok).toBe(true);
    const before = m.calls();
    expect(world.route(from, to, poor)).toEqual({ ok: false, reason: 'no_route' });
    expect(m.calls()).toBeGreaterThan(before);
});

test('routeCache false searches every time', () => {
    const m = counted();
    const world = createWorld({ transports: [], doors: [], travel: [boat], pathLength: m.pathLength, routeCache: false });
    world.route(from, to, rich);
    const once = m.calls();
    world.route(from, to, rich);
    expect(m.calls()).toBe(once * 2);
});

const graph = { travel: [boat], transports: [], doors: [] };
const okRoute = (cost: number) => ({ ok: true as const, legs: [{ kind: 'walk' as const, to }], cost });

test('a kept optimum answers a capped query: under the cap it is the route, over the cap there is none', () => {
    const cache = createRouteCache(graph, {})!;
    let searches = 0;
    const search = () => { searches++; return okRoute(100); };
    expect(cache.route(from, to, rich, undefined, search)).toEqual(okRoute(100));
    expect(cache.route(from, to, rich, 150, search)).toEqual(okRoute(100));
    expect(cache.route(from, to, rich, 50, search)).toEqual({ ok: false, reason: 'no_route' });
    expect(searches).toBe(1);
    // A cap equal to the cost: the search decides.
    cache.route(from, to, rich, 100, search);
    expect(searches).toBe(2);
});

test('an empty search answers only caps at or under its own; a budget stop is not kept', () => {
    const cache = createRouteCache(graph, {})!;
    let searches = 0;
    const none = () => { searches++; return { ok: false as const, reason: 'no_route' as const }; };
    cache.route(from, to, rich, 60, none);
    expect(cache.route(from, to, rich, 40, none)).toEqual({ ok: false, reason: 'no_route' });
    expect(searches).toBe(1);
    cache.route(from, to, rich, 80, none);
    expect(searches).toBe(2);
    const budget = () => { searches++; return { ok: false as const, reason: 'budget' as const }; };
    cache.route(from, { x: 5, z: 5, level: 0 }, rich, undefined, budget);
    cache.route(from, { x: 5, z: 5, level: 0 }, rich, undefined, budget);
    expect(searches).toBe(4);
});

test('entries expire after the TTL, and a danger measure with no account key has no cache', () => {
    let t = 0;
    const cache = createRouteCache(graph, {}, { ttlMs: 1000, now: () => t })!;
    let searches = 0;
    const search = () => { searches++; return okRoute(100); };
    cache.route(from, to, rich, undefined, search);
    t = 999;
    cache.route(from, to, rich, undefined, search);
    expect(searches).toBe(1);
    t = 1000;
    cache.route(from, to, rich, undefined, search);
    expect(searches).toBe(2);
    expect(createRouteCache(graph, { withDanger: (_a, _f, _t, q) => q() })).toBeNull();
    expect(createRouteCache(graph, { withDanger: (_a, _f, _t, q) => q(), accountKey: () => 'k' })).not.toBeNull();
});

test('the danger key of the measure splits the entries', () => {
    const cache = createRouteCache(graph, { escapeAt: () => new Int32Array(), accountKey: a => String(a.skills.hitpoints ?? 10) })!;
    let searches = 0;
    const search = () => { searches++; return okRoute(100); };
    cache.route(from, to, rich, undefined, search);
    cache.route(from, to, { ...rich, skills: { hitpoints: 10 } }, undefined, search);
    expect(searches).toBe(1);
    cache.route(from, to, { ...rich, skills: { hitpoints: 50 } }, undefined, search);
    expect(searches).toBe(2);
});

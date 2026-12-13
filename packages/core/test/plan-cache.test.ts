import { expect, test } from 'bun:test';
import { createPlanCache, planCacheKey, routeItemNames } from '../src/plan-cache';
import type { Travel } from '../src/travel';
import type { BankStock } from '../src/trip';
import type { Account } from '../src/world';

const boat: Travel = { id: 'b', kind: 'boat', name: 'A to B', from: { x: 0, z: 0, level: 0 }, to: { x: 1000, z: 0, level: 0 }, coins: 30, needs: [{ held: 'ticket', count: 1 }], runes: [{ item: 'lawrune', count: 1 }], run: { how: 'npc', npc: 'Captain', op: 1, options: [], deck: true }, cost: 40 };
const graph = { travel: [boat], transports: [], doors: [] };
const from = { x: 10, z: 0, level: 0 }, to = { x: 1010, z: 0, level: 0 };
const acct: Account = { skills: { hitpoints: 10 }, varps: {}, items: ['coins', 'bones'], coins: 100, counts: { coins: 100, bones: 2 } };
const items = routeItemNames(graph);
const key = (a: Account, stock?: Partial<BankStock>) => planCacheKey(graph, items, { from, to, acct: a, ...(stock ? { stock: { coins: 0, ...stock } } : {}) });

test('the route items are the travel runes and needs', () => {
    expect([...items].sort()).toEqual(['lawrune', 'ticket']);
});

test('the key ignores items no route reads, and keeps route items, coins, pack slots, worn items and the bank', () => {
    expect(key({ ...acct, counts: { ...acct.counts, bones: 5 } })).toBe(key(acct));
    expect(key({ ...acct, items: [...acct.items, 'lawrune'], counts: { ...acct.counts, lawrune: 1 } })).not.toBe(key(acct));
    expect(key({ ...acct, coins: 99 })).not.toBe(key(acct));
    expect(key({ ...acct, packSlots: 20 }, { coins: 5 })).not.toBe(key(acct, { coins: 5 }));
    expect(key({ ...acct, packSlots: 20 })).toBe(key(acct));
    expect(key({ ...acct, worn: ['staff_of_air'] })).not.toBe(key(acct));
    expect(key(acct, { coins: 5 })).not.toBe(key(acct));
    expect(key(acct, { items: { lawrune: 3 } })).not.toBe(key(acct, { items: { lawrune: 4 } }));
});

test('a deposit of items that open no route keeps the key, and route items count up to the bank item cap', () => {
    const banked = { lawrune: 3, grimy_guam: 20 };
    expect(key(acct, { items: { ...banked, grimy_guam: 48, pure_essence: 900 } })).toBe(key(acct, { items: banked }));
    expect(key(acct, { items: { lawrune: 400 } })).toBe(key(acct, { items: { lawrune: 100 } }));
    expect(key(acct, { items: { lawrune: 99 } })).not.toBe(key(acct, { items: { lawrune: 100 } }));
    expect(key(acct, { items: { ...banked, ticket: 1 } })).not.toBe(key(acct, { items: banked }));
    // A bank with items differs from an empty bank: trip.ts planTripOutcome plans no bank stop with neither coins nor items.
    expect(key(acct, { items: { grimy_guam: 1 } })).not.toBe(key(acct, { items: {} }));
});

test('a plan cache keeps a trip of a stage loop for a round of the loop', () => {
    let t = 0;
    const cache = createPlanCache({ graph, now: () => t });
    const req = { from, to, acct, stock: { coins: 0, items: { lawrune: 3, grimy_guam: 20 } } };
    const plan = { cost: 263, legs: [{ kind: 'walk' as const, to }] };
    cache.put(req, { plan });
    t = 940_000;
    expect(cache.get({ ...req, stock: { coins: 0, items: { lawrune: 3, grimy_guam: 48 } } })).toEqual({ plan });
});

test('a plan cache keeps a plan or an empty answer for the TTL, and never a search over budget', () => {
    let t = 0;
    const cache = createPlanCache({ graph, ttlMs: 1000, now: () => t });
    const req = { from, to, acct };
    const plan = { cost: 50, legs: [{ kind: 'walk' as const, to }] };
    cache.put(req, { plan });
    const got = cache.get({ ...req, acct: { ...acct, counts: { ...acct.counts, bones: 9 } } });
    expect(got).toEqual({ plan });
    got!.plan!.legs.length = 0;
    expect(cache.get(req)).toEqual({ plan });
    cache.put({ ...req, to: from }, { plan: null, reason: 'budget' });
    expect(cache.get({ ...req, to: from })).toBeUndefined();
    // A plan found before a search ran out of time may not be the cheapest: not kept.
    cache.put({ ...req, to: from }, { plan, truncated: true });
    expect(cache.get({ ...req, to: from })).toBeUndefined();
    cache.put({ ...req, to: from }, { plan: null, reason: 'no_route' });
    expect(cache.get({ ...req, to: from })).toEqual({ plan: null, reason: 'no_route' });
    t = 1000;
    expect(cache.get(req)).toBeUndefined();
    expect(cache.hits()).toBe(3);
});

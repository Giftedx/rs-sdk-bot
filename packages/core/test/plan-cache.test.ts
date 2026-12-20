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

test('exact and nearby keys share one rights scan per account view and refresh on the next request', () => {
    let scans = 0;
    const door = { ...from, id: 1, loc: 'gate', trigger: '', src: '', need: { team: 1 as const },
        get kind() { scans++; return 'team'; } };
    const routes = { ...graph, doors: [door] };
    const cache = createPlanCache({ graph: routes });
    const traveler: Account = { ...acct, castlewarsTeam: 1 };
    const req = { from, to, acct: traveler, stock: { coins: 0, items: { lawrune: 3 } } };
    const near = { ...req, from: { ...from, x: from.x + 1 } };
    const plan = { cost: 50, legs: [{ kind: 'walk' as const, to }] };
    expect(cache.get(req)).toBeUndefined();
    expect(scans).toBe(2); // Held items and the bank, once each.
    scans = 0;
    cache.put(req, { plan });
    expect(scans).toBe(2);
    const [entry] = cache.dump();
    expect(entry!.key).toBe(planCacheKey(routes, items, req));
    expect(entry!.rest).toBe(planCacheKey(routes, items, { ...req, from: { x: -1, z: -1, level: -1 } }));
    scans = 0;
    expect(cache.get(near)?.plan?.cost).toBe(51);
    expect(scans).toBe(2);
    traveler.castlewarsTeam = 0;
    expect(cache.get(near)).toBeUndefined();
    expect(cache.get(req)).toBeUndefined();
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

test('a trip with no plan of its own start takes the nearest kept plan from a start at most 4 tiles away', () => {
    let t = 0;
    const cache = createPlanCache({ graph, now: () => t });
    const req = { from, to, acct };
    const plan = { cost: 50, legs: [{ kind: 'walk' as const, to }] };
    cache.put(req, { plan });
    cache.put({ ...req, from: { x: 13, z: 1, level: 0 } }, { plan: { cost: 47, legs: [{ kind: 'walk' as const, to }] } });
    // 2 tiles from the second start and 4 from the first: the nearer one, with the tiles between the starts.
    expect(cache.get({ ...req, from: { x: 14, z: 3, level: 0 } })).toEqual({ plan: { cost: 49, legs: [{ kind: 'walk', to }] }, near: { from: { x: 13, z: 1, level: 0 }, tiles: 2 } });
    expect(cache.get({ ...req, from: { x: 6, z: 4, level: 0 } })).toEqual({ plan: { cost: 54, legs: [{ kind: 'walk', to }] }, near: { from, tiles: 4 } });
    // The trip's own start wins, with no `near`.
    expect(cache.get(req)).toEqual({ plan });
    expect(cache.nearHits()).toBe(2);
    expect(cache.hits()).toBe(3);
    // 5 tiles, another level, another goal or another key: no plan.
    expect(cache.get({ ...req, from: { x: 5, z: -5, level: 0 } })).toBeUndefined();
    expect(cache.get({ ...req, from: { x: 10, z: 0, level: 1 } })).toBeUndefined();
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 }, to: { x: 1011, z: 0, level: 0 } })).toBeUndefined();
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 }, acct: { ...acct, coins: 99 } })).toBeUndefined();
    // The plan handed out is a copy: its cost is not added to the kept plan.
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })!.plan!.cost).toBe(51);
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })!.plan!.cost).toBe(51);
    expect(cache.nearHits()).toBe(4);
});

test('an empty answer serves only its own start, and a near plan ends with its TTL and its eviction', () => {
    let t = 0;
    const cache = createPlanCache({ graph, ttlMs: 1000, limit: 2, now: () => t });
    const req = { from, to, acct };
    cache.put(req, { plan: null, reason: 'no_route' });
    expect(cache.get(req)).toEqual({ plan: null, reason: 'no_route' });
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })).toBeUndefined();
    const plan = { cost: 50, legs: [{ kind: 'walk' as const, to }] };
    cache.put(req, { plan, near: { from: { x: 0, z: 0, level: 0 }, tiles: 9 } });
    expect(cache.get(req)).toEqual({ plan });
    t = 999;
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })?.plan?.cost).toBe(51);
    t = 1999;
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })).toBeUndefined();
    expect(cache.size()).toBe(0);
    cache.put(req, { plan });
    cache.put({ ...req, to: { x: 2000, z: 0, level: 0 } }, { plan });
    cache.put({ ...req, to: { x: 3000, z: 0, level: 0 } }, { plan });
    expect(cache.size()).toBe(2);
    expect(cache.get({ ...req, from: { x: 11, z: 0, level: 0 } })).toBeUndefined();
    expect(createPlanCache({ graph, nearTiles: 0 }).get(req)).toBeUndefined();
    const off = createPlanCache({ graph, nearTiles: 0 });
    off.put(req, { plan });
    expect(off.get({ ...req, from: { x: 11, z: 0, level: 0 } })).toBeUndefined();
});

test('a dumped plan cache loads into a new cache with its near starts, TTL and limit, and skips bad entries', () => {
    let t = 0;
    const first = createPlanCache({ graph, ttlMs: 1000, now: () => t });
    const req = { from, to, acct };
    const plan = { cost: 50, legs: [{ kind: 'walk' as const, to }] };
    first.put(req, { plan });
    t = 500;
    first.put({ ...req, to: from }, { plan: null, reason: 'no_route' });
    expect(first.changes()).toBe(2);
    const saved = JSON.parse(JSON.stringify(first.dump()));
    expect(saved.map((e: { at: number }) => e.at)).toEqual([0, 500]);

    t = 900;
    const second = createPlanCache({ graph, ttlMs: 1000, now: () => t });
    expect(second.load([...saved, null, { key: 'k' }, { ...saved[0], key: 'x', from: { x: 1 } }, { ...saved[0], key: 'y', value: { plan: { cost: 'a', legs: [] } } }])).toBe(2);
    expect(second.changes()).toBe(0);
    expect(second.get(req)).toEqual({ plan });
    expect(second.get({ ...req, from: { x: 12, z: 0, level: 0 } })).toEqual({ plan: { cost: 52, legs: [{ kind: 'walk', to }] }, near: { from, tiles: 2 } });
    expect(second.get({ ...req, to: from })).toEqual({ plan: null, reason: 'no_route' });
    // A plan kept already is not overwritten; a plan past its TTL is not loaded.
    second.put(req, { plan: { cost: 7, legs: [] } });
    expect(second.load(saved)).toBe(0);
    expect(second.get(req)).toEqual({ plan: { cost: 7, legs: [] } });
    t = 1200;
    const third = createPlanCache({ graph, ttlMs: 1000, limit: 1, now: () => t });
    expect(third.load(saved)).toBe(1);
    expect(third.get(req)).toBeUndefined();
    expect(third.get({ ...req, to: from })).toEqual({ plan: null, reason: 'no_route' });
    expect(third.load('not a list')).toBe(0);
    // The limit holds on a load: the older plan goes. A search over budget is never kept, saved or not.
    t = 900;
    const small = createPlanCache({ graph, ttlMs: 1000, limit: 1, now: () => t });
    expect(small.load(saved)).toBe(2);
    expect(small.size()).toBe(1);
    expect(small.get({ ...req, to: from })).toEqual({ plan: null, reason: 'no_route' });
    expect(createPlanCache({ graph, now: () => t }).load([{ ...saved[1], value: { plan: null, reason: 'budget' } }])).toBe(0);
});

test('planCacheKey canonicalizes bank/held coins by trip.ts tiers and ignores non-route worn items', async () => {
    const { canonicalBankCoins, canonicalHeldCoins } = await import('../src/plan-cache');
    const { fareFloatTake, TRIP_COINS } = await import('../src/trip');
    // Verify canonicalBankCoins yields identical take & bankCoins across all fares and held coin values.
    const sampleBank = [0, 5, 500, 999, 1000, 1500, 2999, 3000, 5000, 9999, 10000, 25000, 250000];
    for (const bankCoins of sampleBank) {
        const canon = canonicalBankCoins(bankCoins);
        for (const held of [0, 10, 300, 999, 1000, 5000]) {
            const takeRaw = Math.min(bankCoins, Math.max(0, TRIP_COINS - held));
            const takeCanon = Math.min(canon, Math.max(0, TRIP_COINS - held));
            expect(takeCanon).toBe(takeRaw);
            for (const fares of [0, 10, 30, 200, 600]) {
                const bcRaw = Math.min(takeRaw, fares > 0 ? fareFloatTake(held, bankCoins, fares) : 0);
                const bcCanon = Math.min(takeCanon, fares > 0 ? fareFloatTake(held, canon, fares) : 0);
                expect(bcCanon).toBe(bcRaw);
            }
        }
    }
    // Bank coin tiers collapse within [1000..2999], [3000..9999], and [10000..inf) while keeping tier boundaries distinct.
    expect(key(acct, { coins: 1200 })).toBe(key(acct, { coins: 2500 }));
    expect(key(acct, { coins: 3000 })).toBe(key(acct, { coins: 9999 }));
    expect(key(acct, { coins: 10000 })).toBe(key(acct, { coins: 250000 }));
    expect(key(acct, { coins: 2999 })).not.toBe(key(acct, { coins: 3000 }));
    expect(key(acct, { coins: 9999 })).not.toBe(key(acct, { coins: 10000 }));
    // Held coins collapse above max(TRIP_COINS, fareSum) while keeping low coins distinct.
    expect(canonicalHeldCoins(graph, 5000)).toBe(canonicalHeldCoins(graph, 200000));
    expect(key({ ...acct, coins: 2000 })).toBe(key({ ...acct, coins: 200000 }));
    expect(key({ ...acct, coins: 99 })).not.toBe(key({ ...acct, coins: 100 }));
    // Non-route worn gear (e.g. scimitar/boots) keeps the key while route items (staffs) still differentiate it.
    expect(key({ ...acct, worn: ['rune_scimitar', 'leather_boots'] })).toBe(key(acct));
    expect(key({ ...acct, worn: ['staff_of_air', 'rune_scimitar'] })).toBe(key({ ...acct, worn: ['staff_of_air'] }));
    expect(key({ ...acct, worn: ['staff_of_air'] })).not.toBe(key(acct));
});

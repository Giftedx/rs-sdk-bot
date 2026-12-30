import { expect, test } from 'bun:test';
import type { Outcome } from '../../core/src/act';
import { FERRY_PROBE_MS, fallbackTiles, ferryProbeMs, parseWalkOptions, walkFirstReachable, walkWithFerryFallback } from '../src/logistics/walk';
import { walkWithFerryFallback as marketWalk } from '../src/market/walk';

test('every observed Heroes Guild exit can take funded crossings to the furnace bank', async () => {
    for (const [x,z] of [[2903,3510],[2904,3510],[2903,3511]]) {
        const from = {x,z,level:0};
        let boats = 0;
        const result = await walkWithFerryFallback(from, {x:2655,z:3283,level:0}, async to =>
            to.x === 2655 && !boats ? {ok:false,reason:'timeout',detail:'route-service timeout (2000 ms)',ticks:0} : {ok:true,ticks:1},
            async () => { boats++; return {ok:true,ticks:1}; }, () => 60, undefined, undefined, () => from);
        expect(result.ok).toBe(true);
        expect(boats).toBe(2);
    }
});

test('a cold Draynor to splash search can use funded ferries only at the probe origin', async () => {
    const from = {x:3092,z:3242,level:0}, to = {x:2664,z:3339,level:0};
    for (const [where, cash, detail, expected] of [
        [from,60,'route-service timeout (2000 ms)',true],
        [VARROCK,60,'route-service timeout (2000 ms)',false],
        [from,0,'route-service timeout (2000 ms)',false],
        [from,60,'walk timed out',false],
    ] as const) {
        let probe = true, boats = 0;
        const result = await walkWithFerryFallback(from, to, async () => {
            if (!probe) return { ok:true, ticks:1 };
            probe = false;
            return {ok:false, reason:'timeout', detail, ticks:0};
        }, async () => { boats++; return {ok:true,ticks:1}; }, () => cash, undefined, undefined, () => where);
        expect(result.ok).toBe(expected);
        expect(boats).toBe(expected ? 2 : 0);
    }
});

const ARDOUGNE = { x: 2619, z: 3332, level: 0 }, VARROCK = { x: 3185, z: 3436, level: 0 };
const noRoute = (t: { x: number; z: number; level: number }) => ({ ok: false, reason: 'precondition', detail: `no route to ${t.x},${t.z},${t.level}` });

test('walk options: one of ground, boat or the fallbacks of a planned walk', () => {
    expect(parseWalkOptions([])).toEqual({ ground: false, or: [], orBank: false });
    expect(parseWalkOptions(['--ground']).ground).toBe(true);
    expect(parseWalkOptions(['--boat=npc:x']).boatId).toBe('npc:x');
    expect(parseWalkOptions(['--or=3185,3436,0;3013,3355,0', '--or-bank'])).toEqual({ ground: false, or: [VARROCK, { x: 3013, z: 3355, level: 0 }], orBank: true });
    expect(parseWalkOptions(['--leave=995:20@2725,3491']).leave).toEqual({ id: 995, keep: 20, bank: { x: 2725, z: 3491, level: 0 } });
    expect(() => parseWalkOptions(['--leave=995@2725,3491'])).toThrow('bad walk leave');
    expect(() => parseWalkOptions(['--ground', '--or-bank'])).toThrow('unknown walk option');
    expect(() => parseWalkOptions(['--ground', '--ground'])).toThrow('unknown walk option');
    expect(() => parseWalkOptions(['--boat=a', '--or=1,2,0'])).toThrow('unknown walk option');
    expect(() => parseWalkOptions(['--or=1,2'])).toThrow('bad walk fallback tile');
    expect(() => parseWalkOptions(['--or=1,2,0,4'])).toThrow('bad walk fallback tile');
    expect(() => parseWalkOptions(['--fast'])).toThrow('unknown walk option');
});

test('fallback tiles: target, listed tiles, then the nearest banks on the floor, one tile a place', () => {
    const burthorpe = { x: 2821, z: 3552, level: 0 };
    const banks = [
        { x: 2809, z: 3441, level: 0 },  // Catherby
        { x: 3186, z: 3438, level: 0 },  // Varrock West again: the same place as the listed hub
        { x: 2946, z: 3368, level: 0 },  // Falador West
        { x: 3013, z: 3355, level: 0 },  // Falador East
        { x: 3092, z: 3243, level: 0 },  // Draynor
        { x: 2443, z: 3083, level: 1 },  // another floor
    ];
    expect(fallbackTiles(ARDOUGNE, [VARROCK], true, burthorpe, banks)).toEqual([ARDOUGNE, VARROCK, banks[0], banks[2], banks[3]]);
    expect(fallbackTiles(ARDOUGNE, [VARROCK], false, burthorpe, banks)).toEqual([ARDOUGNE, VARROCK]);
    expect(fallbackTiles(ARDOUGNE, [], true, null, banks)).toEqual([ARDOUGNE]);
});

test('a walk with no route to the nearest hub goes to the next tile that has one', async () => {
    const tried: string[] = [], lines: string[] = [];
    const r = await walkFirstReachable([ARDOUGNE, VARROCK], async t => { tried.push(`${t.x},${t.z}`); return t === ARDOUGNE ? noRoute(t) : { ok: true }; }, l => lines.push(l));
    expect(r.ok).toBe(true);
    expect(tried).toEqual(['2619,3332', '3185,3436']);
    expect(lines[0]).toStartWith('WALK_FALLBACK {"to":{"x":2619,"z":3332,"level":0},"detail":"no route to 2619,3332,0"');
    expect(lines[1]).toBe('WALK_FALLBACK_TARGET {"to":{"x":3185,"z":3436,"level":0},"ok":true,"tried":1}');
});

test('a walk that failed after its route was found ends there', async () => {
    const tried: string[] = [];
    const stuck = { ok: false, reason: 'precondition', detail: 'walk rejected 3 times' };
    const r = await walkFirstReachable([ARDOUGNE, VARROCK], async t => { tried.push(`${t.x},${t.z}`); return stuck; }, () => {});
    expect(r).toEqual(stuck);
    expect(tried).toEqual(['2619,3332']);
});

test('from the Kandarin box the walk east searches its own route first; Ardougne North only after no route', async () => {
    const calls: string[] = [];
    const walk = async (t: { x: number; z: number; level: number }): Promise<Outcome> => {
        calls.push(`${t.x},${t.z}`);
        return t.x === ARDOUGNE.x && t.z === ARDOUGNE.z ? { ok: false, reason: 'precondition', detail: noRoute(t).detail, ticks: 0 } : { ok: true, ticks: 5 };
    };
    const noSail = async (): Promise<Outcome> => { throw Error('no boat expected'); };
    // MeatNTwoVeg stood at 2793,3516: inside the Kandarin box, east of White Wolf Mountain. Its own route goes first.
    expect(await walkWithFerryFallback({ x: 2793, z: 3516, level: 0 }, VARROCK, walk, noSail, () => 0)).toEqual({ ok: true, ticks: 5 });
    expect(calls).toEqual(['3185,3436']);
    calls.length = 0;
    expect(await marketWalk({ x: 2859, z: 3486, level: 0 }, VARROCK, walk, noSail, () => 0)).toEqual({ ok: true, ticks: 5 });
    expect(calls).toEqual(['3185,3436']);
    // A failure of the own route that is not "no route" ends the walk there.
    const door = async (t: { x: number; z: number; level: number }): Promise<Outcome> => { calls.push(`${t.x},${t.z}`); return { ok: false, reason: 'rejected', detail: 'door', ticks: 2 }; };
    calls.length = 0;
    expect(await walkWithFerryFallback({ x: 2793, z: 3516, level: 0 }, VARROCK, door, noSail, () => 0)).toMatchObject({ ok: false, reason: 'rejected', ticks: 2 });
    expect(calls).toEqual(['3185,3436']);
    // No route east and no route to Ardougne North: the walk ends with the own-route result, searched once.
    const none = async (t: { x: number; z: number; level: number }): Promise<Outcome> => { calls.push(`${t.x},${t.z}`); return { ok: false, reason: 'precondition', detail: noRoute(t).detail, ticks: 0 }; };
    calls.length = 0;
    expect(await walkWithFerryFallback({ x: 2793, z: 3516, level: 0 }, VARROCK, none, noSail, () => 0)).toMatchObject({ ok: false, detail: noRoute(VARROCK).detail });
    expect(calls).toEqual(['3185,3436', '2619,3332']);
});

test('a direct search over its ferry-leg budget takes the ferries', async () => {
    // A direct search that ends on its budget ("no route (search over N ms) to") takes the boats when the pack
    // holds the fare, as a search that found no route does.
    const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 }, DRAYNOR = { x: 3092, z: 3243, level: 0 };
    for (const [name, fallback] of [['logistics', walkWithFerryFallback], ['market', marketWalk]] as const) {
        for (const [from, to] of [[VARROCK, ARDOUGNE], [ARDOUGNE_BANK, DRAYNOR]] as const) {
            const calls: string[] = [], sailed: string[] = [], budgets: (number | undefined)[] = [];
            let first = true;
            const walk = async (t: { x: number; z: number; level: number }, budgetMs?: number): Promise<Outcome> => {
                calls.push(`${t.x},${t.z}`);
                budgets.push(budgetMs);
                if (!first) return { ok: true, ticks: 3 };
                first = false;
                return { ok: false, reason: 'precondition', detail: `no route (search over ${budgetMs} ms) to ${t.x},${t.z},${t.level}`, ticks: 0 };
            };
            const sail = async (boat: { id: string }): Promise<Outcome> => { sailed.push(boat.id); return { ok: true, ticks: 10 }; };
            const r = await fallback(from, to, walk, sail as never, () => 100);
            expect({ name, ok: r.ok, sailed: sailed.length, last: calls.at(-1) }).toEqual({ name, ok: true, sailed: 2, last: `${to.x},${to.z}` });
            // The direct search is a short probe for a teleport route, not the full ferry-leg budget.
            expect({ name, probe: budgets[0] }).toEqual({ name, probe: FERRY_PROBE_MS });
        }
    }
});

test('an account with a law rune or teleport jewellery in the pack or the bank probes for the leg budget', async () => {
    expect(ferryProbeMs([], undefined)).toBe(FERRY_PROBE_MS);
    expect(ferryProbeMs(['coins', 'airrune'], { grimy_guam: 20, lawrune: 0 })).toBe(FERRY_PROBE_MS);
    const long = ferryProbeMs([], { airrune: 5, lawrune: 1 });
    expect(long).toBeGreaterThan(FERRY_PROBE_MS);
    expect(ferryProbeMs(['lawrune'], undefined)).toBe(long);
    expect(ferryProbeMs([], { ring_of_dueling_8: 1 })).toBe(long);
    // Draynor bank to the Ardougne fence: the direct search gets the probe budget the caller names.
    const DRAYNOR = { x: 3092, z: 3243, level: 0 }, FENCE = { x: 2664, z: 3339, level: 0 };
    for (const fallback of [walkWithFerryFallback, marketWalk]) {
        const budgets: (number | undefined)[] = [];
        const walk = async (_t: { x: number; z: number; level: number }, budgetMs?: number): Promise<Outcome> => { budgets.push(budgetMs); return { ok: true, ticks: 120 }; };
        expect(await fallback(DRAYNOR, FENCE, walk, (async () => ({ ok: true, ticks: 0 })) as never, () => 100, undefined, long)).toEqual({ ok: true, ticks: 120 });
        expect(budgets).toEqual([long]);
    }
});

test('after the fare bank moves the account west, the boats start from where it stands, not back east', async () => {
    // plan-66 row: from Al Kharid with no coins, the fare bank is Draynor; the probe from Draynor to the fence ran over
    // its budget and the walk went Draynor -> Lumbridge -> Draynor before Port Sarim.
    const AL_KHARID = { x: 3269, z: 3166, level: 0 }, DRAYNOR = { x: 3092, z: 3243, level: 0 }, FENCE = { x: 2664, z: 3339, level: 0 };
    for (const [name, fallback] of [['logistics', walkWithFerryFallback], ['market', marketWalk]] as const) {
        let at = AL_KHARID, coins = 0, probed = false;
        const calls: string[] = [];
        const walk = async (t: { x: number; z: number; level: number }, budgetMs?: number): Promise<Outcome> => {
            calls.push(`${t.x},${t.z}`);
            if (t === FENCE && !probed) {
                probed = true;
                return { ok: false, reason: 'precondition', detail: `no route (search over ${budgetMs} ms) to ${t.x},${t.z},${t.level}`, ticks: 0 };
            }
            at = t;
            return { ok: true, ticks: 1 };
        };
        const stageFare = async (need: number): Promise<Outcome> => { calls.push(`fare ${need}`); at = DRAYNOR; coins = need; return { ok: true, ticks: 1 }; };
        const sail = async (boat: { to: { x: number; z: number; level: number } }): Promise<Outcome> => { at = boat.to; return { ok: true, ticks: 1 }; };
        const r = await fallback(AL_KHARID, FENCE, walk, sail as never, () => coins, stageFare, FERRY_PROBE_MS, () => at);
        expect({ name, ok: r.ok }).toEqual({ name, ok: true });
        expect({ name, calls: calls.slice(0, 3) }).toEqual({ name, calls: ['fare 70', '2664,3339', '3028,3216'] });
        expect({ name, east: calls.includes('3222,3218') }).toEqual({ name, east: false });
    }
});

test('with no route to any tile the walk reports the last no route', async () => {
    const r = await walkFirstReachable([ARDOUGNE, VARROCK], async t => noRoute(t), () => {});
    expect(r).toEqual(noRoute(VARROCK));
});

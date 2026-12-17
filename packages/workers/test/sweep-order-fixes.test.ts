import { expect, test } from 'bun:test';
import { countItems, hopRouteLength, hopsTo, plannedWalkFirst, presetFor, wornKitPlan } from '../src/quest/sweep-plan';
import { needs } from '../src/quest/sweep-needs';
import { HAUNTED_CASTS, hauntedMineCastRunes, horrorChaosCoins, resolveHorrorCastRunes } from '../src/quest/sweep';

const T = (x: number, z: number) => ({ x, z, level: 0 });

test('Regicide accepts both prepped and raw supplies for its two bridge crossings', () => {
    const base = needs(presetFor('regicide'), false, 'regicide');
    const plan = (pack: number, bank: number) => {
        const { need } = wornKitPlan('regicide', base, [{ id: 2532, count: pack }], [{ id: 2532, count: bank }], []);
        return [need.get(884), need.get(2532)];
    };
    expect(plan(0, 0)).toEqual([2, undefined]);
    expect(plan(0, 1)).toEqual([1, 1]);
    expect(plan(1, 3)).toEqual([undefined, 2]);
    expect(plan(0, 0)).toEqual([2, undefined]);
});

test('Prince Ali carries enough for a full dialogue after two interrupted first handoffs', () => {
    expect(countItems(presetFor('prince').inventory ?? [], 1917)).toBe(5);
});

test('a long walk follows its route plan when the plan is shorter than the bank-hub walk', () => {
    // plan-11 QUEST_SWEEP_HOP: Varrock palace range -> Edgeville Bank -> Falador castle.
    const from = T(3221, 3496), to = T(2978, 3342);
    const hops = hopsTo(from, to);
    expect(hops.map((h) => `${h.x},${h.z}`)).toEqual(['3094,3491']);
    expect(hopRouteLength(from, to, hops)).toBe(276);
    // A 260-tile plan is shorter than the 276-tile bank-hub walk; a 280-tile plan is not.
    expect(plannedWalkFirst(260, false, from, to, hops)).toBe(true);
    expect(plannedWalkFirst(280, false, from, to, hops)).toBe(false);
    // Under MAX_HOP there are no hops, and the straight-line rule stands.
    const near = T(3100, 3400);
    expect(hopsTo(near, to)).toEqual([]);
    expect(plannedWalkFirst(122, false, near, to, [])).toBe(false);
    expect(plannedWalkFirst(100, false, near, to, [])).toBe(true);
    expect(plannedWalkFirst(999, true, from, to, hops)).toBe(true);
});

test('Horror from the Deep switches to chaos runes when every death rune seller is drained', () => {
    // plan-45: 31 death runes owned of 40, Betty, the Magic Guild and Aubury at 0 death; 5,368 coins, Magic 69.
    const out = resolveHorrorCastRunes(new Map([[560, 40], [556, 200]]), [{ id: 560, count: 31 }], 69, {
        liveServer: true,
        reserveDeaths: 25,
        emptyShops: new Set([560]),
        coins: 5368,
    });
    expect(out.has(560)).toBe(false);
    expect(out.get(562)).toBe(50);
    // 50 chaos at the shopPlan budget: 3 x 15 x 50 + 100.
    expect(horrorChaosCoins(50)).toBe(2350);
    // Under that budget the cast rune is mind.
    const poor = resolveHorrorCastRunes(new Map([[560, 40], [556, 200]]), [{ id: 560, count: 31 }], 69, {
        liveServer: true,
        reserveDeaths: 25,
        emptyShops: new Set([560]),
        coins: 2000,
    });
    expect(poor.get(558)).toBe(80);
});

test('Haunted Mine stages 40 Fire Wave casts and 50 Fire Blast casts', () => {
    const owned = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // 40 blood runes owned at Magic 75: the preset's 40, with 200 air.
    expect(hauntedMineCastRunes(40, 75, owned({ 565: 40 }), 0)).toEqual({ rune: 565, count: 40, air: 200 });
    // Death runes: 50 casts (live Fire Blast spent 29 of 60, plan-32), 4 air a cast.
    expect(hauntedMineCastRunes(40, 69, owned({}), 11250)).toEqual({ rune: 560, count: 50, air: 200 });
    expect(hauntedMineCastRunes(40, 99, owned({ 560: 70, 556: 260 }), 0)).toEqual({ rune: 560, count: 65, air: 260 });
    // Under the death rune budget and none owned: chaos.
    expect(hauntedMineCastRunes(40, 69, owned({ 560: 49 }), 11249)).toEqual({ rune: 562, count: 75, air: 225 });
    expect(hauntedMineCastRunes(40, 20, owned({}), 0)).toEqual({ rune: 558, count: 100, air: 200 });
    // The death floor keeps the live margin: 29 casts used, 50 staged.
    expect(HAUNTED_CASTS[560]!.casts).toBeGreaterThan(29 * 1.5);
});

test('Haunted Mine buys a cast rune only from a shelf that can supply it', () => {
    const owned = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // IronKilt: Magic 99, about 49k coins, 24 death and 31 chaos runes, no blood. The guild's blood shelf and every
    // death shelf in reach are camped: chaos, which the guild stocks, in place of a logged-out wait for blood.
    const ironKilt = owned({ 560: 24, 562: 31, 556: 100 });
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000).rune).toBe(565);
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000, (id) => id === 565 || id === 560)).toEqual({ rune: 562, count: 75, air: 225 });
    // Blood with no shelf, death in stock: Fire Blast.
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000, (id) => id === 565).rune).toBe(560);
    // Owned runes need no shelf.
    expect(hauntedMineCastRunes(40, 99, owned({ 565: 40 }), 0, () => true)).toEqual({ rune: 565, count: 40, air: 200 });
});

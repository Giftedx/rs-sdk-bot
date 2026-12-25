import { expect, test } from 'bun:test';
import { backTileWatched, ballShouldAttack, planSneak, SNEAK_LATE_TICKS, sneakTarget, witchExposed, witchNeverSees, witchRange, witchXAfter } from './quest-ball';
import { canUseMeleeProtectFlick, meleeFlickDue, meleeProtectPrayerOps } from '../../packages/core/src/prayer-guard';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';

test('the witch walks 1 tile a tick and turns at each end of her row with no stop', () => {
    // Route chain 50237482484 seed 7: 2929 at tick 8360 going east, 2930 at 8361, 2929 at 8362, 2917 at 8374.
    expect(witchXAfter(2929, 1, 1)).toBe(2930);
    expect(witchXAfter(2929, 1, 2)).toBe(2929);
    expect(witchXAfter(2929, 1, 14)).toBe(2917);
    // 2911 at 8394 going east, 2927 at 8410, 2926 at 8417 (she turned at 2930 out of view).
    expect(witchXAfter(2911, 1, 16)).toBe(2927);
    expect(witchXAfter(2911, 1, 23)).toBe(2926);
    expect(witchXAfter(2905, -1, 1)).toBe(2904);
    expect(witchXAfter(2905, -1, 2)).toBe(2905);
    expect(witchXAfter(2917, -1, 52)).toBe(2917);
});

test('a known direction gives the witch x at k ticks', () => {
    // Without a direction: every x she can reach either way by k + 1; not seen: her whole row.
    expect(witchRange(2917, 0, 4)).toEqual([2912, 2922]);
    expect(witchRange(undefined, 0, 4)).toEqual([2904, 2930]);
    expect(witchRange(2917, 1, 4)).toEqual([2921, 2921]);
    expect(witchRange(2917, -1, 4)).toEqual([2913, 2913]);
    // Across a turn at the east end: 2930 at k = 2, 2929 at k = 3.
    expect(witchRange(2928, 1, 3)).toEqual([2929, 2929]);
});

test('sneakTarget runs while the plan moves 2 tiles a tick, then takes one last step of 1', () => {
    expect(sneakTarget([3, 5, 7, 8, 8, 10])).toBe(8);
    expect(sneakTarget([3, 3, 5])).toBe(3);
    expect(sneakTarget([3, 4, 6])).toBe(4);
});

test('the sneak goes behind the witch instead of waiting for her to pass (route chain 50250737461 seed 9, t8264-8290)', () => {
    // The 'to shed' path: 2912,3467, east along z 3466 to 2933, south to the shed door tile 2933,3463.
    const path: [number, number][] = [[2912, 3467]];
    for (let x = 2912; x <= 2933; x++) path.push([x, 3466]);
    path.push([2933, 3465], [2933, 3464], [2933, 3463]);
    const at = path.findIndex(([x, z]) => x === 2921 && z === 3466);
    // At t8264 the bot stood on 2921,3466 with the witch on 2925 going east (2924 at t8263). It waited there until
    // t8281 and stood on the door tile at t8289.
    const plan = planSneak(path, at, k => witchRange(2925, 1, k))!;
    // The witch's x as recorded from t8264; out of view from t8286.
    const seen = [2925, 2926, 2927, 2928, 2929, 2930, 2929, 2928, 2927, 2926, 2925, 2924, 2923, 2922, 2921, 2920, 2919, 2918, 2917, 2916, 2915, 2914];
    // No planned tile is one that the witch at her recorded x catches.
    expect(plan.filter((i, k) => seen[k] !== undefined && witchExposed(path[i]!, seen[k]!))).toEqual([]);
    // It follows her east 4 tiles behind (2922-2924), waits on the hedge at 2928 while she turns, passes 2930 when she
    // is back on 2926, and stands on the door tile at t8276: 13 t sooner than the bot did.
    expect(plan.map(i => path[i]![0])).toEqual([2921, 2922, 2923, 2924, 2926, 2928, 2928, 2928, 2928, 2930, 2932, 2933, 2933]);
    expect(8264 + plan.length - 1).toBe(8276);
    // With her x unknown, only cover tiles are safe: no way out of 2921.
    expect(planSneak(path, at, () => [2904, 2930])).toBeNull();
});

test('the sneak crosses the south corridor ahead of the witch when her walk allows it (route chain 50255275659 seed 9, t804-817)', () => {
    // The 'to fountain' path: south along x 2901, east along z 3460 to 2933, north to 3466, west to 2912, the fountain tile.
    const path: [number, number][] = [];
    const run = (x0: number, z0: number, x1: number, z1: number) => {
        const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
        for (let i = path.length ? 1 : 0; i <= n; i++) path.push([x0 + Math.sign(x1 - x0) * i, z0 + Math.sign(z1 - z0) * i]);
    };
    run(2901, 3465, 2901, 3460); run(2901, 3460, 2933, 3460); run(2933, 3460, 2933, 3466); run(2933, 3466, 2912, 3466);
    path.push([2912, 3467]);
    const at = path.findIndex(([x, z]) => x === 2908 && z === 3460);
    // At t804 the bot stood on 2908,3460 with the witch on 2920 going west (2921 at t803). With a margin of one tick it
    // stopped on the hedge at 2909 and waited until t816, for her to pass.
    const plan = planSneak(path, at, k => witchRange(2920, -1, k))!;
    const seen = [2920, 2919, 2918, 2917, 2916, 2915];
    expect(plan.filter((i, k) => seen[k] !== undefined && witchExposed(path[i]!, seen[k]!))).toEqual([]);
    // 2910 at t805, 2912 at t806, then 2913 and the hedge at 2915 before she is within 3 tiles.
    expect(plan.slice(0, 5).map(i => path[i]![0])).toEqual([2908, 2910, 2912, 2913, 2915]);
});

test('with the late margin, a walk that lands a tick late still keeps every tile safe (route chain 50255275659 seed 9, t804)', () => {
    // The 'to fountain' path from 2908,3460 with the witch on 2920 going west, as in the test above.
    const path: [number, number][] = [];
    const run = (x0: number, z0: number, x1: number, z1: number) => {
        const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
        for (let i = path.length ? 1 : 0; i <= n; i++) path.push([x0 + Math.sign(x1 - x0) * i, z0 + Math.sign(z1 - z0) * i]);
    };
    run(2901, 3465, 2901, 3460); run(2901, 3460, 2933, 3460); run(2933, 3460, 2933, 3466); run(2933, 3466, 2912, 3466);
    path.push([2912, 3467]);
    const at = path.findIndex(([x, z]) => x === 2908 && z === 3460);
    const range = (k: number) => witchRange(2920, -1, k);
    // Tiles the witch on her true walk catches: on time, and with the first walk a tick late (each tile a tick later).
    const caught = (plan: number[], shift: number) => [...Array(shift).fill(plan[0]!), ...plan]
        .filter((i, k) => witchExposed(path[i]!, witchXAfter(2920, -1, k))).length;
    const tight = planSneak(path, at, range)!;
    expect([caught(tight, 0), caught(tight, 1)]).toEqual([0, 1]);
    const late = planSneak(path, at, range, 120, SNEAK_LATE_TICKS)!;
    expect([caught(late, 0), caught(late, 1)]).toEqual([0, 0]);
    // It waits on the hedge at 2909 for her to pass: 11 ticks more than the plan without the margin.
    expect([tight.length - 1, late.length - 1]).toEqual([36, 47]);
});

test('a stop in the garden goes to the next tile that the witch never sees', () => {
    // Behind a hedge on both sides of her pen, on her own row, and in the court of the fountain.
    const hidden: [number, number][] = [[2901, 3463], [2903, 3460], [2908, 3460], [2916, 3460], [2924, 3460], [2930, 3460], [2933, 3463], [2927, 3466], [2920, 3466], [2912, 3466], [2912, 3467]];
    const seen: [number, number][] = [[2901, 3465], [2901, 3460], [2905, 3460], [2912, 3460], [2920, 3460], [2927, 3460], [2933, 3460], [2933, 3466], [2930, 3466], [2924, 3466], [2917, 3466]];
    expect(hidden.filter(t => !witchNeverSees(t))).toEqual([]);
    expect(seen.filter(t => witchNeverSees(t))).toEqual([]);
    // From 2911,3460 with the witch on 2920 going west, the run reaches the hedge at 2915 before she is within 3 tiles.
    const path: [number, number][] = [];
    for (let x = 2901; x <= 2933; x++) path.push([x, 3460]);
    const from = path.findIndex(([x]) => x === 2911), rest = path.findIndex((t, i) => i >= from && witchNeverSees(t));
    expect(path[rest]).toEqual([2915, 3460]);
    const plan = planSneak(path.slice(0, rest + 1), from, k => witchRange(2920, -1, k), 120, SNEAK_LATE_TICKS)!;
    expect(plan.at(-1)).toBe(rest);
    expect(plan.filter((i, k) => witchExposed(path[i]!, witchXAfter(2920, -1, k)))).toEqual([]);
    // On the tile the plan is over: the run stands still there.
    expect(planSneak(path.slice(0, rest + 1), rest, k => witchRange(2920, -1, k))).toEqual([rest]);
});

test('the back door click waits while the witch can be on 2904 when the player stands inside the back door', () => {
    // Clicked on state t, on the back door tile on t + 2, off it on t + 3 (t + 4 with a late walk). On 2907 going west she is
    // on 2904 on t + 3: the click waits.
    expect(backTileWatched(2907, -1, 0)).toBe(true);
    expect(backTileWatched(2906, -1, 0)).toBe(true);
    expect(backTileWatched(2908, -1, 0)).toBe(true);
    // On 2909 going west she reaches 2904 on t + 5, after the player has left the tile; going east she never does.
    expect(backTileWatched(2909, -1, 0)).toBe(false);
    expect(backTileWatched(2905, 1, 0)).toBe(false);
    // Seen 2 ticks ago on 2909 going west: on 2904 5 ticks after that, which is t + 3 from now. Seen 2 ticks ago on 2911:
    // on 2904 on t + 5 from now.
    expect(backTileWatched(2909, -1, 2)).toBe(true);
    expect(backTileWatched(2911, -1, 2)).toBe(false);
    // Recorded entries (route chain 50268358759): seed 7 clicked with her on 2908 going east, seed 9 on 2913 going east.
    expect(backTileWatched(2908, 1, 0)).toBe(false);
    expect(backTileWatched(2913, 1, 0)).toBe(false);
});

test('Witchs House melee flick helpers keep <=4 toggles/tick, require Prayer >= 43, and preserve PFM', () => {
    const offence = demonOffencePrayers(47);
    expect(offence).toEqual([10, 11]);
    expect(canUseMeleeProtectFlick(42, offence, 42)).toBe(false);
    expect(canUseMeleeProtectFlick(47, offence, 4)).toBe(false);
    expect(canUseMeleeProtectFlick(47, offence, 5)).toBe(true);
    const flick = meleeProtectPrayerOps({
        protectOn: true,
        activeOffence: offence,
        offence,
        points: 47,
        needFlick: meleeFlickDue(3, 10, 13),
    });
    expect(flick.flicked).toBe(true);
    expect(flick.toggles.length).toBeLessThanOrEqual(4);
    expect(flick.toggles[flick.toggles.length - 1]).toBe(14);
    expect(ballShouldAttack(false, true, true, false, false)).toBe(true);
    expect(ballShouldAttack(true, true, false, true, true)).toBe(false);
    expect(ballShouldAttack(false, false, true, false, true)).toBe(false);
    expect(ballShouldAttack(false, false, false, true, false)).toBe(true);
});

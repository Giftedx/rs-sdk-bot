import { describe, expect, test } from 'bun:test';
import { ironmanGroundRules, OwnGroundPiles } from '../src/ironman-ground';

const FEATHER = 314;

describe('own ground piles for an Iron Man account', () => {
    test('a pile on the kill tile inside the window is the account\'s own', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 12);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(true);
    });

    test('a generic kill and its two-item batch cannot claim a third same-tick arrival', () => {
        const t = new OwnGroundPiles();
        const herb = { id: 199, x: 3230, z: 3299 };
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.expectArea({ minX: 3230, maxX: 3230, minZ: 3299, maxZ: 3299 }, 11, [199], 0, 2);
        t.observe([herb, herb], 11);
        expect(t.isOwn(herb)).toBe(true);
        t.observe([herb, herb, herb], 11);
        expect(t.isOwn(herb)).toBe(false);
    });

    test('a pile that turns public on another tile is foreign', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3231, z: 3299 }], 11);
        expect(t.isOwn({ id: FEATHER, x: 3231, z: 3299 })).toBe(false);
    });

    test('a pile already visible on the first read is foreign', () => {
        const t = new OwnGroundPiles();
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 11);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(false);
    });

    test('a pile after the window is foreign', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([], 22);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 23);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(false);
    });

    test('a second pile of the item on the own tile makes the tile foreign, because a pickup takes the first pile', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 11);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }, { id: FEATHER, x: 3230, z: 3299 }], 30);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(false);
    });

    test('one kill names one pile of each item: two new feather piles at once are not both own', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }, { id: FEATHER, x: 3230, z: 3299 }], 11);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(false);
    });

    test('a taken own pile clears the tile, so a later foreign pile there is foreign', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 11);
        t.observe([], 13);
        t.observe([{ id: FEATHER, x: 3230, z: 3299 }], 40);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(false);
    });

    test('a drop limited to some ids does not claim other items', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectDrop(3230, 3299, 10, [FEATHER]);
        t.observe([{ id: 526, x: 3230, z: 3299 }, { id: FEATHER, x: 3230, z: 3299 }], 11);
        expect(t.isOwn({ id: FEATHER, x: 3230, z: 3299 })).toBe(true);
        expect(t.isOwn({ id: 526, x: 3230, z: 3299 })).toBe(false);
    });

    test('an area kill names one pile per tile, inside the area only', () => {
        const t = new OwnGroundPiles();
        t.observe([], 10);
        t.expectArea({ minX: 3000, maxX: 3001, minZ: 3000, maxZ: 3001 }, 10);
        t.observe([{ id: 536, x: 3001, z: 3001 }, { id: 536, x: 3002, z: 3001 }], 13);
        expect(t.isOwn({ id: 536, x: 3001, z: 3001 })).toBe(true);
        expect(t.isOwn({ id: 536, x: 3002, z: 3001 })).toBe(false);
    });

    test('expectFiredAmmo permits a second private stack onto an already-own tile while blocking foreign, revealed, or dual same-tick arrivals', () => {
        const ARROW = 884;
        const area = { minX: 2898, maxX: 2903, minZ: 9803, maxZ: 9808 };
        const p = { id: ARROW, x: 2899, z: 9804 };

        // Own stack #1 -> revealed publicly on server -> own stack #2 arrives on a later tick.
        const t = new OwnGroundPiles();
        t.observe([], 100);
        t.expectFiredAmmo(area, 100, ARROW);
        t.observe([p], 103);
        expect(t.isOwn(p)).toBe(true);
        t.expectFiredAmmo(area, 200, ARROW);
        t.observe([p, p], 204);
        expect(t.isOwn(p)).toBe(true);
        // Picking up stack #1 leaves stack #2 own; unrelated item on the same tile stays foreign.
        t.observe([p, { id: 536, x: 2899, z: 9804 }], 205);
        expect(t.isOwn(p)).toBe(true);
        expect(t.isOwn({ id: 536, x: 2899, z: 9804 })).toBe(false);

        // Two piles arriving in the same tick are never both claimed by fired ammo.
        const dual = new OwnGroundPiles();
        dual.observe([], 100);
        dual.expectFiredAmmo(area, 100, ARROW);
        dual.observe([p, p], 103);
        expect(dual.isOwn(p)).toBe(false);

        // Pre-existing foreign pile stays foreign even when a fired arrow lands atop it.
        const foreign = new OwnGroundPiles();
        foreign.observe([p], 100);
        foreign.expectFiredAmmo(area, 101, ARROW);
        foreign.observe([p, p], 103);
        expect(foreign.isOwn(p)).toBe(false);

        // ObjReveal on the own arrow tile poisons it immediately.
        const rev = new OwnGroundPiles();
        rev.observe([], 100);
        rev.expectFiredAmmo(area, 100, ARROW);
        rev.observe([p], 103);
        rev.expectFiredAmmo(area, 150, ARROW);
        rev.markRevealed(p.x, p.z, p.id, 152);
        rev.observe([p, p], 152);
        expect(rev.isOwn(p)).toBe(false);
    });

    test('a second own kill or drop atop an already-own pile keeps both piles own while blocking foreign, revealed, or extra piles', () => {
        const amulet = { id: 1499, x: 2134, z: 4555 };
        const area = { minX: 2134, maxX: 2135, minZ: 4555, maxZ: 4556 };

        // Own kill #1 -> pile #1 -> own kill #2 -> pile #2: both piles are ours.
        const t = new OwnGroundPiles();
        t.observe([], 100);
        t.expectArea(area, 100);
        t.observe([amulet], 103);
        expect(t.isOwn(amulet)).toBe(true);
        t.expectArea(area, 214);
        t.observe([amulet, amulet], 217);
        expect(t.isOwn(amulet)).toBe(true);
        expect(t.pilesAt(amulet)).toBe(2);
        // Taking pile #1 leaves pile #2 own; an unexplained 3rd pile poisons the tile.
        t.observe([amulet], 218);
        expect(t.isOwn(amulet)).toBe(true);
        t.observe([amulet, amulet], 219);
        expect(t.isOwn(amulet)).toBe(false);

        // Two new piles arriving at once on kill #2 (1 expected, 2 arrived) poisons the tile.
        const extra = new OwnGroundPiles();
        extra.observe([], 100);
        extra.expectArea(area, 100);
        extra.observe([amulet], 103);
        extra.expectArea(area, 214);
        extra.observe([amulet, amulet, amulet], 217);
        expect(extra.isOwn(amulet)).toBe(false);

        // A pre-existing foreign pile is never turned own by a later kill atop it.
        const foreign = new OwnGroundPiles();
        foreign.observe([amulet], 100);
        foreign.expectArea(area, 214);
        foreign.observe([amulet, amulet], 217);
        expect(foreign.isOwn(amulet)).toBe(false);

        // ObjReveal before or after kill #2 poisons the tile.
        const revBefore = new OwnGroundPiles();
        revBefore.observe([], 100);
        revBefore.expectArea(area, 100);
        revBefore.observe([amulet], 103);
        revBefore.markRevealed(amulet.x, amulet.z, amulet.id, 150);
        revBefore.expectArea(area, 214);
        revBefore.observe([amulet, amulet], 217);
        expect(revBefore.isOwn(amulet)).toBe(false);

        const revAfter = new OwnGroundPiles();
        revAfter.observe([], 100);
        revAfter.expectArea(area, 100);
        revAfter.observe([amulet], 103);
        revAfter.expectArea(area, 214);
        revAfter.markRevealed(amulet.x, amulet.z, amulet.id, 215);
        revAfter.observe([amulet, amulet], 217);
        expect(revAfter.isOwn(amulet)).toBe(false);

        // Picking up pile #1 before kill #2 drops cannot let a second unexplained pile reuse kill #2's expectation.
        const cleared = new OwnGroundPiles();
        cleared.observe([], 100);
        cleared.expectArea(area, 100);
        cleared.observe([amulet], 103);
        cleared.expectArea(area, 214);
        cleared.observe([], 215);
        cleared.observe([amulet], 217);
        expect(cleared.isOwn(amulet)).toBe(true);
        cleared.observe([amulet, amulet], 218);
        expect(cleared.isOwn(amulet)).toBe(false);
    });

    test('the rules are on for Iron Man route stages only', () => {
        expect(ironmanGroundRules({ IRONMAN_LIVE_STAGE: '1' })).toBe(true);
        expect(ironmanGroundRules({ IRONMAN_ELIGIBLE: '1' })).toBe(true);
        expect(ironmanGroundRules({})).toBe(false);
    });
});

test('the guards are on for every Iron Man route stage, also of a legacy account', () => {
    expect(ironmanGroundRules({ IRONMAN_LIVE_STAGE: '1' })).toBe(true);
    expect(ironmanGroundRules({ IRONMAN_LIVE_STAGE: '1', IRONMAN_LEGACY: '1' })).toBe(true);
    expect(ironmanGroundRules({ IRONMAN_ELIGIBLE: '1', IRONMAN_LEGACY: '1' })).toBe(true);
    expect(ironmanGroundRules({})).toBe(false);
});

test('OwnGroundPiles unchanged-pile fast path still expires expectations, parked entries, and reveal marks, and resets on clear()', () => {
    const t = new OwnGroundPiles();
    const a = { id: 526, x: 3200, z: 3200 };
    const b = { id: 314, x: 3201, z: 3200 };
    // Initial read marks a as foreign.
    t.observe([a], 10, { x: 3200, z: 3200 });
    expect(t.isOwn(a)).toBe(false);
    // Expectation opens, then expires while piles remain unchanged.
    t.expectDrop(3201, 3200, 10, [314], 5);
    for (let tick = 11; tick <= 16; tick++) t.observe([a], tick, { x: 3200, z: 3200 });
    // After expiry, b arriving must be foreign.
    t.observe([a, b], 17, { x: 3200, z: 3200 });
    expect(t.isOwn(b)).toBe(false);
    expect(t.pilesAt(b)).toBe(1);

    // Unchanged piles after markRevealed keep pile foreign and expire stale reveal mark after REVEAL_MARK_TICKS when absent.
    t.expectDrop(3202, 3200, 20, [995], 5);
    const c = { id: 995, x: 3202, z: 3200 };
    t.observe([a, b, c], 21, { x: 3200, z: 3200 });
    expect(t.isOwn(c)).toBe(true);
    t.markRevealed(c.x, c.z, c.id, 22);
    t.observe([a, b, c], 22, { x: 3200, z: 3200 });
    expect(t.isOwn(c)).toBe(false);
    expect(t.isRevealed(c)).toBe(true);

    // Walk out of view so an own pile parks, then expire parked while piles stay unchanged.
    t.expectDrop(3203, 3200, 30, [536], 10);
    const d = { id: 536, x: 3203, z: 3200 };
    t.observe([a, d], 31, { x: 3203, z: 3200 });
    expect(t.isOwn(d)).toBe(true);
    t.observe([a], 32, { x: 3250, z: 3200 }); // parks d until tick 40
    t.observe([a], 41, { x: 3250, z: 3200 }); // unchanged piles, parked expires
    t.observe([a, d], 42, { x: 3203, z: 3200 }); // returns after expiry -> foreign
    expect(t.isOwn(d)).toBe(false);

    // clear() resets unchanged-pile snapshot so an identical pile list re-initializes cleanly.
    t.clear();
    t.observe([], 50, { x: 3200, z: 3200 });
    t.expectDrop(3200, 3200, 50, [526], 5);
    t.observe([a], 51, { x: 3200, z: 3200 });
    expect(t.isOwn(a)).toBe(true);
});

test('the ashes of an own fire stay the account\'s own when it steps to 16 tiles and back', () => {
    const t = new OwnGroundPiles(), ashes = { id: 592, x: 3198, z: 3275 };
    t.observe([], 0, { x: 3198, z: 3275 });
    t.expectDrop(ashes.x, ashes.z, 0, [ashes.id], 300);
    t.observe([ashes], 130, { x: 3200, z: 3265 });
    t.observe([], 133, { x: 3204, z: 3259 });
    t.observe([ashes], 135, { x: 3204, z: 3260 });
    expect(t.isOwn(ashes)).toBe(true);
    // At 15 tiles the pile would still show: it is gone, and the next one is not the account's own.
    t.observe([], 137, { x: 3204, z: 3260 });
    t.observe([ashes], 139, { x: 3204, z: 3260 });
    expect(t.isOwn(ashes)).toBe(false);
});

test('OwnGroundPiles matches reference map implementation across 500 randomized ticks with unchanged stretches', () => {
    const fast = new OwnGroundPiles();
    let seen = new Map<string, number>();
    const own = new Map<string, number>();
    const foreign = new Set<string>();
    let expects: { minX: number; maxX: number; minZ: number; maxZ: number; from: number; until: number; ids?: Set<number>; piles: number; taken: Map<string, number>; baseOwn?: Map<string, number>; additive?: boolean }[] = [];
    const ownUntil = new Map<string, number>();
    const parked = new Map<string, { count: number; until: number }>();
    const revealed = new Map<string, number>();
    const keyOf = (x: number, z: number, id: number) => `${x},${z},${id}`;
    const refObserve = (piles: readonly { id: number; x: number; z: number }[], tick: number, at?: { x: number; z: number }) => {
        expects = expects.filter(e => tick <= e.until);
        for (const [k, p] of parked) if (tick > p.until) parked.delete(k);
        for (const [k, sAt] of revealed) if (tick - sAt > 1000 && !seen.has(k)) { revealed.delete(k); foreign.delete(k); }
        const now = new Map<string, number>();
        for (const p of piles) { const k = keyOf(p.x, p.z, p.id); now.set(k, (now.get(k) ?? 0) + 1); }
        for (const [k, n] of now) {
            const before = seen.get(k) ?? 0;
            if (n <= before) continue;
            const [x, z, id] = k.split(',').map(Number) as [number, number, number];
            if (revealed.has(k)) { parked.delete(k); foreign.add(k); continue; }
            const back = parked.get(k);
            if (back && before === 0 && n <= back.count) { parked.delete(k); own.set(k, n); ownUntil.set(k, back.until); continue; }
            parked.delete(k);
            const allOwn = !foreign.has(k) && (own.get(k) ?? 0) === before;
            const singleNew = n - before === 1;
            let addUsed = false;
            for (let i = before; i < n; i++) {
                const e = expects.find(c => x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && tick >= c.from
                    && (!c.ids || c.ids.has(id)) && (c.additive ? (allOwn && singleNew && !addUsed) : (i < (allOwn ? (c.baseOwn?.get(k) ?? 0) + c.piles : c.piles) && (c.taken.get(k) ?? 0) < c.piles)));
                if (e) {
                    if (e.additive) addUsed = true;
                    else e.taken.set(k, (e.taken.get(k) ?? 0) + 1);
                    own.set(k, (own.get(k) ?? 0) + 1);
                    ownUntil.set(k, Math.max(ownUntil.get(k) ?? 0, e.until));
                } else foreign.add(k);
            }
        }
        for (const [k, before] of seen) {
            const n = now.get(k) ?? 0;
            if (n >= before) continue;
            if (n === 0) {
                const [x, z] = k.split(',').map(Number) as [number, number];
                const away = !!at && Math.max(Math.abs(at.x - x), Math.abs(at.z - z)) > 16;
                const ow = own.get(k) ?? 0;
                if (away && ow > 0 && ow >= before && !foreign.has(k)) parked.set(k, { count: ow, until: ownUntil.get(k) ?? tick });
                own.delete(k); ownUntil.delete(k); foreign.delete(k); revealed.delete(k);
            } else if (own.has(k) && !foreign.has(k)) own.set(k, Math.min(own.get(k)!, n));
        }
        seen = now;
    };

    let rng = 0x1234abcd;
    const next = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng; };
    const candidates = [
        { id: 526, x: 3200, z: 3200 },
        { id: 884, x: 3201, z: 3200 },
        { id: 995, x: 3202, z: 3201 },
        { id: 314, x: 3200, z: 3202 },
    ];
    let piles: { id: number; x: number; z: number }[] = [candidates[0]!];
    for (let tick = 1; tick <= 500; tick++) {
        const r = next() % 20;
        const c = candidates[next() % candidates.length]!;
        if (r === 0) {
            fast.expectDrop(c.x, c.z, tick, [c.id], 6);
            const k = keyOf(c.x, c.z, c.id);
            const ow = own.get(k) ?? 0;
            const baseOwn = ow > 0 && !foreign.has(k) && ow === (seen.get(k) ?? 0) ? new Map([[k, ow]]) : undefined;
            expects.push({ minX: c.x, maxX: c.x, minZ: c.z, maxZ: c.z, from: tick, until: tick + 6, ids: new Set([c.id]), piles: 1, taken: new Map(), baseOwn });
        } else if (r === 1) {
            fast.expectFiredAmmo({ minX: c.x, maxX: c.x, minZ: c.z, maxZ: c.z }, tick, c.id, 6);
            const ex = expects.find(e => e.additive && e.minX === c.x && e.maxX === c.x && e.minZ === c.z && e.maxZ === c.z && e.ids?.size === 1 && e.ids.has(c.id));
            if (ex) { ex.from = Math.min(ex.from, tick); ex.until = Math.max(ex.until, tick + 6); }
            else expects.push({ minX: c.x, maxX: c.x, minZ: c.z, maxZ: c.z, from: tick, until: tick + 6, ids: new Set([c.id]), piles: 1, taken: new Map(), additive: true });
        } else if (r === 2) {
            fast.markRevealed(c.x, c.z, c.id, tick);
            const k = keyOf(c.x, c.z, c.id);
            revealed.set(k, tick); foreign.add(k); parked.delete(k);
        } else if (r === 3 && piles.length < 6) {
            piles = [...piles, { ...c }];
        } else if (r === 4 && piles.length > 0) {
            const idx = next() % piles.length;
            piles = piles.filter((_, i) => i !== idx);
        }
        const at = (next() % 5 === 0) ? { x: 3240, z: 3200 } : { x: 3200, z: 3200 };
        fast.observe(piles, tick, at);
        refObserve(piles, tick, at);
        for (const q of candidates) {
            const k = keyOf(q.x, q.z, q.id);
            const refOwn = !foreign.has(k) && (own.get(k) ?? 0) > 0 && (own.get(k) ?? 0) >= (seen.get(k) ?? 0);
            expect(fast.isOwn(q)).toBe(refOwn);
            expect(fast.pilesAt(q)).toBe(seen.get(k) ?? 0);
            expect(fast.isRevealed(q)).toBe(revealed.has(k));
        }
    }
});

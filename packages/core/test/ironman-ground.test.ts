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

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

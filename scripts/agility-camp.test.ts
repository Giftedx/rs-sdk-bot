import { describe, expect, test } from 'bun:test';
import type { RosterRow } from '../packages/core/src/site-census';
import { TargetHp, woundSpell } from './agility-camp-helpers';
import { lockClicks, lockTries } from './agility-camp-player';
import { CAMP_TRADE_1, CAMP_TRADE_2, CAMP_TRADE_3 } from './agility-camp-route';
import { crewNames } from './agility-specialist';
import { WildWatch } from './agility-wild-watch';

describe('camp helpers', () => {
    test('a spell never kills a target that must stay wounded', () => {
        const max: Record<string, number> = { 'magic:wind_strike': 2, 'magic:fire_strike': 8, 'magic:fire_wave': 20 };
        for (let hp = 1; hp <= 90; hp++) for (const pending of [0, 2, 8]) {
            const spell = woundSpell(hp, pending);
            if (spell) expect(max[spell]! + pending).toBeLessThan(hp);
        }
        expect(woundSpell(1, 0)).toBeNull();
    });
    test('the hitpoints of a target heal 1 each 100 ticks after the last hit', () => {
        const t = new TargetHp();
        expect(t.low(50)).toBeNull();
        t.see(2, 100, 0);
        expect(t.low(199)).toBe(2);
        expect(t.low(200)).toBe(3);
        t.see(2, 210, 205);
        expect(t.low(300)).toBe(2);
        t.see(null, 310, 0);
        expect(t.low(305)).toBe(3);
    });
    test('the clicks at the lock stop before one more try than allowed', () => {
        expect(lockClicks('You see some nearby bits of wood', 1)).toEqual(['R', 'R', 2461]);
        expect(lockClicks('You see some nearby bits of wood', 9)).toEqual(['R', 'R', 2461, 'R', 'R']);
        expect(lockClicks("You didn't manage to pick the lock", 0)).toEqual(['R', 2461]);
        for (const page of ['You see some nearby bits of wood', "You didn't manage to pick the lock", "Yeah I'll give it another go."]) {
            for (const rolls of [0, 1]) expect(lockTries(page, lockClicks(page, rolls))).toBe(rolls);
        }
        expect(lockTries("Yeah I'll give it another go.", lockClicks("Yeah I'll give it another go.", 9))).toBe(2);
    });
    test('a talk after a hit goes to the next try or to the trade in one batch', () => {
        const again = 'Hello again, do you want to try and unlock my chains?';
        expect(lockClicks(again, 1)).toEqual(['R', 2461, 'R', 'R', 'R']);
        expect(lockTries(again, lockClicks(again, 9))).toBe(1);
        expect(lockClicks(again, 0)).toEqual([]);
        expect(lockTries(again, [])).toBe(0);
        expect(lockClicks("You hear a satisfying 'click' as you tumble the lock mechanism.", 9)).toEqual(['R', 'R', 2461, 'R', 'R']);
        for (const page of ['Do you want to trade clothes now?', 'Do you have the Desert Clothes yet?', "I'll trade you for my slaves clothes again.. Do you want to trade?"]) expect(lockClicks(page, 9)).toEqual(['R', 2461, 'R', 'R', 'R']);
    });
    test('the names of the helpers come from the bench, a rehearsal or a launch', () => {
        expect(crewNames(['AGI_CREW=a,b,c,g'], { PRACTICE_SUPPLIER: 'x' })).toEqual(['a', 'b', 'c', 'g']);
        expect(crewNames([], { PRACTICE_SUPPLIER: 'a,b,c,g', PRACTICE_TANKS: 'a,b,c,g' })).toEqual(['a', 'b', 'c', 'g']);
        expect(crewNames([], { SUPPLIER: 'a,b,c,g' })).toEqual(['a', 'b', 'c', 'g']);
        expect(crewNames([], {})).toEqual([]);
    });
    test('each trade fits the pack', () => {
        const slots = (kit: typeof CAMP_TRADE_1) => kit.reduce((n, e) => n + (e.count > 20 ? 1 : e.count), 0);
        for (const kit of [CAMP_TRADE_1, CAMP_TRADE_2, CAMP_TRADE_3]) expect(slots(kit)).toBeLessThanOrEqual(28);
    });
});

describe('WildWatch', () => {
    const rows: RosterRow[] = [[1, 'Strong', 2998, 3933, 0, 126], [2, 'Mage', 2990, 3915, 0, 60], [3, 'Own', 2990, 3915, 0, 60], [4, 'Far', 3200, 3500, 0, 60]];
    let now = 0;
    const watch = () => new WildWatch(new Set(['own']), accept => { accept(rows); return () => {}; }, () => now);

    test('only a player within the Wilderness level can attack', () => {
        expect(watch().hunters(null, 8)).toEqual(['Mage']);
        expect(watch().hunters(null, 90)).toEqual(['Mage', 'Strong']);
    });
    test('an old roster says nothing, and the players in view count', () => {
        const w = watch();
        now = 20_000;
        expect(w.hunters(null, 8)).toEqual([]);
        expect(w.hunters({ player: { level: 0 }, nearbyPlayers: [{ name: 'Near', x: 3000, z: 3935, combatLevel: 30 }] }, 8)).toEqual(['Near']);
    });
    test('the wait ends after a quiet time', async () => {
        const w = new WildWatch(new Set(), undefined, () => now), start = now;
        await w.clear(8, 5000, 60_000, async ms => { now += ms; });
        expect(now - start).toBe(5000);
    });
});

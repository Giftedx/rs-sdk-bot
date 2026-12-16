import { expect, test } from 'bun:test';
import { PROTECT, chooseWantedPrayers, weakNpc } from '../src/prayer-guard';

// Live IronKilt (combat 100+) flicked Protect from Melee and Strength and Attack prayers on Lumbridge chickens for feathers.
const chicken = { index: 7, id: 41, name: 'Chicken', combatLevel: 1, distance: 1, targetIndex: 32768, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
const dragon = { ...chicken, index: 8, id: 53, name: 'Red dragon', combatLevel: 152 };
const st = (npc: any) => ({ player: { combatLevel: 110, hp: 99 }, nearbyNpcs: [npc] });
const prayers = { prayerLevel: 81, activePrayers: [] };
const attack = (npc: any) => ({ kind: 'attack', action: { type: 'interactNpc', npcIndex: npc.index, optionIndex: 2, reason: 'SDK' } }) as any;
const o = { offence: true, protect: () => PROTECT.melee } as any;

test('an NPC at most a tenth of the player combat level is weak', () => {
    expect(weakNpc(chicken, st(chicken))).toBe(true);
    expect(weakNpc({ combatLevel: 11 }, st(chicken))).toBe(true);
    expect(weakNpc({ combatLevel: 12 }, st(chicken))).toBe(false);
    expect(weakNpc(chicken, { player: { combatLevel: 3 } })).toBe(false);
    expect(weakNpc(chicken, {})).toBe(false);
});

test('the guard turns no prayer on for a weak NPC, and keeps them for a strong one', () => {
    expect(chooseWantedPrayers(st(chicken), prayers, o, { threatNow: true, rival: null, npc: chicken } as any, attack(chicken))).toEqual([]);
    const strong = chooseWantedPrayers(st(dragon), prayers, o, { threatNow: true, rival: null, npc: dragon } as any, attack(dragon));
    expect(strong).toContain(PROTECT.melee);
    expect(strong.length).toBe(2);
});

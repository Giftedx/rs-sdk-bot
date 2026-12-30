import { expect, test } from 'bun:test';
import { npcThreats } from '../../knowledge/src/npc-threat';
import { PROTECT, chooseWantedPrayers, RivalStyles, weakNpc } from '../src/prayer-guard';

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

test('a hidden combat level gives no upper bound on an attackable NPC', () => {
    // viking.npc gives the first three forms attack and strength 20, 40 and 60. NpcConfig packs vislevel=hide as 0.
    for (const id of [1290, 1291, 1292]) {
        const npc = { ...chicken, id, name: 'Koschei the deathless', combatLevel: 0 };
        const state = st(npc);
        const threat = { threatNow: true, rival: null, npc };
        expect(weakNpc(npc, state)).toBe(false);
        expect(chooseWantedPrayers(state, prayers, o, threat, attack(npc))).toContain(PROTECT.melee);
        expect(chooseWantedPrayers(state, { ...prayers, prayerLevel: 42 }, o, threat, attack(npc))).not.toContain(PROTECT.melee);
    }
});

test('a level 5 Goblin can hit for one and needs protection alone', () => {
    const npc = { ...chicken, id: 298, name: 'Goblin', combatLevel: 5 };
    const state = st(npc);
    const threat = { threatNow: true, rival: null, npc };
    expect(weakNpc(npc, state)).toBe(true);
    const options = { ...o, npcThreats: npcThreats() };
    expect(options.npcThreats.get(npc.id)?.maxHit).toBe(1);
    expect(chooseWantedPrayers(state, prayers, options, threat, attack(npc))).toEqual([PROTECT.melee]);
    expect(chooseWantedPrayers(state, { ...prayers, prayerLevel: 42 }, options, threat, attack(npc))).toEqual([]);
    expect(chooseWantedPrayers(st(chicken), prayers, options, { ...threat, npc: chicken }, attack(chicken))).toEqual([]);
});

test('the guard skips a zero-hit chicken and keeps both prayers for a strong NPC', () => {
    expect(chooseWantedPrayers(st(chicken), prayers, o, { threatNow: true, rival: null, npc: chicken } as any, attack(chicken))).toEqual([]);
    const strong = chooseWantedPrayers(st(dragon), prayers, o, { threatNow: true, rival: null, npc: dragon } as any, attack(dragon));
    expect(strong).toContain(PROTECT.melee);
    expect(strong.length).toBe(2);
});

// The Monkey Madness sigil step asks for Protect from Magic beside Garkor, where Dugopul (combat level 0) can be the
// nearest hunter. Without the forced flag the weak-NPC rule wants no prayer, and the step fails with
// "no magic protection before sigil".
test('a protection the script asks for goes on beside a weak NPC', () => {
    const dugopul = { index: 7773, id: 1440, name: 'Dugopul', combatLevel: 0, distance: 2, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] };
    const me = { player: { combatLevel: 95, hp: 75 }, nearbyNpcs: [dugopul] };
    const forced = { ...o, offence: false, protect: () => PROTECT.magic };
    const threat = { threatNow: true, rival: null, npc: dugopul } as any;
    expect(chooseWantedPrayers(me, { prayerLevel: 47, activePrayers: [] }, forced, threat, { kind: 'none' } as any, true)).toEqual([PROTECT.magic]);
    expect(chooseWantedPrayers(me, { prayerLevel: 47, activePrayers: [] }, forced, threat, { kind: 'none' } as any)).toEqual([]);
    expect(chooseWantedPrayers(me, { prayerLevel: 36, activePrayers: [] }, forced, threat, { kind: 'none' } as any, true)).toEqual([]);
});

test('a rival who swaps a whip for a staff beside us still counts as melee', () => {
    const styles = new RivalStyles(), at = (distance: number) => ({ index: 865, distance });
    expect(styles.of(at(1), 'magic', 90)).toBe('magic');
    expect(styles.of(at(14), 'melee', 100)).toBe('melee');
    // The live swap: a staff for one tick beside us, then the whip hits on the next tick.
    expect(styles.of(at(1), 'magic', 143)).toBe('melee');
    expect(styles.of(at(3), null, 143)).toBe('melee');
    // Too far for a whip on the next tick: the staff is the threat.
    expect(styles.of(at(5), 'magic', 143)).toBe('magic');
    expect(styles.of({ index: 7, distance: 1 }, 'magic', 143)).toBe('magic');
    expect(styles.of(at(1), 'magic', 151)).toBe('magic');
});

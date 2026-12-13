import { expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { NPC_MAGIC_SITES, castsToLevel, nativeNpcSpell, npcMagicRuneTake, runNpcMagicBanked, type CombatSession } from '../src/combat';

const CHAOS = 562, AIR = 556, FIRE = 554;

test('casts to a level round up at the mean XP a cast and are 0 at the level', () => {
    expect(castsToLevel(xpForLevel(66), 99, 767.8)).toBe(1170);
    expect(castsToLevel(xpForLevel(99), 99, 767.8)).toBe(0);
    expect(castsToLevel(xpForLevel(99) + 5, 99, 767.8)).toBe(0);
    expect(castsToLevel(xpForLevel(99) - 1, 99, 767.8)).toBe(1);
    expect(() => castsToLevel(0, 99, 0)).toThrow(/positive/);
});

test('rune take: the scarcest rune bounds the casts, the pack counts first, and maxCasts caps the take', () => {
    // Fire Bolt with a staff of fire: 1 chaos and 3 air, fire paid by the staff.
    const costs = { [CHAOS]: 1, [FIRE]: 0, [AIR]: 3 };
    expect(npcMagicRuneTake(costs, {}, { [CHAOS]: 1000, [AIR]: 3000 }, 3000)).toEqual({ casts: 1000, take: [{ id: AIR, amount: 3000 }, { id: CHAOS, amount: 1000 }] });
    expect(npcMagicRuneTake(costs, {}, { [CHAOS]: 1170, [AIR]: 3000 }, 3000).casts).toBe(1000);
    expect(npcMagicRuneTake(costs, { [CHAOS]: 10, [AIR]: 30 }, { [CHAOS]: 100, [AIR]: 300 }, 3000)).toEqual({ casts: 110, take: [{ id: AIR, amount: 300 }, { id: CHAOS, amount: 100 }] });
    expect(npcMagicRuneTake(costs, {}, { [CHAOS]: 100, [AIR]: 300 }, 40)).toEqual({ casts: 40, take: [{ id: AIR, amount: 120 }, { id: CHAOS, amount: 40 }] });
    expect(npcMagicRuneTake(costs, { [CHAOS]: 5 }, { [AIR]: 300 }, 3000)).toEqual({ casts: 5, take: [{ id: AIR, amount: 15 }] });
    expect(npcMagicRuneTake(costs, {}, { [AIR]: 300 }, 3000)).toEqual({ casts: 0, take: [] });
});

test('the Fire Bolt costs the staff of fire pays and the cow field site', () => {
    expect(nativeNpcSpell('fire_bolt').runes).toEqual({ [CHAOS]: 1, [FIRE]: 4, [AIR]: 3 });
    expect(NPC_MAGIC_SITES['ardougne-cows']).toEqual({ x: 2663, z: 3347, level: 0 });
});

test('a banked run at the target level ends ok before any walk or bank action', async () => {
    let actions = 0;
    const s = {
        tick: () => 1,
        sdk: {
            getState: () => { actions++; return null; },
            getInventory: () => [],
            getEquipment: () => [],
            getSkill: (n: string) => (n === 'Magic' ? { level: 99, baseLevel: 99 } : { level: 60, baseLevel: 60 }),
            getSkillXp: () => xpForLevel(99),
        },
    } as unknown as CombatSession;
    const r = await runNpcMagicBanked(s, nativeNpcSpell('fire_bolt'), { npc: 81, untilLevel: 99, maxCasts: 3000, cap: 100, site: NPC_MAGIC_SITES['ardougne-cows']! });
    expect(r).toMatchObject({ ok: true, casts: 0, stop: 'already at target' });
    expect(actions).toBe(0);
});

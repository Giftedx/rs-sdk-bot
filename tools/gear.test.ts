import { expect, test } from 'bun:test';
import type { GearSource } from '../packages/planner/src/gear-sources';
import { best, canWear, gearLines, loadGear, sumBonuses } from './gear';

const gear = loadGear();
const named = (n: string) => gear.find(g => g.debugname === n)!;

test('knowledge/gear.json holds the PvP items with their config numbers', () => {
    expect(named('black_dragonhide_body').bonuses).toMatchObject({ rangeAttack: 30, magicAttack: -15, magicDefence: 50, rangeDefence: 55, stabDefence: 55 });
    expect(named('rune_platebody').requires).toMatchObject({ skills: { defence: 40 }, quest: 'Dragon Slayer' });
    expect(named('dragon_dagger_p')).toMatchObject({ attackRate: 4, special: { energy: 250, pvp: true } });
    expect(named('magic_shortbow')).toMatchObject({ attackRange: 7, tier: 50, special: { energy: 550, pvp: true } });
});

test('best ranks a slot by weighted bonuses and leaves out what the account cannot wear and staff items', () => {
    expect(best(gear, 'torso', { rangeAttack: 1 })[0]!.debugname).toBe('black_dragonhide_body');
    expect(best(gear, 'torso', { rangeAttack: 1 }, { attack: 1, strength: 1, defence: 1, ranged: 65, magic: 1 }).some(g => g.debugname === 'black_dragonhide_body')).toBe(false);
    expect(best(gear, 'righthand', { stabAttack: 1 }).some(g => g.staffOnly)).toBe(false);
    expect(canWear(named('rune_platebody'), { defence: 99 }, new Set(['Lost City']))).toBe(false);
    expect(sumBonuses([named('rune_platebody'), named('rune_platelegs')]).magicAttack).toBe(-51);
});

const ranked = async (...argv: string[]) => { const [head, ...rows] = await gearLines(['best', ...argv]); return { head: head!, items: rows.map(r => r.trim().split(/\s+/)[1]!) }; };

test('best ranks a weapon by strength and attack, an arrow by ranged strength, armour by defence, and says so first', async () => {
    const weapons = await ranked('righthand');
    expect(weapons.head).toBe('righthand: 334 items ranked by strength + rangeStrength + the highest attack bonus (the attack rate does not count)');
    expect(weapons.items).toContain('abyssal_whip');
    expect(weapons.items.some(i => i === 'rune_claws' || i.includes('staff'))).toBe(false);
    expect((await ranked('quiver')).items.slice(0, 2)).toEqual(['barrows_karil_ammo', 'rune_arrow']);
    expect((await ranked('torso')).head).toBe('torso: 108 items ranked by stabDefence:1,slashDefence:1,crushDefence:1,magicDefence:1,rangeDefence:1');
    expect((await ranked('righthand', '--weights', 'rangeAttack:2,rangeStrength', '--top', '1')).head).toEndWith('ranked by rangeAttack:2,rangeStrength:1');
    expect((await ranked('ring')).head).toStartWith('ring: each of the 21 items has the score 0 ');
    expect((await ranked('torso', '--levels', 'defence=40', '--quests', 'lost city')).items).not.toContain('rune_platebody');
});

test('words join to one name, and a name that nobody knows is refused', async () => {
    expect((await gearLines(['show', 'rune', 'scimitar'])).map(t => JSON.parse(t).debugname)).toEqual(['rune_scimitar']);
    expect((await gearLines(['show', 'Rune scimitar', 'abyssal_whip'])).map(t => JSON.parse(t).debugname)).toEqual(['rune_scimitar', 'abyssal_whip']);
    expect(await gearLines(['show', 'dragonhide', 'body'])).toHaveLength(4);
    expect(await gearLines(['find', 'rune', 'scimitar'])).toEqual(['1333\trighthand\trune_scimitar\tRune scimitar']);
    for (const [argv, message] of [
        [['show', 'rune', 'scimtar'], /^No item has the name rune scimtar\. The nearest: rune_scimitar, /],
        [['find', 'berserker ring'], /^No item has the name berserker ring\. /],
        [['best', 'amulet'], /^No slot has the name amulet\. Known: .*front/],
        [['best', 'torso', '--levels', 'defense=40'], /^No skill has the name defense\. Known: defence, /],
        [['best', 'torso', '--weights', 'strenght:1'], /^No bonus has the name strenght\. The nearest: strength, /],
        [['best', 'torso', '--quests', 'Dragon Slayr'], /^No quest has the name Dragon Slayr\. The nearest: Dragon Slayer, /],
        [['kit'], /^Give a kit: tribrid, /],
        [['kit', 'tribird'], /^No kit has the name tribird\. The nearest: tribrid/],
    ] as const) await expect(gearLines(argv)).rejects.toThrow(message);
});

test('show names the ways to get an item: the Barrows chest, a dialogue sale and a drop', async () => {
    const show = async (name: string) => JSON.parse((await gearLines(['show', name]))[0]!) as { sources: GearSource[] };
    expect((await show('barrows_dharok_body')).sources).toEqual([{ kind: 'chest', place: 'Barrows', chance: 7 / 102 / 24, src: 'scripts/minigames/game_barrows/configs/barrows.enum:12' }]);
    expect((await show('roving_crystal_bow_new')).sources).toMatchObject([{ kind: 'npc', npc: 'roving_islwyn', cost: 900_000, gate: { quest: 'Roving Elves' } }]);
    expect((await show('dragon_plateskirt')).sources).toMatchObject([{ kind: 'drop' }]);
    // A worn piece is the new piece after use, so it has no source of its own.
    expect((await show('barrows_dharok_body_75')).sources).toEqual([]);
});

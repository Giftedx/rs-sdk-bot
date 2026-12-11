import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openBoardCast } from '../src/combat/open-board-cast';
import { OPEN_RANGED_AMMO_CARRY, OPEN_RANGED_AMMO_MIN, openBoardLoadoutOptions, openBoardLoadoutStyle, openRangedKit, rangedAmmoLeft } from '../src/combat/open-board-kit';

const SCIMITAR = 1333, SHORTBOW = 841, MAPLE_SHORTBOW = 853, IRON_ARROW = 884, RUNE_ARROW = 892;
const maxed = { attack: 99, strength: 99, defence: 99, hitpoints: 99, prayer: 70 };

test('every melee board complete and Ranged open: a bow and 50 arrows make the fight a bow fight', () => {
    const stock = [{ id: SCIMITAR, count: 1 }, { id: MAPLE_SHORTBOW, count: 1 }, { id: IRON_ARROW, count: 400 }];
    expect(openRangedKit(stock, { ...maxed, ranged: 80 })).toBe(true);
    expect(openBoardLoadoutStyle(stock, { ...maxed, ranged: 80, magic: 60 })).toBe('ranged');
});

test('a melee board open, Ranged complete, or too few arrows keep the melee weapon', () => {
    const stock = [{ id: SCIMITAR, count: 1 }, { id: SHORTBOW, count: 1 }, { id: IRON_ARROW, count: 400 }];
    expect(openBoardLoadoutStyle(stock, { ...maxed, strength: 98, ranged: 80 })).toBe('melee');
    expect(openBoardLoadoutStyle(stock, { ...maxed, ranged: 99 })).toBe('melee');
    const few = [{ id: SCIMITAR, count: 1 }, { id: SHORTBOW, count: 1 }, { id: IRON_ARROW, count: OPEN_RANGED_AMMO_MIN - 1 }];
    expect(openBoardLoadoutStyle(few, { ...maxed, ranged: 80 })).toBe('melee');
});

test('arrows the bow cannot fire, or a bow the Ranged level cannot wield, are no kit', () => {
    // A plain shortbow fires up to iron, not rune (gear.ts arrowCompatibility).
    expect(openRangedKit([{ id: SHORTBOW, count: 1 }, { id: RUNE_ARROW, count: 400 }], { ...maxed, ranged: 80 })).toBe(false);
    // A maple shortbow needs Ranged 30.
    expect(openRangedKit([{ id: MAPLE_SHORTBOW, count: 1 }, { id: IRON_ARROW, count: 400 }], { ...maxed, ranged: 10 })).toBe(false);
});

test('a bow trip carries OPEN_RANGED_AMMO_CARRY arrows and trains Ranged; a melee trip keeps its train skill', () => {
    expect(openBoardLoadoutOptions('ranged', 'all-melee')).toEqual({ style: 'ranged', trainSkill: 'Ranged', ammo: OPEN_RANGED_AMMO_CARRY, ammoMin: OPEN_RANGED_AMMO_MIN });
    expect(openBoardLoadoutOptions('melee', 'strength')).toEqual({ style: 'melee', trainSkill: 'strength' });
});

test('rangedAmmoLeft reads the quiver, a thrown stack, or 0 for an empty bow', () => {
    expect(rangedAmmoLeft([{ slot: 3, name: 'Maple shortbow', count: 1 }, { slot: 13, name: 'Iron arrow', count: 37 }])).toBe(37);
    expect(rangedAmmoLeft([{ slot: 3, name: 'Maple shortbow', count: 1 }])).toBe(0);
    expect(rangedAmmoLeft([{ slot: 3, name: 'Iron knife', count: 120 }])).toBe(120);
});

test('openBoardCast: the strongest fire spell the pack casts, else a strike, else none', () => {
    const fireBolt = [{ id: 556, count: 300 }, { id: 554, count: 300 }, { id: 562, count: 100 }];
    expect(openBoardCast(70, fireBolt, [])).toEqual({ component: 'magic:fire_bolt' });
    // A fire staff in the pack stands in for the fire runes, so the cast wields it.
    expect(openBoardCast(70, [{ id: 556, count: 300 }, { id: 562, count: 100 }, { id: 1387, count: 1 }], [])).toEqual({ component: 'magic:fire_bolt', staff: 1387 });
    expect(openBoardCast(70, [{ id: 556, count: 300 }, { id: 562, count: 100 }], [1387])).toEqual({ component: 'magic:fire_bolt' });
    expect(openBoardCast(70, [{ id: 556, count: 100 }, { id: 558, count: 100 }], [])).toEqual({ component: 'magic:wind_strike' });
    expect(openBoardCast(70, [{ id: SCIMITAR, count: 1 }], [])).toBeUndefined();
});

test('Underground Pass and Regicide take the bow only while it trains an open board', () => {
    const root = join(import.meta.dir, '..', '..', '..', 'scripts', 'generated');
    const upass = readFileSync(join(root, 'quest-upass.ts'), 'utf8');
    expect(upass).toContain("if (arrows !== undefined && !castFocus && (lvl('Ranged') < 99 || !meleeOpen)) {");
    expect(upass.match(/await q\.attack\(/g)).toBeNull();
    const regicide = readFileSync(join(root, 'quest-regicide.ts'), 'utf8');
    expect(regicide).toContain("const arrows = rangedOpen ? FIGHT_ARROWS.find(id => q.cnt(id) >= RANGED_ARROWS) : undefined;");
});

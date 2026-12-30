import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireCastKit, openBoardCast } from '../src/combat/open-board-cast';
import { asksForBow, HUNT_AMMO_STACK, huntAmmoMin, OPEN_RANGED_AMMO_CARRY, OPEN_RANGED_AMMO_MIN, openBoardLoadoutOptions, openBoardLoadoutStyle, openRangedKit, rangedAmmoLeft } from '../src/combat/open-board-kit';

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

test('a hunt with the bow takes a stack that lasts, and a small stack only when it has no other', () => {
    const levels = { ...maxed, ranged: 99 }, MAGIC_SHORTBOW = 861, STEEL_ARROW = 886, bow = { id: MAGIC_SHORTBOW, count: 1 };
    expect([asksForBow({ COMBAT_STYLE: 'ranged' }), asksForBow({})]).toEqual([true, false]);
    expect(huntAmmoMin([bow, { id: IRON_ARROW, count: 382 }, { id: STEEL_ARROW, count: 141 }], levels)).toBe(HUNT_AMMO_STACK);
    expect(huntAmmoMin([bow, { id: IRON_ARROW, count: 106 }], levels)).toBe(OPEN_RANGED_AMMO_MIN);
    expect(openBoardLoadoutOptions('ranged', 'all-melee', HUNT_AMMO_STACK)).toMatchObject({ ammoMin: HUNT_AMMO_STACK });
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

test('Crash Island pests cannot spend a cast or wield a staff for blood runes at Magic 61', () => {
    const pack = [{ id: 1387, count: 1 }, { id: 556, count: 1000 }, { id: 565, count: 200 }];
    expect(fireCastKit(61, pack, [], true)).toBeUndefined();
    expect(fireCastKit(61, pack, [1387], false)).toBeUndefined();
    const withChaos = [...pack, { id: 562, count: 1 }];
    expect(fireCastKit(61, withChaos, [], true)).toEqual({ component: 'magic:fire_bolt', staff: 1387 });
    expect(fireCastKit(61, withChaos, [], false)).toBeUndefined();
    expect(fireCastKit(61, withChaos, [1387], false)).toEqual({ component: 'magic:fire_bolt' });
    expect(fireCastKit(75, pack, [1387], false)).toEqual({ component: 'magic:fire_wave' });
    expect(fireCastKit(75, [{ id: 556, count: 4 }, { id: 565, count: 1 }], [1387], false)).toBeUndefined();
});

test('openBoardCast picks a fire spell only with the runes of one whole cast (Fire Bolt: 3 air, 4 fire, 1 chaos)', () => {
    // 2 air, 1 fire and a chaos rune cast no Fire Bolt; with no mind runes there is no strike either: the weapon hits.
    expect(openBoardCast(70, [{ id: 556, count: 2 }, { id: 554, count: 1 }, { id: 562, count: 1 }], [])).toBeUndefined();
    // The same pack with mind runes for CASTS_MIN wind strikes: a strike.
    expect(openBoardCast(70, [{ id: 556, count: 300 }, { id: 554, count: 1 }, { id: 558, count: 100 }], [])).toEqual({ component: 'magic:wind_strike' });
    // 1 fire rune left and a fire staff held: the cast wields the staff.
    expect(openBoardCast(70, [{ id: 556, count: 3 }, { id: 554, count: 1 }, { id: 562, count: 1 }, { id: 1387, count: 1 }], [])).toEqual({ component: 'magic:fire_bolt', staff: 1387 });
    // 4 fire runes cast without the staff.
    expect(openBoardCast(70, [{ id: 556, count: 3 }, { id: 554, count: 4 }, { id: 562, count: 1 }, { id: 1387, count: 1 }], [])).toEqual({ component: 'magic:fire_bolt' });
    // Death runes with too few air for Fire Blast (4) cast Fire Bolt with the chaos rune.
    expect(openBoardCast(70, [{ id: 556, count: 3 }, { id: 554, count: 5 }, { id: 560, count: 1 }, { id: 562, count: 1 }], [])).toEqual({ component: 'magic:fire_bolt' });
});

test('Underground Pass keeps the bow of a build unless the fight casts for the open Magic board', () => {
    const root = join(import.meta.dir, '..', '..', '..', 'scripts', 'generated');
    const upass = readFileSync(join(root, 'quest-upass.ts'), 'utf8');
    expect(upass).toContain('if (arrows !== undefined && !castFocus) {');
    expect(upass.match(/await q\.attack\(/g)).toBeNull();
});

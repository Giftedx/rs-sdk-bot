import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { callSpiritAgain, ENTRANA_ALTAR, ENTRANA_VIAL, ENTRANA_VIAL_MAX_PACK, entranaAltarWanted, lostCityRoute, wantsEntranaVial, zombieEatAt } from './quest-zanaris-plan';
import { fleeHit, floorLine } from '../packages/core/src/hp-floor';
import { childOf } from './slayer-specialist';

test('Lost City takes the Entrana vial only for an open Hero\'s Quest with no vial and pack room', () => {
    expect(wantsEntranaVial('not started', 0, 10)).toBe(true);
    expect(wantsEntranaVial('started', 0, ENTRANA_VIAL_MAX_PACK)).toBe(true);
    expect(wantsEntranaVial(undefined, 0, 10)).toBe(true);
    expect(wantsEntranaVial('complete', 0, 10)).toBe(false);
    expect(wantsEntranaVial('not started', 1, 10)).toBe(false);
    expect(wantsEntranaVial('not started', 0, ENTRANA_VIAL_MAX_PACK + 1)).toBe(false);
});

test('the Entrana vial tile is an empty-vial spawn in the content map', () => {
    const map = readFileSync(new URL('../vendor/rs-sdk/server/content/maps/m43_52.jm2', import.meta.url), 'utf8');
    const obj = map.slice(map.indexOf('==== OBJ'));
    const local = `0 ${ENTRANA_VIAL.x - 43 * 64} ${ENTRANA_VIAL.z - 52 * 64}: 229 `;
    expect(obj.split(/\r?\n/).some(line => line.startsWith(local))).toBe(true);
});

test('the cave monk takes 95% of the Prayer level, so a pack with less than two points left prays in the church first', () => {
    // Level 81: 76 points. The hosted uncut rows come with 78, the row that stopped at 25% came with 74 and lost.
    expect(entranaAltarWanted(78, 81)).toBe(false);
    expect(entranaAltarWanted(77, 81)).toBe(true);
    expect(entranaAltarWanted(74, 81)).toBe(true);
    // Full points: the altar gives nothing.
    expect(entranaAltarWanted(20, 20)).toBe(false);
    expect(entranaAltarWanted(43, 43)).toBe(false);
    const monk = 'vendor/rs-sdk/server/content/scripts/areas/area_entrana/scripts/cave_monk.rs2';
    if (existsSync(monk)) expect(readFileSync(monk, 'utf8')).toContain('stat_sub(prayer, 0, 95)');
    const map = readFileSync(new URL('../vendor/rs-sdk/server/content/maps/m44_52.jm2', import.meta.url), 'utf8');
    const local = `0 ${ENTRANA_ALTAR.x - 44 * 64} ${ENTRANA_ALTAR.z - 52 * 64}: ${ENTRANA_ALTAR.id} `;
    expect(map.split(/\r?\n/).some(line => line.startsWith(local))).toBe(true);
});

test('a tree spirit that leaves without a death message is called again', () => {
    expect([0, 1, 2, 3, 4].map(callSpiritAgain)).toEqual([false, false, false, true, true]);
    const rs2 = 'vendor/rs-sdk/server/content/scripts/quests/quest_zanaris/scripts/quest_zanaris.rs2';
    if (!existsSync(rs2)) return;
    expect(readFileSync(rs2, 'utf8')).toContain('npc_add($spawn, tree_spirit, 1000)');
    // The fight loop calls it before the next attack.
    const loop = readFileSync('scripts/generated/quest-zanaris.ts', 'utf8');
    expect(loop.indexOf('callSpiritAgain(gone)')).toBeGreaterThan(loop.indexOf('let spiritDead = false'));
});

test('Lost City keeps the default food and prayer route', () => {
    expect(lostCityRoute(undefined)).toEqual({ food: 379, eatAt: 45, windBolt: null });
});

test('the Prayer 1 route preserves 40 casts for the spirit', () => {
    expect(lostCityRoute('wind-bolt')).toEqual({
        food: 385, eatAt: 32, windBolt: { axeCasts: 80, spiritCasts: 40, sharks: 21 },
    });
    expect(() => lostCityRoute('unknown')).toThrow('Invalid LOST_CITY_ROUTE');
});

test('the lower eat level of the axe wait stays over every floor, also after four full hits of a zombie', () => {
    expect(zombieEatAt(45, undefined)).toBe(45);
    const line = zombieEatAt(45, childOf('lost-city', 'HaggisSlayer').env.LOST_CITY_ZOMBIE_EAT_AT);
    expect(line).toBe(32);
    const zombie = fleeHit({ id: 76, combatLevel: 25 }, false), spirit = fleeHit({ id: 655, combatLevel: 101 }, false);
    expect([zombie, floorLine(zombie), spirit, floorLine(spirit)]).toEqual([3, 6, 10, 20]);
    // A lost click costs 6 ticks and a zombie hits each 4, so 4 hits can land before the meal.
    expect(line - 4 * zombie).toBeGreaterThanOrEqual(floorLine(spirit));
    // The line at the tree spirit does not change: two full hits leave more than its floor.
    expect(lostCityRoute(undefined).eatAt - 2 * spirit).toBeGreaterThan(floorLine(spirit));
    for (const bad of ['29', '46', '', 'x', '30.5']) expect(() => zombieEatAt(45, bad)).toThrow('Invalid LOST_CITY_ZOMBIE_EAT_AT');
});

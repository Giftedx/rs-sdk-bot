import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ENTRANA_VIAL, ENTRANA_VIAL_MAX_PACK, lostCityRoute, wantsEntranaVial } from './quest-zanaris-plan';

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

test('Lost City keeps the default food and prayer route', () => {
    expect(lostCityRoute(undefined)).toEqual({ food: 379, eatAt: 45, windBolt: null });
});

test('the Prayer 1 route preserves 40 casts for the spirit', () => {
    expect(lostCityRoute('wind-bolt')).toEqual({
        food: 385, eatAt: 32, windBolt: { axeCasts: 80, spiritCasts: 40, sharks: 21 },
    });
    expect(() => lostCityRoute('unknown')).toThrow('Invalid LOST_CITY_ROUTE');
});

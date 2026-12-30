import { describe, expect, test } from 'bun:test';
import {
    GRAIL_EXCALIBUR_SWITCH_HP,
    GRAIL_MELEE_WEAPONS,
    GRAIL_PERCIVAL_SACKS_PLAN,
    grailMainWeapon,
    inWhistleRoom,
} from './quest-grail';

test('the tile of the whistle door is inside the whistle room of Draynor Manor', () => {
    for (const [x, z, level, inside] of [[3106, 3361, 2, true], [3107, 3359, 2, true], [3106, 3362, 2, false], [3106, 3361, 1, false], [3112, 3361, 2, false]] as const) {
        expect([x, z, level, inWhistleRoom({ x, z, level })]).toEqual([x, z, level, inside]);
    }
});

describe('Holy Grail Black Knight Titan melee helpers', () => {
    test('grailMainWeapon prefers highest-tier speed-4 scimitar and ignores unlisted weapons', () => {
        expect([...GRAIL_MELEE_WEAPONS]).toEqual([1333, 1331, 1329]);
        expect(GRAIL_EXCALIBUR_SWITCH_HP).toBe(21);
        expect(grailMainWeapon(id => id === 1329 || id === 35)).toBe(1329);
        expect(grailMainWeapon(id => id === 1331 || id === 1329)).toBe(1331);
        expect(grailMainWeapon(id => id === 1333 || id === 1331)).toBe(1333);
        expect(grailMainWeapon(id => id === 35 || id === 1277)).toBeUndefined();
    });

    test('GRAIL_PERCIVAL_SACKS_PLAN matches [oploc2,percy_sacks] -> @percival_found -> @percival_father (11 tokens)', () => {
        expect([...GRAIL_PERCIVAL_SACKS_PLAN]).toEqual(['R', 'R', 2473, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R']);
    });
});

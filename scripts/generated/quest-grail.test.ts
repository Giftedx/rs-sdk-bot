import { describe, expect, test } from 'bun:test';
import {
    GRAIL_EXCALIBUR_SWITCH_HP,
    GRAIL_MELEE_WEAPONS,
    GRAIL_PERCIVAL_SACKS_PLAN,
    grailCanFlick,
    grailMainWeapon,
    grailTitanAttackCapOk,
    grailTitanPrayerOps,
    inWhistleRoom,
} from './quest-grail';

test('the tile of the whistle door is inside the whistle room of Draynor Manor', () => {
    for (const [x, z, level, inside] of [[3106, 3361, 2, true], [3107, 3359, 2, true], [3106, 3362, 2, false], [3106, 3361, 1, false], [3112, 3361, 2, false]] as const) {
        expect([x, z, level, inWhistleRoom({ x, z, level })]).toEqual([x, z, level, inside]);
    }
});

describe('Holy Grail Black Knight Titan melee & zero-drain prayer helpers', () => {
    test('grailMainWeapon prefers highest-tier speed-4 scimitar and ignores unlisted weapons', () => {
        expect([...GRAIL_MELEE_WEAPONS]).toEqual([1333, 1331, 1329]);
        expect(GRAIL_EXCALIBUR_SWITCH_HP).toBe(21);
        expect(grailMainWeapon(id => id === 1329 || id === 35)).toBe(1329);
        expect(grailMainWeapon(id => id === 1331 || id === 1329)).toBe(1331);
        expect(grailMainWeapon(id => id === 1333 || id === 1331)).toBe(1333);
        expect(grailMainWeapon(id => id === 35 || id === 1277)).toBeUndefined();
    });

    test('grailTitanPrayerOps keeps PFM active at tick end, stays <= 4 toggles, and resets drain', () => {
        // Points exhausted: sends nothing.
        expect(grailTitanPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 0, needFlick: true }))
            .toEqual({ toggles: [], flicked: false });

        // PFM off: turns PFM back on first.
        expect(grailTitanPrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 40, needFlick: true }))
            .toEqual({ toggles: [14], flicked: false });

        // Flick tick with active offence: drops offence then cycles PFM off+on so all active hit 0 (clears prayer_drain).
        const flickWithOffence = grailTitanPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 40, needFlick: true });
        expect(flickWithOffence).toEqual({ toggles: [10, 11, 14, 14], flicked: true });
        expect(flickWithOffence.toggles.length).toBeLessThanOrEqual(4);

        // Next tick after flick: re-enables offence prayers while PFM stays on.
        expect(grailTitanPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 40, needFlick: false }))
            .toEqual({ toggles: [10, 11], flicked: false });

        // Flick tick with no active offence: cycles PFM off+on and brings offence back up in the same tick.
        const flickNoOffence = grailTitanPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 40, needFlick: true });
        expect(flickNoOffence).toEqual({ toggles: [14, 14, 10, 11], flicked: true });
        expect(flickNoOffence.toggles.length).toBeLessThanOrEqual(4);

        // Low prayer (<= 4): drops active offence prayers and only flicks PFM.
        expect(grailTitanPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 4, needFlick: false }))
            .toEqual({ toggles: [10, 11], flicked: false });
        expect(grailTitanPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 4, needFlick: true }))
            .toEqual({ toggles: [14, 14], flicked: true });
    });

    test('grailTitanAttackCapOk keeps prayer toggles + Excalibur wield + Attack within 5 inputs/tick', () => {
        expect(grailTitanAttackCapOk(4, false)).toBe(true);
        expect(grailTitanAttackCapOk(4, true)).toBe(false);
        expect(grailTitanAttackCapOk(3, true)).toBe(true);
        expect(grailTitanAttackCapOk(2, true)).toBe(true);
        expect(grailTitanAttackCapOk(0, true)).toBe(true);
        expect(grailCanFlick(43, 2, 5)).toBe(true);
        expect(grailCanFlick(42, 2, 40)).toBe(false);
        expect(grailCanFlick(47, 2, 4)).toBe(false);
        expect(grailCanFlick(47, 0, 40)).toBe(false);
    });

    test('GRAIL_PERCIVAL_SACKS_PLAN matches [oploc2,percy_sacks] -> @percival_found -> @percival_father (11 tokens)', () => {
        expect([...GRAIL_PERCIVAL_SACKS_PLAN]).toEqual(['R', 'R', 2473, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R']);
    });
});

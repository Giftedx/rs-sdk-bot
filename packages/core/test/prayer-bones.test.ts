import { describe, expect, test } from 'bun:test';
import { BIG_BONE_XP, DRAGON_BONE_XP, pendingQuestPrayerXp, prayerBonesTarget, QUEST_PRAYER_XP } from '../src/prayer-bones';
import { questDefinitions } from '../src/quest-status';
import { xpForLevel } from '../src/xp-curve';

describe('prayerBonesTarget', () => {
    test('bone XP follows bones.obj bone_exp at XP_RATE 25', () => {
        expect(DRAGON_BONE_XP).toBe(1800);
        expect(BIG_BONE_XP).toBe(375);
    });

    test('IronHaggis before Legends: 3 Prayer picks and 35 big bones leave 40 dragon bones', () => {
        expect(xpForLevel(99)).toBe(998_458);
        expect(prayerBonesTarget({ prayerXp: 341_262, pendingXp: 573_750, bigBones: 35 })).toBe(40);
    });

    test('the quests still open pay their Prayer XP, and an unread journal counts every quest as open', () => {
        const done = (...names: string[]) => names.map(name => ({ name, state: 'complete' }));
        // NotHaggis after ranged-dragons: Prayer 340,925 with Priest in Peril, Nature Spirit and Legends Quest open.
        const open = pendingQuestPrayerXp([...done('The Restless Ghost', 'Holy Grail'), { name: 'Legends Quest', state: 'started' }]);
        expect(open).toBe(35_150 + 2_250 + 573_750);
        expect(prayerBonesTarget({ prayerXp: 340_925, pendingXp: open, bigBones: 0 })).toBe(26);
        expect(pendingQuestPrayerXp(done('The Restless Ghost', 'Holy Grail', 'Priest in Peril', 'Nature Spirit', 'Legends Quest'))).toBe(0);
        expect(pendingQuestPrayerXp(null)).toBe(open + 28_125 + 275_000);
    });

    test('every quest name with Prayer XP is a journal name', () => {
        const names = questDefinitions().map(q => q.name.toLowerCase().replace(/[^a-z ]/g, ''));
        for (const name of Object.keys(QUEST_PRAYER_XP)) expect(names).toContain(name.toLowerCase().replace(/[^a-z ]/g, ''));
    });

    test('nothing short gives 0', () => {
        expect(prayerBonesTarget({ prayerXp: 341_262, pendingXp: 765_000, bigBones: 0 })).toBe(0);
    });
});
